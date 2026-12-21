import { d, divMoney, mulMoney, roundMoney, sumMoney, toMoneyString } from "@/lib/decimal";
import type { TaxComponentLine } from "@/types/tax";

export const INDIA_GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "28": "Andhra Pradesh (Old)",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
  "99": "Centre Jurisdiction",
};

/**
 * Union Territories without Legislature where UTGST applies instead of SGST on intra-UT supplies.
 * (Delhi 07, Puducherry 34, and J&K 01 have legislatures and levy SGST.)
 */
export const UTGST_STATE_CODES = new Set<string>(["04", "26", "31", "35", "38"]);

export type IndiaGstSupplyType =
  | "B2B"
  | "B2CL"
  | "B2CS"
  | "EXPWP"
  | "EXPWOP"
  | "SEZWP"
  | "SEZWOP"
  | "DEEMED_EXPORT"
  | "EXEMPT"
  | "NIL_RATED"
  | "NON_GST";

export type IndiaGstTurnoverBracket = "UP_TO_5CR" | "ABOVE_5CR";

export type Section17_5BlockedCategory =
  | "MOTOR_VEHICLE"
  | "FOOD_BEVERAGE_CATERING"
  | "CLUB_HEALTH_FITNESS"
  | "TRAVEL_BENEFITS_EMPLOYEES"
  | "WORKS_CONTRACT_IMMOVABLE"
  | "PERSONAL_CONSUMPTION"
  | "LOST_STOLEN_WRITTEN_OFF"
  | "FREE_SAMPLES_GIFTS";

export type MsmeCategory = "MICRO" | "SMALL" | "MEDIUM" | "TRADER" | "NON_MSME";

const GSTIN_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export interface GstinValidationResult {
  valid: boolean;
  normalized: string;
  stateCode: string | null;
  stateName: string | null;
  pan: string | null;
  isUtgstState: boolean;
  reason?: string;
}

/**
 * Computes the official GSTN Mod-36 checksum character (15th char) for a 14-char GSTIN prefix.
 */
export function computeGstinChecksum(first14: string): string {
  const upper = first14.trim().toUpperCase();
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const codePoint = GSTIN_ALPHABET.indexOf(upper[i] ?? "");
    if (codePoint < 0) return "";
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const remainder = sum % 36;
  const checkCodePoint = (36 - remainder) % 36;
  return GSTIN_ALPHABET[checkCodePoint] ?? "";
}

/**
 * Strict 15-character Indian GSTIN validator (format + valid state code + Mod-36 checksum).
 */
export function validateGstin(rawGstin: string | null | undefined): GstinValidationResult {
  const normalized = (rawGstin ?? "").trim().toUpperCase();
  if (!normalized) {
    return {
      valid: false,
      normalized: "",
      stateCode: null,
      stateName: null,
      pan: null,
      isUtgstState: false,
      reason: "GSTIN is empty",
    };
  }
  if (!GSTIN_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      stateCode: null,
      stateName: null,
      pan: null,
      isUtgstState: false,
      reason: "GSTIN must match 15-character pattern (2-digit state + 10-char PAN + entity + Z + checksum)",
    };
  }
  const stateCode = normalized.slice(0, 2);
  const stateName = INDIA_GST_STATE_CODES[stateCode] ?? null;
  if (!stateName) {
    return {
      valid: false,
      normalized,
      stateCode,
      stateName: null,
      pan: normalized.slice(2, 12),
      isUtgstState: false,
      reason: `Invalid GST state code "${stateCode}"`,
    };
  }
  const expectedChecksum = computeGstinChecksum(normalized.slice(0, 14));
  const actualChecksum = normalized[14];
  if (expectedChecksum !== actualChecksum) {
    return {
      valid: false,
      normalized,
      stateCode,
      stateName,
      pan: normalized.slice(2, 12),
      isUtgstState: UTGST_STATE_CODES.has(stateCode),
      reason: `GSTIN checksum mismatch (expected "${expectedChecksum}", got "${actualChecksum}")`,
    };
  }
  return {
    valid: true,
    normalized,
    stateCode,
    stateName,
    pan: normalized.slice(2, 12),
    isUtgstState: UTGST_STATE_CODES.has(stateCode),
  };
}

/**
 * Extracts a 2-digit Indian GST state code from a GSTIN, numeric code ("27"),
 * hyphenated code ("27-Maharashtra"), or state name ("Maharashtra").
 */
export function extractGstStateCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const leadingTwo = /^(\d{2})\b/.exec(trimmed) ?? /^(\d{2})[A-Z]{5}/.exec(trimmed.toUpperCase());
  if (leadingTwo && INDIA_GST_STATE_CODES[leadingTwo[1]]) {
    return leadingTwo[1];
  }

  const lower = trimmed.toLowerCase();
  for (const [code, name] of Object.entries(INDIA_GST_STATE_CODES)) {
    if (name.toLowerCase() === lower || lower.includes(name.toLowerCase())) {
      return code;
    }
  }
  return null;
}

export function isServiceSacCode(hsnSac: string | null | undefined): boolean {
  const digits = (hsnSac ?? "").replace(/\D/g, "");
  return digits.startsWith("99");
}

export function validateHsnSac(
  code: string | null | undefined,
  turnoverBracket: IndiaGstTurnoverBracket = "UP_TO_5CR"
): { valid: boolean; normalized: string; isService: boolean; requiredMinDigits: number; reason?: string } {
  const normalized = (code ?? "").trim().replace(/\s+/g, "");
  const requiredMinDigits = turnoverBracket === "ABOVE_5CR" ? 6 : 4;
  if (!normalized) {
    return {
      valid: false,
      normalized: "",
      isService: false,
      requiredMinDigits,
      reason: `HSN/SAC code is mandatory (minimum ${requiredMinDigits} digits)`,
    };
  }
  if (!/^\d{4,8}$/.test(normalized) || ![4, 6, 8].includes(normalized.length)) {
    return {
      valid: false,
      normalized,
      isService: isServiceSacCode(normalized),
      requiredMinDigits,
      reason: "HSN/SAC must be 4, 6, or 8 numeric digits",
    };
  }
  const isService = isServiceSacCode(normalized);
  if (normalized.length < requiredMinDigits) {
    return {
      valid: false,
      normalized,
      isService,
      requiredMinDigits,
      reason: `AATO bracket ${turnoverBracket} requires at least ${requiredMinDigits}-digit HSN/SAC (got ${normalized.length})`,
    };
  }
  return { valid: true, normalized, isService, requiredMinDigits };
}

export interface PlaceOfSupplyResolution {
  sellerStateCode: string | null;
  placeOfSupplyCode: string | null;
  placeOfSupplyName: string | null;
  isInterState: boolean;
  isUtgst: boolean;
  isZeroRated: boolean;
  supplyType: IndiaGstSupplyType;
}

/**
 * Resolves intra-state (CGST+SGST/UTGST) vs inter-state (IGST) strictly from GSTIN / Place of Supply
 * per Sections 7 & 8 of the IGST Act, 2017.
 */
export function resolveIndiaGstSupply(params: {
  sellerGstin?: string | null;
  sellerStateCode?: string | null;
  buyerGstin?: string | null;
  placeOfSupply?: string | null;
  explicitInterState?: boolean;
  supplyType?: IndiaGstSupplyType;
  invoiceGrandTotal?: string;
}): PlaceOfSupplyResolution {
  const sellerCode =
    extractGstStateCode(params.sellerStateCode) ?? extractGstStateCode(params.sellerGstin);
  const posCode =
    extractGstStateCode(params.placeOfSupply) ??
    extractGstStateCode(params.buyerGstin) ??
    sellerCode;

  const isZeroRated =
    params.supplyType === "EXPWP" ||
    params.supplyType === "EXPWOP" ||
    params.supplyType === "SEZWP" ||
    params.supplyType === "SEZWOP";

  const isInterState = isZeroRated
    ? true
    : sellerCode && posCode
      ? sellerCode !== posCode
      : Boolean(params.explicitInterState);

  const isUtgst = !isInterState && Boolean(posCode && UTGST_STATE_CODES.has(posCode));

  let supplyType: IndiaGstSupplyType;
  if (params.supplyType) {
    supplyType = params.supplyType;
  } else {
    const buyerValid = validateGstin(params.buyerGstin).valid;
    if (buyerValid) {
      supplyType = "B2B";
    } else if (isInterState && d(params.invoiceGrandTotal ?? "0").gt("100000")) {
      // Notification 12/2024-CT (effective Aug 2024): B2CL threshold reduced from ₹2.5L to ₹1,00,000
      supplyType = "B2CL";
    } else {
      supplyType = "B2CS";
    }
  }

  return {
    sellerStateCode: sellerCode,
    placeOfSupplyCode: posCode,
    placeOfSupplyName: posCode ? INDIA_GST_STATE_CODES[posCode] ?? null : null,
    isInterState,
    isUtgst,
    isZeroRated,
    supplyType,
  };
}

export interface IndiaGstLineInput {
  description?: string;
  hsnSacCode?: string | null;
  uqc?: string;
  quantity?: string;
  taxableAmount: string;
  taxRatePercent: string;
  cessRatePercent?: string;
}

export interface IndiaGstLineComputed {
  hsnSacCode: string;
  uqc: string;
  isService: boolean;
  quantity: string;
  taxableAmount: string;
  taxRatePercent: string;
  cessRatePercent: string;
  igstAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  utgstAmount: string;
  cessAmount: string;
  totalTaxAmount: string;
  lineTotal: string;
}

export interface IndiaGstRateBucket {
  ratePercent: string;
  taxableAmount: string;
  igstAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  utgstAmount: string;
  cessAmount: string;
  totalTaxAmount: string;
}

export interface IndiaGstHsnSummaryRow {
  hsnSacCode: string;
  isService: boolean;
  uqc: string;
  totalQuantity: string;
  taxRatePercent: string;
  taxableValue: string;
  igstAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  cessAmount: string;
  totalValue: string;
}

/**
 * Multi-rate, per-line Indian GST calculator using decimal.js.
 * Eliminates blended effectiveRate distortion across mixed 0/5/12/18/28% invoices.
 */
export function computeIndiaGstBreakdown(params: {
  lines: IndiaGstLineInput[];
  isInterState: boolean;
  isUtgst?: boolean;
  isReverseCharge?: boolean;
  isZeroRatedWithoutTax?: boolean; // LUT/Bond EXPWOP or SEZWOP
}) {
  const computedLines: IndiaGstLineComputed[] = [];
  const rateMap = new Map<
    string,
    {
      taxable: ReturnType<typeof d>;
      igst: ReturnType<typeof d>;
      cgst: ReturnType<typeof d>;
      sgst: ReturnType<typeof d>;
      utgst: ReturnType<typeof d>;
      cess: ReturnType<typeof d>;
    }
  >();
  const hsnMap = new Map<
    string,
    {
      hsnSacCode: string;
      isService: boolean;
      uqc: string;
      qty: ReturnType<typeof d>;
      rate: string;
      taxable: ReturnType<typeof d>;
      igst: ReturnType<typeof d>;
      cgst: ReturnType<typeof d>;
      sgst: ReturnType<typeof d>;
      cess: ReturnType<typeof d>;
      totalVal: ReturnType<typeof d>;
    }
  >();

  for (const line of params.lines) {
    const taxable = roundMoney(line.taxableAmount, 2);
    const rate = params.isZeroRatedWithoutTax ? d(0) : d(line.taxRatePercent);
    const cessRate = params.isZeroRatedWithoutTax ? d(0) : d(line.cessRatePercent ?? "0");
    const qty = d(line.quantity ?? "1");

    const gstTaxRaw = roundMoney(mulMoney(taxable, divMoney(rate, 100, 6), 4), 2);
    const cessAmt = roundMoney(mulMoney(taxable, divMoney(cessRate, 100, 6), 4), 2);

    let igst = d(0);
    let cgst = d(0);
    let sgst = d(0);
    let utgst = d(0);

    if (params.isInterState) {
      igst = gstTaxRaw;
    } else {
      cgst = roundMoney(divMoney(gstTaxRaw, 2, 4), 2);
      const stateHalf = roundMoney(gstTaxRaw.minus(cgst), 2);
      if (params.isUtgst) {
        utgst = stateHalf;
      } else {
        sgst = stateHalf;
      }
    }

    const totalTax = roundMoney(igst.plus(cgst).plus(sgst).plus(utgst).plus(cessAmt), 2);
    const lineTotal = params.isReverseCharge ? taxable : roundMoney(taxable.plus(totalTax), 2);
    const hsn = (line.hsnSacCode ?? "").trim() || "9983";
    const isService = isServiceSacCode(hsn);
    const uqc = line.uqc ?? (isService ? "OTH" : "NOS");

    computedLines.push({
      hsnSacCode: hsn,
      uqc,
      isService,
      quantity: qty.toFixed(4),
      taxableAmount: toMoneyString(taxable),
      taxRatePercent: rate.toFixed(2),
      cessRatePercent: cessRate.toFixed(2),
      igstAmount: toMoneyString(igst),
      cgstAmount: toMoneyString(cgst),
      sgstAmount: toMoneyString(sgst),
      utgstAmount: toMoneyString(utgst),
      cessAmount: toMoneyString(cessAmt),
      totalTaxAmount: toMoneyString(totalTax),
      lineTotal: toMoneyString(lineTotal),
    });

    const rateKey = rate.toFixed(2);
    const rb = rateMap.get(rateKey) ?? {
      taxable: d(0),
      igst: d(0),
      cgst: d(0),
      sgst: d(0),
      utgst: d(0),
      cess: d(0),
    };
    rb.taxable = rb.taxable.plus(taxable);
    rb.igst = rb.igst.plus(igst);
    rb.cgst = rb.cgst.plus(cgst);
    rb.sgst = rb.sgst.plus(sgst);
    rb.utgst = rb.utgst.plus(utgst);
    rb.cess = rb.cess.plus(cessAmt);
    rateMap.set(rateKey, rb);

    const hsnKey = `${hsn}|${rateKey}`;
    const hb = hsnMap.get(hsnKey) ?? {
      hsnSacCode: hsn,
      isService,
      uqc,
      qty: d(0),
      rate: rateKey,
      taxable: d(0),
      igst: d(0),
      cgst: d(0),
      sgst: d(0),
      cess: d(0),
      totalVal: d(0),
    };
    hb.qty = hb.qty.plus(qty);
    hb.taxable = hb.taxable.plus(taxable);
    hb.igst = hb.igst.plus(igst);
    hb.cgst = hb.cgst.plus(cgst);
    hb.sgst = hb.sgst.plus(sgst.plus(utgst));
    hb.cess = hb.cess.plus(cessAmt);
    hb.totalVal = hb.totalVal.plus(taxable.plus(totalTax));
    hsnMap.set(hsnKey, hb);
  }

  const rateBuckets: IndiaGstRateBucket[] = Array.from(rateMap.entries())
    .sort((a, b) => d(a[0]).minus(d(b[0])).toNumber())
    .map(([ratePercent, rb]) => ({
      ratePercent,
      taxableAmount: toMoneyString(rb.taxable),
      igstAmount: toMoneyString(rb.igst),
      cgstAmount: toMoneyString(rb.cgst),
      sgstAmount: toMoneyString(rb.sgst),
      utgstAmount: toMoneyString(rb.utgst),
      cessAmount: toMoneyString(rb.cess),
      totalTaxAmount: toMoneyString(rb.igst.plus(rb.cgst).plus(rb.sgst).plus(rb.utgst).plus(rb.cess)),
    }));

  const components: TaxComponentLine[] = [];
  for (const rb of rateBuckets) {
    const rate = d(rb.ratePercent);
    const halfRate = divMoney(rate, 2, 4);
    if (params.isInterState) {
      components.push({
        code: "IGST",
        label: `IGST @ ${rate.toFixed(2)}%`,
        ratePercent: rate.toFixed(2),
        taxAmount: rb.igstAmount,
      });
    } else {
      components.push({
        code: "CGST",
        label: `CGST @ ${halfRate.toFixed(2)}%`,
        ratePercent: halfRate.toFixed(2),
        taxAmount: rb.cgstAmount,
      });
      if (params.isUtgst) {
        components.push({
          code: "UTGST",
          label: `UTGST @ ${halfRate.toFixed(2)}%`,
          ratePercent: halfRate.toFixed(2),
          taxAmount: rb.utgstAmount,
        });
      } else {
        components.push({
          code: "SGST",
          label: `SGST @ ${halfRate.toFixed(2)}%`,
          ratePercent: halfRate.toFixed(2),
          taxAmount: rb.sgstAmount,
        });
      }
    }
    if (d(rb.cessAmount).gt(0)) {
      components.push({
        code: "CESS",
        label: `GST Cess`,
        ratePercent: "0.00",
        taxAmount: rb.cessAmount,
      });
    }
  }

  const hsnSummary: IndiaGstHsnSummaryRow[] = Array.from(hsnMap.values()).map((hb) => ({
    hsnSacCode: hb.hsnSacCode,
    isService: hb.isService,
    uqc: hb.uqc,
    totalQuantity: hb.qty.toFixed(4),
    taxRatePercent: hb.rate,
    taxableValue: toMoneyString(hb.taxable),
    igstAmount: toMoneyString(hb.igst),
    cgstAmount: toMoneyString(hb.cgst),
    sgstAmount: toMoneyString(hb.sgst),
    cessAmount: toMoneyString(hb.cess),
    totalValue: toMoneyString(hb.totalVal),
  }));

  const taxableTotal = roundMoney(sumMoney(computedLines.map((l) => l.taxableAmount)), 2);
  const igstTotal = roundMoney(sumMoney(computedLines.map((l) => l.igstAmount)), 2);
  const cgstTotal = roundMoney(sumMoney(computedLines.map((l) => l.cgstAmount)), 2);
  const sgstTotal = roundMoney(sumMoney(computedLines.map((l) => l.sgstAmount)), 2);
  const utgstTotal = roundMoney(sumMoney(computedLines.map((l) => l.utgstAmount)), 2);
  const cessTotal = roundMoney(sumMoney(computedLines.map((l) => l.cessAmount)), 2);
  const totalTaxAmount = roundMoney(
    igstTotal.plus(cgstTotal).plus(sgstTotal).plus(utgstTotal).plus(cessTotal),
    2
  );
  const grandTotal = params.isReverseCharge
    ? taxableTotal
    : roundMoney(taxableTotal.plus(totalTaxAmount), 2);

  return {
    lines: computedLines,
    rateBuckets,
    hsnSummary,
    components,
    totals: {
      taxableAmount: toMoneyString(taxableTotal),
      igstAmount: toMoneyString(igstTotal),
      cgstAmount: toMoneyString(cgstTotal),
      sgstAmount: toMoneyString(sgstTotal),
      utgstAmount: toMoneyString(utgstTotal),
      cessAmount: toMoneyString(cessTotal),
      totalTaxAmount: toMoneyString(totalTaxAmount),
      grandTotal: toMoneyString(grandTotal),
    },
  };
}

/**
 * Evaluates Reverse Charge Mechanism (Sec 9(3)/9(4) CGST Act) treatment on an inward supply.
 * Vendor is paid taxable value only; buyer discharges GST in cash (GSTR-3B 3.1(d)) and claims
 * eligible ITC in GSTR-3B 4(A)(3) unless blocked u/s 17(5).
 */
export function computeRcmInwardTreatment(params: {
  taxableAmount: string;
  taxRatePercent: string;
  isInterState: boolean;
  isUtgst?: boolean;
  isItcBlocked17_5?: boolean;
}) {
  const breakdown = computeIndiaGstBreakdown({
    lines: [{ taxableAmount: params.taxableAmount, taxRatePercent: params.taxRatePercent }],
    isInterState: params.isInterState,
    isUtgst: params.isUtgst,
    isReverseCharge: true,
  });

  return {
    vendorPayableAmount: breakdown.totals.taxableAmount,
    rcmCashLiabilityTotal: breakdown.totals.totalTaxAmount,
    rcmIgst: breakdown.totals.igstAmount,
    rcmCgst: breakdown.totals.cgstAmount,
    rcmSgst: breakdown.totals.sgstAmount,
    rcmUtgst: breakdown.totals.utgstAmount,
    itcClaimableAmount: params.isItcBlocked17_5 ? "0.00" : breakdown.totals.totalTaxAmount,
    itcBlockedAmount: params.isItcBlocked17_5 ? breakdown.totals.totalTaxAmount : "0.00",
    components: breakdown.components,
  };
}

const BLOCKED_17_5_SAC_PREFIXES: Array<{ prefix: string; category: Section17_5BlockedCategory; label: string }> = [
  { prefix: "99633", category: "FOOD_BEVERAGE_CATERING", label: "Restaurant / outdoor catering (Sec 17(5)(b))" },
  { prefix: "99972", category: "CLUB_HEALTH_FITNESS", label: "Beauty, health & fitness / club membership (Sec 17(5)(b))" },
];

const BLOCKED_17_5_KEYWORDS: Array<{ regex: RegExp; category: Section17_5BlockedCategory; label: string }> = [
  { regex: /\b(catering|restaurant|lunch|dinner|snacks|food\s*bill|club\s*membership|gym)\b/i, category: "FOOD_BEVERAGE_CATERING", label: "Food, beverages or club membership (Sec 17(5)(b))" },
  { regex: /\b(passenger\s*car|sedan|suv|motor\s*car)\b/i, category: "MOTOR_VEHICLE", label: "Passenger motor vehicle <=13 seats (Sec 17(5)(a))" },
  { regex: /\b(free\s*sample|gift\s*hamper|personal\s*use)\b/i, category: "FREE_SAMPLES_GIFTS", label: "Gifts / free samples / personal consumption (Sec 17(5)(g)/(h))" },
];

/**
 * Evaluates Section 17(5) CGST Act blocked Input Tax Credit eligibility for a vendor bill / line.
 */
export function evaluateSection17_5Itc(params: {
  explicitBlocked?: boolean;
  blockedCategory?: Section17_5BlockedCategory | null;
  hsnSacCode?: string | null;
  description?: string | null;
}): {
  isBlocked: boolean;
  isAdvisoryWarning: boolean;
  category: Section17_5BlockedCategory | null;
  reason: string | null;
} {
  if (params.explicitBlocked) {
    return {
      isBlocked: true,
      isAdvisoryWarning: false,
      category: params.blockedCategory ?? "PERSONAL_CONSUMPTION",
      reason: `Marked ineligible u/s 17(5) (${params.blockedCategory ?? "Blocked Credit"})`,
    };
  }
  const hsn = (params.hsnSacCode ?? "").trim();
  for (const rule of BLOCKED_17_5_SAC_PREFIXES) {
    if (hsn.startsWith(rule.prefix)) {
      return {
        isBlocked: false,
        isAdvisoryWarning: true,
        category: rule.category,
        reason: `Potential Sec 17(5) blocked ITC: ${rule.label}`,
      };
    }
  }
  const desc = params.description ?? "";
  for (const rule of BLOCKED_17_5_KEYWORDS) {
    if (rule.regex.test(desc)) {
      return {
        isBlocked: false,
        isAdvisoryWarning: true,
        category: rule.category,
        reason: `Potential Sec 17(5) blocked ITC: ${rule.label}`,
      };
    }
  }
  return { isBlocked: false, isAdvisoryWarning: false, category: null, reason: null };
}

/**
 * Statutory Section 49(5) / Rule 88A CGST Rules ITC Set-Off Solver for GSTR-3B.
 * - IGST credit MUST be exhausted first (IGST -> CGST -> SGST).
 * - CGST credit offsets CGST, then IGST (NEVER SGST).
 * - SGST credit offsets SGST, then IGST (NEVER CGST).
 * - Cess credit offsets Cess only.
 * - RCM inward liability MUST be paid 100% in cash (cannot be offset with ITC).
 */
export function computeGstr3bItcSetOff(params: {
  outputIgst: string;
  outputCgst: string;
  outputSgst: string;
  outputCess?: string;
  rcmIgst?: string;
  rcmCgst?: string;
  rcmSgst?: string;
  rcmCess?: string;
  itcIgst: string;
  itcCgst: string;
  itcSgst: string;
  itcCess?: string;
}) {
  let remOutIgst = roundMoney(params.outputIgst, 2);
  let remOutCgst = roundMoney(params.outputCgst, 2);
  let remOutSgst = roundMoney(params.outputSgst, 2);
  let remOutCess = roundMoney(params.outputCess ?? "0", 2);

  let remItcIgst = roundMoney(params.itcIgst, 2);
  let remItcCgst = roundMoney(params.itcCgst, 2);
  let remItcSgst = roundMoney(params.itcSgst, 2);
  let remItcCess = roundMoney(params.itcCess ?? "0", 2);

  const minD = (a: ReturnType<typeof d>, b: ReturnType<typeof d>) => (a.lte(b) ? a : b);

  // 1) IGST ITC -> Output IGST, then Output CGST, then Output SGST (Rule 88A mandatory exhaustion)
  const igstOnIgst = minD(remItcIgst, remOutIgst);
  remItcIgst = remItcIgst.minus(igstOnIgst);
  remOutIgst = remOutIgst.minus(igstOnIgst);

  const igstOnCgst = minD(remItcIgst, remOutCgst);
  remItcIgst = remItcIgst.minus(igstOnCgst);
  remOutCgst = remOutCgst.minus(igstOnCgst);

  const igstOnSgst = minD(remItcIgst, remOutSgst);
  remItcIgst = remItcIgst.minus(igstOnSgst);
  remOutSgst = remOutSgst.minus(igstOnSgst);

  // 2) CGST ITC -> Output CGST, then Output IGST (NEVER SGST)
  const cgstOnCgst = minD(remItcCgst, remOutCgst);
  remItcCgst = remItcCgst.minus(cgstOnCgst);
  remOutCgst = remOutCgst.minus(cgstOnCgst);

  const cgstOnIgst = minD(remItcCgst, remOutIgst);
  remItcCgst = remItcCgst.minus(cgstOnIgst);
  remOutIgst = remOutIgst.minus(cgstOnIgst);

  // 3) SGST ITC -> Output SGST, then Output IGST (NEVER CGST)
  const sgstOnSgst = minD(remItcSgst, remOutSgst);
  remItcSgst = remItcSgst.minus(sgstOnSgst);
  remOutSgst = remOutSgst.minus(sgstOnSgst);

  const sgstOnIgst = minD(remItcSgst, remOutIgst);
  remItcSgst = remItcSgst.minus(sgstOnIgst);
  remOutIgst = remOutIgst.minus(sgstOnIgst);

  // 4) Cess ITC -> Output Cess only
  const cessOnCess = minD(remItcCess, remOutCess);
  remItcCess = remItcCess.minus(cessOnCess);
  remOutCess = remOutCess.minus(cessOnCess);

  // 5) RCM Liability is strictly Cash Payable (Sec 49(4))
  const rcmIgst = roundMoney(params.rcmIgst ?? "0", 2);
  const rcmCgst = roundMoney(params.rcmCgst ?? "0", 2);
  const rcmSgst = roundMoney(params.rcmSgst ?? "0", 2);
  const rcmCess = roundMoney(params.rcmCess ?? "0", 2);

  const cashIgst = roundMoney(remOutIgst.plus(rcmIgst), 2);
  const cashCgst = roundMoney(remOutCgst.plus(rcmCgst), 2);
  const cashSgst = roundMoney(remOutSgst.plus(rcmSgst), 2);
  const cashCess = roundMoney(remOutCess.plus(rcmCess), 2);
  const totalCashPayable = roundMoney(cashIgst.plus(cashCgst).plus(cashSgst).plus(cashCess), 2);

  return {
    itcUtilized: {
      igstOnIgst: toMoneyString(igstOnIgst),
      igstOnCgst: toMoneyString(igstOnCgst),
      igstOnSgst: toMoneyString(igstOnSgst),
      cgstOnCgst: toMoneyString(cgstOnCgst),
      cgstOnIgst: toMoneyString(cgstOnIgst),
      sgstOnSgst: toMoneyString(sgstOnSgst),
      sgstOnIgst: toMoneyString(sgstOnIgst),
      cessOnCess: toMoneyString(cessOnCess),
      totalUtilized: toMoneyString(
        sumMoney([igstOnIgst, igstOnCgst, igstOnSgst, cgstOnCgst, cgstOnIgst, sgstOnSgst, sgstOnIgst, cessOnCess])
      ),
    },
    cashPayable: {
      igst: toMoneyString(cashIgst),
      cgst: toMoneyString(cashCgst),
      sgst: toMoneyString(cashSgst),
      cess: toMoneyString(cashCess),
      total: toMoneyString(totalCashPayable),
    },
    closingItcBalance: {
      igst: toMoneyString(remItcIgst),
      cgst: toMoneyString(remItcCgst),
      sgst: toMoneyString(remItcSgst),
      cess: toMoneyString(remItcCess),
      total: toMoneyString(remItcIgst.plus(remItcCgst).plus(remItcSgst).plus(remItcCess)),
    },
  };
}

/**
 * Evaluates MSME Section 43B(h) (Income Tax Act 1961) & Section 15 MSMED Act 2006 compliance.
 * Applies ONLY to Micro & Small manufacturing/service suppliers (NOT Medium enterprises or pure Traders).
 * Statutory limit: 15 days without written agreement, or max 45 days with written agreement.
 */
export function evaluateMsme43BhCompliance(params: {
  msmeUdyamNumber?: string | null;
  msmeCategory?: MsmeCategory;
  billDate: Date | string;
  dueDate: Date | string;
  hasWrittenAgreement?: boolean;
  writtenAgreementDays?: number | null;
  asOfDate?: Date;
  balanceDue?: string;
}) {
  const hasUdyam = Boolean(params.msmeUdyamNumber && params.msmeUdyamNumber.trim().length > 0);
  const category: MsmeCategory = params.msmeCategory ?? (hasUdyam ? "MICRO" : "NON_MSME");
  const applicable = hasUdyam && (category === "MICRO" || category === "SMALL");

  const billDt = typeof params.billDate === "string" ? new Date(params.billDate) : params.billDate;
  const dueDt = typeof params.dueDate === "string" ? new Date(params.dueDate) : params.dueDate;
  const asOf = params.asOfDate ?? new Date();

  if (!applicable) {
    return {
      applicable: false,
      category,
      statutoryMaxDays: null as number | null,
      maxAllowedDueDate: null as string | null,
      dueDateExceedsLimit: false,
      overdueDays: 0,
      atRiskFor43BhDisallowance: false,
      warning: null as string | null,
    };
  }

  const statutoryMaxDays = params.hasWrittenAgreement
    ? Math.min(Math.max(1, params.writtenAgreementDays ?? 45), 45)
    : 15;

  const maxAllowedDt = new Date(billDt.getTime() + statutoryMaxDays * 86400_000);
  const dueDateExceedsLimit = dueDt.getTime() > maxAllowedDt.getTime();
  const effectiveDeadline = dueDateExceedsLimit ? maxAllowedDt : dueDt;
  const overdueDays = Math.max(0, Math.floor((asOf.getTime() - effectiveDeadline.getTime()) / 86400_000));
  const unpaid = params.balanceDue === undefined ? true : d(params.balanceDue).gt(0);
  const atRiskFor43BhDisallowance = unpaid && overdueDays > 0;

  let warning: string | null = null;
  if (dueDateExceedsLimit) {
    warning = `MSME Sec 43B(h) Warning: Due date (${dueDt.toISOString().slice(0, 10)}) exceeds statutory ${statutoryMaxDays}-day MSMED Act limit (${maxAllowedDt.toISOString().slice(0, 10)}). Unpaid balance at FY-end is disallowed u/s 43B(h).`;
  } else if (atRiskFor43BhDisallowance) {
    warning = `MSME Sec 43B(h) Overdue by ${overdueDays} day(s): Expense deduction is disallowed u/s 43B(h) until actual payment and attracts Sec 16 compound interest (3x RBI Bank Rate).`;
  }

  return {
    applicable: true,
    category,
    statutoryMaxDays,
    maxAllowedDueDate: maxAllowedDt.toISOString().slice(0, 10),
    dueDateExceedsLimit,
    overdueDays,
    atRiskFor43BhDisallowance,
    warning,
  };
}

/**
 * E-Way Bill eligibility & Rule 138(10) CGST Rules validity calculator.
 */
export function evaluateEWayBillRules(params: {
  consignmentValue: string;
  allLinesAreServices: boolean;
  distanceKm: number;
  isOverDimensionalCargo?: boolean;
}) {
  const value = roundMoney(params.consignmentValue, 2);
  const threshold = d("50000.00");
  const required = !params.allLinesAreServices && value.gt(threshold);

  const km = Math.max(1, Math.round(params.distanceKm));
  const kmPerDay = params.isOverDimensionalCargo ? 20 : 200;
  const validityDays = Math.max(1, Math.ceil(km / kmPerDay));

  let reason: string;
  if (params.allLinesAreServices) {
    reason = "E-Way Bill is not applicable for pure services (SAC 99xxxx).";
  } else if (value.lte(threshold)) {
    reason = `Consignment value (${value.toFixed(2)}) does not exceed ₹50,000 threshold u/r 138 CGST Rules (optional).`;
  } else {
    reason = `Mandatory E-Way Bill (consignment > ₹50,000); valid for ${validityDays} day(s) for ${km} km (${params.isOverDimensionalCargo ? "ODC 20 km/day" : "Regular 200 km/day"}).`;
  }

  return {
    required,
    threshold: "50000.00",
    validityDays,
    reason,
  };
}
