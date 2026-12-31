import type { CompanyStatus, Prisma, Role, TaxRegime, UxMode } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/auth/rbac";
import { AuthError } from "@/lib/auth/session";
import { RecordLockError } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import { seedDefaultCoa } from "@/lib/accounting/chart-of-accounts";
import { DEFAULT_SUITE_FEATURE_FLAGS } from "@/lib/erp/suite-catalog";
import { getFinancialStatements } from "@/lib/accounting/financial-reports";
import { validateGstin } from "@/lib/tax/india-gst";
import { d, isEqualMoney, mulMoney, roundMoney, toMoneyString } from "@/lib/decimal";
import type { ErpRole } from "@/types/auth";
import type { TrialBalanceRow } from "@/types/accounting";

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const CIN_RE = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;

export function validateSafeLogoUrl(rawUrl: string | null): string | null {
  if (rawUrl === null) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.includes("image/svg+xml") ||
    lower.includes("text/html")
  ) {
    throw new Error(
      "Invalid logoUrl: only https:// image URLs are permitted (javascript:, data:, HTML, and SVG are blocked)."
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid logoUrl format.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Invalid logoUrl: only https:// URLs are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Invalid logoUrl: embedded credentials are not permitted.");
  }
  if (parsed.pathname.toLowerCase().endsWith(".svg")) {
    throw new Error("Invalid logoUrl: SVG logos are not permitted; use PNG, JPEG, or WebP.");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "169.254.169.254"
  ) {
    throw new Error("Invalid logoUrl: localhost, internal, and metadata hosts are blocked.");
  }
  return parsed.toString();
}

export function validateCompanyTaxIdentifiers(params: {
  gstin?: string | null;
  pan?: string | null;
  tan?: string | null;
  cin?: string | null;
}): {
  gstin: string | null;
  pan: string | null;
  tan: string | null;
  cin: string | null;
} {
  const gstin = params.gstin?.trim() ? params.gstin.trim().toUpperCase() : null;
  let pan = params.pan?.trim() ? params.pan.trim().toUpperCase() : null;
  const tan = params.tan?.trim() ? params.tan.trim().toUpperCase() : null;
  const cin = params.cin?.trim() ? params.cin.trim().toUpperCase() : null;

  if (gstin) {
    const check = validateGstin(gstin);
    if (!check.valid) {
      throw new Error(`Invalid GSTIN: ${check.reason ?? "failed Mod-36 validation"}.`);
    }
    if (pan && check.pan && pan !== check.pan) {
      throw new Error(
        `PAN mismatch: PAN "${pan}" does not match characters 3–12 ("${check.pan}") of GSTIN "${gstin}".`
      );
    }
    if (!pan && check.pan) {
      pan = check.pan;
    }
  }

  if (pan && !PAN_RE.test(pan)) {
    throw new Error(
      `Invalid PAN "${pan}": must match 10-character format (e.g. AABCA1234F).`
    );
  }

  if (tan && !TAN_RE.test(tan)) {
    throw new Error(
      `Invalid TAN "${tan}": must match 10-character Indian TAN format (e.g. MUMA12345B).`
    );
  }

  if (cin && !CIN_RE.test(cin)) {
    throw new Error(
      `Invalid CIN "${cin}": must match 21-character MCA Corporate Identification Number.`
    );
  }

  return { gstin, pan, tan, cin };
}

/**
 * Builds a 12-month Fiscal Year calendar respecting `fyStartMonth` (1=Jan..12=Dec).
 * Default India/UK: 4 (Apr–Mar, e.g. FY2026-27). US/Global calendar year: 1 (Jan–Dec, e.g. FY2026).
 */
export function buildFiscalYearCalendar(fyStartMonth = 4, referenceDate = new Date()) {
  const startMonth = Math.min(12, Math.max(1, Math.trunc(fyStartMonth)));
  const zeroBasedStart = startMonth - 1;
  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth();

  const fyStartYear = refMonth < zeroBasedStart ? refYear - 1 : refYear;
  const startDate = new Date(Date.UTC(fyStartYear, zeroBasedStart, 1));
  const endDate = new Date(Date.UTC(fyStartYear, zeroBasedStart + 12, 0, 23, 59, 59, 999));

  const code =
    startMonth === 1
      ? `FY${fyStartYear}`
      : `FY${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, "0")}`;

  const periods: Array<{
    name: string;
    periodIndex: number;
    startDate: Date;
    endDate: Date;
  }> = [];

  for (let i = 0; i < 12; i++) {
    const pStart = new Date(Date.UTC(fyStartYear, zeroBasedStart + i, 1));
    const pEnd = new Date(Date.UTC(fyStartYear, zeroBasedStart + i + 1, 0, 23, 59, 59, 999));
    periods.push({
      name: pStart.toLocaleString("en-US", {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }),
      periodIndex: i + 1,
      startDate: pStart,
      endDate: pEnd,
    });
  }

  return { code, startDate, endDate, periods };
}

export async function resolveActorMembership(
  userId: string,
  organizationId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
) {
  const membership = await tx.organizationMembership.findUnique({
    where: {
      userId_organizationId: { userId, organizationId },
    },
    include: { organization: true },
  });
  if (membership) return membership;

  // Fallback for legacy single-org users without backfilled OrganizationMembership row
  const user = await tx.user.findUnique({
    where: { id: userId },
    include: { organization: true },
  });
  if (user && user.organizationId === organizationId) {
    return {
      id: `legacy_${userId}_${organizationId}`,
      userId,
      organizationId,
      role: user.role,
      isDefault: true,
      lastAccessedAt: null,
      isOpenInWorkspace: true,
      createdAt: user.createdAt,
      organization: user.organization,
    };
  }
  return null;
}

export async function createCompanyWithSetup(params: {
  actorId: string;
  actorRole: ErpRole;
  currentOrganizationId: string;
  preferredUxMode: UxMode;
  name: string;
  legalName?: string | null;
  baseCurrencyCode?: string;
  activeTaxRegime?: TaxRegime;
  gstin?: string | null;
  pan?: string | null;
  tan?: string | null;
  cin?: string | null;
  ein?: string | null;
  vatNumber?: string | null;
  msmeUdyamNumber?: string | null;
  lutNumber?: string | null;
  lutValidUntil?: Date | null;
  fyStartMonth?: number;
  booksBeginningFrom?: Date | null;
  featureFlagsJson?: Record<string, unknown>;
  uiConfigJson?: Record<string, unknown>;
  switchImmediately?: boolean;
}) {
  if (!hasPermission(params.actorRole, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' to create a company.", 403);
  }

  const trimmedName = params.name.trim();
  if (trimmedName.length < 2) {
    throw new Error("Company name must be at least 2 characters.");
  }

  const taxIds = validateCompanyTaxIdentifiers({
    gstin: params.gstin,
    pan: params.pan,
    tan: params.tan,
    cin: params.cin,
  });

  const regime: TaxRegime = params.activeTaxRegime ?? "INDIA_GST";
  const defaultFyStartMonth = regime === "US_SALES_TAX" ? 1 : 4;
  const fyStartMonth = params.fyStartMonth ?? defaultFyStartMonth;
  if (!Number.isInteger(fyStartMonth) || fyStartMonth < 1 || fyStartMonth > 12) {
    throw new Error("fyStartMonth must be an integer between 1 (January) and 12 (December).");
  }

  const baseCurrency = (params.baseCurrencyCode ?? "INR").trim().toUpperCase();
  const fyCalendar = buildFiscalYearCalendar(
    fyStartMonth,
    params.booksBeginningFrom ?? new Date()
  );
  const switchImmediately = params.switchImmediately ?? true;

  const created = await prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: trimmedName,
          legalName: params.legalName?.trim() || trimmedName,
          baseCurrencyCode: baseCurrency,
          activeTaxRegime: regime,
          defaultUxMode: params.preferredUxMode,
          status: "ACTIVE",
          gstin: taxIds.gstin,
          pan: taxIds.pan,
          tan: taxIds.tan,
          cin: taxIds.cin,
          ein: params.ein?.trim() || null,
          vatNumber: params.vatNumber?.trim() || null,
          msmeUdyamNumber: params.msmeUdyamNumber?.trim() || null,
          lutNumber: params.lutNumber?.trim() || null,
          lutValidUntil: params.lutValidUntil ?? null,
          fyStartMonth,
          booksBeginningFrom: params.booksBeginningFrom ?? fyCalendar.startDate,
          featureFlagsJson: (params.featureFlagsJson ?? {
            accounting: true,
            inventory: true,
            gstOrTax: true,
            payroll: true,
            costCentres: true,
            multiCurrency: true,
            pos: true,
            manufacturing: true,
            ...DEFAULT_SUITE_FEATURE_FLAGS,
          }) as Prisma.InputJsonValue,
          uiConfigJson: (params.uiConfigJson ?? {
            disclosureLevel: "BASIC",
            showNarrationPerLine: false,
            confirmBeforeExit: true,
          }) as Prisma.InputJsonValue,
        },
      });

      await tx.organizationMembership.create({
        data: {
          userId: params.actorId,
          organizationId: org.id,
          role: "OWNER",
          isDefault: false,
          isOpenInWorkspace: true,
          lastAccessedAt: new Date(),
        },
      });

      // Preserve prior org membership so user can seamlessly switch back
      await tx.organizationMembership.upsert({
        where: {
          userId_organizationId: {
            userId: params.actorId,
            organizationId: params.currentOrganizationId,
          },
        },
        create: {
          userId: params.actorId,
          organizationId: params.currentOrganizationId,
          role: params.actorRole,
          isDefault: true,
          isOpenInWorkspace: true,
        },
        update: {},
      });

      const fy = await tx.fiscalYear.create({
        data: {
          organizationId: org.id,
          code: fyCalendar.code,
          startDate: fyCalendar.startDate,
          endDate: fyCalendar.endDate,
        },
      });

      await tx.accountingPeriod.createMany({
        data: fyCalendar.periods.map((p) => ({
          fiscalYearId: fy.id,
          name: p.name,
          periodIndex: p.periodIndex,
          startDate: p.startDate,
          endDate: p.endDate,
        })),
      });

      await seedDefaultCoa(tx, org.id, org.baseCurrencyCode);

      if (switchImmediately) {
        await tx.user.update({
          where: { id: params.actorId },
          data: {
            organizationId: org.id,
            role: "OWNER",
          },
        });
      }

      await recordEditLog(
        {
          organizationId: org.id,
          entityType: "Organization",
          entityId: org.id,
          action: "CREATE",
          nextJson: {
            name: org.name,
            baseCurrencyCode: org.baseCurrencyCode,
            activeTaxRegime: org.activeTaxRegime,
            fyStartMonth: org.fyStartMonth,
            gstin: org.gstin,
            pan: org.pan,
            tan: org.tan,
            cin: org.cin,
          },
          reason: `Created company "${org.name}" with ${fyCalendar.code} and 28-group Chart of Accounts`,
          actorId: params.actorId,
        },
        tx
      );

      return org;
    },
    { maxWait: 15000, timeout: 30000 }
  );

  return { organization: created, fiscalYearCode: fyCalendar.code, switchedImmediately: switchImmediately };
}

export async function alterCompanyProfile(params: {
  actorId: string;
  targetOrganizationId: string;
  updates: {
    name?: string;
    legalName?: string | null;
    gstin?: string | null;
    pan?: string | null;
    tan?: string | null;
    cin?: string | null;
    ein?: string | null;
    vatNumber?: string | null;
    msmeUdyamNumber?: string | null;
    lutNumber?: string | null;
    lutValidUntil?: Date | null;
    fyStartMonth?: number;
    booksBeginningFrom?: Date | null;
    logoUrl?: string | null;
    templatePrefsJson?: Record<string, unknown>;
  };
}) {
  const membership = await resolveActorMembership(params.actorId, params.targetOrganizationId);
  if (!membership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the target company.");
  }
  if (!hasPermission(membership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' in target company.", 403);
  }
  const existing = membership.organization;
  if (existing.status !== "ACTIVE") {
    throw new RecordLockError(
      `Company "${existing.name}" is ${existing.status}. Re-open or restore it before altering company details.`
    );
  }

  const safeLogoUrl =
    params.updates.logoUrl !== undefined
      ? validateSafeLogoUrl(params.updates.logoUrl)
      : undefined;

  const mergedGstin =
    params.updates.gstin !== undefined ? params.updates.gstin : existing.gstin;
  const mergedPan =
    params.updates.pan !== undefined ? params.updates.pan : existing.pan;
  const mergedTan =
    params.updates.tan !== undefined ? params.updates.tan : existing.tan;
  const mergedCin =
    params.updates.cin !== undefined ? params.updates.cin : existing.cin;

  const validatedTax = validateCompanyTaxIdentifiers({
    gstin: mergedGstin,
    pan: mergedPan,
    tan: mergedTan,
    cin: mergedCin,
  });

  if (
    params.updates.fyStartMonth !== undefined &&
    (!Number.isInteger(params.updates.fyStartMonth) ||
      params.updates.fyStartMonth < 1 ||
      params.updates.fyStartMonth > 12)
  ) {
    throw new Error("fyStartMonth must be an integer between 1 and 12.");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const nextOrg = await tx.organization.update({
      where: { id: existing.id },
      data: {
        ...(params.updates.name?.trim() ? { name: params.updates.name.trim() } : {}),
        ...(params.updates.legalName !== undefined ? { legalName: params.updates.legalName } : {}),
        ...(params.updates.gstin !== undefined ? { gstin: validatedTax.gstin } : {}),
        ...(params.updates.pan !== undefined || (params.updates.gstin !== undefined && !existing.pan)
          ? { pan: validatedTax.pan }
          : {}),
        ...(params.updates.tan !== undefined ? { tan: validatedTax.tan } : {}),
        ...(params.updates.cin !== undefined ? { cin: validatedTax.cin } : {}),
        ...(params.updates.ein !== undefined ? { ein: params.updates.ein } : {}),
        ...(params.updates.vatNumber !== undefined ? { vatNumber: params.updates.vatNumber } : {}),
        ...(params.updates.msmeUdyamNumber !== undefined
          ? { msmeUdyamNumber: params.updates.msmeUdyamNumber }
          : {}),
        ...(params.updates.lutNumber !== undefined ? { lutNumber: params.updates.lutNumber } : {}),
        ...(params.updates.lutValidUntil !== undefined
          ? { lutValidUntil: params.updates.lutValidUntil }
          : {}),
        ...(params.updates.fyStartMonth !== undefined
          ? { fyStartMonth: params.updates.fyStartMonth }
          : {}),
        ...(params.updates.booksBeginningFrom !== undefined
          ? { booksBeginningFrom: params.updates.booksBeginningFrom }
          : {}),
        ...(safeLogoUrl !== undefined ? { logoUrl: safeLogoUrl } : {}),
        ...(params.updates.templatePrefsJson !== undefined
          ? { templatePrefsJson: params.updates.templatePrefsJson as Prisma.InputJsonValue }
          : {}),
      },
    });

    await recordEditLog(
      {
        organizationId: existing.id,
        entityType: "Organization",
        entityId: existing.id,
        action: "UPDATE",
        previousJson: {
          name: existing.name,
          legalName: existing.legalName,
          gstin: existing.gstin,
          pan: existing.pan,
          tan: existing.tan,
          cin: existing.cin,
          lutNumber: existing.lutNumber,
          fyStartMonth: existing.fyStartMonth,
        },
        nextJson: {
          name: nextOrg.name,
          legalName: nextOrg.legalName,
          gstin: nextOrg.gstin,
          pan: nextOrg.pan,
          tan: nextOrg.tan,
          cin: nextOrg.cin,
          lutNumber: nextOrg.lutNumber,
          fyStartMonth: nextOrg.fyStartMonth,
        },
        reason: "Altered company profile & statutory details",
        actorId: params.actorId,
      },
      tx
    );

    return nextOrg;
  });

  return updated;
}

export async function updateCompanyFeaturesAndConfig(params: {
  actorId: string;
  targetOrganizationId: string;
  featureFlagsJson?: Record<string, unknown>;
  uiConfigJson?: Record<string, unknown>;
}) {
  const membership = await resolveActorMembership(params.actorId, params.targetOrganizationId);
  if (!membership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the target company.");
  }
  if (!hasPermission(membership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage'.", 403);
  }
  if (membership.organization.status !== "ACTIVE") {
    throw new RecordLockError(
      `Company "${membership.organization.name}" is ${membership.organization.status}. Re-open or restore it to update F11/F12 configuration.`
    );
  }

  const prevFeatures = (membership.organization.featureFlagsJson ?? {}) as Record<string, unknown>;
  const prevUiConfig = (membership.organization.uiConfigJson ?? {}) as Record<string, unknown>;
  const nextFeatures = params.featureFlagsJson
    ? { ...prevFeatures, ...params.featureFlagsJson }
    : prevFeatures;
  const nextUiConfig = params.uiConfigJson
    ? { ...prevUiConfig, ...params.uiConfigJson }
    : prevUiConfig;

  return prisma.$transaction(async (tx) => {
    const updated = await tx.organization.update({
      where: { id: membership.organizationId },
      data: {
        ...(params.featureFlagsJson
          ? { featureFlagsJson: nextFeatures as Prisma.InputJsonValue }
          : {}),
        ...(params.uiConfigJson ? { uiConfigJson: nextUiConfig as Prisma.InputJsonValue } : {}),
      },
    });

    await recordEditLog(
      {
        organizationId: membership.organizationId,
        entityType: "Organization",
        entityId: membership.organizationId,
        action: "UPDATE",
        previousJson: { featureFlagsJson: prevFeatures, uiConfigJson: prevUiConfig },
        nextJson: { featureFlagsJson: nextFeatures, uiConfigJson: nextUiConfig },
        reason: "Updated F11 Company Features / F12 Configure preferences",
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

/**
 * TallyPrime Ctrl+F3 — Shut Company (unloads cleanly without losing any data).
 * Switches the actor to another open ACTIVE company if available, or leaves the session
 * active so `(erp)/layout.tsx` displays the Company Shut lobby.
 */
export async function shutCompany(params: {
  actorId: string;
  currentOrganizationId: string;
  targetOrganizationId: string;
  reason?: string | null;
}) {
  const membership = await resolveActorMembership(params.actorId, params.targetOrganizationId);
  if (!membership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the target company.");
  }
  if (!hasPermission(membership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' to shut this company.", 403);
  }
  if (membership.organization.status === "ARCHIVED") {
    throw new Error(
      `Company "${membership.organization.name}" is ARCHIVED (Read-Only Statutory Vault). Restore it before shutting.`
    );
  }
  if (membership.organization.status === "SHUT") {
    throw new Error(`Company "${membership.organization.name}" is already SHUT.`);
  }

  const cleanReason = params.reason?.trim() || "Shut Company (Ctrl+F3) from workspace";

  return prisma.$transaction(async (tx) => {
    const shutOrg = await tx.organization.update({
      where: { id: membership.organizationId },
      data: {
        status: "SHUT",
        shutAt: new Date(),
        shutById: params.actorId,
        shutReason: cleanReason,
      },
    });

    await tx.organizationMembership.updateMany({
      where: { organizationId: membership.organizationId },
      data: { isOpenInWorkspace: false },
    });

    await recordEditLog(
      {
        organizationId: membership.organizationId,
        entityType: "Organization",
        entityId: membership.organizationId,
        action: "LOCK",
        previousJson: { status: membership.organization.status },
        nextJson: { status: "SHUT", shutReason: cleanReason },
        reason: cleanReason,
        actorId: params.actorId,
      },
      tx
    );

    let switchedToOrganizationId: string | null = null;
    let switchedToOrganizationName: string | null = null;
    let switchedToRole: Role | null = null;

    if (params.currentOrganizationId === membership.organizationId) {
      const otherActive = await tx.organizationMembership.findFirst({
        where: {
          userId: params.actorId,
          organizationId: { not: membership.organizationId },
          organization: { status: "ACTIVE" },
        },
        include: { organization: true },
        orderBy: [{ isOpenInWorkspace: "desc" }, { lastAccessedAt: "desc" }, { createdAt: "asc" }],
      });

      if (otherActive) {
        await tx.user.update({
          where: { id: params.actorId },
          data: {
            organizationId: otherActive.organizationId,
            role: otherActive.role,
          },
        });
        await tx.organizationMembership.update({
          where: { id: otherActive.id },
          data: { lastAccessedAt: new Date(), isOpenInWorkspace: true },
        });
        switchedToOrganizationId = otherActive.organizationId;
        switchedToOrganizationName = otherActive.organization.name;
        switchedToRole = otherActive.role;
      }
    }

    return {
      organization: shutOrg,
      switchedToOrganizationId,
      switchedToOrganizationName,
      switchedToRole,
      allCompaniesShut:
        params.currentOrganizationId === membership.organizationId && !switchedToOrganizationId,
    };
  });
}

export async function reopenCompany(params: {
  actorId: string;
  targetOrganizationId: string;
  switchImmediately?: boolean;
}) {
  const membership = await resolveActorMembership(params.actorId, params.targetOrganizationId);
  if (!membership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the target company.");
  }
  if (!hasPermission(membership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' to re-open this company.", 403);
  }
  if (membership.organization.status === "ARCHIVED") {
    throw new Error(
      `Company "${membership.organization.name}" is ARCHIVED. Use Restore Archived Company to reactivate it.`
    );
  }

  const switchImmediately = params.switchImmediately ?? true;

  return prisma.$transaction(async (tx) => {
    const reopened = await tx.organization.update({
      where: { id: membership.organizationId },
      data: {
        status: "ACTIVE",
        shutAt: null,
        shutById: null,
        shutReason: null,
      },
    });

    await tx.organizationMembership.updateMany({
      where: { userId: params.actorId, organizationId: membership.organizationId },
      data: { isOpenInWorkspace: true, lastAccessedAt: new Date() },
    });

    if (switchImmediately) {
      await tx.user.update({
        where: { id: params.actorId },
        data: {
          organizationId: membership.organizationId,
          role: membership.role,
        },
      });
    }

    await recordEditLog(
      {
        organizationId: membership.organizationId,
        entityType: "Organization",
        entityId: membership.organizationId,
        action: "UNLOCK",
        previousJson: { status: membership.organization.status },
        nextJson: { status: "ACTIVE" },
        reason: `Re-opened company "${reopened.name}"`,
        actorId: params.actorId,
      },
      tx
    );

    return {
      organization: reopened,
      role: membership.role,
      switchedImmediately: switchImmediately,
    };
  });
}

export async function archiveCompany(params: {
  actorId: string;
  targetOrganizationId: string;
  reason?: string | null;
}) {
  const membership = await resolveActorMembership(params.actorId, params.targetOrganizationId);
  if (!membership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the target company.");
  }
  if (!hasPermission(membership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' to archive this company.", 403);
  }
  if (membership.organization.status === "ARCHIVED") {
    throw new Error(`Company "${membership.organization.name}" is already ARCHIVED.`);
  }

  const cleanReason =
    params.reason?.trim() || "Archived company into Read-Only Statutory Vault (MCA/GST retention)";

  return prisma.$transaction(async (tx) => {
    const archived = await tx.organization.update({
      where: { id: membership.organizationId },
      data: {
        status: "ARCHIVED",
        archivedAt: new Date(),
        archivedById: params.actorId,
        shutAt: null,
        shutById: null,
        shutReason: null,
      },
    });

    await recordEditLog(
      {
        organizationId: membership.organizationId,
        entityType: "Organization",
        entityId: membership.organizationId,
        action: "LOCK",
        previousJson: { status: membership.organization.status },
        nextJson: { status: "ARCHIVED" },
        reason: cleanReason,
        actorId: params.actorId,
      },
      tx
    );

    return { organization: archived };
  });
}

export async function restoreArchivedCompany(params: {
  actorId: string;
  targetOrganizationId: string;
  switchImmediately?: boolean;
}) {
  const membership = await resolveActorMembership(params.actorId, params.targetOrganizationId);
  if (!membership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the target company.");
  }
  if (!hasPermission(membership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' to restore this company.", 403);
  }
  if (membership.organization.status !== "ARCHIVED") {
    throw new Error(`Company "${membership.organization.name}" is not currently ARCHIVED.`);
  }

  const switchImmediately = params.switchImmediately ?? false;

  return prisma.$transaction(async (tx) => {
    const restored = await tx.organization.update({
      where: { id: membership.organizationId },
      data: {
        status: "ACTIVE",
        archivedAt: null,
        archivedById: null,
      },
    });

    if (switchImmediately) {
      await tx.user.update({
        where: { id: params.actorId },
        data: {
          organizationId: membership.organizationId,
          role: membership.role,
        },
      });
    }

    await recordEditLog(
      {
        organizationId: membership.organizationId,
        entityType: "Organization",
        entityId: membership.organizationId,
        action: "UNLOCK",
        previousJson: { status: "ARCHIVED" },
        nextJson: { status: "ACTIVE" },
        reason: `Restored company "${restored.name}" from Read-Only Statutory Vault`,
        actorId: params.actorId,
      },
      tx
    );

    return { organization: restored, role: membership.role, switchedImmediately: switchImmediately };
  });
}

export interface CompanyDeleteImpact {
  organizationId: string;
  name: string;
  status: CompanyStatus;
  isOwner: boolean;
  counts: {
    postedVouchers: number;
    totalVouchers: number;
    salesInvoices: number;
    vendorBills: number;
    payrollRuns: number;
    taxFilings: number;
    editLogs: number;
    parties: number;
    items: number;
  };
  affectedUsers: Array<{
    userId: string;
    email: string;
    fullName: string;
    hasFallbackActiveOrg: boolean;
    fallbackOrganizationId: string | null;
    fallbackOrganizationName: string | null;
    fallbackRole: Role | null;
  }>;
  strandedUsersCount: number;
  canHardDelete: boolean;
  recommendedAction: "SAFE_HARD_DELETE" | "SHUT_OR_ARCHIVE" | "ADD_FALLBACK_COMPANY_FIRST" | "OWNER_REQUIRED";
  blockingReasons: string[];
}

export async function getCompanyDeleteImpact(params: {
  actorId: string;
  targetOrganizationId: string;
}): Promise<CompanyDeleteImpact> {
  const membership = await resolveActorMembership(params.actorId, params.targetOrganizationId);
  if (!membership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the target company.");
  }

  const org = membership.organization;
  const isOwner = membership.role === "OWNER";

  const [
    postedVouchers,
    totalVouchers,
    salesInvoices,
    vendorBills,
    payrollRuns,
    taxFilings,
    editLogs,
    parties,
    items,
    usersPointingToOrg,
  ] = await Promise.all([
    prisma.voucher.count({ where: { organizationId: org.id, status: "POSTED" } }),
    prisma.voucher.count({ where: { organizationId: org.id } }),
    prisma.salesInvoice.count({ where: { organizationId: org.id } }),
    prisma.vendorBill.count({ where: { organizationId: org.id } }),
    prisma.payrollRun.count({ where: { organizationId: org.id } }),
    prisma.taxReturnFiling.count({ where: { organizationId: org.id } }),
    prisma.editLog.count({ where: { organizationId: org.id } }),
    prisma.party.count({ where: { organizationId: org.id } }),
    prisma.item.count({ where: { organizationId: org.id } }),
    prisma.user.findMany({
      where: { organizationId: org.id },
      select: {
        id: true,
        email: true,
        fullName: true,
        memberships: {
          where: {
            organizationId: { not: org.id },
            organization: { status: "ACTIVE" },
          },
          include: { organization: { select: { id: true, name: true, status: true } } },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        },
      },
    }),
  ]);

  const affectedUsers = usersPointingToOrg.map((u) => {
    const fallback = u.memberships[0] ?? null;
    return {
      userId: u.id,
      email: u.email,
      fullName: u.fullName,
      hasFallbackActiveOrg: Boolean(fallback),
      fallbackOrganizationId: fallback?.organizationId ?? null,
      fallbackOrganizationName: fallback?.organization.name ?? null,
      fallbackRole: fallback?.role ?? null,
    };
  });

  const strandedUsers = affectedUsers.filter((u) => !u.hasFallbackActiveOrg);
  const blockingReasons: string[] = [];

  if (!isOwner) {
    blockingReasons.push("Only a company OWNER can permanently delete a company.");
  }

  if (postedVouchers > 0) {
    blockingReasons.push(
      `Company has ${postedVouchers} posted accounting voucher(s). Under Companies Act 2013 Section 128(5) (8-year book retention) and CGST Act 2017 Section 36 (6-year tax retention), permanent hard-delete is blocked. Use Shut Company (Ctrl+F3) or Archive (Read-Only Statutory Vault) instead.`
    );
  }

  if (strandedUsers.length > 0) {
    const emails = strandedUsers.map((u) => u.email).join(", ");
    blockingReasons.push(
      `${strandedUsers.length} user(s) (${emails}) have no other ACTIVE company membership. Deleting this company would cascade-delete their user accounts. Add them to another ACTIVE company first.`
    );
  }

  const canHardDelete = blockingReasons.length === 0;
  const recommendedAction = canHardDelete
    ? "SAFE_HARD_DELETE"
    : !isOwner
      ? "OWNER_REQUIRED"
      : postedVouchers > 0
        ? "SHUT_OR_ARCHIVE"
        : "ADD_FALLBACK_COMPANY_FIRST";

  return {
    organizationId: org.id,
    name: org.name,
    status: org.status,
    isOwner,
    counts: {
      postedVouchers,
      totalVouchers,
      salesInvoices,
      vendorBills,
      payrollRuns,
      taxFilings,
      editLogs,
      parties,
      items,
    },
    affectedUsers,
    strandedUsersCount: strandedUsers.length,
    canHardDelete,
    recommendedAction,
    blockingReasons,
  };
}

/**
 * Option A Strict CA & Legal Safe Company Hard-Delete:
 * - OWNER-only membership check
 * - Exact typed company name confirmation
 * - Strictly blocked if `postedVouchers > 0` (Companies Act Sec 128(5) & GST Sec 36)
 * - Cascade-safe: atomically reassigns ALL `User` rows pointing to target org inside `$transaction`
 *   so ZERO user accounts are cascade-deleted; blocks if ANY user lacks another ACTIVE company
 * - Writes permanent tombstone `EditLog` inside the actor's fallback active organization
 */
/**
 * Deletes org-scoped child records in strict reverse-topological FK order BEFORE
 * `tx.organization.delete(...)` so PostgreSQL never hits `ON DELETE RESTRICT` or
 * parent-first `NO ACTION` FK violations (e.g. `LedgerAccount -> AccountGroup [RESTRICT]`,
 * `VoucherLine -> LedgerAccount [RESTRICT]`, `BudgetLine -> LedgerAccount [RESTRICT]`, etc.).
 *
 * Caller MUST have already verified `livePostedCount === 0` and reassigned all `User` rows
 * inside the same `$transaction`.
 */
async function purgeEmptyCompanyDependencies(
  tx: Prisma.TransactionClient,
  organizationId: string
): Promise<void> {
  const where = { organizationId };

  // Phase 0: Business suite tables (child -> parent reverse-topological order before core ERP tables)
  const phase0SuiteDeletes: Array<() => Promise<unknown>> = [
    () => tx.signRecipient.deleteMany({ where }),
    () => tx.signEnvelope.deleteMany({ where }),
    () => tx.commerceOrderLine.deleteMany({ where }),
    () => tx.commerceOrder.deleteMany({ where }),
    () => tx.paymentTransaction.deleteMany({ where }),
    () => tx.paymentPage.deleteMany({ where }),
    () =>
      tx.practiceComplianceTask.deleteMany({
        where: { OR: [{ organizationId }, { clientOrganizationId: organizationId }] },
      }),
    () => tx.crmActivity.deleteMany({ where }),
    () => tx.crmDeal.deleteMany({ where }),
    () => tx.crmLead.deleteMany({ where }),
    () => tx.crmPipeline.deleteMany({ where }),
    () => tx.bookingAppointment.deleteMany({ where }),
    () => tx.bookingService.deleteMany({ where }),
    () => tx.loyaltyLedgerEntry.deleteMany({ where }),
    () => tx.loyaltyAccount.deleteMany({ where }),
    () => tx.loyaltyProgram.deleteMany({ where }),
    () => tx.formSubmission.deleteMany({ where }),
    () => tx.formSurvey.deleteMany({ where }),
    () => tx.eventRegistration.deleteMany({ where }),
    () => tx.eventWebinar.deleteMany({ where }),
    () => tx.courseEnrollment.deleteMany({ where }),
    () => tx.academyCourse.deleteMany({ where }),
    () => tx.communityPost.deleteMany({ where }),
    () => tx.communitySpace.deleteMany({ where }),
    () => tx.socialPost.deleteMany({ where }),
    () => tx.marketingCampaign.deleteMany({ where }),
    () => tx.webPublishAsset.deleteMany({ where }),
    () => tx.externalRecordLink.deleteMany({ where }),
    () => tx.integrationConnection.deleteMany({ where }),
  ];

  // Phase 1: Leaf operational & document tables (each cascades its own child line rows)
  const phase1Deletes: Array<() => Promise<unknown>> = [
    () => tx.voucher.deleteMany({ where }),
    () => tx.budget.deleteMany({ where }),
    () => tx.forexRevaluationRun.deleteMany({ where }),
    () => tx.expenseClaim.deleteMany({ where }),
    () => tx.customerSubscription.deleteMany({ where }),
    () => tx.salesQuote.deleteMany({ where }),
    () => tx.salesOrder.deleteMany({ where }),
    () => tx.deliveryChallan.deleteMany({ where }),
    () => tx.salesInvoice.deleteMany({ where }),
    () => tx.creditNote.deleteMany({ where }),
    () => tx.customerPayment.deleteMany({ where }),
    () => tx.purchaseOrder.deleteMany({ where }),
    () => tx.goodsReceiptNote.deleteMany({ where }),
    () => tx.vendorBill.deleteMany({ where }),
    () => tx.debitNote.deleteMany({ where }),
    () => tx.vendorPayment.deleteMany({ where }),
    () => tx.posInvoice.deleteMany({ where }),
    () => tx.posShift.deleteMany({ where }),
    () => tx.stockLedgerEntry.deleteMany({ where }),
    () => tx.putawayTask.deleteMany({ where }),
    () => tx.picklist.deleteMany({ where }),
    () => tx.package.deleteMany({ where }),
    () => tx.stockTransfer.deleteMany({ where }),
    () => tx.stockCount.deleteMany({ where }),
    () => tx.productionJournal.deleteMany({ where }),
    () => tx.jobCard.deleteMany({ where }),
    () => tx.productionOrder.deleteMany({ where }),
    () => tx.jobWorkOrder.deleteMany({ where }),
    () => tx.mrpRun.deleteMany({ where }),
    () => tx.routing.deleteMany({ where }),
    () => tx.billOfMaterial.deleteMany({ where }),
    () => tx.payrollRun.deleteMany({ where }),
    () => tx.salaryStructure.deleteMany({ where }),
    () => tx.fixedAsset.deleteMany({ where }),
    () => tx.donation.deleteMany({ where }),
    () => tx.bankAccount.deleteMany({ where }),
  ];

  // Phase 2: Intermediate masters holding RESTRICT / NO ACTION FKs to parent masters
  const phase2Deletes: Array<() => Promise<unknown>> = [
    () => tx.fixedAssetCategory.deleteMany({ where }),
    () => tx.subscriptionPlan.deleteMany({ where }),
    () => tx.expenseCategory.deleteMany({ where }),
    () => tx.item.deleteMany({ where }),
    () => tx.ledgerAccount.deleteMany({ where }),
    () => tx.accountGroup.deleteMany({ where }),
  ];

  for (const runDelete of [...phase0SuiteDeletes, ...phase1Deletes, ...phase2Deletes]) {
    await runDelete();
  }
}

export async function safeDeleteCompany(params: {
  actorId: string;
  currentOrganizationId: string;
  targetOrganizationId: string;
  confirmCompanyName: string;
}) {
  const impact = await getCompanyDeleteImpact({
    actorId: params.actorId,
    targetOrganizationId: params.targetOrganizationId,
  });

  if (!impact.isOwner) {
    throw new AuthError("Forbidden: only an Organization OWNER can permanently delete a company.", 403);
  }

  if (params.confirmCompanyName.trim().toLowerCase() !== impact.name.trim().toLowerCase()) {
    throw new Error(
      `Confirmation mismatch: type the exact company name "${impact.name}" to confirm deletion.`
    );
  }

  if (impact.counts.postedVouchers > 0) {
    throw new RecordLockError(
      `Hard-delete blocked: "${impact.name}" has ${impact.counts.postedVouchers} posted accounting voucher(s). Per Companies Act 2013 Sec 128(5) (8-year retention) and CGST Act Sec 36 (6-year retention), companies with posted books cannot be hard-deleted. Use Shut Company (Ctrl+F3) or Archive (Read-Only Statutory Vault) instead.`
    );
  }

  if (impact.strandedUsersCount > 0) {
    throw new Error(impact.blockingReasons.find((r) => r.includes("cascade-delete")) ?? "Cannot delete: one or more users have no fallback ACTIVE company.");
  }

  // Resolve actor's fallback ACTIVE organization (for tombstone EditLog & session switch)
  const actorFallbackMembership = await prisma.organizationMembership.findFirst({
    where: {
      userId: params.actorId,
      organizationId: { not: params.targetOrganizationId },
      organization: { status: "ACTIVE" },
    },
    include: { organization: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });

  if (!actorFallbackMembership) {
    throw new Error(
      "Cannot delete your only ACTIVE company. Create or re-open another ACTIVE company first so your user account and statutory tombstone audit log are preserved."
    );
  }

  const result = await prisma.$transaction(
    async (tx) => {
      // Re-verify inside transaction to eliminate race conditions with concurrent postings
      const livePostedCount = await tx.voucher.count({
        where: { organizationId: params.targetOrganizationId, status: "POSTED" },
      });
      if (livePostedCount > 0) {
        throw new RecordLockError(
          `Hard-delete aborted: ${livePostedCount} posted voucher(s) detected in "${impact.name}". Use Shut (Ctrl+F3) or Archive instead.`
        );
      }

      // Re-query affected users inside the transaction to guarantee zero cascade-deleted users
      const liveUsers = await tx.user.findMany({
        where: { organizationId: params.targetOrganizationId },
        select: {
          id: true,
          email: true,
          memberships: {
            where: {
              organizationId: { not: params.targetOrganizationId },
              organization: { status: "ACTIVE" },
            },
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          },
        },
      });

      for (const u of liveUsers) {
        const fb = u.memberships[0];
        if (!fb) {
          throw new Error(
            `Cannot delete "${impact.name}": user "${u.email}" has no other ACTIVE organization membership and would be cascade-deleted.`
          );
        }
        await tx.user.update({
          where: { id: u.id },
          data: {
            organizationId: fb.organizationId,
            role: fb.role,
          },
        });
      }

      await purgeEmptyCompanyDependencies(tx, params.targetOrganizationId);

      await tx.organization.delete({
        where: { id: params.targetOrganizationId },
      });

      await recordEditLog(
        {
          organizationId: actorFallbackMembership.organizationId,
          entityType: "Organization",
          entityId: params.targetOrganizationId,
          action: "CANCEL",
          previousJson: {
            deletedOrganizationId: params.targetOrganizationId,
            deletedOrganizationName: impact.name,
            counts: impact.counts,
          },
          nextJson: {
            deleted: true,
            reassignedUserCount: liveUsers.length,
            fallbackOrganizationId: actorFallbackMembership.organizationId,
          },
          reason: `Hard-deleted empty/sandbox company "${impact.name}" (0 posted vouchers); safely reassigned ${liveUsers.length} user(s)`,
          actorId: params.actorId,
        },
        tx
      );

      return {
        deletedOrganizationId: params.targetOrganizationId,
        deletedOrganizationName: impact.name,
        reassignedUserCount: liveUsers.length,
        fallbackOrganizationId: actorFallbackMembership.organizationId,
        fallbackOrganizationName: actorFallbackMembership.organization.name,
        fallbackRole: actorFallbackMembership.role,
        switchedSession: params.currentOrganizationId === params.targetOrganizationId,
      };
    },
    { maxWait: 20000, timeout: 45000 }
  );

  return result;
}

// ============================================================================
// TALLYPRIME GROUP COMPANY CONSOLIDATION
// ============================================================================

export async function createGroupCompany(params: {
  actorId: string;
  actorRole: ErpRole;
  ownerOrganizationId: string;
  name: string;
  reportingCurrencyCode?: string;
  description?: string | null;
  members: Array<{ memberOrganizationId: string; ownershipPct?: string | number }>;
}) {
  const ownerMembership = await resolveActorMembership(params.actorId, params.ownerOrganizationId);
  if (!ownerMembership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the active company.");
  }
  if (!hasPermission(ownerMembership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' to create a Group Company.", 403);
  }
  if (ownerMembership.organization.status !== "ACTIVE") {
    throw new RecordLockError(
      `Company "${ownerMembership.organization.name}" is ${ownerMembership.organization.status}. Re-open or restore it before creating a Group Company.`
    );
  }

  const trimmedName = params.name.trim();
  if (trimmedName.length < 2) {
    throw new Error("Group Company name must be at least 2 characters.");
  }

  const dedupedMembers = Array.from(
    new Map(params.members.map((m) => [m.memberOrganizationId, m])).values()
  );
  if (dedupedMembers.length < 2) {
    throw new Error("A Group Company requires at least 2 distinct member companies.");
  }

  // Verify actor has membership in EVERY member company (anti-IDOR)
  const memberOrgIds = dedupedMembers.map((m) => m.memberOrganizationId);
  const actorMemberships = await prisma.organizationMembership.findMany({
    where: {
      userId: params.actorId,
      organizationId: { in: memberOrgIds },
    },
    select: { organizationId: true },
  });
  const accessibleSet = new Set(actorMemberships.map((m) => m.organizationId));
  accessibleSet.add(ownerMembership.organizationId);
  for (const orgId of memberOrgIds) {
    if (!accessibleSet.has(orgId)) {
      throw new TenantOwnershipError(
        `Access denied: you do not have membership in member company "${orgId}".`
      );
    }
  }

  const currency = (params.reportingCurrencyCode ?? "INR").trim().toUpperCase();

  return prisma.$transaction(async (tx) => {
    const group = await tx.groupCompany.create({
      data: {
        organizationId: params.ownerOrganizationId,
        name: trimmedName,
        reportingCurrencyCode: currency,
        description: params.description?.trim() || null,
        createdById: params.actorId,
        members: {
          create: dedupedMembers.map((m) => {
            const pct = roundMoney(String(m.ownershipPct ?? 100), 2);
            if (pct.lte(0) || pct.gt(100)) {
              throw new Error("Member ownershipPct must be between 0.01 and 100.00.");
            }
            return {
              memberOrganizationId: m.memberOrganizationId,
              ownershipPct: pct.toFixed(2),
            };
          }),
        },
      },
      include: {
        members: {
          include: {
            memberOrganization: {
              select: {
                id: true,
                name: true,
                baseCurrencyCode: true,
                activeTaxRegime: true,
                status: true,
              },
            },
          },
        },
      },
    });

    await recordEditLog(
      {
        organizationId: params.ownerOrganizationId,
        entityType: "GroupCompany",
        entityId: group.id,
        action: "CREATE",
        nextJson: {
          name: group.name,
          reportingCurrencyCode: group.reportingCurrencyCode,
          memberOrganizationIds: memberOrgIds,
        },
        reason: `Created Group Company "${group.name}" consolidating ${memberOrgIds.length} member companies`,
        actorId: params.actorId,
      },
      tx
    );

    return group;
  });
}

export async function listGroupCompanies(params: {
  actorId: string;
  organizationId: string;
}) {
  const userMemberships = await prisma.organizationMembership.findMany({
    where: { userId: params.actorId },
    select: { organizationId: true },
  });
  const accessibleIds = Array.from(
    new Set([params.organizationId, ...userMemberships.map((m) => m.organizationId)])
  );

  return prisma.groupCompany.findMany({
    where: {
      organizationId: { in: accessibleIds },
    },
    include: {
      members: {
        include: {
          memberOrganization: {
            select: {
              id: true,
              name: true,
              baseCurrencyCode: true,
              activeTaxRegime: true,
              status: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Deletes ONLY the Group Company consolidation wrapper.
 * All underlying member `Organization` companies remain 100% preserved untouched.
 */
export async function deleteGroupCompany(params: {
  actorId: string;
  actorRole: ErpRole;
  organizationId: string;
  groupCompanyId: string;
}) {
  const group = await prisma.groupCompany.findUnique({
    where: { id: params.groupCompanyId },
    include: {
      organization: { select: { id: true, name: true, status: true } },
      members: {
        include: {
          memberOrganization: { select: { id: true, name: true } },
        },
      },
    },
  });
  if (!group) {
    throw new TenantOwnershipError("Group Company not found.");
  }

  const ownerMembership = await resolveActorMembership(params.actorId, group.organizationId);
  if (!ownerMembership) {
    throw new TenantOwnershipError("Access denied: you are not a member of the Group Company's owning organization.");
  }
  if (!hasPermission(ownerMembership.role, "org:manage")) {
    throw new AuthError("Forbidden: missing permission 'org:manage' to delete a Group Company.", 403);
  }
  if (ownerMembership.organization.status !== "ACTIVE") {
    throw new RecordLockError(
      `Owning company "${ownerMembership.organization.name}" is ${ownerMembership.organization.status}. Re-open or restore it before modifying Group Companies.`
    );
  }

  const preservedMembers = group.members.map((m) => ({
    organizationId: m.memberOrganization.id,
    name: m.memberOrganization.name,
  }));

  await prisma.$transaction(async (tx) => {
    await tx.groupCompany.delete({
      where: { id: group.id },
    });

    await recordEditLog(
      {
        organizationId: group.organizationId,
        entityType: "GroupCompany",
        entityId: group.id,
        action: "CANCEL",
        previousJson: { name: group.name, members: preservedMembers },
        nextJson: { deletedGroupWrapper: true, memberCompaniesPreserved: true },
        reason: `Deleted Group Company wrapper "${group.name}" (all ${preservedMembers.length} member companies preserved intact)`,
        actorId: params.actorId,
      },
      tx
    );
  });

  return {
    deletedGroupCompanyId: group.id,
    deletedGroupCompanyName: group.name,
    preservedMemberCompanies: preservedMembers,
  };
}

export interface ConsolidatedMemberInput {
  organizationId: string;
  name: string;
  baseCurrencyCode: string;
  status: string;
  ownershipPct: string;
  fxRateToReporting: string;
  fxRateMissing: boolean;
  tbRows: TrialBalanceRow[];
  cashClosing: string;
}

/**
 * Pure decimal.js multi-company consolidation engine for TallyPrime Group Companies.
 * Converts each member company's TB rows into reporting currency, aggregates by account code,
 * preserves exact SUM(Dr) === SUM(Cr), and builds Alt+N side-by-side member comparison columns.
 */
export function consolidateMemberTrialBalances(params: {
  reportingCurrencyCode: string;
  members: ConsolidatedMemberInput[];
}) {
  const merged = new Map<
    string,
    {
      code: string;
      name: string;
      nature: TrialBalanceRow["nature"];
      groupName: string;
      scheduleIIICode: string | null;
      closingDebit: ReturnType<typeof d>;
      closingCredit: ReturnType<typeof d>;
      byMember: Record<string, string>;
    }
  >();

  const memberComparisons: Array<{
    organizationId: string;
    name: string;
    baseCurrencyCode: string;
    status: string;
    ownershipPct: string;
    fxRateToReporting: string;
    fxRateMissing: boolean;
    totalIncome: string;
    totalExpense: string;
    netProfit: string;
    totalAssets: string;
    totalLiabilities: string;
    totalEquityIncludingProfit: string;
    cashClosing: string;
  }> = [];

  for (const m of params.members) {
    const rate = d(m.fxRateToReporting);
    let mIncome = d(0);
    let mExpense = d(0);
    let mAssets = d(0);
    let mLiab = d(0);
    let mEquity = d(0);
    let preFxDr = d(0);
    let preFxCr = d(0);
    let postFxDr = d(0);
    let postFxCr = d(0);

    for (const row of m.tbRows) {
      preFxDr = preFxDr.plus(d(row.closingDebit));
      preFxCr = preFxCr.plus(d(row.closingCredit));

      const dr = roundMoney(mulMoney(row.closingDebit, rate, 4), 2);
      const cr = roundMoney(mulMoney(row.closingCredit, rate, 4), 2);
      postFxDr = postFxDr.plus(dr);
      postFxCr = postFxCr.plus(cr);
      const netDr = dr.minus(cr);

      if (row.nature === "INCOME") mIncome = mIncome.plus(cr.minus(dr));
      if (row.nature === "EXPENSE") mExpense = mExpense.plus(dr.minus(cr));
      if (row.nature === "ASSET") mAssets = mAssets.plus(dr.minus(cr));
      if (row.nature === "LIABILITY") mLiab = mLiab.plus(cr.minus(dr));
      if (row.nature === "EQUITY") mEquity = mEquity.plus(cr.minus(dr));

      const key = `${row.code}::${row.nature}`;
      const cur = merged.get(key) ?? {
        code: row.code,
        name: row.name,
        nature: row.nature,
        groupName: row.groupName,
        scheduleIIICode: row.scheduleIIICode,
        closingDebit: d(0),
        closingCredit: d(0),
        byMember: {},
      };

      // Net each member's converted balance into the consolidated row
      const signedTotal = cur.closingDebit.minus(cur.closingCredit).plus(netDr);
      cur.closingDebit = signedTotal.gte(0) ? signedTotal : d(0);
      cur.closingCredit = signedTotal.lt(0) ? signedTotal.abs() : d(0);
      cur.byMember[m.organizationId] = toMoneyString(netDr);
      merged.set(key, cur);
    }

    // Ind AS 21 / IAS 21: When a member's pre-FX TB is balanced but per-line FX conversion
    // rounding creates a fractional translation delta, record it transparently in FCTR (3190).
    if (isEqualMoney(preFxDr, preFxCr) && !isEqualMoney(postFxDr, postFxCr)) {
      const fxNetDrToPost = postFxCr.minus(postFxDr); // positive => DR to FCTR, negative => CR to FCTR
      const fctrKey = "3190::EQUITY";
      const fctr = merged.get(fctrKey) ?? {
        code: "3190",
        name: "Foreign Currency Translation Reserve (FCTR)",
        nature: "EQUITY" as const,
        groupName: "Reserves & Surplus",
        scheduleIIICode: "BS_EQ_RES",
        closingDebit: d(0),
        closingCredit: d(0),
        byMember: {},
      };
      const signedTotal = fctr.closingDebit.minus(fctr.closingCredit).plus(fxNetDrToPost);
      fctr.closingDebit = signedTotal.gte(0) ? signedTotal : d(0);
      fctr.closingCredit = signedTotal.lt(0) ? signedTotal.abs() : d(0);
      fctr.byMember[m.organizationId] = toMoneyString(fxNetDrToPost);
      merged.set(fctrKey, fctr);
      mEquity = mEquity.minus(fxNetDrToPost);
    }

    const mNetProfit = mIncome.minus(mExpense);
    memberComparisons.push({
      organizationId: m.organizationId,
      name: m.name,
      baseCurrencyCode: m.baseCurrencyCode,
      status: m.status,
      ownershipPct: m.ownershipPct,
      fxRateToReporting: rate.toFixed(6),
      fxRateMissing: m.fxRateMissing,
      totalIncome: toMoneyString(mIncome),
      totalExpense: toMoneyString(mExpense),
      netProfit: toMoneyString(mNetProfit),
      totalAssets: toMoneyString(mAssets),
      totalLiabilities: toMoneyString(mLiab),
      totalEquityIncludingProfit: toMoneyString(mEquity.plus(mNetProfit)),
      cashClosing: toMoneyString(roundMoney(mulMoney(m.cashClosing, rate, 4), 2)),
    });
  }

  let grandDebit = d(0);
  let grandCredit = d(0);
  let consIncome = d(0);
  let consExpense = d(0);
  let consAssets = d(0);
  let consLiab = d(0);
  let consEquity = d(0);

  const consolidatedRows = Array.from(merged.values())
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((entry) => {
      grandDebit = grandDebit.plus(entry.closingDebit);
      grandCredit = grandCredit.plus(entry.closingCredit);
      if (entry.nature === "INCOME") consIncome = consIncome.plus(entry.closingCredit.minus(entry.closingDebit));
      if (entry.nature === "EXPENSE") consExpense = consExpense.plus(entry.closingDebit.minus(entry.closingCredit));
      if (entry.nature === "ASSET") consAssets = consAssets.plus(entry.closingDebit.minus(entry.closingCredit));
      if (entry.nature === "LIABILITY") consLiab = consLiab.plus(entry.closingCredit.minus(entry.closingDebit));
      if (entry.nature === "EQUITY") consEquity = consEquity.plus(entry.closingCredit.minus(entry.closingDebit));

      return {
        code: entry.code,
        name: entry.name,
        nature: entry.nature,
        groupName: entry.groupName,
        scheduleIIICode: entry.scheduleIIICode,
        closingDebit: toMoneyString(entry.closingDebit),
        closingCredit: toMoneyString(entry.closingCredit),
        byMember: entry.byMember,
      };
    });

  const consNetProfit = consIncome.minus(consExpense);
  const consCash = memberComparisons.reduce((acc, m) => acc.plus(d(m.cashClosing)), d(0));

  return {
    reportingCurrencyCode: params.reportingCurrencyCode,
    summary: {
      totalIncome: toMoneyString(consIncome),
      totalExpense: toMoneyString(consExpense),
      netProfit: toMoneyString(consNetProfit),
      totalAssets: toMoneyString(consAssets),
      totalLiabilities: toMoneyString(consLiab),
      totalEquityIncludingProfit: toMoneyString(consEquity.plus(consNetProfit)),
      cashClosing: toMoneyString(consCash),
    },
    trialBalance: {
      rows: consolidatedRows,
      totals: {
        closingDebit: toMoneyString(grandDebit),
        closingCredit: toMoneyString(grandCredit),
        isBalanced: toMoneyString(grandDebit) === toMoneyString(grandCredit),
      },
    },
    memberComparisons,
  };
}

export async function getConsolidatedGroupFinancials(params: {
  actorId: string;
  groupCompanyId: string;
  fromDate?: Date;
  asOfDate?: Date;
}) {
  const group = await prisma.groupCompany.findUnique({
    where: { id: params.groupCompanyId },
    include: {
      members: {
        include: {
          memberOrganization: {
            select: {
              id: true,
              name: true,
              baseCurrencyCode: true,
              status: true,
            },
          },
        },
      },
    },
  });

  if (!group) {
    throw new Error("Group Company not found.");
  }

  // Verify actor membership in owner org and ALL member orgs (anti-IDOR)
  const requiredOrgIds = Array.from(
    new Set([group.organizationId, ...group.members.map((m) => m.memberOrganizationId)])
  );
  const memberships = await prisma.organizationMembership.findMany({
    where: {
      userId: params.actorId,
      organizationId: { in: requiredOrgIds },
    },
    select: { organizationId: true },
  });
  const allowedSet = new Set(memberships.map((m) => m.organizationId));
  for (const reqId of requiredOrgIds) {
    if (!allowedSet.has(reqId)) {
      throw new TenantOwnershipError(
        `Access denied: you lack membership in company "${reqId}" included in this Group Company.`
      );
    }
  }

  const reportingCurrency = group.reportingCurrencyCode.toUpperCase();
  const memberInputs: ConsolidatedMemberInput[] = [];

  for (const member of group.members) {
    const org = member.memberOrganization;
    const fsData = await getFinancialStatements({
      organizationId: org.id,
      fromDate: params.fromDate,
      asOfDate: params.asOfDate,
    });

    let fxRate = "1.000000";
    let fxRateMissing = false;
    if (org.baseCurrencyCode.toUpperCase() !== reportingCurrency) {
      const rateRow = await prisma.exchangeRate.findFirst({
        where: {
          organizationId: { in: [group.organizationId, org.id] },
          fromCurrency: org.baseCurrencyCode.toUpperCase(),
          toCurrency: reportingCurrency,
          ...(params.asOfDate ? { effectiveDate: { lte: params.asOfDate } } : {}),
        },
        orderBy: { effectiveDate: "desc" },
      });
      if (rateRow) {
        fxRate = rateRow.rate.toString();
      } else {
        fxRateMissing = true;
      }
    }

    memberInputs.push({
      organizationId: org.id,
      name: org.name,
      baseCurrencyCode: org.baseCurrencyCode,
      status: org.status,
      ownershipPct: member.ownershipPct.toString(),
      fxRateToReporting: fxRate,
      fxRateMissing,
      tbRows: fsData.trialBalance.rows,
      cashClosing: fsData.cashFlow.cashAndBankClosing,
    });
  }

  const consolidated = consolidateMemberTrialBalances({
    reportingCurrencyCode: reportingCurrency,
    members: memberInputs,
  });

  return {
    groupCompany: {
      id: group.id,
      name: group.name,
      reportingCurrencyCode: reportingCurrency,
      description: group.description,
      memberCount: group.members.length,
    },
    period: {
      fromDate: params.fromDate ? params.fromDate.toISOString().slice(0, 10) : null,
      asOfDate: (params.asOfDate ?? new Date()).toISOString().slice(0, 10),
    },
    ...consolidated,
  };
}
