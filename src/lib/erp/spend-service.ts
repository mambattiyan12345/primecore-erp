import { prisma } from "@/lib/db";
import { d, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";

export async function submitExpenseClaim(params: {
  organizationId: string;
  claimantId: string;
  claimDate: string;
  currencyCode: string;
  costCentreId?: string | null;
  settlementAccountId: string;
  notes?: string;
  lines: Array<{
    categoryId: string;
    expenseDate: string;
    merchant: string;
    description?: string;
    amount: string;
    taxAmount?: string;
    receiptRef?: string;
  }>;
}) {
  return prisma.$transaction(async (tx) => {
    const categories = await tx.expenseCategory.findMany({
      where: { organizationId: params.organizationId },
    });
    const catMap = new Map(categories.map((c) => [c.id, c]));

    const totalAmount = roundMoney(
      sumMoney(params.lines.map((l) => d(l.amount).plus(d(l.taxAmount ?? 0)))),
      2
    );
    if (totalAmount.lte(0)) {
      throw new Error("Expense claim total must be > 0");
    }

    const claimNumber = await generateDocumentNumber(params.organizationId, "EXPENSE_CLAIM", "EXP", tx);

    const voucherLines: Array<{
      accountId: string;
      costCentreId?: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    for (const line of params.lines) {
      const cat = catMap.get(line.categoryId);
      if (!cat) throw new Error("Invalid expense category");
      const lineGross = roundMoney(d(line.amount).plus(d(line.taxAmount ?? 0)), 2);
      if (cat.policyLimit && lineGross.gt(d(cat.policyLimit.toString()))) {
        throw new Error(
          `Expense line "${line.merchant}" (${lineGross.toFixed(2)}) exceeds ${cat.name} policy limit (${cat.policyLimit})`
        );
      }
      voucherLines.push({
        accountId: cat.accountId,
        costCentreId: params.costCentreId ?? null,
        debitAmount: toDbDecimal(lineGross),
        creditAmount: "0.0000",
        narration: `${cat.name}: ${line.merchant}`,
      });
    }

    voucherLines.push({
      accountId: params.settlementAccountId,
      costCentreId: params.costCentreId ?? null,
      debitAmount: "0.0000",
      creditAmount: toDbDecimal(totalAmount),
      narration: `Expense Reimbursement / Cash Settlement (${claimNumber})`,
    });

    const { voucher, approvalRequest } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "PAYMENT",
        postingDate: params.claimDate,
        referenceNumber: claimNumber,
        currencyCode: params.currencyCode,
        exchangeRate: "1",
        narration: `Expense Claim ${claimNumber}${params.notes ? ` - ${params.notes}` : ""}`,
        postImmediately: true,
        sourceEntityType: "ExpenseClaim",
        lines: voucherLines,
      },
      params.claimantId,
      tx
    );

    const claim = await tx.expenseClaim.create({
      data: {
        organizationId: params.organizationId,
        claimNumber,
        claimantId: params.claimantId,
        claimDate: new Date(params.claimDate),
        currencyCode: params.currencyCode,
        totalAmount: toDbDecimal(totalAmount),
        status: approvalRequest ? "SUBMITTED" : "POSTED",
        costCentreId: params.costCentreId ?? null,
        voucherId: voucher.id,
        notes: params.notes ?? null,
        lines: {
          create: params.lines.map((l) => ({
            categoryId: l.categoryId,
            expenseDate: new Date(l.expenseDate),
            merchant: l.merchant,
            description: l.description ?? null,
            amount: toDbDecimal(l.amount),
            taxAmount: toDbDecimal(l.taxAmount ?? "0"),
            receiptRef: l.receiptRef ?? null,
          })),
        },
      },
      include: { lines: { include: { category: true } }, claimant: { select: { fullName: true } } },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "ExpenseClaim",
        entityId: claim.id,
        action: "POST",
        nextJson: claim,
        reason: `Submitted expense claim ${claimNumber}`,
        actorId: params.claimantId,
      },
      tx
    );

    return claim;
  });
}
