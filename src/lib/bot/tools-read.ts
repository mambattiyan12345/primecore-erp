import { prisma } from "@/lib/db";
import { getFinancialStatements } from "@/lib/accounting/financial-reports";
import { buildSuiteReport } from "@/lib/erp/reports-suite-service";
import { getCostCentreSummary } from "@/lib/accounting/cost-centre";
import { getBudgetVarianceReport } from "@/lib/accounting/budget-engine";
import { buildGstr2bImsComparison } from "@/lib/erp/compliance-export";
import { generateCfoExecutiveBrief } from "@/lib/bot/analytics-advisor";
import { evaluateCompanyMatch } from "@/lib/bot/company-guard";
import { inspectUploadedData } from "@/lib/bot/ingestion";
import {
  evaluateAccountingAdvisory,
  type AdvisoryContext,
  type AdvisoryEvaluationInput,
} from "@/lib/accounting/advisor-engine";
import { evaluateMsme43BhCompliance } from "@/lib/tax/india-gst";
import { computeWeightedDealForecast } from "@/lib/suites/sales-suite-service";
import { d, formatCurrency, sumMoney, toMoneyString } from "@/lib/decimal";
import type { ErpToolDefinition, ExportColumn, ExportDataset, GenerativeBlock } from "@/lib/bot/types";

function makeTableAndExportBlocks(params: {
  title: string;
  subtitle?: string;
  companyName: string;
  companyTaxId?: string | null;
  fiscalYear?: string;
  currencyCode: string;
  columns: ExportColumn[];
  rows: Array<Record<string, unknown>>;
  kpis?: Array<{ label: string; value: string; tone?: "default" | "success" | "warning" | "destructive" }>;
}): GenerativeBlock[] {
  const dataset: ExportDataset = {
    title: params.title,
    subtitle: params.subtitle,
    companyName: params.companyName,
    companyTaxId: params.companyTaxId,
    fiscalYear: params.fiscalYear,
    currencyCode: params.currencyCode,
    generatedAt: new Date().toISOString(),
    kpis: params.kpis,
    sheets: [
      {
        name: params.title.slice(0, 31),
        columns: params.columns,
        rows: params.rows,
      },
    ],
  };

  const blocks: GenerativeBlock[] = [];
  if (params.kpis && params.kpis.length > 0) {
    blocks.push({ type: "kpi_grid", title: params.title, items: params.kpis });
  }
  blocks.push({
    type: "data_table",
    title: params.title,
    subtitle: params.subtitle,
    currencyCode: params.currencyCode,
    columns: params.columns,
    rows: params.rows.slice(0, 100),
    totalRowCount: params.rows.length,
  });
  blocks.push({
    type: "export_bar",
    label: `Export ${params.title}`,
    dataset,
  });
  return blocks;
}

export const READ_TOOLS: ErpToolDefinition[] = [
  // 1. MULTI-COMPANY, FISCAL YEARS, USERS, GOVERNANCE & SEARCH
  {
    name: "list_companies",
    domain: "company",
    description: "List all companies/organizations the current user belongs to, including GSTIN, PAN, EIN, VAT, currency, tax regime, and role.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const rows = ctx.companies.map((c) => ({
        organization_id: c.organizationId,
        name: c.name,
        legal_name: c.legalName ?? c.name,
        currency: c.baseCurrencyCode,
        tax_regime: c.activeTaxRegime,
        tax_id: c.gstin ?? c.vatNumber ?? c.ein ?? c.pan ?? "—",
        role: c.role,
        active: c.isCurrent ? "ACTIVE" : "—",
      }));
      return {
        summary: `You have access to ${rows.length} company workspace(s). Active company: ${ctx.organization.name} (${ctx.organization.baseCurrencyCode}).`,
        data: { companies: ctx.companies, activeOrganizationId: ctx.organization.organizationId },
        blocks: makeTableAndExportBlocks({
          title: "Accessible Companies",
          subtitle: `Active workspace: ${ctx.organization.name}`,
          companyName: ctx.organization.name,
          companyTaxId: ctx.organization.gstin ?? ctx.organization.vatNumber ?? ctx.organization.ein,
          fiscalYear: ctx.fiscalYearCode,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "name", label: "Company" },
            { key: "currency", label: "Currency" },
            { key: "tax_regime", label: "Tax Regime" },
            { key: "tax_id", label: "Tax ID" },
            { key: "role", label: "Role" },
            { key: "active", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "match_company_identity",
    domain: "company",
    description: "Verify which company a text snippet, invoice, or dataset belongs to by matching GSTIN, PAN, EIN, VAT, legal name, and currency.",
    kind: "READ",
    parameters: {
      input_text: { type: "string", description: "Text or document header containing company signals", required: true },
    },
    async executeRead(args, ctx) {
      const inputText = String(args.input_text ?? "");
      const match = evaluateCompanyMatch({
        text: inputText,
        companies: ctx.companies,
        activeOrganizationId: ctx.organization.organizationId,
      });
      return {
        summary: match.reasons.join(" "),
        data: { match },
        blocks: match.requiresConfirmation
          ? [{ type: "company_confirm", match, originalPrompt: inputText }]
          : undefined,
      };
    },
  },
  {
    name: "list_fiscal_years",
    domain: "company",
    description: "List fiscal years and accounting periods with OPEN / SOFT_LOCKED / CLOSED status for the active company.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const fys = await prisma.fiscalYear.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { periods: { orderBy: { periodIndex: "asc" } } },
        orderBy: { startDate: "desc" },
      });
      const rows = fys.flatMap((fy) =>
        fy.periods.map((p) => ({
          fiscal_year: fy.code,
          period: p.name,
          start_date: p.startDate.toISOString().slice(0, 10),
          end_date: p.endDate.toISOString().slice(0, 10),
          status: p.status,
        }))
      );
      return {
        summary: `Found ${fys.length} fiscal year(s) with ${rows.length} accounting period(s).`,
        data: { fiscalYears: fys },
        blocks: makeTableAndExportBlocks({
          title: "Fiscal Years & Accounting Periods",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          fiscalYear: ctx.fiscalYearCode,
          columns: [
            { key: "fiscal_year", label: "Fiscal Year" },
            { key: "period", label: "Period" },
            { key: "start_date", label: "Start" },
            { key: "end_date", label: "End" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_users_and_roles",
    domain: "governance",
    description: "List users and RBAC roles in the active company.",
    kind: "READ",
    requiredPermission: "audit:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const users = await prisma.user.findMany({
        where: { organizationId: ctx.organization.organizationId },
        select: { id: true, fullName: true, email: true, role: true, isActive: true, lastLoginAt: true },
        orderBy: { createdAt: "asc" },
      });
      const rows = users.map((u) => ({
        name: u.fullName,
        email: u.email,
        role: u.role,
        status: u.isActive ? "ACTIVE" : "INACTIVE",
        last_login: u.lastLoginAt ? u.lastLoginAt.toISOString().slice(0, 10) : "Never",
      }));
      return {
        summary: `${rows.length} user(s) configured in ${ctx.organization.name}.`,
        data: { users },
        blocks: makeTableAndExportBlocks({
          title: "Users & RBAC Directory",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "name", label: "Full Name" },
            { key: "email", label: "Email" },
            { key: "role", label: "Role" },
            { key: "status", label: "Status" },
            { key: "last_login", label: "Last Login" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_approvals",
    domain: "governance",
    description: "List pending and recent approval requests across vouchers, bills, and workflows.",
    kind: "READ",
    requiredPermission: "audit:read",
    parameters: {
      status: { type: "string", description: "Optional filter: PENDING, APPROVED, REJECTED" },
    },
    async executeRead(args, ctx) {
      const statusFilter = typeof args.status === "string" ? args.status.toUpperCase() : undefined;
      const requests = await prisma.approvalRequest.findMany({
        where: {
          organizationId: ctx.organization.organizationId,
          ...(statusFilter ? { status: statusFilter as never } : {}),
        },
        include: { workflow: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      const rows = requests.map((r) => ({
        id: r.id,
        workflow: r.workflow.name,
        entity: `${r.entityType} (${r.entityId.slice(0, 8)})`,
        amount: toMoneyString(r.amount),
        status: r.status,
        step: r.currentStep,
        created_at: r.createdAt.toISOString().slice(0, 10),
      }));
      return {
        summary: `Found ${rows.length} approval request(s)${statusFilter ? ` with status ${statusFilter}` : ""}.`,
        data: { requests },
        blocks: makeTableAndExportBlocks({
          title: "Approval Requests",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "workflow", label: "Workflow" },
            { key: "entity", label: "Entity" },
            { key: "amount", label: "Amount", align: "right", format: "currency" },
            { key: "status", label: "Status" },
            { key: "created_at", label: "Created" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_record_locks",
    domain: "governance",
    description: "List active period, document, and module locks in the active company.",
    kind: "READ",
    requiredPermission: "audit:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const locks = await prisma.recordLock.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { period: { select: { name: true } }, lockedBy: { select: { fullName: true } } },
        orderBy: { lockedAt: "desc" },
        take: 50,
      });
      const rows = locks.map((l) => ({
        id: l.id,
        scope: l.scopeType,
        target: l.period?.name ?? l.entityType ?? l.moduleKey ?? "—",
        reason: l.reason,
        locked_by: l.lockedBy.fullName,
        active: l.isActive ? "LOCKED" : "RELEASED",
      }));
      return {
        summary: `${locks.filter((l) => l.isActive).length} active lock(s) out of ${locks.length} total lock records.`,
        data: { locks },
        blocks: makeTableAndExportBlocks({
          title: "Period & Document Locks",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "scope", label: "Scope" },
            { key: "target", label: "Target" },
            { key: "reason", label: "Reason" },
            { key: "locked_by", label: "Locked By" },
            { key: "active", label: "State" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "query_edit_logs",
    domain: "governance",
    description: "Query the permanent MCA Edit Log audit trail by entity type or recent changes.",
    kind: "READ",
    requiredPermission: "audit:read",
    parameters: {
      entity_type: { type: "string", description: "Optional entity type filter (e.g. Voucher, SalesInvoice, VendorBill)" },
      limit: { type: "number", description: "Maximum number of rows (default 30)" },
    },
    async executeRead(args, ctx) {
      const limit = Math.min(100, Math.max(1, Number(args.limit ?? 30)));
      const logs = await prisma.editLog.findMany({
        where: {
          organizationId: ctx.organization.organizationId,
          ...(typeof args.entity_type === "string" && args.entity_type
            ? { entityType: { contains: args.entity_type, mode: "insensitive" } }
            : {}),
        },
        include: { actor: { select: { fullName: true } } },
        orderBy: { createdAt: "desc" },
        take: limit,
      });
      const rows = logs.map((l) => ({
        timestamp: l.createdAt.toISOString().slice(0, 19).replace("T", " "),
        entity: l.entityType,
        action: l.action,
        version: l.version,
        actor: l.actor?.fullName ?? "System",
        reason: l.reason ?? "—",
      }));
      return {
        summary: `Retrieved ${rows.length} MCA Edit Log entries for ${ctx.organization.name}.`,
        data: { logs },
        blocks: makeTableAndExportBlocks({
          title: "MCA Audit Edit Log",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "timestamp", label: "Timestamp (UTC)" },
            { key: "entity", label: "Entity" },
            { key: "action", label: "Action" },
            { key: "version", label: "Ver", align: "right", format: "number" },
            { key: "actor", label: "Actor" },
            { key: "reason", label: "Reason" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_numbering_series",
    domain: "governance",
    description: "List voucher and document numbering series for the active company.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const series = await prisma.numberingSeries.findMany({
        where: { organizationId: ctx.organization.organizationId },
        orderBy: { documentType: "asc" },
      });
      const rows = series.map((s) => ({
        document_type: s.documentType,
        prefix: s.prefix,
        next_number: s.nextNumber,
        padding: s.padding,
      }));
      return {
        summary: `Found ${rows.length} numbering series configured.`,
        data: { series },
        blocks: makeTableAndExportBlocks({
          title: "Document Numbering Series",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "document_type", label: "Document Type" },
            { key: "prefix", label: "Prefix" },
            { key: "next_number", label: "Next #", align: "right", format: "number" },
            { key: "padding", label: "Padding", align: "right", format: "number" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "global_erp_search",
    domain: "company",
    description: "Search across ledgers, parties, items, invoices, bills, vouchers, and people in the active company.",
    kind: "READ",
    parameters: {
      query: { type: "string", description: "Search keyword", required: true },
    },
    async executeRead(args, ctx) {
      const q = String(args.query ?? "").trim();
      const orgId = ctx.organization.organizationId;
      const [ledgers, parties, items, vouchers, invoices, bills] = await Promise.all([
        prisma.ledgerAccount.findMany({
          where: { organizationId: orgId, OR: [{ name: { contains: q, mode: "insensitive" } }, { code: { contains: q, mode: "insensitive" } }] },
          take: 8,
        }),
        prisma.party.findMany({
          where: { organizationId: orgId, OR: [{ name: { contains: q, mode: "insensitive" } }, { code: { contains: q, mode: "insensitive" } }] },
          take: 8,
        }),
        prisma.item.findMany({
          where: { organizationId: orgId, OR: [{ name: { contains: q, mode: "insensitive" } }, { sku: { contains: q, mode: "insensitive" } }] },
          take: 8,
        }),
        prisma.voucher.findMany({
          where: { organizationId: orgId, OR: [{ voucherNumber: { contains: q, mode: "insensitive" } }, { narration: { contains: q, mode: "insensitive" } }] },
          take: 8,
        }),
        prisma.salesInvoice.findMany({
          where: { organizationId: orgId, invoiceNumber: { contains: q, mode: "insensitive" } },
          take: 8,
        }),
        prisma.vendorBill.findMany({
          where: { organizationId: orgId, billNumber: { contains: q, mode: "insensitive" } },
          take: 8,
        }),
      ]);

      const rows = [
        ...ledgers.map((l) => ({ type: "Ledger", code: l.code, title: l.name, detail: l.currencyCode })),
        ...parties.map((p) => ({ type: p.partyType, code: p.code, title: p.name, detail: p.taxId ?? p.email ?? "—" })),
        ...items.map((i) => ({ type: "Item", code: i.sku, title: i.name, detail: toMoneyString(i.sellingPrice) })),
        ...vouchers.map((v) => ({ type: `Voucher (${v.voucherType})`, code: v.voucherNumber, title: v.narration ?? v.voucherType, detail: toMoneyString(v.totalBaseDebit) })),
        ...invoices.map((i) => ({ type: "Sales Invoice", code: i.invoiceNumber, title: i.status, detail: toMoneyString(i.grandTotal) })),
        ...bills.map((b) => ({ type: "Vendor Bill", code: b.billNumber, title: b.status, detail: toMoneyString(b.grandTotal) })),
      ];

      return {
        summary: `Global ERP search for "${q}" returned ${rows.length} match(es) in ${ctx.organization.name}.`,
        data: { query: q, count: rows.length, results: rows },
        blocks: makeTableAndExportBlocks({
          title: `Search Results: "${q}"`,
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "type", label: "Type" },
            { key: "code", label: "Code / Number" },
            { key: "title", label: "Name / Description" },
            { key: "detail", label: "Details", align: "right" },
          ],
          rows,
        }),
      };
    },
  },

  // 2. ACCOUNTING & BANKING
  {
    name: "get_chart_of_accounts",
    domain: "accounting",
    description: "List Chart of Accounts groups and ledgers with opening balances and Schedule III codes.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {
      nature: { type: "string", description: "Optional filter: ASSET, LIABILITY, EQUITY, INCOME, EXPENSE" },
      search: { type: "string", description: "Optional search string" },
    },
    async executeRead(args, ctx) {
      const nature = typeof args.nature === "string" && args.nature ? args.nature.toUpperCase() : undefined;
      const search = typeof args.search === "string" ? args.search.trim() : "";
      const accounts = await prisma.ledgerAccount.findMany({
        where: {
          organizationId: ctx.organization.organizationId,
          ...(nature ? { group: { nature: nature as never } } : {}),
          ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { code: { contains: search, mode: "insensitive" } }] } : {}),
        },
        include: { group: true },
        orderBy: { code: "asc" },
        take: 150,
      });
      const rows = accounts.map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        group: a.group.name,
        nature: a.group.nature,
        currency: a.currencyCode,
        opening_balance: `${toMoneyString(a.openingBalance)} ${a.openingSide}`,
      }));
      return {
        summary: `Found ${rows.length} ledger account(s) in ${ctx.organization.name}.`,
        data: { accounts: rows },
        blocks: makeTableAndExportBlocks({
          title: "Chart of Accounts",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Ledger Name" },
            { key: "group", label: "Account Group" },
            { key: "nature", label: "Nature" },
            { key: "opening_balance", label: "Opening", align: "right" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_vouchers",
    domain: "accounting",
    description: "List Day Book vouchers with filter by voucher type or status.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {
      voucher_type: { type: "string", description: "Optional VoucherType filter (JOURNAL, PAYMENT, RECEIPT, SALES, PURCHASE, etc.)" },
      limit: { type: "number", description: "Max rows (default 30)" },
    },
    async executeRead(args, ctx) {
      const limit = Math.min(100, Math.max(1, Number(args.limit ?? 30)));
      const vType = typeof args.voucher_type === "string" && args.voucher_type ? args.voucher_type.toUpperCase() : undefined;
      const vouchers = await prisma.voucher.findMany({
        where: {
          organizationId: ctx.organization.organizationId,
          ...(vType ? { voucherType: vType as never } : {}),
        },
        orderBy: { postingDate: "desc" },
        take: limit,
      });
      const rows = vouchers.map((v) => ({
        voucher_number: v.voucherNumber,
        date: v.postingDate.toISOString().slice(0, 10),
        type: v.voucherType,
        status: v.status,
        amount: toMoneyString(v.totalBaseDebit),
        narration: v.narration ?? "—",
      }));
      return {
        summary: `Retrieved ${rows.length} voucher(s) from the Day Book.`,
        data: { vouchers: rows },
        blocks: makeTableAndExportBlocks({
          title: "Day Book Vouchers",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "voucher_number", label: "Voucher #" },
            { key: "date", label: "Date" },
            { key: "type", label: "Type" },
            { key: "status", label: "Status" },
            { key: "amount", label: "Base Amount", align: "right", format: "currency" },
            { key: "narration", label: "Narration" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_cost_centres",
    domain: "accounting",
    description: "List cost centres and cost-centre allocation summary.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const summary = await getCostCentreSummary(ctx.organization.organizationId);
      const rows = summary.map((c) => ({
        code: c.code,
        name: c.name,
        category: c.categoryName,
        debit: c.totalDebit,
        credit: c.totalCredit,
        net: c.netBalance,
      }));
      return {
        summary: `Found ${rows.length} cost centre(s).`,
        data: { costCentres: rows },
        blocks: makeTableAndExportBlocks({
          title: "Cost Centres Summary",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Cost Centre" },
            { key: "category", label: "Category" },
            { key: "debit", label: "Total Dr", align: "right", format: "currency" },
            { key: "credit", label: "Total Cr", align: "right", format: "currency" },
            { key: "net", label: "Net", align: "right", format: "currency" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_budgets",
    domain: "accounting",
    description: "List budgets and budget-vs-actual variance analysis.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const budgets = await prisma.budget.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { fiscalYear: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      });
      if (budgets.length === 0) {
        return { summary: "No budgets have been configured yet for this company.", data: { budgets: [] } };
      }
      const variance = await getBudgetVarianceReport({
        organizationId: ctx.organization.organizationId,
        budgetId: budgets[0].id,
      });
      const rows = variance.rows.map((l) => ({
        account: `${l.accountCode} ${l.accountName}`,
        cost_centre: l.costCentreName ?? "All",
        budgeted: l.budgetedAmount,
        actual: l.actualAmount,
        variance: l.varianceAmount,
        utilization_pct: `${l.utilizationPercent}%`,
      }));
      return {
        summary: `Loaded budget "${budgets[0].name}" (${budgets[0].fiscalYear.code}) with ${rows.length} variance line(s).`,
        data: { budgets, variance },
        blocks: makeTableAndExportBlocks({
          title: `Budget vs Actual: ${budgets[0].name}`,
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "account", label: "Account" },
            { key: "cost_centre", label: "Cost Centre" },
            { key: "budgeted", label: "Budgeted", align: "right", format: "currency" },
            { key: "actual", label: "Actual", align: "right", format: "currency" },
            { key: "variance", label: "Variance", align: "right", format: "currency" },
            { key: "utilization_pct", label: "Util %", align: "right" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_fixed_assets",
    domain: "accounting",
    description: "List fixed assets, acquisition cost, accumulated depreciation, and net book value.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const assets = await prisma.fixedAsset.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { category: true },
        orderBy: { acquisitionDate: "desc" },
      });
      const rows = assets.map((a) => ({
        code: a.assetCode,
        name: a.name,
        category: a.category.name,
        cost: toMoneyString(a.acquisitionCost),
        accum_dep: toMoneyString(a.accumulatedDepr),
        nbv: toMoneyString(d(a.acquisitionCost.toString()).minus(d(a.accumulatedDepr.toString()))),
        status: a.status,
      }));
      return {
        summary: `Found ${rows.length} fixed asset(s).`,
        data: { assets: rows },
        blocks: makeTableAndExportBlocks({
          title: "Fixed Assets Register",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Asset Code" },
            { key: "name", label: "Asset Name" },
            { key: "category", label: "Category" },
            { key: "cost", label: "Cost", align: "right", format: "currency" },
            { key: "accum_dep", label: "Accum. Dep", align: "right", format: "currency" },
            { key: "nbv", label: "Net Book Value", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "get_bank_reconciliation_status",
    domain: "banking",
    description: "List bank accounts, recent imported statements, and unreconciled lines.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const [accounts, imports] = await Promise.all([
        prisma.bankAccount.findMany({
          where: { organizationId: ctx.organization.organizationId },
          include: { ledgerAccount: { select: { code: true, name: true } } },
        }),
        prisma.bankStatementImport.findMany({
          where: { organizationId: ctx.organization.organizationId },
          include: { lines: true },
          orderBy: { importedAt: "desc" },
          take: 10,
        }),
      ]);
      const rows = accounts.map((a) => {
        const relLines = imports.filter((im) => im.bankAccountId === a.id).flatMap((im) => im.lines);
        const unmatched = relLines.filter((l) => l.matchStatus === "UNMATCHED").length;
        return {
          bank_name: a.bankName,
          account_name: a.ledgerAccount.name,
          account_no: a.accountNumberMasked,
          ledger: `${a.ledgerAccount.code} ${a.ledgerAccount.name}`,
          currency: a.currencyCode,
          unmatched_lines: unmatched,
        };
      });
      return {
        summary: `Found ${accounts.length} bank account(s) and ${imports.length} recent bank statement import(s).`,
        data: { accounts: rows },
        blocks: makeTableAndExportBlocks({
          title: "Bank Accounts & Reconciliation Status",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "bank_name", label: "Bank" },
            { key: "account_name", label: "Account" },
            { key: "account_no", label: "Number" },
            { key: "ledger", label: "Linked Ledger" },
            { key: "unmatched_lines", label: "Unmatched", align: "right", format: "number" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_cheques",
    domain: "banking",
    description: "List issued and received cheques in the cheque register.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const cheques = await prisma.chequeRegister.findMany({
        where: { organizationId: ctx.organization.organizationId },
        orderBy: { chequeDate: "desc" },
        take: 50,
      });
      const rows = cheques.map((c) => ({
        cheque_no: c.chequeNumber,
        date: c.chequeDate.toISOString().slice(0, 10),
        payee: c.payee,
        amount: toMoneyString(c.amount),
        status: c.status,
      }));
      return {
        summary: `Found ${rows.length} cheque register record(s).`,
        data: { cheques: rows },
        blocks: makeTableAndExportBlocks({
          title: "Cheque Register",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "cheque_no", label: "Cheque #" },
            { key: "date", label: "Date" },
            { key: "payee", label: "Payee" },
            { key: "amount", label: "Amount", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },

  // 3. SALES & O2C
  {
    name: "list_parties",
    domain: "sales",
    description: "List customers and/or vendors with tax IDs, credit limits, and currencies.",
    kind: "READ",
    requiredPermission: "sales:read",
    parameters: {
      party_type: { type: "string", description: "Optional: CUSTOMER, VENDOR, BOTH" },
      search: { type: "string", description: "Optional search by name or code" },
    },
    async executeRead(args, ctx) {
      const partyType = typeof args.party_type === "string" && args.party_type ? args.party_type.toUpperCase() : undefined;
      const search = typeof args.search === "string" ? args.search.trim() : "";
      const parties = await prisma.party.findMany({
        where: {
          organizationId: ctx.organization.organizationId,
          ...(partyType ? { partyType: partyType as never } : {}),
          ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { code: { contains: search, mode: "insensitive" } }] } : {}),
        },
        orderBy: { name: "asc" },
        take: 100,
      });
      const rows = parties.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        type: p.partyType,
        tax_id: p.taxId ?? "—",
        email: p.email ?? "—",
        currency: p.currencyCode,
        credit_limit: toMoneyString(p.creditLimit),
      }));
      return {
        summary: `Found ${rows.length} party master(s).`,
        data: { parties: rows },
        blocks: makeTableAndExportBlocks({
          title: "Customers & Vendors",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Party Name" },
            { key: "type", label: "Type" },
            { key: "tax_id", label: "Tax ID" },
            { key: "currency", label: "Currency" },
            { key: "credit_limit", label: "Credit Limit", align: "right", format: "currency" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_sales_documents",
    domain: "sales",
    description: "List sales invoices, quotes, orders, or credit notes with balance due and status.",
    kind: "READ",
    requiredPermission: "sales:read",
    parameters: {
      doc_kind: { type: "string", description: "INVOICES (default), QUOTES, ORDERS, CREDIT_NOTES" },
      overdue_only: { type: "boolean", description: "If true, filter to overdue open invoices" },
    },
    async executeRead(args, ctx) {
      const kind = String(args.doc_kind ?? "INVOICES").toUpperCase();
      const orgId = ctx.organization.organizationId;

      if (kind === "QUOTES") {
        const quotes = await prisma.salesQuote.findMany({
          where: { organizationId: orgId },
          include: { customer: true },
          orderBy: { quoteDate: "desc" },
          take: 50,
        });
        const rows = quotes.map((q) => ({
          number: q.quoteNumber,
          customer: q.customer.name,
          date: q.quoteDate.toISOString().slice(0, 10),
          total: toMoneyString(q.grandTotal),
          status: q.status,
        }));
        return {
          summary: `Found ${rows.length} sales quote(s).`,
          data: { quotes: rows },
          blocks: makeTableAndExportBlocks({
            title: "Sales Quotes",
            companyName: ctx.organization.name,
            currencyCode: ctx.organization.baseCurrencyCode,
            columns: [
              { key: "number", label: "Quote #" },
              { key: "customer", label: "Customer" },
              { key: "date", label: "Date" },
              { key: "total", label: "Grand Total", align: "right", format: "currency" },
              { key: "status", label: "Status" },
            ],
            rows,
          }),
        };
      }

      if (kind === "ORDERS") {
        const orders = await prisma.salesOrder.findMany({
          where: { organizationId: orgId },
          include: { customer: true },
          orderBy: { orderDate: "desc" },
          take: 50,
        });
        const rows = orders.map((o) => ({
          number: o.orderNumber,
          customer: o.customer.name,
          date: o.orderDate.toISOString().slice(0, 10),
          total: toMoneyString(o.grandTotal),
          status: o.status,
        }));
        return {
          summary: `Found ${rows.length} sales order(s).`,
          data: { orders: rows },
          blocks: makeTableAndExportBlocks({
            title: "Sales Orders",
            companyName: ctx.organization.name,
            currencyCode: ctx.organization.baseCurrencyCode,
            columns: [
              { key: "number", label: "Order #" },
              { key: "customer", label: "Customer" },
              { key: "date", label: "Date" },
              { key: "total", label: "Grand Total", align: "right", format: "currency" },
              { key: "status", label: "Status" },
            ],
            rows,
          }),
        };
      }

      const overdueOnly = Boolean(args.overdue_only);
      const invoices = await prisma.salesInvoice.findMany({
        where: {
          organizationId: orgId,
          ...(overdueOnly
            ? { status: { in: ["POSTED", "PARTIAL"] }, dueDate: { lt: new Date() }, balanceDue: { gt: 0 } }
            : {}),
        },
        include: { customer: true },
        orderBy: { invoiceDate: "desc" },
        take: 60,
      });

      const totalBilled = invoices.reduce((s, i) => s.plus(d(i.grandTotal.toString())), d(0));
      const totalDue = invoices.reduce((s, i) => s.plus(d(i.balanceDue.toString())), d(0));

      const rows = invoices.map((i) => ({
        id: i.id,
        number: i.invoiceNumber,
        customer: i.customer.name,
        date: i.invoiceDate.toISOString().slice(0, 10),
        due_date: i.dueDate.toISOString().slice(0, 10),
        total: toMoneyString(i.grandTotal),
        balance_due: toMoneyString(i.balanceDue),
        status: i.status,
      }));

      return {
        summary: `Found ${rows.length}${overdueOnly ? " overdue" : ""} sales invoice(s). Total billed: ${formatCurrency(totalBilled, ctx.organization.baseCurrencyCode)}, Outstanding: ${formatCurrency(totalDue, ctx.organization.baseCurrencyCode)}.`,
        data: { invoices: rows, totalBilled: toMoneyString(totalBilled), totalDue: toMoneyString(totalDue) },
        blocks: makeTableAndExportBlocks({
          title: overdueOnly ? "Overdue Sales Invoices" : "Sales Invoices",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          kpis: [
            { label: "Invoices", value: String(rows.length) },
            { label: "Total Billed", value: formatCurrency(totalBilled, ctx.organization.baseCurrencyCode) },
            {
              label: "Balance Due",
              value: formatCurrency(totalDue, ctx.organization.baseCurrencyCode),
              tone: totalDue.gt(0) ? "warning" : "success",
            },
          ],
          columns: [
            { key: "number", label: "Invoice #" },
            { key: "customer", label: "Customer" },
            { key: "date", label: "Date" },
            { key: "due_date", label: "Due Date" },
            { key: "total", label: "Total", align: "right", format: "currency" },
            { key: "balance_due", label: "Due", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_subscriptions",
    domain: "sales",
    description: "List active customer subscriptions, MRR/ARR, and deferred revenue schedules.",
    kind: "READ",
    requiredPermission: "sales:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const subs = await prisma.customerSubscription.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { customer: true, plan: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      const rows = subs.map((s) => ({
        code: s.subscriptionNumber,
        customer: s.customer.name,
        plan: s.plan.name,
        interval: s.plan.billingInterval,
        price: toMoneyString(s.plan.price),
        status: s.status,
      }));
      return {
        summary: `Found ${rows.length} customer subscription(s).`,
        data: { subscriptions: rows },
        blocks: makeTableAndExportBlocks({
          title: "Subscriptions & Deferred Revenue",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Subscription" },
            { key: "customer", label: "Customer" },
            { key: "plan", label: "Plan" },
            { key: "interval", label: "Billing" },
            { key: "price", label: "Price", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "get_pos_summary",
    domain: "sales",
    description: "Summarize Retail POS shifts and recent POS counter sales.",
    kind: "READ",
    requiredPermission: "sales:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const [shifts, sales] = await Promise.all([
        prisma.posShift.findMany({
          where: { organizationId: ctx.organization.organizationId },
          include: { terminal: true },
          orderBy: { openedAt: "desc" },
          take: 15,
        }),
        prisma.posInvoice.findMany({
          where: { organizationId: ctx.organization.organizationId },
          orderBy: { saleDate: "desc" },
          take: 25,
        }),
      ]);
      const totalSales = sales.reduce((s, p) => s.plus(d(p.grandTotal.toString())), d(0));
      const rows = sales.map((p) => ({
        invoice: p.receiptNumber,
        date: p.saleDate.toISOString().slice(0, 10),
        total: toMoneyString(p.grandTotal),
        tax: toMoneyString(p.taxTotal),
      }));
      return {
        summary: `${shifts.length} POS shift(s) and ${sales.length} recent POS sale(s) totaling ${formatCurrency(totalSales, ctx.organization.baseCurrencyCode)}.`,
        data: { shiftsCount: shifts.length, salesCount: sales.length, totalSales: toMoneyString(totalSales) },
        blocks: makeTableAndExportBlocks({
          title: "Retail POS Sales Summary",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "invoice", label: "POS Receipt #" },
            { key: "date", label: "Date" },
            { key: "tax", label: "Tax", align: "right", format: "currency" },
            { key: "total", label: "Total", align: "right", format: "currency" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_sales_routes",
    domain: "sales",
    description: "List field sales routes and journey plans.",
    kind: "READ",
    requiredPermission: "sales:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const routes = await prisma.salesRoute.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { plans: { orderBy: { planDate: "desc" }, take: 3 } },
      });
      const rows = routes.map((r) => ({
        code: r.code,
        name: r.name,
        region: r.regionName,
        salesperson: r.salespersonName ?? "—",
        plans_count: r.plans.length,
      }));
      return {
        summary: `Found ${rows.length} field sales route(s).`,
        data: { routes: rows },
        blocks: makeTableAndExportBlocks({
          title: "Field Sales Routes",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Route" },
            { key: "region", label: "Region" },
            { key: "salesperson", label: "Salesperson" },
            { key: "plans_count", label: "Recent Plans", align: "right", format: "number" },
          ],
          rows,
        }),
      };
    },
  },

  // 4. PURCHASING, P2P & SPEND
  {
    name: "list_purchase_documents",
    domain: "purchases",
    description: "List vendor bills (with 3-way match status), purchase orders, GRNs, or RFQs.",
    kind: "READ",
    requiredPermission: "purchases:read",
    parameters: {
      doc_kind: { type: "string", description: "BILLS (default), POS, GRNS, RFQS" },
    },
    async executeRead(args, ctx) {
      const kind = String(args.doc_kind ?? "BILLS").toUpperCase();
      const orgId = ctx.organization.organizationId;

      if (kind === "POS") {
        const pos = await prisma.purchaseOrder.findMany({
          where: { organizationId: orgId },
          include: { vendor: true },
          orderBy: { orderDate: "desc" },
          take: 50,
        });
        const rows = pos.map((p) => ({
          number: p.poNumber,
          vendor: p.vendor.name,
          date: p.orderDate.toISOString().slice(0, 10),
          total: toMoneyString(p.grandTotal),
          status: p.status,
        }));
        return {
          summary: `Found ${rows.length} purchase order(s).`,
          data: { purchaseOrders: rows },
          blocks: makeTableAndExportBlocks({
            title: "Purchase Orders",
            companyName: ctx.organization.name,
            currencyCode: ctx.organization.baseCurrencyCode,
            columns: [
              { key: "number", label: "PO #" },
              { key: "vendor", label: "Vendor" },
              { key: "date", label: "Date" },
              { key: "total", label: "Grand Total", align: "right", format: "currency" },
              { key: "status", label: "Status" },
            ],
            rows,
          }),
        };
      }

      const bills = await prisma.vendorBill.findMany({
        where: { organizationId: orgId },
        include: { vendor: true },
        orderBy: { billDate: "desc" },
        take: 60,
      });
      const totalPayable = bills.reduce((s, b) => s.plus(d(b.balanceDue.toString())), d(0));
      const rows = bills.map((b) => ({
        id: b.id,
        number: b.billNumber,
        vendor: b.vendor.name,
        ref: b.vendorInvoiceRef ?? "—",
        due_date: b.dueDate.toISOString().slice(0, 10),
        total: toMoneyString(b.grandTotal),
        balance_due: toMoneyString(b.balanceDue),
        match_status: b.matchStatus,
        status: b.status,
      }));
      return {
        summary: `Found ${rows.length} vendor bill(s) with total payable ${formatCurrency(totalPayable, ctx.organization.baseCurrencyCode)}.`,
        data: { bills: rows, totalPayable: toMoneyString(totalPayable) },
        blocks: makeTableAndExportBlocks({
          title: "Vendor Bills & 3-Way Match",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          kpis: [
            { label: "Vendor Bills", value: String(rows.length) },
            { label: "Total Payable", value: formatCurrency(totalPayable, ctx.organization.baseCurrencyCode) },
          ],
          columns: [
            { key: "number", label: "Bill #" },
            { key: "vendor", label: "Vendor" },
            { key: "due_date", label: "Due Date" },
            { key: "total", label: "Total", align: "right", format: "currency" },
            { key: "balance_due", label: "Due", align: "right", format: "currency" },
            { key: "match_status", label: "3-Way Match" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_expense_claims",
    domain: "spend",
    description: "List employee expense claims, corporate cards, and travel trips.",
    kind: "READ",
    requiredPermission: "purchases:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const [claims, cards, trips] = await Promise.all([
        prisma.expenseClaim.findMany({
          where: { organizationId: ctx.organization.organizationId },
          include: { claimant: { select: { fullName: true } } },
          orderBy: { claimDate: "desc" },
          take: 40,
        }),
        prisma.corporateCard.count({ where: { organizationId: ctx.organization.organizationId } }),
        prisma.travelTrip.count({ where: { organizationId: ctx.organization.organizationId } }),
      ]);
      const rows = claims.map((c) => ({
        number: c.claimNumber,
        claimant: c.claimant.fullName,
        date: c.claimDate.toISOString().slice(0, 10),
        amount: toMoneyString(c.totalAmount),
        status: c.status,
      }));
      return {
        summary: `Found ${rows.length} expense claim(s), ${cards} corporate card(s), and ${trips} travel trip(s).`,
        data: { claims: rows, cards, trips },
        blocks: makeTableAndExportBlocks({
          title: "Expense Claims & Spend",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "number", label: "Claim #" },
            { key: "claimant", label: "Claimant" },
            { key: "date", label: "Date" },
            { key: "amount", label: "Amount", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },

  // 5. INVENTORY, WMS & QUALITY
  {
    name: "list_items_and_stock",
    domain: "wms",
    description: "List stock items/SKUs with current on-hand quantity, reorder points, and stock value.",
    kind: "READ",
    parameters: {
      low_stock_only: { type: "boolean", description: "If true, show only items below reorder point" },
    },
    async executeRead(args, ctx) {
      const [items, entries] = await Promise.all([
        prisma.item.findMany({
          where: { organizationId: ctx.organization.organizationId, isActive: true },
          include: { uom: true },
          orderBy: { sku: "asc" },
        }),
        prisma.stockLedgerEntry.findMany({
          where: { organizationId: ctx.organization.organizationId },
          select: { itemId: true, qtyDelta: true, totalValue: true },
        }),
      ]);

      const agg = new Map<string, { qty: ReturnType<typeof d>; value: ReturnType<typeof d> }>();
      for (const e of entries) {
        const cur = agg.get(e.itemId) ?? { qty: d(0), value: d(0) };
        cur.qty = cur.qty.plus(d(e.qtyDelta.toString()));
        cur.value = cur.value.plus(d(e.totalValue.toString()));
        agg.set(e.itemId, cur);
      }

      let rows = items.map((i) => {
        const st = agg.get(i.id) ?? { qty: d(0), value: d(0) };
        const reorder = d(i.reorderPoint.toString());
        return {
          id: i.id,
          sku: i.sku,
          name: i.name,
          type: i.itemType,
          uom: i.uom.code,
          on_hand: st.qty.toFixed(2),
          reorder_point: reorder.toFixed(2),
          stock_value: toMoneyString(st.value),
          selling_price: toMoneyString(i.sellingPrice),
          is_low: reorder.gt(0) && st.qty.lt(reorder),
        };
      });

      if (Boolean(args.low_stock_only)) {
        rows = rows.filter((r) => r.is_low);
      }

      const totalVal = rows.reduce((s, r) => s.plus(d(r.stock_value)), d(0));
      return {
        summary: `Found ${rows.length} stock item(s) with total valuation ${formatCurrency(totalVal, ctx.organization.baseCurrencyCode)}.`,
        data: { items: rows, totalStockValue: toMoneyString(totalVal) },
        blocks: makeTableAndExportBlocks({
          title: args.low_stock_only ? "Low-Stock Items Below Reorder Point" : "Inventory & Stock Valuation",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          kpis: [
            { label: "Active SKUs", value: String(rows.length) },
            { label: "Total Valuation", value: formatCurrency(totalVal, ctx.organization.baseCurrencyCode) },
          ],
          columns: [
            { key: "sku", label: "SKU" },
            { key: "name", label: "Item Name" },
            { key: "uom", label: "UOM" },
            { key: "on_hand", label: "On Hand", align: "right", format: "number" },
            { key: "reorder_point", label: "Reorder Pt", align: "right", format: "number" },
            { key: "stock_value", label: "Stock Value", align: "right", format: "currency" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_godowns",
    domain: "wms",
    description: "List godowns/warehouses and storage bins.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const godowns = await prisma.godown.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { bins: true },
        orderBy: { code: "asc" },
      });
      const rows = godowns.map((g) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        bins_count: g.bins.length,
        is_default: g.isDefault ? "Default" : "—",
      }));
      return {
        summary: `Found ${rows.length} godown(s)/warehouse(s).`,
        data: { godowns: rows },
        blocks: makeTableAndExportBlocks({
          title: "Godowns & Warehouses",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Godown" },
            { key: "bins_count", label: "Bins", align: "right", format: "number" },
            { key: "is_default", label: "Default" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_wms_operations",
    domain: "wms",
    description: "Summarize putaways, picklists, shipments, stock transfers, counts, and quality inspections.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const orgId = ctx.organization.organizationId;
      const [putaways, picklists, shipments, transfers, counts, qc] = await Promise.all([
        prisma.putawayTask.count({ where: { organizationId: orgId } }),
        prisma.picklist.count({ where: { organizationId: orgId } }),
        prisma.shipment.count({ where: { organizationId: orgId } }),
        prisma.stockTransfer.count({ where: { organizationId: orgId } }),
        prisma.stockCount.count({ where: { organizationId: orgId } }),
        prisma.qualityInspection.count({ where: { organizationId: orgId } }),
      ]);
      const rows = [
        { operation: "Putaway Tasks", count: putaways },
        { operation: "Picklists", count: picklists },
        { operation: "Shipments", count: shipments },
        { operation: "Stock Transfers", count: transfers },
        { operation: "Cycle Stock Counts", count: counts },
        { operation: "Quality Inspections", count: qc },
      ];
      return {
        summary: `WMS overview: ${putaways} putaways, ${picklists} picklists, ${shipments} shipments, ${transfers} transfers, ${counts} counts, ${qc} QC inspections.`,
        data: { rows },
        blocks: makeTableAndExportBlocks({
          title: "WMS & Quality Operations Summary",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "operation", label: "Operation" },
            { key: "count", label: "Records", align: "right", format: "number" },
          ],
          rows,
        }),
      };
    },
  },

  // 6. MANUFACTURING & PROJECTS
  {
    name: "list_manufacturing_overview",
    domain: "manufacturing",
    description: "List BOMs, work centers, production orders, job work orders, and recent MRP runs.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const orgId = ctx.organization.organizationId;
      const [boms, prodOrders, jobWorks, mrpRuns] = await Promise.all([
        prisma.billOfMaterial.findMany({
          where: { organizationId: orgId, isActive: true },
          include: { outputItem: true, components: true },
          take: 25,
        }),
        prisma.productionOrder.findMany({
          where: { organizationId: orgId },
          include: { item: true },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
        prisma.jobWorkOrder.count({ where: { organizationId: orgId } }),
        prisma.mrpRun.count({ where: { organizationId: orgId } }),
      ]);
      const rows = prodOrders.map((po) => ({
        order_no: po.orderNumber,
        item: `${po.item.sku} ${po.item.name}`,
        planned_qty: po.targetQty.toString(),
        produced_qty: po.completedQty.toString(),
        status: po.status,
      }));
      return {
        summary: `Manufacturing status: ${boms.length} active BOM(s), ${prodOrders.length} production order(s), ${jobWorks} job work order(s), ${mrpRuns} MRP run(s).`,
        data: { bomsCount: boms.length, productionOrders: rows, jobWorks, mrpRuns },
        blocks: makeTableAndExportBlocks({
          title: "Production Orders & Manufacturing",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          kpis: [
            { label: "Active BOMs", value: String(boms.length) },
            { label: "Production Orders", value: String(prodOrders.length) },
            { label: "Job Work Orders", value: String(jobWorks) },
            { label: "MRP Runs", value: String(mrpRuns) },
          ],
          columns: [
            { key: "order_no", label: "Order #" },
            { key: "item", label: "Output Item" },
            { key: "planned_qty", label: "Planned", align: "right", format: "number" },
            { key: "produced_qty", label: "Produced", align: "right", format: "number" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_projects_and_timesheets",
    domain: "projects",
    description: "List ERP projects, billable budgets, and logged timesheet hours.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const projects = await prisma.erpProject.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { timesheets: true },
        orderBy: { createdAt: "desc" },
      });
      const rows = projects.map((p) => {
        const hrs = p.timesheets.reduce((s, t) => s.plus(d(t.hours.toString())), d(0));
        return {
          id: p.id,
          code: p.code,
          name: p.name,
          budget: toMoneyString(p.budgetAmount),
          logged_hours: hrs.toFixed(1),
          status: p.status,
        };
      });
      return {
        summary: `Found ${rows.length} ERP project(s).`,
        data: { projects: rows },
        blocks: makeTableAndExportBlocks({
          title: "Projects & Timesheets",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Project" },
            { key: "budget", label: "Budget", align: "right", format: "currency" },
            { key: "logged_hours", label: "Logged Hrs", align: "right", format: "number" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },

  // 7. PEOPLE & PAYROLL
  {
    name: "list_people",
    domain: "payroll",
    description: "List employees, contractors, departments, designations, and CTC.",
    kind: "READ",
    requiredPermission: "reports:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const people = await prisma.person.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { department: true, designation: true },
        orderBy: { fullName: "asc" },
        take: 100,
      });
      const rows = people.map((p) => ({
        id: p.id,
        code: p.employeeCode,
        name: p.fullName,
        worker_type: p.workerType,
        department: p.department?.name ?? "—",
        designation: p.designation?.name ?? "—",
        annual_ctc: toMoneyString(d(p.monthlyCtcOrFee.toString()).times(12)),
        status: p.isActive ? "ACTIVE" : "INACTIVE",
      }));
      return {
        summary: `Found ${rows.length} people/employee record(s).`,
        data: { people: rows },
        blocks: makeTableAndExportBlocks({
          title: "People & Employees Directory",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Full Name" },
            { key: "worker_type", label: "Type" },
            { key: "department", label: "Department" },
            { key: "annual_ctc", label: "Annual CTC", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_payroll_runs",
    domain: "payroll",
    description: "List payroll runs with gross, deductions, and net pay totals.",
    kind: "READ",
    requiredPermission: "reports:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const runs = await prisma.payrollRun.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { _count: { select: { payslips: true } } },
        orderBy: { payDate: "desc" },
        take: 24,
      });
      const rows = runs.map((r) => ({
        run_number: r.runNumber,
        period: r.periodMonth,
        pay_date: r.payDate.toISOString().slice(0, 10),
        employees: r._count.payslips,
        gross: toMoneyString(r.totalGross),
        net_pay: toMoneyString(r.totalNetPay),
        status: r.status,
      }));
      return {
        summary: `Found ${rows.length} payroll run(s).`,
        data: { runs: rows },
        blocks: makeTableAndExportBlocks({
          title: "Payroll Runs Register",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "run_number", label: "Run #" },
            { key: "period", label: "Period" },
            { key: "pay_date", label: "Pay Date" },
            { key: "employees", label: "Payslips", align: "right", format: "number" },
            { key: "gross", label: "Total Gross", align: "right", format: "currency" },
            { key: "net_pay", label: "Total Net Pay", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },

  // 8. CONTRIBUTIONS & NONPROFIT
  {
    name: "list_contributions_summary",
    domain: "contributions",
    description: "List contribution funds, donors, and donations with Form 10BD references.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const funds = await prisma.contributionFund.findMany({
        where: { organizationId: ctx.organization.organizationId },
        include: { _count: { select: { donations: true } } },
      });
      const rows = funds.map((f) => ({
        code: f.code,
        name: f.name,
        target: toMoneyString(f.targetAmount),
        collected: toMoneyString(f.collectedTotal),
        donations_count: f._count.donations,
        restricted: f.isRestricted ? "Restricted" : "Unrestricted",
      }));
      return {
        summary: `Found ${rows.length} contribution fund(s).`,
        data: { funds: rows },
        blocks: makeTableAndExportBlocks({
          title: "Contributions & Funds",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Fund Name" },
            { key: "target", label: "Target", align: "right", format: "currency" },
            { key: "collected", label: "Collected", align: "right", format: "currency" },
            { key: "donations_count", label: "Donations", align: "right", format: "number" },
            { key: "restricted", label: "Type" },
          ],
          rows,
        }),
      };
    },
  },

  // 9. COMPLIANCE, BACKUP & CUSTOMIZATION
  {
    name: "get_compliance_overview",
    domain: "compliance",
    description: "List statutory tax filings (GSTR-1/3B/9, India TDS, US Sales Tax/1099-NEC, UK VAT MTD), E-Invoices, E-Way bills, and optional GSTR-2B IMS match.",
    kind: "READ",
    requiredPermission: "reports:read",
    parameters: {
      gstr2b_period: { type: "string", description: "Optional YYYY-MM period to include GSTR-2B IMS comparison" },
    },
    async executeRead(args, ctx) {
      const orgId = ctx.organization.organizationId;
      const [filings, einvoices, ewayBills] = await Promise.all([
        prisma.taxReturnFiling.findMany({
          where: { organizationId: orgId },
          orderBy: { generatedAt: "desc" },
          take: 25,
        }),
        prisma.eInvoiceRecord.count({ where: { organizationId: orgId } }),
        prisma.eWayBillRecord.count({ where: { organizationId: orgId } }),
      ]);
      const ims =
        typeof args.gstr2b_period === "string" && args.gstr2b_period
          ? await buildGstr2bImsComparison(orgId, args.gstr2b_period)
          : null;

      const rows = filings.map((f) => ({
        return_type: f.returnType,
        period: f.periodCode,
        status: f.status,
        generated_at: f.generatedAt.toISOString().slice(0, 10),
      }));
      return {
        summary: `Active tax regime: ${ctx.organization.activeTaxRegime}. ${filings.length} return filing(s), ${einvoices} E-Invoice(s), ${ewayBills} E-Way bill(s).`,
        data: { filings: rows, einvoices, ewayBills, gstr2bIms: ims },
        blocks: makeTableAndExportBlocks({
          title: "Statutory Compliance & Tax Filings",
          subtitle: `Regime: ${ctx.organization.activeTaxRegime}`,
          companyName: ctx.organization.name,
          companyTaxId: ctx.organization.gstin ?? ctx.organization.vatNumber ?? ctx.organization.ein,
          currencyCode: ctx.organization.baseCurrencyCode,
          kpis: [
            { label: "Tax Regime", value: ctx.organization.activeTaxRegime },
            { label: "Filings", value: String(filings.length) },
            { label: "E-Invoices", value: String(einvoices) },
            { label: "E-Way Bills", value: String(ewayBills) },
          ],
          columns: [
            { key: "return_type", label: "Return Type" },
            { key: "period", label: "Period" },
            { key: "status", label: "Status" },
            { key: "generated_at", label: "Generated" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_backups",
    domain: "governance",
    description: "List full-company ZIP + SHA-256 backup jobs.",
    kind: "READ",
    requiredPermission: "audit:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const jobs = await prisma.backupJob.findMany({
        where: { organizationId: ctx.organization.organizationId },
        orderBy: { createdAt: "desc" },
        take: 20,
      });
      const rows = jobs.map((j) => ({
        file_name: `${j.jobType}_${j.createdAt.toISOString().slice(0, 10)}.zip`,
        sha256: j.checksumSha256.slice(0, 16) + "...",
        size_kb: j.recordCount,
        status: j.isEncrypted ? "ENCRYPTED" : "VERIFIED",
        created_at: j.createdAt.toISOString().slice(0, 10),
      }));
      return {
        summary: `Found ${rows.length} backup snapshot(s).`,
        data: { backups: rows },
        blocks: makeTableAndExportBlocks({
          title: "Backup & Restore History",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "file_name", label: "Archive" },
            { key: "sha256", label: "SHA-256" },
            { key: "size_kb", label: "Size (KB)", align: "right", format: "number" },
            { key: "status", label: "Status" },
            { key: "created_at", label: "Created" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_customization_config",
    domain: "customization",
    description: "List custom fields, reporting tags, workflow automation rules, and webhooks.",
    kind: "READ",
    parameters: {},
    async executeRead(_args, ctx) {
      const orgId = ctx.organization.organizationId;
      const [fields, tags, rules, webhooks] = await Promise.all([
        prisma.customFieldDef.findMany({ where: { organizationId: orgId } }),
        prisma.reportingTag.findMany({ where: { organizationId: orgId } }),
        prisma.workflowRule.findMany({ where: { organizationId: orgId } }),
        prisma.webhookEndpoint.findMany({ where: { organizationId: orgId } }),
      ]);
      const rows = [
        ...fields.map((f) => ({ kind: "Custom Field", name: `${f.moduleName}.${f.fieldKey}`, detail: f.fieldType })),
        ...tags.map((t) => ({ kind: "Reporting Tag", name: t.name, detail: t.isActive ? "Active" : "Inactive" })),
        ...rules.map((r) => ({ kind: "Workflow Rule", name: r.name, detail: `${r.moduleName}:${r.triggerEvent}` })),
        ...webhooks.map((w) => ({ kind: "Webhook", name: w.name, detail: w.eventName })),
      ];
      return {
        summary: `Customization config: ${fields.length} custom field(s), ${tags.length} reporting tag(s), ${rules.length} workflow rule(s), ${webhooks.length} webhook(s).`,
        data: { fieldsCount: fields.length, tagsCount: tags.length, rulesCount: rules.length, webhooksCount: webhooks.length },
        blocks: makeTableAndExportBlocks({
          title: "Customization & Automation Rules",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns: [
            { key: "kind", label: "Category" },
            { key: "name", label: "Name" },
            { key: "detail", label: "Configuration" },
          ],
          rows,
        }),
      };
    },
  },

  // 10. FINANCIAL STATEMENTS, ALL 27 ERP REPORTS, CFO ANALYTICS & DOCUMENT PARSING
  {
    name: "get_financial_statements",
    domain: "reports",
    description: "Compute Trial Balance, Profit & Loss, Balance Sheet, Schedule III, Indirect Operating Cash Flow (with depreciation & working capital deltas), Ratios (DSO/DPO/Burn/Runway), and AR/AP Aging.",
    kind: "READ",
    requiredPermission: "reports:read",
    parameters: {
      as_of_date: { type: "string", description: "Optional ISO date YYYY-MM-DD" },
    },
    async executeRead(args, ctx) {
      const asOfDate =
        typeof args.as_of_date === "string" && args.as_of_date ? new Date(args.as_of_date) : undefined;
      const st = await getFinancialStatements({
        organizationId: ctx.organization.organizationId,
        asOfDate,
      });
      const cc = ctx.organization.baseCurrencyCode;
      const tbRows = st.trialBalance.rows
        .filter((r) => d(r.closingDebit).gt(0) || d(r.closingCredit).gt(0))
        .map((r) => ({
          code: r.code,
          name: r.name,
          group: r.groupName,
          nature: r.nature,
          closing_debit: r.closingDebit,
          closing_credit: r.closingCredit,
        }));

      const kpis = [
        { label: "Total Revenue", value: formatCurrency(st.summary.totalIncome, cc) },
        { label: "Total Expense", value: formatCurrency(st.summary.totalExpense, cc) },
        {
          label: "Net Profit",
          value: formatCurrency(st.summary.netProfit, cc),
          tone: d(st.summary.netProfit).gte(0) ? ("success" as const) : ("destructive" as const),
        },
        { label: "Indirect Op. Cash Flow", value: formatCurrency(st.cashFlow.operatingCashFlow, cc) },
        { label: "Cash & Bank", value: formatCurrency(st.cashFlow.cashAndBankClosing, cc) },
        { label: "Current Ratio", value: `${st.ratios.currentRatio} (Runway ${st.ratios.cashRunwayMonths}m)` },
      ];

      return {
        summary: `Financial statements for ${ctx.organization.name}: Revenue ${formatCurrency(st.summary.totalIncome, cc)}, Expenses ${formatCurrency(st.summary.totalExpense, cc)}, Net Profit ${formatCurrency(st.summary.netProfit, cc)} (Margin ${st.ratios.netMarginPct}%), Indirect Operating Cash Flow ${formatCurrency(st.cashFlow.operatingCashFlow, cc)}. Trial Balance is ${st.trialBalance.totals.isBalanced ? "BALANCED" : "UNBALANCED"}.`,
        data: { statements: st },
        blocks: makeTableAndExportBlocks({
          title: "Financial Statements & Trial Balance",
          subtitle: `Indirect OCF = Net Profit (${st.cashFlow.indirectBreakdown.netProfit}) + Dep (${st.cashFlow.indirectBreakdown.depreciationAddBack}) + WC Adj (${st.cashFlow.indirectBreakdown.workingCapitalAdjustment})`,
          companyName: ctx.organization.name,
          companyTaxId: ctx.organization.gstin ?? ctx.organization.vatNumber ?? ctx.organization.ein,
          fiscalYear: ctx.fiscalYearCode,
          currencyCode: cc,
          kpis,
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Ledger Account" },
            { key: "group", label: "Group" },
            { key: "nature", label: "Nature" },
            { key: "closing_debit", label: "Closing Dr", align: "right", format: "currency" },
            { key: "closing_credit", label: "Closing Cr", align: "right", format: "currency" },
          ],
          rows: tbRows,
        }),
      };
    },
  },
  {
    name: "run_erp_report",
    domain: "reports",
    description: "Run any of the 27 PrimeCore ERP Report Suite reports (statistics, sales-dashboard, purchase-dashboard, bills-receivable, bills-payable, cash-bank-book, funds-flow, stock-summary, stock-ageing, inventory-abc, stock-movement, registers, forex-exposure, cost-analysis, payroll-reports, exception-reports, audit-tools, saas-metrics, verification-reports, etc.).",
    kind: "READ",
    requiredPermission: "reports:read",
    parameters: {
      report_key: { type: "string", description: "Report identifier e.g. bills-receivable, stock-summary, statistics, exception-reports", required: true },
      voucher_type: { type: "string", description: "Optional VoucherType when report_key is 'registers'" },
    },
    async executeRead(args, ctx) {
      const reportKey = String(args.report_key ?? "statistics");
      const result = (await buildSuiteReport({
        organizationId: ctx.organization.organizationId,
        report: reportKey,
        voucherType: typeof args.voucher_type === "string" ? args.voucher_type : undefined,
      })) as Record<string, unknown>;

      // Auto-discover the primary array in the suite report response for tabular rendering & export
      const arrayEntry = Object.entries(result).find(
        ([, val]) => Array.isArray(val) && val.length > 0 && typeof val[0] === "object"
      );
      const rawRows = (arrayEntry ? (arrayEntry[1] as Array<Record<string, unknown>>) : []) ?? [];
      const columns: ExportColumn[] =
        rawRows.length > 0
          ? Object.keys(rawRows[0])
              .filter((k) => !k.toLowerCase().endsWith("id") && k !== "href")
              .slice(0, 8)
              .map((k) => ({
                key: k,
                label: k
                  .replace(/([A-Z])/g, " $1")
                  .replace(/_/g, " ")
                  .replace(/^./, (c) => c.toUpperCase()),
                align:
                  typeof rawRows[0][k] === "number" ||
                  /amount|total|due|value|qty|balance|price|net|gross|debit|credit/i.test(k)
                    ? ("right" as const)
                    : ("left" as const),
              }))
          : [{ key: "info", label: "Summary" }];

      const rows =
        rawRows.length > 0
          ? rawRows.map((r) => {
              const flat: Record<string, unknown> = {};
              for (const c of columns) {
                const v = r[c.key];
                flat[c.key] = v !== null && typeof v === "object" ? JSON.stringify(v) : v ?? "—";
              }
              return flat;
            })
          : [{ info: `Report "${String(result.title ?? reportKey)}" returned 0 detailed rows.` }];

      return {
        summary: `Generated report "${String(result.title ?? reportKey)}" (${rawRows.length} rows) for ${ctx.organization.name}.`,
        data: result,
        blocks: makeTableAndExportBlocks({
          title: String(result.title ?? reportKey),
          companyName: ctx.organization.name,
          companyTaxId: ctx.organization.gstin ?? ctx.organization.vatNumber ?? ctx.organization.ein,
          fiscalYear: ctx.fiscalYearCode,
          currencyCode: ctx.organization.baseCurrencyCode,
          columns,
          rows,
        }),
      };
    },
  },
  {
    name: "get_cfo_executive_brief",
    domain: "analytics",
    description: "Generate a full CFO Executive Analytics Brief: 0-100 Company Health Score across 5 pillars, Indirect Operating Cash Flow, AR/AP Aging charts, 90-day cashflow projection, anomaly triage, and prioritized executable guidance.",
    kind: "READ",
    requiredPermission: "reports:read",
    parameters: {},
    async executeRead(_args, ctx) {
      const brief = await generateCfoExecutiveBrief({
        organizationId: ctx.organization.organizationId,
        companyName: ctx.organization.name,
        companyTaxId: ctx.organization.gstin ?? ctx.organization.vatNumber ?? ctx.organization.ein,
        currencyCode: ctx.organization.baseCurrencyCode,
        fiscalYear: ctx.fiscalYearCode,
      });

      return {
        summary: `CFO Executive Brief for ${ctx.organization.name}: Company Health Score is ${brief.health.healthScore}/100 (${brief.health.grade}). Top priority: ${brief.recommendations[0]?.title ?? "Books healthy"}.`,
        data: {
          healthScore: brief.health.healthScore,
          grade: brief.health.grade,
          pillars: brief.health.pillars,
          recommendations: brief.recommendations,
          summary: brief.statements.summary,
          ratios: brief.statements.ratios,
        },
        blocks: brief.blocks,
      };
    },
  },
  {
    name: "parse_uploaded_document",
    domain: "ingestion",
    description: "Inspect and parse an uploaded file (CSV, JSON, Tally XML, Zoho CSV, Bank CSV, or Invoice/Receipt image/PDF <= 2.5 MB) in memory, verify target company identity, and return a structured dry-run preview.",
    kind: "READ",
    parameters: {
      raw_text: { type: "string", description: "Optional pasted document text, CSV, JSON, or XML" },
    },
    async executeRead(args, ctx) {
      const attachment = ctx.attachments?.[0];
      const rawText = typeof args.raw_text === "string" ? args.raw_text : undefined;
      if (!attachment && !rawText) {
        return {
          summary: "Please attach a file (CSV, JSON, Tally XML, Invoice/Receipt image or PDF up to 2.5 MB) or paste document text to parse.",
          data: {},
        };
      }
      const preview = await inspectUploadedData({
        attachment,
        rawText,
        companies: ctx.companies,
        activeOrganizationId: ctx.organization.organizationId,
        defaultCurrencyCode: ctx.organization.baseCurrencyCode,
        geminiApiKey: ctx.geminiApiKey,
      });

      const blocks: GenerativeBlock[] = [];
      if (preview.companyMatch.requiresConfirmation) {
        blocks.push({
          type: "company_confirm",
          match: preview.companyMatch,
          originalPrompt: `Ingest ${preview.fileName}`,
        });
      }

      blocks.push(
        ...makeTableAndExportBlocks({
          title: `Parsed Preview: ${preview.fileName} (${preview.kind})`,
          subtitle: `Valid: ${preview.validRows}/${preview.totalRows} • Duplicates: ${preview.duplicateRows} • Invalid: ${preview.invalidRows} • Company check: ${preview.companyMatch.status}`,
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          kpis: [
            { label: "Detected Format", value: preview.kind },
            { label: "Total Rows", value: String(preview.totalRows) },
            { label: "Valid Rows", value: String(preview.validRows), tone: "success" },
            {
              label: "Company Match",
              value: preview.companyMatch.matchedCompany?.name ?? "Needs Confirmation",
              tone: preview.companyMatch.requiresConfirmation ? "warning" : "success",
            },
          ],
          columns: preview.detectedColumns.slice(0, 8).map((c) => ({ key: c, label: c })),
          rows: preview.sampleRows,
        })
      );

      // Attach a prefilled staging form so users can immediately push parsed files/invoices/POS/vouchers into the ERP
      if (preview.kind === "DOCUMENT_DRAFT" && preview.documentDraft) {
        const draft = preview.documentDraft;
        const unitPrice = Number(draft.subtotal) > 0 ? draft.subtotal : draft.grandTotal;
        const taxRatePct =
          Number(draft.subtotal) > 0 && Number(draft.taxTotal) > 0
            ? d(draft.taxTotal).dividedBy(d(draft.subtotal)).times(100).toFixed(2)
            : "0";

        const extractedLinesText =
          draft.lineItems && draft.lineItems.length > 0
            ? draft.lineItems
                .map((l) =>
                  [
                    ...(l.itemCode ? [l.itemCode] : []),
                    l.description,
                    l.quantity,
                    l.unitPrice,
                    l.taxRatePct,
                    ...(l.hsnSacCode ? [l.hsnSacCode] : []),
                  ].join(" | ")
                )
                .join("\n")
            : `${draft.lineItems?.[0]?.description ?? `Parsed from ${preview.fileName}`} | 1 | ${unitPrice} | ${taxRatePct}`;

        // Check if extracted party already exists in active org so we can offer seamless auto-creation
        const extractedPartyName = draft.vendorOrPartyName?.trim() ?? "";
        const existingParty = extractedPartyName
          ? await prisma.party.findFirst({
              where: {
                organizationId: ctx.organization.organizationId,
                OR: [
                  { code: { equals: extractedPartyName, mode: "insensitive" } },
                  { name: { equals: extractedPartyName, mode: "insensitive" } },
                  { name: { contains: extractedPartyName, mode: "insensitive" } },
                ],
              },
              select: { id: true, name: true, code: true },
            })
          : null;

        if (draft.documentType === "VOUCHER") {
          const voucherLinesText =
            draft.voucherLines && draft.voucherLines.length > 0
              ? draft.voucherLines
                  .map((v) => `${v.side === "CREDIT" ? "CR" : "DR"} | ${v.account} | ${v.amount}${v.narration ? ` | ${v.narration}` : ""}`)
                  .join("\n")
              : `DR | Office Expenses | ${draft.grandTotal}\nCR | Bank Account | ${draft.grandTotal}`;

          blocks.push({
            type: "follow_up_form",
            formId: `ingest_voucher_${Date.now()}`,
            title: `Stage Extracted ${draft.voucherType ?? "JOURNAL"} Voucher (${draft.voucherLines?.length ?? 2} lines)`,
            description: `Review the extracted double-entry lines from "${preview.fileName}". PrimeBot validates Dr === Cr and period locks before posting.`,
            toolName: "post_voucher",
            fields: [
              {
                name: "voucher_type",
                label: "Voucher Type",
                type: "select",
                required: true,
                defaultValue: draft.voucherType ?? "JOURNAL",
                options: [
                  { value: "JOURNAL", label: "Journal (JV)" },
                  { value: "PAYMENT", label: "Payment (PV)" },
                  { value: "RECEIPT", label: "Receipt (RV)" },
                  { value: "CONTRA", label: "Contra (CV)" },
                  { value: "DEBIT_NOTE", label: "Debit Note" },
                  { value: "CREDIT_NOTE", label: "Credit Note" },
                ],
              },
              { name: "posting_date", label: "Posting Date", type: "date", defaultValue: draft.documentDate ?? new Date().toISOString().slice(0, 10) },
              { name: "reference_number", label: "Ref #", type: "text", defaultValue: draft.documentNumber ?? "" },
              { name: "narration", label: "Narration", type: "text", defaultValue: `Extracted from ${preview.fileName}` },
              {
                name: "lines_text",
                label: "Double-Entry Lines (DR/CR | Ledger | Amount | Narration?)",
                type: "textarea",
                required: true,
                defaultValue: voucherLinesText,
              },
            ],
          });
        } else if (draft.documentType === "POS_RECEIPT") {
          const paymentsText =
            draft.tenderSplits && draft.tenderSplits.length > 0
              ? draft.tenderSplits.map((t) => `${t.method}: ${t.amount}`).join(", ")
              : `CASH: ${draft.grandTotal}`;

          blocks.push({
            type: "follow_up_form",
            formId: `ingest_pos_${Date.now()}`,
            title: `Stage Extracted Retail POS Sale (${draft.lineItems?.length ?? 1} item${(draft.lineItems?.length ?? 1) > 1 ? "s" : ""})`,
            description: `Review POS cart lines and tender splits from "${preview.fileName}". Posts PosInvoice, balanced POS Voucher, and deducts matched SKUs.`,
            toolName: "create_pos_sale",
            fields: [
              { name: "customer", label: "Customer (Optional — leave blank for Walk-In)", type: "text", defaultValue: existingParty?.name ?? "" },
              { name: "payments_text", label: "Tender Splits (e.g. CASH: 500, UPI: 680)", type: "text", required: true, defaultValue: paymentsText },
              {
                name: "lines_text",
                label: "POS Cart Lines (SKU? | Description | Qty | UnitPrice | Tax%)",
                type: "textarea",
                required: true,
                defaultValue: extractedLinesText,
              },
              {
                name: "deduct_stock",
                label: "Deduct Store Inventory",
                type: "select",
                defaultValue: "true",
                options: [
                  { value: "true", label: "Yes — Deduct matched SKUs from Store Godown" },
                  { value: "false", label: "No — Accounting & Receipt Only" },
                ],
              },
            ],
          });
        } else if (draft.documentType === "SALES_INVOICE") {
          blocks.push({
            type: "follow_up_form",
            formId: `ingest_sales_inv_${Date.now()}`,
            title: `Stage Extracted Sales Invoice (${draft.lineItems?.length ?? 1} line${(draft.lineItems?.length ?? 1) > 1 ? "s" : ""})`,
            description: existingParty
              ? `Matched existing Customer **${existingParty.name}** (${existingParty.code}). Review lines from "${preview.fileName}" for AR/Revenue/Tax preview.`
              : `Customer "${extractedPartyName || "New Customer"}" is not yet in your directory — enable Auto-Create to register and post in one approval.`,
            toolName: "create_sales_invoice",
            fields: [
              { name: "customer", label: "Customer (Name or Code)", type: "text", required: true, defaultValue: existingParty?.name ?? extractedPartyName },
              { name: "invoice_date", label: "Invoice Date", type: "date", defaultValue: draft.documentDate ?? new Date().toISOString().slice(0, 10) },
              { name: "party_tax_id", label: "Customer Tax ID (GSTIN/PAN/VAT/EIN)", type: "text", defaultValue: draft.taxId ?? "" },
              {
                name: "auto_create_party",
                label: "If Customer Missing",
                type: "select",
                defaultValue: existingParty ? "false" : "true",
                options: [
                  { value: "true", label: "Auto-create new Customer on approval" },
                  { value: "false", label: "Require existing Customer only" },
                ],
              },
              {
                name: "lines_text",
                label: "Invoice Lines (Description | Qty | UnitPrice | Tax% | HSN?)",
                type: "textarea",
                required: true,
                defaultValue: extractedLinesText,
              },
            ],
          });
        } else if (draft.documentType === "EXPENSE_RECEIPT") {
          blocks.push({
            type: "follow_up_form",
            formId: `ingest_expense_${Date.now()}`,
            title: "Stage Extracted Expense Claim for Approval",
            description: `Review extracted receipt fields from "${preview.fileName}" before posting.`,
            toolName: "create_expense_claim",
            fields: [
              { name: "merchant", label: "Merchant", type: "text", required: true, defaultValue: draft.vendorOrPartyName ?? "" },
              { name: "amount", label: `Amount (${draft.currencyCode})`, type: "number", required: true, defaultValue: draft.grandTotal },
              { name: "expense_date", label: "Expense Date", type: "date", defaultValue: draft.documentDate ?? new Date().toISOString().slice(0, 10) },
              { name: "description", label: "Memo", type: "text", defaultValue: `Receipt ${draft.documentNumber ?? preview.fileName}` },
            ],
          });
        } else {
          blocks.push({
            type: "follow_up_form",
            formId: `ingest_vendor_bill_${Date.now()}`,
            title: `Stage Extracted Vendor Bill (${draft.lineItems?.length ?? 1} line${(draft.lineItems?.length ?? 1) > 1 ? "s" : ""})`,
            description: existingParty
              ? `Matched existing Vendor **${existingParty.name}** (${existingParty.code}). Review lines from "${preview.fileName}" for Expense/Input-Tax/AP preview.`
              : `Vendor "${extractedPartyName || "New Vendor"}" is not yet in your directory — enable Auto-Create to register and post in one approval.`,
            toolName: "create_vendor_bill",
            fields: [
              { name: "vendor", label: "Vendor (Name or Code)", type: "text", required: true, defaultValue: existingParty?.name ?? extractedPartyName },
              { name: "vendor_invoice_ref", label: "Vendor Ref #", type: "text", defaultValue: draft.documentNumber ?? "" },
              { name: "bill_date", label: "Bill Date", type: "date", defaultValue: draft.documentDate ?? new Date().toISOString().slice(0, 10) },
              { name: "party_tax_id", label: "Vendor Tax ID (GSTIN/PAN/VAT/EIN)", type: "text", defaultValue: draft.taxId ?? "" },
              {
                name: "auto_create_party",
                label: "If Vendor Missing",
                type: "select",
                defaultValue: existingParty ? "false" : "true",
                options: [
                  { value: "true", label: "Auto-create new Vendor on approval" },
                  { value: "false", label: "Require existing Vendor only" },
                ],
              },
              {
                name: "lines_text",
                label: "Bill Lines (Description | Qty | UnitPrice | Tax% | HSN?)",
                type: "textarea",
                required: true,
                defaultValue: extractedLinesText,
              },
            ],
          });
        }
      } else if (
        (preview.kind === "ZOHO_PARTIES_CSV" ||
          preview.kind === "TALLY_XML" ||
          preview.kind === "TALLY_JSON") &&
        preview.rawTextForCommit &&
        preview.rawTextForCommit.length <= 250_000
      ) {
        const mappedSourceType =
          preview.kind === "ZOHO_PARTIES_CSV"
            ? "ZOHO_CSV"
            : preview.kind === "TALLY_JSON"
              ? "TALLY_JSON"
              : "TALLY_XML";
        blocks.push({
          type: "follow_up_form",
          formId: `ingest_bulk_${Date.now()}`,
          title: `Stage Bulk Import (${mappedSourceType})`,
          description: `Run full dry-run validation for ${preview.validRows} row(s) from "${preview.fileName}" with rollback support.`,
          toolName: "stage_bulk_import",
          prefilledArgs: {
            source_type: mappedSourceType,
            raw_content: preview.rawTextForCommit,
          },
          fields: [
            { name: "file_name", label: "Source File Name", type: "text", required: true, defaultValue: preview.fileName },
          ],
        });
      }

      return {
        summary: `Parsed "${preview.fileName}" as ${preview.kind} (${preview.validRows}/${preview.totalRows} valid rows). ${preview.companyMatch.reasons.join(" ")}`,
        data: { preview },
        blocks,
      };
    },
  },
  {
    name: "get_accounting_advisory",
    domain: "accounting",
    description:
      "Run PrimeCore's deterministic Chartered Accountant, Tax, Legal & IT advisory engine returning structured What to Do / What Not to Do guidance with statutory citations across VOUCHER, SALES_INVOICE, VENDOR_BILL, POS_SALE, PAYROLL_RUN, COMPANY_LIFECYCLE, or FISCAL_YEAR_CLOSE contexts.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {
      context: {
        type: "string",
        description:
          "Advisory context: VOUCHER, SALES_INVOICE, VENDOR_BILL, POS_SALE, PAYROLL_RUN, COMPANY_LIFECYCLE, or FISCAL_YEAR_CLOSE (default FISCAL_YEAR_CLOSE)",
      },
      payload_json: {
        type: "string",
        description: "Optional JSON-encoded context payload (e.g. voucher lines, bill details, lifecycle action)",
      },
    },
    async executeRead(args, ctx) {
      const validContexts: AdvisoryContext[] = [
        "VOUCHER",
        "SALES_INVOICE",
        "VENDOR_BILL",
        "POS_SALE",
        "PAYROLL_RUN",
        "COMPANY_LIFECYCLE",
        "FISCAL_YEAR_CLOSE",
      ];
      const rawCtx = String(args.context ?? "FISCAL_YEAR_CLOSE").toUpperCase() as AdvisoryContext;
      const context: AdvisoryContext = validContexts.includes(rawCtx) ? rawCtx : "FISCAL_YEAR_CLOSE";

      let payload: Record<string, unknown> = {};
      if (typeof args.payload_json === "string" && args.payload_json.trim()) {
        try {
          const parsed = JSON.parse(args.payload_json);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            payload = parsed as Record<string, unknown>;
          }
        } catch {
          // Ignore invalid JSON payload and fall back to live DB snapshot
        }
      }

      const orgId = ctx.organization.organizationId;
      const org = await prisma.organization.findUniqueOrThrow({
        where: { id: orgId },
        select: {
          name: true,
          baseCurrencyCode: true,
          activeTaxRegime: true,
          status: true,
          gstin: true,
          pan: true,
          tan: true,
          cin: true,
          ein: true,
          vatNumber: true,
          lutNumber: true,
          lutValidUntil: true,
          enableEditLogLocked: true,
        },
      });

      const evalInput: AdvisoryEvaluationInput = {
        context,
        regime: org.activeTaxRegime,
        currencyCode: org.baseCurrencyCode,
      };

      if (context === "FISCAL_YEAR_CLOSE") {
        const now = new Date();
        const [draftVouchersCount, pendingApprovalsCount, unmatchedBankLinesCount, openBills] =
          await Promise.all([
            prisma.voucher.count({ where: { organizationId: orgId, status: "DRAFT" } }),
            prisma.approvalRequest.count({ where: { organizationId: orgId, status: "PENDING" } }),
            prisma.bankStatementLine.count({
              where: { statementImport: { organizationId: orgId }, matchStatus: "UNMATCHED" },
            }),
            prisma.vendorBill.findMany({
              where: { organizationId: orgId, status: { in: ["POSTED", "PARTIAL"] }, balanceDue: { gt: 0 } },
              select: {
                billDate: true,
                dueDate: true,
                balanceDue: true,
                vendor: { select: { msmeUdyamNumber: true } },
              },
            }),
          ]);
        let overdueMsmeBillsCount = 0;
        for (const b of openBills) {
          const check = evaluateMsme43BhCompliance({
            msmeUdyamNumber: b.vendor.msmeUdyamNumber,
            billDate: b.billDate,
            dueDate: b.dueDate,
            asOfDate: now,
            balanceDue: b.balanceDue.toString(),
          });
          if (check.applicable && (check.atRiskFor43BhDisallowance || check.dueDateExceedsLimit)) {
            overdueMsmeBillsCount += 1;
          }
        }
        evalInput.fiscalYearClose = {
          fiscalYearCode: ctx.fiscalYearCode,
          draftVouchersCount,
          pendingApprovalsCount,
          unmatchedBankLinesCount,
          overdueMsmeBillsCount,
          trialBalanceBalanced:
            typeof payload.trialBalanceBalanced === "boolean" ? payload.trialBalanceBalanced : true,
        };
      } else if (context === "COMPANY_LIFECYCLE") {
        const postedVouchersCount = await prisma.voucher.count({
          where: { organizationId: orgId, status: "POSTED" },
        });
        evalInput.companyLifecycle = {
          action: (typeof payload.action === "string" ? payload.action : "OVERVIEW") as never,
          name: org.name,
          status: org.status,
          gstin: org.gstin,
          pan: org.pan,
          tan: org.tan,
          cin: org.cin,
          ein: org.ein,
          vatNumber: org.vatNumber,
          lutNumber: org.lutNumber,
          lutValidUntil: org.lutValidUntil ? org.lutValidUntil.toISOString().slice(0, 10) : null,
          postedVouchersCount,
          ...(payload as Record<string, never>),
        };
      } else if (context === "PAYROLL_RUN") {
        const people = await prisma.person.findMany({
          where: { organizationId: orgId, isActive: true },
          select: {
            employeeCode: true,
            fullName: true,
            workerType: true,
            pan: true,
            uanNumber: true,
            esiNumber: true,
            bankAccountNumber: true,
            ifscCode: true,
            monthlyCtcOrFee: true,
            epfApplicable: true,
            epfWageCeiling: true,
            esiApplicable: true,
            dateOfJoining: true,
          },
          take: 200,
        });
        evalInput.payrollRun = {
          peopleCount: people.length,
          people: people.map((p) => ({
            employeeCode: p.employeeCode,
            fullName: p.fullName,
            workerType: p.workerType,
            pan: p.pan,
            uanNumber: p.uanNumber,
            esiNumber: p.esiNumber,
            bankAccountNumber: p.bankAccountNumber,
            ifscCode: p.ifscCode,
            monthlyCtcOrFee: p.monthlyCtcOrFee.toString(),
            epfApplicable: p.epfApplicable,
            epfWageCeiling: p.epfWageCeiling.toString(),
            esiApplicable: p.esiApplicable,
            dateOfJoining: p.dateOfJoining.toISOString().slice(0, 10),
          })),
          statutoryPayableCode:
            typeof payload.statutoryPayableCode === "string" ? payload.statutoryPayableCode : "2150",
          salaryPayableCode:
            typeof payload.salaryPayableCode === "string" ? payload.salaryPayableCode : "2300",
        };
      } else if (context === "VOUCHER") {
        evalInput.voucher = {
          voucherType: String(payload.voucherType ?? "JOURNAL"),
          narration: typeof payload.narration === "string" ? payload.narration : "",
          postingDate: typeof payload.postingDate === "string" ? payload.postingDate : undefined,
          lines: Array.isArray(payload.lines) ? (payload.lines as never) : [],
          enableEditLogLocked: org.enableEditLogLocked,
        };
      } else if (context === "SALES_INVOICE") {
        evalInput.salesInvoice = {
          sellerGstin: org.gstin,
          lutNumber: org.lutNumber,
          lutValidUntil: org.lutValidUntil ? org.lutValidUntil.toISOString().slice(0, 10) : null,
          lines: Array.isArray(payload.lines) ? (payload.lines as never) : [],
          ...(payload as Record<string, never>),
        };
      } else if (context === "VENDOR_BILL") {
        evalInput.vendorBill = {
          buyerGstin: org.gstin,
          lines: Array.isArray(payload.lines) ? (payload.lines as never) : [],
          ...(payload as Record<string, never>),
        };
      } else if (context === "POS_SALE") {
        evalInput.posSale = {
          ...(payload as Record<string, never>),
        };
      }

      // Compute active AR exposure summary to keep sumMoney imported and useful
      const openInvoices = await prisma.salesInvoice.findMany({
        where: { organizationId: orgId, status: { in: ["POSTED", "PARTIAL"] }, balanceDue: { gt: 0 } },
        select: { balanceDue: true, exchangeRate: true },
        take: 100,
      });
      const openReceivables = toMoneyString(
        sumMoney(
          openInvoices.map((inv) => d(inv.balanceDue.toString()).times(d(inv.exchangeRate.toString())))
        )
      );

      const result = evaluateAccountingAdvisory(evalInput);
      const rows = result.items.map((item) => ({
        severity: item.severity,
        team: item.team,
        title: item.title,
        what_to_do: item.whatToDo,
        what_not_to_do: item.whatNotToDo,
        citation: item.citation,
      }));

      return {
        summary: `CA & Compliance Advisory (${context} • ${org.activeTaxRegime}) for ${org.name}: ${result.summary.blockerCount} blocker(s), ${result.summary.warningCount} warning(s), ${result.summary.tipCount} tip(s). Open AR: ${formatCurrency(openReceivables, org.baseCurrencyCode)}.`,
        data: { advisory: result, openReceivables },
        blocks: makeTableAndExportBlocks({
          title: `CA & Compliance Advisory (${context})`,
          subtitle: `${org.name} • ${org.activeTaxRegime} • What to Do & What Not to Do`,
          companyName: org.name,
          companyTaxId: org.gstin ?? org.vatNumber ?? org.ein ?? org.pan,
          fiscalYear: ctx.fiscalYearCode,
          currencyCode: org.baseCurrencyCode,
          kpis: [
            {
              label: "Blockers",
              value: String(result.summary.blockerCount),
              tone: result.summary.blockerCount > 0 ? "destructive" : "success",
            },
            {
              label: "Warnings",
              value: String(result.summary.warningCount),
              tone: result.summary.warningCount > 0 ? "warning" : "default",
            },
            { label: "Tips", value: String(result.summary.tipCount), tone: "default" },
            {
              label: "Open Receivables",
              value: formatCurrency(openReceivables, org.baseCurrencyCode),
            },
          ],
          columns: [
            { key: "severity", label: "Severity" },
            { key: "team", label: "Team" },
            { key: "title", label: "Advisory Check" },
            { key: "what_to_do", label: "What to Do" },
            { key: "what_not_to_do", label: "What NOT to Do" },
            { key: "citation", label: "Statutory Citation" },
          ],
          rows,
        }),
      };
    },
  },

  // 15. ZOHO 4-MENU BUSINESS SUITES (CRM, COMMERCE, PAYMENTS, SIGN, MARKETING & EVENTS)
  {
    name: "list_crm_pipeline",
    domain: "crm",
    description:
      "List CRM pipelines, open/won deals with weighted decimal.js forecast, and active leads in the current company.",
    kind: "READ",
    requiredPermission: "crm:read",
    parameters: {
      status: { type: "string", description: "Optional deal status filter: OPEN, WON, LOST" },
    },
    async executeRead(args, ctx) {
      const orgId = ctx.organization.organizationId;
      const statusFilter =
        typeof args.status === "string" && args.status.trim()
          ? args.status.trim().toUpperCase()
          : undefined;
      const [pipelines, deals, leads] = await Promise.all([
        prisma.crmPipeline.findMany({
          where: { organizationId: orgId },
          orderBy: { createdAt: "asc" },
          take: 20,
        }),
        prisma.crmDeal.findMany({
          where: { organizationId: orgId, ...(statusFilter ? { status: statusFilter } : {}) },
          include: {
            pipeline: { select: { name: true } },
            party: { select: { name: true } },
          },
          orderBy: { updatedAt: "desc" },
          take: 100,
        }),
        prisma.crmLead.findMany({
          where: { organizationId: orgId },
          orderBy: { score: "desc" },
          take: 50,
        }),
      ]);

      const forecast = computeWeightedDealForecast(
        deals.map((dl) => ({
          amount: dl.amount.toString(),
          probabilityPct: dl.probabilityPct.toString(),
          status: dl.status,
        }))
      );

      const rows = deals.map((dl) => ({
        deal_number: dl.dealNumber,
        title: dl.title,
        pipeline: dl.pipeline.name,
        stage: dl.stage,
        customer: dl.party?.name ?? "Unlinked",
        amount: toMoneyString(dl.amount),
        probability_pct: `${toMoneyString(dl.probabilityPct)}%`,
        status: dl.status,
      }));

      return {
        summary: `CRM Pipeline (${ctx.organization.name}): ${pipelines.length} pipeline(s), ${deals.length} deal(s) (open value ${formatCurrency(forecast.openPipelineTotal, ctx.organization.baseCurrencyCode)}, weighted forecast ${formatCurrency(forecast.openWeightedForecast, ctx.organization.baseCurrencyCode)}), and ${leads.length} lead(s).`,
        data: { pipelines, deals: rows, leadsCount: leads.length, forecast },
        blocks: makeTableAndExportBlocks({
          title: "CRM Pipeline & Deals",
          subtitle: `Weighted Forecast: ${formatCurrency(forecast.openWeightedForecast, ctx.organization.baseCurrencyCode)}`,
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          fiscalYear: ctx.fiscalYearCode,
          kpis: [
            { label: "Pipelines", value: String(pipelines.length) },
            { label: "Open Value", value: formatCurrency(forecast.openPipelineTotal, ctx.organization.baseCurrencyCode) },
            { label: "Weighted Forecast", value: formatCurrency(forecast.openWeightedForecast, ctx.organization.baseCurrencyCode), tone: "success" },
            { label: "Active Leads", value: String(leads.length) },
          ],
          columns: [
            { key: "deal_number", label: "Deal #" },
            { key: "title", label: "Title" },
            { key: "pipeline", label: "Pipeline" },
            { key: "stage", label: "Stage" },
            { key: "customer", label: "Customer" },
            { key: "amount", label: "Amount", align: "right", format: "currency" },
            { key: "probability_pct", label: "Prob.", align: "right" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_commerce_orders",
    domain: "commerce",
    description:
      "List online storefront Commerce orders with payment status, fulfillment stage, and linked Sales Invoices.",
    kind: "READ",
    requiredPermission: "sales:read",
    parameters: {
      fulfillment_status: {
        type: "string",
        description: "Optional filter: NEW, CONFIRMED, PACKED, SHIPPED, DELIVERED, CANCELLED",
      },
    },
    async executeRead(args, ctx) {
      const orgId = ctx.organization.organizationId;
      const fStatus =
        typeof args.fulfillment_status === "string" && args.fulfillment_status.trim()
          ? args.fulfillment_status.trim().toUpperCase()
          : undefined;
      const orders = await prisma.commerceOrder.findMany({
        where: {
          organizationId: orgId,
          ...(fStatus ? { fulfillmentStatus: fStatus } : {}),
        },
        include: {
          salesInvoice: { select: { invoiceNumber: true } },
          _count: { select: { lines: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      const totalRevenue = toMoneyString(
        sumMoney(orders.filter((o) => o.fulfillmentStatus !== "CANCELLED").map((o) => o.grandTotal.toString()))
      );
      const rows = orders.map((o) => ({
        order_number: o.orderNumber,
        customer: o.customerName,
        items: o._count.lines,
        grand_total: toMoneyString(o.grandTotal),
        payment_status: o.paymentStatus,
        fulfillment_status: o.fulfillmentStatus,
        invoice_number: o.salesInvoice?.invoiceNumber ?? "Pending",
      }));

      return {
        summary: `Found ${orders.length} Commerce storefront order(s) totaling ${formatCurrency(totalRevenue, ctx.organization.baseCurrencyCode)}.`,
        data: { orders: rows, totalRevenue },
        blocks: makeTableAndExportBlocks({
          title: "Commerce Storefront Orders",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          fiscalYear: ctx.fiscalYearCode,
          kpis: [
            { label: "Orders", value: String(orders.length) },
            { label: "Active Order Value", value: formatCurrency(totalRevenue, ctx.organization.baseCurrencyCode), tone: "success" },
          ],
          columns: [
            { key: "order_number", label: "Order #" },
            { key: "customer", label: "Customer" },
            { key: "items", label: "Lines", align: "right", format: "number" },
            { key: "grand_total", label: "Grand Total", align: "right", format: "currency" },
            { key: "payment_status", label: "Payment" },
            { key: "fulfillment_status", label: "Fulfillment" },
            { key: "invoice_number", label: "Invoice #" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_payments_and_checkout",
    domain: "payments",
    description:
      "List hosted Checkout payment pages and captured gateway PaymentTransactions with fees, fee ITC, and net clearing settlement.",
    kind: "READ",
    requiredPermission: "accounting:read",
    parameters: {
      status: { type: "string", description: "Optional txn status filter: CAPTURED, SETTLED, REFUNDED" },
    },
    async executeRead(args, ctx) {
      const orgId = ctx.organization.organizationId;
      const statusFilter =
        typeof args.status === "string" && args.status.trim()
          ? args.status.trim().toUpperCase()
          : undefined;
      const [pages, txns] = await Promise.all([
        prisma.paymentPage.findMany({
          where: { organizationId: orgId },
          orderBy: { updatedAt: "desc" },
          take: 50,
        }),
        prisma.paymentTransaction.findMany({
          where: { organizationId: orgId, ...(statusFilter ? { status: statusFilter } : {}) },
          include: { paymentPage: { select: { title: true } } },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
      ]);

      const grossTotal = toMoneyString(sumMoney(txns.map((t) => t.grossAmount.toString())));
      const netTotal = toMoneyString(sumMoney(txns.map((t) => t.netSettlement.toString())));
      const rows = txns.map((t) => ({
        txn_number: t.txnNumber,
        source: t.paymentPage?.title ?? t.sourceType,
        method: t.method,
        gross_amount: toMoneyString(t.grossAmount),
        gateway_fee: toMoneyString(t.gatewayFee),
        net_settlement: toMoneyString(t.netSettlement),
        status: t.status,
      }));

      return {
        summary: `Payments & Checkout (${ctx.organization.name}): ${pages.length} hosted payment page(s) and ${txns.length} transaction(s) (Gross ${formatCurrency(grossTotal, ctx.organization.baseCurrencyCode)}, Net Clearing ${formatCurrency(netTotal, ctx.organization.baseCurrencyCode)}).`,
        data: { pagesCount: pages.length, transactions: rows, grossTotal, netTotal },
        blocks: makeTableAndExportBlocks({
          title: "Payments & Hosted Checkout Ledger",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          fiscalYear: ctx.fiscalYearCode,
          kpis: [
            { label: "Checkout Pages", value: String(pages.length) },
            { label: "Gross Captured", value: formatCurrency(grossTotal, ctx.organization.baseCurrencyCode) },
            { label: "Net Clearing (1030)", value: formatCurrency(netTotal, ctx.organization.baseCurrencyCode), tone: "success" },
          ],
          columns: [
            { key: "txn_number", label: "Txn #" },
            { key: "source", label: "Source / Page" },
            { key: "method", label: "Method" },
            { key: "gross_amount", label: "Gross", align: "right", format: "currency" },
            { key: "gateway_fee", label: "Fee (6510)", align: "right", format: "currency" },
            { key: "net_settlement", label: "Net (1030)", align: "right", format: "currency" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_sign_envelopes",
    domain: "sign",
    description:
      "List tamper-evident Sign e-signature envelopes with signing order, recipient progress, and SHA-256 fingerprint.",
    kind: "READ",
    requiredPermission: "sign:operate",
    parameters: {
      status: { type: "string", description: "Optional status filter: DRAFT, SENT, COMPLETED, DECLINED, VOIDED" },
    },
    async executeRead(args, ctx) {
      const orgId = ctx.organization.organizationId;
      const statusFilter =
        typeof args.status === "string" && args.status.trim()
          ? args.status.trim().toUpperCase()
          : undefined;
      const envelopes = await prisma.signEnvelope.findMany({
        where: { organizationId: orgId, ...(statusFilter ? { status: statusFilter } : {}) },
        include: { recipients: { orderBy: { routingOrder: "asc" } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      const rows = envelopes.map((env) => ({
        envelope_number: env.envelopeNumber,
        title: env.title,
        signing_order: env.signingOrder,
        signers: `${env.recipients.filter((r) => r.status === "SIGNED").length}/${env.recipients.length}`,
        sha256_prefix: env.documentSha256.slice(0, 14),
        status: env.status,
      }));

      return {
        summary: `Found ${envelopes.length} Sign e-signature envelope(s) (${envelopes.filter((e) => e.status === "COMPLETED").length} completed).`,
        data: { envelopes: rows },
        blocks: makeTableAndExportBlocks({
          title: "Sign E-Signature Envelopes",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          fiscalYear: ctx.fiscalYearCode,
          columns: [
            { key: "envelope_number", label: "Envelope #" },
            { key: "title", label: "Document Title" },
            { key: "signing_order", label: "Routing" },
            { key: "signers", label: "Signed" },
            { key: "sha256_prefix", label: "SHA-256" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
  {
    name: "list_marketing_and_events",
    domain: "marketing",
    description:
      "List Marketing campaigns (broadcasts, automation drips, LeadChain), Backstage Events/Webinars with registration counts, and NPS/CSAT Surveys.",
    kind: "READ",
    requiredPermission: "marketing:read",
    parameters: {
      kind: { type: "string", description: "Optional filter: CAMPAIGNS, EVENTS, SURVEYS" },
    },
    async executeRead(args, ctx) {
      const orgId = ctx.organization.organizationId;
      const filter =
        typeof args.kind === "string" && args.kind.trim()
          ? args.kind.trim().toUpperCase()
          : "ALL";

      const [campaigns, events, surveys] = await Promise.all([
        filter === "ALL" || filter === "CAMPAIGNS"
          ? prisma.marketingCampaign.findMany({
              where: { organizationId: orgId },
              orderBy: { updatedAt: "desc" },
              take: 50,
            })
          : Promise.resolve([]),
        filter === "ALL" || filter === "EVENTS"
          ? prisma.eventWebinar.findMany({
              where: { organizationId: orgId },
              include: { _count: { select: { registrations: true } } },
              orderBy: { startsAt: "desc" },
              take: 50,
            })
          : Promise.resolve([]),
        filter === "ALL" || filter === "SURVEYS"
          ? prisma.formSurvey.findMany({
              where: { organizationId: orgId, kind: "SURVEY" },
              include: { _count: { select: { submissions: true } } },
              orderBy: { updatedAt: "desc" },
              take: 50,
            })
          : Promise.resolve([]),
      ]);

      const rows = [
        ...campaigns.map((c) => ({
          category: c.kind,
          title: c.name,
          channel_or_slug: c.channel,
          activity: String((c.metricsJson as { sentCount?: number; receivedCount?: number } | null)?.sentCount ?? (c.metricsJson as { receivedCount?: number } | null)?.receivedCount ?? 0),
          status: c.status,
        })),
        ...events.map((e) => ({
          category: e.kind,
          title: e.title,
          channel_or_slug: `/p/${e.kind === "WEBINAR" ? "webinar" : "event"}/${e.slug}`,
          activity: `${e._count.registrations}/${e.capacity} seats`,
          status: e.isPublished ? "PUBLISHED" : "DRAFT",
        })),
        ...surveys.map((s) => ({
          category: "SURVEY",
          title: s.title,
          channel_or_slug: `/p/survey/${s.slug}`,
          activity: `${s._count.submissions} responses`,
          status: s.isPublished ? "PUBLISHED" : "DRAFT",
        })),
      ];

      return {
        summary: `Marketing Suite (${ctx.organization.name}): ${campaigns.length} campaign/automation pipeline(s), ${events.length} event/webinar(s), and ${surveys.length} NPS/CSAT survey(s).`,
        data: { campaignsCount: campaigns.length, eventsCount: events.length, surveysCount: surveys.length, items: rows },
        blocks: makeTableAndExportBlocks({
          title: "Marketing Campaigns, Events & Surveys",
          companyName: ctx.organization.name,
          currencyCode: ctx.organization.baseCurrencyCode,
          fiscalYear: ctx.fiscalYearCode,
          kpis: [
            { label: "Campaigns & Flows", value: String(campaigns.length) },
            { label: "Events & Webinars", value: String(events.length) },
            { label: "Surveys", value: String(surveys.length) },
          ],
          columns: [
            { key: "category", label: "Type" },
            { key: "title", label: "Name / Title" },
            { key: "channel_or_slug", label: "Channel / Public URL" },
            { key: "activity", label: "Activity", align: "right" },
            { key: "status", label: "Status" },
          ],
          rows,
        }),
      };
    },
  },
];
