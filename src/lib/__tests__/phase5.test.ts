import { describe, expect, it } from "vitest";
import {
  computeIndiaGratuity,
  computePayslipBreakdown,
  DEFAULT_INDIA_EPF_WAGE_CEILING,
  OPTIONAL_ENHANCED_EPF_CEILING,
} from "@/lib/erp/payroll-engine";
import { computeIndiaAnnualIncomeTax, computeVendorTds } from "@/lib/tax/india-tds";
import {
  computeGstr3bItcSetOff,
  computeRcmInwardTreatment,
  evaluateEWayBillRules,
  evaluateMsme43BhCompliance,
  evaluateSection17_5Itc,
  resolveIndiaGstSupply,
  validateGstin,
} from "@/lib/tax/india-gst";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";

describe("Phase 5 Unified Payroll Engine — Indian FY 2025-26 / 2026-27 Statutory Compliance", () => {
  it("enforces statutory ₹15,000 EPF ceiling by default with 3.67% EPF / 8.33% EPS / EDLI / Admin split", () => {
    expect(DEFAULT_INDIA_EPF_WAGE_CEILING).toBe("15000.00");
    const res = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "80000",
      basicPercent: "50", // Basic = 40,000 > 15,000 statutory ceiling
      epfApplicable: true,
      esiApplicable: false,
      ptApplicable: true,
      taxRegimeChoice: "NEW",
    });
    expect(res.epfWageBasis).toBe("15000.00");
    expect(res.employeeEpf).toBe("1800.00");
    expect(res.employerEpf).toBe("1800.00");
    expect(res.employerEpsShare).toBe("1249.50"); // 8.33% of 15,000
    expect(res.employerEpfShare).toBe("550.50"); // 3.67% of 15,000
    expect(res.employerEdli).toBe("75.00"); // 0.50% capped at 15,000
    expect(res.employerEpfAdmin).toBe("75.00"); // 0.50% of 15,000
    expect(res.totalEmployerPfCost).toBe("1950.00"); // 13.00% total
    expect(res.professionalTax).toBe("200.00");
  });

  it("supports configurable enhanced ₹25,000 EPF ceiling while capping EPS at ₹1,250 and EDLI at ₹75", () => {
    const res = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "80000",
      basicPercent: "50",
      epfApplicable: true,
      epfWageCeiling: OPTIONAL_ENHANCED_EPF_CEILING,
      esiApplicable: false,
      ptApplicable: true,
      taxRegimeChoice: "NEW",
    });
    expect(res.epfWageBasis).toBe("25000.00");
    expect(res.employeeEpf).toBe("3000.00");
    expect(res.employerEpf).toBe("3000.00");
    expect(res.employerEpsShare).toBe("1249.50"); // Strictly capped on ₹15k statutory EPS basis
    expect(res.employerEpfShare).toBe("1750.50"); // Balance to EPF A/c 1
    expect(res.employerEdli).toBe("75.00"); // Strictly capped on ₹15k EDLI basis
    expect(res.employerEpfAdmin).toBe("125.00"); // 0.50% of 25,000
  });

  it("computes EPF on actual Basic when below ceiling and deducts loan EMI capped to balance", () => {
    const res = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "30000",
      basicPercent: "50", // Basic = 15,000
      epfApplicable: true,
      esiApplicable: false,
      ptApplicable: true,
      loanRemainingBalance: "2000",
      loanMonthlyEmi: "5000",
    });
    expect(res.epfWageBasis).toBe("15000.00");
    expect(res.employeeEpf).toBe("1800.00");
    expect(res.loanEmiDeducted).toBe("2000.00");
    expect(res.netPayable).toBe("26000.00"); // 30000 - 1800 - 200 - 2000
  });

  it("applies Finance Act 2025 Sec 87A Marginal Relief above ₹12L taxable income and Surcharge with Marginal Relief", () => {
    // Gross ₹12,85,000 - ₹75,000 std ded = ₹12,10,000 taxable (₹10,000 above ₹12L)
    const marginal = computeIndiaAnnualIncomeTax({
      grossAnnualIncome: "1285000",
      regime: "NEW",
    });
    expect(marginal.taxableIncome).toBe("1210000.00");
    expect(marginal.slabTax).toBe("61500.00");
    expect(marginal.marginalRelief87A).toBe("51500.00"); // Capped at ₹10,000 excess
    expect(marginal.taxAfterRebate).toBe("10000.00");
    expect(marginal.totalAnnualTax).toBe("10400.00"); // +4% cess

    // Surcharge marginal relief just above ₹50L taxable (₹50,10,000 taxable)
    const sur = computeIndiaAnnualIncomeTax({
      grossAnnualIncome: "5085000",
      regime: "NEW",
    });
    expect(sur.surchargeRatePct).toBe("10");
    expect(Number(sur.surchargeMarginalRelief)).toBeGreaterThan(0);
  });

  it("includes bonus inside taxable income for TDS and handles ESI ceil, disability cap, state PT & gratuity", () => {
    // Regular annual = 12L -> 0 TDS; adding 2L bonus pushes gross to 14L -> taxable 13.25L -> non-zero bonus TDS!
    const withBonus = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "100000",
      basicPercent: "50",
      bonusAmount: "200000",
      epfApplicable: true,
      esiApplicable: false,
      ptApplicable: true,
      ptStateCode: "MH",
      periodMonth: "2026-02", // Feb PT = ₹300 in MH
      taxRegimeChoice: "NEW",
    });
    expect(withBonus.professionalTax).toBe("300.00");
    expect(Number(withBonus.tdsWithheld)).toBeGreaterThan(0);

    // ESI: ₹24,000 disabled employee eligible (< ₹25k), rounded UP to whole rupee
    const esiRes = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "24000",
      basicPercent: "50",
      epfApplicable: false,
      esiApplicable: true,
      isDisabledEmployee: true,
      ptApplicable: true,
      ptStateCode: "MH",
      gender: "F", // Women <= 25,000 exempt in MH
    });
    expect(esiRes.employeeEsi).toBe("180.00"); // ceil(24000 * 0.0075 = 180)
    expect(esiRes.employerEsi).toBe("780.00"); // ceil(24000 * 0.0325 = 780)
    expect(esiRes.professionalTax).toBe("0.00");

    const grat = computeIndiaGratuity({ monthlyBasicPlusDa: "52000", completedYears: 5 });
    expect(grat.eligibleForPayout).toBe(true);
    expect(grat.fullAndFinalGratuity).toBe("150000.00"); // 52000 * 15/26 * 5
  });

  it("computes contractor TDS withholding and salesperson commission", () => {
    const contractor = computePayslipBreakdown({
      workerType: "CONTRACTOR",
      monthlyCtcOrFee: "60000",
      basicPercent: "0",
      epfApplicable: false,
      esiApplicable: false,
      ptApplicable: false,
      contractorTdsRatePct: "10",
    });
    expect(contractor.employeeEpf).toBe("0.00");
    expect(contractor.tdsWithheld).toBe("6000.00");
    expect(contractor.netPayable).toBe("54000.00");

    const sales = computePayslipBreakdown({
      workerType: "SALESPERSON",
      monthlyCtcOrFee: "40000",
      basicPercent: "50",
      commissionSales: "200000",
      commissionRatePercent: "5",
      epfApplicable: true,
      epfWageCeiling: OPTIONAL_ENHANCED_EPF_CEILING,
      esiApplicable: false,
      ptApplicable: true,
    });
    expect(sales.commissionOrOt).toBe("10000.00");
    expect(sales.grossEarnings).toBe("50000.00");
    expect(sales.epfWageBasis).toBe("20000.00");
  });

  it("computes US (FICA/FUTA/FITW/401k) and UK (PAYE/NI 15% ER > £5k/Pension) payroll cleanly", () => {
    const us = computePayslipBreakdown({
      taxRegime: "US_SALES_TAX",
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "10000",
      basicPercent: "100",
      epfApplicable: false,
      esiApplicable: false,
      ptApplicable: false,
      usFilingStatus: "SINGLE",
      us401kPercent: "5",
    });
    expect(us.employeeEpf).toBe("0.00");
    expect(us.us401kDeferral).toBe("500.00");
    expect(us.usSocialSecurityEe).toBe("620.00"); // 6.2% of 10,000 (401k does not reduce FICA)
    expect(us.usMedicareEe).toBe("145.00"); // 1.45% of 10,000
    expect(us.usFutaEr).toBe("42.00"); // 0.6% of first $7,000
    expect(Number(us.tdsWithheld)).toBeGreaterThan(0);

    const uk = computePayslipBreakdown({
      taxRegime: "UK_EU_VAT",
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "4000",
      basicPercent: "100",
      epfApplicable: false,
      esiApplicable: false,
      ptApplicable: false,
      ukTaxCode: "1257L",
    });
    expect(uk.employeeEpf).toBe("0.00");
    expect(uk.ukEmployeeNi).toBe("236.16"); // 8% * (4000 - 1048)
    expect(uk.ukEmployerNi).toBe("537.50"); // 15% * (4000 - 416.67)
    expect(uk.ukPensionEe).toBe("174.00"); // 5% * (4000 - 520)
    expect(uk.ukPensionEr).toBe("104.40"); // 3% * (4000 - 520)
  });
});

describe("India GST, TDS & MSME 43B(h) Statutory Engines", () => {
  it("validates GSTIN Mod-36 checksum, UTGST Place of Supply, multi-rate GST & Rule 88A set-off", () => {
    expect(validateGstin("27AAPFU0939F1ZV").valid).toBe(true);
    expect(validateGstin("27AAPFU0939F1Z0").valid).toBe(false);

    const utSupply = resolveIndiaGstSupply({
      sellerStateCode: "04", // Chandigarh (UTGST)
      placeOfSupply: "04",
    });
    expect(utSupply.isInterState).toBe(false);
    expect(utSupply.isUtgst).toBe(true);

    // Multi-rate invoice: 5% + 18% lines produce exact separate rate buckets (NO blended rate!)
    const snap = buildTaxSnapshot({
      regime: "INDIA_GST",
      taxableAmount: "2000.00",
      taxRatePercent: "11.5",
      sellerStateCode: "27",
      placeOfSupply: "27",
      lines: [
        { taxableAmount: "1000.00", taxRatePercent: "5", hsnSacCode: "0401" },
        { taxableAmount: "1000.00", taxRatePercent: "18", hsnSacCode: "8471" },
      ],
    });
    expect(snap.rateBuckets).toHaveLength(2);
    expect(snap.rateBuckets![0].ratePercent).toBe("5.00");
    expect(snap.rateBuckets![1].ratePercent).toBe("18.00");
    expect(snap.totalTaxAmount).toBe("230.00");

    // Rule 88A ITC set-off: CGST credit can NEVER offset SGST!
    const setOff = computeGstr3bItcSetOff({
      outputIgst: "0",
      outputCgst: "100",
      outputSgst: "100",
      rcmIgst: "50",
      itcIgst: "0",
      itcCgst: "150", // 50 surplus CGST credit must NOT offset SGST
      itcSgst: "20",
    });
    expect(setOff.cashPayable.cgst).toBe("0.00");
    expect(setOff.cashPayable.sgst).toBe("80.00");
    expect(setOff.cashPayable.igst).toBe("50.00"); // RCM cash-only
    expect(setOff.closingItcBalance.cgst).toBe("50.00");
  });

  it("evaluates RCM, Sec 17(5) ITC, Vendor TDS (FY 25-26), MSME 43B(h) & E-Way Bill rules", () => {
    const rcm = computeRcmInwardTreatment({
      taxableAmount: "10000",
      taxRatePercent: "18",
      isInterState: true,
    });
    expect(rcm.vendorPayableAmount).toBe("10000.00");
    expect(rcm.rcmCashLiabilityTotal).toBe("1800.00");
    expect(rcm.itcClaimableAmount).toBe("1800.00");

    expect(evaluateSection17_5Itc({ hsnSacCode: "996331" }).isAdvisoryWarning).toBe(true);

    // 194J FY 2025-26 threshold ₹50,000 & Sec 206AA 20% without PAN
    const tdsBelow = computeVendorTds({
      sectionCode: "194J_PROF",
      taxableAmountExcludingGst: "45000",
      vendorPan: "AABCP1234F",
    });
    expect(tdsBelow.tdsApplicable).toBe(false);

    const tdsNoPan = computeVendorTds({
      sectionCode: "194J_PROF",
      taxableAmountExcludingGst: "60000",
      vendorPan: null,
    });
    expect(tdsNoPan.section206AAApplied).toBe(true);
    expect(tdsNoPan.tdsAmount).toBe("12000.00"); // 20% of 60,000

    // MSME 43B(h) 15-day / 45-day cap
    const msme = evaluateMsme43BhCompliance({
      msmeUdyamNumber: "UDYAM-MH-12-0001234",
      msmeCategory: "MICRO",
      billDate: "2026-03-01",
      dueDate: "2026-05-01",
      hasWrittenAgreement: true,
      writtenAgreementDays: 60,
    });
    expect(msme.statutoryMaxDays).toBe(45);
    expect(msme.dueDateExceedsLimit).toBe(true);

    // E-Way Bill ₹50,000 goods-only threshold & 200 km/day validity
    expect(evaluateEWayBillRules({ consignmentValue: "49999", allLinesAreServices: false, distanceKm: 100 }).required).toBe(false);
    expect(evaluateEWayBillRules({ consignmentValue: "100000", allLinesAreServices: true, distanceKm: 100 }).required).toBe(false);
    const ewb = evaluateEWayBillRules({ consignmentValue: "100000", allLinesAreServices: false, distanceKm: 450 });
    expect(ewb.required).toBe(true);
    expect(ewb.validityDays).toBe(3); // ceil(450 / 200)
  });
});
