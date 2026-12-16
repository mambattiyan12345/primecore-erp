import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { computeRealizedForexDiff } from "@/lib/accounting/realized-forex";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { evaluateThreeWayMatch } from "@/lib/erp/three-way-match";
import { postStockMovement } from "@/lib/erp/inventory-valuation";
import { recordEditLog } from "@/lib/governance/edit-log";
import type { CommercialLineInput } from "@/lib/erp/o2c-service";

function computeBillTotals(lines: CommercialLineInput[]) {
  const computed = lines.map((line, index) => {
    const qty = d(line.quantity);
    const price = d(line.unitPrice);
    const rate = d(line.taxRatePct);
    const lineSubtotal = roundMoney(mulMoney(qty, price, 4), 2);
    const taxAmount = roundMoney(mulMoney(lineSubtotal, divMoney(rate, 100, 6), 4), 2);
    const lineTotal = roundMoney(lineSubtotal.plus(taxAmount), 2);
    return {
      lineOrder: index + 1,
      itemCode: line.itemCode ?? null,
      description: line.description,
      hsnSacCode: line.hsnSacCode ?? null,
      quantity: toDbDecimal(qty),
      unitPrice: toDbDecimal(price),
      taxRatePct: toDbDecimal(rate, 4),
      lineSubtotal,
      taxAmount: toDbDecimal(taxAmount),
      lineTotal: toDbDecimal(lineTotal),
    };
  });

  const subtotal = roundMoney(sumMoney(computed.map((c) => c.lineSubtotal)), 2);
  const taxTotal = roundMoney(sumMoney(computed.map((c) => c.taxAmount)), 2);
  const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
  const effectiveRate = subtotal.gt(0)
    ? divMoney(taxTotal.times(100), subtotal, 4).toFixed(4)
    : "0";

  return { computed, subtotal, taxTotal, grandTotal, effectiveRate };
}

export async function createPurchaseOrder(params: {
  organizationId: string;
  vendorId: string;
  orderDate: string;
  expectedDate?: string;
  currencyCode: string;
  exchangeRate: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true },
    });
    const totals = computeBillTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
    });
    const poNumber = await generateDocumentNumber(params.organizationId, "PURCHASE_ORDER", "PO", tx);

    const po = await tx.purchaseOrder.create({
      data: {
        organizationId: params.organizationId,
        poNumber,
        vendorId: params.vendorId,
        orderDate: new Date(params.orderDate),
        expectedDate: params.expectedDate ? new Date(params.expectedDate) : null,
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        subtotal: toDbDecimal(totals.subtotal),
        taxTotal: toDbDecimal(totals.taxTotal),
        grandTotal: toDbDecimal(totals.grandTotal),
        status: "CONFIRMED",
        taxSnapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        lines: {
          create: totals.computed.map((l) => ({
            lineOrder: l.lineOrder,
            itemCode: l.itemCode,
            description: l.description,
            hsnSacCode: l.hsnSacCode,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePct: l.taxRatePct,
            lineTotal: l.lineTotal,
          })),
        },
      },
      include: { lines: true, vendor: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PurchaseOrder",
        entityId: po.id,
        action: "CREATE",
        nextJson: po,
        reason: `Created Purchase Order ${poNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return po;
  });
}

export async function createGoodsReceiptNote(params: {
  organizationId: string;
  purchaseOrderId?: string;
  vendorId: string;
  receiptDate: string;
  notes?: string;
  lines: Array<{
    itemCode?: string | null;
    description: string;
    acceptedQty: string;
    rejectedQty?: string;
    unitCost: string;
  }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const grnNumber = await generateDocumentNumber(params.organizationId, "GRN", "GRN", tx);

    const grn = await tx.goodsReceiptNote.create({
      data: {
        organizationId: params.organizationId,
        grnNumber,
        purchaseOrderId: params.purchaseOrderId ?? null,
        vendorId: params.vendorId,
        receiptDate: new Date(params.receiptDate),
        notes: params.notes ?? null,
        lines: {
          create: params.lines.map((l) => ({
            itemCode: l.itemCode ?? null,
            description: l.description,
            acceptedQty: toDbDecimal(l.acceptedQty),
            rejectedQty: toDbDecimal(l.rejectedQty ?? "0"),
            unitCost: toDbDecimal(l.unitCost),
          })),
        },
      },
      include: { lines: true, vendor: true },
    });

    if (params.purchaseOrderId) {
      const poLines = await tx.purchaseOrderLine.findMany({
        where: { poId: params.purchaseOrderId },
      });
      for (const gl of params.lines) {
        const match = poLines.find(
          (pl) =>
            (gl.itemCode && pl.itemCode === gl.itemCode) ||
            pl.description.toLowerCase() === gl.description.toLowerCase()
        );
        if (match) {
          const nextRec = d(match.receivedQty.toString()).plus(gl.acceptedQty);
          await tx.purchaseOrderLine.update({
            where: { id: match.id },
            data: { receivedQty: toDbDecimal(nextRec) },
          });
        }
      }
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "GoodsReceiptNote",
        entityId: grn.id,
        action: "POST",
        nextJson: grn,
        reason: `Posted GRN ${grnNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    const defaultGodown = await tx.godown.findFirst({
      where: { organizationId: params.organizationId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    });
    if (defaultGodown) {
      for (const gl of params.lines) {
        if (!gl.itemCode) continue;
        const item = await tx.item.findFirst({
          where: { organizationId: params.organizationId, sku: gl.itemCode },
        });
        if (item && d(gl.acceptedQty).gt(0)) {
          await postStockMovement(
            {
              organizationId: params.organizationId,
              itemId: item.id,
              godownId: defaultGodown.id,
              movementType: "IN",
              postingDate: params.receiptDate,
              quantity: gl.acceptedQty,
              unitCost: gl.unitCost,
              sourceType: "GoodsReceiptNote",
              sourceId: grn.id,
              notes: `GRN ${grnNumber}`,
            },
            tx
          );
        }
      }
    }

    return grn;
  });
}

/**
 * Posts a VendorBill with automated 3-Way Match validation (PO vs GRN vs Bill).
 * Blocks variance unless overrideVariance=true, and posts a balanced PURCHASE Voucher:
 * Dr Expense/COGS (Subtotal)
 * Dr Input Tax Receivable (Tax Total, if > 0)
 *   Cr Accounts Payable (Grand Total)
 */
export async function createAndPostVendorBill(params: {
  organizationId: string;
  vendorId: string;
  vendorInvoiceRef?: string;
  purchaseOrderId?: string | null;
  grnId?: string | null;
  billDate: string;
  dueDate: string;
  currencyCode: string;
  exchangeRate: string;
  isInterState?: boolean;
  overrideVariance?: boolean;
  costCentreId?: string | null;
  expenseAccountId: string;
  inputTaxAccountId: string;
  payableAccountId: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true },
    });
    const vendor = await tx.party.findFirstOrThrow({
      where: { id: params.vendorId, organizationId: params.organizationId },
    });

    const po = params.purchaseOrderId
      ? await tx.purchaseOrder.findFirst({
          where: { id: params.purchaseOrderId, organizationId: params.organizationId },
          include: { lines: true },
        })
      : null;

    const grn = params.grnId
      ? await tx.goodsReceiptNote.findFirst({
          where: { id: params.grnId, organizationId: params.organizationId },
          include: { lines: true },
        })
      : null;

    const matchResult = evaluateThreeWayMatch({
      poLines: po?.lines.map((l) => ({
        itemCode: l.itemCode,
        description: l.description,
        quantity: l.quantity.toString(),
        unitPrice: l.unitPrice.toString(),
      })),
      grnLines: grn?.lines.map((l) => ({
        itemCode: l.itemCode,
        description: l.description,
        acceptedQty: l.acceptedQty.toString(),
      })),
      billLines: params.lines.map((l) => ({
        itemCode: l.itemCode,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
      })),
    });

    if (
      (matchResult.status === "QTY_VARIANCE" || matchResult.status === "PRICE_VARIANCE") &&
      !params.overrideVariance
    ) {
      throw new Error(
        `3-Way Match blocked bill (${matchResult.status}). Inspect PO vs GRN variance or supply overrideVariance=true.`
      );
    }

    const finalMatchStatus =
      (matchResult.status === "QTY_VARIANCE" || matchResult.status === "PRICE_VARIANCE") &&
      params.overrideVariance
        ? "OVERRIDE_APPROVED"
        : matchResult.status;

    const totals = computeBillTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
    });

    const billNumber = await generateDocumentNumber(params.organizationId, "VENDOR_BILL", "BILL", tx);

    const voucherLines: Array<{
      accountId: string;
      costCentreId?: string | null;
      partyRef?: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [
      {
        accountId: params.expenseAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: toDbDecimal(totals.subtotal),
        creditAmount: "0.0000",
        narration: `Purchase/Expense for ${billNumber} (${vendor.name})`,
      },
      {
        accountId: vendor.payableAccountId ?? params.payableAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totals.grandTotal),
        narration: `AP Payable for ${billNumber} (${vendor.name})`,
      },
    ];

    if (totals.taxTotal.gt(0)) {
      voucherLines.push({
        accountId: params.inputTaxAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: toDbDecimal(totals.taxTotal),
        creditAmount: "0.0000",
        narration: `Input Tax Credit (${org.activeTaxRegime}) for ${billNumber}`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "PURCHASE",
        postingDate: params.billDate,
        referenceNumber: billNumber,
        currencyCode: params.currencyCode,
        exchangeRate: params.exchangeRate,
        narration: `Vendor Bill ${billNumber} - ${vendor.name}`,
        postImmediately: true,
        sourceEntityType: "VendorBill",
        taxSnapshotJson: snapshot,
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const bill = await tx.vendorBill.create({
      data: {
        organizationId: params.organizationId,
        billNumber,
        vendorInvoiceRef: params.vendorInvoiceRef ?? null,
        purchaseOrderId: po?.id ?? null,
        grnId: grn?.id ?? null,
        vendorId: vendor.id,
        billDate: new Date(params.billDate),
        dueDate: new Date(params.dueDate),
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        subtotal: toDbDecimal(totals.subtotal),
        taxTotal: toDbDecimal(totals.taxTotal),
        grandTotal: toDbDecimal(totals.grandTotal),
        balanceDue: toDbDecimal(totals.grandTotal),
        status: "POSTED",
        matchStatus: finalMatchStatus,
        matchSummaryJson: matchResult as unknown as Prisma.InputJsonValue,
        taxRegime: org.activeTaxRegime,
        taxSnapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        costCentreId: params.costCentreId ?? null,
        voucherId: voucher.id,
        lines: {
          create: totals.computed.map((l) => ({
            lineOrder: l.lineOrder,
            itemCode: l.itemCode,
            description: l.description,
            hsnSacCode: l.hsnSacCode,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePct: l.taxRatePct,
            taxAmount: l.taxAmount,
            lineTotal: l.lineTotal,
          })),
        },
      },
      include: { lines: true, vendor: true, voucher: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "VendorBill",
        entityId: bill.id,
        action: "POST",
        nextJson: bill,
        reason: `Posted Vendor Bill ${billNumber} (3-Way Match: ${finalMatchStatus})`,
        actorId: params.actorId,
      },
      tx
    );

    return bill;
  });
}

export async function recordVendorPayment(params: {
  organizationId: string;
  vendorId: string;
  paymentDate: string;
  currencyCode: string;
  exchangeRate: string;
  bankAccountId: string;
  payableAccountId: string;
  forexGainAccountId?: string;
  forexLossAccountId?: string;
  reference?: string;
  allocations: Array<{ billId: string; allocatedAmount: string }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const vendor = await tx.party.findFirstOrThrow({
      where: { id: params.vendorId, organizationId: params.organizationId },
    });

    const totalPaid = roundMoney(
      sumMoney(params.allocations.map((a) => a.allocatedAmount)),
      2
    );
    if (totalPaid.lte(0)) {
      throw new Error("Payment allocation total must be > 0");
    }

    const paymentNumber = await generateDocumentNumber(
      params.organizationId,
      "VENDOR_PAYMENT",
      "VPAY",
      tx
    );

    let totalBookingBase = d(0);
    let totalSettlementBase = d(0);
    let totalRealizedDiff = d(0);

    for (const alloc of params.allocations) {
      const bill = await tx.vendorBill.findUniqueOrThrow({ where: { id: alloc.billId } });
      const fx = computeRealizedForexDiff({
        side: "AP",
        foreignAmount: alloc.allocatedAmount,
        bookingRate: bill.exchangeRate.toString(),
        settlementRate: params.exchangeRate,
      });
      totalBookingBase = totalBookingBase.plus(d(fx.bookingBaseTotal));
      totalSettlementBase = totalSettlementBase.plus(d(fx.settlementBaseTotal));
      totalRealizedDiff = totalRealizedDiff.plus(d(fx.realizedDiff));
    }

    const voucherLines: Array<{
      accountId: string;
      partyRef: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [
      {
        accountId: vendor.payableAccountId ?? params.payableAccountId,
        partyRef: vendor.id,
        debitAmount: toDbDecimal(totalBookingBase),
        creditAmount: "0.0000",
        narration: `AP Settlement (${vendor.name})`,
      },
      {
        accountId: params.bankAccountId,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totalSettlementBase),
        narration: `Payout from Bank/Cash (${paymentNumber})`,
      },
    ];

    if (!totalRealizedDiff.isZero()) {
      const gainAcc =
        params.forexGainAccountId ??
        (
          await tx.ledgerAccount.findFirst({
            where: { organizationId: params.organizationId, code: "4200" },
          })
        )?.id;
      const lossAcc =
        params.forexLossAccountId ??
        (
          await tx.ledgerAccount.findFirst({
            where: { organizationId: params.organizationId, code: "6300" },
          })
        )?.id;

      if (totalRealizedDiff.gt(0) && gainAcc) {
        voucherLines.push({
          accountId: gainAcc,
          partyRef: vendor.id,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(totalRealizedDiff),
          narration: `Realized Forex Gain on ${paymentNumber}`,
        });
      } else if (totalRealizedDiff.lt(0) && lossAcc) {
        voucherLines.push({
          accountId: lossAcc,
          partyRef: vendor.id,
          debitAmount: toDbDecimal(totalRealizedDiff.abs()),
          creditAmount: "0.0000",
          narration: `Realized Forex Loss on ${paymentNumber}`,
        });
      }
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "PAYMENT",
        postingDate: params.paymentDate,
        referenceNumber: paymentNumber,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Vendor Payment ${paymentNumber} - ${vendor.name}`,
        postImmediately: true,
        sourceEntityType: "VendorPayment",
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const payment = await tx.vendorPayment.create({
      data: {
        organizationId: params.organizationId,
        paymentNumber,
        vendorId: vendor.id,
        paymentDate: new Date(params.paymentDate),
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        amountPaid: toDbDecimal(totalPaid),
        bankAccountId: params.bankAccountId,
        reference: params.reference ?? null,
        voucherId: voucher.id,
        allocations: {
          create: params.allocations.map((a) => ({
            billId: a.billId,
            allocatedAmount: toDbDecimal(a.allocatedAmount),
          })),
        },
      },
      include: { allocations: true },
    });

    for (const alloc of params.allocations) {
      const bill = await tx.vendorBill.findUniqueOrThrow({ where: { id: alloc.billId } });
      const newPaid = roundMoney(d(bill.amountPaid.toString()).plus(alloc.allocatedAmount), 2);
      const newBal = roundMoney(d(bill.grandTotal.toString()).minus(newPaid), 2);
      await tx.vendorBill.update({
        where: { id: bill.id },
        data: {
          amountPaid: toDbDecimal(newPaid),
          balanceDue: toDbDecimal(newBal.lt(0) ? 0 : newBal),
          status: newBal.lte(0) ? "PAID" : "PARTIAL",
        },
      });
    }

    return payment;
  });
}

export async function createPurchaseRequisition(params: {
  organizationId: string;
  department?: string;
  requestDate?: string;
  notes?: string;
  lines: Array<{ itemCode?: string | null; description: string; quantity: string; estimatedRate: string }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const requisitionNumber = await generateDocumentNumber(params.organizationId, "PURCHASE_REQ", "PR", tx);
    const reqDoc = await tx.purchaseRequisition.create({
      data: {
        organizationId: params.organizationId,
        requisitionNumber,
        requestDate: params.requestDate ? new Date(params.requestDate) : new Date(),
        department: params.department ?? "General",
        status: "CONFIRMED",
        notes: params.notes ?? null,
        lines: {
          create: params.lines.map((l) => ({
            itemCode: l.itemCode ?? null,
            description: l.description,
            quantity: toDbDecimal(l.quantity),
            estimatedRate: toDbDecimal(l.estimatedRate),
          })),
        },
      },
      include: { lines: true },
    });
    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PurchaseRequisition",
        entityId: reqDoc.id,
        action: "CREATE",
        nextJson: reqDoc,
        reason: `Created Purchase Requisition ${requisitionNumber}`,
        actorId: params.actorId,
      },
      tx
    );
    return reqDoc;
  });
}

export async function createDebitNote(params: {
  organizationId: string;
  vendorId: string;
  vendorBillId?: string;
  noteDate: string;
  currencyCode: string;
  exchangeRate: string;
  reason?: string;
  expenseAccountId: string;
  inputTaxAccountId: string;
  payableAccountId: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true },
    });
    const vendor = await tx.party.findFirstOrThrow({
      where: { id: params.vendorId, organizationId: params.organizationId },
    });

    const totals = computeBillTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
    });
    const debitNoteNumber = await generateDocumentNumber(params.organizationId, "DEBIT_NOTE", "DN", tx);

    const voucherLines: Array<{
      accountId: string;
      partyRef: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [
      {
        accountId: vendor.payableAccountId ?? params.payableAccountId,
        partyRef: vendor.id,
        debitAmount: toDbDecimal(totals.grandTotal),
        creditAmount: "0.0000",
        narration: `Vendor Debit Note ${debitNoteNumber} - ${vendor.name}`,
      },
      {
        accountId: params.expenseAccountId,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totals.subtotal),
        narration: `Purchase Return / Debit Note ${debitNoteNumber}`,
      },
    ];
    if (totals.taxTotal.gt(0)) {
      voucherLines.push({
        accountId: params.inputTaxAccountId,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totals.taxTotal),
        narration: `Reverse Input Tax on ${debitNoteNumber}`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "DEBIT_NOTE",
        postingDate: params.noteDate,
        referenceNumber: debitNoteNumber,
        currencyCode: params.currencyCode,
        exchangeRate: params.exchangeRate,
        narration: `Debit Note ${debitNoteNumber} (${vendor.name})${params.reason ? ` — ${params.reason}` : ""}`,
        postImmediately: true,
        sourceEntityType: "DebitNote",
        taxSnapshotJson: snapshot,
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const debitNote = await tx.debitNote.create({
      data: {
        organizationId: params.organizationId,
        debitNoteNumber,
        vendorBillId: params.vendorBillId ?? null,
        vendorId: vendor.id,
        noteDate: new Date(params.noteDate),
        subtotal: toDbDecimal(totals.subtotal),
        taxTotal: toDbDecimal(totals.taxTotal),
        grandTotal: toDbDecimal(totals.grandTotal),
        reason: params.reason ?? null,
        status: "POSTED",
        taxSnapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        voucherId: voucher.id,
        lines: {
          create: totals.computed.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
          })),
        },
      },
      include: { vendor: true, lines: true, voucher: { select: { voucherNumber: true } } },
    });

    if (params.vendorBillId) {
      const bill = await tx.vendorBill.findUnique({ where: { id: params.vendorBillId } });
      if (bill) {
        const nextPaid = roundMoney(d(bill.amountPaid.toString()).plus(totals.grandTotal), 2);
        const nextBal = roundMoney(d(bill.grandTotal.toString()).minus(nextPaid), 2);
        await tx.vendorBill.update({
          where: { id: bill.id },
          data: {
            amountPaid: toDbDecimal(nextPaid),
            balanceDue: toDbDecimal(nextBal.lt(0) ? 0 : nextBal),
            status: nextBal.lte(0) ? "PAID" : "PARTIAL",
          },
        });
      }
    }

    return debitNote;
  });
}
