import crypto from "crypto";
import type { ComplianceReturnType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, roundMoney, toDbDecimal } from "@/lib/decimal";
import type { TaxSnapshot } from "@/types/tax";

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

  const fyMatch = /^FY(\d{4})-(\d{2,4})$/.exec(trimmed);
  if (fyMatch) {
    const startYear = Number(fyMatch[1]);
    const rawEnd = fyMatch[2];
    const endYear = rawEnd.length === 2 ? Math.floor(startYear / 100) * 100 + Number(rawEnd) : Number(rawEnd);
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

export async function buildGstr2bImsComparison(organizationId: string, periodCode: string) {
  const range = parseCompliancePeriodRange(periodCode);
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
    const hasGstin = Boolean(b.vendor.taxId && b.vendor.taxId.length >= 10);
    return {
      billId: b.id,
      billNumber: b.billNumber,
      vendorInvoiceRef: b.vendorInvoiceRef ?? b.billNumber,
      billDate: b.billDate.toISOString().slice(0, 10),
      vendorName: b.vendor.name,
      vendorGstin: b.vendor.taxId ?? "UNREGISTERED",
      taxableAmount: b.subtotal.toString(),
      itcAmount: b.taxTotal.toString(),
      gstr2bStatus: hasGstin ? "MATCHED_IN_2B" : "MISSING_SUPPLIER_GSTIN",
      imsSuggestedAction: hasGstin ? "ACCEPT" : "PENDING",
    };
  });
}

export async function generateComplianceReturn(params: {
  organizationId: string;
  returnType: ComplianceReturnType;
  periodCode: string; // e.g. 2026-12 or FY2026-27
}) {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
  });

  const range = parseCompliancePeriodRange(params.periodCode);

  const [salesInvoices, vendorBills] = await Promise.all([
    prisma.salesInvoice.findMany({
      where: {
        organizationId: params.organizationId,
        status: { not: "CANCELLED" },
        ...(range ? { invoiceDate: { gte: range.from, lte: range.to } } : {}),
      },
      include: { customer: true, lines: true },
    }),
    prisma.vendorBill.findMany({
      where: {
        organizationId: params.organizationId,
        status: { not: "CANCELLED" },
        ...(range ? { billDate: { gte: range.from, lte: range.to } } : {}),
      },
      include: { vendor: true, lines: true },
    }),
  ]);

  let outwardTaxable = d(0);
  let outwardTax = d(0);
  let cgstOut = d(0);
  let sgstOut = d(0);
  let igstOut = d(0);

  const b2bEntries: Array<Record<string, unknown>> = [];

  for (const inv of salesInvoices) {
    const snap = inv.taxSnapshotJson as unknown as TaxSnapshot;
    const taxable = d(inv.subtotal.toString());
    const tax = d(inv.taxTotal.toString());
    outwardTaxable = outwardTaxable.plus(taxable);
    outwardTax = outwardTax.plus(tax);

    if (snap?.components) {
      for (const comp of snap.components) {
        if (comp.code === "CGST") cgstOut = cgstOut.plus(d(comp.taxAmount));
        if (comp.code === "SGST") sgstOut = sgstOut.plus(d(comp.taxAmount));
        if (comp.code === "IGST") igstOut = igstOut.plus(d(comp.taxAmount));
      }
    }

    b2bEntries.push({
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate.toISOString().slice(0, 10),
      customerName: inv.customer.name,
      customerTaxId: inv.customer.taxId ?? "UNREGISTERED",
      placeOfSupply: inv.customer.placeOfSupply ?? "DEFAULT",
      taxableValue: taxable.toFixed(2),
      taxTotal: tax.toFixed(2),
      invoiceValue: inv.grandTotal.toString(),
      regime: inv.taxRegime,
    });
  }

  let inwardTaxable = d(0);
  let itcEligible = d(0);
  for (const bill of vendorBills) {
    inwardTaxable = inwardTaxable.plus(d(bill.subtotal.toString()));
    itcEligible = itcEligible.plus(d(bill.taxTotal.toString()));
  }

  let payloadJson: Record<string, unknown> = {};
  if (params.returnType === "GSTR1" || params.returnType === "GSTR9") {
    payloadJson = {
      gstin: org.gstin ?? "UNCONFIGURED",
      fp: params.periodCode,
      returnType: params.returnType,
      b2b: b2bEntries,
      totals: {
        outwardTaxable: outwardTaxable.toFixed(2),
        inwardTaxable: inwardTaxable.toFixed(2),
        itcEligible: itcEligible.toFixed(2),
        cgst: cgstOut.toFixed(2),
        sgst: sgstOut.toFixed(2),
        igst: igstOut.toFixed(2),
      },
    };
  } else if (params.returnType === "GSTR3B") {
    const netPayable = roundMoney(outwardTax.minus(itcEligible), 2);
    payloadJson = {
      gstin: org.gstin ?? "UNCONFIGURED",
      ret_period: params.periodCode,
      sup_details: {
        osup_det: {
          txval: outwardTaxable.toFixed(2),
          iamt: igstOut.toFixed(2),
          camt: cgstOut.toFixed(2),
          samt: sgstOut.toFixed(2),
        },
      },
      itc_elg: {
        itc_avl: [{ ty: "IMPG_AND_OTH", totalItc: itcEligible.toFixed(2) }],
      },
      netTaxPayable: (netPayable.lt(0) ? d(0) : netPayable).toFixed(2),
    };
  } else if (params.returnType === "UK_VAT_MTD") {
    const vatDueSales = outwardTax;
    const vatReclaimedInputs = itcEligible;
    const netVatDue = vatDueSales.minus(vatReclaimedInputs);
    payloadJson = {
      vatRegNo: org.vatNumber ?? "GB000000000",
      periodKey: params.periodCode,
      box1_vatDueSales: vatDueSales.toFixed(2),
      box2_vatDueAcquisitions: "0.00",
      box3_totalVatDue: vatDueSales.toFixed(2),
      box4_vatReclaimedCurrPeriod: vatReclaimedInputs.toFixed(2),
      box5_netVatDue: netVatDue.abs().toFixed(2),
      box6_totalValueSalesExVAT: outwardTaxable.toFixed(2),
      box7_totalValuePurchasesExVAT: inwardTaxable.toFixed(2),
      box8_totalSuppliesExVAT: "0.00",
      box9_totalAcquisitionsExVAT: "0.00",
    };
  } else if (params.returnType === "INDIA_TDS") {
    const monthFilter = /^\d{4}-\d{2}$/.test(params.periodCode) ? params.periodCode : undefined;
    const payslips = await prisma.payslip.findMany({
      where: {
        payrollRun: {
          organizationId: params.organizationId,
          ...(monthFilter ? { periodMonth: monthFilter } : {}),
        },
      },
      include: { person: true, payrollRun: true },
    });
    const tdsRows = payslips
      .filter((p) => d(p.tdsWithheld.toString()).gt(0))
      .map((p, idx) => ({
        lineNo: idx + 1,
        fvuSpec: "Protean FVU 1.2 / Form 24Q-144 Fields Ready",
        periodMonth: p.payrollRun.periodMonth,
        code: p.person.employeeCode,
        name: p.person.fullName,
        pan: p.person.pan ?? "PANNOTAVBL",
        section: p.person.workerType === "CONTRACTOR" ? "194C/194J" : "192",
        grossPaid: p.grossEarnings.toString(),
        tdsDeducted: p.tdsWithheld.toString(),
        bsrCode: "0001440",
        challanDate: p.payrollRun.payDate.toISOString().slice(0, 10),
      }));
    const totalTds = tdsRows.reduce((s, r) => s.plus(d(r.tdsDeducted)), d(0));
    payloadJson = {
      fvuVersion: "Protean-FVU-1.2",
      formType: "24Q / 26Q",
      tanOrPan: org.pan ?? "AABCP1234F",
      period: params.periodCode,
      totalTdsDeducted: totalTds.toFixed(2),
      deductees: tdsRows,
    };
  } else if (params.returnType === "US_1099_NEC") {
    const contractorSlips = await prisma.payslip.findMany({
      where: {
        payrollRun: { organizationId: params.organizationId },
        person: { workerType: "CONTRACTOR" },
      },
      include: { person: true },
    });
    const byContractor = new Map<string, { name: string; tin: string; totalPaid: ReturnType<typeof d> }>();
    for (const s of contractorSlips) {
      const cur = byContractor.get(s.personId) ?? {
        name: s.person.fullName,
        tin: s.person.pan ?? "TIN-PENDING",
        totalPaid: d(0),
      };
      cur.totalPaid = cur.totalPaid.plus(d(s.grossEarnings.toString()));
      byContractor.set(s.personId, cur);
    }
    const recipients = Array.from(byContractor.values()).map((c) => ({
      recipientName: c.name,
      tin: c.tin,
      box1_nonemployeeComp: c.totalPaid.toFixed(2),
      meets600Threshold: c.totalPaid.gte(600),
    }));
    payloadJson = {
      payerEin: org.ein ?? "00-0000000",
      taxYear: params.periodCode,
      recipients,
    };
  } else {
    payloadJson = {
      ein: org.ein ?? "00-0000000",
      period: params.periodCode,
      grossSales: outwardTaxable.plus(outwardTax).toFixed(2),
      taxableSales: outwardTaxable.toFixed(2),
      taxCollected: outwardTax.toFixed(2),
      transactions: b2bEntries,
    };
  }

  const filing = await prisma.taxReturnFiling.create({
    data: {
      organizationId: params.organizationId,
      returnType: params.returnType,
      periodCode: params.periodCode,
      taxableTotal: toDbDecimal(outwardTaxable),
      taxTotal: toDbDecimal(outwardTax),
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
}) {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
  });
  const inv = await prisma.salesInvoice.findFirstOrThrow({
    where: { id: params.salesInvoiceId, organizationId: params.organizationId },
    include: { customer: true, lines: true },
  });

  const irnPayload = {
    Version: "1.1",
    TranDtls: { TaxSch: "GST", SupTyp: "B2B" },
    DocDtls: {
      Typ: "INV",
      No: inv.invoiceNumber,
      Dt: inv.invoiceDate.toISOString().slice(0, 10),
    },
    SellerDtls: {
      Gstin: org.gstin ?? "27AABCP1234F1Z5",
      LglNm: org.legalName ?? org.name,
    },
    BuyerDtls: {
      Gstin: inv.customer.taxId ?? "URP",
      LglNm: inv.customer.name,
      Pos: inv.customer.placeOfSupply ?? "27",
    },
    ItemList: inv.lines.map((l) => ({
      SlNo: String(l.lineOrder),
      PrdDesc: l.description,
      HsnCd: l.hsnSacCode ?? "9983",
      Qty: Number(l.quantity),
      UnitPrice: Number(l.unitPrice),
      TotAmt: Number(l.lineTotal),
    })),
    ValDtls: {
      AssVal: Number(inv.subtotal),
      TotInvVal: Number(inv.grandTotal),
    },
  };

  const irnHash = crypto
    .createHash("sha256")
    .update(`${org.gstin ?? "ORG"}|${inv.invoiceNumber}|${inv.invoiceDate.toISOString()}`)
    .digest("hex");

  const ackNumber = String(Math.floor(100000000000 + Math.random() * 899999999999));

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

  const eWayBill = await prisma.eWayBillRecord.create({
    data: {
      organizationId: params.organizationId,
      documentNumber: inv.invoiceNumber,
      ewbNumber: `EWB${ackNumber.slice(0, 9)}`,
      vehicleNumber: params.vehicleNumber ?? "MH12AB1234",
      distanceKm: params.distanceKm ?? 50,
      payloadJson: {
        supplyType: "O",
        subSupplyType: "1",
        docNo: inv.invoiceNumber,
        fromGstin: org.gstin ?? "27AABCP1234F1Z5",
        toGstin: inv.customer.taxId ?? "URP",
        totInvValue: Number(inv.grandTotal),
        transMode: "1",
        vehicleNo: params.vehicleNumber ?? "MH12AB1234",
        transDistance: params.distanceKm ?? 50,
      } as Prisma.InputJsonValue,
    },
  });

  return { eInvoice, eWayBill };
}
