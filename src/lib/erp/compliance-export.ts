import crypto from "crypto";
import type { ComplianceReturnType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, roundMoney, sumMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import type { ExtendedTaxSnapshot } from "@/lib/tax/snapshot";
import {
  computeGstr3bItcSetOff,
  evaluateEWayBillRules,
  evaluateMsme43BhCompliance,
  extractGstStateCode,
  isServiceSacCode,
  resolveIndiaGstSupply,
  validateGstin,
  validateHsnSac,
} from "@/lib/tax/india-gst";
import { validatePan, validateTan, type VendorTdsCalcResult } from "@/lib/tax/india-tds";

interface EnrichedBillSnapshot extends ExtendedTaxSnapshot {
  tdsSummary?: VendorTdsCalcResult;
  msme43Bh?: ReturnType<typeof evaluateMsme43BhCompliance>;
}

export function parseCompliancePeriodRange(periodCode: string): { from: Date; to: Date } | null {
  const trimmed = periodCode.trim().toUpperCase();
  if (!trimmed || trimmed === "ALL") return null;

  const monthMatch = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const month = Number(monthMatch[2]);
    const from = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
    const to = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    return { from, to };
  }

  // Indian FY Quarter: FY2026-27-Q1 (Apr-Jun), Q2 (Jul-Sep), Q3 (Oct-Dec), Q4 (Jan-Mar)
  const fyQuarterMatch = /^FY(\d{4})-(\d{2,4})-Q([1-4])$/.exec(trimmed);
  if (fyQuarterMatch) {
    const startYear = Number(fyQuarterMatch[1]);
    const q = Number(fyQuarterMatch[3]);
    const qStarts: Record<number, [number, number]> = {
      1: [startYear, 3], // Apr
      2: [startYear, 6], // Jul
      3: [startYear, 9], // Oct
      4: [startYear + 1, 0], // Jan
    };
    const [y, m] = qStarts[q];
    return {
      from: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0)),
      to: new Date(Date.UTC(y, m + 3, 0, 23, 59, 59, 999)),
    };
  }

  // Calendar Quarter: 2026-Q1..Q4
  const calQuarterMatch = /^(\d{4})-Q([1-4])$/.exec(trimmed);
  if (calQuarterMatch) {
    const year = Number(calQuarterMatch[1]);
    const q = Number(calQuarterMatch[2]);
    const startMonth = (q - 1) * 3;
    return {
      from: new Date(Date.UTC(year, startMonth, 1, 0, 0, 0, 0)),
      to: new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59, 999)),
    };
  }

  const fyMatch = /^FY(\d{4})-(\d{2,4})$/.exec(trimmed);
  if (fyMatch) {
    const startYear = Number(fyMatch[1]);
    const rawEnd = fyMatch[2];
    const endYear =
      rawEnd.length === 2 ? Math.floor(startYear / 100) * 100 + Number(rawEnd) : Number(rawEnd);
    const from = new Date(Date.UTC(startYear, 3, 1, 0, 0, 0, 0)); // Apr 1
    const to = new Date(Date.UTC(endYear, 2, 31, 23, 59, 59, 999)); // Mar 31
    return { from, to };
  }

  const yearMatch = /^(\d{4})$/.exec(trimmed);
  if (yearMatch) {
    const yr = Number(yearMatch[1]);
    return {
      from: new Date(Date.UTC(yr, 0, 1, 0, 0, 0, 0)),
      to: new Date(Date.UTC(yr, 11, 31, 23, 59, 59, 999)),
    };
  }

  return null;
}

function formatNicDate(dt: Date): string {
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = String(dt.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

function getIndianFyCode(dt: Date): string {
  const yr = dt.getUTCMonth() >= 3 ? dt.getUTCFullYear() : dt.getUTCFullYear() - 1;
  return `${yr}-${String((yr + 1) % 100).padStart(2, "0")}`;
}

function extractComponentsFromSnapshot(snap: ExtendedTaxSnapshot | null | undefined, fallbackTax: ReturnType<typeof d>, fallbackInterState = false) {
  let cgst = d(0);
  let sgst = d(0);
  let igst = d(0);
  let cess = d(0);

  if (snap?.components && snap.components.length > 0) {
    for (const comp of snap.components) {
      if (comp.code === "CGST") cgst = cgst.plus(d(comp.taxAmount));
      else if (comp.code === "SGST" || comp.code === "UTGST") sgst = sgst.plus(d(comp.taxAmount));
      else if (comp.code === "IGST") igst = igst.plus(d(comp.taxAmount));
      else if (comp.code === "CESS") cess = cess.plus(d(comp.taxAmount));
    }
  } else if (fallbackTax.gt(0)) {
    if (fallbackInterState) {
      igst = fallbackTax;
    } else {
      cgst = roundMoney(fallbackTax.div(2), 2);
      sgst = roundMoney(fallbackTax.minus(cgst), 2);
    }
  }

  return {
    cgst: roundMoney(cgst, 2),
    sgst: roundMoney(sgst, 2),
    igst: roundMoney(igst, 2),
    cess: roundMoney(cess, 2),
  };
}

export async function buildGstr2bImsComparison(organizationId: string, periodCode: string) {
  const range = parseCompliancePeriodRange(periodCode);
  const now = new Date();
  const bills = await prisma.vendorBill.findMany({
    where: {
      organizationId,
      status: { not: "CANCELLED" },
      ...(range ? { billDate: { gte: range.from, lte: range.to } } : {}),
    },
    include: { vendor: true },
    orderBy: { billDate: "desc" },
  });

  return bills.map((b) => {
    const snap = b.taxSnapshotJson as unknown as EnrichedBillSnapshot | null;
    const gstinCheck = validateGstin(b.vendor.taxId);
    const isBlocked17_5 = Boolean(snap?.isItcBlocked17_5);
    const isRcm = Boolean(snap?.isReverseCharge);
    const ageDays = Math.floor((now.getTime() - b.billDate.getTime()) / 86400_000);
    const unpaid = d(b.balanceDue.toString()).gt(0);
    const rule37AtRisk = unpaid && ageDays > 180;
    const msme = evaluateMsme43BhCompliance({
      msmeUdyamNumber: b.vendor.msmeUdyamNumber,
      billDate: b.billDate,
      dueDate: b.dueDate,
      asOfDate: now,
      balanceDue: b.balanceDue.toString(),
    });

    let gstr2bStatus: string;
    let imsSuggestedAction: "ACCEPT" | "REJECT" | "PENDING";
    if (!gstinCheck.valid) {
      gstr2bStatus = b.vendor.taxId ? "INVALID_SUPPLIER_GSTIN" : "MISSING_SUPPLIER_GSTIN";
      imsSuggestedAction = "PENDING";
    } else if (isBlocked17_5) {
      gstr2bStatus = "INELIGIBLE_SEC_17_5";
      imsSuggestedAction = "ACCEPT"; // Accept in IMS, reverse in GSTR-3B 4(B)(1)
    } else if (rule37AtRisk) {
      gstr2bStatus = "RULE_37_180_DAY_REVERSAL_DUE";
      imsSuggestedAction = "PENDING";
    } else {
      gstr2bStatus = "PENDING_2B_PORTAL_SYNC";
      imsSuggestedAction = "ACCEPT";
    }

    return {
      billId: b.id,
      billNumber: b.billNumber,
      vendorInvoiceRef: b.vendorInvoiceRef ?? b.billNumber,
      billDate: b.billDate.toISOString().slice(0, 10),
      vendorName: b.vendor.name,
      vendorGstin: gstinCheck.valid ? gstinCheck.normalized : b.vendor.taxId ?? "UNREGISTERED",
      gstinValid: gstinCheck.valid,
      gstinValidationError: gstinCheck.valid ? null : gstinCheck.reason ?? null,
      taxableAmount: toMoneyString(b.subtotal.toString()),
      itcAmount: isBlocked17_5 ? "0.00" : toMoneyString(b.taxTotal.toString()),
      blockedItcAmount: isBlocked17_5 ? toMoneyString(b.taxTotal.toString()) : "0.00",
      isReverseCharge: isRcm,
      isItcBlocked17_5: isBlocked17_5,
      rule37Over180DaysUnpaid: rule37AtRisk,
      msme43BhWarning: msme.warning,
      gstr2bStatus,
      imsSuggestedAction,
      imsAction: b.imsAction ?? null,
    };
  });
}

export async function generateComplianceReturn(params: {
  organizationId: string;
  returnType: ComplianceReturnType;
  periodCode: string; // e.g. 2026-12, 2026-Q1, FY2026-27, FY2026-27-Q1
}) {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
  });

  const range = parseCompliancePeriodRange(params.periodCode);
  const dateFilter = range ? { gte: range.from, lte: range.to } : undefined;

  const [
    salesInvoices,
    cancelledInvoiceCount,
    posInvoices,
    creditNotes,
    vendorBills,
    debitNotes,
  ] = await Promise.all([
    prisma.salesInvoice.findMany({
      where: {
        organizationId: params.organizationId,
        status: { not: "CANCELLED" },
        ...(dateFilter ? { invoiceDate: dateFilter } : {}),
      },
      include: { customer: true, lines: true },
      orderBy: { invoiceNumber: "asc" },
    }),
    prisma.salesInvoice.count({
      where: {
        organizationId: params.organizationId,
        status: "CANCELLED",
        ...(dateFilter ? { invoiceDate: dateFilter } : {}),
      },
    }),
    prisma.posInvoice.findMany({
      where: {
        organizationId: params.organizationId,
        ...(dateFilter ? { saleDate: dateFilter } : {}),
      },
      include: { customer: true, lines: true },
      orderBy: { receiptNumber: "asc" },
    }),
    prisma.creditNote.findMany({
      where: {
        organizationId: params.organizationId,
        status: { not: "CANCELLED" },
        ...(dateFilter ? { noteDate: dateFilter } : {}),
      },
      include: { customer: true, salesInvoice: true, lines: true },
      orderBy: { creditNoteNumber: "asc" },
    }),
    prisma.vendorBill.findMany({
      where: {
        organizationId: params.organizationId,
        status: { not: "CANCELLED" },
        ...(dateFilter ? { billDate: dateFilter } : {}),
      },
      include: { vendor: true, lines: true },
      orderBy: { billDate: "asc" },
    }),
    prisma.debitNote.findMany({
      where: {
        organizationId: params.organizationId,
        status: { not: "CANCELLED" },
        ...(dateFilter ? { noteDate: dateFilter } : {}),
      },
      include: { vendor: true, vendorBill: true, lines: true },
    }),
  ]);

  const orgStateCode = extractGstStateCode(org.gstin) ?? "27";

  // Outward accumulators
  let outwardTaxable = d(0);
  let outwardTax = d(0);
  let cgstOut = d(0);
  let sgstOut = d(0);
  let igstOut = d(0);
  let cessOut = d(0);

  let zeroRatedTaxable = d(0);
  let zeroRatedIgst = d(0);
  let exemptOutwardTaxable = d(0);
  let nonGstOutwardTaxable = d(0);

  const b2bEntries: Array<Record<string, unknown>> = [];
  const b2clEntries: Array<Record<string, unknown>> = [];
  const expEntries: Array<Record<string, unknown>> = [];
  const cdnrEntries: Array<Record<string, unknown>> = [];
  const cdnurEntries: Array<Record<string, unknown>> = [];

  // B2CS aggregated by (placeOfSupply | supplyType | rate)
  const b2csMap = new Map<
    string,
    { pos: string; supplyType: "INTRA" | "INTER"; rate: string; taxable: ReturnType<typeof d>; cgst: ReturnType<typeof d>; sgst: ReturnType<typeof d>; igst: ReturnType<typeof d>; cess: ReturnType<typeof d> }
  >();
  // Table 3.2 inter-state unregistered supplies by PoS
  const table32UnregMap = new Map<string, { pos: string; taxable: ReturnType<typeof d>; igst: ReturnType<typeof d> }>();
  // Table 12 HSN Summary split into B2B and B2C (GSTN May 2025 advisory)
  type HsnAgg = { hsn: string; uqc: string; isService: boolean; qty: ReturnType<typeof d>; rate: string; taxable: ReturnType<typeof d>; igst: ReturnType<typeof d>; cgst: ReturnType<typeof d>; sgst: ReturnType<typeof d>; cess: ReturnType<typeof d> };
  const hsnB2bMap = new Map<string, HsnAgg>();
  const hsnB2cMap = new Map<string, HsnAgg>();

  const addToHsn = (
    target: Map<string, HsnAgg>,
    hsn: string,
    rate: string,
    qty: ReturnType<typeof d>,
    taxable: ReturnType<typeof d>,
    igst: ReturnType<typeof d>,
    cgst: ReturnType<typeof d>,
    sgst: ReturnType<typeof d>,
    cess: ReturnType<typeof d>,
    sign: 1 | -1 = 1
  ) => {
    const cleanHsn = hsn.trim() || "9983";
    const key = `${cleanHsn}|${rate}`;
    const isSvc = isServiceSacCode(cleanHsn);
    const cur = target.get(key) ?? {
      hsn: cleanHsn,
      uqc: isSvc ? "OTH" : "NOS",
      isService: isSvc,
      qty: d(0),
      rate,
      taxable: d(0),
      igst: d(0),
      cgst: d(0),
      sgst: d(0),
      cess: d(0),
    };
    const mult = d(sign);
    cur.qty = cur.qty.plus(qty.times(mult));
    cur.taxable = cur.taxable.plus(taxable.times(mult));
    cur.igst = cur.igst.plus(igst.times(mult));
    cur.cgst = cur.cgst.plus(cgst.times(mult));
    cur.sgst = cur.sgst.plus(sgst.times(mult));
    cur.cess = cur.cess.plus(cess.times(mult));
    target.set(key, cur);
  };

  for (const inv of salesInvoices) {
    const snap = inv.taxSnapshotJson as unknown as ExtendedTaxSnapshot | null;
    const taxable = roundMoney(inv.subtotal.toString(), 2);
    const invTax = roundMoney(inv.taxTotal.toString(), 2);
    const grandTotal = roundMoney(inv.grandTotal.toString(), 2);
    const isRcmOutward = Boolean(snap?.isReverseCharge);

    const supply = resolveIndiaGstSupply({
      sellerGstin: org.gstin,
      buyerGstin: inv.customer.taxId,
      placeOfSupply: snap?.placeOfSupply ?? inv.customer.placeOfSupply,
      explicitInterState: snap?.isInterState,
      supplyType: snap?.supplyType,
      invoiceGrandTotal: grandTotal.toFixed(2),
    });

    // CRITICAL: Under RCM on outward supplies, recipient pays GST — supplier has ZERO output GST liability
    const comp = isRcmOutward
      ? { cgst: d(0), sgst: d(0), igst: d(0), cess: d(0) }
      : extractComponentsFromSnapshot(snap, invTax, supply.isInterState);
    const effectiveTax = comp.cgst.plus(comp.sgst).plus(comp.igst).plus(comp.cess);

    if (supply.supplyType === "EXPWP" || supply.supplyType === "EXPWOP" || supply.supplyType === "SEZWP" || supply.supplyType === "SEZWOP") {
      zeroRatedTaxable = zeroRatedTaxable.plus(taxable);
      zeroRatedIgst = zeroRatedIgst.plus(comp.igst);
      if (supply.supplyType === "EXPWP" || supply.supplyType === "EXPWOP") {
        expEntries.push({
          expType: supply.supplyType === "EXPWP" ? "WPAY" : "WOPAY",
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: inv.invoiceDate.toISOString().slice(0, 10),
          customerName: inv.customer.name,
          taxableValue: toMoneyString(taxable),
          igstAmount: toMoneyString(comp.igst),
          invoiceValue: toMoneyString(grandTotal),
        });
      }
    } else if (supply.supplyType === "EXEMPT" || supply.supplyType === "NIL_RATED") {
      exemptOutwardTaxable = exemptOutwardTaxable.plus(taxable);
    } else if (supply.supplyType === "NON_GST") {
      nonGstOutwardTaxable = nonGstOutwardTaxable.plus(taxable);
    }

    outwardTaxable = outwardTaxable.plus(taxable);
    outwardTax = outwardTax.plus(effectiveTax);
    cgstOut = cgstOut.plus(comp.cgst);
    sgstOut = sgstOut.plus(comp.sgst);
    igstOut = igstOut.plus(comp.igst);
    cessOut = cessOut.plus(comp.cess);

    const posCode = supply.placeOfSupplyCode ?? orgStateCode;
    const isB2b = supply.supplyType === "B2B" || supply.supplyType === "SEZWP" || supply.supplyType === "SEZWOP" || supply.supplyType === "DEEMED_EXPORT";

    if (isB2b) {
      b2bEntries.push({
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate.toISOString().slice(0, 10),
        customerName: inv.customer.name,
        customerTaxId: inv.customer.taxId ?? "UNREGISTERED",
        placeOfSupply: posCode,
        supplyType: supply.supplyType,
        reverseCharge: isRcmOutward ? "Y" : "N",
        taxableValue: toMoneyString(taxable),
        cgst: toMoneyString(comp.cgst),
        sgst: toMoneyString(comp.sgst),
        igst: toMoneyString(comp.igst),
        cess: toMoneyString(comp.cess),
        taxTotal: toMoneyString(effectiveTax),
        invoiceValue: toMoneyString(grandTotal),
        regime: inv.taxRegime,
      });
    } else if (supply.supplyType === "B2CL") {
      b2clEntries.push({
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate.toISOString().slice(0, 10),
        customerName: inv.customer.name,
        placeOfSupply: posCode,
        taxableValue: toMoneyString(taxable),
        igst: toMoneyString(comp.igst),
        invoiceValue: toMoneyString(grandTotal),
      });
      const t32 = table32UnregMap.get(posCode) ?? { pos: posCode, taxable: d(0), igst: d(0) };
      t32.taxable = t32.taxable.plus(taxable);
      t32.igst = t32.igst.plus(comp.igst);
      table32UnregMap.set(posCode, t32);
    } else if (supply.supplyType === "B2CS") {
      const rateBuckets = snap?.rateBuckets && snap.rateBuckets.length > 0
        ? snap.rateBuckets
        : [{
            ratePercent: taxable.gt(0) ? roundMoney(effectiveTax.times(100).div(taxable), 2).toFixed(2) : "0.00",
            taxableAmount: toMoneyString(taxable),
            cgstAmount: toMoneyString(comp.cgst),
            sgstAmount: toMoneyString(comp.sgst),
            utgstAmount: "0.00",
            igstAmount: toMoneyString(comp.igst),
            cessAmount: toMoneyString(comp.cess),
            totalTaxAmount: toMoneyString(effectiveTax),
          }];

      for (const rb of rateBuckets) {
        const key = `${posCode}|${supply.isInterState ? "INTER" : "INTRA"}|${rb.ratePercent}`;
        const cur = b2csMap.get(key) ?? {
          pos: posCode,
          supplyType: supply.isInterState ? "INTER" : "INTRA",
          rate: rb.ratePercent,
          taxable: d(0),
          cgst: d(0),
          sgst: d(0),
          igst: d(0),
          cess: d(0),
        };
        cur.taxable = cur.taxable.plus(d(rb.taxableAmount));
        cur.cgst = cur.cgst.plus(d(rb.cgstAmount));
        cur.sgst = cur.sgst.plus(d(rb.sgstAmount)).plus(d(rb.utgstAmount));
        cur.igst = cur.igst.plus(d(rb.igstAmount));
        cur.cess = cur.cess.plus(d(rb.cessAmount));
        b2csMap.set(key, cur);

        if (supply.isInterState) {
          const t32 = table32UnregMap.get(posCode) ?? { pos: posCode, taxable: d(0), igst: d(0) };
          t32.taxable = t32.taxable.plus(d(rb.taxableAmount));
          t32.igst = t32.igst.plus(d(rb.igstAmount));
          table32UnregMap.set(posCode, t32);
        }
      }
    }

    // Populate Table 12 HSN Summary (B2B vs B2C)
    const targetHsnMap = isB2b ? hsnB2bMap : hsnB2cMap;
    if (snap?.hsnSummary && snap.hsnSummary.length > 0) {
      for (const h of snap.hsnSummary) {
        addToHsn(
          targetHsnMap,
          h.hsnSacCode,
          h.taxRatePercent,
          d(h.totalQuantity),
          d(h.taxableValue),
          isRcmOutward ? d(0) : d(h.igstAmount),
          isRcmOutward ? d(0) : d(h.cgstAmount),
          isRcmOutward ? d(0) : d(h.sgstAmount),
          isRcmOutward ? d(0) : d(h.cessAmount)
        );
      }
    } else {
      for (const l of inv.lines) {
        const lineSub = roundMoney(d(l.quantity.toString()).times(d(l.unitPrice.toString())), 2);
        const lineTax = isRcmOutward ? d(0) : roundMoney(l.taxAmount.toString(), 2);
        const lIgst = supply.isInterState ? lineTax : d(0);
        const lCgst = supply.isInterState ? d(0) : roundMoney(lineTax.div(2), 2);
        const lSgst = supply.isInterState ? d(0) : roundMoney(lineTax.minus(lCgst), 2);
        addToHsn(
          targetHsnMap,
          l.hsnSacCode ?? "9983",
          d(l.taxRatePct.toString()).toFixed(2),
          d(l.quantity.toString()),
          lineSub,
          lIgst,
          lCgst,
          lSgst,
          d(0)
        );
      }
    }
  }

  // Include Retail POS Invoices in B2CS, HSN B2C, and Outward Totals
  for (const pos of posInvoices) {
    const snap = pos.taxSnapshotJson as unknown as ExtendedTaxSnapshot | null;
    const taxable = roundMoney(pos.subtotal.toString(), 2);
    const posTax = roundMoney(pos.taxTotal.toString(), 2);
    const comp = extractComponentsFromSnapshot(snap, posTax, false);
    const effectiveTax = comp.cgst.plus(comp.sgst).plus(comp.igst).plus(comp.cess);

    outwardTaxable = outwardTaxable.plus(taxable);
    outwardTax = outwardTax.plus(effectiveTax);
    cgstOut = cgstOut.plus(comp.cgst);
    sgstOut = sgstOut.plus(comp.sgst);
    igstOut = igstOut.plus(comp.igst);
    cessOut = cessOut.plus(comp.cess);

    const rateStr = taxable.gt(0) ? roundMoney(effectiveTax.times(100).div(taxable), 2).toFixed(2) : "0.00";
    const key = `${orgStateCode}|INTRA|${rateStr}`;
    const cur = b2csMap.get(key) ?? {
      pos: orgStateCode,
      supplyType: "INTRA" as const,
      rate: rateStr,
      taxable: d(0),
      cgst: d(0),
      sgst: d(0),
      igst: d(0),
      cess: d(0),
    };
    cur.taxable = cur.taxable.plus(taxable);
    cur.cgst = cur.cgst.plus(comp.cgst);
    cur.sgst = cur.sgst.plus(comp.sgst);
    cur.igst = cur.igst.plus(comp.igst);
    cur.cess = cur.cess.plus(comp.cess);
    b2csMap.set(key, cur);

    for (const l of pos.lines) {
      const lSub = roundMoney(d(l.quantity.toString()).times(d(l.unitPrice.toString())), 2);
      const lTax = roundMoney(l.taxAmount.toString(), 2);
      const lCgst = roundMoney(lTax.div(2), 2);
      const lSgst = roundMoney(lTax.minus(lCgst), 2);
      addToHsn(
        hsnB2cMap,
        "9961",
        d(l.taxRatePct.toString()).toFixed(2),
        d(l.quantity.toString()),
        lSub,
        d(0),
        lCgst,
        lSgst,
        d(0)
      );
    }
  }

  // Credit Notes (CDNR / CDNUR) — net against Outward Liability
  for (const cn of creditNotes) {
    const snap = cn.taxSnapshotJson as unknown as ExtendedTaxSnapshot | null;
    const taxable = roundMoney(cn.subtotal.toString(), 2);
    const cnTax = roundMoney(cn.taxTotal.toString(), 2);
    const isInter = Boolean(snap?.isInterState);
    const comp = extractComponentsFromSnapshot(snap, cnTax, isInter);
    const effectiveTax = comp.cgst.plus(comp.sgst).plus(comp.igst).plus(comp.cess);

    outwardTaxable = outwardTaxable.minus(taxable);
    outwardTax = outwardTax.minus(effectiveTax);
    cgstOut = cgstOut.minus(comp.cgst);
    sgstOut = sgstOut.minus(comp.sgst);
    igstOut = igstOut.minus(comp.igst);
    cessOut = cessOut.minus(comp.cess);

    const customerGstinValid = validateGstin(cn.customer.taxId).valid;
    const noteRow = {
      noteNumber: cn.creditNoteNumber,
      noteDate: cn.noteDate.toISOString().slice(0, 10),
      noteType: "C",
      originalInvoiceNumber: cn.salesInvoice?.invoiceNumber ?? null,
      customerName: cn.customer.name,
      customerTaxId: cn.customer.taxId ?? "UNREGISTERED",
      placeOfSupply: snap?.placeOfSupplyCode ?? extractGstStateCode(cn.customer.placeOfSupply) ?? orgStateCode,
      taxableValue: toMoneyString(taxable),
      cgst: toMoneyString(comp.cgst),
      sgst: toMoneyString(comp.sgst),
      igst: toMoneyString(comp.igst),
      cess: toMoneyString(comp.cess),
      noteValue: toMoneyString(cn.grandTotal.toString()),
      reason: cn.reason ?? "Sales Return / Rate Adjustment",
    };

    if (customerGstinValid) {
      cdnrEntries.push(noteRow);
    } else {
      cdnurEntries.push(noteRow);
    }
  }

  // Inward Supplies (Vendor Bills + Debit Notes)
  let inwardTaxable = d(0);
  let rcmInwardTaxable = d(0);
  let rcmIgst = d(0);
  let rcmCgst = d(0);
  let rcmSgst = d(0);
  let rcmCess = d(0);

  let itcEligibleIgst = d(0);
  let itcEligibleCgst = d(0);
  let itcEligibleSgst = d(0);
  let itcEligibleCess = d(0);

  let itcRcmIgst = d(0);
  let itcRcmCgst = d(0);
  let itcRcmSgst = d(0);
  let itcRcmCess = d(0);

  let itcBlocked17_5Igst = d(0);
  let itcBlocked17_5Cgst = d(0);
  let itcBlocked17_5Sgst = d(0);
  let itcBlocked17_5Cess = d(0);

  let ukInputVatTotal = d(0);
  let ukReverseChargeVat = d(0);

  for (const bill of vendorBills) {
    const snap = bill.taxSnapshotJson as unknown as EnrichedBillSnapshot | null;
    const sub = roundMoney(bill.subtotal.toString(), 2);
    const tax = roundMoney(bill.taxTotal.toString(), 2);
    const isRcm = Boolean(snap?.isReverseCharge);
    const isBlocked = Boolean(snap?.isItcBlocked17_5);
    const isInter = Boolean(snap?.isInterState);
    const comp = extractComponentsFromSnapshot(snap, tax, isInter);

    inwardTaxable = inwardTaxable.plus(sub);

    if (isRcm) {
      rcmInwardTaxable = rcmInwardTaxable.plus(sub);
      rcmIgst = rcmIgst.plus(comp.igst);
      rcmCgst = rcmCgst.plus(comp.cgst);
      rcmSgst = rcmSgst.plus(comp.sgst);
      rcmCess = rcmCess.plus(comp.cess);
      ukReverseChargeVat = ukReverseChargeVat.plus(tax);
    }

    if (isBlocked) {
      itcBlocked17_5Igst = itcBlocked17_5Igst.plus(comp.igst);
      itcBlocked17_5Cgst = itcBlocked17_5Cgst.plus(comp.cgst);
      itcBlocked17_5Sgst = itcBlocked17_5Sgst.plus(comp.sgst);
      itcBlocked17_5Cess = itcBlocked17_5Cess.plus(comp.cess);
    } else if (isRcm) {
      itcRcmIgst = itcRcmIgst.plus(comp.igst);
      itcRcmCgst = itcRcmCgst.plus(comp.cgst);
      itcRcmSgst = itcRcmSgst.plus(comp.sgst);
      itcRcmCess = itcRcmCess.plus(comp.cess);
      ukInputVatTotal = ukInputVatTotal.plus(tax);
    } else {
      itcEligibleIgst = itcEligibleIgst.plus(comp.igst);
      itcEligibleCgst = itcEligibleCgst.plus(comp.cgst);
      itcEligibleSgst = itcEligibleSgst.plus(comp.sgst);
      itcEligibleCess = itcEligibleCess.plus(comp.cess);
      ukInputVatTotal = ukInputVatTotal.plus(tax);
    }
  }

  // Net Vendor Debit Notes against Inward Taxable & Eligible ITC
  for (const dn of debitNotes) {
    const snap = dn.taxSnapshotJson as unknown as ExtendedTaxSnapshot | null;
    const sub = roundMoney(dn.subtotal.toString(), 2);
    const tax = roundMoney(dn.taxTotal.toString(), 2);
    const comp = extractComponentsFromSnapshot(snap, tax, Boolean(snap?.isInterState));

    inwardTaxable = inwardTaxable.minus(sub);
    itcEligibleIgst = itcEligibleIgst.minus(comp.igst);
    itcEligibleCgst = itcEligibleCgst.minus(comp.cgst);
    itcEligibleSgst = itcEligibleSgst.minus(comp.sgst);
    itcEligibleCess = itcEligibleCess.minus(comp.cess);
    ukInputVatTotal = ukInputVatTotal.minus(tax);
  }

  const netItcIgst = itcEligibleIgst.plus(itcRcmIgst);
  const netItcCgst = itcEligibleCgst.plus(itcRcmCgst);
  const netItcSgst = itcEligibleSgst.plus(itcRcmSgst);
  const netItcCess = itcEligibleCess.plus(itcRcmCess);
  const totalNetItc = netItcIgst.plus(netItcCgst).plus(netItcSgst).plus(netItcCess);
  const totalBlocked17_5 = itcBlocked17_5Igst
    .plus(itcBlocked17_5Cgst)
    .plus(itcBlocked17_5Sgst)
    .plus(itcBlocked17_5Cess);

  const clampNonNeg = (v: ReturnType<typeof d>) => (v.lt(0) ? d(0) : v);

  let payloadJson: Record<string, unknown> = {};
  let returnTaxableSummary = outwardTaxable;
  let returnTaxSummary = outwardTax;

  if (params.returnType === "GSTR1" || params.returnType === "GSTR9") {
    const serializeHsn = (map: Map<string, HsnAgg>) =>
      Array.from(map.values()).map((h) => ({
        hsn_sc: h.hsn,
        uqc: h.uqc,
        isService: h.isService,
        qty: h.qty.toFixed(4),
        rt: h.rate,
        txval: toMoneyString(h.taxable),
        iamt: toMoneyString(h.igst),
        camt: toMoneyString(h.cgst),
        samt: toMoneyString(h.sgst),
        csamt: toMoneyString(h.cess),
      }));

    payloadJson = {
      gstin: org.gstin ?? "UNCONFIGURED",
      fp: params.periodCode,
      returnType: params.returnType,
      b2b: b2bEntries,
      b2cl: b2clEntries,
      b2cs: Array.from(b2csMap.values()).map((r) => ({
        pos: r.pos,
        sply_ty: r.supplyType,
        rt: r.rate,
        txval: toMoneyString(r.taxable),
        camt: toMoneyString(r.cgst),
        samt: toMoneyString(r.sgst),
        iamt: toMoneyString(r.igst),
        csamt: toMoneyString(r.cess),
      })),
      exp: expEntries,
      cdnr: cdnrEntries,
      cdnur: cdnurEntries,
      hsn: {
        hsn_b2b: serializeHsn(hsnB2bMap),
        hsn_b2c: serializeHsn(hsnB2cMap),
      },
      doc_issue: {
        invoices: {
          from: salesInvoices[0]?.invoiceNumber ?? null,
          to: salesInvoices[salesInvoices.length - 1]?.invoiceNumber ?? null,
          totnum: salesInvoices.length + cancelledInvoiceCount,
          cancel: cancelledInvoiceCount,
          net_issue: salesInvoices.length,
        },
        posReceipts: {
          from: posInvoices[0]?.receiptNumber ?? null,
          to: posInvoices[posInvoices.length - 1]?.receiptNumber ?? null,
          totnum: posInvoices.length,
          cancel: 0,
          net_issue: posInvoices.length,
        },
        creditNotes: {
          from: creditNotes[0]?.creditNoteNumber ?? null,
          to: creditNotes[creditNotes.length - 1]?.creditNoteNumber ?? null,
          totnum: creditNotes.length,
          cancel: 0,
          net_issue: creditNotes.length,
        },
      },
      totals: {
        outwardTaxable: toMoneyString(outwardTaxable),
        zeroRatedTaxable: toMoneyString(zeroRatedTaxable),
        exemptOutwardTaxable: toMoneyString(exemptOutwardTaxable),
        inwardTaxable: toMoneyString(inwardTaxable),
        itcEligible: toMoneyString(totalNetItc),
        itcBlocked17_5: toMoneyString(totalBlocked17_5),
        cgst: toMoneyString(cgstOut),
        sgst: toMoneyString(sgstOut),
        igst: toMoneyString(igstOut),
        cess: toMoneyString(cessOut),
      },
    };
  } else if (params.returnType === "GSTR3B") {
    const regularOutTaxable = outwardTaxable
      .minus(zeroRatedTaxable)
      .minus(exemptOutwardTaxable)
      .minus(nonGstOutwardTaxable);
    const regularOutIgst = igstOut.minus(zeroRatedIgst);

    const setOff = computeGstr3bItcSetOff({
      outputIgst: toMoneyString(clampNonNeg(igstOut)),
      outputCgst: toMoneyString(clampNonNeg(cgstOut)),
      outputSgst: toMoneyString(clampNonNeg(sgstOut)),
      outputCess: toMoneyString(clampNonNeg(cessOut)),
      rcmIgst: toMoneyString(clampNonNeg(rcmIgst)),
      rcmCgst: toMoneyString(clampNonNeg(rcmCgst)),
      rcmSgst: toMoneyString(clampNonNeg(rcmSgst)),
      rcmCess: toMoneyString(clampNonNeg(rcmCess)),
      itcIgst: toMoneyString(clampNonNeg(netItcIgst)),
      itcCgst: toMoneyString(clampNonNeg(netItcCgst)),
      itcSgst: toMoneyString(clampNonNeg(netItcSgst)),
      itcCess: toMoneyString(clampNonNeg(netItcCess)),
    });

    payloadJson = {
      gstin: org.gstin ?? "UNCONFIGURED",
      ret_period: params.periodCode,
      sup_details: {
        // 3.1(a) Outward taxable supplies (other than zero rated, nil rated and exempted)
        osup_det: {
          txval: toMoneyString(regularOutTaxable),
          iamt: toMoneyString(regularOutIgst),
          camt: toMoneyString(cgstOut),
          samt: toMoneyString(sgstOut),
          csamt: toMoneyString(cessOut),
        },
        // 3.1(b) Outward taxable supplies (zero rated)
        osup_zero: {
          txval: toMoneyString(zeroRatedTaxable),
          iamt: toMoneyString(zeroRatedIgst),
          csamt: "0.00",
        },
        // 3.1(c) Other outward supplies (Nil rated, exempted)
        osup_nil_exmp: {
          txval: toMoneyString(exemptOutwardTaxable),
        },
        // 3.1(d) Inward supplies (liable to reverse charge — payable strictly in cash)
        isup_rev: {
          txval: toMoneyString(rcmInwardTaxable),
          iamt: toMoneyString(rcmIgst),
          camt: toMoneyString(rcmCgst),
          samt: toMoneyString(rcmSgst),
          csamt: toMoneyString(rcmCess),
        },
        // 3.1(e) Non-GST outward supplies
        osup_nongst: {
          txval: toMoneyString(nonGstOutwardTaxable),
        },
      },
      inter_sup: {
        unreg_details: Array.from(table32UnregMap.values()).map((r) => ({
          pos: r.pos,
          txval: toMoneyString(r.taxable),
          iamt: toMoneyString(r.igst),
        })),
      },
      itc_elg: {
        itc_avl: [
          {
            ty: "ISRC", // 4(A)(3) Inward supplies liable to reverse charge
            iamt: toMoneyString(itcRcmIgst),
            camt: toMoneyString(itcRcmCgst),
            samt: toMoneyString(itcRcmSgst),
            csamt: toMoneyString(itcRcmCess),
          },
          {
            ty: "OTH", // 4(A)(5) All other ITC
            iamt: toMoneyString(itcEligibleIgst),
            camt: toMoneyString(itcEligibleCgst),
            samt: toMoneyString(itcEligibleSgst),
            csamt: toMoneyString(itcEligibleCess),
          },
        ],
        itc_rev: [
          {
            ty: "RUL_17_5", // 4(B)(1) Reversals & Section 17(5) Blocked Credits
            iamt: toMoneyString(itcBlocked17_5Igst),
            camt: toMoneyString(itcBlocked17_5Cgst),
            samt: toMoneyString(itcBlocked17_5Sgst),
            csamt: toMoneyString(itcBlocked17_5Cess),
          },
        ],
        itc_net: {
          iamt: toMoneyString(netItcIgst),
          camt: toMoneyString(netItcCgst),
          samt: toMoneyString(netItcSgst),
          csamt: toMoneyString(netItcCess),
        },
      },
      rule88aSetOff: setOff,
      netTaxPayable: setOff.cashPayable.total,
    };
  } else if (params.returnType === "UK_VAT_MTD") {
    // HMRC MTD VAT Rules:
    // - Reverse Charge / Postponed VAT adds to BOTH Box 1 & Box 4
    // - Boxes 1-5 have 2 decimal places; Box 5 is absolute value + direction flag
    // - Boxes 6, 7, 8, 9 MUST be whole pounds (integers, no pence) per HMRC MTD API spec!
    const box1 = roundMoney(outwardTax.plus(ukReverseChargeVat), 2);
    const box2 = d(0);
    const box3 = roundMoney(box1.plus(box2), 2);
    const box4 = roundMoney(ukInputVatTotal, 2);
    const signedNetVat = roundMoney(box3.minus(box4), 2);
    const box5 = signedNetVat.abs();
    const box6WholePounds = roundMoney(outwardTaxable, 0);
    const box7WholePounds = roundMoney(inwardTaxable, 0);

    payloadJson = {
      vatRegNo: org.vatNumber ?? "UNCONFIGURED_UK_VAT",
      periodKey: params.periodCode,
      mtdSpecVersion: "HMRC-MTD-VAT-1.0",
      box1_vatDueSales: toMoneyString(box1),
      box2_vatDueAcquisitions: toMoneyString(box2),
      box3_totalVatDue: toMoneyString(box3),
      box4_vatReclaimedCurrPeriod: toMoneyString(box4),
      box5_netVatDue: toMoneyString(box5),
      box5_direction: signedNetVat.gte(0) ? "PAYABLE_TO_HMRC" : "RECLAIMABLE_FROM_HMRC",
      box6_totalValueSalesExVAT: box6WholePounds.toFixed(0),
      box7_totalValuePurchasesExVAT: box7WholePounds.toFixed(0),
      box8_totalSuppliesExVAT: "0",
      box9_totalAcquisitionsExVAT: "0",
      reverseChargeVatIncludedInBox1AndBox4: toMoneyString(ukReverseChargeVat),
    };
    returnTaxSummary = box3;
  } else if (params.returnType === "INDIA_TDS") {
    const prefs = (org.templatePrefsJson as Record<string, unknown> | null) ?? {};
    const configuredTan = typeof prefs.tan === "string" ? prefs.tan.trim().toUpperCase() : "";
    const tanValid = validateTan(configuredTan);

    const payslips = await prisma.payslip.findMany({
      where: {
        payrollRun: {
          organizationId: params.organizationId,
          status: "POSTED",
          ...(dateFilter ? { payDate: dateFilter } : {}),
        },
      },
      include: { person: true, payrollRun: true },
      orderBy: { payrollRun: { payDate: "asc" } },
    });

    const form24QRows: Array<Record<string, unknown>> = [];
    const form26QRows: Array<Record<string, unknown>> = [];

    for (const p of payslips) {
      const tdsAmt = roundMoney(p.tdsWithheld.toString(), 2);
      if (tdsAmt.lte(0)) continue;
      const panValid = validatePan(p.person.pan);
      const row = {
        source: "PAYROLL",
        periodMonth: p.payrollRun.periodMonth,
        deducteeCode: p.person.employeeCode,
        deducteeName: p.person.fullName,
        pan: panValid ? p.person.pan!.trim().toUpperCase() : "PANNOTAVBL",
        panValid,
        section: p.person.workerType === "CONTRACTOR" ? "194C/194J" : "192",
        grossPaid: toMoneyString(p.grossEarnings.toString()),
        tdsDeducted: toMoneyString(tdsAmt),
        paymentDate: p.payrollRun.payDate.toISOString().slice(0, 10),
        bsrCode: null,
        challanSerialNo: null,
        challanStatus: "PENDING_ITNS281_LINKING",
      };
      if (p.person.workerType === "CONTRACTOR") {
        form26QRows.push(row);
      } else {
        form24QRows.push(row);
      }
    }

    // Include AP Vendor Bill TDS deductions in Form 26Q
    for (const bill of vendorBills) {
      const snap = bill.taxSnapshotJson as unknown as EnrichedBillSnapshot | null;
      const tds = snap?.tdsSummary;
      if (!tds || !tds.tdsApplicable || d(tds.tdsAmount).lte(0)) continue;
      const vendorPan =
        bill.vendor.taxId && bill.vendor.taxId.length === 15
          ? bill.vendor.taxId.slice(2, 12).toUpperCase()
          : bill.vendor.taxId?.toUpperCase() ?? "PANNOTAVBL";
      form26QRows.push({
        source: "VENDOR_BILL",
        documentNumber: bill.billNumber,
        deducteeCode: bill.vendor.code,
        deducteeName: bill.vendor.name,
        pan: validatePan(vendorPan) ? vendorPan : "PANNOTAVBL",
        panValid: tds.panValid,
        section: tds.statutorySection,
        section206AAApplied: tds.section206AAApplied,
        grossPaid: tds.taxableBaseForTds,
        tdsDeducted: tds.tdsAmount,
        paymentDate: bill.billDate.toISOString().slice(0, 10),
        bsrCode: null,
        challanSerialNo: null,
        challanStatus: "PENDING_ITNS281_LINKING",
      });
    }

    const total24Q = roundMoney(sumMoney(form24QRows.map((r) => String(r.tdsDeducted))), 2);
    const total26Q = roundMoney(sumMoney(form26QRows.map((r) => String(r.tdsDeducted))), 2);
    const totalTds = roundMoney(total24Q.plus(total26Q), 2);
    const allDeductees: Array<Record<string, unknown>> = [...form24QRows, ...form26QRows].map((r, idx) => ({
      lineNo: idx + 1,
      ...r,
    }));

    payloadJson = {
      fvuVersion: "Protean-FVU-2.1",
      period: params.periodCode,
      deductorTan: tanValid ? configuredTan : "UNCONFIGURED_TAN",
      tanValid,
      tanWarning: tanValid
        ? null
        : "10-character TAN is mandatory for TRACES Form 24Q/26Q e-filing (do not substitute PAN).",
      deductorPan: validatePan(org.pan) ? org.pan!.trim().toUpperCase() : "UNCONFIGURED_PAN",
      totalTdsDeducted: toMoneyString(totalTds),
      form24Q: {
        formType: "24Q (Salary TDS u/s 192)",
        recordCount: form24QRows.length,
        totalTds: toMoneyString(total24Q),
        deductees: form24QRows,
      },
      form26Q: {
        formType: "26Q (Non-Salary Resident TDS u/s 194C/194J/194H/194I/194Q)",
        recordCount: form26QRows.length,
        totalTds: toMoneyString(total26Q),
        deductees: form26QRows,
      },
      deductees: allDeductees,
    };
    returnTaxableSummary = sumMoney(allDeductees.map((r) => String(r.grossPaid)));
    returnTaxSummary = totalTds;
  } else if (params.returnType === "US_1099_NEC") {
    // IRS 1099-NEC: STRICTLY cash-paid basis filtered to the requested calendar tax year/period!
    const [contractorSlips, vendorPayments] = await Promise.all([
      prisma.payslip.findMany({
        where: {
          payrollRun: {
            organizationId: params.organizationId,
            status: "POSTED",
            ...(dateFilter ? { payDate: dateFilter } : {}),
          },
          person: { workerType: "CONTRACTOR" },
        },
        include: { person: true, payrollRun: true },
      }),
      prisma.vendorPayment.findMany({
        where: {
          organizationId: params.organizationId,
          ...(dateFilter ? { paymentDate: dateFilter } : {}),
        },
        include: { vendor: true },
      }),
    ]);

    const byRecipient = new Map<
      string,
      { source: string; name: string; tin: string; totalPaid: ReturnType<typeof d> }
    >();

    for (const s of contractorSlips) {
      const key = `PERSON:${s.personId}`;
      const cur = byRecipient.get(key) ?? {
        source: "CONTRACTOR_PAYROLL",
        name: s.person.fullName,
        tin: s.person.pan ?? "W9-TIN-PENDING",
        totalPaid: d(0),
      };
      cur.totalPaid = cur.totalPaid.plus(d(s.grossEarnings.toString()));
      byRecipient.set(key, cur);
    }

    for (const vp of vendorPayments) {
      const key = `VENDOR:${vp.vendorId}`;
      const basePaid = roundMoney(
        d(vp.amountPaid.toString()).times(d(vp.exchangeRate.toString())),
        2
      );
      const cur = byRecipient.get(key) ?? {
        source: "AP_VENDOR_PAYMENT",
        name: vp.vendor.name,
        tin: vp.vendor.taxId ?? "W9-TIN-PENDING",
        totalPaid: d(0),
      };
      cur.totalPaid = cur.totalPaid.plus(basePaid);
      byRecipient.set(key, cur);
    }

    const recipients = Array.from(byRecipient.values()).map((c) => ({
      source: c.source,
      recipientName: c.name,
      tin: c.tin,
      box1_nonemployeeComp: toMoneyString(c.totalPaid),
      meets600Threshold: c.totalPaid.gte("600"),
      filingRequired: c.totalPaid.gte("600"),
    }));

    const reportableTotal = roundMoney(
      sumMoney(recipients.filter((r) => r.meets600Threshold).map((r) => r.box1_nonemployeeComp)),
      2
    );

    payloadJson = {
      payerEin: org.ein ?? "UNCONFIGURED_EIN",
      taxYear: params.periodCode,
      basis: "CASH_PAID",
      thresholdUsd: "600.00",
      reportableCount: recipients.filter((r) => r.meets600Threshold).length,
      reportableTotal: toMoneyString(reportableTotal),
      recipients,
    };
    returnTaxableSummary = reportableTotal;
    returnTaxSummary = d(0);
  } else {
    // US_SALES_TAX & GLOBAL_CUSTOM
    payloadJson = {
      ein: org.ein ?? "UNCONFIGURED_EIN",
      period: params.periodCode,
      grossSales: toMoneyString(outwardTaxable.plus(outwardTax)),
      taxableSales: toMoneyString(outwardTaxable),
      taxCollected: toMoneyString(outwardTax),
      posSalesIncluded: posInvoices.length,
      creditNotesNetted: creditNotes.length,
      transactions: b2bEntries,
    };
  }

  const filing = await prisma.taxReturnFiling.create({
    data: {
      organizationId: params.organizationId,
      returnType: params.returnType,
      periodCode: params.periodCode,
      taxableTotal: toDbDecimal(returnTaxableSummary),
      taxTotal: toDbDecimal(returnTaxSummary),
      payloadJson: payloadJson as Prisma.InputJsonValue,
    },
  });

  return filing;
}

export async function generateEInvoiceAndEWayJson(params: {
  organizationId: string;
  salesInvoiceId: string;
  vehicleNumber?: string;
  distanceKm?: number;
  isOverDimensionalCargo?: boolean;
  forceEWayBill?: boolean;
}) {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
  });
  const inv = await prisma.salesInvoice.findFirstOrThrow({
    where: { id: params.salesInvoiceId, organizationId: params.organizationId },
    include: { customer: { include: { addresses: true } }, lines: true },
  });

  const sellerGstinCheck = validateGstin(org.gstin);
  if (!sellerGstinCheck.valid) {
    throw new Error(
      `Valid 15-character Organization GSTIN is mandatory for NIC E-Invoice IRP v1.1 (${sellerGstinCheck.reason ?? "missing"})`
    );
  }

  const snap = inv.taxSnapshotJson as unknown as ExtendedTaxSnapshot | null;
  const supply = resolveIndiaGstSupply({
    sellerGstin: sellerGstinCheck.normalized,
    buyerGstin: inv.customer.taxId,
    placeOfSupply: snap?.placeOfSupply ?? inv.customer.placeOfSupply,
    explicitInterState: snap?.isInterState,
    supplyType: snap?.supplyType,
    invoiceGrandTotal: inv.grandTotal.toString(),
  });

  const isExport = supply.supplyType === "EXPWP" || supply.supplyType === "EXPWOP";
  const buyerGstinCheck = validateGstin(inv.customer.taxId);

  if (!isExport && !buyerGstinCheck.valid) {
    throw new Error(
      `NIC IRP v1.1 rejects domestic B2C e-invoices: Buyer "${inv.customer.name}" must have a valid 15-character GSTIN (URP is permitted only for EXPWP/EXPWOP exports).`
    );
  }

  const orgAddr = (org.addressJson as Record<string, string> | null) ?? {};
  const buyerAddr = inv.customer.addresses.find((a) => a.isDefault) ?? inv.customer.addresses[0];
  const sellerStateCode = sellerGstinCheck.stateCode!;
  const buyerStateCode = isExport ? "96" : buyerGstinCheck.stateCode ?? supply.placeOfSupplyCode ?? sellerStateCode;
  const posCode = isExport ? "96" : supply.placeOfSupplyCode ?? buyerStateCode;

  let sumAssVal = d(0);
  let sumIgst = d(0);
  let sumCgst = d(0);
  let sumSgst = d(0);
  let sumCes = d(0);
  let allLinesAreServices = inv.lines.length > 0;
  const hsnWarnings: string[] = [];

  const itemList = inv.lines.map((l) => {
    const qty = roundMoney(l.quantity.toString(), 4);
    const unitPrice = roundMoney(l.unitPrice.toString(), 4);
    const assAmt = roundMoney(qty.times(unitPrice), 2);
    const rate = roundMoney(l.taxRatePct.toString(), 2);
    const taxAmt = snap?.isReverseCharge ? d(0) : roundMoney(l.taxAmount.toString(), 2);

    const igstAmt = supply.isInterState ? taxAmt : d(0);
    const cgstAmt = supply.isInterState ? d(0) : roundMoney(taxAmt.div(2), 2);
    const sgstAmt = supply.isInterState ? d(0) : roundMoney(taxAmt.minus(cgstAmt), 2);
    const totItemVal = roundMoney(assAmt.plus(igstAmt).plus(cgstAmt).plus(sgstAmt), 2);

    const hsnCheck = validateHsnSac(l.hsnSacCode);
    if (!hsnCheck.valid && hsnCheck.reason) {
      hsnWarnings.push(`Line ${l.lineOrder}: ${hsnCheck.reason}`);
    }
    const hsnCode = hsnCheck.normalized || "9983";
    const isSvc = isServiceSacCode(hsnCode);
    if (!isSvc) allLinesAreServices = false;

    sumAssVal = sumAssVal.plus(assAmt);
    sumIgst = sumIgst.plus(igstAmt);
    sumCgst = sumCgst.plus(cgstAmt);
    sumSgst = sumSgst.plus(sgstAmt);

    return {
      SlNo: String(l.lineOrder),
      PrdDesc: l.description,
      IsServc: isSvc ? "Y" : "N",
      HsnCd: hsnCode,
      Qty: qty.toFixed(3),
      Unit: isSvc ? "OTH" : "NOS",
      UnitPrice: unitPrice.toFixed(2),
      TotAmt: assAmt.toFixed(2),
      AssAmt: assAmt.toFixed(2),
      GstRt: rate.toFixed(2),
      IgstAmt: igstAmt.toFixed(2),
      CgstAmt: cgstAmt.toFixed(2),
      SgstAmt: sgstAmt.toFixed(2),
      CesRt: "0.00",
      CesAmt: "0.00",
      TotItemVal: totItemVal.toFixed(2),
    };
  });

  const computedTotal = roundMoney(sumAssVal.plus(sumIgst).plus(sumCgst).plus(sumSgst).plus(sumCes), 2);
  const storedGrandTotal = roundMoney(inv.grandTotal.toString(), 2);
  const rndOffAmt = roundMoney(storedGrandTotal.minus(computedTotal), 2);

  const irpSupTyp =
    supply.supplyType === "EXPWP"
      ? "EXPWP"
      : supply.supplyType === "EXPWOP"
        ? "EXPWOP"
        : supply.supplyType === "SEZWP"
          ? "SEZWP"
          : supply.supplyType === "SEZWOP"
            ? "SEZWOP"
            : "B2B";

  const irnPayload = {
    isSimulated: true,
    simulationDisclaimer:
      "Local NIC IRP v1.1 draft payload & simulated IRN hash. Integrate with NIC/GSP API for legally registered IRN and signed QR code.",
    Version: "1.1",
    TranDtls: {
      TaxSch: "GST",
      SupTyp: irpSupTyp,
      RegRev: snap?.isReverseCharge ? "Y" : "N",
      IgstOnIntra: "N",
    },
    DocDtls: {
      Typ: "INV",
      No: inv.invoiceNumber,
      Dt: formatNicDate(inv.invoiceDate),
    },
    SellerDtls: {
      Gstin: sellerGstinCheck.normalized,
      LglNm: org.legalName ?? org.name,
      Addr1: orgAddr.addressLine1 ?? orgAddr.line1 ?? "ADDRESS_REQUIRED",
      Loc: orgAddr.city ?? "CITY_REQUIRED",
      Pin: orgAddr.postalCode ?? orgAddr.pin ?? null,
      Stcd: sellerStateCode,
    },
    BuyerDtls: {
      Gstin: isExport ? "URP" : buyerGstinCheck.normalized,
      LglNm: inv.customer.name,
      Pos: posCode,
      Addr1: buyerAddr?.addressLine1 ?? "ADDRESS_REQUIRED",
      Loc: buyerAddr?.city ?? "CITY_REQUIRED",
      Pin: buyerAddr?.postalCode ?? null,
      Stcd: buyerStateCode,
    },
    ItemList: itemList,
    ValDtls: {
      AssVal: toMoneyString(sumAssVal),
      CgstVal: toMoneyString(sumCgst),
      SgstVal: toMoneyString(sumSgst),
      IgstVal: toMoneyString(sumIgst),
      CesVal: toMoneyString(sumCes),
      RndOffAmt: toMoneyString(rndOffAmt),
      TotInvVal: toMoneyString(storedGrandTotal),
    },
    validationWarnings: hsnWarnings,
  };

  // Official NIC IRN hash input convention: SupplierGSTIN + FinYear + DocType + DocNo
  const finYear = getIndianFyCode(inv.invoiceDate);
  const irnHash = crypto
    .createHash("sha256")
    .update(`${sellerGstinCheck.normalized}${finYear}INV${inv.invoiceNumber}`)
    .digest("hex");

  const ackNumber = String(crypto.randomInt(100000000000, 999999999999));

  const eInvoice = await prisma.eInvoiceRecord.upsert({
    where: {
      organizationId_invoiceNumber: {
        organizationId: params.organizationId,
        invoiceNumber: inv.invoiceNumber,
      },
    },
    create: {
      organizationId: params.organizationId,
      invoiceNumber: inv.invoiceNumber,
      irnHash,
      ackNumber,
      payloadJson: irnPayload as Prisma.InputJsonValue,
    },
    update: {
      irnHash,
      ackNumber,
      payloadJson: irnPayload as Prisma.InputJsonValue,
    },
  });

  await prisma.salesInvoice.update({
    where: { id: inv.id },
    data: { eInvoiceIrn: irnHash },
  });

  // E-Way Bill: Rule 138 CGST Rules (₹50,000 goods-only threshold & Rule 138(10) distance validity)
  const distanceKm = params.distanceKm ?? 50;
  const ewbCheck = evaluateEWayBillRules({
    consignmentValue: storedGrandTotal.toFixed(2),
    allLinesAreServices,
    distanceKm,
    isOverDimensionalCargo: params.isOverDimensionalCargo,
  });

  let eWayBill = null;
  if (ewbCheck.required || params.forceEWayBill || params.vehicleNumber) {
    const validUntil = new Date(Date.now() + ewbCheck.validityDays * 86400_000);
    const ewbDigits = String(crypto.randomInt(100000000000, 999999999999));
    eWayBill = await prisma.eWayBillRecord.create({
      data: {
        organizationId: params.organizationId,
        documentNumber: inv.invoiceNumber,
        ewbNumber: `EWB-${ewbDigits}`,
        vehicleNumber: params.vehicleNumber?.trim().toUpperCase() || null,
        distanceKm,
        payloadJson: {
          isSimulated: true,
          supplyType: "O",
          subSupplyType: "1",
          docType: "INV",
          docNo: inv.invoiceNumber,
          docDate: formatNicDate(inv.invoiceDate),
          fromGstin: sellerGstinCheck.normalized,
          fromStateCode: sellerStateCode,
          fromPincode: orgAddr.postalCode ?? orgAddr.pin ?? null,
          toGstin: isExport ? "URP" : buyerGstinCheck.normalized,
          toStateCode: buyerStateCode,
          toPincode: buyerAddr?.postalCode ?? null,
          totalValue: toMoneyString(sumAssVal),
          cgstValue: toMoneyString(sumCgst),
          sgstValue: toMoneyString(sumSgst),
          igstValue: toMoneyString(sumIgst),
          totInvValue: toMoneyString(storedGrandTotal),
          transMode: "1",
          vehicleType: params.isOverDimensionalCargo ? "O" : "R",
          vehicleNo: params.vehicleNumber?.trim().toUpperCase() || null,
          transDistance: distanceKm,
          validityDays: ewbCheck.validityDays,
          validUntil: validUntil.toISOString(),
          mandatoryUnderRule138: ewbCheck.required,
          rule138Note: ewbCheck.reason,
        } as Prisma.InputJsonValue,
      },
    });
  }

  return { eInvoice, eWayBill, eWayBillGuidance: ewbCheck, isSimulated: true };
}
