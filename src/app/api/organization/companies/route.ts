import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession, setSessionCookie } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import {
  alterCompanyProfile,
  archiveCompany,
  createCompanyWithSetup,
  createGroupCompany,
  deleteGroupCompany,
  getCompanyDeleteImpact,
  getConsolidatedGroupFinancials,
  listGroupCompanies,
  reopenCompany,
  restoreArchivedCompany,
  safeDeleteCompany,
  shutCompany,
  updateCompanyFeaturesAndConfig,
} from "@/lib/erp/company-lifecycle";
import {
  splitCompanyByFiscalYear,
  verifyCompanyDataBeforeSplit,
} from "@/lib/accounting/fy-split-service";
import type { ErpRole } from "@/types/auth";

const taxRegimeEnum = z.enum([
  "INDIA_GST",
  "US_SALES_TAX",
  "UK_EU_VAT",
  "GLOBAL_CUSTOM",
]);

const createCompanySchema = z.object({
  action: z.literal("CREATE").optional(),
  name: z.string().min(2),
  legalName: z.string().nullable().optional(),
  baseCurrencyCode: z.string().min(3).max(5).default("INR"),
  activeTaxRegime: taxRegimeEnum.default("INDIA_GST"),
  gstin: z.string().nullable().optional(),
  pan: z.string().nullable().optional(),
  tan: z.string().nullable().optional(),
  cin: z.string().nullable().optional(),
  ein: z.string().nullable().optional(),
  vatNumber: z.string().nullable().optional(),
  msmeUdyamNumber: z.string().nullable().optional(),
  lutNumber: z.string().nullable().optional(),
  lutValidUntil: z.string().nullable().optional(),
  fyStartMonth: z.coerce.number().int().min(1).max(12).optional(),
  booksBeginningFrom: z.string().nullable().optional(),
  featureFlagsJson: z.record(z.unknown()).optional(),
  uiConfigJson: z.record(z.unknown()).optional(),
  switchImmediately: z.boolean().default(true),
});

const switchCompanySchema = z.object({
  action: z.literal("SWITCH"),
  organizationId: z.string().min(1),
});

const alterCompanySchema = z.object({
  action: z.enum(["UPDATE_PROFILE", "ALTER"]),
  organizationId: z.string().min(1).optional(),
  name: z.string().min(2).optional(),
  legalName: z.string().nullable().optional(),
  gstin: z.string().nullable().optional(),
  pan: z.string().nullable().optional(),
  tan: z.string().nullable().optional(),
  cin: z.string().nullable().optional(),
  ein: z.string().nullable().optional(),
  vatNumber: z.string().nullable().optional(),
  msmeUdyamNumber: z.string().nullable().optional(),
  lutNumber: z.string().nullable().optional(),
  lutValidUntil: z.string().nullable().optional(),
  fyStartMonth: z.coerce.number().int().min(1).max(12).optional(),
  booksBeginningFrom: z.string().nullable().optional(),
  logoUrl: z.string().nullable().optional(),
  templatePrefsJson: z.record(z.unknown()).optional(),
});

const updateFeaturesSchema = z.object({
  action: z.literal("UPDATE_FEATURES"),
  organizationId: z.string().min(1).optional(),
  featureFlagsJson: z.record(z.unknown()).optional(),
  uiConfigJson: z.record(z.unknown()).optional(),
});

const shutCompanySchema = z.object({
  action: z.literal("SHUT"),
  organizationId: z.string().min(1).optional(),
  reason: z.string().max(300).nullable().optional(),
});

const reopenCompanySchema = z.object({
  action: z.literal("REOPEN"),
  organizationId: z.string().min(1),
  switchImmediately: z.boolean().default(true),
});

const archiveCompanySchema = z.object({
  action: z.literal("ARCHIVE"),
  organizationId: z.string().min(1).optional(),
  reason: z.string().max(300).nullable().optional(),
});

const restoreCompanySchema = z.object({
  action: z.literal("RESTORE"),
  organizationId: z.string().min(1),
  switchImmediately: z.boolean().default(false),
});

const deleteImpactSchema = z.object({
  action: z.literal("DELETE_IMPACT"),
  organizationId: z.string().min(1),
});

const deleteCompanySchema = z.object({
  action: z.literal("DELETE").optional(),
  organizationId: z.string().min(1),
  confirmCompanyName: z.string().min(1),
});

const verifySplitSchema = z.object({
  action: z.literal("VERIFY_SPLIT"),
  organizationId: z.string().min(1).optional(),
  splitDate: z.string().min(8),
});

const splitFySchema = z.object({
  action: z.literal("SPLIT_FY"),
  organizationId: z.string().min(1).optional(),
  splitDate: z.string().min(8),
  newCompanyName: z.string().min(2).optional(),
  carryForwardMasters: z.boolean().default(true),
});

const groupCompanyCreateSchema = z.object({
  action: z.literal("GROUP_COMPANY"),
  subAction: z.literal("CREATE").default("CREATE"),
  name: z.string().min(2),
  reportingCurrencyCode: z.string().min(3).max(5).default("INR"),
  description: z.string().max(300).nullable().optional(),
  members: z
    .array(
      z.object({
        memberOrganizationId: z.string().min(1),
        ownershipPct: z.union([z.number(), z.string()]).default(100),
      })
    )
    .min(2),
});

const groupCompanyDeleteSchema = z.object({
  action: z.literal("GROUP_COMPANY"),
  subAction: z.literal("DELETE"),
  groupCompanyId: z.string().min(1),
});

const consolidatedSchema = z.object({
  action: z.literal("CONSOLIDATED"),
  groupCompanyId: z.string().min(1),
  fromDate: z.string().optional(),
  asOfDate: z.string().optional(),
});

function parseOptionalDate(val: string | null | undefined): Date | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || !val.trim()) return null;
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date value "${val}".`);
  }
  return parsed;
}

function parseRequiredDate(val: string, label: string, boundary?: "start" | "end"): Date {
  const normalized =
    boundary && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())
      ? `${val.trim()}${boundary === "end" ? "T23:59:59.999Z" : "T00:00:00.000Z"}`
      : val;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid ${label} "${val}". Expected YYYY-MM-DD format.`);
  }
  return parsed;
}

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const url = new URL(req.url);
    const action = url.searchParams.get("action");

    if (action === "DELETE_IMPACT") {
      const targetOrgId = url.searchParams.get("organizationId") || session.organizationId;
      const impact = await getCompanyDeleteImpact({
        actorId: session.userId,
        targetOrganizationId: targetOrgId,
      });
      return NextResponse.json({ impact });
    }

    if (action === "CONSOLIDATED") {
      const groupCompanyId = url.searchParams.get("groupCompanyId") || "";
      if (!groupCompanyId) {
        return NextResponse.json({ error: "groupCompanyId query parameter is required." }, { status: 400 });
      }
      const fromParam = url.searchParams.get("fromDate");
      const asOfParam = url.searchParams.get("asOfDate");
      const fromDate = fromParam
        ? /^\d{4}-\d{2}-\d{2}$/.test(fromParam.trim())
          ? new Date(`${fromParam.trim()}T00:00:00.000Z`)
          : new Date(fromParam)
        : undefined;
      const asOfDate = asOfParam
        ? /^\d{4}-\d{2}-\d{2}$/.test(asOfParam.trim())
          ? new Date(`${asOfParam.trim()}T23:59:59.999Z`)
          : new Date(asOfParam)
        : undefined;
      if (fromDate && Number.isNaN(fromDate.getTime())) {
        return NextResponse.json({ error: `Invalid fromDate "${fromParam}".` }, { status: 400 });
      }
      if (asOfDate && Number.isNaN(asOfDate.getTime())) {
        return NextResponse.json({ error: `Invalid asOfDate "${asOfParam}".` }, { status: 400 });
      }
      const consolidated = await getConsolidatedGroupFinancials({
        actorId: session.userId,
        groupCompanyId,
        fromDate,
        asOfDate,
      });
      return NextResponse.json({ consolidated });
    }

    const currentOrg = await prisma.organization.findUniqueOrThrow({
      where: { id: session.organizationId },
    });

    let companies: Array<{
      organizationId: string;
      name: string;
      legalName: string | null;
      baseCurrencyCode: string;
      activeTaxRegime: string;
      status: string;
      gstin: string | null;
      pan: string | null;
      tan: string | null;
      cin: string | null;
      ein: string | null;
      vatNumber: string | null;
      msmeUdyamNumber: string | null;
      lutNumber: string | null;
      lutValidUntil: Date | null;
      fyStartMonth: number;
      booksBeginningFrom: Date | null;
      logoUrl: string | null;
      shutAt: Date | null;
      shutReason: string | null;
      archivedAt: Date | null;
      featureFlagsJson: unknown;
      uiConfigJson: unknown;
      role: string;
      isOpenInWorkspace: boolean;
      lastAccessedAt: Date | null;
      isCurrent: boolean;
    }> = [];

    try {
      const memberships = await prisma.organizationMembership.findMany({
        where: { userId: session.userId },
        include: { organization: true },
        orderBy: { createdAt: "asc" },
      });
      if (memberships.length > 0) {
        companies = memberships.map((m) => ({
          organizationId: m.organizationId,
          name: m.organization.name,
          legalName: m.organization.legalName,
          baseCurrencyCode: m.organization.baseCurrencyCode,
          activeTaxRegime: m.organization.activeTaxRegime,
          status: m.organization.status,
          gstin: m.organization.gstin,
          pan: m.organization.pan,
          tan: m.organization.tan,
          cin: m.organization.cin,
          ein: m.organization.ein,
          vatNumber: m.organization.vatNumber,
          msmeUdyamNumber: m.organization.msmeUdyamNumber,
          lutNumber: m.organization.lutNumber,
          lutValidUntil: m.organization.lutValidUntil,
          fyStartMonth: m.organization.fyStartMonth,
          booksBeginningFrom: m.organization.booksBeginningFrom,
          logoUrl: m.organization.logoUrl,
          shutAt: m.organization.shutAt,
          shutReason: m.organization.shutReason,
          archivedAt: m.organization.archivedAt,
          featureFlagsJson: m.organization.featureFlagsJson,
          uiConfigJson: m.organization.uiConfigJson,
          role: m.role,
          isOpenInWorkspace: m.isOpenInWorkspace,
          lastAccessedAt: m.lastAccessedAt,
          isCurrent: m.organizationId === session.organizationId,
        }));
      }
    } catch {
      // Fallback if OrganizationMembership migration is pending
    }

    if (companies.length === 0) {
      companies = [
        {
          organizationId: currentOrg.id,
          name: currentOrg.name,
          legalName: currentOrg.legalName,
          baseCurrencyCode: currentOrg.baseCurrencyCode,
          activeTaxRegime: currentOrg.activeTaxRegime,
          status: currentOrg.status,
          gstin: currentOrg.gstin,
          pan: currentOrg.pan,
          tan: currentOrg.tan,
          cin: currentOrg.cin,
          ein: currentOrg.ein,
          vatNumber: currentOrg.vatNumber,
          msmeUdyamNumber: currentOrg.msmeUdyamNumber,
          lutNumber: currentOrg.lutNumber,
          lutValidUntil: currentOrg.lutValidUntil,
          fyStartMonth: currentOrg.fyStartMonth,
          booksBeginningFrom: currentOrg.booksBeginningFrom,
          logoUrl: currentOrg.logoUrl,
          shutAt: currentOrg.shutAt,
          shutReason: currentOrg.shutReason,
          archivedAt: currentOrg.archivedAt,
          featureFlagsJson: currentOrg.featureFlagsJson,
          uiConfigJson: currentOrg.uiConfigJson,
          role: session.role,
          isOpenInWorkspace: true,
          lastAccessedAt: null,
          isCurrent: true,
        },
      ];
    }

    const groupCompanies = await listGroupCompanies({
      actorId: session.userId,
      organizationId: session.organizationId,
    }).catch(() => []);

    return NextResponse.json({
      currentOrganization: currentOrg,
      companies,
      groupCompanies,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load companies", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("org:manage");
    const body = await req.json();
    const input = createCompanySchema.parse(body);

    const created = await createCompanyWithSetup({
      actorId: session.userId,
      actorRole: session.role,
      currentOrganizationId: session.organizationId,
      preferredUxMode: session.preferredUxMode,
      name: input.name,
      legalName: input.legalName,
      baseCurrencyCode: input.baseCurrencyCode,
      activeTaxRegime: input.activeTaxRegime,
      gstin: input.gstin,
      pan: input.pan,
      tan: input.tan,
      cin: input.cin,
      ein: input.ein,
      vatNumber: input.vatNumber,
      msmeUdyamNumber: input.msmeUdyamNumber,
      lutNumber: input.lutNumber,
      lutValidUntil: parseOptionalDate(input.lutValidUntil),
      fyStartMonth: input.fyStartMonth,
      booksBeginningFrom: parseOptionalDate(input.booksBeginningFrom),
      featureFlagsJson: input.featureFlagsJson,
      uiConfigJson: input.uiConfigJson,
      switchImmediately: input.switchImmediately,
    });

    if (created.switchedImmediately) {
      await setSessionCookie({
        ...session,
        organizationId: created.organization.id,
        role: "OWNER",
        organizationStatus: "ACTIVE",
      });
    }

    return NextResponse.json(
      { organization: created.organization, fiscalYearCode: created.fiscalYearCode },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to create company", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession();
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action ?? "");

    if (action === "SWITCH") {
      const input = switchCompanySchema.parse(body);
      const membership = await prisma.organizationMembership.findUnique({
        where: {
          userId_organizationId: {
            userId: session.userId,
            organizationId: input.organizationId,
          },
        },
        include: { organization: true },
      });
      if (!membership) {
        return NextResponse.json({ error: "Access denied for target company" }, { status: 403 });
      }
      await prisma.$transaction([
        prisma.user.update({
          where: { id: session.userId },
          data: { organizationId: membership.organizationId, role: membership.role },
        }),
        prisma.organizationMembership.update({
          where: { id: membership.id },
          data: { lastAccessedAt: new Date(), isOpenInWorkspace: true },
        }),
      ]);
      await setSessionCookie({
        ...session,
        organizationId: membership.organizationId,
        role: membership.role,
        organizationStatus: membership.organization.status,
      });
      return NextResponse.json({ organization: membership.organization, role: membership.role });
    }

    if (action === "DELETE_IMPACT") {
      const input = deleteImpactSchema.parse(body);
      const impact = await getCompanyDeleteImpact({
        actorId: session.userId,
        targetOrganizationId: input.organizationId,
      });
      return NextResponse.json({ impact });
    }

    if (action === "VERIFY_SPLIT") {
      const input = verifySplitSchema.parse(body);
      const verification = await verifyCompanyDataBeforeSplit({
        organizationId: input.organizationId ?? session.organizationId,
        splitDate: parseRequiredDate(input.splitDate, "splitDate"),
        actorId: session.userId,
      });
      return NextResponse.json({ verification });
    }

    if (action === "CONSOLIDATED") {
      const input = consolidatedSchema.parse(body);
      const consolidated = await getConsolidatedGroupFinancials({
        actorId: session.userId,
        groupCompanyId: input.groupCompanyId,
        fromDate: input.fromDate ? parseRequiredDate(input.fromDate, "fromDate", "start") : undefined,
        asOfDate: input.asOfDate ? parseRequiredDate(input.asOfDate, "asOfDate", "end") : undefined,
      });
      return NextResponse.json({ consolidated });
    }

    if (action === "SHUT") {
      const input = shutCompanySchema.parse(body);
      const result = await shutCompany({
        actorId: session.userId,
        currentOrganizationId: session.organizationId,
        targetOrganizationId: input.organizationId ?? session.organizationId,
        reason: input.reason,
      });
      if (result.switchedToOrganizationId && result.switchedToRole) {
        await setSessionCookie({
          ...session,
          organizationId: result.switchedToOrganizationId,
          role: result.switchedToRole as ErpRole,
          organizationStatus: "ACTIVE",
        });
      } else if ((input.organizationId ?? session.organizationId) === session.organizationId) {
        await setSessionCookie({
          ...session,
          organizationStatus: "SHUT",
        });
      }
      return NextResponse.json(result);
    }

    if (action === "REOPEN") {
      const input = reopenCompanySchema.parse(body);
      const result = await reopenCompany({
        actorId: session.userId,
        targetOrganizationId: input.organizationId,
        switchImmediately: input.switchImmediately,
      });
      if (result.switchedImmediately) {
        await setSessionCookie({
          ...session,
          organizationId: result.organization.id,
          role: result.role as ErpRole,
          organizationStatus: "ACTIVE",
        });
      }
      return NextResponse.json(result);
    }

    if (action === "ARCHIVE") {
      const input = archiveCompanySchema.parse(body);
      const targetOrgId = input.organizationId ?? session.organizationId;
      const result = await archiveCompany({
        actorId: session.userId,
        targetOrganizationId: targetOrgId,
        reason: input.reason,
      });
      if (targetOrgId === session.organizationId) {
        await setSessionCookie({
          ...session,
          organizationStatus: "ARCHIVED",
        });
      }
      return NextResponse.json(result);
    }

    if (action === "RESTORE") {
      const input = restoreCompanySchema.parse(body);
      const result = await restoreArchivedCompany({
        actorId: session.userId,
        targetOrganizationId: input.organizationId,
        switchImmediately: input.switchImmediately,
      });
      if (result.switchedImmediately || input.organizationId === session.organizationId) {
        await setSessionCookie({
          ...session,
          organizationId: result.organization.id,
          role: result.role as ErpRole,
          organizationStatus: "ACTIVE",
        });
      }
      return NextResponse.json(result);
    }

    if (action === "DELETE") {
      const input = deleteCompanySchema.parse(body);
      const result = await safeDeleteCompany({
        actorId: session.userId,
        currentOrganizationId: session.organizationId,
        targetOrganizationId: input.organizationId,
        confirmCompanyName: input.confirmCompanyName,
      });
      if (result.switchedSession) {
        await setSessionCookie({
          ...session,
          organizationId: result.fallbackOrganizationId,
          role: result.fallbackRole as ErpRole,
          organizationStatus: "ACTIVE",
        });
      }
      return NextResponse.json(result);
    }

    if (action === "SPLIT_FY") {
      const input = splitFySchema.parse(body);
      const result = await splitCompanyByFiscalYear({
        organizationId: input.organizationId ?? session.organizationId,
        actorId: session.userId,
        actorRole: session.role,
        splitDate: parseRequiredDate(input.splitDate, "splitDate"),
        newCompanyName: input.newCompanyName,
        carryForwardMasters: input.carryForwardMasters,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (action === "UPDATE_FEATURES") {
      const adminSession = await requireSession("org:manage");
      const input = updateFeaturesSchema.parse(body);
      const updated = await updateCompanyFeaturesAndConfig({
        actorId: adminSession.userId,
        targetOrganizationId: input.organizationId ?? adminSession.organizationId,
        featureFlagsJson: input.featureFlagsJson,
        uiConfigJson: input.uiConfigJson,
      });
      return NextResponse.json({ organization: updated });
    }

    if (action === "GROUP_COMPANY") {
      const adminSession = await requireSession("org:manage");
      if (body.subAction === "DELETE") {
        const input = groupCompanyDeleteSchema.parse(body);
        const deleted = await deleteGroupCompany({
          actorId: adminSession.userId,
          actorRole: adminSession.role,
          organizationId: adminSession.organizationId,
          groupCompanyId: input.groupCompanyId,
        });
        return NextResponse.json(deleted);
      }
      const input = groupCompanyCreateSchema.parse(body);
      const group = await createGroupCompany({
        actorId: adminSession.userId,
        actorRole: adminSession.role,
        ownerOrganizationId: adminSession.organizationId,
        name: input.name,
        reportingCurrencyCode: input.reportingCurrencyCode,
        description: input.description,
        members: input.members,
      });
      return NextResponse.json({ groupCompany: group }, { status: 201 });
    }

    // Default: ALTER / UPDATE_PROFILE
    const adminSession = await requireSession("org:manage");
    const input = alterCompanySchema.parse(body);
    const updated = await alterCompanyProfile({
      actorId: adminSession.userId,
      targetOrganizationId: input.organizationId ?? adminSession.organizationId,
      updates: {
        name: input.name,
        legalName: input.legalName,
        gstin: input.gstin,
        pan: input.pan,
        tan: input.tan,
        cin: input.cin,
        ein: input.ein,
        vatNumber: input.vatNumber,
        msmeUdyamNumber: input.msmeUdyamNumber,
        lutNumber: input.lutNumber,
        lutValidUntil: parseOptionalDate(input.lutValidUntil),
        fyStartMonth: input.fyStartMonth,
        booksBeginningFrom: parseOptionalDate(input.booksBeginningFrom),
        logoUrl: input.logoUrl,
        templatePrefsJson: input.templatePrefsJson,
      },
    });
    return NextResponse.json({ organization: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update organization", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("org:manage");
    const body = await req.json();
    const input = deleteCompanySchema.parse(body);

    const result = await safeDeleteCompany({
      actorId: session.userId,
      currentOrganizationId: session.organizationId,
      targetOrganizationId: input.organizationId,
      confirmCompanyName: input.confirmCompanyName,
    });

    if (result.switchedSession) {
      await setSessionCookie({
        ...session,
        organizationId: result.fallbackOrganizationId,
        role: result.fallbackRole as ErpRole,
        organizationStatus: "ACTIVE",
      });
    }

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error, "Failed to delete company", 400);
  }
}
