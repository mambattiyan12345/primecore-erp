import type { TaxRegime, TaxRegimeChoice, WorkerType } from "@prisma/client";
import Decimal from "decimal.js";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { recordEditLog } from "@/lib/governance/edit-log";
import { computeIndiaAnnualIncomeTax } from "@/lib/tax/india-tds";

/**
 * Statutory Indian EPF & MP Act 1952 wage ceiling is ₹15,000/month.
 * Organizations/employees may optionally configure higher caps (e.g., ₹25,000 or actual Basic).
 */
export const STATUTORY_INDIA_EPF_WAGE_CEILING = "15000.00";
export const OPTIONAL_ENHANCED_EPF_CEILING = "25000.00";
export const DEFAULT_INDIA_EPF_WAGE_CEILING = STATUTORY_INDIA_EPF_WAGE_CEILING;

export const STATUTORY_EPS_WAGE_CEILING = "15000.00";
export const STATUTORY_EPS_MONTHLY_CAP = "1250.00";
export const STATUTORY_EDLI_WAGE_CEILING = "15000.00";

export type IndiaPtStateCode =
  | "MH"
  | "KA"
  | "TN"
  | "WB"
  | "GJ"
  | "TS"
  | "AP"
  | "DL"
  | "UP"
  | "HR"
  | "RJ"
  | "PB"
  | "ZERO_PT";

export interface PayslipComputeInput {
  taxRegime?: TaxRegime;
  workerType: WorkerType;
  monthlyCtcOrFee: string;
  basicPercent: string;
  totalDays?: number;
  payableDays?: string;
  overtimeHrs?: string;
  hourlyPieceRate?: string;
  commissionSales?: string;
  commissionRatePercent?: string;
  bonusAmount?: string;
  periodMonth?: string; // YYYY-MM (used for Feb ₹300 PT in MH/KA, etc.)
  // India Statutory
  epfApplicable: boolean;
  epfWageCeiling?: string;
  epsEligible?: boolean;
  esiApplicable: boolean;
  esiContributionPeriodLocked?: boolean;
  isDisabledEmployee?: boolean;
  ptApplicable: boolean;
  ptStateCode?: IndiaPtStateCode;
  gender?: "M" | "F" | "O";
  employeeAgeYears?: number;
  contractorTdsRatePct?: string;
  taxRegimeChoice?: TaxRegimeChoice;
  section80C?: string;
  section80D?: string;
  hraExemption?: string;
  otherExemptions?: string;
  // US Statutory (US_SALES_TAX)
  usFilingStatus?: "SINGLE" | "MARRIED_JOINT" | "HEAD_OF_HOUSEHOLD";
  us401kPercent?: string;
  usYtdGrossWages?: string;
  usTaxYear?: number;
  // UK Statutory (UK_EU_VAT)
  ukTaxCode?: string; // e.g. "1257L"
  ukPensionEmployeePct?: string;
  ukPensionEmployerPct?: string;
  // Loans
  loanRemainingBalance?: string;
  loanMonthlyEmi?: string;
}

export interface PayslipBreakdown {
  taxRegime: TaxRegime;
  proRatedSalary: string;
  commissionOrOt: string;
  bonusPay: string;
  grossEarnings: string;
  epfWageBasis: string;
  employeeEpf: string;
  employerEpf: string; // Total 12% employer PF (EPF A/c 1 + EPS A/c 10) for DB compatibility
  employerEpfShare: string; // Account No. 1 (3.67% when capped at ₹15k, or 12% - EPS)
  employerEpsShare: string; // Account No. 10 (8.33% capped strictly at ₹1,250/mo)
  employerEdli: string; // Account No. 21 (0.50% capped at ₹15k = max ₹75/mo)
  employerEpfAdmin: string; // Account No. 2 (0.50% of PF wages)
  totalEmployerPfCost: string; // 13.00% statutory (EPF + EPS + EDLI + Admin)
  employeeEsi: string;
  employerEsi: string;
  professionalTax: string;
  gratuityAccrual: string; // 4.81% monthly provision (15/26 ÷ 12 of Basic)
  tdsWithheld: string; // India Sec 192/194 | US FITW | UK PAYE
  // Global statutory breakdown (populated for US/UK regimes)
  usSocialSecurityEe?: string;
  usSocialSecurityEr?: string;
  usMedicareEe?: string;
  usMedicareEr?: string;
  usFutaEr?: string;
  us401kDeferral?: string;
  ukEmployeeNi?: string;
  ukEmployerNi?: string;
  ukPensionEe?: string;
  ukPensionEr?: string;
  loanEmiDeducted: string;
  totalDeductions: string;
  totalEmployerStatutory: string;
  netPayable: string;
}

/**
 * Computes exact India EPF (12% EE) and Employer 13% statutory split:
 * - Employer EPS (A/c 10): 8.33% capped strictly at ₹15,000 wage (max ₹1,250.00/mo)
 * - Employer EPF (A/c 1): 12% of PF wage minus EPS share (3.67% at ₹15k = ₹550.50)
 * - Employer EDLI (A/c 21): 0.50% capped at ₹15,000 wage (max ₹75.00/mo)
 * - Employer Admin (A/c 2): 0.50% of PF wage
 */
export function computeIndiaEpfBreakdown(params: {
  basicWage: string;
  epfApplicable: boolean;
  epfWageCeiling?: string;
  epsEligible?: boolean;
}) {
  if (!params.epfApplicable) {
    return {
      epfWageBasis: d(0),
      employeeEpf: d(0),
      employerTotal12: d(0),
      employerEpfShare: d(0),
      employerEpsShare: d(0),
      employerEdli: d(0),
      employerEpfAdmin: d(0),
      totalEmployerPfCost: d(0),
    };
  }
  const basic = roundMoney(params.basicWage, 2);
  const ceiling = d(params.epfWageCeiling ?? DEFAULT_INDIA_EPF_WAGE_CEILING);
  const epfWageBasis = roundMoney(ceiling.gt(0) && basic.gt(ceiling) ? ceiling : basic, 2);

  const employeeEpf = roundMoney(mulMoney(epfWageBasis, "0.12", 4), 2);
  const employerTotal12 = roundMoney(mulMoney(epfWageBasis, "0.12", 4), 2);

  const epsEligible = params.epsEligible ?? true;
  const epsBasis = epfWageBasis.gt(STATUTORY_EPS_WAGE_CEILING)
    ? d(STATUTORY_EPS_WAGE_CEILING)
    : epfWageBasis;
  const rawEps = epsEligible ? roundMoney(mulMoney(epsBasis, "0.0833", 4), 2) : d(0);
  const employerEpsShare = rawEps.gt(STATUTORY_EPS_MONTHLY_CAP)
    ? d(STATUTORY_EPS_MONTHLY_CAP)
    : rawEps;
  const employerEpfShare = roundMoney(employerTotal12.minus(employerEpsShare), 2);

  const edliBasis = epfWageBasis.gt(STATUTORY_EDLI_WAGE_CEILING)
    ? d(STATUTORY_EDLI_WAGE_CEILING)
    : epfWageBasis;
  const employerEdli = roundMoney(mulMoney(edliBasis, "0.005", 4), 2);
  const employerEpfAdmin = roundMoney(mulMoney(epfWageBasis, "0.005", 4), 2);
  const totalEmployerPfCost = roundMoney(
    employerTotal12.plus(employerEdli).plus(employerEpfAdmin),
    2
  );

  return {
    epfWageBasis,
    employeeEpf,
    employerTotal12,
    employerEpfShare,
    employerEpsShare,
    employerEdli,
    employerEpfAdmin,
    totalEmployerPfCost,
  };
}

/**
 * ESIC Act statutory ESI calculator:
 * - Threshold: ₹21,000/mo (₹25,000/mo for Persons with Disabilities) evaluated on regular wages excl. OT
 * - Respects 6-month Contribution Period lock (Apr–Sep / Oct–Mar)
 * - Deducted on full gross earnings (0.75% EE / 3.25% ER) rounded UP to next whole rupee (ESIC Reg 51).
 */
export function computeIndiaEsiBreakdown(params: {
  regularMonthlyWage: string;
  grossEarnings: string;
  esiApplicable: boolean;
  isDisabledEmployee?: boolean;
  esiContributionPeriodLocked?: boolean;
}) {
  if (!params.esiApplicable) {
    return { eligible: false, employeeEsi: d(0), employerEsi: d(0) };
  }
  const threshold = params.isDisabledEmployee ? d("25000") : d("21000");
  const eligible =
    Boolean(params.esiContributionPeriodLocked) || d(params.regularMonthlyWage).lte(threshold);

  if (!eligible) {
    return { eligible: false, employeeEsi: d(0), employerEsi: d(0) };
  }

  const gross = d(params.grossEarnings);
  // ESIC statutory rounding: always round UP to the next higher rupee
  const employeeEsi = gross.times("0.0075").toDecimalPlaces(0, Decimal.ROUND_CEIL);
  const employerEsi = gross.times("0.0325").toDecimalPlaces(0, Decimal.ROUND_CEIL);
  return { eligible: true, employeeEsi, employerEsi };
}

/**
 * State-aware Indian Professional Tax calculator (max ₹2,500/year per Article 276(2) Constitution).
 */
export function computeIndiaProfessionalTax(params: {
  grossEarnings: string;
  ptApplicable: boolean;
  ptStateCode?: IndiaPtStateCode;
  periodMonth?: string;
  gender?: "M" | "F" | "O";
}): ReturnType<typeof d> {
  if (!params.ptApplicable) return d(0);
  const gross = d(params.grossEarnings);
  const isFeb = Boolean(params.periodMonth && params.periodMonth.endsWith("-02"));
  const state = params.ptStateCode;

  if (!state) {
    // Default compatible slab (> ₹15,000 -> ₹200; ₹300 in Feb for ₹2,500/yr cap)
    if (gross.lte("15000")) return d(0);
    return isFeb ? d("300.00") : d("200.00");
  }

  if (["DL", "UP", "HR", "RJ", "PB", "ZERO_PT"].includes(state)) {
    return d(0);
  }

  if (state === "MH") {
    if (params.gender === "F" && gross.lte("25000")) return d(0);
    if (gross.lte("7500")) return d(0);
    if (gross.lte("10000")) return d("175.00");
    return isFeb ? d("300.00") : d("200.00");
  }

  if (state === "KA") {
    if (gross.lt("25000")) return d(0);
    return isFeb ? d("300.00") : d("200.00");
  }

  if (state === "WB") {
    if (gross.lte("10000")) return d(0);
    if (gross.lte("15000")) return d("110.00");
    if (gross.lte("25000")) return d("130.00");
    if (gross.lte("40000")) return d("150.00");
    return d("200.00");
  }

  if (state === "GJ") {
    return gross.lt("12000") ? d(0) : d("200.00");
  }

  if (state === "TS" || state === "AP") {
    if (gross.lte("15000")) return d(0);
    if (gross.lte("20000")) return d("150.00");
    return d("200.00");
  }

  if (state === "TN") {
    if (gross.lte("7500")) return d(0);
    if (gross.lte("10000")) return d("115.00");
    if (gross.lte("12500")) return d("170.00");
    return d("208.00");
  }

  return gross.gt("15000") ? d("200.00") : d(0);
}

/**
 * Payment of Gratuity Act, 1972 helper:
 * - Monthly accrual: Basic+DA * (15/26) / 12 (~4.8077%)
 * - F&F payout: (Last Drawn Basic+DA * 15 / 26) * completedYears (>= 5 yrs continuous service; 4y 240d rule)
 * - Tax-exempt cap u/s 10(10): ₹20,00,000.
 */
export function computeIndiaGratuity(params: {
  monthlyBasicPlusDa: string;
  completedYears?: number;
  completedDaysRemainder?: number;
}) {
  const basic = roundMoney(params.monthlyBasicPlusDa, 2);
  const monthlyAccrual = roundMoney(divMoney(mulMoney(basic, 15, 6), 26 * 12, 6), 2);

  const yrs = params.completedYears ?? 0;
  const remDays = params.completedDaysRemainder ?? 0;
  const eligibleForPayout = yrs >= 5 || (yrs === 4 && remDays >= 240);
  const countedYears = remDays >= 183 ? yrs + 1 : yrs;

  const fullAndFinalGratuity = eligibleForPayout
    ? roundMoney(divMoney(mulMoney(basic, 15 * countedYears, 6), 26, 6), 2)
    : d(0);
  const taxExemptCap = d("2000000.00");
  const exemptGratuity = fullAndFinalGratuity.gt(taxExemptCap) ? taxExemptCap : fullAndFinalGratuity;
  const taxableGratuity = roundMoney(fullAndFinalGratuity.minus(exemptGratuity), 2);

  return {
    monthlyAccrual: toMoneyString(monthlyAccrual),
    eligibleForPayout,
    countedYears: eligibleForPayout ? countedYears : 0,
    fullAndFinalGratuity: toMoneyString(fullAndFinalGratuity),
    exemptGratuity: toMoneyString(exemptGratuity),
    taxableGratuity: toMoneyString(taxableGratuity),
  };
}

/**
 * US Federal Payroll Calculator (FICA SS 6.2% + Medicare 1.45% + Addl 0.9%, FUTA 0.6%, 401k, IRS Pub 15-T FITW).
 */
export function computeUsPayrollDeductions(params: {
  grossEarnings: string;
  usFilingStatus?: "SINGLE" | "MARRIED_JOINT" | "HEAD_OF_HOUSEHOLD";
  us401kPercent?: string;
  usYtdGrossWages?: string;
  usTaxYear?: number;
}) {
  const gross = roundMoney(params.grossEarnings, 2);
  const ytd = roundMoney(params.usYtdGrossWages ?? "0", 2);
  const taxYear = params.usTaxYear ?? 2026;

  // 401(k) pre-tax deferral (reduces FITW, NOT FICA)
  const pct401k = d(params.us401kPercent ?? "0");
  const deferral401k = pct401k.gt(0)
    ? roundMoney(mulMoney(gross, divMoney(pct401k, 100, 6), 4), 2)
    : d(0);

  // Social Security 6.2% EE + 6.2% ER up to annual wage base ($176,100 in 2025; $184,500 in 2026)
  const ssWageBase = taxYear >= 2026 ? d("184500") : d("176100");
  const ssRemainingRoom = ssWageBase.minus(ytd).gt(0) ? ssWageBase.minus(ytd) : d(0);
  const ssTaxable = gross.gt(ssRemainingRoom) ? ssRemainingRoom : gross;
  const ssEe = roundMoney(mulMoney(ssTaxable, "0.062", 4), 2);
  const ssEr = roundMoney(mulMoney(ssTaxable, "0.062", 4), 2);

  // Medicare 1.45% EE + 1.45% ER (no cap) + 0.9% Additional Medicare > $200,000 YTD
  const medBaseEe = roundMoney(mulMoney(gross, "0.0145", 4), 2);
  const medEr = roundMoney(mulMoney(gross, "0.0145", 4), 2);
  const newYtd = ytd.plus(gross);
  const addlMedThreshold = d("200000");
  let addlMedTaxable = d(0);
  if (newYtd.gt(addlMedThreshold)) {
    addlMedTaxable = ytd.gte(addlMedThreshold) ? gross : newYtd.minus(addlMedThreshold);
  }
  const addlMedEe = roundMoney(mulMoney(addlMedTaxable, "0.009", 4), 2);
  const medEe = roundMoney(medBaseEe.plus(addlMedEe), 2);

  // FUTA: 0.6% ER on first $7,000 YTD wages
  const futaCap = d("7000");
  const futaRoom = futaCap.minus(ytd).gt(0) ? futaCap.minus(ytd) : d(0);
  const futaTaxable = gross.gt(futaRoom) ? futaRoom : gross;
  const futaEr = roundMoney(mulMoney(futaTaxable, "0.006", 4), 2);

  // Federal Income Tax Withholding (IRS Pub 15-T annualized brackets)
  const status = params.usFilingStatus ?? "SINGLE";
  const stdDed =
    status === "MARRIED_JOINT" ? d("30000") : status === "HEAD_OF_HOUSEHOLD" ? d("22500") : d("15000");
  const annualTaxableRaw = gross.minus(deferral401k).times(12).minus(stdDed);
  const annualTaxable = annualTaxableRaw.gt(0) ? annualTaxableRaw : d(0);

  const brackets: Array<[number, number, number]> =
    status === "MARRIED_JOINT"
      ? [
          [0, 23850, 0.1],
          [23850, 96950, 0.12],
          [96950, 206700, 0.22],
          [206700, 394600, 0.24],
          [394600, 501050, 0.32],
          [501050, 751600, 0.35],
          [751600, Infinity, 0.37],
        ]
      : [
          [0, 11925, 0.1],
          [11925, 48475, 0.12],
          [48475, 103350, 0.22],
          [103350, 197300, 0.24],
          [197300, 250525, 0.32],
          [250525, 626350, 0.35],
          [626350, Infinity, 0.37],
        ];

  let annualFitw = d(0);
  for (const [low, high, rate] of brackets) {
    if (annualTaxable.gt(low)) {
      const cap = high === Infinity ? annualTaxable : annualTaxable.gt(high) ? d(high) : annualTaxable;
      annualFitw = annualFitw.plus(cap.minus(low).times(rate));
    }
  }
  const monthlyFitw = roundMoney(divMoney(annualFitw, 12, 4), 2);

  return {
    deferral401k,
    ssEe,
    ssEr,
    medEe,
    medEr,
    futaEr,
    monthlyFitw,
  };
}

/**
 * UK Payroll Calculator (FY 2025-26 / 2026-27 per UK Autumn Budget 2024):
 * - PAYE Income Tax (default tax code 1257L -> £12,570 personal allowance, tapered >£100k; 20%/40%/45%)
 * - Class 1 Employee NI: 8% (£12,570–£50,270) + 2% (>£50,270)
 * - Class 1 Employer NI: 15% above £5,000 Secondary Threshold (w.e.f. Apr 6, 2025!)
 * - Auto-Enrolment Workplace Pension: 5% EE + 3% ER on Qualifying Earnings (£6,240–£50,270/yr)
 */
export function computeUkPayrollDeductions(params: {
  grossEarnings: string;
  ukTaxCode?: string;
  ukPensionEmployeePct?: string;
  ukPensionEmployerPct?: string;
}) {
  const gross = roundMoney(params.grossEarnings, 2);
  const annualGross = gross.times(12);

  // Qualifying Earnings band (£520 – £4,189 per month)
  const qeLower = d("520.00");
  const qeUpper = d("4189.00");
  const pensionable = gross.gt(qeLower)
    ? (gross.gt(qeUpper) ? qeUpper : gross).minus(qeLower)
    : d(0);
  const eePct = divMoney(params.ukPensionEmployeePct ?? "5", 100, 6);
  const erPct = divMoney(params.ukPensionEmployerPct ?? "3", 100, 6);
  const pensionEe = roundMoney(mulMoney(pensionable, eePct, 4), 2);
  const pensionEr = roundMoney(mulMoney(pensionable, erPct, 4), 2);

  // Parse numeric tax code (e.g. "1257L" -> £12,570)
  const codeMatch = /^(\d+)/.exec((params.ukTaxCode ?? "1257L").trim().toUpperCase());
  let personalAllowance = codeMatch ? d(codeMatch[1]).times(10) : d("12570");
  // Personal Allowance tapers by £1 for every £2 of income above £100,000
  if (annualGross.gt("100000")) {
    const taper = annualGross.minus("100000").div(2);
    personalAllowance = personalAllowance.gt(taper) ? personalAllowance.minus(taper) : d(0);
  }

  const annualTaxableRaw = annualGross.minus(pensionEe.times(12)).minus(personalAllowance);
  const annualTaxable = annualTaxableRaw.gt(0) ? annualTaxableRaw : d(0);

  let annualPaye = d(0);
  const basicBand = d("37700"); // £12,570 to £50,270
  const higherTop = d("125140").minus(personalAllowance);
  if (annualTaxable.gt(0)) {
    const b1 = annualTaxable.gt(basicBand) ? basicBand : annualTaxable;
    annualPaye = annualPaye.plus(b1.times("0.20"));
  }
  if (annualTaxable.gt(basicBand)) {
    const cap2 = annualTaxable.gt(higherTop) ? higherTop : annualTaxable;
    annualPaye = annualPaye.plus(cap2.minus(basicBand).times("0.40"));
  }
  if (annualTaxable.gt(higherTop)) {
    annualPaye = annualPaye.plus(annualTaxable.minus(higherTop).times("0.45"));
  }
  const monthlyPaye = roundMoney(divMoney(annualPaye, 12, 4), 2);

  // Class 1 Employee NI: 8% (£1,048 - £4,189/mo) + 2% (> £4,189/mo)
  const ptMonthly = d("1048.00");
  const uelMonthly = d("4189.00");
  let employeeNi = d(0);
  if (gross.gt(ptMonthly)) {
    const band8 = (gross.gt(uelMonthly) ? uelMonthly : gross).minus(ptMonthly);
    employeeNi = employeeNi.plus(band8.times("0.08"));
  }
  if (gross.gt(uelMonthly)) {
    employeeNi = employeeNi.plus(gross.minus(uelMonthly).times("0.02"));
  }
  employeeNi = roundMoney(employeeNi, 2);

  // Class 1 Employer NI: 15% above £5,000/yr (£416.67/mo Secondary Threshold, w.e.f. Apr 6, 2025)
  const stMonthly = divMoney("5000", 12, 2);
  const employerNi = gross.gt(stMonthly)
    ? roundMoney(gross.minus(stMonthly).times("0.15"), 2)
    : d(0);

  return {
    monthlyPaye,
    employeeNi,
    employerNi,
    pensionEe,
    pensionEr,
  };
}

function getCalendarDaysInMonth(periodMonth: string): number {
  const m = /^(\d{4})-(\d{2})$/.exec(periodMonth.trim());
  if (!m) return 30;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
}

/**
 * Pure deterministic regime-aware payroll breakdown engine via decimal.js.
 * - INDIA_GST: Statutory ₹15,000 EPF ceiling (configurable), 3.67% EPF + 8.33% EPS (₹1,250 cap) +
 *   0.50% EDLI + 0.50% Admin, ESIC rupee-ceil & ₹25k disability cap, state PT slabs, Gratuity accrual,
 *   and FY 2025-26/2026-27 Sec 192 Income Tax with Sec 87A Marginal Relief, Surcharge, & Bonus inclusion.
 * - US_SALES_TAX: IRS Pub 15-T FITW, FICA (SS + Medicare + Addl Medicare), FUTA, 401(k).
 * - UK_EU_VAT: HMRC PAYE (1257L), Class 1 NI (8%/2% EE, 15% ER > £5,000), Auto-Enrolment Pension.
 */
export function computePayslipBreakdown(input: PayslipComputeInput): PayslipBreakdown {
  const regime: TaxRegime = input.taxRegime ?? "INDIA_GST";
  const defaultDays = input.periodMonth ? getCalendarDaysInMonth(input.periodMonth) : 30;
  const totalDays = d(input.totalDays ?? defaultDays);
  const payableDays = d(input.payableDays ?? totalDays.toString());
  const ratio = totalDays.gt(0) ? divMoney(payableDays, totalDays, 8) : d(1);

  const proRatedSalary = roundMoney(mulMoney(input.monthlyCtcOrFee, ratio, 4), 2);
  const otPay = mulMoney(input.overtimeHrs ?? "0", input.hourlyPieceRate ?? "0", 4);
  const commissionPay = mulMoney(
    input.commissionSales ?? "0",
    divMoney(input.commissionRatePercent ?? "0", 100, 6),
    4
  );
  const bonusPay = input.bonusAmount && d(input.bonusAmount).gt(0)
    ? roundMoney(input.bonusAmount, 2)
    : d(0);
  const commissionOrOt = roundMoney(otPay.plus(commissionPay).plus(bonusPay), 2);
  const regularGrossExclBonus = roundMoney(proRatedSalary.plus(otPay).plus(commissionPay), 2);
  const grossEarnings = roundMoney(proRatedSalary.plus(commissionOrOt), 2);

  const loanAvail = d(input.loanRemainingBalance ?? "0");
  const loanReq = d(input.loanMonthlyEmi ?? "0");
  const loanEmiDeducted = roundMoney(
    loanAvail.gt(0) ? (loanAvail.lt(loanReq) ? loanAvail : loanReq) : 0,
    2
  );

  // Contractors (194C/194J in India; 1099-NEC no withholding in US; gross in UK/Global)
  if (input.workerType === "CONTRACTOR") {
    const defaultRate = regime === "INDIA_GST" ? "10" : "0";
    const tdsWithheld = roundMoney(
      mulMoney(grossEarnings, divMoney(input.contractorTdsRatePct ?? defaultRate, 100, 6), 4),
      2
    );
    const totalDeductions = roundMoney(tdsWithheld.plus(loanEmiDeducted), 2);
    const netPayable = roundMoney(grossEarnings.minus(totalDeductions), 2);
    return {
      taxRegime: regime,
      proRatedSalary: toMoneyString(proRatedSalary),
      commissionOrOt: toMoneyString(commissionOrOt),
      bonusPay: toMoneyString(bonusPay),
      grossEarnings: toMoneyString(grossEarnings),
      epfWageBasis: "0.00",
      employeeEpf: "0.00",
      employerEpf: "0.00",
      employerEpfShare: "0.00",
      employerEpsShare: "0.00",
      employerEdli: "0.00",
      employerEpfAdmin: "0.00",
      totalEmployerPfCost: "0.00",
      employeeEsi: "0.00",
      employerEsi: "0.00",
      professionalTax: "0.00",
      gratuityAccrual: "0.00",
      tdsWithheld: toMoneyString(tdsWithheld),
      loanEmiDeducted: toMoneyString(loanEmiDeducted),
      totalDeductions: toMoneyString(totalDeductions),
      totalEmployerStatutory: "0.00",
      netPayable: toMoneyString(netPayable.lt(0) ? d(0) : netPayable),
    };
  }

  // US PAYROLL ENGINE
  if (regime === "US_SALES_TAX") {
    const us = computeUsPayrollDeductions({
      grossEarnings: grossEarnings.toFixed(2),
      usFilingStatus: input.usFilingStatus,
      us401kPercent: input.us401kPercent,
      usYtdGrossWages: input.usYtdGrossWages,
      usTaxYear: input.usTaxYear,
    });
    const totalDeductions = roundMoney(
      sumMoney([us.monthlyFitw, us.ssEe, us.medEe, us.deferral401k, loanEmiDeducted]),
      2
    );
    const totalEmployerStatutory = roundMoney(sumMoney([us.ssEr, us.medEr, us.futaEr]), 2);
    const netPayable = roundMoney(grossEarnings.minus(totalDeductions), 2);

    return {
      taxRegime: regime,
      proRatedSalary: toMoneyString(proRatedSalary),
      commissionOrOt: toMoneyString(commissionOrOt),
      bonusPay: toMoneyString(bonusPay),
      grossEarnings: toMoneyString(grossEarnings),
      epfWageBasis: "0.00",
      employeeEpf: "0.00",
      employerEpf: "0.00",
      employerEpfShare: "0.00",
      employerEpsShare: "0.00",
      employerEdli: "0.00",
      employerEpfAdmin: "0.00",
      totalEmployerPfCost: "0.00",
      employeeEsi: "0.00",
      employerEsi: "0.00",
      professionalTax: "0.00",
      gratuityAccrual: "0.00",
      tdsWithheld: toMoneyString(us.monthlyFitw),
      usSocialSecurityEe: toMoneyString(us.ssEe),
      usSocialSecurityEr: toMoneyString(us.ssEr),
      usMedicareEe: toMoneyString(us.medEe),
      usMedicareEr: toMoneyString(us.medEr),
      usFutaEr: toMoneyString(us.futaEr),
      us401kDeferral: toMoneyString(us.deferral401k),
      loanEmiDeducted: toMoneyString(loanEmiDeducted),
      totalDeductions: toMoneyString(totalDeductions),
      totalEmployerStatutory: toMoneyString(totalEmployerStatutory),
      netPayable: toMoneyString(netPayable.lt(0) ? d(0) : netPayable),
    };
  }

  // UK PAYROLL ENGINE
  if (regime === "UK_EU_VAT") {
    const uk = computeUkPayrollDeductions({
      grossEarnings: grossEarnings.toFixed(2),
      ukTaxCode: input.ukTaxCode,
      ukPensionEmployeePct: input.ukPensionEmployeePct,
      ukPensionEmployerPct: input.ukPensionEmployerPct,
    });
    const totalDeductions = roundMoney(
      sumMoney([uk.monthlyPaye, uk.employeeNi, uk.pensionEe, loanEmiDeducted]),
      2
    );
    const totalEmployerStatutory = roundMoney(sumMoney([uk.employerNi, uk.pensionEr]), 2);
    const netPayable = roundMoney(grossEarnings.minus(totalDeductions), 2);

    return {
      taxRegime: regime,
      proRatedSalary: toMoneyString(proRatedSalary),
      commissionOrOt: toMoneyString(commissionOrOt),
      bonusPay: toMoneyString(bonusPay),
      grossEarnings: toMoneyString(grossEarnings),
      epfWageBasis: "0.00",
      employeeEpf: "0.00",
      employerEpf: "0.00",
      employerEpfShare: "0.00",
      employerEpsShare: "0.00",
      employerEdli: "0.00",
      employerEpfAdmin: "0.00",
      totalEmployerPfCost: "0.00",
      employeeEsi: "0.00",
      employerEsi: "0.00",
      professionalTax: "0.00",
      gratuityAccrual: "0.00",
      tdsWithheld: toMoneyString(uk.monthlyPaye),
      ukEmployeeNi: toMoneyString(uk.employeeNi),
      ukEmployerNi: toMoneyString(uk.employerNi),
      ukPensionEe: toMoneyString(uk.pensionEe),
      ukPensionEr: toMoneyString(uk.pensionEr),
      loanEmiDeducted: toMoneyString(loanEmiDeducted),
      totalDeductions: toMoneyString(totalDeductions),
      totalEmployerStatutory: toMoneyString(totalEmployerStatutory),
      netPayable: toMoneyString(netPayable.lt(0) ? d(0) : netPayable),
    };
  }

  // GLOBAL_CUSTOM
  if (regime === "GLOBAL_CUSTOM") {
    const totalDeductions = roundMoney(loanEmiDeducted, 2);
    const netPayable = roundMoney(grossEarnings.minus(totalDeductions), 2);
    return {
      taxRegime: regime,
      proRatedSalary: toMoneyString(proRatedSalary),
      commissionOrOt: toMoneyString(commissionOrOt),
      bonusPay: toMoneyString(bonusPay),
      grossEarnings: toMoneyString(grossEarnings),
      epfWageBasis: "0.00",
      employeeEpf: "0.00",
      employerEpf: "0.00",
      employerEpfShare: "0.00",
      employerEpsShare: "0.00",
      employerEdli: "0.00",
      employerEpfAdmin: "0.00",
      totalEmployerPfCost: "0.00",
      employeeEsi: "0.00",
      employerEsi: "0.00",
      professionalTax: "0.00",
      gratuityAccrual: "0.00",
      tdsWithheld: "0.00",
      loanEmiDeducted: toMoneyString(loanEmiDeducted),
      totalDeductions: toMoneyString(totalDeductions),
      totalEmployerStatutory: "0.00",
      netPayable: toMoneyString(netPayable.lt(0) ? d(0) : netPayable),
    };
  }

  // INDIA_GST PAYROLL ENGINE (FY 2025-26 / FY 2026-27)
  const basicWage = roundMoney(
    mulMoney(proRatedSalary, divMoney(input.basicPercent, 100, 6), 4),
    2
  );

  const epf = computeIndiaEpfBreakdown({
    basicWage: basicWage.toFixed(2),
    epfApplicable: input.epfApplicable,
    epfWageCeiling: input.epfWageCeiling,
    epsEligible: input.epsEligible,
  });

  const esi = computeIndiaEsiBreakdown({
    regularMonthlyWage: proRatedSalary.toFixed(2),
    grossEarnings: grossEarnings.toFixed(2),
    esiApplicable: input.esiApplicable,
    isDisabledEmployee: input.isDisabledEmployee,
    esiContributionPeriodLocked: input.esiContributionPeriodLocked,
  });

  const professionalTax = computeIndiaProfessionalTax({
    grossEarnings: grossEarnings.toFixed(2),
    ptApplicable: input.ptApplicable,
    ptStateCode: input.ptStateCode,
    periodMonth: input.periodMonth,
    gender: input.gender,
  });

  const gratuity = computeIndiaGratuity({ monthlyBasicPlusDa: basicWage.toFixed(2) });

  // Section 192 Income Tax: compute annual tax on regular income, plus incremental tax on one-time bonus!
  const taxEx = {
    section80C: input.section80C ?? "0",
    section80D: input.section80D ?? "0",
    hraExemption: input.hraExemption ?? "0",
    otherExemptions: input.otherExemptions ?? "0",
  };
  const regularAnnualIncome = regularGrossExclBonus.times(12);
  const baseAnnualTax = computeIndiaAnnualIncomeTax({
    grossAnnualIncome: regularAnnualIncome.toFixed(2),
    regime: input.taxRegimeChoice ?? "NEW",
    isSalaried: true,
    ageYears: input.employeeAgeYears ?? 30,
    exemptions: taxEx,
  });

  let bonusTax = d(0);
  if (bonusPay.gt(0)) {
    const withBonusAnnualTax = computeIndiaAnnualIncomeTax({
      grossAnnualIncome: regularAnnualIncome.plus(bonusPay).toFixed(2),
      regime: input.taxRegimeChoice ?? "NEW",
      isSalaried: true,
      ageYears: input.employeeAgeYears ?? 30,
      exemptions: taxEx,
    });
    bonusTax = roundMoney(
      d(withBonusAnnualTax.totalAnnualTax).minus(d(baseAnnualTax.totalAnnualTax)),
      2
    );
    if (bonusTax.lt(0)) bonusTax = d(0);
  }

  const tdsWithheld = roundMoney(
    divMoney(baseAnnualTax.totalAnnualTax, 12, 4).plus(bonusTax),
    2
  );

  const totalDeductions = roundMoney(
    sumMoney([epf.employeeEpf, esi.employeeEsi, professionalTax, tdsWithheld, loanEmiDeducted]),
    2
  );
  const totalEmployerStatutory = roundMoney(
    epf.totalEmployerPfCost.plus(esi.employerEsi),
    2
  );
  const netPayable = roundMoney(grossEarnings.minus(totalDeductions), 2);

  return {
    taxRegime: regime,
    proRatedSalary: toMoneyString(proRatedSalary),
    commissionOrOt: toMoneyString(commissionOrOt),
    bonusPay: toMoneyString(bonusPay),
    grossEarnings: toMoneyString(grossEarnings),
    epfWageBasis: toMoneyString(epf.epfWageBasis),
    employeeEpf: toMoneyString(epf.employeeEpf),
    employerEpf: toMoneyString(epf.employerTotal12),
    employerEpfShare: toMoneyString(epf.employerEpfShare),
    employerEpsShare: toMoneyString(epf.employerEpsShare),
    employerEdli: toMoneyString(epf.employerEdli),
    employerEpfAdmin: toMoneyString(epf.employerEpfAdmin),
    totalEmployerPfCost: toMoneyString(epf.totalEmployerPfCost),
    employeeEsi: toMoneyString(esi.employeeEsi),
    employerEsi: toMoneyString(esi.employerEsi),
    professionalTax: toMoneyString(professionalTax),
    gratuityAccrual: gratuity.monthlyAccrual,
    tdsWithheld: toMoneyString(tdsWithheld),
    loanEmiDeducted: toMoneyString(loanEmiDeducted),
    totalDeductions: toMoneyString(totalDeductions),
    totalEmployerStatutory: toMoneyString(totalEmployerStatutory),
    netPayable: toMoneyString(netPayable.lt(0) ? d(0) : netPayable),
  };
}

export async function executePayrollRun(params: {
  organizationId: string;
  periodMonth: string; // YYYY-MM
  payDate: string;
  salaryExpenseAccountId: string;
  statutoryPayableAccountId: string;
  salaryPayableOrBankAccountId: string;
  loanRecoveryAccountId?: string;
  ptStateCode?: IndiaPtStateCode;
  runType?: "REGULAR" | "OFF_CYCLE" | "BONUS" | "FULL_AND_FINAL";
  personId?: string;
  bonusAmount?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true, activeTaxRegime: true },
    });

    const people = await tx.person.findMany({
      where: {
        organizationId: params.organizationId,
        isActive: true,
        ...(params.personId ? { id: params.personId } : {}),
      },
      include: {
        attendance: { where: { periodMonth: params.periodMonth } },
        loans: {
          where: { status: "ACTIVE" },
          include: {
            repayments: { where: { isDeducted: false }, orderBy: { dueDate: "asc" }, take: 1 },
          },
        },
        taxDeclarations: { orderBy: { updatedAt: "desc" }, take: 1 },
      },
      orderBy: { employeeCode: "asc" },
    });

    if (people.length === 0) {
      throw new Error("No active people found for payroll");
    }

    const periodMatch = /^(\d{4})-(\d{2})$/.exec(params.periodMonth.trim());
    const periodYear = periodMatch ? Number(periodMatch[1]) : new Date(params.payDate).getUTCFullYear();
    const periodMon = periodMatch ? Number(periodMatch[2]) : new Date(params.payDate).getUTCMonth() + 1;
    const periodStart = new Date(Date.UTC(periodYear, periodMon - 1, 1, 0, 0, 0, 0));
    const periodEnd = new Date(Date.UTC(periodYear, periodMon, 0, 23, 59, 59, 999));
    const calendarDays = getCalendarDaysInMonth(params.periodMonth);

    const runNumber = await generateDocumentNumber(params.organizationId, "PAYROLL_RUN", "PAY", tx);

    let totalGross = d(0);
    let totalDeductions = d(0);
    let totalEmployerContrib = d(0);
    let totalNetPay = d(0);
    let totalStatutoryEmployee = d(0);
    let totalLoanRecovery = d(0);

    const voucherLines: Array<{
      accountId: string;
      costCentreId?: string | null;
      partyRef?: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    const payslipPayloads: Array<{
      personId: string;
      breakdown: PayslipBreakdown;
      activeLoanId?: string;
    }> = [];

    for (const person of people) {
      const att = person.attendance[0];
      const loan = person.loans[0];
      const poi = person.taxDeclarations[0];

      // Period-scoped salesperson commission (non-cancelled invoices within periodMonth ONLY!)
      let commissionSales = "0";
      if (person.workerType === "SALESPERSON" && d(person.commissionRatePercent.toString()).gt(0)) {
        const invoices = await tx.salesInvoice.findMany({
          where: {
            organizationId: params.organizationId,
            status: { not: "CANCELLED" },
            invoiceDate: { gte: periodStart, lte: periodEnd },
            customer: { salespersonRef: person.employeeCode },
          },
          select: { subtotal: true },
        });
        commissionSales = sumMoney(invoices.map((i) => i.subtotal.toString())).toFixed(2);
      }

      // Bonus is now passed INSIDE computePayslipBreakdown so Sec 192 / FITW / PAYE taxes it accurately!
      const breakdown = computePayslipBreakdown({
        taxRegime: org.activeTaxRegime,
        workerType: person.workerType,
        monthlyCtcOrFee: person.monthlyCtcOrFee.toString(),
        basicPercent: person.basicPercent.toString(),
        totalDays: att?.totalDays ?? calendarDays,
        payableDays: att?.payableDays.toString() ?? String(calendarDays),
        overtimeHrs: att?.overtimeHrs.toString() ?? "0",
        hourlyPieceRate: person.hourlyPieceRate.toString(),
        commissionSales,
        commissionRatePercent: person.commissionRatePercent.toString(),
        bonusAmount: params.bonusAmount,
        periodMonth: params.periodMonth,
        epfApplicable: person.epfApplicable,
        epfWageCeiling: person.epfWageCeiling.toString(),
        esiApplicable: person.esiApplicable,
        ptApplicable: person.ptApplicable,
        ptStateCode: params.ptStateCode,
        contractorTdsRatePct: person.contractorTdsRatePct.toString(),
        taxRegimeChoice: poi?.taxRegimeChoice ?? "NEW",
        section80C: poi?.section80C.toString() ?? "0",
        section80D: poi?.section80D.toString() ?? "0",
        hraExemption: poi?.hraExemption.toString() ?? "0",
        otherExemptions: poi?.otherExemptions.toString() ?? "0",
        loanRemainingBalance: loan?.remainingBalance.toString() ?? "0",
        loanMonthlyEmi:
          params.runType === "FULL_AND_FINAL"
            ? loan?.remainingBalance.toString() ?? "0"
            : loan?.monthlyEmi.toString() ?? "0",
      });

      const empContrib = d(breakdown.totalEmployerStatutory);
      const personExpense = roundMoney(d(breakdown.grossEarnings).plus(empContrib), 2);
      const employeeStatutory = roundMoney(
        d(breakdown.totalDeductions).minus(d(breakdown.loanEmiDeducted)),
        2
      );

      totalGross = totalGross.plus(d(breakdown.grossEarnings));
      totalDeductions = totalDeductions.plus(d(breakdown.totalDeductions));
      totalEmployerContrib = totalEmployerContrib.plus(empContrib);
      totalNetPay = totalNetPay.plus(d(breakdown.netPayable));
      totalLoanRecovery = totalLoanRecovery.plus(d(breakdown.loanEmiDeducted));
      totalStatutoryEmployee = totalStatutoryEmployee.plus(employeeStatutory);

      if (personExpense.gt(0)) {
        voucherLines.push({
          accountId: params.salaryExpenseAccountId,
          costCentreId: person.costCentreId ?? null,
          partyRef: person.id,
          debitAmount: toDbDecimal(personExpense),
          creditAmount: "0.0000",
          narration: `Payroll Cost: ${person.employeeCode} (${person.fullName})`,
        });
      }

      if (loan && d(breakdown.loanEmiDeducted).gt(0)) {
        const nextRem = d(loan.remainingBalance.toString()).minus(breakdown.loanEmiDeducted);
        await tx.loanAdvance.update({
          where: { id: loan.id },
          data: {
            remainingBalance: toDbDecimal(nextRem.lt(0) ? 0 : nextRem),
            status: nextRem.lte(0) ? "CLOSED" : "ACTIVE",
          },
        });
        if (loan.repayments?.[0]) {
          await tx.loanRepaymentSchedule.update({
            where: { id: loan.repayments[0].id },
            data: { isDeducted: true, deductedAt: new Date() },
          });
        }
      }

      payslipPayloads.push({
        personId: person.id,
        breakdown,
        activeLoanId: loan?.id,
      });
    }

    const totalStatutoryPayable = roundMoney(totalStatutoryEmployee.plus(totalEmployerContrib), 2);
    if (totalStatutoryPayable.gt(0)) {
      voucherLines.push({
        accountId: params.statutoryPayableAccountId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totalStatutoryPayable),
        narration: `Statutory Payroll Payables (${org.activeTaxRegime} — ${params.periodMonth})`,
      });
    }

    if (totalNetPay.gt(0)) {
      voucherLines.push({
        accountId: params.salaryPayableOrBankAccountId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totalNetPay),
        narration: `Net Salaries Payable (${runNumber})`,
      });
    }

    // Fix Double-Entry: Credit Staff Loan Asset separately from Net Salaries Payable!
    if (totalLoanRecovery.gt(0)) {
      const staffLoanAssetAcc =
        params.loanRecoveryAccountId ??
        (
          await tx.ledgerAccount.findFirst({
            where: {
              organizationId: params.organizationId,
              isActive: true,
              group: { code: "GRP-LOAN-ADV" },
              taxCode: null,
            },
            orderBy: { code: "asc" },
          })
        )?.id ??
        (
          await tx.ledgerAccount.findFirst({
            where: {
              organizationId: params.organizationId,
              isActive: true,
              group: { code: "GRP-LOAN-ADV" },
            },
            orderBy: { code: "asc" },
          })
        )?.id ??
        params.salaryPayableOrBankAccountId;

      voucherLines.push({
        accountId: staffLoanAssetAcc,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totalLoanRecovery),
        narration: `Staff Loan EMI Recovery (${runNumber})`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "PAYROLL",
        postingDate: params.payDate,
        referenceNumber: runNumber,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Unified Payroll Run ${runNumber} (${params.periodMonth})`,
        postImmediately: true,
        sourceEntityType: "PayrollRun",
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const buildPayslipLines = (b: PayslipBreakdown) => {
      const rows: Array<{
        code: string;
        label: string;
        kind: "EARNING" | "DEDUCTION" | "EMPLOYER_CONTRIBUTION";
        amount: string;
      }> = [
        { code: "SAL", label: "Pro-Rated Salary/Fee", kind: "EARNING", amount: toDbDecimal(b.proRatedSalary) },
      ];
      if (d(b.commissionOrOt).gt(0)) {
        rows.push({ code: "COMM_OT", label: "Commission / OT / Bonus", kind: "EARNING", amount: toDbDecimal(b.commissionOrOt) });
      }
      if (b.taxRegime === "INDIA_GST") {
        if (d(b.employeeEpf).gt(0)) rows.push({ code: "EPF_EE", label: "Employee EPF (12%)", kind: "DEDUCTION", amount: toDbDecimal(b.employeeEpf) });
        if (d(b.employerEpfShare).gt(0)) rows.push({ code: "EPF_ER_367", label: "Employer EPF (A/c 1 — 3.67%+)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.employerEpfShare) });
        if (d(b.employerEpsShare).gt(0)) rows.push({ code: "EPS_ER_833", label: "Employer EPS (A/c 10 — 8.33% cap ₹1,250)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.employerEpsShare) });
        if (d(b.employerEdli).gt(0)) rows.push({ code: "EDLI_050", label: "Employer EDLI (A/c 21 — 0.50%)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.employerEdli) });
        if (d(b.employerEpfAdmin).gt(0)) rows.push({ code: "EPF_ADMIN_050", label: "EPF Admin Charges (A/c 2 — 0.50%)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.employerEpfAdmin) });
        if (d(b.employeeEsi).gt(0)) rows.push({ code: "ESI_EE", label: "Employee ESI (0.75%)", kind: "DEDUCTION", amount: toDbDecimal(b.employeeEsi) });
        if (d(b.employerEsi).gt(0)) rows.push({ code: "ESI_ER", label: "Employer ESI (3.25%)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.employerEsi) });
        if (d(b.professionalTax).gt(0)) rows.push({ code: "PT", label: "Professional Tax", kind: "DEDUCTION", amount: toDbDecimal(b.professionalTax) });
      } else if (b.taxRegime === "US_SALES_TAX") {
        if (d(b.usSocialSecurityEe).gt(0)) rows.push({ code: "FICA_SS_EE", label: "Social Security (6.2% EE)", kind: "DEDUCTION", amount: toDbDecimal(b.usSocialSecurityEe!) });
        if (d(b.usMedicareEe).gt(0)) rows.push({ code: "FICA_MED_EE", label: "Medicare (1.45%+ EE)", kind: "DEDUCTION", amount: toDbDecimal(b.usMedicareEe!) });
        if (d(b.us401kDeferral).gt(0)) rows.push({ code: "401K_EE", label: "401(k) Pre-Tax Deferral", kind: "DEDUCTION", amount: toDbDecimal(b.us401kDeferral!) });
        if (d(b.usSocialSecurityEr).gt(0)) rows.push({ code: "FICA_SS_ER", label: "Employer Social Security (6.2%)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.usSocialSecurityEr!) });
        if (d(b.usMedicareEr).gt(0)) rows.push({ code: "FICA_MED_ER", label: "Employer Medicare (1.45%)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.usMedicareEr!) });
        if (d(b.usFutaEr).gt(0)) rows.push({ code: "FUTA_ER", label: "Employer FUTA (0.6%)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.usFutaEr!) });
      } else if (b.taxRegime === "UK_EU_VAT") {
        if (d(b.ukEmployeeNi).gt(0)) rows.push({ code: "NI_EE", label: "Employee Class 1 NI (8%/2%)", kind: "DEDUCTION", amount: toDbDecimal(b.ukEmployeeNi!) });
        if (d(b.ukEmployerNi).gt(0)) rows.push({ code: "NI_ER", label: "Employer Class 1 NI (15% >£5k)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.ukEmployerNi!) });
        if (d(b.ukPensionEe).gt(0)) rows.push({ code: "PENSION_EE", label: "Workplace Pension (EE)", kind: "DEDUCTION", amount: toDbDecimal(b.ukPensionEe!) });
        if (d(b.ukPensionEr).gt(0)) rows.push({ code: "PENSION_ER", label: "Workplace Pension (ER)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(b.ukPensionEr!) });
      }
      if (d(b.tdsWithheld).gt(0)) {
        const taxLabel =
          b.taxRegime === "US_SALES_TAX"
            ? "Federal Income Tax (FITW)"
            : b.taxRegime === "UK_EU_VAT"
              ? "PAYE Income Tax"
              : "TDS / Income Tax (Sec 192/194)";
        rows.push({ code: "TDS", label: taxLabel, kind: "DEDUCTION", amount: toDbDecimal(b.tdsWithheld) });
      }
      if (d(b.loanEmiDeducted).gt(0)) {
        rows.push({ code: "LOAN", label: "Loan EMI Recovery", kind: "DEDUCTION", amount: toDbDecimal(b.loanEmiDeducted) });
      }
      return rows;
    };

    const payrollRun = await tx.payrollRun.create({
      data: {
        organizationId: params.organizationId,
        runNumber,
        periodMonth: params.periodMonth,
        payDate: new Date(params.payDate),
        totalGross: toDbDecimal(totalGross),
        totalDeductions: toDbDecimal(totalDeductions),
        totalEmployerContrib: toDbDecimal(totalEmployerContrib),
        totalNetPay: toDbDecimal(totalNetPay),
        voucherId: voucher.id,
        payslips: {
          create: payslipPayloads.map(({ personId, breakdown }) => ({
            personId,
            grossEarnings: toDbDecimal(breakdown.grossEarnings),
            epfWageBasis: toDbDecimal(breakdown.epfWageBasis),
            employeeEpf: toDbDecimal(breakdown.employeeEpf),
            employerEpf: toDbDecimal(breakdown.employerEpf),
            employeeEsi: toDbDecimal(breakdown.employeeEsi),
            employerEsi: toDbDecimal(breakdown.employerEsi),
            professionalTax: toDbDecimal(breakdown.professionalTax),
            tdsWithheld: toDbDecimal(breakdown.tdsWithheld),
            loanEmiDeducted: toDbDecimal(breakdown.loanEmiDeducted),
            commissionOrOt: toDbDecimal(breakdown.commissionOrOt),
            totalDeductions: toDbDecimal(breakdown.totalDeductions),
            netPayable: toDbDecimal(breakdown.netPayable),
            lines: {
              create: buildPayslipLines(breakdown),
            },
          })),
        },
      },
      include: {
        payslips: { include: { person: true } },
        voucher: true,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PayrollRun",
        entityId: payrollRun.id,
        action: "POST",
        nextJson: { runNumber, periodMonth: params.periodMonth, totalNetPay: payrollRun.totalNetPay },
        reason: `Posted Payroll Run ${runNumber} for ${params.periodMonth}`,
        actorId: params.actorId,
      },
      tx
    );

    return payrollRun;
  }, { maxWait: 10000, timeout: 30000 });
}

export async function loadRegimePayHeadPresets(
  organizationId: string,
  regime: "INDIA_GST" | "US_SALES_TAX" | "UK_EU_VAT" | "GLOBAL_CUSTOM"
) {
  const presets: Record<
    typeof regime,
    Array<{ code: string; name: string; kind: "EARNING" | "DEDUCTION" | "EMPLOYER_CONTRIBUTION"; isTaxable: boolean }>
  > = {
    INDIA_GST: [
      { code: "BASIC", name: "Basic Salary", kind: "EARNING", isTaxable: true },
      { code: "HRA", name: "House Rent Allowance (HRA)", kind: "EARNING", isTaxable: true },
      { code: "SPEC_ALW", name: "Special Allowance", kind: "EARNING", isTaxable: true },
      { code: "EPF_EE", name: "Employee EPF (12% ₹15k Statutory Cap)", kind: "DEDUCTION", isTaxable: false },
      { code: "EPF_ER_367", name: "Employer EPF (A/c 1 — 3.67%)", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "EPS_ER_833", name: "Employer EPS (A/c 10 — 8.33% cap ₹1,250)", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "EDLI_050", name: "Employer EDLI & Admin (0.5% + 0.5%)", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "ESI_EE", name: "Employee ESI (0.75%)", kind: "DEDUCTION", isTaxable: false },
      { code: "ESI_ER", name: "Employer ESI (3.25%)", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "PT", name: "Professional Tax (State Slabs)", kind: "DEDUCTION", isTaxable: false },
      { code: "TDS_SAL", name: "Salary TDS (Sec 192)", kind: "DEDUCTION", isTaxable: false },
    ],
    US_SALES_TAX: [
      { code: "BASE_PAY", name: "Base Salary / Hourly Pay", kind: "EARNING", isTaxable: true },
      { code: "OT_PAY", name: "Overtime (1.5x)", kind: "EARNING", isTaxable: true },
      { code: "FED_WH", name: "Federal Income Tax Withholding (Pub 15-T)", kind: "DEDUCTION", isTaxable: false },
      { code: "FICA_EE", name: "FICA Employee (6.2% SS + 1.45% Med)", kind: "DEDUCTION", isTaxable: false },
      { code: "FICA_ER", name: "FICA Employer + FUTA", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "401K_EE", name: "401(k) Pre-Tax Deferral", kind: "DEDUCTION", isTaxable: false },
    ],
    UK_EU_VAT: [
      { code: "BASE_GBP", name: "Base Salary", kind: "EARNING", isTaxable: true },
      { code: "PAYE", name: "PAYE Income Tax (1257L)", kind: "DEDUCTION", isTaxable: false },
      { code: "NI_EE", name: "Employee Class 1 NI (8% / 2%)", kind: "DEDUCTION", isTaxable: false },
      { code: "NI_ER", name: "Employer Class 1 NI (15% > £5k)", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "PENSION_EE", name: "Workplace Pension (5% EE)", kind: "DEDUCTION", isTaxable: false },
      { code: "PENSION_ER", name: "Workplace Pension (3% ER)", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
    ],
    GLOBAL_CUSTOM: [
      { code: "BASE", name: "Base Compensation", kind: "EARNING", isTaxable: true },
      { code: "BONUS", name: "Performance Bonus", kind: "EARNING", isTaxable: true },
      { code: "TAX_WH", name: "Income Tax Withholding", kind: "DEDUCTION", isTaxable: false },
    ],
  };

  const created = [];
  for (const p of presets[regime]) {
    const comp = await prisma.salaryComponent.upsert({
      where: { organizationId_code: { organizationId, code: p.code } },
      create: { organizationId, ...p },
      update: { name: p.name, kind: p.kind, isTaxable: p.isTaxable },
    });
    created.push(comp);
  }
  return created;
}

export async function disbursePayrollRun(params: {
  organizationId: string;
  payrollRunId: string;
  paymentDate: string;
  salaryPayableAccountId: string;
  bankAccountId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const run = await tx.payrollRun.findFirstOrThrow({
      where: { id: params.payrollRunId, organizationId: params.organizationId },
    });
    const netPay = d(run.totalNetPay.toString());
    if (netPay.lte(0)) throw new Error("Payroll run net pay must be > 0");

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "PAYMENT",
        postingDate: params.paymentDate,
        referenceNumber: `DISB-${run.runNumber}`,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Salary Disbursement for ${run.runNumber} (${run.periodMonth})`,
        postImmediately: true,
        sourceEntityType: "PayrollDisbursement",
        sourceEntityId: run.id,
        lines: [
          {
            accountId: params.salaryPayableAccountId,
            debitAmount: toDbDecimal(netPay),
            creditAmount: "0.0000",
            narration: `Clear Net Salaries Payable (${run.runNumber})`,
          },
          {
            accountId: params.bankAccountId,
            debitAmount: "0.0000",
            creditAmount: toDbDecimal(netPay),
            narration: `Bank Transfer for ${run.periodMonth} Payroll`,
          },
        ],
      },
      params.actorId,
      tx
    );

    return voucher;
  });
}

export async function reversePayrollRun(params: {
  organizationId: string;
  payrollRunId: string;
  reversalDate: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const run = await tx.payrollRun.findFirstOrThrow({
      where: { id: params.payrollRunId, organizationId: params.organizationId },
      include: {
        voucher: { include: { lines: true } },
        payslips: true,
      },
    });

    if (run.status === "DRAFT") {
      throw new Error("Payroll run is already drafted/reversed");
    }

    let reversalVoucher = null;
    if (run.voucher) {
      const invertedLines = run.voucher.lines.map((l) => ({
        accountId: l.accountId,
        costCentreId: l.costCentreId,
        partyRef: l.partyRef,
        debitAmount: l.creditAmount.toString(),
        creditAmount: l.debitAmount.toString(),
        narration: `Reversal of ${run.runNumber}: ${l.narration ?? ""}`.trim(),
      }));
      const res = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "PAYROLL",
          postingDate: params.reversalDate,
          referenceNumber: `REV-${run.runNumber}`,
          currencyCode: run.voucher.currencyCode,
          exchangeRate: "1",
          narration: `Reversal of Payroll Run ${run.runNumber} (${run.periodMonth})`,
          postImmediately: true,
          sourceEntityType: "PayrollReversal",
          sourceEntityId: run.id,
          lines: invertedLines,
        },
        params.actorId,
        tx
      );
      reversalVoucher = res.voucher;
    }

    // Restore employee LoanAdvance remaining balances & latest deducted schedule installment
    for (const slip of run.payslips) {
      const deducted = d(slip.loanEmiDeducted.toString());
      if (deducted.lte(0)) continue;

      const loan = await tx.loanAdvance.findFirst({
        where: {
          organizationId: params.organizationId,
          personId: slip.personId,
        },
        include: {
          repayments: {
            where: { isDeducted: true },
            orderBy: { deductedAt: "desc" },
            take: 1,
          },
        },
        orderBy: { disbursedDate: "desc" },
      });

      if (loan) {
        const restored = roundMoney(d(loan.remainingBalance.toString()).plus(deducted), 2);
        const cappedRestored = restored.gt(d(loan.principalAmount.toString()))
          ? d(loan.principalAmount.toString())
          : restored;
        await tx.loanAdvance.update({
          where: { id: loan.id },
          data: {
            remainingBalance: toDbDecimal(cappedRestored),
            status: cappedRestored.gt(0) ? "ACTIVE" : loan.status,
          },
        });
        if (loan.repayments[0]) {
          await tx.loanRepaymentSchedule.update({
            where: { id: loan.repayments[0].id },
            data: { isDeducted: false, deductedAt: null },
          });
        }
      }
    }

    const updatedRun = await tx.payrollRun.update({
      where: { id: run.id },
      data: { status: "DRAFT" },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PayrollRun",
        entityId: run.id,
        action: "CANCEL",
        previousJson: { status: run.status, voucherNumber: run.voucher?.voucherNumber },
        nextJson: { status: "DRAFT", reversalVoucherNumber: reversalVoucher?.voucherNumber },
        reason: `Reversed Payroll Run ${run.runNumber} & restored employee loan balances`,
        actorId: params.actorId,
      },
      tx
    );

    return { run: updatedRun, reversalVoucher };
  });
}
