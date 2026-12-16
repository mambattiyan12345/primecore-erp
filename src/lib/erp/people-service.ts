import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";

export async function revisePersonSalary(params: {
  personId: string;
  effectiveDate: string;
  newCtc: string;
  reason?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const person = await tx.person.findUniqueOrThrow({ where: { id: params.personId } });
    const revision = await tx.salaryRevision.create({
      data: {
        personId: person.id,
        effectiveDate: new Date(params.effectiveDate),
        previousCtc: person.monthlyCtcOrFee,
        newCtc: toDbDecimal(params.newCtc),
        reason: params.reason ?? null,
      },
    });

    await tx.person.update({
      where: { id: person.id },
      data: { monthlyCtcOrFee: toDbDecimal(params.newCtc) },
    });

    return revision;
  });
}

export async function disburseEmployeeLoan(params: {
  organizationId: string;
  personId: string;
  principalAmount: string;
  monthlyEmi: string;
  disbursedDate: string;
}) {
  return prisma.$transaction(async (tx) => {
    const loanNumber = await generateDocumentNumber(params.organizationId, "LOAN_ADVANCE", "LOAN", tx);
    const principal = d(params.principalAmount);
    const emi = d(params.monthlyEmi);
    if (principal.lte(0) || emi.lte(0)) {
      throw new Error("Loan principal and monthly EMI must be > 0");
    }

    const baseDate = new Date(params.disbursedDate);
    const installments: Array<{ dueDate: Date; emiAmount: string }> = [];
    let remaining = principal;
    let monthOffset = 1;
    while (remaining.gt(0) && monthOffset <= 60) {
      const dueDate = new Date(baseDate);
      dueDate.setMonth(dueDate.getMonth() + monthOffset);
      const installmentAmt = remaining.lt(emi) ? remaining : emi;
      installments.push({
        dueDate,
        emiAmount: toDbDecimal(installmentAmt),
      });
      remaining = remaining.minus(installmentAmt);
      monthOffset += 1;
    }

    const loan = await tx.loanAdvance.create({
      data: {
        organizationId: params.organizationId,
        loanNumber,
        personId: params.personId,
        principalAmount: toDbDecimal(principal),
        monthlyEmi: toDbDecimal(emi),
        remainingBalance: toDbDecimal(principal),
        disbursedDate: baseDate,
        repayments: {
          create: installments,
        },
      },
      include: { person: true, repayments: { orderBy: { dueDate: "asc" } } },
    });

    return loan;
  });
}
