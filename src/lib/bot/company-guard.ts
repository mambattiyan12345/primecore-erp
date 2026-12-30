import { prisma } from "@/lib/db";
import { extractTaxIdentifiers } from "@/lib/importers/ai-doc-parser";
import type { CompanyCandidate, CompanyMatchResult } from "@/lib/bot/types";

function normalizeName(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .toLowerCase()
    .replace(/\b(?:pvt|private|ltd|limited|llc|inc|corp|corporation|llp|co|company)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function loadUserCompanyContext(userId: string, activeOrganizationId: string): Promise<{
  activeCompany: CompanyCandidate;
  companies: CompanyCandidate[];
}> {
  const currentOrg = await prisma.organization.findUniqueOrThrow({
    where: { id: activeOrganizationId },
  });

  let memberships: Array<{
    organizationId: string;
    role: string;
    organization: {
      id: string;
      name: string;
      legalName: string | null;
      baseCurrencyCode: string;
      activeTaxRegime: string;
      status?: "ACTIVE" | "SHUT" | "ARCHIVED";
      gstin: string | null;
      pan: string | null;
      ein: string | null;
      vatNumber: string | null;
    };
  }> = [];

  try {
    memberships = await prisma.organizationMembership.findMany({
      where: { userId },
      include: { organization: true },
      orderBy: { createdAt: "asc" },
    });
  } catch {
    memberships = [];
  }

  const resolveFallbackRole = async (): Promise<string> => {
    try {
      const currentUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { role: true, organizationId: true, isActive: true },
      });
      if (currentUser?.isActive && currentUser.organizationId === activeOrganizationId) {
        return currentUser.role;
      }
    } catch {
      // Fail closed to least-privilege VIEWER if DB lookup is unavailable
    }
    return "VIEWER";
  };

  const needsFallbackRole =
    memberships.length === 0 ||
    !memberships.some((m) => m.organization.id === activeOrganizationId);
  const fallbackRole = needsFallbackRole ? await resolveFallbackRole() : "VIEWER";

  const companies: CompanyCandidate[] =
    memberships.length > 0
      ? memberships.map((m) => ({
          organizationId: m.organization.id,
          name: m.organization.name,
          legalName: m.organization.legalName,
          baseCurrencyCode: m.organization.baseCurrencyCode,
          activeTaxRegime: m.organization.activeTaxRegime,
          status: m.organization.status ?? "ACTIVE",
          gstin: m.organization.gstin,
          pan: m.organization.pan,
          ein: m.organization.ein,
          vatNumber: m.organization.vatNumber,
          role: m.role,
          isCurrent: m.organization.id === activeOrganizationId,
        }))
      : [
          {
            organizationId: currentOrg.id,
            name: currentOrg.name,
            legalName: currentOrg.legalName,
            baseCurrencyCode: currentOrg.baseCurrencyCode,
            activeTaxRegime: currentOrg.activeTaxRegime,
            status: (currentOrg as { status?: "ACTIVE" | "SHUT" | "ARCHIVED" }).status ?? "ACTIVE",
            gstin: currentOrg.gstin,
            pan: currentOrg.pan,
            ein: currentOrg.ein,
            vatNumber: currentOrg.vatNumber,
            role: fallbackRole,
            isCurrent: true,
          },
        ];

  const activeCompany =
    companies.find((c) => c.organizationId === activeOrganizationId) ?? {
      organizationId: currentOrg.id,
      name: currentOrg.name,
      legalName: currentOrg.legalName,
      baseCurrencyCode: currentOrg.baseCurrencyCode,
      activeTaxRegime: currentOrg.activeTaxRegime,
      status: (currentOrg as { status?: "ACTIVE" | "SHUT" | "ARCHIVED" }).status ?? "ACTIVE",
      gstin: currentOrg.gstin,
      pan: currentOrg.pan,
      ein: currentOrg.ein,
      vatNumber: currentOrg.vatNumber,
      role: fallbackRole,
      isCurrent: true,
    };

  return { activeCompany, companies };
}

/**
 * Pure deterministic multi-company identity matcher.
 * Compares prompt/file signals (GSTIN, PAN, EIN, VAT, legalName, name, currency)
 * against all OrganizationMemberships belonging to the user.
 */
export function evaluateCompanyMatch(params: {
  text: string;
  companies: CompanyCandidate[];
  activeOrganizationId: string;
  explicitTargetCompanyId?: string;
  explicitCurrencyCode?: string;
}): CompanyMatchResult {
  const { text, companies, activeOrganizationId, explicitTargetCompanyId, explicitCurrencyCode } =
    params;

  const activeCompany =
    companies.find((c) => c.organizationId === activeOrganizationId) ?? companies[0];

  if (!activeCompany) {
    throw new Error("No active company available in user context.");
  }

  const taxIds = extractTaxIdentifiers(text);
  const upperText = text.toUpperCase();
  const lowerText = text.toLowerCase();

  let mentionedCurrency: string | null = explicitCurrencyCode?.toUpperCase() ?? null;
  if (!mentionedCurrency) {
    if (/\bEUR\b|€/.test(text)) mentionedCurrency = "EUR";
    else if (/\bUSD\b|\$/.test(text)) mentionedCurrency = "USD";
    else if (/\bGBP\b|£/.test(text)) mentionedCurrency = "GBP";
    else if (/\bINR\b|₹/.test(text)) mentionedCurrency = "INR";
  }

  const reasons: string[] = [];

  if (explicitTargetCompanyId) {
    const target = companies.find((c) => c.organizationId === explicitTargetCompanyId) ?? null;
    if (!target) {
      throw new TenantOwnershipError(
        `Target company "${explicitTargetCompanyId}" is not accessible in your organization memberships.`
      );
    }
    const isCurrent = target.organizationId === activeCompany.organizationId;
    reasons.push(
      isCurrent
        ? `Explicitly targeted active company "${target.name}".`
        : `Explicitly targeted "${target.name}", which differs from active company "${activeCompany.name}".`
    );
    return {
      status: isCurrent ? "MATCHED_ACTIVE" : "MISMATCH_OTHER_COMPANY",
      activeCompany,
      matchedCompany: target,
      candidates: companies,
      detectedSignals: { ...taxIds, mentionedName: target.name, mentionedCurrency },
      reasons,
      requiresConfirmation: !isCurrent,
    };
  }

  // 1) Highest-confidence check: exact Tax ID match (GSTIN / PAN / EIN / VAT)
  // Scan full text with boundary-safe checks for EVERY company's tax IDs so multi-ID
  // documents (e.g. seller EIN + buyer EIN) never miss a second company's identifier.
  const hasBoundaryToken = (haystack: string, token: string): boolean => {
    const upperTok = token.trim().toUpperCase();
    if (!upperTok) return false;
    const re = new RegExp(`(?<![A-Z0-9])${escapeRegExp(upperTok)}(?![A-Z0-9])`);
    return re.test(haystack);
  };

  const taxMatches: Array<{ company: CompanyCandidate; field: string; value: string }> = [];
  for (const company of companies) {
    if (
      company.gstin &&
      ((taxIds.gstin && company.gstin.toUpperCase() === taxIds.gstin.toUpperCase()) ||
        hasBoundaryToken(upperText, company.gstin))
    ) {
      taxMatches.push({ company, field: "GSTIN", value: company.gstin });
    }

    if (
      company.pan &&
      ((taxIds.pan && company.pan.toUpperCase() === taxIds.pan.toUpperCase()) ||
        hasBoundaryToken(upperText, company.pan))
    ) {
      taxMatches.push({ company, field: "PAN", value: company.pan });
    }

    if (
      company.ein &&
      ((taxIds.ein && company.ein.toUpperCase() === taxIds.ein.toUpperCase()) ||
        hasBoundaryToken(upperText, company.ein))
    ) {
      taxMatches.push({ company, field: "EIN", value: company.ein });
    }

    if (
      company.vatNumber &&
      ((taxIds.vatNumber && company.vatNumber.toUpperCase() === taxIds.vatNumber.toUpperCase()) ||
        hasBoundaryToken(upperText, company.vatNumber))
    ) {
      taxMatches.push({ company, field: "VAT Number", value: company.vatNumber });
    }
  }

  const uniqueTaxCompanies = Array.from(
    new Map(taxMatches.map((m) => [m.company.organizationId, m])).values()
  );

  if (uniqueTaxCompanies.length === 1) {
    const hit = uniqueTaxCompanies[0];
    const isCurrent = hit.company.organizationId === activeCompany.organizationId;
    reasons.push(
      `Detected ${hit.field} ${hit.value} matching "${hit.company.name}"${
        isCurrent ? " (currently active)" : ` (active company is "${activeCompany.name}")`
      }.`
    );
    return {
      status: isCurrent ? "MATCHED_ACTIVE" : "MISMATCH_OTHER_COMPANY",
      activeCompany,
      matchedCompany: hit.company,
      candidates: companies,
      detectedSignals: { ...taxIds, mentionedName: hit.company.name, mentionedCurrency },
      reasons,
      requiresConfirmation: !isCurrent,
    };
  }

  if (uniqueTaxCompanies.length > 1) {
    reasons.push(
      `Multiple company Tax IDs detected (${uniqueTaxCompanies
        .map((m) => `${m.company.name} [${m.field}]`)
        .join(", ")}). Confirm which company should receive this data.`
    );
    return {
      status: "AMBIGUOUS",
      activeCompany,
      matchedCompany: null,
      candidates: uniqueTaxCompanies.map((m) => m.company),
      detectedSignals: { ...taxIds, mentionedCurrency },
      reasons,
      requiresConfirmation: true,
    };
  }

  // 2) Company Name / Legal Name match across all memberships
  const nameMatches: CompanyCandidate[] = [];
  for (const company of companies) {
    const namesToCheck = [company.name, company.legalName].filter(Boolean) as string[];
    const matched = namesToCheck.some((rawName) => {
      const exactLower = rawName.trim().toLowerCase();
      if (exactLower.length >= 3 && lowerText.includes(exactLower)) return true;
      const norm = normalizeName(rawName);
      if (norm.length >= 4) {
        const re = new RegExp(`\\b${escapeRegExp(norm)}\\b`, "i");
        if (re.test(normalizeName(text))) return true;
      }
      return false;
    });
    if (matched) {
      nameMatches.push(company);
    }
  }

  if (nameMatches.length === 1) {
    const hit = nameMatches[0];
    const isCurrent = hit.organizationId === activeCompany.organizationId;
    reasons.push(
      isCurrent
        ? `Matched active company name "${hit.name}".`
        : `Input references "${hit.name}", while your active company is "${activeCompany.name}".`
    );
    return {
      status: isCurrent ? "MATCHED_ACTIVE" : "MISMATCH_OTHER_COMPANY",
      activeCompany,
      matchedCompany: hit,
      candidates: companies,
      detectedSignals: { ...taxIds, mentionedName: hit.name, mentionedCurrency },
      reasons,
      requiresConfirmation: !isCurrent,
    };
  }

  if (nameMatches.length > 1) {
    reasons.push(
      `Multiple company names detected (${nameMatches.map((c) => c.name).join(", ")}). Please confirm the target company.`
    );
    return {
      status: "AMBIGUOUS",
      activeCompany,
      matchedCompany: null,
      candidates: nameMatches,
      detectedSignals: { ...taxIds, mentionedCurrency },
      reasons,
      requiresConfirmation: true,
    };
  }

  // 3) Currency mismatch across user's companies when active company has a different currency
  if (
    mentionedCurrency &&
    companies.length > 1 &&
    mentionedCurrency !== activeCompany.baseCurrencyCode.toUpperCase()
  ) {
    const currencyMatches = companies.filter(
      (c) => c.baseCurrencyCode.toUpperCase() === mentionedCurrency
    );
    if (currencyMatches.length >= 1) {
      reasons.push(
        `Detected currency ${mentionedCurrency}, whereas active company "${activeCompany.name}" uses ${activeCompany.baseCurrencyCode}. Matching company: ${currencyMatches
          .map((c) => `${c.name} (${c.baseCurrencyCode})`)
          .join(", ")}.`
      );
      return {
        status: currencyMatches.length === 1 ? "MISMATCH_OTHER_COMPANY" : "AMBIGUOUS",
        activeCompany,
        matchedCompany: currencyMatches.length === 1 ? currencyMatches[0] : null,
        candidates: companies,
        detectedSignals: { ...taxIds, mentionedCurrency },
        reasons,
        requiresConfirmation: true,
      };
    }
  }

  return {
    status: "NO_SIGNALS",
    activeCompany,
    matchedCompany: activeCompany,
    candidates: companies,
    detectedSignals: { ...taxIds, mentionedCurrency },
    reasons: [`No conflicting company signals detected; defaulting to active company "${activeCompany.name}".`],
    requiresConfirmation: false,
  };
}

export class TenantOwnershipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantOwnershipError";
  }
}

export interface TenantOwnershipChecks {
  accountIds?: string[];
  costCentreIds?: string[];
  partyId?: string;
  invoiceId?: string;
  billId?: string;
  quoteId?: string;
  purchaseOrderId?: string;
  itemIds?: string[];
  godownIds?: string[];
  uomId?: string;
  bankAccountId?: string;
  personId?: string;
  projectId?: string;
  fundId?: string;
  donorId?: string;
  approvalRequestId?: string;
  periodId?: string;
  recordLockId?: string;
  posTerminalId?: string;
  posShiftId?: string;
}

/**
 * Explicitly asserts that every referenced foreign record ID belongs to `organizationId`.
 * Never trusts foreign IDs passed by user prompts, LLMs, or external MCP clients.
 */
export async function assertTenantOwnership(
  organizationId: string,
  checks: TenantOwnershipChecks
): Promise<void> {
  if (checks.accountIds && checks.accountIds.length > 0) {
    const unique = Array.from(new Set(checks.accountIds));
    const count = await prisma.ledgerAccount.count({
      where: { organizationId, id: { in: unique } },
    });
    if (count !== unique.length) {
      throw new TenantOwnershipError(
        "One or more Ledger Account IDs do not belong to the active company."
      );
    }
  }

  if (checks.costCentreIds && checks.costCentreIds.length > 0) {
    const unique = Array.from(new Set(checks.costCentreIds));
    const count = await prisma.costCentre.count({
      where: { organizationId, id: { in: unique } },
    });
    if (count !== unique.length) {
      throw new TenantOwnershipError(
        "One or more Cost Centre IDs do not belong to the active company."
      );
    }
  }

  if (checks.partyId) {
    const found = await prisma.party.findFirst({
      where: { id: checks.partyId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Party ID does not belong to the active company.");
    }
  }

  if (checks.invoiceId) {
    const found = await prisma.salesInvoice.findFirst({
      where: { id: checks.invoiceId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Sales Invoice ID does not belong to the active company.");
    }
  }

  if (checks.billId) {
    const found = await prisma.vendorBill.findFirst({
      where: { id: checks.billId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Vendor Bill ID does not belong to the active company.");
    }
  }

  if (checks.quoteId) {
    const found = await prisma.salesQuote.findFirst({
      where: { id: checks.quoteId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Sales Quote ID does not belong to the active company.");
    }
  }

  if (checks.purchaseOrderId) {
    const found = await prisma.purchaseOrder.findFirst({
      where: { id: checks.purchaseOrderId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Purchase Order ID does not belong to the active company.");
    }
  }

  if (checks.itemIds && checks.itemIds.length > 0) {
    const unique = Array.from(new Set(checks.itemIds));
    const count = await prisma.item.count({
      where: { organizationId, id: { in: unique } },
    });
    if (count !== unique.length) {
      throw new TenantOwnershipError(
        "One or more Stock Item IDs do not belong to the active company."
      );
    }
  }

  if (checks.godownIds && checks.godownIds.length > 0) {
    const unique = Array.from(new Set(checks.godownIds));
    const count = await prisma.godown.count({
      where: { organizationId, id: { in: unique } },
    });
    if (count !== unique.length) {
      throw new TenantOwnershipError(
        "One or more Godown IDs do not belong to the active company."
      );
    }
  }

  if (checks.uomId) {
    const found = await prisma.unitOfMeasure.findFirst({
      where: { id: checks.uomId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Unit of Measure ID does not belong to the active company.");
    }
  }

  if (checks.bankAccountId) {
    const found = await prisma.bankAccount.findFirst({
      where: { id: checks.bankAccountId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Bank Account ID does not belong to the active company.");
    }
  }

  if (checks.personId) {
    const found = await prisma.person.findFirst({
      where: { id: checks.personId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Employee/Person ID does not belong to the active company.");
    }
  }

  if (checks.projectId) {
    const found = await prisma.erpProject.findFirst({
      where: { id: checks.projectId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Project ID does not belong to the active company.");
    }
  }

  if (checks.fundId) {
    const found = await prisma.contributionFund.findFirst({
      where: { id: checks.fundId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Contribution Fund ID does not belong to the active company.");
    }
  }

  if (checks.donorId) {
    const found = await prisma.donor.findFirst({
      where: { id: checks.donorId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Donor ID does not belong to the active company.");
    }
  }

  if (checks.approvalRequestId) {
    const found = await prisma.approvalRequest.findFirst({
      where: { id: checks.approvalRequestId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Approval Request ID does not belong to the active company.");
    }
  }

  if (checks.periodId) {
    const found = await prisma.accountingPeriod.findFirst({
      where: { id: checks.periodId, fiscalYear: { organizationId } },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Accounting Period ID does not belong to the active company.");
    }
  }

  if (checks.recordLockId) {
    const found = await prisma.recordLock.findFirst({
      where: { id: checks.recordLockId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("Record Lock ID does not belong to the active company.");
    }
  }

  if (checks.posTerminalId) {
    const found = await prisma.posTerminal.findFirst({
      where: { id: checks.posTerminalId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("POS Terminal ID does not belong to the active company.");
    }
  }

  if (checks.posShiftId) {
    const found = await prisma.posShift.findFirst({
      where: { id: checks.posShiftId, organizationId },
      select: { id: true },
    });
    if (!found) {
      throw new TenantOwnershipError("POS Shift ID does not belong to the active company.");
    }
  }
}
