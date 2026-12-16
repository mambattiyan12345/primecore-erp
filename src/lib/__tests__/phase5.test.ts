import { describe, expect, it } from "vitest";
import { computePayslipBreakdown } from "@/lib/erp/payroll-engine";

describe("Phase 5 Unified Payroll Engine & India ₹25,000 EPF Ceiling", () => {
  it("caps EPF wage basis at ₹25,000 when Basic exceeds ceiling", () => {
    const res = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "80000",
      basicPercent: "50", // Basic = 40,000 > 25,000 ceiling
      epfApplicable: true,
      esiApplicable: false,
      ptApplicable: true,
      taxRegimeChoice: "NEW",
    });
    expect(res.epfWageBasis).toBe("25000.00");
    expect(res.employeeEpf).toBe("3000.00");
    expect(res.employerEpf).toBe("3000.00");
    expect(res.professionalTax).toBe("200.00");
  });

  it("computes EPF on actual Basic when below ₹25,000 ceiling and deducts loan EMI", () => {
    const res = computePayslipBreakdown({
      workerType: "EMPLOYEE",
      monthlyCtcOrFee: "30000",
      basicPercent: "50", // Basic = 15,000 < 25,000
      epfApplicable: true,
      esiApplicable: false,
      ptApplicable: true,
      loanRemainingBalance: "2000",
      loanMonthlyEmi: "5000", // Capped to remaining balance 2000
    });
    expect(res.epfWageBasis).toBe("15000.00");
    expect(res.employeeEpf).toBe("1800.00");
    expect(res.loanEmiDeducted).toBe("2000.00");
    expect(res.netPayable).toBe("26000.00"); // 30000 - 1800 - 200 - 2000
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
      esiApplicable: false,
      ptApplicable: true,
    });
    expect(sales.commissionOrOt).toBe("10000.00");
    expect(sales.grossEarnings).toBe("50000.00");
    expect(sales.epfWageBasis).toBe("20000.00");
  });
});
