import { prisma } from "@/lib/db";
import { d, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { ensureSuiteLedgerAccount } from "@/lib/accounting/chart-of-accounts";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";
import { TenantOwnershipError } from "@/lib/bot/company-guard";

export async function submitExpenseClaim(params: {
  organizationId: string;
  claimantId: string;
  claimDate: string;
  currencyCode: string;
  costCentreId?: string | null;
  settlementAccountId: string;
  inputTaxAccountId?: string | null;
  blockedItcAccountId?: string | null;
  notes?: string;
  lines: Array<{
    categoryId: string;
    expenseDate: string;
    merchant: string;
    description?: string;
    amount: string;
    taxAmount?: string;
    isItcBlocked17_5?: boolean;
    receiptRef?: string;
  }>;
}) {
  return prisma.$transaction(async (tx) => {
    const [categories, settlementAcc, ownedCostCentre] = await Promise.all([
      tx.expenseCategory.findMany({
        where: { organizationId: params.organizationId },
      }),
      tx.ledgerAccount.findFirst({
        where: { id: params.settlementAccountId, organizationId: params.organizationId },
        select: { id: true },
      }),
      params.costCentreId
        ? tx.costCentre.findFirst({
            where: { id: params.costCentreId, organizationId: params.organizationId },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);

    if (!settlementAcc) {
      throw new TenantOwnershipError(
        "Settlement ledger account does not belong to the active organization."
      );
    }
    if (params.costCentreId && !ownedCostCentre) {
      throw new TenantOwnershipError("Cost centre does not belong to the active organization.");
    }

    const catMap = new Map(categories.map((c) => [c.id, c]));

    const normalizedLines = params.lines.map((line) => {
      const cat = catMap.get(line.categoryId);
      if (!cat) {
        throw new TenantOwnershipError(
          "Expense category does not belong to the active organization."
        );
      }
      const baseAmt = roundMoney(line.amount, 2);
      const taxAmt = roundMoney(line.taxAmount ?? "0", 2);
      if (baseAmt.lte(0)) {
        throw new Error(`Expense amount for "${line.merchant}" must be > 0.`);
      }
      if (taxAmt.lt(0)) {
        throw new Error(`Expense tax amount for "${line.merchant}" cannot be negative.`);
      }
      const lineGross = roundMoney(baseAmt.plus(taxAmt), 2);
      if (cat.policyLimit && lineGross.gt(d(cat.policyLimit.toString()))) {
        throw new Error(
          `Expense line "${line.merchant}" (${lineGross.toFixed(2)}) exceeds ${cat.name} policy limit (${cat.policyLimit})`
        );
      }
      return { line, cat, baseAmt, taxAmt, lineGross };
    });

    const totalAmount = roundMoney(
      sumMoney(normalizedLines.map((n) => n.lineGross)),
      2
    );
    if (totalAmount.lte(0)) {
      throw new Error("Expense claim total must be > 0");
    }

    const claimNumber = await generateDocumentNumber(params.organizationId, "EXPENSE_CLAIM", "EXP", tx);

    let resolvedInputTaxAccountId: string | null = params.inputTaxAccountId ?? null;
    let resolvedBlockedItcAccountId: string | null = params.blockedItcAccountId ?? null;

    if (resolvedInputTaxAccountId) {
      const ownedInputTax = await tx.ledgerAccount.findFirst({
        where: { id: resolvedInputTaxAccountId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!ownedInputTax) {
        throw new TenantOwnershipError(
          "Input tax ledger account does not belong to the active organization."
        );
      }
    }
    if (resolvedBlockedItcAccountId) {
      const ownedBlocked = await tx.ledgerAccount.findFirst({
        where: { id: resolvedBlockedItcAccountId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!ownedBlocked) {
        throw new TenantOwnershipError(
          "Blocked ITC ledger account does not belong to the active organization."
        );
      }
    }

    const voucherLines: Array<{
      accountId: string;
      costCentreId?: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    for (const { line, cat, baseAmt, taxAmt } of normalizedLines) {
      voucherLines.push({
        accountId: cat.accountId,
        costCentreId: params.costCentreId ?? null,
        debitAmount: toDbDecimal(baseAmt),
        creditAmount: "0.0000",
        narration: `${cat.name}: ${line.merchant}`,
      });

      if (taxAmt.gt(0)) {
        if (line.isItcBlocked17_5) {
          if (!resolvedBlockedItcAccountId) {
            const blockedAcc = await ensureSuiteLedgerAccount(tx, params.organizationId, "6400");
            resolvedBlockedItcAccountId = blockedAcc.id;
          }
          voucherLines.push({
            accountId: resolvedBlockedItcAccountId,
            costCentreId: params.costCentreId ?? null,
            debitAmount: toDbDecimal(taxAmt),
            creditAmount: "0.0000",
            narration: `Sec 17(5) Blocked ITC: ${cat.name} (${line.merchant})`,
          });
        } else {
          if (!resolvedInputTaxAccountId) {
            const inputTaxAcc = await ensureSuiteLedgerAccount(tx, params.organizationId, "1200");
            resolvedInputTaxAccountId = inputTaxAcc.id;
          }
          voucherLines.push({
            accountId: resolvedInputTaxAccountId,
            costCentreId: params.costCentreId ?? null,
            debitAmount: toDbDecimal(taxAmt),
            creditAmount: "0.0000",
            narration: `Input GST Credit: ${cat.name} (${line.merchant})`,
          });
        }
      }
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
          create: normalizedLines.map(({ line, baseAmt, taxAmt }) => ({
            categoryId: line.categoryId,
            expenseDate: new Date(line.expenseDate),
            merchant: line.merchant,
            description: line.description ?? null,
            amount: toDbDecimal(baseAmt),
            taxAmount: toDbDecimal(taxAmt),
            receiptRef: line.receiptRef ?? null,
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
        action: approvalRequest ? "CREATE" : "POST",
        nextJson: claim,
        reason: `Submitted expense claim ${claimNumber}`,
        actorId: params.claimantId,
      },
      tx
    );

    return claim;
  });
}
