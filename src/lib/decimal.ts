import Decimal from "decimal.js";

// Configure high precision & standard financial rounding (HALF_UP)
Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -9,
  toExpPos: 21,
});

export type DecimalInput = Decimal.Value | { toString(): string } | null | undefined;

/**
 * Safely converts any string/number/Prisma Decimal into a Decimal instance.
 * Never uses raw JS floating-point arithmetic for monetary operations.
 */
export function d(value: DecimalInput): Decimal {
  if (value === null || value === undefined || value === "") {
    return new Decimal(0);
  }
  return new Decimal(value.toString());
}

export function roundMoney(value: DecimalInput, dp = 2): Decimal {
  return d(value).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
}

export function round4(value: DecimalInput): Decimal {
  return d(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

export function roundRate(value: DecimalInput): Decimal {
  return d(value).toDecimalPlaces(8, Decimal.ROUND_HALF_UP);
}

export function toMoneyString(value: DecimalInput, dp = 2): string {
  return roundMoney(value, dp).toFixed(dp);
}

export function toDbDecimal(value: DecimalInput, dp = 4): string {
  return d(value).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp);
}

export function sumMoney(values: DecimalInput[]): Decimal {
  return values.reduce<Decimal>((acc, item) => acc.plus(d(item)), new Decimal(0));
}

export function mulMoney(a: DecimalInput, b: DecimalInput, dp = 4): Decimal {
  return d(a).times(d(b)).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
}

export function divMoney(a: DecimalInput, b: DecimalInput, dp = 4): Decimal {
  const divisor = d(b);
  if (divisor.isZero()) {
    throw new Error("Division by zero in financial calculation");
  }
  return d(a).dividedBy(divisor).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
}

export function isEqualMoney(a: DecimalInput, b: DecimalInput, toleranceDp = 4): boolean {
  return round4(a).toFixed(toleranceDp) === round4(b).toFixed(toleranceDp);
}

export function formatCurrency(
  value: DecimalInput,
  currencyCode = "INR",
  locale?: string
): string {
  const num = Number(roundMoney(value, 2).toFixed(2));
  const resolvedLocale =
    locale ?? (currencyCode === "INR" ? "en-IN" : currencyCode === "GBP" ? "en-GB" : "en-US");
  try {
    return new Intl.NumberFormat(resolvedLocale, {
      style: "currency",
      currency: currencyCode,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currencyCode} ${roundMoney(value, 2).toFixed(2)}`;
  }
}

export function formatMoneyByRegime(
  value: DecimalInput,
  regime: "INDIA_GST" | "US_SALES_TAX" | "UK_EU_VAT" | "GLOBAL_CUSTOM",
  currencyCode?: string
): string {
  const code =
    currencyCode ??
    (regime === "INDIA_GST" ? "INR" : regime === "UK_EU_VAT" ? "GBP" : "USD");
  const locale = regime === "INDIA_GST" ? "en-IN" : regime === "UK_EU_VAT" ? "en-GB" : "en-US";
  return formatCurrency(value, code, locale);
}

/**
 * Formats large monetary values compactly for chart axes & dense summaries
 * (e.g. INR -> ₹20L, ₹1.2Cr; USD -> $40K, $1.5M).
 */
export function formatCompactCurrency(
  value: DecimalInput,
  currencyCode = "INR"
): string {
  const num = Number(roundMoney(value, 2).toFixed(2));
  const abs = Math.abs(num);
  const symbolMap: Record<string, string> = {
    INR: "₹",
    USD: "$",
    GBP: "£",
    EUR: "€",
    AED: "AED ",
    SAR: "SAR ",
  };
  const sym = symbolMap[currencyCode] ?? `${currencyCode} `;

  const trimZero = (n: number) => {
    const s = n.toFixed(1);
    return s.endsWith(".0") ? s.slice(0, -2) : s;
  };

  if (currencyCode === "INR") {
    if (abs >= 9950000) return `${num < 0 ? "-" : ""}${sym}${trimZero(abs / 1e7)}Cr`;
    if (abs >= 99500) return `${num < 0 ? "-" : ""}${sym}${trimZero(abs / 1e5)}L`;
    if (abs >= 999.5) return `${num < 0 ? "-" : ""}${sym}${trimZero(abs / 1e3)}K`;
    const rounded = Math.round(abs);
    return `${num < 0 && rounded > 0 ? "-" : ""}${sym}${rounded}`;
  }

  if (abs >= 999500000) return `${num < 0 ? "-" : ""}${sym}${trimZero(abs / 1e9)}B`;
  if (abs >= 999500) return `${num < 0 ? "-" : ""}${sym}${trimZero(abs / 1e6)}M`;
  if (abs >= 999.5) return `${num < 0 ? "-" : ""}${sym}${trimZero(abs / 1e3)}K`;
  const rounded = Math.round(abs);
  return `${num < 0 && rounded > 0 ? "-" : ""}${sym}${rounded}`;
}
