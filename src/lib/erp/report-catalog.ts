export interface ReportSubItem {
  id: string;
  label: string;
  href: string;
  description?: string;
  inactive?: boolean;
}

export interface ReportCategory {
  id: string;
  label: string;
  items: ReportSubItem[];
}

export const GO_TO_QUICK_ACTIONS = [
  { id: "create-voucher", label: "Create Voucher", href: "/accounting/vouchers/new", shortcut: "F7" },
  { id: "create-master", label: "Create Master", action: "OPEN_ALT_C" as const, shortcut: "Alt+C" },
  { id: "alter-master", label: "Alter Master", href: "/accounting/coa", shortcut: "C" },
];

export const PREDEFINED_SAVED_VIEWS = [
  {
    id: "purchase-dashboard",
    label: "Purchase Dashboard",
    tag: "(Predefined)",
    scope: "Dashboard (All Companies)",
    href: "/reports/suite?report=purchase-dashboard",
  },
  {
    id: "sales-dashboard",
    label: "Sales Dashboard",
    tag: "(Predefined)",
    scope: "Dashboard (All Companies)",
    href: "/reports/suite?report=sales-dashboard",
  },
];

export const COMMON_REPORTS: ReportSubItem[] = [
  { id: "dashboard", label: "Dashboard", href: "/dashboard", description: "Executive KPIs & cash flow overview" },
  { id: "balance-sheet", label: "Balance Sheet", href: "/reports/financials?tab=balance-sheet", description: "Horizontal, Vertical & Schedule III" },
  { id: "profit-loss", label: "Profit & Loss A/c", href: "/reports/financials?tab=profit-loss", description: "Income, expenses & net profit" },
  { id: "cash-bank-book", label: "Cash/Bank Book", href: "/reports/suite?report=cash-bank-book", description: "Live cash & bank balances" },
  { id: "ratio-analysis", label: "Ratio Analysis", href: "/reports/financials?tab=ratios", description: "Liquidity, margin & leverage ratios" },
  { id: "day-book", label: "Day Book", href: "/accounting/vouchers", description: "All posted & draft vouchers" },
  { id: "ledger-vouchers", label: "Ledger Vouchers", href: "/reports/ledger-book", description: "Drill-down ledger statement" },
  { id: "stock-summary", label: "Stock Summary", href: "/reports/suite?report=stock-summary", description: "Closing inventory qty & valuation" },
  { id: "trial-balance", label: "Trial Balance", href: "/reports/financials?tab=trial-balance", description: "Balanced Dr/Cr verification" },
  { id: "statistics", label: "Master and Voucher Statistics", href: "/reports/suite?report=statistics", description: "Live counts of masters & voucher types" },
  { id: "stock-query", label: "Stock Query", href: "/reports/suite?report=stock-query", description: "Single-item cost, bins, batches & movements" },
  { id: "stock-ageing", label: "Stock Ageing Analysis", href: "/reports/suite?report=stock-ageing", description: "0-30, 31-60, 61-90, 90+ days stock age" },
  { id: "chart-of-accounts", label: "Chart of Accounts", href: "/accounting/coa", description: "28 hierarchical account groups & ledgers" },
];

export const REPORT_CATEGORIES: ReportCategory[] = [
  {
    id: "final-accounts",
    label: "Final Accounts Reports",
    items: [
      { id: "fa-bs", label: "Balance Sheet", href: "/reports/financials?tab=balance-sheet" },
      { id: "fa-pl", label: "Profit & Loss A/c", href: "/reports/financials?tab=profit-loss" },
      { id: "fa-tb", label: "Trial Balance", href: "/reports/financials?tab=trial-balance" },
      { id: "fa-sched3", label: "Schedule III Financial Statements", href: "/reports/financials?format=SCHEDULE_III" },
    ],
  },
  {
    id: "receivables-payables",
    label: "Receivables & Payables Reports",
    items: [
      { id: "rp-ar", label: "Bills Receivable (Outstanding Invoices)", href: "/reports/suite?report=bills-receivable" },
      { id: "rp-ap", label: "Bills Payable (Outstanding Bills)", href: "/reports/suite?report=bills-payable" },
      { id: "rp-aging", label: "AR / AP Ageing Summary", href: "/reports/financials?tab=aging" },
      { id: "rp-parties", label: "Party Master & Ledger Outstandings", href: "/sales/customers" },
    ],
  },
  {
    id: "cash-fund-flow",
    label: "Cash & Fund Flow Reports",
    items: [
      { id: "cf-cash-bank", label: "Cash/Bank Book", href: "/reports/suite?report=cash-bank-book" },
      { id: "cf-cash-flow", label: "Cash Flow Statement", href: "/reports/financials?tab=cash-flow" },
      { id: "cf-funds-flow", label: "Funds Flow & Working Capital", href: "/reports/suite?report=funds-flow" },
    ],
  },
  {
    id: "banking-utilities",
    label: "Banking Utilities",
    items: [
      { id: "bu-brs", label: "Bank Reconciliation (BRS)", href: "/banking/reconciliation" },
      { id: "bu-cheques", label: "Cheque & Unreconciled Register", href: "/reports/suite?report=banking-utilities" },
    ],
  },
  {
    id: "ledger-reports",
    label: "Ledger Reports",
    items: [
      { id: "lr-vouchers", label: "Ledger Vouchers", href: "/reports/ledger-book" },
      { id: "lr-coa", label: "All Ledger Closing Balances", href: "/accounting/coa" },
    ],
  },
  {
    id: "group-reports",
    label: "Group Reports",
    items: [
      { id: "gr-summary", label: "Account Group Summary", href: "/reports/suite?report=group-summary" },
      { id: "gr-coa", label: "Account Group Hierarchy", href: "/accounting/coa" },
    ],
  },
  {
    id: "voucher-reports",
    label: "Voucher Reports",
    items: [
      { id: "vr-daybook", label: "Day Book", href: "/accounting/vouchers" },
      { id: "vr-stats", label: "Master and Voucher Statistics", href: "/reports/suite?report=statistics" },
      { id: "vr-entry", label: "Create / Post Voucher", href: "/accounting/vouchers/new" },
    ],
  },
  {
    id: "registers",
    label: "Registers",
    items: [
      { id: "reg-sales", label: "Sales Register", href: "/reports/suite?report=registers&voucherType=SALES" },
      { id: "reg-purchase", label: "Purchase Register", href: "/reports/suite?report=registers&voucherType=PURCHASE" },
      { id: "reg-journal", label: "Journal Register", href: "/reports/suite?report=registers&voucherType=JOURNAL" },
      { id: "reg-contra", label: "Contra Register", href: "/reports/suite?report=registers&voucherType=CONTRA" },
      { id: "reg-payment", label: "Payment Register", href: "/reports/suite?report=registers&voucherType=PAYMENT" },
      { id: "reg-receipt", label: "Receipt Register", href: "/reports/suite?report=registers&voucherType=RECEIPT" },
      { id: "reg-cn", label: "Credit Note Register", href: "/reports/suite?report=registers&voucherType=CREDIT_NOTE" },
      { id: "reg-dn", label: "Debit Note Register", href: "/reports/suite?report=registers&voucherType=DEBIT_NOTE" },
      { id: "reg-pos", label: "POS Sales Register", href: "/reports/suite?report=registers&voucherType=POS" },
    ],
  },
  {
    id: "forex-reports",
    label: "Forex Reports",
    items: [
      { id: "fx-reval", label: "Multi-Currency & Forex Revaluation", href: "/accounting/forex" },
      { id: "fx-exposure", label: "Forex Exposure & Gain/Loss", href: "/reports/suite?report=forex-exposure" },
    ],
  },
  {
    id: "stock-item-reports",
    label: "Stock Item Reports",
    items: [
      { id: "si-summary", label: "Stock Summary", href: "/reports/suite?report=stock-summary" },
      { id: "si-query", label: "Stock Query", href: "/reports/suite?report=stock-query" },
      { id: "si-ageing", label: "Stock Ageing Analysis", href: "/reports/suite?report=stock-ageing" },
      { id: "si-abc", label: "Inventory ABC Pareto Classification", href: "/reports/suite?report=inventory-abc" },
      { id: "si-items", label: "Items, Batches & Serial Master", href: "/wms/items" },
    ],
  },
  {
    id: "stock-group-reports",
    label: "Stock Group Reports",
    items: [
      { id: "sg-summary", label: "Stock Group Summary (By Type)", href: "/reports/suite?report=stock-groups" },
      { id: "sg-godowns", label: "Godowns & Bins Utilization", href: "/wms/godowns" },
    ],
  },
  {
    id: "stock-movement-reports",
    label: "Stock Movement Analysis Reports",
    items: [
      { id: "sm-analysis", label: "Item Movement Analysis (Inward / Outward)", href: "/reports/suite?report=stock-movement" },
      { id: "sm-transfers", label: "Stock Transfers & Counts", href: "/wms/stock-counts" },
    ],
  },
  {
    id: "sales-tracking-reports",
    label: "Sales Tracking Reports",
    items: [
      { id: "st-orders", label: "Pending Sales Orders & Challans", href: "/reports/suite?report=sales-tracking" },
      { id: "st-invoices", label: "Order-to-Cash Console", href: "/sales/invoices" },
      { id: "st-dash", label: "Sales Dashboard", href: "/reports/suite?report=sales-dashboard" },
    ],
  },
  {
    id: "purchase-tracking-reports",
    label: "Purchase Tracking Reports",
    items: [
      { id: "pt-orders", label: "Pending POs, GRNs & 3-Way Match", href: "/reports/suite?report=purchase-tracking" },
      { id: "pt-bills", label: "Procure-to-Pay Console", href: "/purchases/bills" },
      { id: "pt-landed", label: "Landed Cost Allocations Summary", href: "/reports/suite?report=landed-cost-summary" },
      { id: "pt-dash", label: "Purchase Dashboard", href: "/reports/suite?report=purchase-dashboard" },
    ],
  },
  {
    id: "job-work-reports",
    label: "Job Work Reports",
    items: [
      { id: "jw-summary", label: "Job Work Out / In & Production Orders", href: "/reports/suite?report=job-work-reports" },
      { id: "jw-console", label: "Job Work Console", href: "/manufacturing/job-work" },
    ],
  },
  {
    id: "cost-analysis-reports",
    label: "Cost Analysis Reports",
    items: [
      { id: "ca-centres", label: "Cost Centre & Budget Variance", href: "/reports/suite?report=cost-analysis" },
      { id: "ca-manage", label: "Cost Centres Master", href: "/accounting/cost-centres" },
      { id: "ca-budgets", label: "Budgets Master", href: "/accounting/budgets" },
    ],
  },
  {
    id: "payroll-reports",
    label: "Payroll",
    items: [
      { id: "pr-register", label: "Payroll Register & Statutory Summary", href: "/reports/suite?report=payroll-reports" },
      { id: "pr-runs", label: "Payroll Runs & Payslips", href: "/payroll/runs" },
      { id: "pr-people", label: "People Directory & Revisions", href: "/payroll/people" },
    ],
  },
  {
    id: "exception-reports",
    label: "Exception Reports",
    items: [
      { id: "ex-all", label: "Negative Stock, Overdue & Exceptions", href: "/reports/suite?report=exception-reports" },
      { id: "ex-approvals", label: "Pending Approval Requests", href: "/settings/approvals" },
    ],
  },
  {
    id: "data-analysis-reports",
    label: "Data Analysis Reports",
    items: [
      { id: "da-primebot", label: "PrimeBot AI Copilot & CFO Advisor", href: "/intelligence/assistant" },
      { id: "da-audit", label: "Tally Audit Tools (RSF, Repeated, Holiday, Stale)", href: "/reports/suite?report=audit-tools" },
      { id: "da-saas", label: "SaaS MRR/ARR & Deferred Revenue Analytics", href: "/reports/suite?report=saas-metrics" },
      { id: "da-anomalies", label: "Anomaly & 90-Day Cash Forecast", href: "/intelligence/anomalies" },
      { id: "da-ratios", label: "Ratio Analysis & Margins", href: "/reports/financials?tab=ratios" },
    ],
  },
  {
    id: "verification-reports",
    label: "Verification Reports",
    items: [
      { id: "vf-integrity", label: "Voucher, Audit & Period Lock Verification", href: "/reports/suite?report=verification-reports" },
      { id: "vf-audit", label: "Edit Log & Period Locks", href: "/settings/locking-audit" },
      { id: "vf-compliance", label: "Statutory Compliance & GSTR/E-Invoice", href: "/reports/compliance" },
    ],
  },
];

export const GATEWAY_SECTIONS = [
  {
    heading: "MASTERS",
    items: [
      { label: "Create", action: "OPEN_ALT_C" as const, keyHint: "Alt+C" },
      { label: "Alter", href: "/accounting/coa", keyHint: "A" },
      { label: "Chart of Accounts", href: "/accounting/coa", keyHint: "H" },
    ],
  },
  {
    heading: "TRANSACTIONS",
    items: [
      { label: "Vouchers", href: "/accounting/vouchers/new", keyHint: "V" },
      { label: "Day Book", href: "/accounting/vouchers", keyHint: "K" },
    ],
  },
  {
    heading: "UTILITIES",
    items: [
      { label: "PrimeBot Copilot", href: "/intelligence/assistant", keyHint: "Alt+A" },
      { label: "Banking", href: "/banking/reconciliation", keyHint: "N" },
    ],
  },
  {
    heading: "REPORTS",
    items: [
      { label: "Balance Sheet", href: "/reports/financials?tab=balance-sheet", keyHint: "B" },
      { label: "Profit & Loss A/c", href: "/reports/financials?tab=profit-loss", keyHint: "P" },
      { label: "Stock Summary", href: "/reports/suite?report=stock-summary", keyHint: "S" },
      { label: "Ratio Analysis", href: "/reports/financials?tab=ratios", keyHint: "R" },
      { label: "Display More Reports", href: "/reports/suite?report=statistics", keyHint: "D" },
      { label: "Dashboard", href: "/dashboard", keyHint: "O" },
    ],
  },
];
