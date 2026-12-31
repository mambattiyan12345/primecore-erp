import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/auth/rbac";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { createRecordLock, releaseRecordLock } from "@/lib/governance/record-lock";
import { processApprovalDecision } from "@/lib/governance/approval-engine";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { runForexRevaluation } from "@/lib/accounting/forex-engine";
import {
  archiveCompany,
  createCompanyWithSetup,
  getCompanyDeleteImpact,
  reopenCompany,
  restoreArchivedCompany,
  safeDeleteCompany,
  shutCompany,
  validateCompanyTaxIdentifiers,
} from "@/lib/erp/company-lifecycle";
import {
  splitCompanyByFiscalYear,
  verifyCompanyDataBeforeSplit,
} from "@/lib/accounting/fy-split-service";
import { createSalesQuote, createAndPostSalesInvoice, recordCustomerPayment } from "@/lib/erp/o2c-service";
import { createPurchaseOrder, createAndPostVendorBill, recordVendorPayment } from "@/lib/erp/p2p-service";
import { checkoutPosSale, closePosShift, openPosShift } from "@/lib/erp/pos-service";
import { submitExpenseClaim } from "@/lib/erp/spend-service";
import { executeStockTransfer } from "@/lib/erp/wms-service";
import { runMrpExplosion } from "@/lib/erp/mrp-engine";
import { executePayrollRun } from "@/lib/erp/payroll-engine";
import { generateComplianceReturn } from "@/lib/erp/compliance-export";
import { exportOrganizationBackup } from "@/lib/erp/backup-restore";
import { runAnomalyScan } from "@/lib/erp/anomaly-forecast-engine";
import { dryRunOrImportTally } from "@/lib/importers/tally-xml-json";
import { importZohoCsvParties } from "@/lib/importers/zoho-csv";
import { extractTaxIdentifiers } from "@/lib/importers/ai-doc-parser";
import {
  computeEnvelopeSha256,
  createPaymentPage,
  createSignEnvelope,
  type PaymentPageType,
} from "@/lib/suites/finance-commerce-service";
import {
  convertCrmDealToDocument,
  createCrmDeal,
  createCrmLead,
  DEFAULT_CRM_PIPELINES,
  postLoyaltyPointsEntry,
  resolveDocumentExchangeRate,
} from "@/lib/suites/sales-suite-service";
import { assertTenantOwnership } from "@/lib/bot/company-guard";
import { d, divMoney, isEqualMoney, mulMoney, roundMoney, sumMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import type { BotExecutionContext, ErpToolDefinition, ToolDryRunPreview } from "@/lib/bot/types";
import type { ComplianceReturnType, TaxRegime, TenderMethod, VoucherType } from "@prisma/client";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const dt = new Date(isoDate);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function checkRbac(ctx: BotExecutionContext, perm?: ErpToolDefinition["requiredPermission"]) {
  if (!perm) return { ok: true, perm: undefined };
  return { ok: hasPermission(ctx.session.role, perm), perm };
}

async function resolveDefaultAccounts(organizationId: string) {
  const accounts = await prisma.ledgerAccount.findMany({
    where: { organizationId, isActive: true },
    include: { group: true },
    orderBy: { code: "asc" },
  });
  const byHint = (re: RegExp, nature?: string) =>
    accounts.find((a) => (!nature || a.group.nature === nature) && re.test(`${a.name} ${a.group.name}`));

  const cashOrBank =
    accounts.find((a) => a.isBankOrCash) ??
    byHint(/bank|cash/i, "ASSET") ??
    accounts.find((a) => a.group.nature === "ASSET");
  const receivable =
    byHint(/receivable|debtor/i, "ASSET") ?? accounts.find((a) => a.group.nature === "ASSET");
  const payable =
    byHint(/payable|creditor/i, "LIABILITY") ?? accounts.find((a) => a.group.nature === "LIABILITY");
  const revenue =
    byHint(/sales|revenue|income/i, "INCOME") ?? accounts.find((a) => a.group.nature === "INCOME");
  const expense =
    byHint(/purchase|operating|office|expense|cogs/i, "EXPENSE") ??
    accounts.find((a) => a.group.nature === "EXPENSE");
  const salaryExpense =
    byHint(/salary|payroll|wage/i, "EXPENSE") ?? expense;
  const outputTax =
    byHint(/output.*tax|gst.*output|vat.*output|duties/i, "LIABILITY") ?? payable;
  const inputTax =
    byHint(/input.*tax|gst.*input|vat.*input/i, "ASSET") ?? receivable ?? cashOrBank;
  const fxGainLoss =
    byHint(/forex|exchange|fx/i) ?? expense ?? revenue;

  return {
    all: accounts,
    cashOrBank,
    receivable,
    payable,
    revenue,
    expense,
    salaryExpense,
    outputTax,
    inputTax,
    fxGainLoss,
  };
}

async function resolveAccountByIdOrName(organizationId: string, ref: string) {
  const trimmed = ref.trim();
  const found = await prisma.ledgerAccount.findFirst({
    where: {
      organizationId,
      OR: [
        { id: trimmed },
        { code: { equals: trimmed, mode: "insensitive" } },
        { name: { equals: trimmed, mode: "insensitive" } },
        { name: { contains: trimmed, mode: "insensitive" } },
      ],
    },
    include: { group: true },
  });
  return found;
}

async function resolvePartyByIdOrName(organizationId: string, ref: string) {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  return prisma.party.findFirst({
    where: {
      organizationId,
      OR: [
        { id: trimmed },
        { code: { equals: trimmed, mode: "insensitive" } },
        { name: { equals: trimmed, mode: "insensitive" } },
        { name: { contains: trimmed, mode: "insensitive" } },
      ],
    },
  });
}

async function resolveCostCentreByIdOrName(organizationId: string, ref: string) {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  return prisma.costCentre.findFirst({
    where: {
      organizationId,
      OR: [
        { id: trimmed },
        { code: { equals: trimmed, mode: "insensitive" } },
        { name: { equals: trimmed, mode: "insensitive" } },
        { name: { contains: trimmed, mode: "insensitive" } },
      ],
    },
  });
}

async function resolvePosTerminal(organizationId: string, ref?: string) {
  const trimmed = (ref ?? "").trim();
  if (trimmed) {
    return prisma.posTerminal.findFirst({
      where: {
        organizationId,
        isActive: true,
        OR: [
          { id: trimmed },
          { code: { equals: trimmed, mode: "insensitive" } },
          { name: { equals: trimmed, mode: "insensitive" } },
          { name: { contains: trimmed, mode: "insensitive" } },
        ],
      },
    });
  }
  const active = await prisma.posTerminal.findMany({
    where: { organizationId, isActive: true },
    orderBy: { code: "asc" },
    take: 2,
  });
  return active[0] ?? null;
}

function isTruthyFlag(val: unknown): boolean {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") return ["true", "1", "yes", "on"].includes(val.trim().toLowerCase());
  return false;
}

function buildGeneratedPartyCode(prefix: "CUST" | "VEND", name: string): string {
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 6) || "PARTY";
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${slug}-${suffix}`;
}

async function createQuickPartyForBot(params: {
  organizationId: string;
  name: string;
  partyType: "CUSTOMER" | "VENDOR";
  currencyCode: string;
  taxId?: string | null;
  actorId: string;
}) {
  const cleanName = params.name.trim();
  const code = buildGeneratedPartyCode(params.partyType === "CUSTOMER" ? "CUST" : "VEND", cleanName);
  const taxIds = params.taxId ? extractTaxIdentifiers(params.taxId) : { gstin: null, pan: null, ein: null, vatNumber: null };
  const resolvedTaxId = taxIds.gstin ?? taxIds.vatNumber ?? taxIds.ein ?? taxIds.pan ?? (params.taxId?.trim() || null);
  const party = await prisma.party.create({
    data: {
      organizationId: params.organizationId,
      partyType: params.partyType,
      code,
      name: cleanName,
      currencyCode: params.currencyCode,
      taxId: resolvedTaxId,
    },
  });
  await recordEditLog({
    organizationId: params.organizationId,
    entityType: "Party",
    entityId: party.id,
    action: "CREATE",
    nextJson: party,
    reason: `[PrimeBot] Auto-created ${params.partyType} "${cleanName}" (${code}) during document staging`,
    actorId: params.actorId,
  });
  return party;
}

export interface ParsedBotVoucherLineInput {
  account: string;
  debit: string;
  credit: string;
  narration?: string;
  costCentre?: string;
}

export function parseVoucherLinesArg(args: Record<string, unknown>): ParsedBotVoucherLineInput[] {
  const parsed: ParsedBotVoucherLineInput[] = [];

  if (Array.isArray(args.lines) && args.lines.length > 0) {
    for (const raw of args.lines) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw as Record<string, unknown>;
      const account = String(obj.account ?? obj.ledger ?? obj.account_name ?? "").trim();
      if (!account) continue;
      let debit = "0.00";
      let credit = "0.00";
      if (obj.debit !== undefined || obj.credit !== undefined) {
        debit = roundMoney(String(obj.debit ?? 0), 2).toFixed(2);
        credit = roundMoney(String(obj.credit ?? 0), 2).toFixed(2);
      } else if (obj.amount !== undefined) {
        const side = String(obj.side ?? obj.type ?? "DEBIT").toUpperCase();
        const amt = roundMoney(String(obj.amount), 2).toFixed(2);
        if (side.startsWith("C")) credit = amt;
        else debit = amt;
      }
      parsed.push({
        account,
        debit,
        credit,
        narration: obj.narration ? String(obj.narration) : undefined,
        costCentre: obj.cost_centre ? String(obj.cost_centre) : obj.costCentre ? String(obj.costCentre) : undefined,
      });
    }
    return parsed;
  }

  const linesText = typeof args.lines_text === "string" ? args.lines_text.trim() : "";
  if (linesText) {
    if (linesText.startsWith("[")) {
      try {
        const arr = JSON.parse(linesText);
        if (Array.isArray(arr)) return parseVoucherLinesArg({ lines: arr });
      } catch {
        // fall through to line parser
      }
    }
    for (const rawLine of linesText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.includes("|")) {
        const parts = line.split("|").map((p) => p.trim());
        // Format A: "DR | Account | Amount | Narration? | CostCentre?"
        if (/^(DR|DEBIT|CR|CREDIT)$/i.test(parts[0]) && parts.length >= 3) {
          const isCr = /^C/i.test(parts[0]);
          const amt = roundMoney(parts[2].replace(/[^\d.]/g, "") || "0", 2).toFixed(2);
          parsed.push({
            account: parts[1],
            debit: isCr ? "0.00" : amt,
            credit: isCr ? amt : "0.00",
            narration: parts[3] || undefined,
            costCentre: parts[4] || undefined,
          });
          continue;
        }
        // Format B: "Account | Debit | Credit | Narration?"
        if (parts.length >= 3) {
          const drAmt = roundMoney(parts[1].replace(/[^\d.]/g, "") || "0", 2).toFixed(2);
          const crAmt = roundMoney(parts[2].replace(/[^\d.]/g, "") || "0", 2).toFixed(2);
          parsed.push({
            account: parts[0],
            debit: drAmt,
            credit: crAmt,
            narration: parts[3] || undefined,
          });
          continue;
        }
      }
      // Format C: "Dr Office Rent 10000" or "Cr Bank Account 10000"
      const m = line.match(
        /^(Dr\.?|Debit|Cr\.?|Credit)\s*[:\-]?\s*(.+?)\s+(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,4})?)$/i
      );
      if (m) {
        const isCr = /^c/i.test(m[1]);
        const amt = roundMoney(m[3].replace(/,/g, ""), 2).toFixed(2);
        parsed.push({
          account: m[2].trim(),
          debit: isCr ? "0.00" : amt,
          credit: isCr ? amt : "0.00",
        });
      }
    }
    return parsed;
  }

  // Legacy 2-line single-pair fallback
  const drAcc = String(args.debit_account ?? "").trim();
  const crAcc = String(args.credit_account ?? "").trim();
  const amount = roundMoney(String(args.amount ?? 0), 2);
  if (drAcc && crAcc && amount.gt(0)) {
    const amtStr = amount.toFixed(2);
    parsed.push(
      { account: drAcc, debit: amtStr, credit: "0.00" },
      { account: crAcc, debit: "0.00", credit: amtStr }
    );
  }
  return parsed;
}

export interface ParsedBotCommercialLineInput {
  itemCode?: string | null;
  hsnSacCode?: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
}

export function parseCommercialLinesArg(
  args: Record<string, unknown>,
  defaultTaxRatePct: string
): ParsedBotCommercialLineInput[] {
  const result: ParsedBotCommercialLineInput[] = [];

  if (Array.isArray(args.lines) && args.lines.length > 0) {
    for (const raw of args.lines) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw as Record<string, unknown>;
      const description = String(obj.description ?? obj.name ?? "").trim();
      if (!description) continue;
      const qty = d(String(obj.quantity ?? 1));
      const price = roundMoney(String(obj.unit_price ?? obj.unitPrice ?? obj.price ?? 0), 2);
      const tax = roundMoney(String(obj.tax_rate_pct ?? obj.taxRatePct ?? defaultTaxRatePct), 2);
      result.push({
        itemCode: obj.item_code ? String(obj.item_code).trim() : obj.itemCode ? String(obj.itemCode).trim() : null,
        hsnSacCode: obj.hsn_sac_code ? String(obj.hsn_sac_code).trim() : obj.hsnSacCode ? String(obj.hsnSacCode).trim() : null,
        description,
        quantity: qty.toFixed(2),
        unitPrice: price.toFixed(2),
        taxRatePct: tax.toFixed(2),
      });
    }
    return result;
  }

  const linesText = typeof args.lines_text === "string" ? args.lines_text.trim() : "";
  if (linesText) {
    if (linesText.startsWith("[")) {
      try {
        const arr = JSON.parse(linesText);
        if (Array.isArray(arr)) return parseCommercialLinesArg({ lines: arr }, defaultTaxRatePct);
      } catch {
        // fall through to pipe/inline parser
      }
    }
    for (const rawLine of linesText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.includes("|")) {
        const parts = line.split("|").map((p) => p.trim());
        const cleanNum = (s: string) => s.replace(/[^\d.]/g, "");
        // Detect optional leading SKU: "SKU | Desc | Qty | Price | Tax% | HSN?"
        const looksLikeSku =
          parts.length >= 4 &&
          /^[A-Z0-9][A-Z0-9_-]{2,24}$/.test(parts[0]) &&
          !/^\d+(\.\d+)?$/.test(parts[0]) &&
          Boolean(cleanNum(parts[2])) &&
          Boolean(cleanNum(parts[3]));
        const itemCode = looksLikeSku ? parts[0] : null;
        const off = looksLikeSku ? 1 : 0;
        const description = parts[off] ?? "";
        const qtyStr = cleanNum(parts[off + 1] ?? "1") || "1";
        const priceStr = cleanNum(parts[off + 2] ?? "0") || "0";
        const taxStr = parts[off + 3] !== undefined && parts[off + 3] !== "" ? cleanNum(parts[off + 3]) : defaultTaxRatePct;
        const hsnStr = parts[off + 4] && /^\d{4,8}$/.test(parts[off + 4]) ? parts[off + 4] : null;
        if (description) {
          result.push({
            itemCode,
            hsnSacCode: hsnStr,
            description,
            quantity: d(qtyStr).toFixed(2),
            unitPrice: roundMoney(priceStr, 2).toFixed(2),
            taxRatePct: roundMoney(taxStr || defaultTaxRatePct, 2).toFixed(2),
          });
          continue;
        }
      }
      // Inline: "Description x 2 @ 500 (18%)"
      const m = line.match(
        /^(?:\d+[\.\)]\s*)?(.+?)\s*[x×*]\s*([\d.]+)\s*@\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)(?:.*?(\d+(?:\.\d{1,2})?)\s*%)?/i
      );
      if (m) {
        result.push({
          itemCode: null,
          hsnSacCode: null,
          description: m[1].trim(),
          quantity: d(m[2]).toFixed(2),
          unitPrice: roundMoney(m[3].replace(/,/g, ""), 2).toFixed(2),
          taxRatePct: roundMoney(m[4] ?? defaultTaxRatePct, 2).toFixed(2),
        });
      }
    }
    return result;
  }

  // Legacy single-line fallback
  const description = String(args.description ?? "").trim();
  const qty = d(String(args.quantity ?? 1));
  const price = roundMoney(String(args.unit_price ?? 0), 2);
  const tax = roundMoney(String(args.tax_rate_pct ?? defaultTaxRatePct), 2);
  if (description && price.gt(0)) {
    result.push({
      itemCode: args.item_code ? String(args.item_code).trim() : null,
      hsnSacCode: args.hsn_sac_code ? String(args.hsn_sac_code).trim() : null,
      description,
      quantity: qty.toFixed(2),
      unitPrice: price.toFixed(2),
      taxRatePct: tax.toFixed(2),
    });
  }
  return result;
}

const VALID_TENDERS: ReadonlySet<TenderMethod> = new Set([
  "CASH",
  "CARD",
  "UPI",
  "WALLET",
  "BANK_TRANSFER",
]);

function normalizeTenderMethod(raw: string): TenderMethod {
  const upper = raw.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (VALID_TENDERS.has(upper as TenderMethod)) return upper as TenderMethod;
  if (upper.includes("UPI")) return "UPI";
  if (upper.includes("CARD")) return "CARD";
  if (upper.includes("WALLET")) return "WALLET";
  if (upper.includes("BANK") || upper.includes("NEFT") || upper.includes("IMPS")) return "BANK_TRANSFER";
  return "CASH";
}

export function parsePosPaymentsArg(
  args: Record<string, unknown>,
  grandTotalStr: string
): Array<{ method: TenderMethod; amount: string; reference?: string }> {
  const parsed: Array<{ method: TenderMethod; amount: string; reference?: string }> = [];

  if (Array.isArray(args.payments) && args.payments.length > 0) {
    for (const raw of args.payments) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw as Record<string, unknown>;
      const amt = roundMoney(String(obj.amount ?? 0), 2);
      if (amt.gt(0)) {
        parsed.push({
          method: normalizeTenderMethod(String(obj.method ?? "CASH")),
          amount: amt.toFixed(2),
          reference: obj.reference ? String(obj.reference).trim() : undefined,
        });
      }
    }
    return parsed;
  }

  const payText = typeof args.payments_text === "string" ? args.payments_text.trim() : "";
  if (payText) {
    if (payText.startsWith("[")) {
      try {
        const arr = JSON.parse(payText);
        if (Array.isArray(arr)) return parsePosPaymentsArg({ payments: arr }, grandTotalStr);
      } catch {
        // fall through to text parser
      }
    }
    const tokens = payText.split(/[\r\n,;]+/).map((t) => t.trim()).filter(Boolean);
    for (const token of tokens) {
      if (token.includes("|")) {
        const parts = token.split("|").map((p) => p.trim());
        const amt = roundMoney((parts[1] ?? "0").replace(/[^\d.]/g, "") || "0", 2);
        if (amt.gt(0)) {
          parsed.push({
            method: normalizeTenderMethod(parts[0]),
            amount: amt.toFixed(2),
            reference: parts[2] || undefined,
          });
        }
        continue;
      }
      const m = token.match(/^([A-Za-z_\s]+?)\s*[:=\-]\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)(?:\s*\(([^)]+)\))?$/i);
      if (m) {
        const amt = roundMoney(m[2].replace(/,/g, ""), 2);
        if (amt.gt(0)) {
          parsed.push({
            method: normalizeTenderMethod(m[1]),
            amount: amt.toFixed(2),
            reference: m[3]?.trim() || undefined,
          });
        }
      }
    }
    if (parsed.length > 0) return parsed;
  }

  const method = normalizeTenderMethod(String(args.tender_method ?? "CASH"));
  return [
    {
      method,
      amount: roundMoney(grandTotalStr, 2).toFixed(2),
      reference: args.payment_reference ? String(args.payment_reference).trim() : undefined,
    },
  ];
}

export const WRITE_TOOLS: ErpToolDefinition[] = [
  // 1. MULTI-COMPANY & GOVERNANCE WRITES
  {
    name: "switch_company",
    domain: "company",
    description: "Switch the active company workspace for the current user after verifying OrganizationMembership.",
    kind: "WRITE",
    parameters: {
      target_organization_id: { type: "string", description: "Target Organization ID or company name", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const ref = String(args.target_organization_id ?? "").trim();
      const target = ctx.companies.find(
        (c) =>
          c.organizationId === ref ||
          c.name.toLowerCase() === ref.toLowerCase() ||
          c.name.toLowerCase().includes(ref.toLowerCase())
      );
      if (!target) {
        throw new Error(`No accessible company matching "${ref}" found in your memberships.`);
      }
      return {
        actionSummary: `Switch active workspace from "${ctx.organization.name}" to "${target.name}" (${target.baseCurrencyCode})`,
        headline: `Switch Active Company → ${target.name}`,
        details: [
          { label: "Current Company", value: `${ctx.organization.name} (${ctx.organization.baseCurrencyCode})` },
          { label: "Target Company", value: `${target.name} (${target.baseCurrencyCode})` },
          { label: "Tax Regime", value: target.activeTaxRegime },
          { label: "Your Role", value: target.role },
        ],
        resolvedArgs: { target_organization_id: target.organizationId },
        checks: {
          rbacOk: true,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      const targetId = String(args.target_organization_id);
      const membership = await prisma.organizationMembership.findUnique({
        where: {
          userId_organizationId: { userId: ctx.session.userId, organizationId: targetId },
        },
        include: { organization: true },
      });
      if (!membership) {
        throw new Error("Access denied: you are not a member of the target company.");
      }
      await prisma.user.update({
        where: { id: ctx.session.userId },
        data: { organizationId: membership.organizationId, role: membership.role },
      });
      await recordEditLog({
        organizationId: membership.organizationId,
        entityType: "User",
        entityId: ctx.session.userId,
        action: "UPDATE",
        nextJson: { switchedToOrganizationId: membership.organizationId },
        reason: `[PrimeBot] Switched active company to ${membership.organization.name}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Switched active workspace to ${membership.organization.name} (${membership.organization.baseCurrencyCode}). Reload the workspace to apply session cookie.`,
        data: {
          switchedOrganizationId: membership.organizationId,
          switchedOrganizationName: membership.organization.name,
          switchedRole: membership.role,
          requiresSessionRefresh: true,
        },
        resultHref: "/dashboard",
      };
    },
  },
  {
    name: "create_company",
    domain: "company",
    description: "Create a new company with default fiscal year, 12 accounting periods, and 28-group Chart of Accounts.",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {
      name: { type: "string", description: "Company name", required: true },
      base_currency_code: { type: "string", description: "3-letter currency code (INR, USD, GBP, EUR)" },
      tax_regime: { type: "string", description: "INDIA_GST, US_SALES_TAX, UK_EU_VAT, GLOBAL_CUSTOM" },
      gstin: { type: "string", description: "Optional GSTIN / Tax ID" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "org:manage");
      const name = String(args.name ?? "").trim();
      if (name.length < 2) throw new Error("Company name must be at least 2 characters.");
      const currency = String(args.base_currency_code ?? "INR").toUpperCase();
      const regime = String(args.tax_regime ?? "INDIA_GST").toUpperCase();
      if (!["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"].includes(regime)) {
        throw new Error(`Invalid tax_regime "${regime}".`);
      }
      const validatedIds = validateCompanyTaxIdentifiers({
        gstin: args.gstin ? String(args.gstin) : null,
      });
      return {
        actionSummary: `Create new company "${name}" (${currency}, ${regime}) with full Chart of Accounts`,
        headline: `Create Company: ${name}`,
        details: [
          { label: "Company Name", value: name },
          { label: "Base Currency", value: currency },
          { label: "Tax Regime", value: regime },
          { label: "Tax ID / GSTIN", value: validatedIds.gstin ?? "—" },
          { label: "Provisioning", value: "Auto-seeds Fiscal Year, 12 Periods & 28-group COA (incl. 2220 Retainers)" },
        ],
        resolvedArgs: {
          name,
          base_currency_code: currency,
          tax_regime: regime,
          gstin: validatedIds.gstin,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      const name = String(args.name);
      const currency = String(args.base_currency_code ?? "INR").toUpperCase();
      const regime = String(args.tax_regime ?? "INDIA_GST").toUpperCase() as TaxRegime;
      const gstin = args.gstin ? String(args.gstin) : null;

      const created = await createCompanyWithSetup({
        actorId: ctx.session.userId,
        actorRole: ctx.session.role,
        currentOrganizationId: ctx.organization.organizationId,
        preferredUxMode: ctx.session.preferredUxMode,
        name,
        baseCurrencyCode: currency,
        activeTaxRegime: regime,
        gstin,
        switchImmediately: false,
      });
      return {
        summary: `Created company "${created.organization.name}" (${created.organization.baseCurrencyCode}, ${created.organization.activeTaxRegime}, ${created.fiscalYearCode}) with full Chart of Accounts.`,
        data: { organization: created.organization, fiscalYearCode: created.fiscalYearCode },
        resultHref: "/settings/companies",
      };
    },
  },
  {
    name: "shut_company",
    domain: "company",
    description:
      "Shut (unload) a company cleanly without losing any data (TallyPrime Ctrl+F3). Switches to another open active company if available.",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {
      target_organization_id: {
        type: "string",
        description: "Optional Organization ID or company name to shut (defaults to active company)",
      },
      reason: { type: "string", description: "Optional reason recorded in EditLog" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "org:manage");
      const ref = String(args.target_organization_id ?? "").trim();
      const target = ref
        ? ctx.companies.find(
            (c) =>
              c.organizationId === ref ||
              c.name.toLowerCase() === ref.toLowerCase() ||
              c.name.toLowerCase().includes(ref.toLowerCase())
          )
        : ctx.organization;
      if (!target) {
        throw new Error(`No accessible company matching "${ref}" found in your memberships.`);
      }
      const fallback = ctx.companies.find(
        (c) => c.organizationId !== target.organizationId && (c.status ?? "ACTIVE") === "ACTIVE"
      );
      return {
        actionSummary: `Shut company "${target.name}" (Ctrl+F3) cleanly with zero data loss`,
        headline: `Shut Company: ${target.name}`,
        warnings: fallback
          ? [`Active session will switch cleanly to "${fallback.name}".`]
          : [
              "No other ACTIVE company is open; you will enter the Tally-style Company Shut lobby without logging out.",
            ],
        details: [
          { label: "Target Company", value: `${target.name} (${target.baseCurrencyCode})` },
          { label: "Current Status", value: target.status ?? "ACTIVE" },
          { label: "Data Preserved", value: "100% — Vouchers, Ledgers, Masters & EditLog intact" },
          { label: "Reason", value: String(args.reason ?? "Shut Company (Ctrl+F3)") },
        ],
        resolvedArgs: {
          target_organization_id: target.organizationId,
          reason: args.reason ? String(args.reason) : "Shut Company (Ctrl+F3) via PrimeBot",
        },
        checks: {
          rbacOk: rbac.ok && (target.role === "OWNER" || target.role === "ADMIN"),
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      const targetId = String(args.target_organization_id || ctx.organization.organizationId);
      const res = await shutCompany({
        actorId: ctx.session.userId,
        currentOrganizationId: ctx.session.organizationId,
        targetOrganizationId: targetId,
        reason: args.reason ? String(args.reason) : undefined,
      });
      return {
        summary: res.switchedToOrganizationName
          ? `Shut company "${res.organization.name}" cleanly and switched active workspace to "${res.switchedToOrganizationName}".`
          : `Shut company "${res.organization.name}" cleanly. Re-open any company from Settings -> Companies.`,
        data: {
          organization: res.organization,
          switchedOrganizationId: res.switchedToOrganizationId ?? res.organization.id,
          switchedRole: res.switchedToRole ?? ctx.session.role,
          switchedOrganizationStatus: res.switchedToOrganizationId ? "ACTIVE" : "SHUT",
          requiresSessionRefresh: targetId === ctx.session.organizationId,
        },
        resultHref: "/settings/companies",
      };
    },
  },
  {
    name: "reopen_company",
    domain: "company",
    description: "Re-open a previously SHUT company (or restore an ARCHIVED company) back to ACTIVE status.",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {
      target_organization_id: {
        type: "string",
        description: "Organization ID or company name to re-open",
        required: true,
      },
      switch_immediately: {
        type: "boolean",
        description: "Whether to switch active workspace to the reopened company (default true)",
      },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "org:manage");
      const ref = String(args.target_organization_id ?? "").trim();
      const target = ctx.companies.find(
        (c) =>
          c.organizationId === ref ||
          c.name.toLowerCase() === ref.toLowerCase() ||
          c.name.toLowerCase().includes(ref.toLowerCase())
      );
      if (!target) {
        throw new Error(`No accessible company matching "${ref}" found in your memberships.`);
      }
      const switchNow = args.switch_immediately === undefined ? true : isTruthyFlag(args.switch_immediately);
      return {
        actionSummary: `Re-open company "${target.name}" back to ACTIVE status`,
        headline: `Re-open Company: ${target.name}`,
        details: [
          { label: "Target Company", value: `${target.name} (${target.baseCurrencyCode})` },
          { label: "Current Status", value: target.status ?? "SHUT" },
          { label: "Switch Immediately", value: switchNow ? "Yes" : "No" },
        ],
        resolvedArgs: {
          target_organization_id: target.organizationId,
          switch_immediately: switchNow,
        },
        checks: {
          rbacOk: rbac.ok && (target.role === "OWNER" || target.role === "ADMIN"),
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      const targetId = String(args.target_organization_id);
      const switchNow = args.switch_immediately === undefined ? true : isTruthyFlag(args.switch_immediately);
      const targetCandidate = ctx.companies.find((c) => c.organizationId === targetId);
      const isArchived = targetCandidate?.status === "ARCHIVED";
      const res = isArchived
        ? await restoreArchivedCompany({
            actorId: ctx.session.userId,
            targetOrganizationId: targetId,
            switchImmediately: switchNow,
          })
        : await reopenCompany({
            actorId: ctx.session.userId,
            targetOrganizationId: targetId,
            switchImmediately: switchNow,
          });
      const verb = isArchived ? "Restored" : "Re-opened";
      return {
        summary: `${verb} "${res.organization.name}" to ACTIVE status${switchNow ? " and switched active workspace." : "."}`,
        data: {
          organization: res.organization,
          switchedOrganizationId: res.organization.id,
          switchedRole: res.role,
          switchedOrganizationStatus: "ACTIVE",
          requiresSessionRefresh: switchNow,
        },
        resultHref: "/dashboard",
      };
    },
  },
  {
    name: "archive_company",
    domain: "company",
    description:
      "Archive a company into the Read-Only Statutory Vault (locks all writes with 423 while preserving financial reports, EditLog & backups per MCA Sec 128(5) & GST Sec 36).",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {
      target_organization_id: {
        type: "string",
        description: "Optional Organization ID or company name to archive (defaults to active company)",
      },
      reason: { type: "string", description: "Reason for archiving into the Statutory Vault" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "org:manage");
      const ref = String(args.target_organization_id ?? "").trim();
      const target = ref
        ? ctx.companies.find(
            (c) =>
              c.organizationId === ref ||
              c.name.toLowerCase() === ref.toLowerCase() ||
              c.name.toLowerCase().includes(ref.toLowerCase())
          )
        : ctx.organization;
      if (!target) {
        throw new Error(`No accessible company matching "${ref}" found in your memberships.`);
      }
      return {
        actionSummary: `Archive "${target.name}" into Read-Only Statutory Vault`,
        headline: `Archive Company Vault: ${target.name}`,
        warnings: [
          "All posting/mutation endpoints & MCP writes will return 423 Locked until restored.",
          "Financial statements, GST/TDS reports, EditLog & AES-256-GCM backups remain readable for statutory audits.",
        ],
        details: [
          { label: "Target Company", value: `${target.name} (${target.baseCurrencyCode})` },
          { label: "Retention Alignment", value: "Companies Act Sec 128(5) (8 yrs) & GST Sec 36 (6 yrs)" },
          { label: "Reason", value: String(args.reason ?? "Statutory Vault Archive") },
        ],
        resolvedArgs: {
          target_organization_id: target.organizationId,
          reason: args.reason ? String(args.reason) : "Archived into Statutory Vault via PrimeBot",
        },
        checks: {
          rbacOk: rbac.ok && (target.role === "OWNER" || target.role === "ADMIN"),
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      const targetId = String(args.target_organization_id || ctx.organization.organizationId);
      const res = await archiveCompany({
        actorId: ctx.session.userId,
        targetOrganizationId: targetId,
        reason: args.reason ? String(args.reason) : undefined,
      });
      return {
        summary: `Archived "${res.organization.name}" into Read-Only Statutory Vault. All writes are now locked (423).`,
        data: {
          organization: res.organization,
          switchedOrganizationId: res.organization.id,
          switchedRole: ctx.session.role,
          switchedOrganizationStatus: "ARCHIVED",
          requiresSessionRefresh: targetId === ctx.session.organizationId,
        },
        resultHref: "/settings/companies",
      };
    },
  },
  {
    name: "split_company_fy",
    domain: "company",
    description:
      "Split active company data by Financial Year (TallyPrime Alt+Y): runs pre-split verification, folds closing P&L into Retained Earnings (3100), and carries forward balanced BS opening balances & masters into a new company.",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {
      split_date: {
        type: "string",
        description: "Split start date in YYYY-MM-DD format (e.g. 2026-04-01)",
        required: true,
      },
      new_company_name: {
        type: "string",
        description: "Optional display name for the split child company",
      },
      carry_forward_masters: {
        type: "boolean",
        description: "Copy Parties, Items, Godowns, Cost Centres, Tax Configs (default true)",
      },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "org:manage");
      const splitDateStr = String(args.split_date ?? "").trim();
      const parsedDate = new Date(splitDateStr);
      if (!splitDateStr || Number.isNaN(parsedDate.getTime())) {
        throw new Error("Provide a valid split_date in YYYY-MM-DD format (e.g. 2026-04-01).");
      }
      const verification = await verifyCompanyDataBeforeSplit({
        organizationId: ctx.organization.organizationId,
        splitDate: parsedDate,
        actorId: ctx.session.userId,
      });
      const carryMasters =
        args.carry_forward_masters === undefined ? true : isTruthyFlag(args.carry_forward_masters);
      const newName =
        String(args.new_company_name ?? "").trim() ||
        `${ctx.organization.name} (From ${verification.splitDate})`;

      return {
        actionSummary: `Split "${ctx.organization.name}" from ${verification.splitDate} into "${newName}"`,
        headline: `FY Data Split (Alt+Y): ${ctx.organization.name}`,
        warnings: [...verification.errors, ...verification.warnings],
        details: [
          { label: "Source Company", value: ctx.organization.name },
          { label: "New Split Company", value: newName },
          { label: "Split Date", value: verification.splitDate },
          { label: "Closing TB Cutoff", value: verification.cutoffAsOfDate },
          {
            label: "Pre-Split Verification",
            value: verification.canSplit ? "PASSED (Balanced TB)" : "BLOCKED — Errors Found",
          },
          {
            label: "Net Profit Folded into 3100",
            value: `${ctx.organization.baseCurrencyCode} ${verification.stats.retainedEarningsCarryForward}`,
          },
          { label: "Carry Forward Masters", value: carryMasters ? "Yes" : "No" },
        ],
        resolvedArgs: {
          split_date: verification.splitDate,
          new_company_name: newName,
          carry_forward_masters: carryMasters,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: verification.canSplit,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      const splitDate = new Date(String(args.split_date));
      const res = await splitCompanyByFiscalYear({
        organizationId: ctx.organization.organizationId,
        actorId: ctx.session.userId,
        actorRole: ctx.session.role,
        splitDate,
        newCompanyName: args.new_company_name ? String(args.new_company_name) : undefined,
        carryForwardMasters:
          args.carry_forward_masters === undefined ? true : isTruthyFlag(args.carry_forward_masters),
      });
      return {
        summary: `Split "${ctx.organization.name}" into "${res.newOrganization.name}" (${res.fiscalYearCode}). Opening TB balanced (Dr ${res.openingSummary.totalOpeningDebit} = Cr ${res.openingSummary.totalOpeningCredit}); Net Profit ${res.openingSummary.netProfitFoldedIntoRetainedEarnings} folded into Retained Earnings.`,
        data: {
          newOrganization: res.newOrganization,
          openingSummary: res.openingSummary,
        },
        resultHref: "/settings/companies",
      };
    },
  },
  {
    name: "delete_company",
    domain: "company",
    description:
      "Safely hard-delete an EMPTY/SANDBOX company (0 posted vouchers only; OWNER-only). Automatically reassigns all users to fallback ACTIVE companies so zero users are cascade-deleted. Live companies with posted vouchers are blocked per MCA Sec 128(5) & GST Sec 36.",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {
      target_organization_id: {
        type: "string",
        description: "Organization ID or company name to permanently delete",
        required: true,
      },
      confirm_company_name: {
        type: "string",
        description: "Exact company name typed as confirmation",
        required: true,
      },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const ref = String(args.target_organization_id ?? "").trim();
      const target = ctx.companies.find(
        (c) =>
          c.organizationId === ref ||
          c.name.toLowerCase() === ref.toLowerCase() ||
          c.name.toLowerCase().includes(ref.toLowerCase())
      );
      if (!target) {
        throw new Error(`No accessible company matching "${ref}" found in your memberships.`);
      }
      const confirmName = String(args.confirm_company_name ?? "").trim();
      const impact = await getCompanyDeleteImpact({
        actorId: ctx.session.userId,
        targetOrganizationId: target.organizationId,
      });
      const nameMatches = confirmName.toLowerCase() === impact.name.trim().toLowerCase();
      const warnings = [...impact.blockingReasons];
      if (!nameMatches) {
        warnings.push(`confirm_company_name must match exact company name "${impact.name}".`);
      }

      return {
        actionSummary: `Permanently delete empty/sandbox company "${impact.name}" (0 posted vouchers)`,
        headline: `Safe Delete Company: ${impact.name}`,
        warnings,
        details: [
          { label: "Target Company", value: impact.name },
          { label: "Posted Vouchers", value: String(impact.counts.postedVouchers) },
          { label: "Total Vouchers / EditLogs", value: `${impact.counts.totalVouchers} / ${impact.counts.editLogs}` },
          { label: "Affected Users to Reassign", value: String(impact.affectedUsers.length) },
          { label: "Stranded Users (Blockers)", value: String(impact.strandedUsersCount) },
          { label: "Eligibility", value: impact.canHardDelete && nameMatches ? "ELIGIBLE (Empty Sandbox)" : "BLOCKED" },
        ],
        resolvedArgs: {
          target_organization_id: impact.organizationId,
          confirm_company_name: confirmName,
        },
        checks: {
          rbacOk: impact.isOwner,
          rbacPermission: "org:manage",
          periodLockOk: impact.canHardDelete && nameMatches,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      const res = await safeDeleteCompany({
        actorId: ctx.session.userId,
        currentOrganizationId: ctx.session.organizationId,
        targetOrganizationId: String(args.target_organization_id),
        confirmCompanyName: String(args.confirm_company_name ?? ""),
      });
      return {
        summary: `Permanently deleted empty/sandbox company "${res.deletedOrganizationName}". Safely reassigned ${res.reassignedUserCount} user(s) and recorded statutory tombstone EditLog in "${res.fallbackOrganizationName}".`,
        data: {
          deletedOrganizationId: res.deletedOrganizationId,
          deletedOrganizationName: res.deletedOrganizationName,
          reassignedUserCount: res.reassignedUserCount,
          switchedOrganizationId: res.fallbackOrganizationId,
          switchedRole: res.fallbackRole,
          switchedOrganizationStatus: "ACTIVE",
          requiresSessionRefresh: res.switchedSession,
        },
        resultHref: "/settings/companies",
      };
    },
  },
  {
    name: "switch_tax_regime",
    domain: "company",
    description: "Switch the active company's live tax regime (INDIA_GST, US_SALES_TAX, UK_EU_VAT, GLOBAL_CUSTOM).",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {
      tax_regime: { type: "string", description: "INDIA_GST, US_SALES_TAX, UK_EU_VAT, or GLOBAL_CUSTOM", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "org:manage");
      const regime = String(args.tax_regime ?? "").toUpperCase();
      if (!["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"].includes(regime)) {
        throw new Error(`Invalid tax_regime "${regime}".`);
      }
      return {
        actionSummary: `Switch tax regime of "${ctx.organization.name}" to ${regime}`,
        headline: `Switch Tax Regime → ${regime}`,
        details: [
          { label: "Company", value: ctx.organization.name },
          { label: "Current Regime", value: ctx.organization.activeTaxRegime },
          { label: "New Regime", value: regime },
        ],
        resolvedArgs: { tax_regime: regime },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "org:manage")) {
        throw new Error("Forbidden: missing permission 'org:manage'.");
      }
      const regime = String(args.tax_regime) as TaxRegime;
      const updated = await prisma.organization.update({
        where: { id: ctx.organization.organizationId },
        data: { activeTaxRegime: regime },
      });
      await recordEditLog({
        organizationId: ctx.organization.organizationId,
        entityType: "Organization",
        entityId: ctx.organization.organizationId,
        action: "UPDATE",
        previousJson: { activeTaxRegime: ctx.organization.activeTaxRegime },
        nextJson: { activeTaxRegime: regime },
        reason: `[PrimeBot] Switched tax regime to ${regime}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Updated ${updated.name} tax regime to ${regime}.`,
        data: { activeTaxRegime: regime },
      };
    },
  },
  {
    name: "toggle_record_lock",
    domain: "governance",
    description: "Lock an accounting period or release an existing active record lock.",
    kind: "WRITE",
    requiredPermission: "locks:manage",
    parameters: {
      action: { type: "string", description: "LOCK or UNLOCK", required: true },
      period_id: { type: "string", description: "AccountingPeriod ID when locking a period" },
      lock_id: { type: "string", description: "RecordLock ID when unlocking" },
      reason: { type: "string", description: "Audit reason for lock/unlock", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "locks:manage");
      const action = String(args.action ?? "LOCK").toUpperCase();
      if (action !== "LOCK" && action !== "UNLOCK") {
        throw new Error(`Invalid lock action "${action}". Expected LOCK or UNLOCK.`);
      }
      const reason = String(args.reason ?? "Period close via PrimeBot");
      if (action === "LOCK") {
        const periodId = String(args.period_id ?? "");
        if (!periodId) throw new Error("period_id is required to lock a period.");
        await assertTenantOwnership(ctx.organization.organizationId, { periodId });
      } else {
        const lockId = String(args.lock_id ?? "");
        if (!lockId) throw new Error("lock_id is required to release a lock.");
        await assertTenantOwnership(ctx.organization.organizationId, { recordLockId: lockId });
      }
      return {
        actionSummary: `${action === "LOCK" ? "Lock accounting period" : "Release record lock"} (${reason})`,
        headline: action === "LOCK" ? "Create Accounting Period Lock" : "Release Record Lock",
        details: [
          { label: "Operation", value: action },
          { label: "Target ID", value: String(action === "LOCK" ? args.period_id : args.lock_id) },
          { label: "Reason", value: reason },
        ],
        resolvedArgs: { action, period_id: args.period_id, lock_id: args.lock_id, reason },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "locks:manage")) {
        throw new Error("Forbidden: missing permission 'locks:manage'.");
      }
      const action = String(args.action).toUpperCase();
      const reason = `[PrimeBot] ${String(args.reason ?? "Governance action")}`;
      if (action === "LOCK") {
        await assertTenantOwnership(ctx.organization.organizationId, { periodId: String(args.period_id) });
        const lock = await createRecordLock({
          organizationId: ctx.organization.organizationId,
          scopeType: "PERIOD",
          periodId: String(args.period_id),
          reason,
          lockedById: ctx.session.userId,
        });
        return {
          summary: `Locked period successfully (Lock ID ${lock.id}).`,
          data: { lock },
          resultHref: "/settings/locking-audit",
        };
      }
      await assertTenantOwnership(ctx.organization.organizationId, { recordLockId: String(args.lock_id) });
      const released = await releaseRecordLock({
        organizationId: ctx.organization.organizationId,
        lockId: String(args.lock_id),
        actorId: ctx.session.userId,
        reason,
      });
      return {
        summary: `Released lock ${released.id}.`,
        data: { lock: released },
        resultHref: "/settings/locking-audit",
      };
    },
  },
  {
    name: "act_on_approval",
    domain: "governance",
    description: "Approve or reject a pending ERP approval request.",
    kind: "WRITE",
    requiredPermission: "approvals:act",
    parameters: {
      request_id: { type: "string", description: "ApprovalRequest ID", required: true },
      decision: { type: "string", description: "APPROVED or REJECTED", required: true },
      comment: { type: "string", description: "Decision comment" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "approvals:act");
      const requestId = String(args.request_id ?? "");
      const decision = String(args.decision ?? "APPROVED").toUpperCase();
      if (decision !== "APPROVED" && decision !== "REJECTED") {
        throw new Error(`Invalid approval decision "${decision}". Expected APPROVED or REJECTED.`);
      }
      await assertTenantOwnership(ctx.organization.organizationId, { approvalRequestId: requestId });
      return {
        actionSummary: `${decision} approval request ${requestId}`,
        headline: `Approval Decision: ${decision}`,
        details: [
          { label: "Request ID", value: requestId },
          { label: "Decision", value: decision },
          { label: "Comment", value: String(args.comment ?? "Processed via PrimeBot") },
        ],
        resolvedArgs: { request_id: requestId, decision, comment: String(args.comment ?? "Processed via PrimeBot") },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "approvals:act")) {
        throw new Error("Forbidden: missing permission 'approvals:act'.");
      }
      await assertTenantOwnership(ctx.organization.organizationId, {
        approvalRequestId: String(args.request_id),
      });
      const res = await processApprovalDecision({
        organizationId: ctx.organization.organizationId,
        requestId: String(args.request_id),
        actorId: ctx.session.userId,
        actorRole: ctx.session.role,
        decision: String(args.decision) as "APPROVED" | "REJECTED",
        comment: `[PrimeBot] ${String(args.comment ?? "")}`,
      });
      return {
        summary: `Approval request ${String(args.request_id)} marked ${String(args.decision)}.`,
        data: { approval: res },
        resultHref: "/settings/approvals",
      };
    },
  },

  // 2. ACCOUNTING & BANKING WRITES
  {
    name: "create_ledger_account",
    domain: "accounting",
    description: "Create a new Chart of Accounts ledger under an account group.",
    kind: "WRITE",
    requiredPermission: "accounting:write",
    parameters: {
      code: { type: "string", description: "Unique ledger code e.g. 5210", required: true },
      name: { type: "string", description: "Ledger name e.g. Cloud Hosting Expense", required: true },
      group_name: { type: "string", description: "Account group name or nature (EXPENSE, INCOME, ASSET, LIABILITY, EQUITY)" },
      opening_balance: { type: "number", description: "Optional opening balance (default 0)" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "accounting:write");
      const code = String(args.code ?? "").trim().toUpperCase();
      const name = String(args.name ?? "").trim();
      const groupHint = String(args.group_name ?? "EXPENSE").trim();
      const group =
        (await prisma.accountGroup.findFirst({
          where: {
            organizationId: ctx.organization.organizationId,
            OR: [
              { name: { contains: groupHint, mode: "insensitive" } },
              ...( ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"].includes(groupHint.toUpperCase())
                ? [{ nature: groupHint.toUpperCase() as never }]
                : []),
            ],
          },
        })) ??
        (await prisma.accountGroup.findFirstOrThrow({
          where: { organizationId: ctx.organization.organizationId },
        }));

      return {
        actionSummary: `Create ledger "${code} — ${name}" under group "${group.name}"`,
        headline: `Create Ledger Account: ${name}`,
        details: [
          { label: "Ledger Code", value: code },
          { label: "Ledger Name", value: name },
          { label: "Account Group", value: `${group.name} (${group.nature})` },
          { label: "Opening Balance", value: toMoneyString(Number(args.opening_balance ?? 0)) },
        ],
        resolvedArgs: {
          code,
          name,
          group_id: group.id,
          opening_balance: toMoneyString(Number(args.opening_balance ?? 0)),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "accounting:write")) {
        throw new Error("Forbidden: missing permission 'accounting:write'.");
      }
      const group = await prisma.accountGroup.findFirst({
        where: { id: String(args.group_id), organizationId: ctx.organization.organizationId },
      });
      if (!group) throw new Error("Account group does not belong to the active company.");
      const ledger = await prisma.ledgerAccount.create({
        data: {
          organizationId: ctx.organization.organizationId,
          code: String(args.code),
          name: String(args.name),
          groupId: group.id,
          currencyCode: ctx.organization.baseCurrencyCode,
          openingBalance: toDbDecimal(String(args.opening_balance ?? "0")),
        },
      });
      await recordEditLog({
        organizationId: ctx.organization.organizationId,
        entityType: "LedgerAccount",
        entityId: ledger.id,
        action: "CREATE",
        nextJson: ledger,
        reason: `[PrimeBot] Created ledger ${ledger.code} - ${ledger.name}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created ledger account ${ledger.code} — ${ledger.name} under ${group.name}.`,
        data: { ledger },
        resultHref: "/accounting/coa",
      };
    },
  },
  {
    name: "post_voucher",
    domain: "accounting",
    description:
      "Stage and post a balanced double-entry accounting voucher (single-pair OR multi-line compound entries) across any of the 14 VoucherTypes (JOURNAL, PAYMENT, RECEIPT, CONTRA, SALES, PURCHASE, DEBIT_NOTE, CREDIT_NOTE, POS, etc.).",
    kind: "WRITE",
    requiredPermission: "accounting:post",
    parameters: {
      voucher_type: { type: "string", description: "JOURNAL, PAYMENT, RECEIPT, CONTRA, SALES, PURCHASE, DEBIT_NOTE, CREDIT_NOTE, etc.", required: true },
      posting_date: { type: "string", description: "YYYY-MM-DD posting date" },
      debit_account: { type: "string", description: "Debit ledger ID, code, or name (for 2-line vouchers)" },
      credit_account: { type: "string", description: "Credit ledger ID, code, or name (for 2-line vouchers)" },
      amount: { type: "number", description: "Voucher amount (> 0, for 2-line vouchers)" },
      lines: { type: "array", description: "Optional multi-line entries: [{ side: 'DEBIT'|'CREDIT', account, amount, narration?, cost_centre? }]" },
      lines_text: { type: "string", description: "Optional newline-separated lines: 'DR | Ledger | Amount | Narration?' or 'CR | Ledger | Amount'" },
      narration: { type: "string", description: "Voucher narration / memo" },
      reference_number: { type: "string", description: "Optional external ref #" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "accounting:post");
      const orgId = ctx.organization.organizationId;
      const voucherType = String(args.voucher_type ?? "JOURNAL").toUpperCase();
      const postingDate = String(args.posting_date ?? todayIso());

      const rawLines = parseVoucherLinesArg(args);
      if (rawLines.length < 2) {
        throw new Error(
          "Provide either debit_account + credit_account + amount, or at least 2 multi-line voucher entries in 'lines' / 'lines_text'."
        );
      }

      const resolvedLines: Array<{
        accountId: string;
        accountCode: string;
        accountName: string;
        costCentreId: string | null;
        debit: string;
        credit: string;
        narration?: string;
      }> = [];

      for (const line of rawLines) {
        const dr = roundMoney(line.debit, 2);
        const cr = roundMoney(line.credit, 2);
        if (dr.lt(0) || cr.lt(0) || (dr.eq(0) && cr.eq(0)) || (dr.gt(0) && cr.gt(0))) {
          throw new Error(`Voucher line for "${line.account}" must have a positive debit OR positive credit (not both).`);
        }
        const acc = await resolveAccountByIdOrName(orgId, line.account);
        if (!acc) {
          throw new Error(`Could not find ledger matching "${line.account}" in ${ctx.organization.name}.`);
        }
        let costCentreId: string | null = null;
        if (line.costCentre) {
          const cc = await resolveCostCentreByIdOrName(orgId, line.costCentre);
          if (!cc) {
            throw new Error(`Could not find cost centre matching "${line.costCentre}" in ${ctx.organization.name}.`);
          }
          costCentreId = cc.id;
        }
        resolvedLines.push({
          accountId: acc.id,
          accountCode: acc.code,
          accountName: acc.name,
          costCentreId,
          debit: dr.toFixed(2),
          credit: cr.toFixed(2),
          narration: line.narration,
        });
      }

      const totalDebit = roundMoney(sumMoney(resolvedLines.map((l) => l.debit)), 2);
      const totalCredit = roundMoney(sumMoney(resolvedLines.map((l) => l.credit)), 2);
      if (totalDebit.lte(0)) {
        throw new Error("Voucher total must be greater than zero.");
      }
      if (!isEqualMoney(totalDebit, totalCredit, 2)) {
        throw new Error(
          `Voucher is unbalanced: Total Debits (${totalDebit.toFixed(2)}) !== Total Credits (${totalCredit.toFixed(2)}). Difference: ${totalDebit.minus(totalCredit).abs().toFixed(2)}.`
        );
      }
      const uniqueAccountIds = Array.from(new Set(resolvedLines.map((l) => l.accountId)));
      if (uniqueAccountIds.length < 2) {
        throw new Error("Debit and credit ledger accounts must be different.");
      }
      const uniqueCostCentreIds = Array.from(
        new Set(resolvedLines.map((l) => l.costCentreId).filter((id): id is string => Boolean(id)))
      );

      await assertTenantOwnership(orgId, {
        accountIds: uniqueAccountIds,
        ...(uniqueCostCentreIds.length > 0 ? { costCentreIds: uniqueCostCentreIds } : {}),
      });

      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(postingDate), moduleKey: "ACCOUNTING" });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Target accounting period is locked.");
      }

      const firstDr = resolvedLines.find((l) => d(l.debit).gt(0));
      const firstCr = resolvedLines.find((l) => d(l.credit).gt(0));
      const summaryDesc =
        resolvedLines.length === 2 && firstDr && firstCr
          ? `Dr ${firstDr.accountName} / Cr ${firstCr.accountName}`
          : `${resolvedLines.length} compound ledger lines`;

      return {
        actionSummary: `Post ${voucherType} voucher for ${ctx.organization.baseCurrencyCode} ${totalDebit.toFixed(2)}: ${summaryDesc}`,
        headline: `Double-Entry ${voucherType} Voucher Preview (${resolvedLines.length} lines)`,
        warnings,
        drCrLines: resolvedLines.map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: l.debit,
          credit: l.credit,
        })),
        totals: { debit: totalDebit.toFixed(2), credit: totalCredit.toFixed(2), balanced: true },
        details: [
          { label: "Posting Date", value: postingDate },
          { label: "Currency", value: ctx.organization.baseCurrencyCode },
          { label: "Lines", value: String(resolvedLines.length) },
          { label: "Narration", value: String(args.narration ?? "Posted via PrimeBot") },
        ],
        resolvedArgs: {
          voucher_type: voucherType,
          posting_date: postingDate,
          resolved_lines: resolvedLines.map((l) => ({
            account_id: l.accountId,
            cost_centre_id: l.costCentreId,
            debit_amount: toDbDecimal(l.debit),
            credit_amount: toDbDecimal(l.credit),
            narration: l.narration ?? null,
          })),
          narration: String(args.narration ?? "Posted via PrimeBot"),
          reference_number: args.reference_number ? String(args.reference_number) : null,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "accounting:post")) {
        throw new Error("Forbidden: missing permission 'accounting:post'.");
      }
      const orgId = ctx.organization.organizationId;

      let linesToPost: Array<{
        accountId: string;
        costCentreId?: string | null;
        debitAmount: string;
        creditAmount: string;
        narration?: string | null;
      }> = [];

      if (Array.isArray(args.resolved_lines) && args.resolved_lines.length >= 2) {
        linesToPost = (args.resolved_lines as Array<Record<string, unknown>>).map((l) => ({
          accountId: String(l.account_id),
          costCentreId: l.cost_centre_id ? String(l.cost_centre_id) : null,
          debitAmount: toDbDecimal(String(l.debit_amount ?? "0")),
          creditAmount: toDbDecimal(String(l.credit_amount ?? "0")),
          narration: l.narration ? String(l.narration) : null,
        }));
      } else {
        // Backward compatibility for pending actions staged before multi-line upgrade
        const drId = String(args.debit_account_id);
        const crId = String(args.credit_account_id);
        const amt = toDbDecimal(String(args.amount));
        linesToPost = [
          { accountId: drId, debitAmount: amt, creditAmount: "0.0000" },
          { accountId: crId, debitAmount: "0.0000", creditAmount: amt },
        ];
      }

      const accountIds = Array.from(new Set(linesToPost.map((l) => l.accountId)));
      const costCentreIds = Array.from(
        new Set(linesToPost.map((l) => l.costCentreId).filter((id): id is string => Boolean(id)))
      );
      await assertTenantOwnership(orgId, {
        accountIds,
        ...(costCentreIds.length > 0 ? { costCentreIds } : {}),
      });

      const { voucher } = await createAndPostVoucher(
        {
          organizationId: orgId,
          voucherType: String(args.voucher_type) as VoucherType,
          postingDate: String(args.posting_date),
          referenceNumber: args.reference_number ? String(args.reference_number) : null,
          currencyCode: ctx.organization.baseCurrencyCode,
          exchangeRate: "1",
          narration: `[PrimeBot] ${String(args.narration ?? "Voucher Entry")}`,
          postImmediately: true,
          sourceEntityType: "PrimeBot",
          lines: linesToPost,
        },
        ctx.session.userId
      );
      return {
        summary: `Posted ${voucher.voucherType} voucher ${voucher.voucherNumber} (${voucher.status}, ${linesToPost.length} lines) for ${ctx.organization.baseCurrencyCode} ${toMoneyString(voucher.totalBaseDebit)}.`,
        data: { voucher },
        resultHref: "/accounting/vouchers",
      };
    },
  },
  {
    name: "create_cost_centre",
    domain: "accounting",
    description: "Create a cost centre under the primary cost category.",
    kind: "WRITE",
    requiredPermission: "accounting:write",
    parameters: {
      code: { type: "string", description: "Cost centre code", required: true },
      name: { type: "string", description: "Cost centre name", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "accounting:write");
      return {
        actionSummary: `Create Cost Centre "${String(args.code).toUpperCase()} — ${String(args.name)}"`,
        headline: `Create Cost Centre: ${String(args.name)}`,
        details: [
          { label: "Code", value: String(args.code).toUpperCase() },
          { label: "Name", value: String(args.name) },
        ],
        resolvedArgs: { code: String(args.code).toUpperCase(), name: String(args.name) },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "accounting:write")) {
        throw new Error("Forbidden: missing permission 'accounting:write'.");
      }
      const orgId = ctx.organization.organizationId;
      let category = await prisma.costCentreCategory.findFirst({ where: { organizationId: orgId } });
      if (!category) {
        category = await prisma.costCentreCategory.create({
          data: { organizationId: orgId, name: "Primary Cost Category" },
        });
      }
      const cc = await prisma.costCentre.create({
        data: {
          organizationId: orgId,
          categoryId: category.id,
          code: String(args.code),
          name: String(args.name),
        },
      });
      await recordEditLog({
        organizationId: orgId,
        entityType: "CostCentre",
        entityId: cc.id,
        action: "CREATE",
        nextJson: cc,
        reason: `[PrimeBot] Created Cost Centre ${cc.code}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created Cost Centre ${cc.code} — ${cc.name}.`,
        data: { costCentre: cc },
        resultHref: "/accounting/cost-centres",
      };
    },
  },
  {
    name: "run_forex_revaluation",
    domain: "accounting",
    description: "Run period-end unrealized forex revaluation for foreign-currency balances.",
    kind: "WRITE",
    requiredPermission: "forex:revalue",
    parameters: {
      reval_date: { type: "string", description: "YYYY-MM-DD revaluation date" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "forex:revalue");
      const revalDate = String(args.reval_date ?? todayIso());
      const defaults = await resolveDefaultAccounts(ctx.organization.organizationId);
      if (!defaults.fxGainLoss) throw new Error("No FX Gain/Loss or expense ledger found.");
      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: ctx.organization.organizationId, postingDate: new Date(revalDate) });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Target period is locked.");
      }
      return {
        actionSummary: `Run unrealized Forex Revaluation as of ${revalDate}`,
        headline: `Forex Revaluation (${revalDate})`,
        warnings,
        details: [
          { label: "Revaluation Date", value: revalDate },
          { label: "FX Gain/Loss Ledger", value: `${defaults.fxGainLoss.code} ${defaults.fxGainLoss.name}` },
        ],
        resolvedArgs: { reval_date: revalDate, fx_account_id: defaults.fxGainLoss.id },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "forex:revalue")) {
        throw new Error("Forbidden: missing permission 'forex:revalue'.");
      }
      await assertTenantOwnership(ctx.organization.organizationId, {
        accountIds: [String(args.fx_account_id)],
      });
      const run = await runForexRevaluation({
        organizationId: ctx.organization.organizationId,
        revalDate: String(args.reval_date),
        fxGainLossAccountId: String(args.fx_account_id),
        actorId: ctx.session.userId,
      });
      return {
        summary: `Completed Forex Revaluation run as of ${String(args.reval_date)}.`,
        data: { run },
        resultHref: "/accounting/forex",
      };
    },
  },

  // 3. SALES & O2C WRITES
  {
    name: "create_party",
    domain: "sales",
    description: "Create a new Customer or Vendor party master record.",
    kind: "WRITE",
    requiredPermission: "sales:write",
    parameters: {
      code: { type: "string", description: "Party code e.g. CUST-104", required: true },
      name: { type: "string", description: "Party name", required: true },
      party_type: { type: "string", description: "CUSTOMER, VENDOR, or BOTH", required: true },
      tax_id: { type: "string", description: "Optional GSTIN / EIN / VAT number" },
      email: { type: "string", description: "Optional email" },
      currency_code: { type: "string", description: "Optional currency code" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sales:write");
      const name = String(args.name ?? "").trim();
      if (name.length < 2) throw new Error("Party name must be at least 2 characters.");
      const partyType = String(args.party_type ?? "CUSTOMER").toUpperCase();
      if (!["CUSTOMER", "VENDOR", "BOTH"].includes(partyType)) {
        throw new Error(`Invalid party_type "${partyType}". Expected CUSTOMER, VENDOR, or BOTH.`);
      }
      const code = String(args.code ?? `${partyType === "VENDOR" ? "VEND" : "CUST"}-${Date.now().toString().slice(-4)}`).toUpperCase();
      const currency = String(args.currency_code ?? ctx.organization.baseCurrencyCode).toUpperCase();
      return {
        actionSummary: `Create ${partyType} "${name}" (${code}) in ${ctx.organization.name}`,
        headline: `Create ${partyType} Master: ${name}`,
        details: [
          { label: "Code", value: code },
          { label: "Name", value: name },
          { label: "Type", value: partyType },
          { label: "Tax ID", value: String(args.tax_id ?? "—") },
          { label: "Currency", value: currency },
        ],
        resolvedArgs: {
          code,
          name,
          party_type: partyType,
          tax_id: args.tax_id ? String(args.tax_id) : null,
          email: args.email ? String(args.email) : null,
          currency_code: currency,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "sales:write")) {
        throw new Error("Forbidden: missing permission 'sales:write'.");
      }
      const party = await prisma.party.create({
        data: {
          organizationId: ctx.organization.organizationId,
          code: String(args.code),
          name: String(args.name),
          partyType: String(args.party_type) as "CUSTOMER" | "VENDOR" | "BOTH",
          taxId: args.tax_id ? String(args.tax_id) : null,
          email: args.email ? String(args.email) : null,
          currencyCode: String(args.currency_code ?? ctx.organization.baseCurrencyCode),
        },
      });
      await recordEditLog({
        organizationId: ctx.organization.organizationId,
        entityType: "Party",
        entityId: party.id,
        action: "CREATE",
        nextJson: party,
        reason: `[PrimeBot] Created ${party.partyType} ${party.name}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created ${party.partyType} "${party.name}" (${party.code}).`,
        data: { party },
        resultHref: "/sales/customers",
      };
    },
  },
  {
    name: "create_sales_invoice",
    domain: "sales",
    description:
      "Stage and post a single-line or multi-line tax-compliant Sales Invoice with automatic multi-rate GST/VAT/Sales-Tax split, balanced AR/Revenue/Output-Tax double-entry voucher, and optional auto-creation of a new Customer.",
    kind: "WRITE",
    requiredPermission: "sales:write",
    parameters: {
      customer: { type: "string", description: "Customer ID, code, or name", required: true },
      description: { type: "string", description: "Line item description (for single-line invoice)" },
      quantity: { type: "number", description: "Quantity (default 1)" },
      unit_price: { type: "number", description: "Unit price (for single-line invoice)" },
      tax_rate_pct: { type: "number", description: "Tax rate % (e.g. 18, 0)" },
      lines: { type: "array", description: "Optional multi-line items: [{ item_code?, hsn_sac_code?, description, quantity, unit_price, tax_rate_pct }]" },
      lines_text: { type: "string", description: "Optional newline-separated items: 'Description | Qty | UnitPrice | Tax% | HSN?'" },
      invoice_date: { type: "string", description: "YYYY-MM-DD (default today)" },
      due_days: { type: "number", description: "Payment terms in days (default 30)" },
      auto_create_party: { type: "boolean", description: "If true and customer does not exist, automatically create the Customer record on approval" },
      party_tax_id: { type: "string", description: "Optional Customer GSTIN/PAN/EIN/VAT when auto-creating a new Customer" },
      is_inter_state: { type: "boolean", description: "Optional IGST inter-state supply flag (India GST)" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sales:write");
      const orgId = ctx.organization.organizationId;
      const customerRef = String(args.customer ?? "").trim();
      if (!customerRef) throw new Error("Customer name or code is required.");

      const customer = await resolvePartyByIdOrName(orgId, customerRef);
      const allowAutoCreate = isTruthyFlag(args.auto_create_party);
      if (!customer && !allowAutoCreate) {
        throw new Error(
          `Customer "${customerRef}" not found in ${ctx.organization.name}. Pass auto_create_party: true or create the customer first.`
        );
      }

      const defaults = await resolveDefaultAccounts(orgId);
      if (!defaults.receivable || !defaults.revenue || !defaults.outputTax) {
        throw new Error("Default Receivable, Revenue, or Output Tax ledgers are missing in COA.");
      }

      const defaultTax = ctx.organization.activeTaxRegime === "INDIA_GST" ? "18" : "0";
      const parsedLines = parseCommercialLinesArg(args, defaultTax);
      if (parsedLines.length === 0) {
        throw new Error("Provide at least one invoice line item (unit_price > 0 or 'lines' / 'lines_text').");
      }

      let subtotal = d(0);
      let taxTotal = d(0);
      const normalizedLines = parsedLines.map((l) => {
        const qty = d(l.quantity);
        const price = d(l.unitPrice);
        const rate = d(l.taxRatePct);
        if (qty.lte(0) || price.lt(0) || rate.lt(0)) {
          throw new Error(`Invalid quantity, price, or tax rate on line "${l.description}".`);
        }
        const lineSub = roundMoney(mulMoney(qty, price, 4), 2);
        const lineTax = roundMoney(mulMoney(lineSub, divMoney(rate, 100, 6), 4), 2);
        subtotal = subtotal.plus(lineSub);
        taxTotal = taxTotal.plus(lineTax);
        return {
          itemCode: l.itemCode ?? null,
          hsnSacCode: l.hsnSacCode ?? null,
          description: l.description,
          quantity: qty.toFixed(2),
          unitPrice: price.toFixed(2),
          taxRatePct: rate.toFixed(2),
          lineSubtotal: lineSub.toFixed(2),
          lineTax: lineTax.toFixed(2),
        };
      });

      subtotal = roundMoney(subtotal, 2);
      taxTotal = roundMoney(taxTotal, 2);
      const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
      if (grandTotal.lte(0)) throw new Error("Invoice total must be greater than zero.");

      const invoiceDate = String(args.invoice_date ?? todayIso());
      const dueDate = addDaysIso(invoiceDate, Number(args.due_days ?? 30));

      let periodLockOk = true;
      const warnings: string[] = [];
      if (!customer && allowAutoCreate) {
        warnings.push(`New Customer "${customerRef}" will be auto-created upon approval.`);
      }
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(invoiceDate), moduleKey: "SALES" });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Period locked.");
      }

      const displayCustomerName = customer ? `${customer.name} (${customer.code})` : `${customerRef} (New Customer)`;
      const drCrLines = [
        {
          accountCode: defaults.receivable.code,
          accountName: `${defaults.receivable.name} (${customer?.name ?? customerRef})`,
          debit: grandTotal.toFixed(2),
          credit: "0.00",
        },
        {
          accountCode: defaults.revenue.code,
          accountName: defaults.revenue.name,
          debit: "0.00",
          credit: subtotal.toFixed(2),
        },
      ];
      if (taxTotal.gt(0)) {
        drCrLines.push({
          accountCode: defaults.outputTax.code,
          accountName: defaults.outputTax.name,
          debit: "0.00",
          credit: taxTotal.toFixed(2),
        });
      }

      return {
        actionSummary: `Post Sales Invoice (${normalizedLines.length} line${normalizedLines.length > 1 ? "s" : ""}) to ${customer?.name ?? customerRef} for ${ctx.organization.baseCurrencyCode} ${grandTotal.toFixed(2)}`,
        headline: `Sales Invoice Preview — ${customer?.name ?? customerRef}`,
        warnings,
        drCrLines,
        totals: { debit: grandTotal.toFixed(2), credit: grandTotal.toFixed(2), balanced: true },
        details: [
          { label: "Customer", value: displayCustomerName },
          { label: "Invoice / Due Date", value: `${invoiceDate} → ${dueDate}` },
          {
            label: normalizedLines.length === 1 ? "Line" : `Items (${normalizedLines.length})`,
            value:
              normalizedLines.length === 1
                ? `${normalizedLines[0].description} × ${normalizedLines[0].quantity} @ ${normalizedLines[0].unitPrice} (+${normalizedLines[0].taxRatePct}% tax)`
                : normalizedLines.map((l) => `${l.description} (${l.quantity}×${l.unitPrice} @${l.taxRatePct}%)`).join("; "),
          },
          { label: "Subtotal / Tax / Total", value: `${subtotal.toFixed(2)} + ${taxTotal.toFixed(2)} = ${grandTotal.toFixed(2)}` },
        ],
        sampleRows:
          normalizedLines.length > 1
            ? normalizedLines.map((l) => ({
                Description: l.description,
                Qty: l.quantity,
                Rate: l.unitPrice,
                "Tax %": `${l.taxRatePct}%`,
                Tax: l.lineTax,
                Subtotal: l.lineSubtotal,
              }))
            : undefined,
        resolvedArgs: {
          customer_id: customer?.id ?? null,
          new_customer_name: customer ? null : customerRef,
          party_tax_id: args.party_tax_id ? String(args.party_tax_id) : null,
          invoice_date: invoiceDate,
          due_date: dueDate,
          is_inter_state: args.is_inter_state !== undefined ? isTruthyFlag(args.is_inter_state) : undefined,
          receivable_account_id: defaults.receivable.id,
          revenue_account_id: defaults.revenue.id,
          output_tax_account_id: defaults.outputTax.id,
          resolved_lines: normalizedLines.map((l) => ({
            itemCode: l.itemCode,
            hsnSacCode: l.hsnSacCode,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePct: l.taxRatePct,
          })),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "sales:write")) {
        throw new Error("Forbidden: missing permission 'sales:write'.");
      }
      const orgId = ctx.organization.organizationId;

      let customerId = args.customer_id ? String(args.customer_id) : "";
      let autoCreatedNote = "";
      if (!customerId && args.new_customer_name) {
        const created = await createQuickPartyForBot({
          organizationId: orgId,
          name: String(args.new_customer_name),
          partyType: "CUSTOMER",
          currencyCode: ctx.organization.baseCurrencyCode,
          taxId: args.party_tax_id ? String(args.party_tax_id) : null,
          actorId: ctx.session.userId,
        });
        customerId = created.id;
        autoCreatedNote = ` (auto-created Customer ${created.code})`;
      }

      await assertTenantOwnership(orgId, {
        partyId: customerId,
        accountIds: [
          String(args.receivable_account_id),
          String(args.revenue_account_id),
          String(args.output_tax_account_id),
        ],
      });

      const lines =
        Array.isArray(args.resolved_lines) && args.resolved_lines.length > 0
          ? (args.resolved_lines as Array<Record<string, unknown>>).map((l) => ({
              itemCode: l.itemCode ? String(l.itemCode) : null,
              hsnSacCode: l.hsnSacCode ? String(l.hsnSacCode) : null,
              description: String(l.description),
              quantity: String(l.quantity),
              unitPrice: String(l.unitPrice),
              taxRatePct: String(l.taxRatePct),
            }))
          : [
              {
                description: String(args.description),
                quantity: String(args.quantity),
                unitPrice: String(args.unit_price),
                taxRatePct: String(args.tax_rate_pct),
              },
            ];

      const res = await createAndPostSalesInvoice({
        organizationId: orgId,
        customerId,
        invoiceDate: String(args.invoice_date),
        dueDate: String(args.due_date),
        currencyCode: ctx.organization.baseCurrencyCode,
        exchangeRate: "1",
        isInterState: typeof args.is_inter_state === "boolean" ? args.is_inter_state : undefined,
        receivableAccountId: String(args.receivable_account_id),
        revenueAccountId: String(args.revenue_account_id),
        outputTaxAccountId: String(args.output_tax_account_id),
        lines,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Posted Sales Invoice ${res.invoiceNumber}${autoCreatedNote} (${lines.length} line${lines.length > 1 ? "s" : ""}) for ${ctx.organization.baseCurrencyCode} ${toMoneyString(res.grandTotal)}${res.voucher ? ` (Voucher ${res.voucher.voucherNumber})` : ""}.`,
        data: { invoice: res, voucher: res.voucher },
        resultHref: `/print/invoice/${res.id}`,
      };
    },
  },
  {
    name: "create_sales_quote",
    domain: "sales",
    description: "Create a customer Sales Quote with tax snapshot.",
    kind: "WRITE",
    requiredPermission: "sales:write",
    parameters: {
      customer: { type: "string", description: "Customer ID, code, or name", required: true },
      description: { type: "string", description: "Line description", required: true },
      quantity: { type: "number", description: "Quantity" },
      unit_price: { type: "number", description: "Unit price", required: true },
      tax_rate_pct: { type: "number", description: "Tax rate %" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sales:write");
      const customer = await resolvePartyByIdOrName(ctx.organization.organizationId, String(args.customer ?? ""));
      if (!customer) throw new Error(`Customer "${String(args.customer)}" not found.`);
      const qty = d(String(args.quantity ?? 1));
      const price = d(String(args.unit_price ?? 0));
      const taxPct = d(String(args.tax_rate_pct ?? 18));
      if (qty.lte(0) || price.lte(0) || taxPct.lt(0)) {
        throw new Error("Quantity and unit price must be greater than zero, and tax rate cannot be negative.");
      }
      const subtotal = roundMoney(mulMoney(qty, price, 4), 2);
      const total = roundMoney(subtotal.plus(subtotal.times(taxPct).dividedBy(100)), 2);
      return {
        actionSummary: `Create Sales Quote for ${customer.name} (${ctx.organization.baseCurrencyCode} ${total.toFixed(2)})`,
        headline: `Sales Quote Preview — ${customer.name}`,
        details: [
          { label: "Customer", value: customer.name },
          { label: "Item", value: String(args.description) },
          { label: "Estimated Total", value: `${ctx.organization.baseCurrencyCode} ${total.toFixed(2)}` },
        ],
        resolvedArgs: {
          customer_id: customer.id,
          description: String(args.description),
          quantity: qty.toFixed(2),
          unit_price: price.toFixed(2),
          tax_rate_pct: taxPct.toFixed(2),
          quote_date: todayIso(),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "sales:write")) {
        throw new Error("Forbidden: missing permission 'sales:write'.");
      }
      await assertTenantOwnership(ctx.organization.organizationId, { partyId: String(args.customer_id) });
      const quote = await createSalesQuote({
        organizationId: ctx.organization.organizationId,
        customerId: String(args.customer_id),
        quoteDate: String(args.quote_date),
        currencyCode: ctx.organization.baseCurrencyCode,
        exchangeRate: "1",
        lines: [
          {
            description: String(args.description),
            quantity: String(args.quantity),
            unitPrice: String(args.unit_price),
            taxRatePct: String(args.tax_rate_pct),
          },
        ],
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created Sales Quote ${quote.quoteNumber} for ${ctx.organization.baseCurrencyCode} ${toMoneyString(quote.grandTotal)}.`,
        data: { quote },
        resultHref: "/sales/invoices",
      };
    },
  },
  {
    name: "record_customer_payment",
    domain: "sales",
    description: "Record a customer receipt against an open sales invoice and post the Bank/AR receipt voucher.",
    kind: "WRITE",
    requiredPermission: "sales:write",
    parameters: {
      invoice_number: { type: "string", description: "Sales Invoice ID or Invoice Number", required: true },
      amount: { type: "number", description: "Payment amount received", required: true },
      payment_date: { type: "string", description: "YYYY-MM-DD" },
      reference: { type: "string", description: "Bank/UTR/cheque reference" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sales:write");
      const orgId = ctx.organization.organizationId;
      const ref = String(args.invoice_number ?? "").trim();
      const invoice = await prisma.salesInvoice.findFirst({
        where: { organizationId: orgId, OR: [{ id: ref }, { invoiceNumber: { equals: ref, mode: "insensitive" } }] },
        include: { customer: true },
      });
      if (!invoice) throw new Error(`Sales Invoice "${ref}" not found.`);
      const defaults = await resolveDefaultAccounts(orgId);
      if (!defaults.cashOrBank || !defaults.receivable) throw new Error("Bank/Cash or Receivable ledger missing.");
      const amt = roundMoney(String(args.amount ?? invoice.balanceDue.toString()), 2);
      if (amt.lte(0)) throw new Error("Receipt amount must be greater than zero.");
      const payDate = String(args.payment_date ?? todayIso());

      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(payDate) });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Target period is locked.");
      }
      if (amt.gt(d(invoice.balanceDue.toString()))) {
        warnings.push(
          `Receipt amount (${amt.toFixed(2)}) exceeds open invoice balance due (${toMoneyString(invoice.balanceDue)}).`
        );
      }

      return {
        actionSummary: `Record receipt of ${invoice.currencyCode} ${amt.toFixed(2)} against ${invoice.invoiceNumber} (${invoice.customer.name})`,
        headline: `Customer Receipt Preview — ${invoice.invoiceNumber}`,
        warnings,
        drCrLines: [
          { accountCode: defaults.cashOrBank.code, accountName: defaults.cashOrBank.name, debit: amt.toFixed(2), credit: "0.00" },
          { accountCode: defaults.receivable.code, accountName: defaults.receivable.name, debit: "0.00", credit: amt.toFixed(2) },
        ],
        totals: { debit: amt.toFixed(2), credit: amt.toFixed(2), balanced: true },
        details: [
          { label: "Customer", value: invoice.customer.name },
          { label: "Invoice Balance Due", value: toMoneyString(invoice.balanceDue) },
          { label: "Receipt Date", value: payDate },
        ],
        resolvedArgs: {
          invoice_id: invoice.id,
          customer_id: invoice.customerId,
          amount: amt.toFixed(2),
          payment_date: payDate,
          currency_code: invoice.currencyCode,
          bank_account_id: defaults.cashOrBank.id,
          receivable_account_id: defaults.receivable.id,
          reference: args.reference ? String(args.reference) : "PrimeBot Receipt",
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "sales:write")) {
        throw new Error("Forbidden: missing permission 'sales:write'.");
      }
      const orgId = ctx.organization.organizationId;
      await assertTenantOwnership(orgId, {
        invoiceId: String(args.invoice_id),
        partyId: String(args.customer_id),
        accountIds: [String(args.bank_account_id), String(args.receivable_account_id)],
      });
      const res = await recordCustomerPayment({
        organizationId: orgId,
        customerId: String(args.customer_id),
        paymentDate: String(args.payment_date),
        currencyCode: String(args.currency_code),
        exchangeRate: "1",
        bankAccountId: String(args.bank_account_id),
        receivableAccountId: String(args.receivable_account_id),
        reference: String(args.reference ?? ""),
        allocations: [{ invoiceId: String(args.invoice_id), allocatedAmount: String(args.amount) }],
        actorId: ctx.session.userId,
      });
      return {
        summary: `Recorded customer receipt ${res.receiptNumber} for ${String(args.currency_code)} ${String(args.amount)}.`,
        data: { payment: res },
        resultHref: "/sales/invoices",
      };
    },
  },

  // 4. PURCHASING, P2P & SPEND WRITES
  {
    name: "create_purchase_order",
    domain: "purchases",
    description: "Create a confirmed Purchase Order for a vendor.",
    kind: "WRITE",
    requiredPermission: "purchases:write",
    parameters: {
      vendor: { type: "string", description: "Vendor ID, code, or name", required: true },
      description: { type: "string", description: "Line item description", required: true },
      quantity: { type: "number", description: "Quantity" },
      unit_price: { type: "number", description: "Unit price", required: true },
      tax_rate_pct: { type: "number", description: "Tax rate %" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "purchases:write");
      const vendor = await resolvePartyByIdOrName(ctx.organization.organizationId, String(args.vendor ?? ""));
      if (!vendor) throw new Error(`Vendor "${String(args.vendor)}" not found.`);
      const qty = d(String(args.quantity ?? 1));
      const price = d(String(args.unit_price ?? 0));
      const taxPct = d(String(args.tax_rate_pct ?? 18));
      if (qty.lte(0) || price.lte(0) || taxPct.lt(0)) {
        throw new Error("Quantity and unit price must be greater than zero, and tax rate cannot be negative.");
      }
      const subtotal = roundMoney(mulMoney(qty, price, 4), 2);
      const total = roundMoney(subtotal.plus(subtotal.times(taxPct).dividedBy(100)), 2);
      return {
        actionSummary: `Create Purchase Order to ${vendor.name} for ${ctx.organization.baseCurrencyCode} ${total.toFixed(2)}`,
        headline: `Purchase Order Preview — ${vendor.name}`,
        details: [
          { label: "Vendor", value: vendor.name },
          { label: "Item", value: String(args.description) },
          { label: "PO Total", value: `${ctx.organization.baseCurrencyCode} ${total.toFixed(2)}` },
        ],
        resolvedArgs: {
          vendor_id: vendor.id,
          order_date: todayIso(),
          description: String(args.description),
          quantity: qty.toFixed(2),
          unit_price: price.toFixed(2),
          tax_rate_pct: taxPct.toFixed(2),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "purchases:write")) {
        throw new Error("Forbidden: missing permission 'purchases:write'.");
      }
      await assertTenantOwnership(ctx.organization.organizationId, { partyId: String(args.vendor_id) });
      const po = await createPurchaseOrder({
        organizationId: ctx.organization.organizationId,
        vendorId: String(args.vendor_id),
        orderDate: String(args.order_date),
        currencyCode: ctx.organization.baseCurrencyCode,
        exchangeRate: "1",
        lines: [
          {
            description: String(args.description),
            quantity: String(args.quantity),
            unitPrice: String(args.unit_price),
            taxRatePct: String(args.tax_rate_pct),
          },
        ],
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created Purchase Order ${po.poNumber} for ${ctx.organization.baseCurrencyCode} ${toMoneyString(po.grandTotal)}.`,
        data: { purchaseOrder: po },
        resultHref: "/purchases/bills",
      };
    },
  },
  {
    name: "create_vendor_bill",
    domain: "purchases",
    description:
      "Stage and post a single-line or multi-line Vendor Bill with multi-rate Expense/Input-Tax/AP double-entry preview, optional RCM/inter-state flags, and optional auto-creation of a new Vendor.",
    kind: "WRITE",
    requiredPermission: "purchases:write",
    parameters: {
      vendor: { type: "string", description: "Vendor ID, code, or name", required: true },
      description: { type: "string", description: "Expense / purchase description (for single-line bill)" },
      quantity: { type: "number", description: "Quantity (default 1)" },
      unit_price: { type: "number", description: "Unit price (for single-line bill)" },
      tax_rate_pct: { type: "number", description: "Tax rate % (default 18)" },
      lines: { type: "array", description: "Optional multi-line items: [{ item_code?, hsn_sac_code?, description, quantity, unit_price, tax_rate_pct }]" },
      lines_text: { type: "string", description: "Optional newline-separated items: 'Description | Qty | UnitPrice | Tax% | HSN?'" },
      vendor_invoice_ref: { type: "string", description: "Vendor's invoice number" },
      bill_date: { type: "string", description: "YYYY-MM-DD" },
      auto_create_party: { type: "boolean", description: "If true and vendor does not exist, automatically create the Vendor record on approval" },
      party_tax_id: { type: "string", description: "Optional Vendor GSTIN/PAN/EIN/VAT when auto-creating a new Vendor" },
      is_inter_state: { type: "boolean", description: "Optional IGST inter-state supply flag (India GST)" },
      is_reverse_charge: { type: "boolean", description: "Optional Reverse Charge (RCM) flag" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "purchases:write");
      const orgId = ctx.organization.organizationId;
      const vendorRef = String(args.vendor ?? "").trim();
      if (!vendorRef) throw new Error("Vendor name or code is required.");

      const vendor = await resolvePartyByIdOrName(orgId, vendorRef);
      const allowAutoCreate = isTruthyFlag(args.auto_create_party);
      if (!vendor && !allowAutoCreate) {
        throw new Error(
          `Vendor "${vendorRef}" not found. Pass auto_create_party: true or create the vendor first.`
        );
      }
      const defaults = await resolveDefaultAccounts(orgId);
      if (!defaults.expense || !defaults.inputTax || !defaults.payable) {
        throw new Error("Default Expense, Input Tax, or Payable ledgers are missing.");
      }

      const defaultTax = ctx.organization.activeTaxRegime === "INDIA_GST" ? "18" : "0";
      const parsedLines = parseCommercialLinesArg(args, defaultTax);
      if (parsedLines.length === 0) {
        throw new Error("Provide at least one vendor bill line item (unit_price > 0 or 'lines' / 'lines_text').");
      }

      let subtotal = d(0);
      let taxTotal = d(0);
      const normalizedLines = parsedLines.map((l) => {
        const qty = d(l.quantity);
        const price = d(l.unitPrice);
        const rate = d(l.taxRatePct);
        if (qty.lte(0) || price.lt(0) || rate.lt(0)) {
          throw new Error(`Invalid bill quantity, unit price, or tax rate on line "${l.description}".`);
        }
        const lineSub = roundMoney(mulMoney(qty, price, 4), 2);
        const lineTax = roundMoney(mulMoney(lineSub, divMoney(rate, 100, 6), 4), 2);
        subtotal = subtotal.plus(lineSub);
        taxTotal = taxTotal.plus(lineTax);
        return {
          itemCode: l.itemCode ?? null,
          hsnSacCode: l.hsnSacCode ?? null,
          description: l.description,
          quantity: qty.toFixed(2),
          unitPrice: price.toFixed(2),
          taxRatePct: rate.toFixed(2),
          lineSubtotal: lineSub.toFixed(2),
          lineTax: lineTax.toFixed(2),
        };
      });

      subtotal = roundMoney(subtotal, 2);
      taxTotal = roundMoney(taxTotal, 2);
      const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
      if (grandTotal.lte(0)) throw new Error("Vendor bill grand total must be greater than zero.");

      const billDate = String(args.bill_date ?? todayIso());
      const dueDate = addDaysIso(billDate, 30);
      const isRcm = isTruthyFlag(args.is_reverse_charge);

      let periodLockOk = true;
      const warnings: string[] = [];
      if (!vendor && allowAutoCreate) {
        warnings.push(`New Vendor "${vendorRef}" will be auto-created upon approval.`);
      }
      if (isRcm) {
        warnings.push("Reverse Charge (RCM) enabled: Vendor AP credited for taxable amount; self-assessed tax accounted separately.");
      }
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(billDate), moduleKey: "PURCHASES" });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Period locked.");
      }

      const drCrLines = [
        { accountCode: defaults.expense.code, accountName: defaults.expense.name, debit: subtotal.toFixed(2), credit: "0.00" },
      ];
      if (taxTotal.gt(0)) {
        drCrLines.push({
          accountCode: defaults.inputTax.code,
          accountName: defaults.inputTax.name,
          debit: taxTotal.toFixed(2),
          credit: "0.00",
        });
      }
      if (isRcm && taxTotal.gt(0)) {
        drCrLines.push(
          {
            accountCode: defaults.payable.code,
            accountName: `${defaults.payable.name} (${vendor?.name ?? vendorRef})`,
            debit: "0.00",
            credit: subtotal.toFixed(2),
          },
          {
            accountCode: defaults.outputTax?.code ?? defaults.payable.code,
            accountName: `${defaults.outputTax?.name ?? "RCM Tax Payable"} (RCM)`,
            debit: "0.00",
            credit: taxTotal.toFixed(2),
          }
        );
      } else {
        drCrLines.push({
          accountCode: defaults.payable.code,
          accountName: `${defaults.payable.name} (${vendor?.name ?? vendorRef})`,
          debit: "0.00",
          credit: grandTotal.toFixed(2),
        });
      }

      return {
        actionSummary: `Post Vendor Bill (${normalizedLines.length} line${normalizedLines.length > 1 ? "s" : ""}) from ${vendor?.name ?? vendorRef} for ${ctx.organization.baseCurrencyCode} ${grandTotal.toFixed(2)}`,
        headline: `Vendor Bill Preview — ${vendor?.name ?? vendorRef}`,
        warnings,
        drCrLines,
        totals: { debit: grandTotal.toFixed(2), credit: grandTotal.toFixed(2), balanced: true },
        details: [
          { label: "Vendor", value: vendor ? `${vendor.name} (${vendor.code})` : `${vendorRef} (New Vendor)` },
          { label: "Vendor Ref #", value: String(args.vendor_invoice_ref ?? "—") },
          { label: "Bill / Due Date", value: `${billDate} → ${dueDate}` },
          {
            label: normalizedLines.length === 1 ? "Line" : `Items (${normalizedLines.length})`,
            value:
              normalizedLines.length === 1
                ? `${normalizedLines[0].description} × ${normalizedLines[0].quantity} @ ${normalizedLines[0].unitPrice} (+${normalizedLines[0].taxRatePct}% tax)`
                : normalizedLines.map((l) => `${l.description} (${l.quantity}×${l.unitPrice} @${l.taxRatePct}%)`).join("; "),
          },
        ],
        sampleRows:
          normalizedLines.length > 1
            ? normalizedLines.map((l) => ({
                Description: l.description,
                Qty: l.quantity,
                Rate: l.unitPrice,
                "Tax %": `${l.taxRatePct}%`,
                Tax: l.lineTax,
                Subtotal: l.lineSubtotal,
              }))
            : undefined,
        resolvedArgs: {
          vendor_id: vendor?.id ?? null,
          new_vendor_name: vendor ? null : vendorRef,
          party_tax_id: args.party_tax_id ? String(args.party_tax_id) : null,
          vendor_invoice_ref: args.vendor_invoice_ref ? String(args.vendor_invoice_ref) : undefined,
          bill_date: billDate,
          due_date: dueDate,
          is_inter_state: args.is_inter_state !== undefined ? isTruthyFlag(args.is_inter_state) : undefined,
          is_reverse_charge: isRcm,
          expense_account_id: defaults.expense.id,
          input_tax_account_id: defaults.inputTax.id,
          payable_account_id: defaults.payable.id,
          rcm_payable_account_id: defaults.outputTax?.id ?? null,
          resolved_lines: normalizedLines.map((l) => ({
            itemCode: l.itemCode,
            hsnSacCode: l.hsnSacCode,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePct: l.taxRatePct,
          })),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "purchases:write")) {
        throw new Error("Forbidden: missing permission 'purchases:write'.");
      }
      const orgId = ctx.organization.organizationId;

      let vendorId = args.vendor_id ? String(args.vendor_id) : "";
      let autoCreatedNote = "";
      if (!vendorId && args.new_vendor_name) {
        const created = await createQuickPartyForBot({
          organizationId: orgId,
          name: String(args.new_vendor_name),
          partyType: "VENDOR",
          currencyCode: ctx.organization.baseCurrencyCode,
          taxId: args.party_tax_id ? String(args.party_tax_id) : null,
          actorId: ctx.session.userId,
        });
        vendorId = created.id;
        autoCreatedNote = ` (auto-created Vendor ${created.code})`;
      }

      const accountIds = [
        String(args.expense_account_id),
        String(args.input_tax_account_id),
        String(args.payable_account_id),
      ];
      if (args.rcm_payable_account_id) accountIds.push(String(args.rcm_payable_account_id));

      await assertTenantOwnership(orgId, { partyId: vendorId, accountIds });

      const lines =
        Array.isArray(args.resolved_lines) && args.resolved_lines.length > 0
          ? (args.resolved_lines as Array<Record<string, unknown>>).map((l) => ({
              itemCode: l.itemCode ? String(l.itemCode) : null,
              hsnSacCode: l.hsnSacCode ? String(l.hsnSacCode) : null,
              description: String(l.description),
              quantity: String(l.quantity),
              unitPrice: String(l.unitPrice),
              taxRatePct: String(l.taxRatePct),
            }))
          : [
              {
                description: String(args.description),
                quantity: String(args.quantity),
                unitPrice: String(args.unit_price),
                taxRatePct: String(args.tax_rate_pct),
              },
            ];

      const res = await createAndPostVendorBill({
        organizationId: orgId,
        vendorId,
        vendorInvoiceRef: args.vendor_invoice_ref ? String(args.vendor_invoice_ref) : undefined,
        billDate: String(args.bill_date),
        dueDate: String(args.due_date),
        currencyCode: ctx.organization.baseCurrencyCode,
        exchangeRate: "1",
        isInterState: typeof args.is_inter_state === "boolean" ? args.is_inter_state : undefined,
        isReverseCharge: typeof args.is_reverse_charge === "boolean" ? args.is_reverse_charge : undefined,
        expenseAccountId: String(args.expense_account_id),
        inputTaxAccountId: String(args.input_tax_account_id),
        payableAccountId: String(args.payable_account_id),
        rcmOutputTaxAccountId: args.rcm_payable_account_id ? String(args.rcm_payable_account_id) : undefined,
        lines,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Posted Vendor Bill ${res.billNumber}${autoCreatedNote} (${lines.length} line${lines.length > 1 ? "s" : ""}) for ${ctx.organization.baseCurrencyCode} ${toMoneyString(res.grandTotal)}.`,
        data: { bill: res, voucher: res.voucher },
        resultHref: "/purchases/bills",
      };
    },
  },

  // RETAIL POS SHIFT & CHECKOUT WRITES
  {
    name: "open_pos_shift",
    domain: "pos",
    description: "Open a new Retail POS Cashier Shift on a terminal with an opening cash float.",
    kind: "WRITE",
    requiredPermission: "pos:operate",
    parameters: {
      terminal: { type: "string", description: "POS terminal ID, code, or name (defaults to primary active terminal)" },
      opening_float: { type: "number", description: "Opening cash drawer float (>= 0, default 0)" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "pos:operate");
      const orgId = ctx.organization.organizationId;
      const terminal = await resolvePosTerminal(orgId, args.terminal ? String(args.terminal) : undefined);
      if (!terminal) {
        throw new Error(`No active POS terminal found in ${ctx.organization.name}. Create a POS terminal in /pos/register first.`);
      }
      await assertTenantOwnership(orgId, { posTerminalId: terminal.id });

      const existingOpen = await prisma.posShift.findFirst({
        where: { organizationId: orgId, terminalId: terminal.id, status: "OPEN" },
      });
      if (existingOpen) {
        throw new Error(
          `Terminal ${terminal.name} (${terminal.code}) already has an OPEN shift (${existingOpen.id}). Close it before opening a new shift.`
        );
      }

      const openingFloat = roundMoney(String(args.opening_float ?? 0), 2);
      if (openingFloat.lt(0)) throw new Error("Opening float cannot be negative.");

      return {
        actionSummary: `Open POS Shift on ${terminal.name} (${terminal.code}) with ${ctx.organization.baseCurrencyCode} ${openingFloat.toFixed(2)} opening float`,
        headline: `Open POS Shift — ${terminal.name}`,
        details: [
          { label: "Terminal", value: `${terminal.name} (${terminal.code})` },
          { label: "Location", value: terminal.location ?? "Primary Counter" },
          { label: "Opening Cash Float", value: `${ctx.organization.baseCurrencyCode} ${openingFloat.toFixed(2)}` },
          { label: "Cashier", value: ctx.session.fullName },
        ],
        resolvedArgs: {
          terminal_id: terminal.id,
          opening_float: openingFloat.toFixed(2),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "pos:operate")) {
        throw new Error("Forbidden: missing permission 'pos:operate'.");
      }
      const orgId = ctx.organization.organizationId;
      const terminalId = String(args.terminal_id);
      await assertTenantOwnership(orgId, { posTerminalId: terminalId });
      const shift = await openPosShift({
        organizationId: orgId,
        terminalId,
        cashierId: ctx.session.userId,
        openingFloat: String(args.opening_float ?? "0.00"),
      });
      return {
        summary: `Opened POS shift ${shift.id} on ${shift.terminal.name} (${shift.terminal.code}) with opening float ${ctx.organization.baseCurrencyCode} ${toMoneyString(shift.openingFloat)}.`,
        data: { shift },
        resultHref: "/pos/register",
      };
    },
  },
  {
    name: "close_pos_shift",
    domain: "pos",
    description: "Close an open Retail POS Shift and compute expected cash vs. counted closing float over/short variance.",
    kind: "WRITE",
    requiredPermission: "pos:operate",
    parameters: {
      shift_id: { type: "string", description: "Optional open POS Shift ID (defaults to active open shift)" },
      closing_float: { type: "number", description: "Counted closing cash in drawer (>= 0)", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "pos:operate");
      const orgId = ctx.organization.organizationId;

      const shift = await prisma.posShift.findFirst({
        where: {
          organizationId: orgId,
          status: "OPEN",
          ...(args.shift_id ? { id: String(args.shift_id) } : {}),
        },
        include: {
          terminal: true,
          invoices: { include: { payments: true } },
        },
        orderBy: { openedAt: "desc" },
      });
      if (!shift) {
        throw new Error("No open POS shift found in the active company.");
      }
      await assertTenantOwnership(orgId, { posShiftId: shift.id, posTerminalId: shift.terminalId });

      const closingFloat = roundMoney(String(args.closing_float ?? 0), 2);
      if (closingFloat.lt(0)) throw new Error("Closing cash float cannot be negative.");

      const cashSales = shift.invoices.reduce((sum, inv) => {
        const cashTender = inv.payments
          .filter((p) => p.method === "CASH")
          .reduce((s, p) => s.plus(d(p.amount.toString())), d(0));
        return sum.plus(cashTender);
      }, d(0));
      const expectedCash = roundMoney(d(shift.openingFloat.toString()).plus(cashSales), 2);
      const variance = roundMoney(closingFloat.minus(expectedCash), 2);

      const warnings: string[] = [];
      if (!variance.eq(0)) {
        warnings.push(
          `Cash drawer ${variance.gt(0) ? "OVER" : "SHORT"} by ${ctx.organization.baseCurrencyCode} ${variance.abs().toFixed(2)}.`
        );
      }

      return {
        actionSummary: `Close POS Shift on ${shift.terminal.name}: Counted ${closingFloat.toFixed(2)} vs Expected ${expectedCash.toFixed(2)} (Variance ${variance.toFixed(2)})`,
        headline: `Close POS Shift Reconciliation — ${shift.terminal.name}`,
        warnings,
        details: [
          { label: "Terminal", value: `${shift.terminal.name} (${shift.terminal.code})` },
          { label: "Receipts in Shift", value: String(shift.invoices.length) },
          { label: "Opening Float", value: `${ctx.organization.baseCurrencyCode} ${toMoneyString(shift.openingFloat)}` },
          { label: "Cash Sales", value: `${ctx.organization.baseCurrencyCode} ${roundMoney(cashSales, 2).toFixed(2)}` },
          { label: "Expected Cash", value: `${ctx.organization.baseCurrencyCode} ${expectedCash.toFixed(2)}` },
          { label: "Counted Closing Cash", value: `${ctx.organization.baseCurrencyCode} ${closingFloat.toFixed(2)}` },
          { label: "Cash Variance", value: `${ctx.organization.baseCurrencyCode} ${variance.toFixed(2)}` },
        ],
        resolvedArgs: {
          shift_id: shift.id,
          closing_float: closingFloat.toFixed(2),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "pos:operate")) {
        throw new Error("Forbidden: missing permission 'pos:operate'.");
      }
      const orgId = ctx.organization.organizationId;
      const shiftId = String(args.shift_id);
      await assertTenantOwnership(orgId, { posShiftId: shiftId });
      const closed = await closePosShift({
        organizationId: orgId,
        shiftId,
        closingFloat: String(args.closing_float),
        actorId: ctx.session.userId,
      });
      return {
        summary: `Closed POS shift ${closed.id} on ${closed.terminal.name}: Expected ${ctx.organization.baseCurrencyCode} ${toMoneyString(closed.expectedCash ?? 0)}, Counted ${toMoneyString(closed.closingFloat ?? 0)}, Variance ${toMoneyString(closed.varianceAmount ?? 0)}.`,
        data: { shift: closed },
        resultHref: "/pos/register",
      };
    },
  },
  {
    name: "create_pos_sale",
    domain: "pos",
    description:
      "Stage and post a Retail POS Sale with multi-SKU cart lines, split tenders (CASH/CARD/UPI/WALLET/BANK_TRANSFER), multi-rate tax snapshot, automatic balanced POS double-entry voucher, thermal receipt, and Store godown stock deduction.",
    kind: "WRITE",
    requiredPermission: "pos:operate",
    parameters: {
      terminal: { type: "string", description: "POS terminal ID, code, or name (defaults to terminal with active open shift)" },
      shift_id: { type: "string", description: "Optional open POS Shift ID (auto-selected if omitted)" },
      customer: { type: "string", description: "Optional walk-in Customer ID, code, or name" },
      godown: { type: "string", description: "Optional Store Godown ID, code, or name for stock deduction" },
      item_code: { type: "string", description: "Optional SKU code (for single-item POS sale)" },
      description: { type: "string", description: "Item description (for single-item POS sale)" },
      quantity: { type: "number", description: "Quantity (default 1)" },
      unit_price: { type: "number", description: "Unit price (for single-item POS sale)" },
      tax_rate_pct: { type: "number", description: "Tax rate % (default 18 for India GST, 0 otherwise)" },
      lines: { type: "array", description: "Optional multi-SKU cart: [{ item_code?, hsn_sac_code?, description, quantity, unit_price, tax_rate_pct }]" },
      lines_text: { type: "string", description: "Optional newline-separated cart: 'SKU | Description | Qty | Price | Tax%' or 'Description | Qty | Price | Tax%'" },
      payments: { type: "array", description: "Optional split tenders: [{ method: 'CASH'|'CARD'|'UPI'|'WALLET'|'BANK_TRANSFER', amount, reference? }]" },
      payments_text: { type: "string", description: "Optional split tenders text: 'CASH: 500, UPI: 680' (must equal grand total)" },
      tender_method: { type: "string", description: "Single tender method if not splitting: CASH, CARD, UPI, WALLET, BANK_TRANSFER" },
      payment_reference: { type: "string", description: "Optional UPI/Card auth reference #" },
      deduct_stock: { type: "boolean", description: "Deduct matched SKU quantities from Store godown (default true)" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "pos:operate");
      const orgId = ctx.organization.organizationId;

      // Resolve terminal & open shift
      let terminal = args.terminal ? await resolvePosTerminal(orgId, String(args.terminal)) : null;
      const openShift = await prisma.posShift.findFirst({
        where: {
          organizationId: orgId,
          status: "OPEN",
          ...(args.shift_id ? { id: String(args.shift_id) } : {}),
          ...(terminal ? { terminalId: terminal.id } : {}),
        },
        include: { terminal: true },
        orderBy: { openedAt: "desc" },
      });
      if (!openShift) {
        throw new Error(
          `No OPEN POS shift found in ${ctx.organization.name}. Ask PrimeBot to "Open POS shift" first before recording POS sales.`
        );
      }
      terminal = openShift.terminal;

      const customer = args.customer ? await resolvePartyByIdOrName(orgId, String(args.customer)) : null;
      if (args.customer && !customer) {
        throw new Error(`Customer "${String(args.customer)}" not found in ${ctx.organization.name}.`);
      }

      let godownId: string | null = null;
      let godownLabel = "Auto (Store / Default Godown)";
      if (args.godown) {
        const gRef = String(args.godown).trim();
        const foundGodown = await prisma.godown.findFirst({
          where: {
            organizationId: orgId,
            isActive: true,
            OR: [
              { id: gRef },
              { code: { equals: gRef, mode: "insensitive" } },
              { name: { equals: gRef, mode: "insensitive" } },
              { name: { contains: gRef, mode: "insensitive" } },
            ],
          },
        });
        if (!foundGodown) throw new Error(`Godown "${gRef}" not found in ${ctx.organization.name}.`);
        godownId = foundGodown.id;
        godownLabel = `${foundGodown.name} (${foundGodown.code})`;
      }

      await assertTenantOwnership(orgId, {
        posTerminalId: terminal.id,
        posShiftId: openShift.id,
        ...(customer ? { partyId: customer.id } : {}),
        ...(godownId ? { godownIds: [godownId] } : {}),
      });

      const defaultTax = ctx.organization.activeTaxRegime === "INDIA_GST" ? "18" : "0";
      const parsedLines = parseCommercialLinesArg(args, defaultTax);
      if (parsedLines.length === 0) {
        throw new Error("Provide at least one POS item line (unit_price > 0 or 'lines' / 'lines_text').");
      }

      let subtotal = d(0);
      let taxTotal = d(0);
      const normalizedLines = parsedLines.map((l) => {
        const qty = d(l.quantity);
        const price = d(l.unitPrice);
        const rate = d(l.taxRatePct);
        if (qty.lte(0) || price.lt(0) || rate.lt(0)) {
          throw new Error(`Invalid POS quantity, unit price, or tax rate on "${l.description}".`);
        }
        const lineSub = roundMoney(mulMoney(qty, price, 4), 2);
        const lineTax = roundMoney(mulMoney(lineSub, divMoney(rate, 100, 6), 4), 2);
        subtotal = subtotal.plus(lineSub);
        taxTotal = taxTotal.plus(lineTax);
        return {
          itemCode: l.itemCode ?? null,
          hsnSacCode: l.hsnSacCode ?? null,
          description: l.description,
          quantity: qty.toFixed(2),
          unitPrice: price.toFixed(2),
          taxRatePct: rate.toFixed(2),
          lineTotal: roundMoney(lineSub.plus(lineTax), 2).toFixed(2),
        };
      });

      subtotal = roundMoney(subtotal, 2);
      taxTotal = roundMoney(taxTotal, 2);
      const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
      if (grandTotal.lte(0)) throw new Error("POS sale total must be greater than zero.");

      const payments = parsePosPaymentsArg(args, grandTotal.toFixed(2));
      const tenderSum = roundMoney(sumMoney(payments.map((p) => p.amount)), 2);
      if (!isEqualMoney(grandTotal, tenderSum, 2)) {
        throw new Error(
          `POS tender mismatch: Split tenders sum to ${tenderSum.toFixed(2)}, but Grand Total is ${grandTotal.toFixed(2)}. Adjust tender amounts to match exactly.`
        );
      }

      const saleDate = todayIso();
      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(saleDate), moduleKey: "SALES" });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Period locked.");
      }

      // Resolve terminal ledger names for crisp Dr/Cr preview
      const ledgerAccounts = await prisma.ledgerAccount.findMany({
        where: {
          organizationId: orgId,
          id: { in: [terminal.cashAccountId, terminal.bankAccountId, terminal.salesAccountId, terminal.taxAccountId] },
        },
        select: { id: true, code: true, name: true },
      });
      const accMap = new Map(ledgerAccounts.map((a) => [a.id, a]));

      const drCrLines = payments.map((p) => {
        const acc = accMap.get(p.method === "CASH" ? terminal!.cashAccountId : terminal!.bankAccountId);
        return {
          accountCode: acc?.code,
          accountName: `${acc?.name ?? (p.method === "CASH" ? "Cash" : "Bank")} (POS ${p.method})`,
          debit: p.amount,
          credit: "0.00",
        };
      });
      const salesAcc = accMap.get(terminal.salesAccountId);
      drCrLines.push({
        accountCode: salesAcc?.code,
        accountName: salesAcc?.name ?? "POS Retail Sales",
        debit: "0.00",
        credit: subtotal.toFixed(2),
      });
      if (taxTotal.gt(0)) {
        const taxAcc = accMap.get(terminal.taxAccountId);
        drCrLines.push({
          accountCode: taxAcc?.code,
          accountName: `${taxAcc?.name ?? "Output Tax"} (${ctx.organization.activeTaxRegime})`,
          debit: "0.00",
          credit: taxTotal.toFixed(2),
        });
      }

      const deductStock = args.deduct_stock === undefined ? true : isTruthyFlag(args.deduct_stock);
      const skuCount = normalizedLines.filter((l) => Boolean(l.itemCode)).length;

      return {
        actionSummary: `Post POS Sale (${normalizedLines.length} item${normalizedLines.length > 1 ? "s" : ""}) on ${terminal.name} for ${ctx.organization.baseCurrencyCode} ${grandTotal.toFixed(2)} via ${payments.map((p) => `${p.method} ${p.amount}`).join(" + ")}`,
        headline: `Retail POS Checkout Preview — ${terminal.name}`,
        warnings,
        drCrLines,
        totals: { debit: grandTotal.toFixed(2), credit: grandTotal.toFixed(2), balanced: true },
        details: [
          { label: "Terminal / Shift", value: `${terminal.name} (${terminal.code}) • Open Shift` },
          { label: "Customer", value: customer ? `${customer.name} (${customer.code})` : "Walk-In Retail Customer" },
          { label: "Tenders", value: payments.map((p) => `${p.method}: ${p.amount}`).join(" | ") },
          { label: "Subtotal / Tax / Total", value: `${subtotal.toFixed(2)} + ${taxTotal.toFixed(2)} = ${grandTotal.toFixed(2)}` },
          {
            label: "Inventory Stock OUT",
            value: deductStock
              ? skuCount > 0
                ? `${skuCount} SKU line(s) from ${godownLabel}`
                : `Enabled (${godownLabel} — add SKU codes to deduct stock)`
              : "Disabled",
          },
        ],
        sampleRows: normalizedLines.map((l) => ({
          SKU: l.itemCode ?? "—",
          Item: l.description,
          Qty: l.quantity,
          Rate: l.unitPrice,
          "Tax %": `${l.taxRatePct}%`,
          Total: l.lineTotal,
        })),
        resolvedArgs: {
          terminal_id: terminal.id,
          shift_id: openShift.id,
          customer_id: customer?.id ?? null,
          godown_id: godownId,
          deduct_stock: deductStock,
          sale_date: saleDate,
          lines: normalizedLines.map((l) => ({
            itemCode: l.itemCode,
            hsnSacCode: l.hsnSacCode,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePct: l.taxRatePct,
          })),
          payments,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "pos:operate")) {
        throw new Error("Forbidden: missing permission 'pos:operate'.");
      }
      const orgId = ctx.organization.organizationId;
      const terminalId = String(args.terminal_id);
      const shiftId = String(args.shift_id);
      const customerId = args.customer_id ? String(args.customer_id) : null;
      const godownId = args.godown_id ? String(args.godown_id) : null;

      await assertTenantOwnership(orgId, {
        posTerminalId: terminalId,
        posShiftId: shiftId,
        ...(customerId ? { partyId: customerId } : {}),
        ...(godownId ? { godownIds: [godownId] } : {}),
      });

      const posInvoice = await checkoutPosSale({
        organizationId: orgId,
        terminalId,
        shiftId,
        customerId,
        godownId,
        deductStock: args.deduct_stock !== false,
        saleDate: args.sale_date ? String(args.sale_date) : undefined,
        lines: (args.lines as Array<Record<string, unknown>>).map((l) => ({
          itemCode: l.itemCode ? String(l.itemCode) : null,
          hsnSacCode: l.hsnSacCode ? String(l.hsnSacCode) : null,
          description: String(l.description),
          quantity: String(l.quantity),
          unitPrice: String(l.unitPrice),
          taxRatePct: String(l.taxRatePct),
        })),
        payments: (args.payments as Array<Record<string, unknown>>).map((p) => ({
          method: normalizeTenderMethod(String(p.method)),
          amount: String(p.amount),
          reference: p.reference ? String(p.reference) : undefined,
        })),
        actorId: ctx.session.userId,
      });

      const stockNote =
        posInvoice.stockDeductions.length > 0
          ? ` Stock deducted for ${posInvoice.stockDeductions.map((s) => `${s.sku} (-${s.quantity} from ${s.godownCode})`).join(", ")}.`
          : posInvoice.stockWarnings.length > 0
            ? ` Note: ${posInvoice.stockWarnings.join(" ")}`
            : "";

      return {
        summary: `Posted POS Receipt ${posInvoice.receiptNumber} for ${ctx.organization.baseCurrencyCode} ${toMoneyString(posInvoice.grandTotal)}${posInvoice.voucher ? ` (Voucher ${posInvoice.voucher.voucherNumber})` : ""}.${stockNote}`,
        data: { posInvoice, voucher: posInvoice.voucher },
        resultHref: `/print/pos/${posInvoice.id}`,
      };
    },
  },
  {
    name: "record_vendor_payment",
    domain: "purchases",
    description: "Pay an open vendor bill and post the AP/Bank payment voucher.",
    kind: "WRITE",
    requiredPermission: "purchases:write",
    parameters: {
      bill_number: { type: "string", description: "Vendor Bill ID or Bill Number", required: true },
      amount: { type: "number", description: "Payment amount", required: true },
      payment_date: { type: "string", description: "YYYY-MM-DD" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "purchases:write");
      const orgId = ctx.organization.organizationId;
      const ref = String(args.bill_number ?? "").trim();
      const bill = await prisma.vendorBill.findFirst({
        where: { organizationId: orgId, OR: [{ id: ref }, { billNumber: { equals: ref, mode: "insensitive" } }] },
        include: { vendor: true },
      });
      if (!bill) throw new Error(`Vendor Bill "${ref}" not found.`);
      const defaults = await resolveDefaultAccounts(orgId);
      if (!defaults.cashOrBank || !defaults.payable) throw new Error("Bank/Cash or Payable ledger missing.");
      const amt = roundMoney(String(args.amount ?? bill.balanceDue.toString()), 2);
      if (amt.lte(0)) throw new Error("Vendor payment amount must be greater than zero.");
      const payDate = String(args.payment_date ?? todayIso());

      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(payDate) });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Target period is locked.");
      }
      if (amt.gt(d(bill.balanceDue.toString()))) {
        warnings.push(
          `Payment amount (${amt.toFixed(2)}) exceeds open vendor bill balance due (${toMoneyString(bill.balanceDue)}).`
        );
      }

      return {
        actionSummary: `Pay ${bill.currencyCode} ${amt.toFixed(2)} against ${bill.billNumber} (${bill.vendor.name})`,
        headline: `Vendor Payment Preview — ${bill.billNumber}`,
        warnings,
        drCrLines: [
          { accountCode: defaults.payable.code, accountName: defaults.payable.name, debit: amt.toFixed(2), credit: "0.00" },
          { accountCode: defaults.cashOrBank.code, accountName: defaults.cashOrBank.name, debit: "0.00", credit: amt.toFixed(2) },
        ],
        totals: { debit: amt.toFixed(2), credit: amt.toFixed(2), balanced: true },
        resolvedArgs: {
          bill_id: bill.id,
          vendor_id: bill.vendorId,
          amount: amt.toFixed(2),
          payment_date: payDate,
          currency_code: bill.currencyCode,
          bank_account_id: defaults.cashOrBank.id,
          payable_account_id: defaults.payable.id,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "purchases:write")) {
        throw new Error("Forbidden: missing permission 'purchases:write'.");
      }
      const orgId = ctx.organization.organizationId;
      await assertTenantOwnership(orgId, {
        billId: String(args.bill_id),
        partyId: String(args.vendor_id),
        accountIds: [String(args.bank_account_id), String(args.payable_account_id)],
      });
      const res = await recordVendorPayment({
        organizationId: orgId,
        vendorId: String(args.vendor_id),
        paymentDate: String(args.payment_date),
        currencyCode: String(args.currency_code),
        exchangeRate: "1",
        bankAccountId: String(args.bank_account_id),
        payableAccountId: String(args.payable_account_id),
        allocations: [{ billId: String(args.bill_id), allocatedAmount: String(args.amount) }],
        actorId: ctx.session.userId,
      });
      return {
        summary: `Recorded vendor payment ${res.paymentNumber} for ${String(args.currency_code)} ${String(args.amount)}.`,
        data: { payment: res },
        resultHref: "/purchases/bills",
      };
    },
  },
  {
    name: "create_expense_claim",
    domain: "spend",
    description: "Submit and post an employee expense claim.",
    kind: "WRITE",
    requiredPermission: "purchases:write",
    parameters: {
      merchant: { type: "string", description: "Merchant / vendor name", required: true },
      amount: { type: "number", description: "Expense amount", required: true },
      description: { type: "string", description: "Expense memo" },
      expense_date: { type: "string", description: "YYYY-MM-DD" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "purchases:write");
      const orgId = ctx.organization.organizationId;
      const defaults = await resolveDefaultAccounts(orgId);
      const cat = await prisma.expenseCategory.findFirst({ where: { organizationId: orgId } });
      if (!defaults.cashOrBank) throw new Error("Cash/Bank settlement ledger not found.");
      const amt = roundMoney(String(args.amount ?? 0), 2);
      if (amt.lte(0)) throw new Error("Expense amount must be > 0.");
      const expenseDate = String(args.expense_date ?? todayIso());
      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(expenseDate) });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Target period is locked.");
      }
      return {
        actionSummary: `Submit Expense Claim for ${String(args.merchant)} (${ctx.organization.baseCurrencyCode} ${amt.toFixed(2)})`,
        headline: `Expense Claim Preview — ${String(args.merchant)}`,
        warnings,
        details: [
          { label: "Merchant", value: String(args.merchant) },
          { label: "Amount", value: `${ctx.organization.baseCurrencyCode} ${amt.toFixed(2)}` },
          { label: "Category", value: cat?.name ?? "General Expense (auto-created)" },
        ],
        resolvedArgs: {
          merchant: String(args.merchant),
          amount: amt.toFixed(2),
          description: String(args.description ?? "Submitted via PrimeBot"),
          expense_date: expenseDate,
          category_id: cat?.id ?? null,
          settlement_account_id: defaults.cashOrBank.id,
          expense_account_id: defaults.expense?.id ?? defaults.cashOrBank.id,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "purchases:write")) {
        throw new Error("Forbidden: missing permission 'purchases:write'.");
      }
      const orgId = ctx.organization.organizationId;
      let categoryId = args.category_id ? String(args.category_id) : "";
      if (!categoryId) {
        const createdCat = await prisma.expenseCategory.create({
          data: {
            organizationId: orgId,
            code: "EXP-GEN",
            name: "General Expenses",
            accountId: String(args.expense_account_id),
          },
        });
        categoryId = createdCat.id;
      }
      const res = await submitExpenseClaim({
        organizationId: orgId,
        claimantId: ctx.session.userId,
        claimDate: String(args.expense_date),
        currencyCode: ctx.organization.baseCurrencyCode,
        settlementAccountId: String(args.settlement_account_id),
        notes: `[PrimeBot] ${String(args.description ?? "")}`,
        lines: [
          {
            categoryId,
            expenseDate: String(args.expense_date),
            merchant: String(args.merchant),
            description: String(args.description ?? ""),
            amount: String(args.amount),
            taxAmount: "0.00",
          },
        ],
      });
      return {
        summary: `Posted Expense Claim ${res.claimNumber} for ${ctx.organization.baseCurrencyCode} ${toMoneyString(res.totalAmount)}.`,
        data: { claim: res },
        resultHref: "/spend/expenses",
      };
    },
  },

  // 5. INVENTORY, WMS & MANUFACTURING WRITES
  {
    name: "create_stock_item",
    domain: "wms",
    description: "Create a new Stock Item / SKU master with standard cost, selling price, and reorder point.",
    kind: "WRITE",
    requiredPermission: "wms:operate",
    parameters: {
      sku: { type: "string", description: "Unique SKU code", required: true },
      name: { type: "string", description: "Item name", required: true },
      standard_cost: { type: "number", description: "Standard unit cost" },
      selling_price: { type: "number", description: "Selling price" },
      reorder_point: { type: "number", description: "Minimum stock reorder point" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "wms:operate");
      const sku = String(args.sku ?? "").trim().toUpperCase();
      const name = String(args.name ?? "").trim();
      const uom = await prisma.unitOfMeasure.findFirst({ where: { organizationId: ctx.organization.organizationId } });
      return {
        actionSummary: `Create Stock Item ${sku} — ${name}`,
        headline: `Create SKU: ${sku}`,
        details: [
          { label: "SKU", value: sku },
          { label: "Name", value: name },
          { label: "UOM", value: uom?.code ?? "PCS (auto-created)" },
          { label: "Cost / Selling", value: `${toMoneyString(Number(args.standard_cost ?? 0))} / ${toMoneyString(Number(args.selling_price ?? 0))}` },
        ],
        resolvedArgs: {
          sku,
          name,
          uom_id: uom?.id ?? null,
          standard_cost: toMoneyString(Number(args.standard_cost ?? 0)),
          selling_price: toMoneyString(Number(args.selling_price ?? 0)),
          reorder_point: toMoneyString(Number(args.reorder_point ?? 0)),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "wms:operate")) {
        throw new Error("Forbidden: missing permission 'wms:operate'.");
      }
      const orgId = ctx.organization.organizationId;
      let uomId = args.uom_id ? String(args.uom_id) : "";
      if (!uomId) {
        const createdUom = await prisma.unitOfMeasure.upsert({
          where: { organizationId_code: { organizationId: orgId, code: "PCS" } },
          create: { organizationId: orgId, code: "PCS", name: "Pieces" },
          update: {},
        });
        uomId = createdUom.id;
      } else {
        await assertTenantOwnership(orgId, { uomId });
      }
      const item = await prisma.item.create({
        data: {
          organizationId: orgId,
          sku: String(args.sku),
          name: String(args.name),
          uomId,
          standardCost: toDbDecimal(String(args.standard_cost ?? "0")),
          sellingPrice: toDbDecimal(String(args.selling_price ?? "0")),
          reorderPoint: toDbDecimal(String(args.reorder_point ?? "0")),
        },
      });
      await recordEditLog({
        organizationId: orgId,
        entityType: "Item",
        entityId: item.id,
        action: "CREATE",
        nextJson: item,
        reason: `[PrimeBot] Created SKU ${item.sku}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created Stock Item ${item.sku} — ${item.name}.`,
        data: { item },
        resultHref: "/wms/items",
      };
    },
  },
  {
    name: "create_stock_transfer",
    domain: "wms",
    description: "Transfer stock quantity of an item between two godowns/warehouses.",
    kind: "WRITE",
    requiredPermission: "wms:operate",
    parameters: {
      item_sku: { type: "string", description: "Item ID or SKU", required: true },
      from_godown: { type: "string", description: "Source Godown ID or code", required: true },
      to_godown: { type: "string", description: "Destination Godown ID or code", required: true },
      quantity: { type: "number", description: "Transfer quantity (>0)", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "wms:operate");
      const orgId = ctx.organization.organizationId;
      const item = await prisma.item.findFirst({
        where: { organizationId: orgId, OR: [{ id: String(args.item_sku) }, { sku: { equals: String(args.item_sku), mode: "insensitive" } }] },
      });
      const fromG = await prisma.godown.findFirst({
        where: { organizationId: orgId, OR: [{ id: String(args.from_godown) }, { code: { equals: String(args.from_godown), mode: "insensitive" } }, { name: { contains: String(args.from_godown), mode: "insensitive" } }] },
      });
      const toG = await prisma.godown.findFirst({
        where: { organizationId: orgId, OR: [{ id: String(args.to_godown) }, { code: { equals: String(args.to_godown), mode: "insensitive" } }, { name: { contains: String(args.to_godown), mode: "insensitive" } }] },
      });
      if (!item || !fromG || !toG) throw new Error("Item, source godown, or destination godown not found.");
      if (fromG.id === toG.id) throw new Error("Source and destination godowns must be different.");
      const transferQty = d(String(args.quantity ?? 0));
      if (transferQty.lte(0)) throw new Error("Transfer quantity must be greater than zero.");
      return {
        actionSummary: `Transfer ${String(args.quantity)} of ${item.sku} from ${fromG.name} to ${toG.name}`,
        headline: `Stock Transfer Preview: ${item.sku}`,
        details: [
          { label: "Item", value: `${item.sku} — ${item.name}` },
          { label: "From → To", value: `${fromG.name} → ${toG.name}` },
          { label: "Quantity", value: String(args.quantity) },
        ],
        resolvedArgs: {
          item_id: item.id,
          from_godown_id: fromG.id,
          to_godown_id: toG.id,
          quantity: String(args.quantity),
          transfer_date: todayIso(),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "wms:operate")) {
        throw new Error("Forbidden: missing permission 'wms:operate'.");
      }
      const orgId = ctx.organization.organizationId;
      await assertTenantOwnership(orgId, {
        itemIds: [String(args.item_id)],
        godownIds: [String(args.from_godown_id), String(args.to_godown_id)],
      });
      const res = await executeStockTransfer({
        organizationId: orgId,
        fromGodownId: String(args.from_godown_id),
        toGodownId: String(args.to_godown_id),
        transferDate: String(args.transfer_date),
        lines: [{ itemId: String(args.item_id), quantity: String(args.quantity) }],
        actorId: ctx.session.userId,
      });
      return {
        summary: `Completed Stock Transfer ${res.transferNumber}.`,
        data: { transfer: res },
        resultHref: "/wms/stock-counts",
      };
    },
  },
  {
    name: "run_mrp_analysis",
    domain: "manufacturing",
    description: "Run multi-level BOM MRP shortage explosion for a finished good demand quantity.",
    kind: "WRITE",
    requiredPermission: "manufacturing:operate",
    parameters: {
      bom_id: { type: "string", description: "Bill of Material ID (optional; defaults to first active BOM)" },
      demand_qty: { type: "number", description: "Finished good demand quantity", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "manufacturing:operate");
      const orgId = ctx.organization.organizationId;
      const bom = args.bom_id
        ? await prisma.billOfMaterial.findFirst({ where: { id: String(args.bom_id), organizationId: orgId }, include: { outputItem: true } })
        : await prisma.billOfMaterial.findFirst({ where: { organizationId: orgId, isActive: true }, include: { outputItem: true } });
      if (!bom) throw new Error("No active Bill of Material found for MRP explosion.");
      const demandQty = d(String(args.demand_qty ?? 0));
      if (demandQty.lte(0)) throw new Error("Demand quantity must be greater than zero.");
      return {
        actionSummary: `Execute MRP Explosion for ${String(args.demand_qty)} × ${bom.outputItem.name}`,
        headline: `MRP Explosion Preview — ${bom.bomCode}`,
        details: [
          { label: "BOM", value: `${bom.bomCode} (${bom.outputItem.sku})` },
          { label: "Demand Qty", value: String(args.demand_qty) },
        ],
        resolvedArgs: { bom_id: bom.id, demand_qty: String(args.demand_qty) },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "manufacturing:operate")) {
        throw new Error("Forbidden: missing permission 'manufacturing:operate'.");
      }
      const run = await runMrpExplosion({
        organizationId: ctx.organization.organizationId,
        bomId: String(args.bom_id),
        demandQty: String(args.demand_qty),
        notes: "[PrimeBot] MRP Shortage Run",
      });
      return {
        summary: `Executed MRP Run ${run.runNumber} with ${run.recommendations.length} planned procurement/production recommendation(s).`,
        data: { mrpRun: run },
        resultHref: "/manufacturing/mrp",
      };
    },
  },

  // 6. PAYROLL, COMPLIANCE, ANOMALY SCAN & BULK INGESTION WRITES
  {
    name: "run_payroll_cycle",
    domain: "payroll",
    description: "Run and post monthly/off-cycle/bonus payroll with automatic Salary/Statutory/Bank journal voucher.",
    kind: "WRITE",
    requiredPermission: "payroll:operate",
    parameters: {
      period_month: { type: "string", description: "YYYY-MM period month", required: true },
      pay_date: { type: "string", description: "YYYY-MM-DD pay date" },
      run_type: { type: "string", description: "REGULAR, OFF_CYCLE, BONUS, or FULL_AND_FINAL" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "payroll:operate");
      const orgId = ctx.organization.organizationId;
      const periodMonth = String(args.period_month ?? todayIso().slice(0, 7));
      const payDate = String(args.pay_date ?? todayIso());
      const runType = String(args.run_type ?? "REGULAR").toUpperCase();
      if (!["REGULAR", "OFF_CYCLE", "BONUS", "FULL_AND_FINAL"].includes(runType)) {
        throw new Error(`Invalid payroll run_type "${runType}".`);
      }
      const [activeEmployees, defaults] = await Promise.all([
        prisma.person.findMany({ where: { organizationId: orgId, isActive: true } }),
        resolveDefaultAccounts(orgId),
      ]);
      if (activeEmployees.length === 0) throw new Error("No active employees found for payroll.");
      if (!defaults.salaryExpense || !defaults.payable || !defaults.cashOrBank) {
        throw new Error("Salary Expense, Statutory Payable, or Bank ledger missing.");
      }
      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(payDate) });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Target payroll period is locked.");
      }
      const approxMonthlyGross = roundMoney(
        sumMoney(activeEmployees.map((e) => d(e.monthlyCtcOrFee.toString()))),
        2
      );
      return {
        actionSummary: `Execute ${runType} Payroll for ${periodMonth} (${activeEmployees.length} active people, est. gross ${ctx.organization.baseCurrencyCode} ${approxMonthlyGross.toFixed(2)})`,
        headline: `Payroll Run Preview — ${periodMonth}`,
        warnings,
        details: [
          { label: "Period Month", value: periodMonth },
          { label: "Pay Date", value: payDate },
          { label: "Run Type", value: runType },
          { label: "Active Headcount", value: String(activeEmployees.length) },
          { label: "Est. Monthly Gross", value: `${ctx.organization.baseCurrencyCode} ${approxMonthlyGross.toFixed(2)}` },
        ],
        resolvedArgs: {
          period_month: periodMonth,
          pay_date: payDate,
          run_type: runType,
          salary_expense_account_id: defaults.salaryExpense.id,
          statutory_payable_account_id: defaults.payable.id,
          bank_account_id: defaults.cashOrBank.id,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "payroll:operate")) {
        throw new Error("Forbidden: missing permission 'payroll:operate'.");
      }
      const orgId = ctx.organization.organizationId;
      await assertTenantOwnership(orgId, {
        accountIds: [
          String(args.salary_expense_account_id),
          String(args.statutory_payable_account_id),
          String(args.bank_account_id),
        ],
      });
      const res = await executePayrollRun({
        organizationId: orgId,
        periodMonth: String(args.period_month),
        payDate: String(args.pay_date),
        runType: String(args.run_type) as "REGULAR" | "OFF_CYCLE" | "BONUS" | "FULL_AND_FINAL",
        salaryExpenseAccountId: String(args.salary_expense_account_id),
        statutoryPayableAccountId: String(args.statutory_payable_account_id),
        salaryPayableOrBankAccountId: String(args.bank_account_id),
        actorId: ctx.session.userId,
      });
      return {
        summary: `Posted Payroll Run ${res.runNumber} for ${String(args.period_month)}: Net Pay ${ctx.organization.baseCurrencyCode} ${toMoneyString(res.totalNetPay)}.`,
        data: { run: res },
        resultHref: "/payroll/runs",
      };
    },
  },
  {
    name: "generate_compliance_return",
    domain: "compliance",
    description: "Generate a statutory compliance return payload (GSTR1, GSTR3B, GSTR9, INDIA_TDS, US_SALES_TAX, US_1099_NEC, UK_VAT_MTD).",
    kind: "WRITE",
    requiredPermission: "accounting:write",
    parameters: {
      return_type: { type: "string", description: "GSTR1, GSTR3B, GSTR9, INDIA_TDS, US_SALES_TAX, US_1099_NEC, UK_VAT_MTD", required: true },
      period_code: { type: "string", description: "YYYY-MM or FY2026-27", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "accounting:write");
      const returnType = String(args.return_type ?? "GSTR1").toUpperCase();
      if (
        !["GSTR1", "GSTR3B", "GSTR9", "INDIA_TDS", "US_SALES_TAX", "US_1099_NEC", "UK_VAT_MTD"].includes(
          returnType
        )
      ) {
        throw new Error(`Unsupported compliance return_type "${returnType}".`);
      }
      const periodCode = String(args.period_code ?? todayIso().slice(0, 7));
      return {
        actionSummary: `Generate ${returnType} statutory filing draft for period ${periodCode}`,
        headline: `Generate Compliance Return: ${returnType}`,
        details: [
          { label: "Return Type", value: returnType },
          { label: "Period", value: periodCode },
          { label: "Company Regime", value: ctx.organization.activeTaxRegime },
        ],
        resolvedArgs: { return_type: returnType, period_code: periodCode },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "accounting:write")) {
        throw new Error("Forbidden: missing permission 'accounting:write'.");
      }
      const filing = await generateComplianceReturn({
        organizationId: ctx.organization.organizationId,
        returnType: String(args.return_type) as ComplianceReturnType,
        periodCode: String(args.period_code),
      });
      await recordEditLog({
        organizationId: ctx.organization.organizationId,
        entityType: "TaxReturnFiling",
        entityId: filing.id,
        action: "CREATE",
        nextJson: { returnType: filing.returnType, periodCode: filing.periodCode },
        reason: `[PrimeBot] Generated ${filing.returnType} return for ${filing.periodCode}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Generated ${filing.returnType} statutory return draft for ${filing.periodCode}.`,
        data: { filing },
        resultHref: "/reports/compliance",
      };
    },
  },
  {
    name: "scan_anomalies",
    domain: "analytics",
    description: "Run a fresh control & fraud anomaly scan (weekend journals, duplicate vendor refs, 3-way variances, low stock, overdue AR, >2σ expense spikes) and save alerts.",
    kind: "WRITE",
    requiredPermission: "accounting:write",
    parameters: {},
    async dryRun(_args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "accounting:write");
      return {
        actionSummary: `Run fresh Control & Anomaly Scan for ${ctx.organization.name} (refreshes unresolved alerts)`,
        headline: "Run Fresh ERP Anomaly & Control Scan",
        details: [
          { label: "Checks", value: "Weekend Journals, Duplicate Vendor Refs, 3-Way Variances, Low Stock, Overdue AR, >2σ Expense Spikes" },
          { label: "Target Company", value: ctx.organization.name },
        ],
        resolvedArgs: {},
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(_args, ctx) {
      if (!hasPermission(ctx.session.role, "accounting:write")) {
        throw new Error("Forbidden: missing permission 'accounting:write'.");
      }
      const alerts = await runAnomalyScan(ctx.organization.organizationId);
      return {
        summary: `Anomaly scan completed for ${ctx.organization.name}: ${alerts.length} active alert(s) detected.`,
        data: { count: alerts.length, alerts: alerts.slice(0, 20) },
        resultHref: "/intelligence/anomalies",
      };
    },
  },
  {
    name: "create_backup_snapshot",
    domain: "governance",
    description: "Generate a full-company ZIP + SHA-256 verified backup snapshot.",
    kind: "WRITE",
    requiredPermission: "org:manage",
    parameters: {},
    async dryRun(_args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "org:manage");
      return {
        actionSummary: `Create full-company ZIP + SHA-256 backup snapshot for ${ctx.organization.name}`,
        headline: `Full Backup Snapshot — ${ctx.organization.name}`,
        details: [
          { label: "Company", value: ctx.organization.name },
          { label: "Format", value: "ZIP Archive + SHA-256 Manifest" },
        ],
        resolvedArgs: {},
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(_args, ctx) {
      if (!hasPermission(ctx.session.role, "org:manage")) {
        throw new Error("Forbidden: missing permission 'org:manage'.");
      }
      const res = await exportOrganizationBackup(ctx.organization.organizationId);
      const fileName = `primecore-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      const sizeBytes = Math.ceil((res.zipBase64.length * 3) / 4);
      await recordEditLog({
        organizationId: ctx.organization.organizationId,
        entityType: "BackupJob",
        entityId: res.job.id,
        action: "CREATE",
        nextJson: { fileName, checksumSha256: res.checksumSha256, recordCount: res.job.recordCount },
        reason: `[PrimeBot] Created backup snapshot ${fileName}`,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created verified backup ${fileName} (${Math.max(1, Math.round(sizeBytes / 1024))} KB, SHA-256 ${res.checksumSha256.slice(0, 16)}...).`,
        data: { fileName, checksumSha256: res.checksumSha256, sizeBytes, recordCount: res.job.recordCount },
        resultHref: "/settings/backup",
      };
    },
  },
  {
    name: "stage_bulk_import",
    domain: "ingestion",
    description: "Dry-run and import Tally XML/JSON vouchers or Zoho Contacts CSV into the verified target company with rollback tracking.",
    kind: "WRITE",
    requiredPermission: "accounting:post",
    parameters: {
      source_type: { type: "string", description: "TALLY_XML, TALLY_JSON, or ZOHO_CSV", required: true },
      file_name: { type: "string", description: "Source file name", required: true },
      raw_content: { type: "string", description: "Raw XML/JSON/CSV text content", required: true },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "accounting:post");
      const sourceType = String(args.source_type ?? "ZOHO_CSV").toUpperCase();
      const fileName = String(args.file_name ?? "upload.csv");
      const rawContent = String(args.raw_content ?? "");
      if (!rawContent.trim()) throw new Error("Import content is empty.");

      if (sourceType === "ZOHO_CSV") {
        const dry = await importZohoCsvParties({
          organizationId: ctx.organization.organizationId,
          fileName,
          csvText: rawContent,
          dryRun: true,
        });
        const partyCount = dry.dryRun ? dry.counts.parties : 0;
        const errCount = dry.dryRun ? dry.errors.length : 0;
        return {
          actionSummary: `Import ${partyCount} Contact(s) from "${fileName}" into ${ctx.organization.name}`,
          headline: `Bulk Import Dry-Run: ${fileName}`,
          details: [
            { label: "Format", value: "Zoho Contacts CSV" },
            { label: "Rows Detected", value: String(partyCount) },
            { label: "Validation Errors", value: String(errCount) },
          ],
          resolvedArgs: { source_type: sourceType, file_name: fileName, raw_content: rawContent },
          checks: {
            rbacOk: rbac.ok,
            rbacPermission: rbac.perm,
            periodLockOk: true,
            tenantOwnershipOk: true,
            companyMatched: true,
          },
        };
      }

      const dry = await dryRunOrImportTally({
        organizationId: ctx.organization.organizationId,
        fileName,
        rawContent,
        sourceType: sourceType === "TALLY_JSON" ? "TALLY_JSON" : "TALLY_XML",
        dryRun: true,
        actorId: ctx.session.userId,
      });
      return {
        actionSummary: `Import ${dry.counts?.vouchers ?? 0} Tally Voucher(s) & ${dry.counts?.ledgers ?? 0} Ledger(s) from "${fileName}" into ${ctx.organization.name}`,
        headline: `Bulk Tally Import Dry-Run: ${fileName}`,
        warnings: dry.errors?.map((e) => `Row ${e.rowNumber}: ${e.errorMessage}`),
        details: [
          { label: "Format", value: sourceType },
          { label: "Valid Vouchers", value: `${dry.validVouchers ?? 0} / ${dry.counts?.vouchers ?? 0}` },
          { label: "Ledgers Detected", value: String(dry.counts?.ledgers ?? 0) },
        ],
        resolvedArgs: { source_type: sourceType, file_name: fileName, raw_content: rawContent },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "accounting:post")) {
        throw new Error("Forbidden: missing permission 'accounting:post'.");
      }
      const sourceType = String(args.source_type).toUpperCase();
      const fileName = String(args.file_name);
      const rawContent = String(args.raw_content);
      if (sourceType === "ZOHO_CSV") {
        const res = await importZohoCsvParties({
          organizationId: ctx.organization.organizationId,
          fileName,
          csvText: rawContent,
          dryRun: false,
        });
        if (res.dryRun || !res.job) {
          throw new Error("Zoho CSV import did not produce an import job.");
        }
        await recordEditLog({
          organizationId: ctx.organization.organizationId,
          entityType: "ImportJob",
          entityId: res.job.id,
          action: "CREATE",
          nextJson: { fileName, importedRows: res.job.importedRows, failedRows: res.job.failedRows },
          reason: `[PrimeBot] Imported Zoho CSV ${fileName}`,
          actorId: ctx.session.userId,
        });
        return {
          summary: `Imported ${res.job.importedRows}/${res.job.totalRows} contacts from "${fileName}" (Import Job ${res.job.id} — rollback supported).`,
          data: { job: res.job },
          resultHref: "/settings/importers",
        };
      }
      const res = await dryRunOrImportTally({
        organizationId: ctx.organization.organizationId,
        fileName,
        rawContent,
        sourceType: sourceType === "TALLY_JSON" ? "TALLY_JSON" : "TALLY_XML",
        dryRun: false,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Imported ${res.job?.importedRows ?? 0}/${res.job?.totalRows ?? 0} Tally vouchers from "${fileName}" (rollback supported in Importers).`,
        data: { job: res.job },
        resultHref: "/settings/importers",
      };
    },
  },

  // 15. ZOHO 4-MENU BUSINESS SUITE WRITE TOOLS (TWO-STEP DRY-RUN + COMMIT)
  {
    name: "create_crm_lead_or_deal",
    domain: "crm",
    description:
      "Create a CRM Lead (with deterministic lead score) or a CRM Pipeline Deal in the active company.",
    kind: "WRITE",
    requiredPermission: "crm:write",
    parameters: {
      record_kind: { type: "string", description: "LEAD or DEAL", required: true, enum: ["LEAD", "DEAL"] },
      title_or_name: { type: "string", description: "Lead full name or Deal title", required: true },
      company_name: { type: "string", description: "Optional company name (for LEAD)" },
      email: { type: "string", description: "Optional contact email (for LEAD)" },
      phone: { type: "string", description: "Optional phone number (for LEAD)" },
      source: { type: "string", description: "Optional lead source (DIRECT, WEB, REFERRAL, etc.)" },
      amount: { type: "number", description: "Estimated lead value or deal amount" },
      pipeline_name: { type: "string", description: "Optional CRM pipeline name (for DEAL)" },
      stage: { type: "string", description: "Optional stage name (for DEAL)" },
      notes: { type: "string", description: "Optional notes" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "crm:write");
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "CRM lead/deal staging");

      const recordKind = String(args.record_kind ?? "LEAD").trim().toUpperCase();
      if (recordKind !== "LEAD" && recordKind !== "DEAL") {
        throw new Error('record_kind must be either "LEAD" or "DEAL".');
      }
      const titleOrName = String(args.title_or_name ?? "").trim();
      if (titleOrName.length < 2) {
        throw new Error("title_or_name must be at least 2 characters.");
      }
      const amount = roundMoney(String(args.amount ?? 0), 2);
      if (amount.lt(0)) throw new Error("Amount cannot be negative.");

      let pipelineId: string | null = null;
      let pipelineLabel = "Default Sales Pipeline";
      if (recordKind === "DEAL") {
        const ref = typeof args.pipeline_name === "string" ? args.pipeline_name.trim() : "";
        const found = await prisma.crmPipeline.findFirst({
          where: {
            organizationId: ctx.organization.organizationId,
            ...(ref ? { name: { contains: ref, mode: "insensitive" } } : {}),
          },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        });
        if (found) {
          pipelineId = found.id;
          pipelineLabel = found.name;
        }
      }

      return {
        actionSummary: `Create CRM ${recordKind} "${titleOrName}" (${ctx.organization.baseCurrencyCode} ${amount.toFixed(2)}) in ${ctx.organization.name}`,
        headline: `Create CRM ${recordKind}: ${titleOrName}`,
        details: [
          { label: "Record Type", value: recordKind },
          { label: "Name / Title", value: titleOrName },
          ...(recordKind === "DEAL" ? [{ label: "Pipeline", value: pipelineLabel }] : []),
          { label: "Value", value: `${ctx.organization.baseCurrencyCode} ${amount.toFixed(2)}` },
          ...(args.email ? [{ label: "Email", value: String(args.email) }] : []),
          ...(args.company_name ? [{ label: "Company", value: String(args.company_name) }] : []),
        ],
        resolvedArgs: {
          record_kind: recordKind,
          title_or_name: titleOrName,
          company_name: args.company_name ? String(args.company_name).trim() : null,
          email: args.email ? String(args.email).trim() : null,
          phone: args.phone ? String(args.phone).trim() : null,
          source: args.source ? String(args.source).trim().toUpperCase() : "PRIMEBOT",
          amount: amount.toFixed(2),
          pipeline_id: pipelineId,
          stage: args.stage ? String(args.stage).trim().toUpperCase() : undefined,
          notes: args.notes ? String(args.notes).trim() : null,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "crm:write")) {
        throw new Error("Forbidden: missing permission 'crm:write'.");
      }
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "CRM lead/deal creation");

      const recordKind = String(args.record_kind).toUpperCase();
      if (recordKind === "DEAL") {
        let pipelineId = typeof args.pipeline_id === "string" && args.pipeline_id ? args.pipeline_id : null;
        if (!pipelineId) {
          let existing = await prisma.crmPipeline.findFirst({
            where: { organizationId: ctx.organization.organizationId },
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          });
          if (!existing) {
            const tpl = DEFAULT_CRM_PIPELINES[0];
            existing = await prisma.crmPipeline.create({
              data: {
                organizationId: ctx.organization.organizationId,
                name: tpl.name,
                teamType: tpl.teamType,
                stagesJson: tpl.stages,
                isDefault: true,
              },
            });
          }
          pipelineId = existing.id;
        }
        const deal = await createCrmDeal({
          organizationId: ctx.organization.organizationId,
          pipelineId,
          title: String(args.title_or_name),
          stage: args.stage ? String(args.stage) : undefined,
          amount: String(args.amount ?? "0"),
          currencyCode: ctx.organization.baseCurrencyCode,
          notes: args.notes ? String(args.notes) : "[PrimeBot] Staged CRM deal",
          actorId: ctx.session.userId,
        });
        return {
          summary: `Created CRM Deal ${deal.dealNumber} "${deal.title}" (${deal.currencyCode} ${toMoneyString(deal.amount)}).`,
          data: { deal },
          resultHref: "/sales/crm",
        };
      }

      const lead = await createCrmLead({
        organizationId: ctx.organization.organizationId,
        name: String(args.title_or_name),
        companyName: args.company_name ? String(args.company_name) : null,
        email: args.email ? String(args.email) : null,
        phone: args.phone ? String(args.phone) : null,
        source: args.source ? String(args.source) : "PRIMEBOT",
        estimatedValue: String(args.amount ?? "0"),
        currencyCode: ctx.organization.baseCurrencyCode,
        notes: args.notes ? String(args.notes) : "[PrimeBot] Staged CRM lead",
        actorId: ctx.session.userId,
      });
      return {
        summary: `Created CRM Lead ${lead.leadNumber} "${lead.name}" (Deterministic Score: ${lead.score}).`,
        data: { lead },
        resultHref: "/sales/crm",
      };
    },
  },
  {
    name: "convert_deal_to_invoice",
    domain: "crm",
    description:
      "Convert an open CRM Deal into a posted SalesInvoice (marks Deal WON, posts double-entry AR/Revenue/GST voucher with FX fail-closed guard).",
    kind: "WRITE",
    requiredPermission: "sales:write",
    parameters: {
      deal_ref: { type: "string", description: "CRM Deal ID, Deal Number (e.g. DL-0001), or Title", required: true },
      tax_rate_pct: { type: "number", description: "Tax rate percentage (default 18 for INDIA_GST, 0 otherwise)" },
      hsn_sac_code: { type: "string", description: "Optional HSN/SAC code (default 998314)" },
      exchange_rate: { type: "number", description: "Required FX exchange rate if deal currency differs from company base currency" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sales:write");
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "CRM deal invoice conversion");

      const ref = String(args.deal_ref ?? "").trim();
      if (!ref) throw new Error("deal_ref is required.");

      const deal = await prisma.crmDeal.findFirst({
        where: {
          organizationId: ctx.organization.organizationId,
          OR: [
            { id: ref },
            { dealNumber: { equals: ref, mode: "insensitive" } },
            { title: { contains: ref, mode: "insensitive" } },
          ],
        },
        include: { party: { select: { name: true } } },
      });
      if (!deal) {
        throw new Error(`CRM Deal matching "${ref}" not found in ${ctx.organization.name}.`);
      }
      if (deal.salesInvoiceId) {
        throw new Error(`Deal ${deal.dealNumber} has already been converted to a Sales Invoice.`);
      }
      const dealAmt = roundMoney(deal.amount.toString(), 2);
      if (dealAmt.lte(0)) {
        throw new Error(`Deal ${deal.dealNumber} amount must be greater than zero.`);
      }

      const fx = resolveDocumentExchangeRate(
        deal.currencyCode,
        ctx.organization.baseCurrencyCode,
        args.exchange_rate !== undefined && args.exchange_rate !== null
          ? String(args.exchange_rate)
          : null
      );
      const defaultTax = ctx.organization.activeTaxRegime === "INDIA_GST" ? "18" : "0";
      const taxRate = roundMoney(String(args.tax_rate_pct ?? defaultTax), 2);
      const taxAmt = roundMoney(mulMoney(dealAmt, divMoney(taxRate, 100, 6), 4), 2);
      const grandTotal = roundMoney(dealAmt.plus(taxAmt), 2);

      let periodLockOk = true;
      try {
        await assertNotLocked({
          organizationId: ctx.organization.organizationId,
          postingDate: new Date(todayIso()),
          moduleKey: "SALES",
        });
      } catch {
        periodLockOk = false;
      }

      return {
        actionSummary: `Convert CRM Deal ${deal.dealNumber} ("${deal.title}") to posted Sales Invoice (${fx.currencyCode} ${grandTotal.toFixed(2)})`,
        headline: `Convert Deal ${deal.dealNumber} → Sales Invoice`,
        drCrLines: [
          { accountCode: "1100", accountName: "Accounts Receivable", debit: grandTotal.toFixed(2), credit: "0.00" },
          { accountCode: "4000", accountName: "Sales Revenue", debit: "0.00", credit: dealAmt.toFixed(2) },
          ...(taxAmt.gt(0)
            ? [{ accountCode: "2100", accountName: "Output Tax Payable", debit: "0.00", credit: taxAmt.toFixed(2) }]
            : []),
        ],
        totals: { debit: grandTotal.toFixed(2), credit: grandTotal.toFixed(2), balanced: true },
        details: [
          { label: "Deal", value: `${deal.dealNumber} — ${deal.title}` },
          { label: "Customer", value: deal.party?.name ?? "Auto-create from Deal/Lead" },
          { label: "Currency & FX", value: `${fx.currencyCode} @ ${fx.exchangeRate}` },
          { label: "Tax Rate", value: `${taxRate.toFixed(2)}%` },
        ],
        resolvedArgs: {
          deal_id: deal.id,
          tax_rate_pct: taxRate.toFixed(2),
          hsn_sac_code: args.hsn_sac_code ? String(args.hsn_sac_code).trim() : "998314",
          exchange_rate: fx.exchangeRate,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "sales:write")) {
        throw new Error("Forbidden: missing permission 'sales:write'.");
      }
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "CRM deal invoice conversion");

      const res = await convertCrmDealToDocument({
        organizationId: ctx.organization.organizationId,
        dealId: String(args.deal_id),
        targetType: "INVOICE",
        taxRatePct: args.tax_rate_pct ? String(args.tax_rate_pct) : undefined,
        hsnSacCode: args.hsn_sac_code ? String(args.hsn_sac_code) : undefined,
        exchangeRate: args.exchange_rate ? String(args.exchange_rate) : null,
        actorId: ctx.session.userId,
      });
      return {
        summary: `Converted CRM Deal ${res.deal.dealNumber} to posted Sales Invoice ${res.invoice?.invoiceNumber ?? ""} (Deal marked WON).`,
        data: { deal: res.deal, invoice: res.invoice },
        resultHref: "/sales/invoices",
      };
    },
  },
  {
    name: "create_payment_link",
    domain: "payments",
    description:
      "Create a shareable hosted Checkout payment link (/p/pay/[slug]) for one-time payments, retainers, donations, or invoice settlement.",
    kind: "WRITE",
    requiredPermission: "sales:write",
    parameters: {
      title: { type: "string", description: "Payment page title", required: true },
      amount: { type: "number", description: "Fixed payment amount (required unless allow_custom_amount is true)" },
      page_type: {
        type: "string",
        description: "ONE_TIME, RECURRING, INVOICE_SETTLEMENT, or DONATION",
        enum: ["ONE_TIME", "RECURRING", "INVOICE_SETTLEMENT", "DONATION"],
      },
      allow_custom_amount: { type: "boolean", description: "Allow payer to enter custom amount" },
      tax_rate_pct: { type: "number", description: "Optional GST/VAT percentage" },
      hsn_sac_code: { type: "string", description: "Optional HSN/SAC code" },
      upi_vpa: { type: "string", description: "Optional UPI VPA for camera-scannable QR generation" },
      invoice_number: { type: "string", description: "Optional existing SalesInvoice number to settle" },
      is_retainer_advance: { type: "boolean", description: "Treat as Sec 13(2) service retainer advance (GL 2220)" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sales:write");
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "Payment link creation");

      const title = String(args.title ?? "").trim();
      if (title.length < 2) throw new Error("Payment link title must be at least 2 characters.");
      const pageType = (String(args.page_type ?? "ONE_TIME").toUpperCase()) as PaymentPageType;
      const allowCustom = isTruthyFlag(args.allow_custom_amount);

      let salesInvoiceId: string | null = null;
      let resolvedAmount = roundMoney(String(args.amount ?? 0), 2);
      if (typeof args.invoice_number === "string" && args.invoice_number.trim()) {
        const inv = await prisma.salesInvoice.findFirst({
          where: {
            organizationId: ctx.organization.organizationId,
            invoiceNumber: { equals: args.invoice_number.trim(), mode: "insensitive" },
          },
        });
        if (!inv) {
          throw new Error(`Sales Invoice "${args.invoice_number}" not found in ${ctx.organization.name}.`);
        }
        salesInvoiceId = inv.id;
        if (resolvedAmount.lte(0)) {
          resolvedAmount = roundMoney(inv.balanceDue.toString(), 2);
        }
      }
      if (!allowCustom && resolvedAmount.lte(0)) {
        throw new Error("Fixed-amount payment links require an amount greater than zero.");
      }

      return {
        actionSummary: `Create hosted payment link "${title}" (${ctx.organization.baseCurrencyCode} ${resolvedAmount.toFixed(2)}, ${pageType})`,
        headline: `Create Hosted Payment Link: ${title}`,
        details: [
          { label: "Title", value: title },
          { label: "Page Type", value: pageType },
          { label: "Amount", value: allowCustom && resolvedAmount.lte(0) ? "Payer-Entered" : `${ctx.organization.baseCurrencyCode} ${resolvedAmount.toFixed(2)}` },
          { label: "UPI QR VPA", value: args.upi_vpa ? String(args.upi_vpa) : "None" },
        ],
        resolvedArgs: {
          title,
          amount: resolvedAmount.toFixed(2),
          page_type: pageType,
          allow_custom_amount: allowCustom,
          tax_rate_pct: roundMoney(String(args.tax_rate_pct ?? 0), 2).toFixed(2),
          hsn_sac_code: args.hsn_sac_code ? String(args.hsn_sac_code).trim() : null,
          upi_vpa: args.upi_vpa ? String(args.upi_vpa).trim() : null,
          sales_invoice_id: salesInvoiceId,
          is_retainer_advance: isTruthyFlag(args.is_retainer_advance),
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "sales:write")) {
        throw new Error("Forbidden: missing permission 'sales:write'.");
      }
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "Payment link creation");

      const page = await createPaymentPage({
        organizationId: ctx.organization.organizationId,
        title: String(args.title),
        pageType: (String(args.page_type ?? "ONE_TIME") as PaymentPageType),
        amount: String(args.amount ?? "0"),
        currencyCode: ctx.organization.baseCurrencyCode,
        allowCustomAmount: Boolean(args.allow_custom_amount),
        taxRatePct: String(args.tax_rate_pct ?? "0"),
        hsnSacCode: args.hsn_sac_code ? String(args.hsn_sac_code) : null,
        salesInvoiceId: args.sales_invoice_id ? String(args.sales_invoice_id) : null,
        upiVpa: args.upi_vpa ? String(args.upi_vpa) : null,
        isRetainerAdvance: Boolean(args.is_retainer_advance),
        actorId: ctx.session.userId,
      });

      return {
        summary: `Published hosted payment link "${page.title}" at /p/pay/${page.slug}.`,
        data: { paymentPage: page, publicUrl: `/p/pay/${page.slug}` },
        resultHref: "/finance/checkout",
      };
    },
  },
  {
    name: "create_sign_envelope",
    domain: "sign",
    description:
      "Create a tamper-evident SHA-256 Sign e-signature envelope with sequential/parallel routing and unique recipient signing token.",
    kind: "WRITE",
    requiredPermission: "sign:operate",
    parameters: {
      title: { type: "string", description: "Agreement / document title", required: true },
      recipient_name: { type: "string", description: "Signer full name", required: true },
      recipient_email: { type: "string", description: "Signer email address", required: true },
      recipient_role: { type: "string", description: "SIGNER or APPROVER", enum: ["SIGNER", "APPROVER"] },
      signing_order: { type: "string", description: "SEQUENTIAL or PARALLEL", enum: ["SEQUENTIAL", "PARALLEL"] },
      document_summary: { type: "string", description: "Summary of terms being executed" },
      send_immediately: { type: "boolean", description: "Immediately transition envelope to SENT (default true)" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sign:operate");
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "Sign envelope creation");

      const title = String(args.title ?? "").trim();
      const recipientName = String(args.recipient_name ?? "").trim();
      const recipientEmail = String(args.recipient_email ?? "").trim().toLowerCase();
      if (title.length < 2) throw new Error("Envelope title must be at least 2 characters.");
      if (recipientName.length < 2) throw new Error("Recipient name is required.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
        throw new Error("A valid recipient_email is required.");
      }
      const role = String(args.recipient_role ?? "SIGNER").toUpperCase() === "APPROVER" ? "APPROVER" : "SIGNER";
      const signingOrder =
        String(args.signing_order ?? "SEQUENTIAL").toUpperCase() === "PARALLEL"
          ? "PARALLEL"
          : "SEQUENTIAL";
      const sendImmediately =
        args.send_immediately === undefined ? true : isTruthyFlag(args.send_immediately);
      const summaryText = args.document_summary ? String(args.document_summary).trim() : "";

      const sha256Preview = computeEnvelopeSha256({
        organizationId: ctx.organization.organizationId,
        title,
        documentSummary: summaryText,
        signingOrder,
        recipients: [{ name: recipientName, email: recipientEmail, role, routingOrder: 1 }],
      });

      return {
        actionSummary: `Create SHA-256 Sign envelope "${title}" for ${recipientName} <${recipientEmail}>`,
        headline: `Create Sign Envelope: ${title}`,
        details: [
          { label: "Document Title", value: title },
          { label: "Recipient", value: `${recipientName} (${recipientEmail} · ${role})` },
          { label: "Routing Mode", value: signingOrder },
          { label: "SHA-256 Fingerprint", value: `${sha256Preview.slice(0, 24)}…` },
          { label: "Initial Status", value: sendImmediately ? "SENT" : "DRAFT" },
        ],
        resolvedArgs: {
          title,
          recipient_name: recipientName,
          recipient_email: recipientEmail,
          recipient_role: role,
          signing_order: signingOrder,
          document_summary: summaryText,
          send_immediately: sendImmediately,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk: true,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "sign:operate")) {
        throw new Error("Forbidden: missing permission 'sign:operate'.");
      }
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "Sign envelope creation");

      const envelope = await createSignEnvelope({
        organizationId: ctx.organization.organizationId,
        title: String(args.title),
        documentSummary: args.document_summary ? String(args.document_summary) : null,
        signingOrder: String(args.signing_order) === "PARALLEL" ? "PARALLEL" : "SEQUENTIAL",
        sendImmediately: Boolean(args.send_immediately),
        recipients: [
          {
            name: String(args.recipient_name),
            email: String(args.recipient_email),
            role: String(args.recipient_role) === "APPROVER" ? "APPROVER" : "SIGNER",
            routingOrder: 1,
          },
        ],
        actorId: ctx.session.userId,
        actorName: ctx.session.fullName,
      });

      const firstToken = envelope.recipients[0]?.token;
      return {
        summary: `Created Sign envelope ${envelope.envelopeNumber} ("${envelope.title}", SHA-256 ${envelope.documentSha256.slice(0, 14)}…).${firstToken ? ` Signer URL: /p/sign/${firstToken}` : ""}`,
        data: { envelope, signerUrl: firstToken ? `/p/sign/${firstToken}` : null },
        resultHref: "/finance/sign",
      };
    },
  },
  {
    name: "post_loyalty_points_entry",
    domain: "crm",
    description:
      "Post a Thrive Loyalty points EARN, REDEEM, or EXPIRE_BREAKAGE entry with atomic balance CAS and Ind AS 115 / CGST Sec 15(3) GL journal (2230 / 4000 / 4210).",
    kind: "WRITE",
    requiredPermission: "crm:write",
    parameters: {
      customer_ref: { type: "string", description: "Loyalty Account ID, Referral Code, or Customer Name/Code", required: true },
      entry_type: {
        type: "string",
        description: "EARN, REDEEM, or EXPIRE_BREAKAGE",
        required: true,
        enum: ["EARN", "REDEEM", "EXPIRE_BREAKAGE"],
      },
      points: { type: "number", description: "Positive integer points amount", required: true },
      notes: { type: "string", description: "Optional audit memo" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "crm:write");
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "Loyalty points posting");

      const ref = String(args.customer_ref ?? "").trim();
      const entryType = String(args.entry_type ?? "EARN").trim().toUpperCase();
      if (!["EARN", "REDEEM", "EXPIRE_BREAKAGE"].includes(entryType)) {
        throw new Error('entry_type must be "EARN", "REDEEM", or "EXPIRE_BREAKAGE".');
      }
      const pts = Math.trunc(Number(args.points ?? 0));
      if (!Number.isInteger(pts) || pts <= 0) {
        throw new Error("points must be a positive integer.");
      }

      const account = await prisma.loyaltyAccount.findFirst({
        where: {
          organizationId: ctx.organization.organizationId,
          OR: [
            { id: ref },
            { referralCode: { equals: ref, mode: "insensitive" } },
            { party: { code: { equals: ref, mode: "insensitive" } } },
            { party: { name: { contains: ref, mode: "insensitive" } } },
          ],
        },
        include: {
          program: true,
          party: { select: { name: true, code: true } },
        },
      });
      if (!account) {
        throw new Error(`No Thrive Loyalty account matching "${ref}" found in ${ctx.organization.name}.`);
      }
      if ((entryType === "REDEEM" || entryType === "EXPIRE_BREAKAGE") && account.pointsBalance < pts) {
        throw new Error(
          `Insufficient points balance for ${account.party.name}: requested ${pts}, available ${account.pointsBalance}.`
        );
      }

      const monetaryValue = roundMoney(
        mulMoney(pts, account.program.redemptionValuePerPoint.toString(), 4),
        2
      );
      let periodLockOk = true;
      try {
        await assertNotLocked({
          organizationId: ctx.organization.organizationId,
          postingDate: new Date(todayIso()),
          moduleKey: "ACCOUNTING",
        });
      } catch {
        periodLockOk = false;
      }

      const drCrLines =
        entryType === "EARN"
          ? [
              { accountCode: "4000", accountName: "Sales Revenue (Ind AS 115 Deferral)", debit: monetaryValue.toFixed(2), credit: "0.00" },
              { accountCode: "2230", accountName: "Customer Loyalty Points Liability", debit: "0.00", credit: monetaryValue.toFixed(2) },
            ]
          : entryType === "REDEEM"
          ? [
              { accountCode: "2230", accountName: "Customer Loyalty Points Liability", debit: monetaryValue.toFixed(2), credit: "0.00" },
              { accountCode: "4000", accountName: "Sales Revenue (Sec 15(3) Release)", debit: "0.00", credit: monetaryValue.toFixed(2) },
            ]
          : [
              { accountCode: "2230", accountName: "Customer Loyalty Points Liability", debit: monetaryValue.toFixed(2), credit: "0.00" },
              { accountCode: "4210", accountName: "Loyalty Breakage Income", debit: "0.00", credit: monetaryValue.toFixed(2) },
            ];

      return {
        actionSummary: `Post Thrive Loyalty ${entryType} (${pts} pts = ${ctx.organization.baseCurrencyCode} ${monetaryValue.toFixed(2)}) for ${account.party.name}`,
        headline: `Thrive Loyalty ${entryType}: ${account.party.name}`,
        drCrLines,
        totals: { debit: monetaryValue.toFixed(2), credit: monetaryValue.toFixed(2), balanced: true },
        details: [
          { label: "Customer", value: `${account.party.name} (${account.party.code})` },
          { label: "Program", value: account.program.name },
          { label: "Current Balance", value: `${account.pointsBalance} pts (${account.tierName})` },
          { label: "Points Delta", value: `${entryType === "EARN" ? "+" : "-"}${pts} pts` },
        ],
        resolvedArgs: {
          account_id: account.id,
          entry_type: entryType,
          points: pts,
          notes: args.notes ? String(args.notes).trim() : null,
        },
        checks: {
          rbacOk: rbac.ok,
          rbacPermission: rbac.perm,
          periodLockOk,
          tenantOwnershipOk: true,
          companyMatched: true,
        },
      };
    },
    async commit(args, ctx) {
      if (!hasPermission(ctx.session.role, "crm:write")) {
        throw new Error("Forbidden: missing permission 'crm:write'.");
      }
      assertActiveOrganizationForMutation(ctx.organization.status ?? "ACTIVE", "Loyalty points posting");

      const res = await postLoyaltyPointsEntry({
        organizationId: ctx.organization.organizationId,
        accountId: String(args.account_id),
        entryType: String(args.entry_type) as "EARN" | "REDEEM" | "EXPIRE_BREAKAGE",
        points: Number(args.points),
        notes: args.notes ? String(args.notes) : "[PrimeBot] Loyalty points adjustment",
        actorId: ctx.session.userId,
      });

      return {
        summary: `Posted Thrive Loyalty ${args.entry_type} (${args.points} pts, GL Voucher ${res.voucher?.voucherNumber ?? "Posted"}). Updated balance: ${res.account.pointsBalance} pts (${res.account.tierName}).`,
        data: { entry: res.entry, account: res.account, voucher: res.voucher },
        resultHref: "/sales/thrive",
      };
    },
  },
];
