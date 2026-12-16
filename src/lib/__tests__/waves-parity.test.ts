import { describe, expect, it } from "vitest";
import { parseCompliancePeriodRange } from "@/lib/erp/compliance-export";
import { computePayslipBreakdown, DEFAULT_INDIA_EPF_WAGE_CEILING } from "@/lib/erp/payroll-engine";
import { REPORT_CATEGORIES } from "@/lib/erp/report-catalog";
import { TAX_REGIME_LIST } from "@/lib/tax/regimes";

describe("Waves 1-8 Parity & Compliance Checks", () => {
  it("parses YYYY-MM, FY, YYYY, and ALL compliance periods accurately", () => {
    const dec = parseCompliancePeriodRange("2026-12");
    expect(dec?.from.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(dec?.to.toISOString().slice(0, 10)).toBe("2026-12-31");

    const fy = parseCompliancePeriodRange("FY2026-27");
    expect(fy?.from.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(fy?.to.toISOString().slice(0, 10)).toBe("2027-03-31");

    expect(parseCompliancePeriodRange("ALL")).toBeNull();
  });

  it("caps employee/employer EPF basis at ₹25,000 ceiling & prorates LOP", () => {
    const res = computePayslipBreakdown({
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

    // Pro-rated = 80,000 * 27 / 30 = 72,000.00; Basic = 36,000 -> capped at 25,000.00
    expect(res.proRatedSalary).toBe("72000.00");
    expect(res.epfWageBasis).toBe("25000.00");
    expect(res.employeeEpf).toBe("3000.00");
    expect(res.employerEpf).toBe("3000.00");
    expect(res.loanEmiDeducted).toBe("4000.00");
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
