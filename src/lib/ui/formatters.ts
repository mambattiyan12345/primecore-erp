import {
  formatCompactCurrency,
  formatCurrency,
  formatMoneyByRegime,
  roundMoney,
  toMoneyString,
  type DecimalInput,
} from "@/lib/decimal";

export { formatCompactCurrency, formatCurrency, formatMoneyByRegime, roundMoney, toMoneyString };
export type { DecimalInput };

export type BadgeVariant =
  | "default"
  | "success"
  | "warning"
  | "destructive"
  | "outline"
  | "secondary";

const ENUM_OVERRIDES: Record<string, string> = {
  INDIA_GST: "India GST",
  US_SALES_TAX: "US Sales Tax",
  UK_EU_VAT: "UK / EU VAT",
  GLOBAL_CUSTOM: "Global Custom",
  FULL_AND_FINAL: "Full & Final",
  OFF_CYCLE: "Off-Cycle",
  POST_DATED: "Post-Dated",
  THREE_WAY_MATCHED: "3-Way Matched",
  EMPLOYER_CONTRIBUTION: "Employer Contrib",
  EMPLOYER_CONTRIB: "Employer Contrib",
  WEIGHTED_AVG: "Weighted Avg",
  SUPER_ADMIN: "Super Admin",
  FINANCE_ADMIN: "Finance Admin",
  ACCOUNTANT: "Accountant",
  AUDITOR: "Auditor",
  VIEWER: "Viewer",
  FINISHED_GOOD: "Finished Good",
  RAW_MATERIAL: "Raw Material",
  SUB_ASSEMBLY: "Sub-Assembly",
  CREDIT_NOTE: "Credit Note",
  DEBIT_NOTE: "Debit Note",
  SALES_INVOICE: "Sales Invoice",
  PURCHASE_BILL: "Purchase Bill",
  E_INVOICE: "E-Invoice",
  E_WAY_BILL: "E-Way Bill",
  N_A: "N/A",
};

const ACRONYMS = new Set([
  "GST",
  "GSTIN",
  "HSN",
  "SAC",
  "IGST",
  "CGST",
  "SGST",
  "UTGST",
  "VAT",
  "EIN",
  "PAN",
  "TAN",
  "UAN",
  "EPF",
  "EPS",
  "ESI",
  "ESIC",
  "TDS",
  "TCS",
  "RCM",
  "B2B",
  "B2C",
  "B2CL",
  "B2CS",
  "CDNR",
  "CDNUR",
  "PO",
  "SO",
  "GRN",
  "RFQ",
  "BOM",
  "MRP",
  "WMS",
  "POS",
  "SKU",
  "UOM",
  "SLM",
  "WDV",
  "FIFO",
  "LIFO",
  "INR",
  "USD",
  "GBP",
  "EUR",
  "AED",
  "SAR",
  "UPI",
  "NEFT",
  "RTGS",
  "IMPS",
  "ACH",
  "LOP",
  "OT",
  "HRA",
  "80C",
  "80D",
  "API",
  "MCP",
  "RBAC",
  "PDF",
  "CSV",
  "JSON",
  "XML",
  "FY",
  "CA",
  "CFO",
  "CEO",
  "HR",
  "IT",
  "MSME",
  "IRN",
  "EWB",
  "AI",
  "OCR",
  "EMI",
  "PAYE",
  "NI",
  "FICA",
  "FUTA",
  "SUTA",
  "DR",
  "CR",
  "ID",
]);

/**
 * Converts raw backend enum tokens (e.g. `PARTIALLY_PAID`, `INDIA_GST`, `SUPER_ADMIN`)
 * into clean, human-readable labels while preserving financial/statutory acronyms.
 */
export function humanizeEnum(value: string | null | undefined, fallback = "—"): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;

  const upper = trimmed.toUpperCase();
  if (ENUM_OVERRIDES[upper]) {
    return ENUM_OVERRIDES[upper];
  }

  return trimmed
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((segment) => {
      const segUpper = segment.toUpperCase();
      if (ACRONYMS.has(segUpper)) return segUpper;
      return segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase();
    })
    .join(" ");
}

const SUCCESS_STATUSES = new Set([
  "POSTED",
  "PAID",
  "ACTIVE",
  "APPROVED",
  "COMPLETED",
  "COMPLETE",
  "PASSED",
  "MATCHED",
  "THREE_WAY_MATCHED",
  "CLEARED",
  "RECONCILED",
  "DISPATCHED",
  "DELIVERED",
  "AWARDED",
  "FILED",
  "VALID",
  "OPEN",
  "VERIFIED",
  "GOOD",
  "EXCELLENT",
  "STRONG",
  "ACCEPTED",
  "GENERATED",
  "SUCCESS",
  "BALANCED",
  "PUBLISHED",
]);

const WARNING_STATUSES = new Set([
  "DRAFT",
  "PENDING",
  "PENDING_APPROVAL",
  "PARTIALLY_PAID",
  "PARTIAL",
  "PARTIALLY_RECEIVED",
  "IN_PROGRESS",
  "PROCESSING",
  "UNDER_REVIEW",
  "SENT",
  "ISSUED",
  "SUBMITTED",
  "SCHEDULED",
  "WATCH",
  "WARNING",
  "WARN",
  "ON_HOLD",
  "PAUSED",
  "UNRECONCILED",
  "AWAITING",
  "POST_DATED",
  "TRIAL",
  "EXPIRING",
  "PLANNED",
  "QUEUED",
  "RELEASED",
]);

const DESTRUCTIVE_STATUSES = new Set([
  "CANCELLED",
  "CANCELED",
  "REJECTED",
  "FAILED",
  "OVERDUE",
  "DISPOSED",
  "REVOKED",
  "LOCKED",
  "CLOSED",
  "ERROR",
  "BLOCKED",
  "EXPIRED",
  "VOID",
  "RISK",
  "CRITICAL",
  "UNBALANCED",
  "CHURNED",
  "SUSPENDED",
  "VARIANCE",
  "MISMATCH",
  "FLAGGED",
  "REVERSED",
]);

const SECONDARY_STATUSES = new Set(["INACTIVE", "ARCHIVED", "SKIPPED", "NONE", "N_A"]);

/**
 * Maps any ERP entity status/state string to a WCAG-AA semantic `<Badge>` variant.
 */
export function statusBadgeVariant(status: string | null | undefined): BadgeVariant {
  if (!status) return "outline";
  const key = status.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (SUCCESS_STATUSES.has(key)) return "success";
  if (WARNING_STATUSES.has(key)) return "warning";
  if (DESTRUCTIVE_STATUSES.has(key)) return "destructive";
  if (SECONDARY_STATUSES.has(key)) return "secondary";
  return "outline";
}

/**
 * Formats an ISO date string or Date cleanly (e.g. `21 Dec 2026`) without local timezone drift
 * for `YYYY-MM-DD` date-only strings.
 */
export function formatDateShort(
  value: string | Date | null | undefined,
  locale = "en-IN"
): string {
  if (!value) return "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    const [y, m, day] = value.trim().split("-").map(Number);
    const utcDate = new Date(Date.UTC(y, m - 1, day));
    if (Number.isNaN(utcDate.getTime())) return value;
    return new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(utcDate);
  }
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(dt);
}

/**
 * Formats a timestamp with short date + 24h time (e.g. `21 Dec 2026, 14:30`).
 */
export function formatDateTimeShort(
  value: string | Date | null | undefined,
  locale = "en-IN"
): string {
  if (!value) return "—";
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(dt);
}

/**
 * Formats a percentage cleanly for tabular numeric cells (e.g. `18%` or `18.5%`).
 */
export function formatPercent(value: DecimalInput, maxFractionDigits = 2): string {
  const num = Number(roundMoney(value, maxFractionDigits).toFixed(maxFractionDigits));
  if (!Number.isFinite(num)) return "0%";
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  }).format(num);
  return `${formatted}%`;
}

/**
 * Formats quantities / counts cleanly for right-aligned `tabular-nums` table cells.
 */
export function formatQuantity(
  value: DecimalInput,
  maxFractionDigits = 2,
  locale = "en-IN"
): string {
  const num = Number(roundMoney(value, maxFractionDigits).toFixed(maxFractionDigits));
  if (!Number.isFinite(num)) return "0";
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  }).format(num);
}
