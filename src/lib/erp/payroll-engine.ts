import type { TaxRegimeChoice, WorkerType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { recordEditLog } from "@/lib/governance/edit-log";

export const DEFAULT_INDIA_EPF_WAGE_CEILING = "25000.00";

export interface PayslipComputeInput {
  workerType: WorkerType;
  monthlyCtcOrFee: string;
  basicPercent: string;
  totalDays?: number;
  payableDays?: string;
  overtimeHrs?: string;
  hourlyPieceRate?: string;
  commissionSales?: string;
  commissionRatePercent?: string;
  epfApplicable: boolean;
  epfWageCeiling?: string;
  esiApplicable: boolean;
  ptApplicable: boolean;
  contractorTdsRatePct?: string;
  taxRegimeChoice?: TaxRegimeChoice;
  section80C?: string;
  section80D?: string;
  hraExemption?: string;
  loanRemainingBalance?: string;
  loanMonthlyEmi?: string;
}

export interface PayslipBreakdown {
  proRatedSalary: string;
  commissionOrOt: string;
  grossEarnings: string;
  epfWageBasis: string;
  employeeEpf: string;
  employerEpf: string;
  employeeEsi: string;
  employerEsi: string;
  professionalTax: string;
  tdsWithheld: string;
  loanEmiDeducted: string;
  totalDeductions: string;
  netPayable: string;
}

function computeAnnualIncomeTax(
  annualIncome: ReturnType<typeof d>,
  regime: TaxRegimeChoice,
  exemptions: { section80C: string; section80D: string; hraExemption: string }
) {
  if (regime === "NEW") {
    const stdDed = d("75000");
    const taxable = annualIncome.minus(stdDed);
    if (taxable.lte("1200000")) return d(0); // Rebate threshold
    // Progressive New Regime slabs
    let tax = d(0);
    const slabs: Array<[number, number, number]> = [
      [400000, 800000, 0.05],
      [800000, 1200000, 0.1],
      [1200000, 1600000, 0.15],
      [1600000, 2000000, 0.2],
      [2000000, 2400000, 0.25],
      [2400000, Infinity, 0.3],
    ];
    for (const [low, high, rate] of slabs) {
      if (taxable.gt(low)) {
        const cap = high === Infinity ? taxable : taxable.gt(high) ? d(high) : taxable;
        tax = tax.plus(cap.minus(low).times(rate));
      }
    }
    return roundMoney(tax.times("1.04"), 2); // +4% Health & Education Cess
  }

  // OLD Regime with POI (80C capped at 1.5L, 80D, HRA)
  const stdDed = d("50000");
  const c80 = d(exemptions.section80C).gt("150000") ? d("150000") : d(exemptions.section80C);
  const totalEx = stdDed.plus(c80).plus(d(exemptions.section80D)).plus(d(exemptions.hraExemption));
  const taxable = annualIncome.minus(totalEx);
  if (taxable.lte("500000")) return d(0);

  let tax = d(0);
  if (taxable.gt("250000")) {
    const s1 = taxable.gt("500000") ? d("500000") : taxable;
    tax = tax.plus(s1.minus("250000").times("0.05"));
  }
  if (taxable.gt("500000")) {
    const s2 = taxable.gt("1000000") ? d("1000000") : taxable;
    tax = tax.plus(s2.minus("500000").times("0.20"));
  }
  if (taxable.gt("1000000")) {
    tax = tax.plus(taxable.minus("1000000").times("0.30"));
  }
  return roundMoney(tax.times("1.04"), 2);
}

/**
 * Pure deterministic payroll breakdown engine via decimal.js.
 * Enforces India's ₹25,000 EPF statutory wage ceiling by default.
 */
export function computePayslipBreakdown(input: PayslipComputeInput): PayslipBreakdown {
  const totalDays = d(input.totalDays ?? 30);
  const payableDays = d(input.payableDays ?? totalDays.toString());
  const ratio = totalDays.gt(0) ? divMoney(payableDays, totalDays, 8) : d(1);

  const proRatedSalary = roundMoney(mulMoney(input.monthlyCtcOrFee, ratio, 4), 2);
  const otPay = mulMoney(input.overtimeHrs ?? "0", input.hourlyPieceRate ?? "0", 4);
  const commissionPay = mulMoney(
    input.commissionSales ?? "0",
    divMoney(input.commissionRatePercent ?? "0", 100, 6),
    4
  );
  const commissionOrOt = roundMoney(otPay.plus(commissionPay), 2);
  const grossEarnings = roundMoney(proRatedSalary.plus(commissionOrOt), 2);

  const loanAvail = d(input.loanRemainingBalance ?? "0");
  const loanReq = d(input.loanMonthlyEmi ?? "0");
  const loanEmiDeducted = roundMoney(loanAvail.gt(0) ? (loanAvail.lt(loanReq) ? loanAvail : loanReq) : 0, 2);

  if (input.workerType === "CONTRACTOR") {
    const tdsWithheld = roundMoney(
      mulMoney(grossEarnings, divMoney(input.contractorTdsRatePct ?? "10", 100, 6), 4),
      2
    );
    const totalDeductions = roundMoney(tdsWithheld.plus(loanEmiDeducted), 2);
    const netPayable = roundMoney(grossEarnings.minus(totalDeductions), 2);
    return {
      proRatedSalary: proRatedSalary.toFixed(2),
      commissionOrOt: commissionOrOt.toFixed(2),
      grossEarnings: grossEarnings.toFixed(2),
      epfWageBasis: "0.00",
      employeeEpf: "0.00",
      employerEpf: "0.00",
      employeeEsi: "0.00",
      employerEsi: "0.00",
      professionalTax: "0.00",
      tdsWithheld: tdsWithheld.toFixed(2),
      loanEmiDeducted: loanEmiDeducted.toFixed(2),
      totalDeductions: totalDeductions.toFixed(2),
      netPayable: (netPayable.lt(0) ? d(0) : netPayable).toFixed(2),
    };
  }

  const basicWage = roundMoney(
    mulMoney(proRatedSalary, divMoney(input.basicPercent, 100, 6), 4),
    2
  );
  const ceiling = d(input.epfWageCeiling ?? DEFAULT_INDIA_EPF_WAGE_CEILING);
  const epfWageBasis = input.epfApplicable
    ? roundMoney(basicWage.gt(ceiling) ? ceiling : basicWage, 2)
    : d(0);

  const employeeEpf = input.epfApplicable ? roundMoney(mulMoney(epfWageBasis, "0.12", 4), 2) : d(0);
  const employerEpf = input.epfApplicable ? roundMoney(mulMoney(epfWageBasis, "0.12", 4), 2) : d(0);

  const esiEligible = input.esiApplicable && grossEarnings.lte("21000");
  const employeeEsi = esiEligible ? roundMoney(mulMoney(grossEarnings, "0.0075", 4), 2) : d(0);
  const employerEsi = esiEligible ? roundMoney(mulMoney(grossEarnings, "0.0325", 4), 2) : d(0);

  const professionalTax =
    input.ptApplicable && grossEarnings.gt("15000") ? d("200.00") : d("0.00");

  const annualTax = computeAnnualIncomeTax(
    grossEarnings.times(12),
    input.taxRegimeChoice ?? "NEW",
    {
      section80C: input.section80C ?? "0",
      section80D: input.section80D ?? "0",
      hraExemption: input.hraExemption ?? "0",
    }
  );
  const tdsWithheld = roundMoney(divMoney(annualTax, 12, 4), 2);

  const totalDeductions = roundMoney(
    sumMoney([employeeEpf, employeeEsi, professionalTax, tdsWithheld, loanEmiDeducted]),
    2
  );
  const netPayable = roundMoney(grossEarnings.minus(totalDeductions), 2);

  return {
    proRatedSalary: proRatedSalary.toFixed(2),
    commissionOrOt: commissionOrOt.toFixed(2),
    grossEarnings: grossEarnings.toFixed(2),
    epfWageBasis: epfWageBasis.toFixed(2),
    employeeEpf: employeeEpf.toFixed(2),
    employerEpf: employerEpf.toFixed(2),
    employeeEsi: employeeEsi.toFixed(2),
    employerEsi: employerEsi.toFixed(2),
    professionalTax: professionalTax.toFixed(2),
    tdsWithheld: tdsWithheld.toFixed(2),
    loanEmiDeducted: loanEmiDeducted.toFixed(2),
    totalDeductions: totalDeductions.toFixed(2),
    netPayable: (netPayable.lt(0) ? d(0) : netPayable).toFixed(2),
  };
}

export async function executePayrollRun(params: {
  organizationId: string;
  periodMonth: string; // YYYY-MM
  payDate: string;
  salaryExpenseAccountId: string;
  statutoryPayableAccountId: string;
  salaryPayableOrBankAccountId: string;
  runType?: "REGULAR" | "OFF_CYCLE" | "BONUS" | "FULL_AND_FINAL";
  personId?: string;
  bonusAmount?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });

    const people = await tx.person.findMany({
      where: {
        organizationId: params.organizationId,
        isActive: true,
        ...(params.personId ? { id: params.personId } : {}),
      },
      include: {
        attendance: { where: { periodMonth: params.periodMonth } },
        loans: { where: { status: "ACTIVE" }, include: { repayments: { where: { isDeducted: false }, orderBy: { dueDate: "asc" }, take: 1 } } },
        taxDeclarations: { orderBy: { updatedAt: "desc" }, take: 1 },
      },
      orderBy: { employeeCode: "asc" },
    });

    if (people.length === 0) {
      throw new Error("No active people found for payroll");
    }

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

      // Check salesperson sales for commission if SALESPERSON
      let commissionSales = "0";
      if (person.workerType === "SALESPERSON" && d(person.commissionRatePercent.toString()).gt(0)) {
        const invoices = await tx.salesInvoice.findMany({
          where: {
            organizationId: params.organizationId,
            customer: { salespersonRef: person.employeeCode },
          },
          select: { subtotal: true },
        });
        commissionSales = sumMoney(invoices.map((i) => i.subtotal.toString())).toFixed(2);
      }

      const rawBreakdown = computePayslipBreakdown({
        workerType: person.workerType,
        monthlyCtcOrFee: person.monthlyCtcOrFee.toString(),
        basicPercent: person.basicPercent.toString(),
        totalDays: att?.totalDays ?? 30,
        payableDays: att?.payableDays.toString() ?? "30",
        overtimeHrs: att?.overtimeHrs.toString() ?? "0",
        hourlyPieceRate: person.hourlyPieceRate.toString(),
        commissionSales,
        commissionRatePercent: person.commissionRatePercent.toString(),
        epfApplicable: person.epfApplicable,
        epfWageCeiling: person.epfWageCeiling.toString(),
        esiApplicable: person.esiApplicable,
        ptApplicable: person.ptApplicable,
        contractorTdsRatePct: person.contractorTdsRatePct.toString(),
        taxRegimeChoice: poi?.taxRegimeChoice ?? "NEW",
        section80C: poi?.section80C.toString() ?? "0",
        section80D: poi?.section80D.toString() ?? "0",
        hraExemption: poi?.hraExemption.toString() ?? "0",
        loanRemainingBalance: loan?.remainingBalance.toString() ?? "0",
        loanMonthlyEmi: loan?.monthlyEmi.toString() ?? "0",
      });

      const extraBonus = params.bonusAmount && d(params.bonusAmount).gt(0) ? roundMoney(d(params.bonusAmount), 2) : d(0);
      const breakdown: PayslipBreakdown = extraBonus.gt(0)
        ? {
            ...rawBreakdown,
            commissionOrOt: roundMoney(d(rawBreakdown.commissionOrOt).plus(extraBonus), 2).toFixed(2),
            grossEarnings: roundMoney(d(rawBreakdown.grossEarnings).plus(extraBonus), 2).toFixed(2),
            netPayable: roundMoney(d(rawBreakdown.netPayable).plus(extraBonus), 2).toFixed(2),
          }
        : rawBreakdown;

      const empContrib = d(breakdown.employerEpf).plus(d(breakdown.employerEsi));
      const personExpense = roundMoney(d(breakdown.grossEarnings).plus(empContrib), 2);

      totalGross = totalGross.plus(d(breakdown.grossEarnings));
      totalDeductions = totalDeductions.plus(d(breakdown.totalDeductions));
      totalEmployerContrib = totalEmployerContrib.plus(empContrib);
      totalNetPay = totalNetPay.plus(d(breakdown.netPayable));
      totalLoanRecovery = totalLoanRecovery.plus(d(breakdown.loanEmiDeducted));
      totalStatutoryEmployee = totalStatutoryEmployee.plus(
        sumMoney([
          breakdown.employeeEpf,
          breakdown.employeeEsi,
          breakdown.professionalTax,
          breakdown.tdsWithheld,
        ])
      );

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
        narration: `EPF (₹25k cap), ESI, PT & TDS Payable (${params.periodMonth})`,
      });
    }

    const totalNetAndLoans = roundMoney(totalNetPay.plus(totalLoanRecovery), 2);
    if (totalNetAndLoans.gt(0)) {
      voucherLines.push({
        accountId: params.salaryPayableOrBankAccountId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totalNetAndLoans),
        narration: `Net Payroll & Loan Recovery Settlement (${runNumber})`,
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
              create: [
                { code: "SAL", label: "Pro-Rated Salary/Fee", kind: "EARNING", amount: toDbDecimal(breakdown.proRatedSalary) },
                { code: "COMM_OT", label: "Commission / OT", kind: "EARNING", amount: toDbDecimal(breakdown.commissionOrOt) },
                { code: "EPF_EE", label: "Employee EPF (12% cap ₹25k)", kind: "DEDUCTION", amount: toDbDecimal(breakdown.employeeEpf) },
                { code: "EPF_ER", label: "Employer EPF (12% cap ₹25k)", kind: "EMPLOYER_CONTRIBUTION", amount: toDbDecimal(breakdown.employerEpf) },
                { code: "TDS", label: "TDS / Income Tax", kind: "DEDUCTION", amount: toDbDecimal(breakdown.tdsWithheld) },
                { code: "LOAN", label: "Loan EMI Recovery", kind: "DEDUCTION", amount: toDbDecimal(breakdown.loanEmiDeducted) },
              ],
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
      { code: "EPF_EE", name: "Employee EPF (12% ₹25k Cap)", kind: "DEDUCTION", isTaxable: false },
      { code: "EPF_ER", name: "Employer EPF (12% ₹25k Cap)", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "ESI_EE", name: "Employee ESI (0.75%)", kind: "DEDUCTION", isTaxable: false },
      { code: "PT", name: "Professional Tax", kind: "DEDUCTION", isTaxable: false },
      { code: "TDS_SAL", name: "Salary TDS (Sec 192)", kind: "DEDUCTION", isTaxable: false },
    ],
    US_SALES_TAX: [
      { code: "BASE_PAY", name: "Base Salary / Hourly Pay", kind: "EARNING", isTaxable: true },
      { code: "OT_PAY", name: "Overtime (1.5x)", kind: "EARNING", isTaxable: true },
      { code: "FED_WH", name: "Federal Income Tax Withholding", kind: "DEDUCTION", isTaxable: false },
      { code: "FICA_EE", name: "FICA (Social Security + Medicare)", kind: "DEDUCTION", isTaxable: false },
      { code: "401K_EE", name: "401(k) Deferral", kind: "DEDUCTION", isTaxable: false },
    ],
    UK_EU_VAT: [
      { code: "BASE_GBP", name: "Base Salary", kind: "EARNING", isTaxable: true },
      { code: "PAYE", name: "PAYE Income Tax", kind: "DEDUCTION", isTaxable: false },
      { code: "NI_EE", name: "Employee National Insurance", kind: "DEDUCTION", isTaxable: false },
      { code: "NI_ER", name: "Employer National Insurance", kind: "EMPLOYER_CONTRIBUTION", isTaxable: false },
      { code: "PENSION", name: "Workplace Pension", kind: "DEDUCTION", isTaxable: false },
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
      include: { voucher: { include: { lines: true } } },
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
        reason: `Reversed Payroll Run ${run.runNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return { run: updatedRun, reversalVoucher };
  });
}
