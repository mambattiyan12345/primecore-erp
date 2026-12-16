import type { Prisma, TenderMethod } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, isEqualMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";

export async function openPosShift(params: {
  organizationId: string;
  terminalId: string;
  cashierId: string;
  openingFloat: string;
}) {
  const existingOpen = await prisma.posShift.findFirst({
    where: {
      organizationId: params.organizationId,
      terminalId: params.terminalId,
      status: "OPEN",
    },
  });
  if (existingOpen) {
    throw new Error("Terminal already has an open POS shift. Close it before opening a new one.");
  }

  return prisma.posShift.create({
    data: {
      organizationId: params.organizationId,
      terminalId: params.terminalId,
      cashierId: params.cashierId,
      openingFloat: toDbDecimal(params.openingFloat),
      status: "OPEN",
    },
    include: { terminal: true },
  });
}

export async function closePosShift(params: {
  organizationId: string;
  shiftId: string;
  closingFloat: string;
}) {
  const shift = await prisma.posShift.findFirstOrThrow({
    where: { id: params.shiftId, organizationId: params.organizationId, status: "OPEN" },
    include: {
      invoices: {
        include: { payments: true },
      },
    },
  });

  const cashSales = shift.invoices.reduce((sum, inv) => {
    const cashTender = inv.payments
      .filter((p) => p.method === "CASH")
      .reduce((s, p) => s.plus(d(p.amount.toString())), d(0));
    return sum.plus(cashTender);
  }, d(0));

  const expectedCash = roundMoney(d(shift.openingFloat.toString()).plus(cashSales), 2);
  const closing = roundMoney(params.closingFloat, 2);
  const variance = roundMoney(closing.minus(expectedCash), 2);

  return prisma.posShift.update({
    where: { id: shift.id },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      closingFloat: toDbDecimal(closing),
      expectedCash: toDbDecimal(expectedCash),
      varianceAmount: toDbDecimal(variance),
    },
  });
}

/**
 * Checks out a Retail POS sale with split tenders (CASH/CARD/UPI/WALLET),
 * validates SUM(splits) === grandTotal via decimal.js, freezes taxSnapshotJson,
 * and posts a balanced POS Voucher.
 */
export async function checkoutPosSale(params: {
  organizationId: string;
  terminalId: string;
  shiftId: string;
  customerId?: string | null;
  lines: Array<{
    itemCode?: string | null;
    description: string;
    quantity: string;
    unitPrice: string;
    taxRatePct: string;
  }>;
  payments: Array<{
    method: TenderMethod;
    amount: string;
    reference?: string;
  }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true, baseCurrencyCode: true },
    });
    const terminal = await tx.posTerminal.findFirstOrThrow({
      where: { id: params.terminalId, organizationId: params.organizationId },
    });
    const shift = await tx.posShift.findFirstOrThrow({
      where: { id: params.shiftId, terminalId: terminal.id, status: "OPEN" },
    });

    const computedLines = params.lines.map((l) => {
      const qty = d(l.quantity);
      const price = d(l.unitPrice);
      const rate = d(l.taxRatePct);
      const lineSub = roundMoney(mulMoney(qty, price, 4), 2);
      const taxAmt = roundMoney(mulMoney(lineSub, divMoney(rate, 100, 6), 4), 2);
      const lineTot = roundMoney(lineSub.plus(taxAmt), 2);
      return {
        itemCode: l.itemCode ?? null,
        description: l.description,
        quantity: toDbDecimal(qty),
        unitPrice: toDbDecimal(price),
        taxRatePct: toDbDecimal(rate, 4),
        lineSub,
        taxAmount: toDbDecimal(taxAmt),
        lineTotal: toDbDecimal(lineTot),
      };
    });

    const subtotal = roundMoney(sumMoney(computedLines.map((l) => l.lineSub)), 2);
    const taxTotal = roundMoney(sumMoney(computedLines.map((l) => l.taxAmount)), 2);
    const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
    const tenderTotal = roundMoney(sumMoney(params.payments.map((p) => p.amount)), 2);

    if (!isEqualMoney(grandTotal, tenderTotal, 2)) {
      throw new Error(
        `POS tender mismatch: Split total (${tenderTotal.toFixed(2)}) !== Grand Total (${grandTotal.toFixed(2)})`
      );
    }

    const effectiveRate = subtotal.gt(0)
      ? divMoney(taxTotal.times(100), subtotal, 4).toFixed(4)
      : "0";
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: subtotal.toFixed(2),
      taxRatePercent: effectiveRate,
    });

    const receiptNumber = await generateDocumentNumber(params.organizationId, "POS_INVOICE", "POS", tx);

    const voucherLines: Array<{
      accountId: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = params.payments.map((p) => ({
      accountId: p.method === "CASH" ? terminal.cashAccountId : terminal.bankAccountId,
      debitAmount: toDbDecimal(p.amount),
      creditAmount: "0.0000",
      narration: `POS ${p.method} Tender (${receiptNumber})`,
    }));

    voucherLines.push({
      accountId: terminal.salesAccountId,
      debitAmount: "0.0000",
      creditAmount: toDbDecimal(subtotal),
      narration: `POS Retail Sales (${receiptNumber})`,
    });

    if (taxTotal.gt(0)) {
      voucherLines.push({
        accountId: terminal.taxAccountId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(taxTotal),
        narration: `POS Output Tax (${org.activeTaxRegime})`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "POS",
        postingDate: new Date().toISOString().slice(0, 10),
        referenceNumber: receiptNumber,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `POS Sale ${receiptNumber} (${terminal.name})`,
        postImmediately: true,
        sourceEntityType: "PosInvoice",
        taxSnapshotJson: snapshot,
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const posInvoice = await tx.posInvoice.create({
      data: {
        organizationId: params.organizationId,
        receiptNumber,
        terminalId: terminal.id,
        shiftId: shift.id,
        customerId: params.customerId ?? null,
        subtotal: toDbDecimal(subtotal),
        taxTotal: toDbDecimal(taxTotal),
        grandTotal: toDbDecimal(grandTotal),
        taxRegime: org.activeTaxRegime,
        taxSnapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        voucherId: voucher.id,
        lines: {
          create: computedLines.map((l) => ({
            itemCode: l.itemCode,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePct: l.taxRatePct,
            taxAmount: l.taxAmount,
            lineTotal: l.lineTotal,
          })),
        },
        payments: {
          create: params.payments.map((p) => ({
            method: p.method,
            amount: toDbDecimal(p.amount),
            reference: p.reference ?? null,
          })),
        },
      },
      include: { lines: true, payments: true, voucher: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PosInvoice",
        entityId: posInvoice.id,
        action: "POST",
        nextJson: posInvoice,
        reason: `POS Checkout ${receiptNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return posInvoice;
  }, { maxWait: 10000, timeout: 30000 });
}
