import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/auth/rbac";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { createRecordLock, releaseRecordLock } from "@/lib/governance/record-lock";
import { processApprovalDecision } from "@/lib/governance/approval-engine";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { seedDefaultCoa } from "@/lib/accounting/chart-of-accounts";
import { runForexRevaluation } from "@/lib/accounting/forex-engine";
import { createSalesQuote, createAndPostSalesInvoice, recordCustomerPayment } from "@/lib/erp/o2c-service";
import { createPurchaseOrder, createAndPostVendorBill, recordVendorPayment } from "@/lib/erp/p2p-service";
import { submitExpenseClaim } from "@/lib/erp/spend-service";
import { executeStockTransfer } from "@/lib/erp/wms-service";
import { runMrpExplosion } from "@/lib/erp/mrp-engine";
import { executePayrollRun } from "@/lib/erp/payroll-engine";
import { generateComplianceReturn } from "@/lib/erp/compliance-export";
import { exportOrganizationBackup } from "@/lib/erp/backup-restore";
import { runAnomalyScan } from "@/lib/erp/anomaly-forecast-engine";
import { dryRunOrImportTally } from "@/lib/importers/tally-xml-json";
import { importZohoCsvParties } from "@/lib/importers/zoho-csv";
import { assertTenantOwnership } from "@/lib/bot/company-guard";
import { d, isEqualMoney, mulMoney, roundMoney, sumMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import type { BotExecutionContext, ErpToolDefinition, ToolDryRunPreview } from "@/lib/bot/types";
import type { ComplianceReturnType, TaxRegime, VoucherType } from "@prisma/client";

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
      return {
        actionSummary: `Create new company "${name}" (${currency}, ${regime}) with full Chart of Accounts`,
        headline: `Create Company: ${name}`,
        details: [
          { label: "Company Name", value: name },
          { label: "Base Currency", value: currency },
          { label: "Tax Regime", value: regime },
          { label: "Tax ID / GSTIN", value: String(args.gstin ?? "—") },
          { label: "Provisioning", value: "Auto-seeds Fiscal Year, 12 Periods & 28-group COA" },
        ],
        resolvedArgs: { name, base_currency_code: currency, tax_regime: regime, gstin: args.gstin ?? null },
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
      const name = String(args.name);
      const currency = String(args.base_currency_code ?? "INR").toUpperCase();
      const regime = String(args.tax_regime ?? "INDIA_GST").toUpperCase() as TaxRegime;
      const gstin = args.gstin ? String(args.gstin) : null;

      const created = await prisma.$transaction(
        async (tx) => {
          const org = await tx.organization.create({
            data: {
              name,
              legalName: name,
              baseCurrencyCode: currency,
              activeTaxRegime: regime,
              gstin,
              defaultUxMode: ctx.session.preferredUxMode,
            },
          });
          await tx.organizationMembership.create({
            data: { userId: ctx.session.userId, organizationId: org.id, role: "OWNER", isDefault: false },
          });
          await tx.organizationMembership.upsert({
            where: {
              userId_organizationId: { userId: ctx.session.userId, organizationId: ctx.organization.organizationId },
            },
            create: {
              userId: ctx.session.userId,
              organizationId: ctx.organization.organizationId,
              role: ctx.session.role,
              isDefault: true,
            },
            update: {},
          });
          const now = new Date();
          const fyYear = now.getUTCMonth() < 3 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
          const fy = await tx.fiscalYear.create({
            data: {
              organizationId: org.id,
              code: `FY${fyYear}-${String((fyYear + 1) % 100).padStart(2, "0")}`,
              startDate: new Date(Date.UTC(fyYear, 3, 1)),
              endDate: new Date(Date.UTC(fyYear + 1, 2, 31, 23, 59, 59, 999)),
            },
          });
          for (let i = 0; i < 12; i++) {
            const y = i < 9 ? fyYear : fyYear + 1;
            const m = (i + 3) % 12;
            const start = new Date(Date.UTC(y, m, 1));
            const end = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
            await tx.accountingPeriod.create({
              data: {
                fiscalYearId: fy.id,
                name: start.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }),
                periodIndex: i + 1,
                startDate: start,
                endDate: end,
              },
            });
          }
          await seedDefaultCoa(tx, org.id, currency);
          await recordEditLog(
            {
              organizationId: org.id,
              entityType: "Organization",
              entityId: org.id,
              action: "CREATE",
              nextJson: { name, currency, regime },
              reason: `[PrimeBot] Created company ${name}`,
              actorId: ctx.session.userId,
            },
            tx
          );
          return org;
        },
        { maxWait: 15000, timeout: 30000 }
      );
      return {
        summary: `Created company "${created.name}" (${created.baseCurrencyCode}, ${created.activeTaxRegime}) with full Chart of Accounts.`,
        data: { organization: created },
        resultHref: "/dashboard",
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
    description: "Stage and post a balanced double-entry accounting voucher across any of the 14 VoucherTypes (JOURNAL, PAYMENT, RECEIPT, CONTRA, SALES, PURCHASE, DEBIT_NOTE, CREDIT_NOTE, etc.).",
    kind: "WRITE",
    requiredPermission: "accounting:post",
    parameters: {
      voucher_type: { type: "string", description: "JOURNAL, PAYMENT, RECEIPT, CONTRA, SALES, PURCHASE, etc.", required: true },
      posting_date: { type: "string", description: "YYYY-MM-DD posting date" },
      debit_account: { type: "string", description: "Debit ledger ID, code, or name", required: true },
      credit_account: { type: "string", description: "Credit ledger ID, code, or name", required: true },
      amount: { type: "number", description: "Voucher amount (> 0)", required: true },
      narration: { type: "string", description: "Voucher narration / memo" },
      reference_number: { type: "string", description: "Optional external ref #" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "accounting:post");
      const orgId = ctx.organization.organizationId;
      const voucherType = String(args.voucher_type ?? "JOURNAL").toUpperCase();
      const postingDate = String(args.posting_date ?? todayIso());
      const amount = roundMoney(String(args.amount ?? 0), 2);
      if (amount.lte(0)) throw new Error("Voucher amount must be greater than zero.");

      const drAcc = await resolveAccountByIdOrName(orgId, String(args.debit_account ?? ""));
      const crAcc = await resolveAccountByIdOrName(orgId, String(args.credit_account ?? ""));
      if (!drAcc) throw new Error(`Could not find debit ledger matching "${String(args.debit_account)}".`);
      if (!crAcc) throw new Error(`Could not find credit ledger matching "${String(args.credit_account)}".`);
      if (drAcc.id === crAcc.id) throw new Error("Debit and credit ledger accounts must be different.");

      await assertTenantOwnership(orgId, { accountIds: [drAcc.id, crAcc.id] });

      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(postingDate) });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Target accounting period is locked.");
      }

      const amtStr = amount.toFixed(2);
      const balanced = isEqualMoney(amtStr, amtStr);

      return {
        actionSummary: `Post ${voucherType} voucher for ${ctx.organization.baseCurrencyCode} ${amtStr}: Dr ${drAcc.name} / Cr ${crAcc.name}`,
        headline: `Double-Entry ${voucherType} Voucher Preview`,
        warnings,
        drCrLines: [
          { accountCode: drAcc.code, accountName: drAcc.name, debit: amtStr, credit: "0.00" },
          { accountCode: crAcc.code, accountName: crAcc.name, debit: "0.00", credit: amtStr },
        ],
        totals: { debit: amtStr, credit: amtStr, balanced },
        details: [
          { label: "Posting Date", value: postingDate },
          { label: "Currency", value: ctx.organization.baseCurrencyCode },
          { label: "Narration", value: String(args.narration ?? "Posted via PrimeBot") },
        ],
        resolvedArgs: {
          voucher_type: voucherType,
          posting_date: postingDate,
          debit_account_id: drAcc.id,
          credit_account_id: crAcc.id,
          amount: amtStr,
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
      const drId = String(args.debit_account_id);
      const crId = String(args.credit_account_id);
      await assertTenantOwnership(orgId, { accountIds: [drId, crId] });
      const amt = toDbDecimal(String(args.amount));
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
          lines: [
            { accountId: drId, debitAmount: amt, creditAmount: "0.0000" },
            { accountId: crId, debitAmount: "0.0000", creditAmount: amt },
          ],
        },
        ctx.session.userId
      );
      return {
        summary: `Posted ${voucher.voucherType} voucher ${voucher.voucherNumber} (${voucher.status}) for ${ctx.organization.baseCurrencyCode} ${toMoneyString(voucher.totalBaseDebit)}.`,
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
    description: "Stage and post a tax-compliant Sales Invoice with automatic balanced AR/Revenue/Output-Tax double-entry voucher.",
    kind: "WRITE",
    requiredPermission: "sales:write",
    parameters: {
      customer: { type: "string", description: "Customer ID, code, or name", required: true },
      description: { type: "string", description: "Line item description", required: true },
      quantity: { type: "number", description: "Quantity (default 1)" },
      unit_price: { type: "number", description: "Unit price", required: true },
      tax_rate_pct: { type: "number", description: "Tax rate % (e.g. 18, 0)" },
      invoice_date: { type: "string", description: "YYYY-MM-DD (default today)" },
      due_days: { type: "number", description: "Payment terms in days (default 30)" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "sales:write");
      const orgId = ctx.organization.organizationId;
      const customer = await resolvePartyByIdOrName(orgId, String(args.customer ?? ""));
      if (!customer) throw new Error(`Customer "${String(args.customer)}" not found in ${ctx.organization.name}.`);
      const defaults = await resolveDefaultAccounts(orgId);
      if (!defaults.receivable || !defaults.revenue || !defaults.outputTax) {
        throw new Error("Default Receivable, Revenue, or Output Tax ledgers are missing in COA.");
      }

      const qty = d(String(args.quantity ?? 1));
      const price = d(String(args.unit_price ?? 0));
      const taxPct = d(String(args.tax_rate_pct ?? 18));
      const subtotal = roundMoney(mulMoney(qty, price, 4), 2);
      const taxTotal = roundMoney(subtotal.times(taxPct).dividedBy(100), 2);
      const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
      if (grandTotal.lte(0)) throw new Error("Invoice total must be greater than zero.");

      const invoiceDate = String(args.invoice_date ?? todayIso());
      const dueDate = addDaysIso(invoiceDate, Number(args.due_days ?? 30));

      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(invoiceDate) });
      } catch (e) {
        periodLockOk = false;
        warnings.push(e instanceof Error ? e.message : "Period locked.");
      }

      const drCrLines = [
        {
          accountCode: defaults.receivable.code,
          accountName: `${defaults.receivable.name} (${customer.name})`,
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
        actionSummary: `Post Sales Invoice to ${customer.name} for ${ctx.organization.baseCurrencyCode} ${grandTotal.toFixed(2)}`,
        headline: `Sales Invoice Preview — ${customer.name}`,
        warnings,
        drCrLines,
        totals: { debit: grandTotal.toFixed(2), credit: grandTotal.toFixed(2), balanced: true },
        details: [
          { label: "Customer", value: `${customer.name} (${customer.code})` },
          { label: "Invoice / Due Date", value: `${invoiceDate} → ${dueDate}` },
          { label: "Line", value: `${String(args.description ?? "Services")} × ${qty.toFixed(2)} @ ${price.toFixed(2)} (+${taxPct.toFixed(1)}% tax)` },
          { label: "Subtotal / Tax / Total", value: `${subtotal.toFixed(2)} + ${taxTotal.toFixed(2)} = ${grandTotal.toFixed(2)}` },
        ],
        resolvedArgs: {
          customer_id: customer.id,
          invoice_date: invoiceDate,
          due_date: dueDate,
          receivable_account_id: defaults.receivable.id,
          revenue_account_id: defaults.revenue.id,
          output_tax_account_id: defaults.outputTax.id,
          description: String(args.description ?? "Professional Services"),
          quantity: qty.toFixed(2),
          unit_price: price.toFixed(2),
          tax_rate_pct: taxPct.toFixed(2),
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
        partyId: String(args.customer_id),
        accountIds: [
          String(args.receivable_account_id),
          String(args.revenue_account_id),
          String(args.output_tax_account_id),
        ],
      });
      const res = await createAndPostSalesInvoice({
        organizationId: orgId,
        customerId: String(args.customer_id),
        invoiceDate: String(args.invoice_date),
        dueDate: String(args.due_date),
        currencyCode: ctx.organization.baseCurrencyCode,
        exchangeRate: "1",
        receivableAccountId: String(args.receivable_account_id),
        revenueAccountId: String(args.revenue_account_id),
        outputTaxAccountId: String(args.output_tax_account_id),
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
        summary: `Posted Sales Invoice ${res.invoiceNumber} for ${ctx.organization.baseCurrencyCode} ${toMoneyString(res.grandTotal)}${res.voucher ? ` (Voucher ${res.voucher.voucherNumber})` : ""}.`,
        data: { invoice: res, voucher: res.voucher },
        resultHref: "/sales/invoices",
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
    description: "Stage and post a Vendor Bill with Expense/Input-Tax/AP double-entry preview.",
    kind: "WRITE",
    requiredPermission: "purchases:write",
    parameters: {
      vendor: { type: "string", description: "Vendor ID, code, or name", required: true },
      description: { type: "string", description: "Expense / purchase description", required: true },
      quantity: { type: "number", description: "Quantity (default 1)" },
      unit_price: { type: "number", description: "Unit price", required: true },
      tax_rate_pct: { type: "number", description: "Tax rate % (default 18)" },
      vendor_invoice_ref: { type: "string", description: "Vendor's invoice number" },
      bill_date: { type: "string", description: "YYYY-MM-DD" },
    },
    async dryRun(args, ctx): Promise<ToolDryRunPreview> {
      const rbac = checkRbac(ctx, "purchases:write");
      const orgId = ctx.organization.organizationId;
      const vendor = await resolvePartyByIdOrName(orgId, String(args.vendor ?? ""));
      if (!vendor) throw new Error(`Vendor "${String(args.vendor)}" not found.`);
      const defaults = await resolveDefaultAccounts(orgId);
      if (!defaults.expense || !defaults.inputTax || !defaults.payable) {
        throw new Error("Default Expense, Input Tax, or Payable ledgers are missing.");
      }

      const qty = d(String(args.quantity ?? 1));
      const price = d(String(args.unit_price ?? 0));
      const taxPct = d(String(args.tax_rate_pct ?? 18));
      if (qty.lte(0) || price.lte(0) || taxPct.lt(0)) {
        throw new Error("Bill quantity and unit price must be greater than zero, and tax rate cannot be negative.");
      }
      const subtotal = roundMoney(mulMoney(qty, price, 4), 2);
      const taxTotal = roundMoney(subtotal.times(taxPct).dividedBy(100), 2);
      const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
      if (grandTotal.lte(0)) throw new Error("Vendor bill grand total must be greater than zero.");
      const billDate = String(args.bill_date ?? todayIso());
      const dueDate = addDaysIso(billDate, 30);

      let periodLockOk = true;
      const warnings: string[] = [];
      try {
        await assertNotLocked({ organizationId: orgId, postingDate: new Date(billDate) });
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
      drCrLines.push({
        accountCode: defaults.payable.code,
        accountName: `${defaults.payable.name} (${vendor.name})`,
        debit: "0.00",
        credit: grandTotal.toFixed(2),
      });

      return {
        actionSummary: `Post Vendor Bill from ${vendor.name} for ${ctx.organization.baseCurrencyCode} ${grandTotal.toFixed(2)}`,
        headline: `Vendor Bill Preview — ${vendor.name}`,
        warnings,
        drCrLines,
        totals: { debit: grandTotal.toFixed(2), credit: grandTotal.toFixed(2), balanced: true },
        details: [
          { label: "Vendor", value: vendor.name },
          { label: "Vendor Ref #", value: String(args.vendor_invoice_ref ?? "—") },
          { label: "Bill / Due Date", value: `${billDate} → ${dueDate}` },
        ],
        resolvedArgs: {
          vendor_id: vendor.id,
          vendor_invoice_ref: args.vendor_invoice_ref ? String(args.vendor_invoice_ref) : undefined,
          bill_date: billDate,
          due_date: dueDate,
          expense_account_id: defaults.expense.id,
          input_tax_account_id: defaults.inputTax.id,
          payable_account_id: defaults.payable.id,
          description: String(args.description),
          quantity: qty.toFixed(2),
          unit_price: price.toFixed(2),
          tax_rate_pct: taxPct.toFixed(2),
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
        partyId: String(args.vendor_id),
        accountIds: [
          String(args.expense_account_id),
          String(args.input_tax_account_id),
          String(args.payable_account_id),
        ],
      });
      const res = await createAndPostVendorBill({
        organizationId: orgId,
        vendorId: String(args.vendor_id),
        vendorInvoiceRef: args.vendor_invoice_ref ? String(args.vendor_invoice_ref) : undefined,
        billDate: String(args.bill_date),
        dueDate: String(args.due_date),
        currencyCode: ctx.organization.baseCurrencyCode,
        exchangeRate: "1",
        expenseAccountId: String(args.expense_account_id),
        inputTaxAccountId: String(args.input_tax_account_id),
        payableAccountId: String(args.payable_account_id),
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
        summary: `Posted Vendor Bill ${res.billNumber} for ${ctx.organization.baseCurrencyCode} ${toMoneyString(res.grandTotal)}.`,
        data: { bill: res, voucher: res.voucher },
        resultHref: "/purchases/bills",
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
];
