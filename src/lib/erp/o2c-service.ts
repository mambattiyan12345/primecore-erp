import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { buildTaxSnapshot, type ExtendedTaxSnapshot } from "@/lib/tax/snapshot";
import { resolveIndiaGstSupply, type IndiaGstSupplyType } from "@/lib/tax/india-gst";

export type SalesSupplyTypeInput = IndiaGstSupplyType | "B2C";

function normalizeSalesSupplyType(params: {
  supplyType?: SalesSupplyTypeInput;
  sellerGstin?: string | null;
  placeOfSupply?: string | null;
  isInterState?: boolean;
  grandTotal: string;
}): IndiaGstSupplyType | undefined {
  if (!params.supplyType) return undefined;
  if (params.supplyType === "B2C") {
    return resolveIndiaGstSupply({
      sellerGstin: params.sellerGstin,
      buyerGstin: null,
      placeOfSupply: params.placeOfSupply,
      explicitInterState: params.isInterState,
      invoiceGrandTotal: params.grandTotal,
    }).supplyType;
  }
  return params.supplyType;
}
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { computeRealizedForexDiff } from "@/lib/accounting/realized-forex";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";

export interface CommercialLineInput {
  itemCode?: string | null;
  description: string;
  hsnSacCode?: string | null;
  uqc?: string;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
  cessRatePct?: string;
}

/**
 * Computes an ISO YYYY-MM-DD due date by adding `paymentTermsDays` (default 30) to `invoiceDate`.
 */
export function computeDueDateFromTerms(invoiceDate: string, paymentTermsDays?: number | null): string {
  const base = new Date(`${invoiceDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return invoiceDate;
  const days = Math.max(0, Math.trunc(paymentTermsDays ?? 0));
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function computeDocumentTotals(lines: CommercialLineInput[], options?: { isZeroRatedWithoutTax?: boolean }) {
  const computed = lines.map((line, index) => {
    const qty = d(line.quantity);
    const price = d(line.unitPrice);
    const rate = options?.isZeroRatedWithoutTax ? d(0) : d(line.taxRatePct);
    const cessRate = options?.isZeroRatedWithoutTax ? d(0) : d(line.cessRatePct ?? "0");
    const lineSubtotal = roundMoney(mulMoney(qty, price, 4), 2);
    const gstAmount = roundMoney(mulMoney(lineSubtotal, divMoney(rate, 100, 6), 4), 2);
    const cessAmount = roundMoney(mulMoney(lineSubtotal, divMoney(cessRate, 100, 6), 4), 2);
    const taxAmount = roundMoney(gstAmount.plus(cessAmount), 2);
    const lineTotal = roundMoney(lineSubtotal.plus(taxAmount), 2);
    return {
      lineOrder: index + 1,
      itemCode: line.itemCode ?? null,
      description: line.description,
      hsnSacCode: line.hsnSacCode ?? null,
      uqc: line.uqc,
      quantity: toDbDecimal(qty),
      unitPrice: toDbDecimal(price),
      taxRatePct: toDbDecimal(rate, 4),
      cessRatePct: toDbDecimal(cessRate, 4),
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
  supplyType?: SalesSupplyTypeInput;
  notes?: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, customer] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { activeTaxRegime: true, gstin: true },
      }),
      tx.party.findFirstOrThrow({
        where: { id: params.customerId, organizationId: params.organizationId },
      }),
    ]);

    const isZeroRatedWithoutTax =
      params.supplyType === "EXPWOP" ||
      params.supplyType === "SEZWOP" ||
      params.supplyType === "EXEMPT" ||
      params.supplyType === "NIL_RATED" ||
      params.supplyType === "NON_GST";

    const totals = computeDocumentTotals(params.lines, { isZeroRatedWithoutTax });
    const resolvedSupplyType = normalizeSalesSupplyType({
      supplyType: params.supplyType,
      sellerGstin: org.gstin,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      isInterState: params.isInterState,
      grandTotal: totals.grandTotal.toFixed(2),
    });
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
      sellerGstin: org.gstin,
      buyerGstin: customer.taxId,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      supplyType: resolvedSupplyType,
      lines: totals.computed.map((l) => ({
        description: l.description,
        hsnSacCode: l.hsnSacCode,
        uqc: l.uqc,
        quantity: l.quantity,
        taxableAmount: l.lineSubtotal.toFixed(2),
        taxRatePercent: l.taxRatePct,
        cessRatePercent: l.cessRatePct,
      })),
    });

    const quoteNumber = await generateDocumentNumber(params.organizationId, "SALES_QUOTE", "SQ", tx);
    const quote = await tx.salesQuote.create({
      data: {
        organizationId: params.organizationId,
        quoteNumber,
        customerId: customer.id,
        quoteDate: new Date(params.quoteDate),
        validUntil: params.validUntil ? new Date(params.validUntil) : null,
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        subtotal: toDbDecimal(snapshot.taxableAmount),
        taxTotal: toDbDecimal(snapshot.totalTaxAmount),
        grandTotal: toDbDecimal(snapshot.grandTotal),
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
  supplyType?: SalesSupplyTypeInput;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, customer] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { activeTaxRegime: true, gstin: true },
      }),
      tx.party.findFirstOrThrow({
        where: { id: params.customerId, organizationId: params.organizationId },
      }),
    ]);

    let verifiedQuoteId: string | null = null;
    if (params.quoteId) {
      const quote = await tx.salesQuote.findFirstOrThrow({
        where: { id: params.quoteId, organizationId: params.organizationId },
        select: { id: true },
      });
      verifiedQuoteId = quote.id;
    }

    const isZeroRatedWithoutTax =
      params.supplyType === "EXPWOP" ||
      params.supplyType === "SEZWOP" ||
      params.supplyType === "EXEMPT" ||
      params.supplyType === "NIL_RATED" ||
      params.supplyType === "NON_GST";

    const totals = computeDocumentTotals(params.lines, { isZeroRatedWithoutTax });
    const resolvedSupplyType = normalizeSalesSupplyType({
      supplyType: params.supplyType,
      sellerGstin: org.gstin,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      isInterState: params.isInterState,
      grandTotal: totals.grandTotal.toFixed(2),
    });
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
      sellerGstin: org.gstin,
      buyerGstin: customer.taxId,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      supplyType: resolvedSupplyType,
      lines: totals.computed.map((l) => ({
        description: l.description,
        hsnSacCode: l.hsnSacCode,
        uqc: l.uqc,
        quantity: l.quantity,
        taxableAmount: l.lineSubtotal.toFixed(2),
        taxRatePercent: l.taxRatePct,
        cessRatePercent: l.cessRatePct,
      })),
    });

    const orderNumber = await generateDocumentNumber(params.organizationId, "SALES_ORDER", "SO", tx);
    const order = await tx.salesOrder.create({
      data: {
        organizationId: params.organizationId,
        orderNumber,
        quoteId: verifiedQuoteId,
        customerId: customer.id,
        orderDate: new Date(params.orderDate),
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        subtotal: toDbDecimal(snapshot.taxableAmount),
        taxTotal: toDbDecimal(snapshot.totalTaxAmount),
        grandTotal: toDbDecimal(snapshot.grandTotal),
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

    if (verifiedQuoteId) {
      await tx.salesQuote.update({
        where: { id: verifiedQuoteId },
        data: { status: "FULFILLED" },
      });
    }

    return order;
  });
}

/**
 * Creates & posts a Sales Invoice, freezes multi-rate per-line taxSnapshotJson
 * (with auto-resolved Place of Supply, UTGST, RCM, and HSN summary),
 * and posts a balanced SALES Voucher:
 * Dr Accounts Receivable (Grand Total)
 *   Cr Sales Revenue (Subtotal)
 *   Cr Output Tax Payable (Tax Total, if > 0 and not RCM)
 */
export async function createAndPostSalesInvoice(
  params: {
    organizationId: string;
    customerId: string;
    salesOrderId?: string;
    invoiceKind?: "STANDARD" | "RETAINER" | "PROGRESS";
    invoiceDate: string;
    dueDate?: string;
    currencyCode: string;
    exchangeRate: string;
    isInterState?: boolean;
    isReverseCharge?: boolean;
    supplyType?: SalesSupplyTypeInput;
    costCentreId?: string | null;
    receivableAccountId: string;
    revenueAccountId: string;
    retainerLiabilityAccountId?: string;
    outputTaxAccountId: string;
    lines: CommercialLineInput[];
    actorId: string;
  },
  externalTx?: Prisma.TransactionClient
) {
  const runInTx = async (tx: Prisma.TransactionClient) => {
    const [org, customer] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { activeTaxRegime: true, gstin: true },
      }),
      tx.party.findFirstOrThrow({
        where: { id: params.customerId, organizationId: params.organizationId },
      }),
    ]);

    const invoiceKind = params.invoiceKind ?? "STANDARD";
    const resolvedDueDate =
      params.dueDate && params.dueDate.trim()
        ? params.dueDate.trim()
        : computeDueDateFromTerms(params.invoiceDate, customer.paymentTermsDays);

    let verifiedSalesOrderId: string | null = null;
    if (params.salesOrderId) {
      const so = await tx.salesOrder.findFirstOrThrow({
        where: { id: params.salesOrderId, organizationId: params.organizationId },
        select: { id: true },
      });
      verifiedSalesOrderId = so.id;
    }

    const isZeroRatedWithoutTax =
      params.supplyType === "EXPWOP" ||
      params.supplyType === "SEZWOP" ||
      params.supplyType === "EXEMPT" ||
      params.supplyType === "NIL_RATED" ||
      params.supplyType === "NON_GST";

    const totals = computeDocumentTotals(params.lines, { isZeroRatedWithoutTax });
    const resolvedSupplyType = normalizeSalesSupplyType({
      supplyType: params.supplyType,
      sellerGstin: org.gstin,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      isInterState: params.isInterState,
      grandTotal: totals.grandTotal.toFixed(2),
    });
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
      isReverseCharge: params.isReverseCharge,
      sellerGstin: org.gstin,
      buyerGstin: customer.taxId,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      supplyType: resolvedSupplyType,
      lines: totals.computed.map((l) => ({
        description: l.description,
        hsnSacCode: l.hsnSacCode,
        uqc: l.uqc,
        quantity: l.quantity,
        taxableAmount: l.lineSubtotal.toFixed(2),
        taxRatePercent: l.taxRatePct,
        cessRatePercent: l.cessRatePct,
      })),
    });

    const invoiceSubtotal = d(snapshot.taxableAmount);
    const invoiceGrandTotal = d(snapshot.grandTotal);
    const invoiceTaxTotal = params.isReverseCharge ? d(0) : d(snapshot.totalTaxAmount);
    const invoiceNumber =
      invoiceKind === "RETAINER"
        ? await generateDocumentNumber(params.organizationId, "RETAINER_INVOICE", "RET", tx)
        : await generateDocumentNumber(params.organizationId, "SALES_INVOICE", "INV", tx);

    let creditAccountId = params.revenueAccountId;
    if (invoiceKind === "RETAINER") {
      if (params.retainerLiabilityAccountId) {
        creditAccountId = params.retainerLiabilityAccountId;
      } else {
        const acc2220 = await tx.ledgerAccount.findFirst({
          where: { organizationId: params.organizationId, code: "2220" },
          select: { id: true },
        });
        if (!acc2220) {
          throw new Error(
            "Retainer Liability ledger (2220 — Customer Advances / Retainer Liability) is missing from Chart of Accounts."
          );
        }
        creditAccountId = acc2220.id;
      }
    }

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
        narration:
          invoiceKind === "RETAINER"
            ? `Retainer Receivable for ${invoiceNumber} (${customer.name})`
            : `AR Receivable for ${invoiceNumber} (${customer.name})`,
      },
      {
        accountId: creditAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(invoiceSubtotal),
        narration:
          invoiceKind === "RETAINER"
            ? `Customer Advance / Retainer Liability (2220) for ${invoiceNumber}`
            : `Sales Revenue for ${invoiceNumber}`,
      },
    ];

    if (invoiceTaxTotal.gt(0)) {
      voucherLines.push({
        accountId: params.outputTaxAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(invoiceTaxTotal),
        narration: `Output Tax (${org.activeTaxRegime}${snapshot.isUtgst ? " CGST+UTGST" : snapshot.isInterState ? " IGST" : ""}) for ${invoiceNumber}`,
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
        narration:
          invoiceKind === "RETAINER"
            ? `Retainer Invoice ${invoiceNumber} - ${customer.name}`
            : `Sales Invoice ${invoiceNumber} - ${customer.name}`,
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
        salesOrderId: verifiedSalesOrderId,
        customerId: customer.id,
        invoiceDate: new Date(params.invoiceDate),
        dueDate: new Date(resolvedDueDate),
        currencyCode: params.currencyCode,
        exchangeRate: toDbDecimal(params.exchangeRate, 8),
        subtotal: toDbDecimal(invoiceSubtotal),
        taxTotal: toDbDecimal(invoiceTaxTotal),
        grandTotal: toDbDecimal(invoiceGrandTotal),
        balanceDue: toDbDecimal(invoiceGrandTotal),
        status: "POSTED",
        invoiceKind,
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
            taxAmount: params.isReverseCharge ? "0.0000" : l.taxAmount,
            lineTotal: params.isReverseCharge ? toDbDecimal(l.lineSubtotal) : l.lineTotal,
          })),
        },
      },
      include: { lines: true, customer: true, voucher: true },
    });

    if (verifiedSalesOrderId) {
      await tx.salesOrder.update({
        where: { id: verifiedSalesOrderId },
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
        reason: `Posted ${invoiceKind === "RETAINER" ? "Retainer Invoice" : "Sales Invoice"} ${invoiceNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return invoice;
  };

  return externalTx
    ? runInTx(externalTx)
    : prisma.$transaction(runInTx, { maxWait: 10000, timeout: 30000 });
}

/**
 * Applies a previously issued Customer Retainer Invoice against a Final Sales Invoice:
 *   Dr 2220 Customer Advances / Retainer Liability (appliedAmount)
 *     Cr Accounts Receivable (appliedAmount)
 * Reduces targetInvoice.balanceDue and records retainerAppliedTotal on the retainer invoice.
 */
export async function applyRetainerToInvoice(params: {
  organizationId: string;
  retainerInvoiceId: string;
  targetInvoiceId: string;
  amountToApply: string;
  applyDate: string;
  receivableAccountId?: string;
  retainerLiabilityAccountId?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [retainer, target] = await Promise.all([
      tx.salesInvoice.findFirstOrThrow({
        where: { id: params.retainerInvoiceId, organizationId: params.organizationId },
        include: { customer: true },
      }),
      tx.salesInvoice.findFirstOrThrow({
        where: { id: params.targetInvoiceId, organizationId: params.organizationId },
        include: { customer: true },
      }),
    ]);

    if (retainer.invoiceKind !== "RETAINER") {
      throw new Error(`Document ${retainer.invoiceNumber} is not a Retainer Invoice.`);
    }
    if (retainer.status === "CANCELLED" || retainer.status === "DRAFT") {
      throw new Error(
        `Retainer Invoice ${retainer.invoiceNumber} cannot be applied while in ${retainer.status} status.`
      );
    }
    if (target.invoiceKind === "RETAINER") {
      throw new Error("Cannot apply a retainer against another Retainer Invoice.");
    }
    if (target.status === "CANCELLED" || target.status === "DRAFT" || target.status === "PAID") {
      throw new Error(
        `Target Invoice ${target.invoiceNumber} cannot accept retainer application in ${target.status} status.`
      );
    }
    if (retainer.customerId !== target.customerId) {
      throw new Error("Retainer Invoice and Final Sales Invoice must belong to the same customer.");
    }
    if (retainer.currencyCode !== target.currencyCode) {
      throw new Error(
        `Currency mismatch: Retainer (${retainer.currencyCode}) vs Invoice (${target.currencyCode}).`
      );
    }

    const amount = roundMoney(d(params.amountToApply), 2);
    if (amount.lte(0)) {
      throw new Error("Retainer amount to apply must be > 0.");
    }

    const targetBalance = roundMoney(d(target.balanceDue.toString()), 2);
    if (amount.gt(targetBalance)) {
      throw new Error(
        `Amount to apply (${amount.toFixed(2)}) exceeds target invoice balance due (${targetBalance.toFixed(2)}).`
      );
    }

    const retainerSnap =
      retainer.taxSnapshotJson &&
      typeof retainer.taxSnapshotJson === "object" &&
      !Array.isArray(retainer.taxSnapshotJson)
        ? (retainer.taxSnapshotJson as Record<string, unknown>)
        : {};
    const alreadyApplied = roundMoney(
      d(typeof retainerSnap.retainerAppliedTotal === "string" ? retainerSnap.retainerAppliedTotal : "0"),
      2
    );
    const availableRetainer = roundMoney(d(retainer.subtotal.toString()).minus(alreadyApplied), 2);
    if (amount.gt(availableRetainer)) {
      throw new Error(
        `Amount to apply (${amount.toFixed(2)}) exceeds unapplied retainer liability (${availableRetainer.toFixed(2)}).`
      );
    }

    const retainerLiabilityAccId =
      params.retainerLiabilityAccountId ??
      (
        await tx.ledgerAccount.findFirst({
          where: { organizationId: params.organizationId, code: "2220" },
          select: { id: true },
        })
      )?.id;
    if (!retainerLiabilityAccId) {
      throw new Error("Retainer Liability ledger (2220) not found in Chart of Accounts.");
    }

    const arAccId =
      target.customer.receivableAccountId ??
      params.receivableAccountId ??
      (
        await tx.ledgerAccount.findFirst({
          where: { organizationId: params.organizationId, code: "1100" },
          select: { id: true },
        })
      )?.id;
    if (!arAccId) {
      throw new Error("Accounts Receivable ledger (1100) not found.");
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "JOURNAL",
        postingDate: params.applyDate,
        referenceNumber: `${retainer.invoiceNumber}->${target.invoiceNumber}`,
        currencyCode: target.currencyCode,
        exchangeRate: target.exchangeRate.toString(),
        narration: `Apply Retainer ${retainer.invoiceNumber} to Invoice ${target.invoiceNumber} (${target.customer.name})`,
        postImmediately: true,
        sourceEntityType: "SalesInvoice",
        lines: [
          {
            accountId: retainerLiabilityAccId,
            partyRef: target.customerId,
            debitAmount: toDbDecimal(amount),
            creditAmount: "0.0000",
            narration: `Release Customer Advance Liability (${retainer.invoiceNumber})`,
          },
          {
            accountId: arAccId,
            partyRef: target.customerId,
            debitAmount: "0.0000",
            creditAmount: toDbDecimal(amount),
            narration: `Settle AR Invoice ${target.invoiceNumber} via Retainer`,
          },
        ],
      },
      params.actorId,
      tx
    );

    const newTargetPaid = roundMoney(d(target.amountPaid.toString()).plus(amount), 2);
    const newTargetBal = roundMoney(d(target.grandTotal.toString()).minus(newTargetPaid), 2);
    const updatedTarget = await tx.salesInvoice.update({
      where: { id: target.id },
      data: {
        amountPaid: toDbDecimal(newTargetPaid),
        balanceDue: toDbDecimal(newTargetBal.lt(0) ? 0 : newTargetBal),
        status: newTargetBal.lte(0) ? "PAID" : "PARTIAL",
      },
      include: { customer: true, lines: true, voucher: { select: { voucherNumber: true } } },
    });

    const nextAppliedTotal = roundMoney(alreadyApplied.plus(amount), 2);
    const prevApplications = Array.isArray(retainerSnap.retainerApplications)
      ? (retainerSnap.retainerApplications as Array<Record<string, unknown>>)
      : [];
    const updatedRetainer = await tx.salesInvoice.update({
      where: { id: retainer.id },
      data: {
        taxSnapshotJson: {
          ...retainerSnap,
          retainerAppliedTotal: nextAppliedTotal.toFixed(2),
          retainerApplications: [
            ...prevApplications,
            {
              targetInvoiceId: target.id,
              targetInvoiceNumber: target.invoiceNumber,
              amount: amount.toFixed(2),
              voucherId: voucher.id,
              appliedAt: new Date().toISOString(),
            },
          ],
        } as unknown as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SalesInvoice",
        entityId: target.id,
        action: "UPDATE",
        previousJson: { balanceDue: target.balanceDue.toString(), status: target.status },
        nextJson: {
          balanceDue: updatedTarget.balanceDue.toString(),
          status: updatedTarget.status,
          appliedRetainer: retainer.invoiceNumber,
          appliedAmount: amount.toFixed(2),
          voucherId: voucher.id,
        },
        reason: `Applied retainer ${retainer.invoiceNumber} (${amount.toFixed(2)}) to ${target.invoiceNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return {
      voucher,
      targetInvoice: updatedTarget,
      retainerInvoice: updatedRetainer,
      appliedAmount: amount.toFixed(2),
      remainingRetainer: roundMoney(d(retainer.subtotal.toString()).minus(nextAppliedTotal), 2).toFixed(2),
    };
  }, { maxWait: 10000, timeout: 30000 });
}

/**
 * Records a CustomerPayment allocated to SalesInvoices and posts a balanced RECEIPT Voucher
 * with automatic Realized Forex Gain/Loss and strict multi-tenant invoice ownership enforcement.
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

    const verifiedInvoices = new Map<
      string,
      {
        id: string;
        currencyCode: string;
        exchangeRate: { toString(): string };
        amountPaid: { toString(): string };
        grandTotal: { toString(): string };
      }
    >();

    for (const alloc of params.allocations) {
      const inv = await tx.salesInvoice.findFirstOrThrow({
        where: {
          id: alloc.invoiceId,
          organizationId: params.organizationId,
          customerId: customer.id,
        },
      });
      if (inv.currencyCode !== params.currencyCode) {
        throw new Error(
          `Currency mismatch: payment is in ${params.currencyCode} but invoice ${inv.invoiceNumber} is in ${inv.currencyCode}`
        );
      }
      verifiedInvoices.set(alloc.invoiceId, inv);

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

      if (totalRealizedDiff.gt(0)) {
        if (!gainAcc) throw new Error("Forex Gain ledger (4200) is required to post realized FX gain");
        voucherLines.push({
          accountId: gainAcc,
          partyRef: customer.id,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(totalRealizedDiff),
          narration: `Realized Forex Gain on ${receiptNumber}`,
        });
      } else if (totalRealizedDiff.lt(0)) {
        if (!lossAcc) throw new Error("Forex Loss ledger (6300) is required to post realized FX loss");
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
      const inv = verifiedInvoices.get(alloc.invoiceId)!;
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
    const customer = await tx.party.findFirstOrThrow({
      where: { id: params.customerId, organizationId: params.organizationId },
      select: { id: true },
    });

    let verifiedSalesOrderId: string | null = null;
    if (params.salesOrderId) {
      const so = await tx.salesOrder.findFirstOrThrow({
        where: { id: params.salesOrderId, organizationId: params.organizationId },
        select: { id: true },
      });
      verifiedSalesOrderId = so.id;
    }

    const challanNumber = await generateDocumentNumber(params.organizationId, "DELIVERY_CHALLAN", "DC", tx);
    const challan = await tx.deliveryChallan.create({
      data: {
        organizationId: params.organizationId,
        challanNumber,
        salesOrderId: verifiedSalesOrderId,
        customerId: customer.id,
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
  isInterState?: boolean;
  isReverseCharge?: boolean;
  supplyType?: SalesSupplyTypeInput;
  reason?: string;
  receivableAccountId: string;
  revenueAccountId: string;
  outputTaxAccountId: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, customer] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { activeTaxRegime: true, gstin: true },
      }),
      tx.party.findFirstOrThrow({
        where: { id: params.customerId, organizationId: params.organizationId },
      }),
    ]);

    const linkedInv = params.salesInvoiceId
      ? await tx.salesInvoice.findFirstOrThrow({
          where: {
            id: params.salesInvoiceId,
            organizationId: params.organizationId,
          },
        })
      : null;

    const linkedSnap = linkedInv?.taxSnapshotJson as unknown as ExtendedTaxSnapshot | undefined;
    const resolvedInterState = params.isInterState ?? linkedSnap?.isInterState;
    const resolvedRcm = params.isReverseCharge ?? linkedSnap?.isReverseCharge ?? false;
    const rawSupplyType = params.supplyType ?? linkedSnap?.supplyType;
    const isZeroRatedWithoutTax =
      rawSupplyType === "EXPWOP" ||
      rawSupplyType === "SEZWOP" ||
      rawSupplyType === "EXEMPT" ||
      rawSupplyType === "NIL_RATED" ||
      rawSupplyType === "NON_GST";

    const totals = computeDocumentTotals(params.lines, { isZeroRatedWithoutTax });
    const resolvedSupplyType = normalizeSalesSupplyType({
      supplyType: rawSupplyType,
      sellerGstin: org.gstin,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      isInterState: resolvedInterState,
      grandTotal: totals.grandTotal.toFixed(2),
    });
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: resolvedInterState,
      isReverseCharge: resolvedRcm,
      sellerGstin: org.gstin,
      buyerGstin: customer.taxId,
      placeOfSupply: customer.placeOfSupply ?? undefined,
      supplyType: resolvedSupplyType,
      lines: totals.computed.map((l) => ({
        description: l.description,
        hsnSacCode: l.hsnSacCode,
        uqc: l.uqc,
        quantity: l.quantity,
        taxableAmount: l.lineSubtotal.toFixed(2),
        taxRatePercent: l.taxRatePct,
        cessRatePercent: l.cessRatePct,
      })),
    });

    const cnSubtotal = d(snapshot.taxableAmount);
    const cnTaxTotal = resolvedRcm ? d(0) : d(snapshot.totalTaxAmount);
    const cnGrandTotal = d(snapshot.grandTotal);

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
        debitAmount: toDbDecimal(cnSubtotal),
        creditAmount: "0.0000",
        narration: `Sales Return / Credit Note ${creditNoteNumber}`,
      },
      {
        accountId: customer.receivableAccountId ?? params.receivableAccountId,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(cnGrandTotal),
        narration: `Credit Note ${creditNoteNumber} - ${customer.name}`,
      },
    ];
    if (cnTaxTotal.gt(0)) {
      voucherLines.push({
        accountId: params.outputTaxAccountId,
        partyRef: customer.id,
        debitAmount: toDbDecimal(cnTaxTotal),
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
        salesInvoiceId: linkedInv?.id ?? null,
        customerId: customer.id,
        noteDate: new Date(params.noteDate),
        subtotal: toDbDecimal(cnSubtotal),
        taxTotal: toDbDecimal(cnTaxTotal),
        grandTotal: toDbDecimal(cnGrandTotal),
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

    if (linkedInv) {
      const nextBal = roundMoney(d(linkedInv.balanceDue.toString()).minus(cnGrandTotal), 2);
      await tx.salesInvoice.update({
        where: { id: linkedInv.id },
        data: {
          balanceDue: toDbDecimal(nextBal.lt(0) ? 0 : nextBal),
          status: nextBal.lte(0) ? "PAID" : "PARTIAL",
        },
      });
    }

    return creditNote;
  });
}
