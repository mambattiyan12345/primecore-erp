import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { buildTaxSnapshot, type ExtendedTaxSnapshot } from "@/lib/tax/snapshot";
import {
  evaluateMsme43BhCompliance,
  type MsmeCategory,
  type Section17_5BlockedCategory,
} from "@/lib/tax/india-gst";
import { computeVendorTds, type IndiaTdsSectionCode } from "@/lib/tax/india-tds";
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
    const cessRate = d(line.cessRatePct ?? "0");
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

export async function createPurchaseOrder(params: {
  organizationId: string;
  vendorId: string;
  orderDate: string;
  expectedDate?: string;
  currencyCode: string;
  exchangeRate: string;
  isInterState?: boolean;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, vendor] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { activeTaxRegime: true, gstin: true },
      }),
      tx.party.findFirstOrThrow({
        where: { id: params.vendorId, organizationId: params.organizationId },
      }),
    ]);

    const totals = computeBillTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: params.isInterState,
      sellerGstin: vendor.taxId,
      buyerGstin: org.gstin,
      placeOfSupply: org.gstin ?? vendor.placeOfSupply ?? undefined,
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
    const poNumber = await generateDocumentNumber(params.organizationId, "PURCHASE_ORDER", "PO", tx);

    const po = await tx.purchaseOrder.create({
      data: {
        organizationId: params.organizationId,
        poNumber,
        vendorId: vendor.id,
        orderDate: new Date(params.orderDate),
        expectedDate: params.expectedDate ? new Date(params.expectedDate) : null,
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
    const vendor = await tx.party.findFirstOrThrow({
      where: { id: params.vendorId, organizationId: params.organizationId },
      select: { id: true },
    });

    let verifiedPoId: string | null = null;
    if (params.purchaseOrderId) {
      const po = await tx.purchaseOrder.findFirstOrThrow({
        where: { id: params.purchaseOrderId, organizationId: params.organizationId },
        select: { id: true },
      });
      verifiedPoId = po.id;
    }

    const grnNumber = await generateDocumentNumber(params.organizationId, "GRN", "GRN", tx);

    const grn = await tx.goodsReceiptNote.create({
      data: {
        organizationId: params.organizationId,
        grnNumber,
        purchaseOrderId: verifiedPoId,
        vendorId: vendor.id,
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

    if (verifiedPoId) {
      const poLines = await tx.purchaseOrderLine.findMany({
        where: { poId: verifiedPoId },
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
 * Posts a VendorBill with automated 3-Way Match validation (PO vs GRN vs Bill),
 * multi-rate per-line GST, Reverse Charge (Sec 9(3)/9(4)), Section 17(5) blocked ITC handling,
 * AP Vendor TDS (Sec 194C/194J/194H/194I/194Q + 206AA), and MSME Sec 43B(h) compliance tracking.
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
  isReverseCharge?: boolean;
  isItcBlocked17_5?: boolean;
  blockedItcCategory?: Section17_5BlockedCategory | null;
  rcmOutputTaxAccountId?: string;
  tdsSection?: IndiaTdsSectionCode;
  tdsRatePct?: string;
  tdsPayableAccountId?: string;
  vendorPan?: string;
  msmeCategory?: MsmeCategory;
  hasWrittenAgreement?: boolean;
  writtenAgreementDays?: number | null;
  overrideVariance?: boolean;
  costCentreId?: string | null;
  expenseAccountId: string;
  inputTaxAccountId: string;
  payableAccountId: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, vendor] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { activeTaxRegime: true, gstin: true },
      }),
      tx.party.findFirstOrThrow({
        where: { id: params.vendorId, organizationId: params.organizationId },
      }),
    ]);

    const po = params.purchaseOrderId
      ? await tx.purchaseOrder.findFirstOrThrow({
          where: { id: params.purchaseOrderId, organizationId: params.organizationId },
          include: { lines: true },
        })
      : null;

    const grn = params.grnId
      ? await tx.goodsReceiptNote.findFirstOrThrow({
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
      isReverseCharge: params.isReverseCharge,
      sellerGstin: vendor.taxId,
      buyerGstin: org.gstin,
      placeOfSupply: org.gstin ?? vendor.placeOfSupply ?? undefined,
      isItcBlocked17_5: params.isItcBlocked17_5,
      blockedItcCategory: params.blockedItcCategory,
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

    const billSubtotal = d(snapshot.taxableAmount);
    const billTaxTotal = d(snapshot.totalTaxAmount);
    const isRcm = Boolean(params.isReverseCharge);
    const isBlocked17_5 = Boolean(snapshot.isItcBlocked17_5);

    // AP TDS evaluation (Indian Income Tax Act — strictly on taxable subtotal excl. GST per CBDT Cir 23/2017)
    let tdsResult = null;
    let tdsAmount = d(0);
    if (params.tdsSection && org.activeTaxRegime === "INDIA_GST") {
      const billDt = new Date(params.billDate);
      const fyStartYear = billDt.getUTCMonth() >= 3 ? billDt.getUTCFullYear() : billDt.getUTCFullYear() - 1;
      const fyStart = new Date(Date.UTC(fyStartYear, 3, 1, 0, 0, 0, 0));
      const fyEnd = new Date(Date.UTC(fyStartYear + 1, 2, 31, 23, 59, 59, 999));

      const priorBills = await tx.vendorBill.findMany({
        where: {
          organizationId: params.organizationId,
          vendorId: vendor.id,
          status: { not: "CANCELLED" },
          billDate: { gte: fyStart, lte: fyEnd },
        },
        select: { subtotal: true },
      });
      const ytdTaxable = sumMoney(priorBills.map((b) => b.subtotal.toString()));

      // Extract 10-char PAN from vendor GSTIN if explicit PAN not passed
      const derivedPan =
        params.vendorPan ??
        (vendor.taxId && vendor.taxId.length === 15 ? vendor.taxId.slice(2, 12) : vendor.taxId);

      tdsResult = computeVendorTds({
        sectionCode: params.tdsSection,
        taxableAmountExcludingGst: billSubtotal.toFixed(2),
        ytdVendorTaxableTotal: ytdTaxable.toFixed(2),
        vendorPan: derivedPan,
        overrideRatePercent: params.tdsRatePct,
        forceDeduct: Boolean(params.tdsRatePct),
      });
      tdsAmount = d(tdsResult.tdsAmount);
    }

    // MSME Section 43B(h) compliance check (15 / 45-day MSMED Act limit for Micro & Small)
    const msme43Bh = evaluateMsme43BhCompliance({
      msmeUdyamNumber: vendor.msmeUdyamNumber,
      msmeCategory: params.msmeCategory,
      billDate: params.billDate,
      dueDate: params.dueDate,
      hasWrittenAgreement: params.hasWrittenAgreement,
      writtenAgreementDays: params.writtenAgreementDays,
    });

    const billNumber = await generateDocumentNumber(params.organizationId, "VENDOR_BILL", "BILL", tx);

    // Payable to vendor before TDS: under RCM vendor gets taxable only; otherwise subtotal + tax
    const vendorGrossPayable = isRcm ? billSubtotal : roundMoney(billSubtotal.plus(billTaxTotal), 2);
    const netVendorPayable = roundMoney(vendorGrossPayable.minus(tdsAmount), 2);
    if (netVendorPayable.lt(0)) {
      throw new Error("TDS deducted cannot exceed vendor bill payable amount");
    }

    // If ITC is blocked u/s 17(5), route tax to dedicated GL 6400 (Ineligible Input Tax Expense)
    // falling back to capitalizing/expensing into expenseAccountId if GL 6400 is absent.
    const blockedItcAccId =
      isBlocked17_5 && billTaxTotal.gt(0)
        ? (
            await tx.ledgerAccount.findFirst({
              where: { organizationId: params.organizationId, code: "6400" },
              select: { id: true },
            })
          )?.id ?? null
        : null;

    const expenseDebit =
      isBlocked17_5 && !blockedItcAccId
        ? roundMoney(billSubtotal.plus(billTaxTotal), 2)
        : billSubtotal;
    const itcDebit = isBlocked17_5 ? d(0) : billTaxTotal;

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
        debitAmount: toDbDecimal(expenseDebit),
        creditAmount: "0.0000",
        narration:
          isBlocked17_5 && !blockedItcAccId
            ? `Purchase/Expense incl. Sec 17(5) Ineligible ITC for ${billNumber} (${vendor.name})`
            : `Purchase/Expense for ${billNumber} (${vendor.name})`,
      },
      {
        accountId: vendor.payableAccountId ?? params.payableAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(netVendorPayable),
        narration: `AP Payable for ${billNumber} (${vendor.name})`,
      },
    ];

    if (isBlocked17_5 && blockedItcAccId && billTaxTotal.gt(0)) {
      voucherLines.push({
        accountId: blockedItcAccId,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: toDbDecimal(billTaxTotal),
        creditAmount: "0.0000",
        narration: `Sec 17(5) Blocked ITC Expense (GSTR-3B 4(B)(1)) for ${billNumber}`,
      });
    }

    if (itcDebit.gt(0)) {
      voucherLines.push({
        accountId: params.inputTaxAccountId,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: toDbDecimal(itcDebit),
        creditAmount: "0.0000",
        narration: isRcm
          ? `Input Tax Credit (RCM Sec 9(3)/9(4)) for ${billNumber}`
          : `Input Tax Credit (${org.activeTaxRegime}) for ${billNumber}`,
      });
    }

    if (isRcm && billTaxTotal.gt(0)) {
      const rcmPayableAcc =
        params.rcmOutputTaxAccountId ??
        (
          await tx.ledgerAccount.findFirst({
            where: { organizationId: params.organizationId, code: "2105" },
          })
        )?.id ??
        (
          await tx.ledgerAccount.findFirst({
            where: { organizationId: params.organizationId, code: "2100" },
          })
        )?.id;
      if (!rcmPayableAcc) {
        throw new Error(
          "RCM Output Tax Payable ledger (2105 / 2100) is required to post Reverse Charge bill"
        );
      }
      voucherLines.push({
        accountId: rcmPayableAcc,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(billTaxTotal),
        narration: `Reverse Charge GST Payable in Cash (GL 2105 • GSTR-3B 3.1(d)) for ${billNumber}`,
      });
    }

    if (tdsAmount.gt(0)) {
      const tdsAcc =
        params.tdsPayableAccountId ??
        (
          await tx.ledgerAccount.findFirst({
            where: { organizationId: params.organizationId, code: "2157" },
          })
        )?.id ??
        (
          await tx.ledgerAccount.findFirst({
            where: { organizationId: params.organizationId, code: "2150" },
          })
        )?.id ??
        (
          await tx.ledgerAccount.findFirst({
            where: { organizationId: params.organizationId, code: "2100" },
          })
        )?.id;
      if (!tdsAcc) {
        throw new Error(
          "Statutory Vendor TDS Payable ledger (2157 / 2150) is required to post AP TDS deduction"
        );
      }
      voucherLines.push({
        accountId: tdsAcc,
        costCentreId: params.costCentreId ?? null,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(tdsAmount),
        narration: `AP TDS Deducted (${tdsResult?.reason ?? params.tdsSection} • GL 2157) on ${billNumber}`,
      });
    }

    const enrichedSnapshot = {
      ...snapshot,
      ...(tdsResult ? { tdsSummary: tdsResult } : {}),
      ...(msme43Bh.applicable ? { msme43Bh } : {}),
    };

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
        taxSnapshotJson: enrichedSnapshot,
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
        subtotal: toDbDecimal(billSubtotal),
        taxTotal: toDbDecimal(billTaxTotal),
        grandTotal: toDbDecimal(vendorGrossPayable),
        balanceDue: toDbDecimal(netVendorPayable),
        status: "POSTED",
        matchStatus: finalMatchStatus,
        matchSummaryJson: {
          ...matchResult,
          msme43Bh,
        } as unknown as Prisma.InputJsonValue,
        taxRegime: org.activeTaxRegime,
        taxSnapshotJson: enrichedSnapshot as unknown as Prisma.InputJsonValue,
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
            lineTotal: isRcm ? toDbDecimal(l.lineSubtotal) : l.lineTotal,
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
        reason: `Posted Vendor Bill ${billNumber} (3-Way Match: ${finalMatchStatus})${msme43Bh.warning ? ` | ${msme43Bh.warning}` : ""}`,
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

    const verifiedBills = new Map<
      string,
      {
        id: string;
        currencyCode: string;
        exchangeRate: { toString(): string };
        amountPaid: { toString(): string };
        balanceDue: { toString(): string };
        grandTotal: { toString(): string };
      }
    >();

    for (const alloc of params.allocations) {
      const bill = await tx.vendorBill.findFirstOrThrow({
        where: {
          id: alloc.billId,
          organizationId: params.organizationId,
          vendorId: vendor.id,
        },
      });
      if (bill.currencyCode !== params.currencyCode) {
        throw new Error(
          `Currency mismatch: payment is in ${params.currencyCode} but vendor bill ${bill.billNumber} is in ${bill.currencyCode}`
        );
      }
      verifiedBills.set(alloc.billId, bill);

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

      if (totalRealizedDiff.gt(0)) {
        if (!gainAcc) throw new Error("Forex Gain ledger (4200) is required to post realized FX gain");
        voucherLines.push({
          accountId: gainAcc,
          partyRef: vendor.id,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(totalRealizedDiff),
          narration: `Realized Forex Gain on ${paymentNumber}`,
        });
      } else if (totalRealizedDiff.lt(0)) {
        if (!lossAcc) throw new Error("Forex Loss ledger (6300) is required to post realized FX loss");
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
      const bill = verifiedBills.get(alloc.billId)!;
      const newPaid = roundMoney(d(bill.amountPaid.toString()).plus(alloc.allocatedAmount), 2);
      const newBal = roundMoney(d(bill.balanceDue.toString()).minus(alloc.allocatedAmount), 2);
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
  isInterState?: boolean;
  isReverseCharge?: boolean;
  reason?: string;
  expenseAccountId: string;
  inputTaxAccountId: string;
  payableAccountId: string;
  lines: CommercialLineInput[];
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, vendor] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { activeTaxRegime: true, gstin: true },
      }),
      tx.party.findFirstOrThrow({
        where: { id: params.vendorId, organizationId: params.organizationId },
      }),
    ]);

    const linkedBill = params.vendorBillId
      ? await tx.vendorBill.findFirstOrThrow({
          where: { id: params.vendorBillId, organizationId: params.organizationId },
        })
      : null;

    const linkedSnap = linkedBill?.taxSnapshotJson as unknown as ExtendedTaxSnapshot | undefined;
    const resolvedInterState = params.isInterState ?? linkedSnap?.isInterState;
    const resolvedRcm = params.isReverseCharge ?? linkedSnap?.isReverseCharge ?? false;

    const totals = computeBillTotals(params.lines);
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: totals.subtotal.toFixed(2),
      taxRatePercent: totals.effectiveRate,
      isInterState: resolvedInterState,
      isReverseCharge: resolvedRcm,
      sellerGstin: vendor.taxId,
      buyerGstin: org.gstin,
      placeOfSupply: org.gstin ?? vendor.placeOfSupply ?? undefined,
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

    const dnSubtotal = d(snapshot.taxableAmount);
    const dnTaxTotal = resolvedRcm ? d(0) : d(snapshot.totalTaxAmount);
    const dnGrandTotal = d(snapshot.grandTotal);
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
        debitAmount: toDbDecimal(dnGrandTotal),
        creditAmount: "0.0000",
        narration: `Vendor Debit Note ${debitNoteNumber} - ${vendor.name}`,
      },
      {
        accountId: params.expenseAccountId,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(dnSubtotal),
        narration: `Purchase Return / Debit Note ${debitNoteNumber}`,
      },
    ];
    if (dnTaxTotal.gt(0)) {
      voucherLines.push({
        accountId: params.inputTaxAccountId,
        partyRef: vendor.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(dnTaxTotal),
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
        vendorBillId: linkedBill?.id ?? null,
        vendorId: vendor.id,
        noteDate: new Date(params.noteDate),
        subtotal: toDbDecimal(dnSubtotal),
        taxTotal: toDbDecimal(dnTaxTotal),
        grandTotal: toDbDecimal(dnGrandTotal),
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

    if (linkedBill) {
      const nextBal = roundMoney(d(linkedBill.balanceDue.toString()).minus(dnGrandTotal), 2);
      await tx.vendorBill.update({
        where: { id: linkedBill.id },
        data: {
          balanceDue: toDbDecimal(nextBal.lt(0) ? 0 : nextBal),
          status: nextBal.lte(0) ? "PAID" : "PARTIAL",
        },
      });
    }

    return debitNote;
  });
}
