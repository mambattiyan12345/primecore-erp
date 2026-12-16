import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { computeRealizedForexDiff } from "@/lib/accounting/realized-forex";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";

export interface CommercialLineInput {
  itemCode?: string | null;
  description: string;
  hsnSacCode?: string | null;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
}

function computeDocumentTotals(lines: CommercialLineInput[]) {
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

export async function createSalesQuote(params: {
  organizationId: string;
  customerId: string;
  quoteDate: string;
  validUntil?: string;
  currencyCode: string;
  exchangeRate: string;
  isInterState?: boolean;
  notes?: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true },
    });

    const totals = computeDocumentTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
    });

    const quoteNumber = await generateDocumentNumber(params.organizationId, "SALES_QUOTE", "SQ", tx);
    const quote = await tx.salesQuote.create({
      data: {
        organizationId: params.organizationId,
        quoteNumber,
        customerId: params.customerId,
        quoteDate: new Date(params.quoteDate),
        validUntil: params.validUntil ? new Date(params.validUntil) : null,
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        subtotal: toDbDecimal(totals.subtotal),
        taxTotal: toDbDecimal(totals.taxTotal),
        grandTotal: toDbDecimal(totals.grandTotal),
        status: "SENT",
        taxSnapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        notes: params.notes ?? null,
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
      include: { lines: true, customer: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SalesQuote",
        entityId: quote.id,
        action: "CREATE",
        nextJson: quote,
        reason: `Created Sales Quote ${quoteNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return quote;
  });
}

export async function createSalesOrder(params: {
  organizationId: string;
  customerId: string;
  quoteId?: string;
  orderDate: string;
  currencyCode: string;
  exchangeRate: string;
  isInterState?: boolean;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true },
    });
    const totals = computeDocumentTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
    });

    const orderNumber = await generateDocumentNumber(params.organizationId, "SALES_ORDER", "SO", tx);
    const order = await tx.salesOrder.create({
      data: {
        organizationId: params.organizationId,
        orderNumber,
        quoteId: params.quoteId ?? null,
        customerId: params.customerId,
        orderDate: new Date(params.orderDate),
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
      include: { lines: true, customer: true },
    });

    if (params.quoteId) {
      await tx.salesQuote.update({
        where: { id: params.quoteId },
        data: { status: "FULFILLED" },
      });
    }

    return order;
  });
}

/**
 * Creates & posts a Sales Invoice, freezes taxSnapshotJson, and posts a balanced SALES Voucher:
 * Dr Accounts Receivable (Grand Total)
 *   Cr Sales Revenue (Subtotal)
 *   Cr Output Tax Payable (Tax Total, if > 0)
 */
export async function createAndPostSalesInvoice(params: {
  organizationId: string;
  customerId: string;
  salesOrderId?: string;
  invoiceDate: string;
  dueDate: string;
  currencyCode: string;
  exchangeRate: string;
  isInterState?: boolean;
  isReverseCharge?: boolean;
  costCentreId?: string | null;
  receivableAccountId: string;
  revenueAccountId: string;
  outputTaxAccountId: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true },
    });
    const customer = await tx.party.findFirstOrThrow({
      where: { id: params.customerId, organizationId: params.organizationId },
    });

    const totals = computeDocumentTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
      isReverseCharge: params.isReverseCharge,
      placeOfSupply: customer.placeOfSupply ?? undefined,
    });

    const invoiceGrandTotal = d(snapshot.grandTotal);
    const invoiceTaxTotal = params.isReverseCharge ? d(0) : d(snapshot.totalTaxAmount);
    const invoiceNumber = await generateDocumentNumber(params.organizationId, "SALES_INVOICE", "INV", tx);

    const voucherLines: Array<{
      accountId: string;
      costCentreId?: string | null;
      partyRef?: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [
      {
        accountId: customer.receivableAccountId ?? params.receivableAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: customer.id,
        debitAmount: toDbDecimal(invoiceGrandTotal),
        creditAmount: "0.0000",
        narration: `AR Receivable for ${invoiceNumber} (${customer.name})`,
      },
      {
        accountId: params.revenueAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totals.subtotal),
        narration: `Sales Revenue for ${invoiceNumber}`,
      },
    ];

    if (invoiceTaxTotal.gt(0)) {
      voucherLines.push({
        accountId: params.outputTaxAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(invoiceTaxTotal),
        narration: `Output Tax (${org.activeTaxRegime}) for ${invoiceNumber}`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "SALES",
        postingDate: params.invoiceDate,
        referenceNumber: invoiceNumber,
        currencyCode: params.currencyCode,
        exchangeRate: params.exchangeRate,
        narration: `Sales Invoice ${invoiceNumber} - ${customer.name}`,
        postImmediately: true,
        sourceEntityType: "SalesInvoice",
        taxSnapshotJson: snapshot,
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const invoice = await tx.salesInvoice.create({
      data: {
        organizationId: params.organizationId,
        invoiceNumber,
        salesOrderId: params.salesOrderId ?? null,
        customerId: customer.id,
        invoiceDate: new Date(params.invoiceDate),
        dueDate: new Date(params.dueDate),
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        subtotal: toDbDecimal(totals.subtotal),
        taxTotal: toDbDecimal(invoiceTaxTotal),
        grandTotal: toDbDecimal(invoiceGrandTotal),
        balanceDue: toDbDecimal(invoiceGrandTotal),
        status: "POSTED",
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
      include: { lines: true, customer: true, voucher: true },
    });

    if (params.salesOrderId) {
      await tx.salesOrder.update({
        where: { id: params.salesOrderId },
        data: { status: "FULFILLED" },
      });
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SalesInvoice",
        entityId: invoice.id,
        action: "POST",
        nextJson: invoice,
        reason: `Posted Sales Invoice ${invoiceNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return invoice;
  }, { maxWait: 10000, timeout: 30000 });
}

/**
 * Records a CustomerPayment allocated to SalesInvoices and posts a balanced RECEIPT Voucher.
 */
export async function recordCustomerPayment(params: {
  organizationId: string;
  customerId: string;
  paymentDate: string;
  currencyCode: string;
  exchangeRate: string;
  bankAccountId: string;
  receivableAccountId: string;
  forexGainAccountId?: string;
  forexLossAccountId?: string;
  reference?: string;
  allocations: Array<{ invoiceId: string; allocatedAmount: string }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const customer = await tx.party.findFirstOrThrow({
      where: { id: params.customerId, organizationId: params.organizationId },
    });

    const totalReceived = roundMoney(
      sumMoney(params.allocations.map((a) => a.allocatedAmount)),
      2
    );
    if (totalReceived.lte(0)) {
      throw new Error("Payment allocation total must be > 0");
    }

    const receiptNumber = await generateDocumentNumber(
      params.organizationId,
      "CUSTOMER_PAYMENT",
      "RCPT",
      tx
    );

    let totalBookingBase = d(0);
    let totalSettlementBase = d(0);
    let totalRealizedDiff = d(0);

    for (const alloc of params.allocations) {
      const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id: alloc.invoiceId } });
      const fx = computeRealizedForexDiff({
        side: "AR",
        foreignAmount: alloc.allocatedAmount,
        bookingRate: inv.exchangeRate.toString(),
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
        accountId: params.bankAccountId,
        partyRef: customer.id,
        debitAmount: toDbDecimal(totalSettlementBase),
        creditAmount: "0.0000",
        narration: `Receipt into Bank/Cash (${receiptNumber})`,
      },
      {
        accountId: customer.receivableAccountId ?? params.receivableAccountId,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totalBookingBase),
        narration: `AR Settlement (${customer.name})`,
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
          partyRef: customer.id,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(totalRealizedDiff),
          narration: `Realized Forex Gain on ${receiptNumber}`,
        });
      } else if (totalRealizedDiff.lt(0) && lossAcc) {
        voucherLines.push({
          accountId: lossAcc,
          partyRef: customer.id,
          debitAmount: toDbDecimal(totalRealizedDiff.abs()),
          creditAmount: "0.0000",
          narration: `Realized Forex Loss on ${receiptNumber}`,
        });
      }
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "RECEIPT",
        postingDate: params.paymentDate,
        referenceNumber: receiptNumber,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Customer Receipt ${receiptNumber} - ${customer.name}`,
        postImmediately: true,
        sourceEntityType: "CustomerPayment",
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const payment = await tx.customerPayment.create({
      data: {
        organizationId: params.organizationId,
        receiptNumber,
        customerId: customer.id,
        paymentDate: new Date(params.paymentDate),
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        amountReceived: toDbDecimal(totalReceived),
        bankAccountId: params.bankAccountId,
        reference: params.reference ?? null,
        voucherId: voucher.id,
        allocations: {
          create: params.allocations.map((a) => ({
            invoiceId: a.invoiceId,
            allocatedAmount: toDbDecimal(a.allocatedAmount),
          })),
        },
      },
      include: { allocations: true },
    });

    for (const alloc of params.allocations) {
      const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id: alloc.invoiceId } });
      const newPaid = roundMoney(d(inv.amountPaid.toString()).plus(alloc.allocatedAmount), 2);
      const newBal = roundMoney(d(inv.grandTotal.toString()).minus(newPaid), 2);
      await tx.salesInvoice.update({
        where: { id: inv.id },
        data: {
          amountPaid: toDbDecimal(newPaid),
          balanceDue: toDbDecimal(newBal.lt(0) ? 0 : newBal),
          status: newBal.lte(0) ? "PAID" : "PARTIAL",
        },
      });
    }

    return payment;
  }, { maxWait: 10000, timeout: 30000 });
}

export async function createDeliveryChallan(params: {
  organizationId: string;
  customerId: string;
  salesOrderId?: string;
  dispatchDate: string;
  vehicleNumber?: string;
  lines: Array<{ itemCode?: string | null; description: string; quantity: string }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const challanNumber = await generateDocumentNumber(params.organizationId, "DELIVERY_CHALLAN", "DC", tx);
    const challan = await tx.deliveryChallan.create({
      data: {
        organizationId: params.organizationId,
        challanNumber,
        salesOrderId: params.salesOrderId ?? null,
        customerId: params.customerId,
        dispatchDate: new Date(params.dispatchDate),
        vehicleNumber: params.vehicleNumber ?? null,
        status: "CONFIRMED",
        lines: {
          create: params.lines.map((l) => ({
            itemCode: l.itemCode ?? null,
            description: l.description,
            quantity: toDbDecimal(l.quantity),
          })),
        },
      },
      include: { customer: true, lines: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "DeliveryChallan",
        entityId: challan.id,
        action: "CREATE",
        nextJson: challan,
        reason: `Created Delivery Challan ${challanNumber}`,
        actorId: params.actorId,
      },
      tx
    );
    return challan;
  });
}

export async function createCreditNote(params: {
  organizationId: string;
  customerId: string;
  salesInvoiceId?: string;
  noteDate: string;
  currencyCode: string;
  exchangeRate: string;
  reason?: string;
  receivableAccountId: string;
  revenueAccountId: string;
  outputTaxAccountId: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true },
    });
    const customer = await tx.party.findFirstOrThrow({
      where: { id: params.customerId, organizationId: params.organizationId },
    });

    const totals = computeDocumentTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
    });

    const creditNoteNumber = await generateDocumentNumber(params.organizationId, "CREDIT_NOTE", "CN", tx);
    const voucherLines: Array<{
      accountId: string;
      partyRef: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [
      {
        accountId: params.revenueAccountId,
        partyRef: customer.id,
        debitAmount: toDbDecimal(totals.subtotal),
        creditAmount: "0.0000",
        narration: `Sales Return / Credit Note ${creditNoteNumber}`,
      },
      {
        accountId: customer.receivableAccountId ?? params.receivableAccountId,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(totals.grandTotal),
        narration: `Credit Note ${creditNoteNumber} - ${customer.name}`,
      },
    ];
    if (totals.taxTotal.gt(0)) {
      voucherLines.push({
        accountId: params.outputTaxAccountId,
        partyRef: customer.id,
        debitAmount: toDbDecimal(totals.taxTotal),
        creditAmount: "0.0000",
        narration: `Reverse Output Tax on ${creditNoteNumber}`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "CREDIT_NOTE",
        postingDate: params.noteDate,
        referenceNumber: creditNoteNumber,
        currencyCode: params.currencyCode,
        exchangeRate: params.exchangeRate,
        narration: `Credit Note ${creditNoteNumber} (${customer.name})${params.reason ? ` — ${params.reason}` : ""}`,
        postImmediately: true,
        sourceEntityType: "CreditNote",
        taxSnapshotJson: snapshot,
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const creditNote = await tx.creditNote.create({
      data: {
        organizationId: params.organizationId,
        creditNoteNumber,
        salesInvoiceId: params.salesInvoiceId ?? null,
        customerId: customer.id,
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
      include: { customer: true, lines: true, voucher: { select: { voucherNumber: true } } },
    });

    if (params.salesInvoiceId) {
      const inv = await tx.salesInvoice.findUnique({ where: { id: params.salesInvoiceId } });
      if (inv) {
        const nextPaid = roundMoney(d(inv.amountPaid.toString()).plus(totals.grandTotal), 2);
        const nextBal = roundMoney(d(inv.grandTotal.toString()).minus(nextPaid), 2);
        await tx.salesInvoice.update({
          where: { id: inv.id },
          data: {
            amountPaid: toDbDecimal(nextPaid),
            balanceDue: toDbDecimal(nextBal.lt(0) ? 0 : nextBal),
            status: nextBal.lte(0) ? "PAID" : "PARTIAL",
          },
        });
      }
    }

    return creditNote;
  });
}
