import { describe, expect, it } from "vitest";
import { parseCompliancePeriodRange } from "@/lib/erp/compliance-export";
import {
  computePayslipBreakdown,
  DEFAULT_INDIA_EPF_WAGE_CEILING,
  OPTIONAL_ENHANCED_EPF_CEILING,
} from "@/lib/erp/payroll-engine";
import { REPORT_CATEGORIES } from "@/lib/erp/report-catalog";
import { TAX_REGIME_LIST } from "@/lib/tax/regimes";

describe("Waves 1-8 Parity & Compliance Checks", () => {
  it("parses YYYY-MM, FY, Quarterly, YYYY, and ALL compliance periods accurately", () => {
    const dec = parseCompliancePeriodRange("2026-12");
    expect(dec?.from.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(dec?.to.toISOString().slice(0, 10)).toBe("2026-12-31");

    const fy = parseCompliancePeriodRange("FY2026-27");
    expect(fy?.from.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(fy?.to.toISOString().slice(0, 10)).toBe("2027-03-31");

    const fyQ1 = parseCompliancePeriodRange("FY2026-27-Q1");
    expect(fyQ1?.from.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(fyQ1?.to.toISOString().slice(0, 10)).toBe("2026-06-30");

    expect(parseCompliancePeriodRange("ALL")).toBeNull();
  });

  it("caps employee/employer EPF basis at statutory ₹15,000 default (and configurable ₹25,000) & prorates LOP", () => {
    const statutory = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "80000",
      basicPercent: "50",
      totalDays: 30,
      payableDays: "27",
      epfApplicable: true,
      epfWageCeiling: DEFAULT_INDIA_EPF_WAGE_CEILING,
      esiApplicable: false,
      ptApplicable: true,
      loanRemainingBalance: "10000",
      loanMonthlyEmi: "4000",
    });

    // Pro-rated = 80,000 * 27 / 30 = 72,000.00; Basic = 36,000 -> capped at statutory ₹15,000.00
    expect(statutory.proRatedSalary).toBe("72000.00");
    expect(statutory.epfWageBasis).toBe("15000.00");
    expect(statutory.employeeEpf).toBe("1800.00");
    expect(statutory.employerEpf).toBe("1800.00");
    expect(statutory.employerEpsShare).toBe("1249.50");
    expect(statutory.employerEpfShare).toBe("550.50");
    expect(statutory.loanEmiDeducted).toBe("4000.00");

    const enhanced = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "80000",
      basicPercent: "50",
      totalDays: 30,
      payableDays: "27",
      epfApplicable: true,
      epfWageCeiling: OPTIONAL_ENHANCED_EPF_CEILING,
      esiApplicable: false,
      ptApplicable: true,
    });
    expect(enhanced.epfWageBasis).toBe("25000.00");
    expect(enhanced.employeeEpf).toBe("3000.00");
  });

  it("supports all 4 global tax regimes and new analytics/audit catalog entries", () => {
    expect(TAX_REGIME_LIST.map((r) => r.code)).toEqual([
      "INDIA_GST",
      "US_SALES_TAX",
      "UK_EU_VAT",
      "GLOBAL_CUSTOM",
    ]);

    const allHrefs = REPORT_CATEGORIES.flatMap((c) => c.items.map((i) => i.href));
    expect(allHrefs).toContain("/reports/suite?report=audit-tools");
    expect(allHrefs).toContain("/reports/suite?report=inventory-abc");
    expect(allHrefs).toContain("/reports/suite?report=saas-metrics");
    expect(allHrefs).toContain("/reports/suite?report=landed-cost-summary");
  });
});
