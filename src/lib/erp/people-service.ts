import { prisma } from "@/lib/db";
import { d, roundMoney, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import { recordEditLog } from "@/lib/governance/edit-log";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";

export async function revisePersonSalary(params: {
  organizationId?: string;
  personId: string;
  effectiveDate: string;
  newCtc: string;
  reason?: string;
  actorId?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const person = params.organizationId
      ? await tx.person.findFirst({
          where: { id: params.personId, organizationId: params.organizationId },
        })
      : await tx.person.findUnique({ where: { id: params.personId } });

    if (!person) {
      throw new TenantOwnershipError("Employee record does not belong to the active organization.");
    }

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

    await recordEditLog(
      {
        organizationId: person.organizationId,
        entityType: "Person",
        entityId: person.id,
        action: "UPDATE",
        previousJson: { monthlyCtcOrFee: person.monthlyCtcOrFee.toString() },
        nextJson: { monthlyCtcOrFee: toDbDecimal(params.newCtc), revisionId: revision.id },
        reason: params.reason ?? "Salary revision",
        actorId: params.actorId ?? null,
      },
      tx
    );

    return revision;
  });
}

export async function disburseEmployeeLoan(params: {
  organizationId: string;
  personId: string;
  principalAmount: string;
  monthlyEmi: string;
  disbursedDate: string;
  staffLoanAccountId?: string;
  bankOrCashAccountId?: string;
  actorId?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, person] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { baseCurrencyCode: true },
      }),
      tx.person.findFirst({
        where: { id: params.personId, organizationId: params.organizationId },
        select: { id: true, fullName: true, employeeCode: true, costCentreId: true },
      }),
    ]);
    if (!person) {
      throw new TenantOwnershipError("Employee record does not belong to the active organization.");
    }

    const loanNumber = await generateDocumentNumber(params.organizationId, "LOAN_ADVANCE", "LOAN", tx);
    const principal = roundMoney(params.principalAmount, 2);
    const emi = roundMoney(params.monthlyEmi, 2);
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

    // Post balanced double-entry PAYMENT voucher: Dr Staff Loan Asset / Cr Bank or Cash
    const staffLoanAcc =
      params.staffLoanAccountId ??
      (
        await tx.ledgerAccount.findFirst({
          where: { organizationId: params.organizationId, code: "1250", isActive: true },
          select: { id: true },
        })
      )?.id ??
      (
        await tx.ledgerAccount.findFirst({
          where: {
            organizationId: params.organizationId,
            isActive: true,
            group: { code: "GRP-LOAN-ADV" },
            taxCode: null,
          },
          orderBy: { code: "asc" },
          select: { id: true },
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
          select: { id: true },
        })
      )?.id;

    const bankOrCashAcc =
      params.bankOrCashAccountId ??
      (
        await tx.ledgerAccount.findFirst({
          where: { organizationId: params.organizationId, code: "1010", isActive: true },
          select: { id: true },
        })
      )?.id ??
      (
        await tx.ledgerAccount.findFirst({
          where: { organizationId: params.organizationId, isBankOrCash: true, isActive: true },
          orderBy: { code: "asc" },
          select: { id: true },
        })
      )?.id;

    const resolvedActorId =
      params.actorId ??
      (
        await tx.user.findFirst({
          where: { organizationId: params.organizationId, isActive: true },
          select: { id: true },
        })
      )?.id;

    let disbursementVoucherNumber: string | null = null;
    let disbursementVoucherId: string | null = null;

    if (staffLoanAcc && bankOrCashAcc && staffLoanAcc !== bankOrCashAcc && resolvedActorId) {
      const { voucher } = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "PAYMENT",
          postingDate: params.disbursedDate,
          referenceNumber: loanNumber,
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          narration: `Staff Loan Disbursement ${loanNumber} to ${person.employeeCode} (${person.fullName})`,
          postImmediately: true,
          sourceEntityType: "LoanAdvance",
          sourceEntityId: loan.id,
          lines: [
            {
              accountId: staffLoanAcc,
              costCentreId: person.costCentreId ?? null,
              partyRef: person.id,
              debitAmount: toDbDecimal(principal),
              creditAmount: "0.0000",
              narration: `Employee Loan Receivable (${loanNumber} - ${person.fullName})`,
            },
            {
              accountId: bankOrCashAcc,
              costCentreId: person.costCentreId ?? null,
              partyRef: person.id,
              debitAmount: "0.0000",
              creditAmount: toDbDecimal(principal),
              narration: `Bank/Cash Payout for Staff Loan (${loanNumber})`,
            },
          ],
        },
        resolvedActorId,
        tx
      );
      disbursementVoucherNumber = voucher.voucherNumber;
      disbursementVoucherId = voucher.id;
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "LoanAdvance",
        entityId: loan.id,
        action: "CREATE",
        nextJson: {
          loanNumber,
          personId: params.personId,
          principalAmount: toDbDecimal(principal),
          monthlyEmi: toDbDecimal(emi),
          disbursementVoucherNumber,
          disbursementVoucherId,
        },
        reason: `Disbursed employee loan ${loanNumber} to ${person.fullName}${disbursementVoucherNumber ? ` (Voucher ${disbursementVoucherNumber})` : ""}`,
        actorId: params.actorId ?? null,
      },
      tx
    );

    return {
      ...loan,
      disbursementVoucherId,
      disbursementVoucherNumber,
    };
  });
}
