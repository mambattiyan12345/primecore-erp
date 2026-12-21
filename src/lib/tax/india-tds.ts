import type { TaxRegimeChoice } from "@prisma/client";
import { d, divMoney, mulMoney, roundMoney, toMoneyString } from "@/lib/decimal";

export type IndiaTdsSectionCode =
  | "192"
  | "194C_IND"
  | "194C_OTH"
  | "194J_TECH"
  | "194J_PROF"
  | "194H"
  | "194I_PM"
  | "194I_LAND"
  | "194Q";

export interface IndiaTdsSectionRule {
  code: IndiaTdsSectionCode;
  statutorySection: string;
  description: string;
  ratePercent: string;
  noPanRatePercent: string; // Section 206AA
  singleThreshold: string;
  annualAggregateThreshold: string;
  monthlyThreshold?: string; // 194I w.e.f. FY 2025-26: ₹50,000/month
  deductOnlyOnExcess?: boolean; // 194Q applies only on excess above ₹50L
}

/**
 * Indian Income Tax Act 1961 TDS Rules updated for Finance Act 2025 / FY 2025-26 & FY 2026-27.
 */
export const INDIA_TDS_SECTIONS: Record<IndiaTdsSectionCode, IndiaTdsSectionRule> = {
  "192": {
    code: "192",
    statutorySection: "192",
    description: "Salaries (Slab Rate)",
    ratePercent: "0.00",
    noPanRatePercent: "20.00",
    singleThreshold: "0.00",
    annualAggregateThreshold: "0.00",
  },
  "194C_IND": {
    code: "194C_IND",
    statutorySection: "194C",
    description: "Payments to Contractors (Individual / HUF)",
    ratePercent: "1.00",
    noPanRatePercent: "20.00",
    singleThreshold: "30000.00",
    annualAggregateThreshold: "100000.00",
  },
  "194C_OTH": {
    code: "194C_OTH",
    statutorySection: "194C",
    description: "Payments to Contractors (Company / Firm / Others)",
    ratePercent: "2.00",
    noPanRatePercent: "20.00",
    singleThreshold: "30000.00",
    annualAggregateThreshold: "100000.00",
  },
  "194J_TECH": {
    code: "194J_TECH",
    statutorySection: "194J(a)",
    description: "Fees for Technical Services / Call Centre (FY 25-26 ₹50k threshold)",
    ratePercent: "2.00",
    noPanRatePercent: "20.00",
    singleThreshold: "50000.00",
    annualAggregateThreshold: "50000.00",
  },
  "194J_PROF": {
    code: "194J_PROF",
    statutorySection: "194J(b)",
    description: "Fees for Professional Services / Royalty (FY 25-26 ₹50k threshold)",
    ratePercent: "10.00",
    noPanRatePercent: "20.00",
    singleThreshold: "50000.00",
    annualAggregateThreshold: "50000.00",
  },
  "194H": {
    code: "194H",
    statutorySection: "194H",
    description: "Commission or Brokerage (2% rate, FY 25-26 ₹20k threshold)",
    ratePercent: "2.00",
    noPanRatePercent: "20.00",
    singleThreshold: "20000.00",
    annualAggregateThreshold: "20000.00",
  },
  "194I_PM": {
    code: "194I_PM",
    statutorySection: "194I(a)",
    description: "Rent of Plant, Machinery or Equipment (FY 25-26 ₹50k/month threshold)",
    ratePercent: "2.00",
    noPanRatePercent: "20.00",
    singleThreshold: "50000.00",
    annualAggregateThreshold: "50000.00",
    monthlyThreshold: "50000.00",
  },
  "194I_LAND": {
    code: "194I_LAND",
    statutorySection: "194I(b)",
    description: "Rent of Land, Building or Furniture (FY 25-26 ₹50k/month threshold)",
    ratePercent: "10.00",
    noPanRatePercent: "20.00",
    singleThreshold: "50000.00",
    annualAggregateThreshold: "50000.00",
    monthlyThreshold: "50000.00",
  },
  "194Q": {
    code: "194Q",
    statutorySection: "194Q",
    description: "Purchase of Goods exceeding ₹50L aggregate (buyer turnover > ₹10 Cr)",
    ratePercent: "0.10",
    noPanRatePercent: "5.00", // Sec 206AA proviso for 194Q is 5%
    singleThreshold: "5000000.00",
    annualAggregateThreshold: "5000000.00",
    deductOnlyOnExcess: true,
  },
};

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
const TAN_REGEX = /^[A-Z]{4}[0-9]{5}[A-Z]{1}$/;

export function validatePan(pan: string | null | undefined): boolean {
  return PAN_REGEX.test((pan ?? "").trim().toUpperCase());
}

export function validateTan(tan: string | null | undefined): boolean {
  return TAN_REGEX.test((tan ?? "").trim().toUpperCase());
}

export interface VendorTdsCalcResult {
  sectionCode: IndiaTdsSectionCode;
  statutorySection: string;
  tdsApplicable: boolean;
  panValid: boolean;
  appliedRatePercent: string;
  taxableBaseForTds: string;
  tdsAmount: string;
  section206AAApplied: boolean;
  reason: string;
}

/**
 * Computes AP Vendor TDS on taxable amount (excluding GST per CBDT Circular 23/2017),
 * enforcing single/aggregate thresholds and Sec 206AA higher rate when PAN is missing/invalid.
 */
export function computeVendorTds(params: {
  sectionCode: IndiaTdsSectionCode;
  taxableAmountExcludingGst: string;
  ytdVendorTaxableTotal?: string;
  vendorPan?: string | null;
  overrideRatePercent?: string;
  forceDeduct?: boolean;
}): VendorTdsCalcResult {
  const rule = INDIA_TDS_SECTIONS[params.sectionCode];
  const currentAmt = roundMoney(params.taxableAmountExcludingGst, 2);
  const priorYtd = roundMoney(params.ytdVendorTaxableTotal ?? "0", 2);
  const cumulative = currentAmt.plus(priorYtd);
  const panValid = validatePan(params.vendorPan);

  if (currentAmt.lte(0)) {
    return {
      sectionCode: rule.code,
      statutorySection: rule.statutorySection,
      tdsApplicable: false,
      panValid,
      appliedRatePercent: "0.00",
      taxableBaseForTds: "0.00",
      tdsAmount: "0.00",
      section206AAApplied: false,
      reason: "Taxable amount is zero",
    };
  }

  const singleLimit = d(rule.singleThreshold);
  const aggLimit = d(rule.annualAggregateThreshold);

  let thresholdMet = Boolean(params.forceDeduct);
  let taxableBase = currentAmt;

  if (rule.deductOnlyOnExcess) {
    if (cumulative.gt(aggLimit)) {
      thresholdMet = true;
      const alreadyAbove = priorYtd.gt(aggLimit);
      taxableBase = alreadyAbove ? currentAmt : cumulative.minus(aggLimit);
    }
  } else if (currentAmt.gt(singleLimit) || cumulative.gt(aggLimit)) {
    thresholdMet = true;
  }

  if (!thresholdMet) {
    return {
      sectionCode: rule.code,
      statutorySection: rule.statutorySection,
      tdsApplicable: false,
      panValid,
      appliedRatePercent: "0.00",
      taxableBaseForTds: "0.00",
      tdsAmount: "0.00",
      section206AAApplied: false,
      reason: `Below Sec ${rule.statutorySection} threshold (single ₹${rule.singleThreshold}, aggregate ₹${rule.annualAggregateThreshold})`,
    };
  }

  const baseRate = params.overrideRatePercent ? d(params.overrideRatePercent) : d(rule.ratePercent);
  const noPanRate = d(rule.noPanRatePercent);
  const section206AAApplied = !panValid && noPanRate.gt(baseRate);
  const appliedRate = section206AAApplied ? noPanRate : baseRate;

  // Section 288B rounds tax payable to nearest rupee; maintain 2dp string for ledger consistency
  const rawTds = mulMoney(taxableBase, divMoney(appliedRate, 100, 6), 4);
  const tdsAmount = roundMoney(rawTds, 0);

  return {
    sectionCode: rule.code,
    statutorySection: rule.statutorySection,
    tdsApplicable: true,
    panValid,
    appliedRatePercent: appliedRate.toFixed(2),
    taxableBaseForTds: toMoneyString(taxableBase),
    tdsAmount: toMoneyString(tdsAmount),
    section206AAApplied,
    reason: section206AAApplied
      ? `Sec ${rule.statutorySection} + Sec 206AA (${appliedRate.toFixed(2)}% penal rate: valid PAN missing)`
      : `Sec ${rule.statutorySection} @ ${appliedRate.toFixed(2)}% on taxable base (excl. GST)`,
  };
}

export interface IndiaAnnualTaxBreakdown {
  regime: TaxRegimeChoice;
  grossAnnualIncome: string;
  standardDeduction: string;
  otherDeductions: string;
  taxableIncome: string;
  slabTax: string;
  rebate87A: string;
  marginalRelief87A: string;
  taxAfterRebate: string;
  surchargeRatePct: string;
  surcharge: string;
  surchargeMarginalRelief: string;
  cess: string;
  totalAnnualTax: string;
}

function computeNewRegimeSlabTax(taxable: ReturnType<typeof d>): ReturnType<typeof d> {
  if (taxable.lte("400000")) return d(0);
  const slabs: Array<[number, number, number]> = [
    [400000, 800000, 0.05],
    [800000, 1200000, 0.1],
    [1200000, 1600000, 0.15],
    [1600000, 2000000, 0.2],
    [2000000, 2400000, 0.25],
    [2400000, Infinity, 0.3],
  ];
  let tax = d(0);
  for (const [low, high, rate] of slabs) {
    if (taxable.gt(low)) {
      const cap = high === Infinity ? taxable : taxable.gt(high) ? d(high) : taxable;
      tax = tax.plus(cap.minus(low).times(rate));
    }
  }
  return roundMoney(tax, 2);
}

function computeOldRegimeSlabTax(
  taxable: ReturnType<typeof d>,
  ageYears = 30
): ReturnType<typeof d> {
  const basicExempt = ageYears >= 80 ? d("500000") : ageYears >= 60 ? d("300000") : d("250000");
  if (taxable.lte(basicExempt)) return d(0);

  let tax = d(0);
  if (ageYears < 80 && taxable.gt(basicExempt)) {
    const cap1 = taxable.gt("500000") ? d("500000") : taxable;
    tax = tax.plus(cap1.minus(basicExempt).times("0.05"));
  }
  if (taxable.gt("500000")) {
    const cap2 = taxable.gt("1000000") ? d("1000000") : taxable;
    tax = tax.plus(cap2.minus("500000").times("0.20"));
  }
  if (taxable.gt("1000000")) {
    tax = tax.plus(taxable.minus("1000000").times("0.30"));
  }
  return roundMoney(tax, 2);
}

function computeSurchargeWithMarginalRelief(params: {
  taxableIncome: ReturnType<typeof d>;
  baseTax: ReturnType<typeof d>;
  regime: TaxRegimeChoice;
  ageYears: number;
}): { surchargeRatePct: string; surcharge: ReturnType<typeof d>; marginalRelief: ReturnType<typeof d> } {
  const { taxableIncome, baseTax, regime, ageYears } = params;
  const tiers: Array<{ threshold: number; rate: number; prevRate: number }> =
    regime === "NEW"
      ? [
          { threshold: 20000000, rate: 0.25, prevRate: 0.15 }, // New Regime surcharge capped at 25%
          { threshold: 10000000, rate: 0.15, prevRate: 0.1 },
          { threshold: 5000000, rate: 0.1, prevRate: 0 },
        ]
      : [
          { threshold: 50000000, rate: 0.37, prevRate: 0.25 },
          { threshold: 20000000, rate: 0.25, prevRate: 0.15 },
          { threshold: 10000000, rate: 0.15, prevRate: 0.1 },
          { threshold: 5000000, rate: 0.1, prevRate: 0 },
        ];

  for (const tier of tiers) {
    const thresholdD = d(tier.threshold);
    if (taxableIncome.gt(thresholdD)) {
      const rawSurcharge = roundMoney(baseTax.times(tier.rate), 2);
      const totalWithSurcharge = baseTax.plus(rawSurcharge);

      const taxAtThreshold =
        regime === "NEW"
          ? computeNewRegimeSlabTax(thresholdD)
          : computeOldRegimeSlabTax(thresholdD, ageYears);
      const totalAtThreshold = roundMoney(taxAtThreshold.times(d(1).plus(tier.prevRate)), 2);

      // Marginal relief: incremental tax+surcharge cannot exceed incremental income above threshold
      const maxAllowedTotal = totalAtThreshold.plus(taxableIncome.minus(thresholdD));
      const marginalRelief = totalWithSurcharge.gt(maxAllowedTotal)
        ? roundMoney(totalWithSurcharge.minus(maxAllowedTotal), 2)
        : d(0);
      const netSurcharge = roundMoney(rawSurcharge.minus(marginalRelief), 2);

      return {
        surchargeRatePct: (tier.rate * 100).toFixed(0),
        surcharge: netSurcharge.lt(0) ? d(0) : netSurcharge,
        marginalRelief,
      };
    }
  }

  return { surchargeRatePct: "0", surcharge: d(0), marginalRelief: d(0) };
}

/**
 * FY 2025-26 / FY 2026-27 Indian Income Tax calculator (Finance Act 2025):
 * - New Regime (Sec 115BAC(1A)): ₹75k std ded, 0-4-8-12-16-20-24L+ slabs,
 *   Sec 87A ₹12L rebate + MANDATORY Marginal Relief up to ₹12,70,588,
 *   Surcharge (10%/15%/25% cap) with Marginal Relief, + 4% Health & Education Cess.
 * - Old Regime: ₹50k std ded, 80C (₹1.5L cap), 80D (₹25k/₹50k/₹1L cap), HRA, otherExemptions,
 *   age-based basic exemption, Sec 87A ₹5L rebate, Surcharge (10%/15%/25%/37%) with Marginal Relief, + 4% Cess.
 */
export function computeIndiaAnnualIncomeTax(params: {
  grossAnnualIncome: string;
  regime: TaxRegimeChoice;
  isSalaried?: boolean;
  ageYears?: number;
  exemptions?: {
    section80C?: string;
    section80D?: string;
    hraExemption?: string;
    otherExemptions?: string;
  };
}): IndiaAnnualTaxBreakdown {
  const gross = roundMoney(params.grossAnnualIncome, 2);
  const isSalaried = params.isSalaried ?? true;
  const ageYears = params.ageYears ?? 30;

  if (params.regime === "NEW") {
    const stdDed = isSalaried ? d("75000") : d(0);
    const taxableRaw = gross.minus(stdDed);
    const taxable = taxableRaw.gt(0) ? taxableRaw : d(0);

    const slabTax = computeNewRegimeSlabTax(taxable);
    let rebate87A = d(0);
    let marginalRelief87A = d(0);

    if (taxable.lte("1200000")) {
      rebate87A = slabTax.gt("60000") ? d("60000") : slabTax;
    } else {
      // Finance Act 2025 Sec 87A Proviso: Marginal Relief for income marginally above ₹12,00,000
      const excessOver12L = taxable.minus("1200000");
      if (slabTax.gt(excessOver12L)) {
        marginalRelief87A = roundMoney(slabTax.minus(excessOver12L), 2);
      }
    }

    const taxAfterRebate = roundMoney(slabTax.minus(rebate87A).minus(marginalRelief87A), 2);
    const sur = computeSurchargeWithMarginalRelief({
      taxableIncome: taxable,
      baseTax: taxAfterRebate,
      regime: "NEW",
      ageYears,
    });
    const taxPlusSurcharge = taxAfterRebate.plus(sur.surcharge);
    const cess = roundMoney(taxPlusSurcharge.times("0.04"), 2);
    const totalAnnualTax = roundMoney(taxPlusSurcharge.plus(cess), 2);

    return {
      regime: "NEW",
      grossAnnualIncome: toMoneyString(gross),
      standardDeduction: toMoneyString(stdDed),
      otherDeductions: "0.00",
      taxableIncome: toMoneyString(taxable),
      slabTax: toMoneyString(slabTax),
      rebate87A: toMoneyString(rebate87A),
      marginalRelief87A: toMoneyString(marginalRelief87A),
      taxAfterRebate: toMoneyString(taxAfterRebate),
      surchargeRatePct: sur.surchargeRatePct,
      surcharge: toMoneyString(sur.surcharge),
      surchargeMarginalRelief: toMoneyString(sur.marginalRelief),
      cess: toMoneyString(cess),
      totalAnnualTax: toMoneyString(totalAnnualTax),
    };
  }

  // OLD REGIME
  const stdDed = isSalaried ? d("50000") : d(0);
  const raw80C = d(params.exemptions?.section80C ?? "0");
  const c80C = raw80C.gt("150000") ? d("150000") : raw80C.lt(0) ? d(0) : raw80C;
  const max80D = ageYears >= 60 ? d("100000") : d("75000"); // 25k self + up to 50k senior parents
  const raw80D = d(params.exemptions?.section80D ?? "0");
  const c80D = raw80D.gt(max80D) ? max80D : raw80D.lt(0) ? d(0) : raw80D;
  const hra = d(params.exemptions?.hraExemption ?? "0");
  const otherEx = d(params.exemptions?.otherExemptions ?? "0");
  const otherDeductions = roundMoney(
    c80C.plus(c80D).plus(hra.gt(0) ? hra : d(0)).plus(otherEx.gt(0) ? otherEx : d(0)),
    2
  );

  const taxableRaw = gross.minus(stdDed).minus(otherDeductions);
  const taxable = taxableRaw.gt(0) ? taxableRaw : d(0);
  const slabTax = computeOldRegimeSlabTax(taxable, ageYears);
  const rebate87A = taxable.lte("500000") ? (slabTax.gt("12500") ? d("12500") : slabTax) : d(0);
  const taxAfterRebate = roundMoney(slabTax.minus(rebate87A), 2);

  const sur = computeSurchargeWithMarginalRelief({
    taxableIncome: taxable,
    baseTax: taxAfterRebate,
    regime: "OLD",
    ageYears,
  });
  const taxPlusSurcharge = taxAfterRebate.plus(sur.surcharge);
  const cess = roundMoney(taxPlusSurcharge.times("0.04"), 2);
  const totalAnnualTax = roundMoney(taxPlusSurcharge.plus(cess), 2);

  return {
    regime: "OLD",
    grossAnnualIncome: toMoneyString(gross),
    standardDeduction: toMoneyString(stdDed),
    otherDeductions: toMoneyString(otherDeductions),
    taxableIncome: toMoneyString(taxable),
    slabTax: toMoneyString(slabTax),
    rebate87A: toMoneyString(rebate87A),
    marginalRelief87A: "0.00",
    taxAfterRebate: toMoneyString(taxAfterRebate),
    surchargeRatePct: sur.surchargeRatePct,
    surcharge: toMoneyString(sur.surcharge),
    surchargeMarginalRelief: toMoneyString(sur.marginalRelief),
    cess: toMoneyString(cess),
    totalAnnualTax: toMoneyString(totalAnnualTax),
  };
}
