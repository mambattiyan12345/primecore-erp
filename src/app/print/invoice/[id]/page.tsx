import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import {
  INDIA_GST_STATE_CODES,
  extractGstStateCode,
  isServiceSacCode,
} from "@/lib/tax/india-gst";
import {
  d,
  divMoney,
  formatCurrency,
  mulMoney,
  roundMoney,
  sumMoney,
} from "@/lib/decimal";
import {
  formatDateShort,
  formatPercent,
  formatQuantity,
  humanizeEnum,
} from "@/lib/ui/formatters";
import type { ExtendedTaxSnapshot } from "@/lib/tax/snapshot";

export const dynamic = "force-dynamic";

interface TemplatePrefs {
  headerNote?: string;
  footerNote?: string;
  watermark?: string;
  showWatermark?: boolean;
}

interface AddressLike {
  line1?: string;
  line2?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  stateCode?: string;
  postalCode?: string;
  pin?: string;
  country?: string;
}

function formatOrgAddress(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === "string") return raw.trim() || null;
  if (typeof raw !== "object") return null;
  const a = raw as AddressLike;
  const parts = [
    a.addressLine1 ?? a.line1,
    a.addressLine2 ?? a.line2,
    a.city,
    [a.state, a.postalCode ?? a.pin].filter(Boolean).join(" ").trim() || undefined,
    a.country,
  ].filter((p): p is string => Boolean(p && String(p).trim()));
  return parts.length > 0 ? parts.join(", ") : null;
}

function formatPartyAddress(
  addresses: Array<{
    addressLine1: string;
    city: string;
    state: string | null;
    postalCode: string | null;
    country: string;
  }>
): string | null {
  const addr = addresses[0];
  if (!addr) return null;
  const parts = [
    addr.addressLine1,
    addr.city,
    [addr.state, addr.postalCode].filter(Boolean).join(" ").trim() || undefined,
    addr.country,
  ].filter((p): p is string => Boolean(p && p.trim()));
  return parts.length > 0 ? parts.join(", ") : null;
}

function integerToWordsIndian(num: number): string {
  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];

  const belowHundred = (n: number): string => {
    if (n < 20) return ones[n] ?? "";
    const t = Math.floor(n / 10);
    const r = n % 10;
    return `${tens[t] ?? ""}${r ? ` ${ones[r]}` : ""}`;
  };

  const belowThousand = (n: number): string => {
    const h = Math.floor(n / 100);
    const r = n % 100;
    return `${h ? `${ones[h]} Hundred${r ? " " : ""}` : ""}${r ? belowHundred(r) : ""}`;
  };

  if (num === 0) return "Zero";
  let rem = Math.floor(Math.abs(num));
  const parts: string[] = [];
  const crore = Math.floor(rem / 10000000);
  if (crore > 0) {
    parts.push(`${integerToWordsIndian(crore)} Crore`);
    rem %= 10000000;
  }
  const lakh = Math.floor(rem / 100000);
  if (lakh > 0) {
    parts.push(`${belowHundred(lakh)} Lakh`);
    rem %= 100000;
  }
  const thousand = Math.floor(rem / 1000);
  if (thousand > 0) {
    parts.push(`${belowHundred(thousand)} Thousand`);
    rem %= 1000;
  }
  if (rem > 0) {
    parts.push(belowThousand(rem));
  }
  return parts.join(" ");
}

function integerToWordsIntl(num: number): string {
  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const tens = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ];
  const belowThousand = (n: number): string => {
    const h = Math.floor(n / 100);
    const r = n % 100;
    const tail =
      r < 20
        ? ones[r] ?? ""
        : `${tens[Math.floor(r / 10)] ?? ""}${r % 10 ? ` ${ones[r % 10]}` : ""}`;
    return `${h ? `${ones[h]} Hundred${r ? " " : ""}` : ""}${tail}`;
  };

  if (num === 0) return "Zero";
  let rem = Math.floor(Math.abs(num));
  const scales = ["", "Thousand", "Million", "Billion", "Trillion"];
  const chunks: string[] = [];
  let idx = 0;
  while (rem > 0 && idx < scales.length) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      chunks.unshift(`${belowThousand(chunk)}${scales[idx] ? ` ${scales[idx]}` : ""}`);
    }
    rem = Math.floor(rem / 1000);
    idx += 1;
  }
  return chunks.join(" ");
}

function amountToWords(value: string, currencyCode: string): string {
  const rounded = roundMoney(value, 2);
  const absStr = rounded.abs().toFixed(2);
  const [intPartStr, decPartStr] = absStr.split(".");
  const intPart = Number(intPartStr);
  const decPart = Number(decPartStr);
  const isNegative = rounded.isNegative();

  const unitMap: Record<string, { major: string; minor: string; indian: boolean }> = {
    INR: { major: "Rupees", minor: "Paise", indian: true },
    USD: { major: "Dollars", minor: "Cents", indian: false },
    GBP: { major: "Pounds", minor: "Pence", indian: false },
    EUR: { major: "Euros", minor: "Cents", indian: false },
    AED: { major: "Dirhams", minor: "Fils", indian: false },
    SAR: { major: "Riyals", minor: "Halalas", indian: false },
  };
  const cfg = unitMap[currencyCode] ?? {
    major: currencyCode,
    minor: "Subunits",
    indian: false,
  };
  const wholeWords = cfg.indian
    ? integerToWordsIndian(intPart)
    : integerToWordsIntl(intPart);
  const decWords =
    decPart > 0
      ? ` and ${cfg.indian ? integerToWordsIndian(decPart) : integerToWordsIntl(decPart)} ${cfg.minor}`
      : "";
  return `${isNegative ? "Minus " : ""}${cfg.major} ${wholeWords}${decWords} Only`;
}

function statusPillClasses(status: string): string {
  const key = status.toUpperCase();
  if (["PAID", "POSTED", "CLEARED", "VERIFIED"].includes(key)) {
    return "border-emerald-300 bg-emerald-50 text-emerald-800";
  }
  if (["CANCELLED", "VOID", "REVERSED", "OVERDUE", "REJECTED"].includes(key)) {
    return "border-red-300 bg-red-50 text-red-800";
  }
  return "border-amber-300 bg-amber-50 text-amber-900";
}

function AccessDenied({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-6 text-zinc-950">
      <div className="w-full max-w-md rounded-lg border border-zinc-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-2 inline-flex rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700">
          403 Forbidden
        </div>
        <h1 className="text-base font-semibold text-zinc-950">Access Denied</h1>
        <p className="mt-1.5 text-xs text-zinc-600">{message}</p>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex h-8 items-center rounded-md border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
        >
          Back to ERP
        </Link>
      </div>
    </div>
  );
}

export default async function PrintInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "sales:read")) {
    return (
      <AccessDenied message="Your role does not have permission (sales:read) to view or print sales invoices." />
    );
  }

  const { id } = await params;

  const invoice = await prisma.salesInvoice.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      salesOrder: true,
      customer: {
        include: {
          addresses: { orderBy: { isDefault: "desc" }, take: 1 },
        },
      },
      lines: { orderBy: { lineOrder: "asc" } },
    },
  });
  if (!invoice) notFound();

  const regimeMeta = TAX_REGIMES[invoice.taxRegime] ?? TAX_REGIMES.GLOBAL_CUSTOM;
  const isIndiaGst = invoice.taxRegime === "INDIA_GST";
  const snapshot = (invoice.taxSnapshotJson ?? {}) as Partial<ExtendedTaxSnapshot> & {
    ackNo?: string;
    ackDate?: string;
    signedQrCode?: string;
    isSimulated?: boolean;
  };
  const prefs = (invoice.organization.templatePrefsJson as TemplatePrefs | null) ?? {};
  const isReverseCharge = Boolean(snapshot.isReverseCharge);

  const orgTaxId =
    invoice.taxRegime === "INDIA_GST"
      ? invoice.organization.gstin
      : invoice.taxRegime === "US_SALES_TAX"
        ? invoice.organization.ein
        : invoice.taxRegime === "UK_EU_VAT"
          ? invoice.organization.vatNumber
          : invoice.organization.gstin ??
            invoice.organization.vatNumber ??
            invoice.organization.ein;

  const orgPan =
    invoice.organization.pan ??
    (invoice.organization.gstin && invoice.organization.gstin.length === 15
      ? invoice.organization.gstin.slice(2, 12).toUpperCase()
      : null);

  const orgAddress = formatOrgAddress(invoice.organization.addressJson);
  const customerAddress = formatPartyAddress(invoice.customer.addresses);

  const sellerStateCode =
    snapshot.sellerStateCode ??
    extractGstStateCode(invoice.organization.gstin) ??
    null;
  const sellerStateName = sellerStateCode
    ? INDIA_GST_STATE_CODES[sellerStateCode] ?? null
    : null;

  const posCode =
    snapshot.placeOfSupplyCode ??
    extractGstStateCode(snapshot.placeOfSupply) ??
    extractGstStateCode(invoice.customer.placeOfSupply) ??
    extractGstStateCode(invoice.customer.taxId) ??
    sellerStateCode;
  const posName = posCode ? INDIA_GST_STATE_CODES[posCode] ?? null : null;
  const posDisplay = isIndiaGst
    ? posCode && posName
      ? `${posCode} — ${posName}`
      : invoice.customer.placeOfSupply ?? "—"
    : invoice.customer.placeOfSupply ?? snapshot.placeOfSupply ?? "—";

  const isInterState =
    snapshot.isInterState !== undefined
      ? Boolean(snapshot.isInterState)
      : Boolean(sellerStateCode && posCode && sellerStateCode !== posCode);
  const isUtgst = Boolean(snapshot.isUtgst);

  const watermark =
    prefs.watermark?.trim() ||
    (prefs.showWatermark !== false &&
    ["DRAFT", "CANCELLED", "VOID", "REVERSED"].includes(invoice.status)
      ? humanizeEnum(invoice.status).toUpperCase()
      : null);

  const hasFxDiff = !d(invoice.exchangeRate).eq(1);
  const hasAnyTaxRates = invoice.lines.some((l) => d(l.taxRatePct).gt(0));

  // Build per-rate / HSN-SAC summary for India GST invoices (prefer immutable snapshot summary)
  interface HsnSummaryDisplayRow {
    hsnSacCode: string;
    isService: boolean;
    taxRatePercent: string;
    taxableValue: string;
    igstAmount: string;
    cgstAmount: string;
    sgstOrUtgstAmount: string;
    cessAmount: string;
    totalTaxAmount: string;
  }

  let hsnRows: HsnSummaryDisplayRow[] = [];
  if (isIndiaGst && (hasAnyTaxRates || (snapshot.hsnSummary?.length ?? 0) > 0)) {
    if (snapshot.hsnSummary && snapshot.hsnSummary.length > 0) {
      hsnRows = snapshot.hsnSummary.map((row) => {
        const igst = d(row.igstAmount);
        const cgst = d(row.cgstAmount);
        const sgst = d(row.sgstAmount);
        const cess = d(row.cessAmount);
        return {
          hsnSacCode: row.hsnSacCode || "—",
          isService: row.isService,
          taxRatePercent: d(row.taxRatePercent).toFixed(2),
          taxableValue: row.taxableValue,
          igstAmount: row.igstAmount,
          cgstAmount: row.cgstAmount,
          sgstOrUtgstAmount: row.sgstAmount,
          cessAmount: row.cessAmount,
          totalTaxAmount: roundMoney(igst.plus(cgst).plus(sgst).plus(cess), 2).toFixed(2),
        };
      });
    } else {
      const bucketMap = new Map<
        string,
        {
          hsn: string;
          rate: ReturnType<typeof d>;
          taxable: ReturnType<typeof d>;
          igst: ReturnType<typeof d>;
          cgst: ReturnType<typeof d>;
          stateTax: ReturnType<typeof d>;
        }
      >();
      for (const l of invoice.lines) {
        const hsn = (l.hsnSacCode ?? "").trim() || "—";
        const rate = d(l.taxRatePct);
        const taxable = roundMoney(mulMoney(l.quantity, l.unitPrice, 4), 2);
        const lineTax = d(l.taxAmount).gt(0)
          ? roundMoney(l.taxAmount, 2)
          : roundMoney(mulMoney(taxable, divMoney(rate, 100, 6), 4), 2);
        const igst = isInterState ? lineTax : d(0);
        const cgst = isInterState ? d(0) : roundMoney(divMoney(lineTax, 2, 4), 2);
        const stateTax = isInterState ? d(0) : roundMoney(lineTax.minus(cgst), 2);
        const key = `${hsn}|${rate.toFixed(2)}`;
        const curr = bucketMap.get(key) ?? {
          hsn,
          rate,
          taxable: d(0),
          igst: d(0),
          cgst: d(0),
          stateTax: d(0),
        };
        curr.taxable = curr.taxable.plus(taxable);
        curr.igst = curr.igst.plus(igst);
        curr.cgst = curr.cgst.plus(cgst);
        curr.stateTax = curr.stateTax.plus(stateTax);
        bucketMap.set(key, curr);
      }
      hsnRows = Array.from(bucketMap.values())
        .sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate.minus(b.rate).toNumber())
        .map((b) => ({
          hsnSacCode: b.hsn,
          isService: isServiceSacCode(b.hsn),
          taxRatePercent: b.rate.toFixed(2),
          taxableValue: b.taxable.toFixed(2),
          igstAmount: b.igst.toFixed(2),
          cgstAmount: b.cgst.toFixed(2),
          sgstOrUtgstAmount: b.stateTax.toFixed(2),
          cessAmount: "0.00",
          totalTaxAmount: roundMoney(b.igst.plus(b.cgst).plus(b.stateTax), 2).toFixed(2),
        }));
    }
  }

  const hsnTotals = {
    taxable: sumMoney(hsnRows.map((r) => r.taxableValue)).toFixed(2),
    igst: sumMoney(hsnRows.map((r) => r.igstAmount)).toFixed(2),
    cgst: sumMoney(hsnRows.map((r) => r.cgstAmount)).toFixed(2),
    stateTax: sumMoney(hsnRows.map((r) => r.sgstOrUtgstAmount)).toFixed(2),
    cess: sumMoney(hsnRows.map((r) => r.cessAmount)).toFixed(2),
    totalTax: sumMoney(hsnRows.map((r) => r.totalTaxAmount)).toFixed(2),
  };

  const supplyTypeStr = (snapshot.supplyType ?? "").toUpperCase();
  const isBillOfSupply =
    isIndiaGst && ["EXEMPT", "NIL_RATED", "NON_GST"].includes(supplyTypeStr);
  const isExportLut = isIndiaGst && ["EXPWOP", "SEZWOP"].includes(supplyTypeStr);
  const isExportWithTax = isIndiaGst && ["EXPWP", "SEZWP"].includes(supplyTypeStr);

  const docTitle =
    invoice.invoiceKind === "RETAINER"
      ? "RETAINER / ADVANCE RECEIPT"
      : isBillOfSupply
        ? "BILL OF SUPPLY"
        : invoice.taxRegime === "UK_EU_VAT"
          ? "VAT INVOICE"
          : "TAX INVOICE";

  const showMsmeNote =
    isIndiaGst && Boolean(invoice.organization.msmeUdyamNumber);

  return (
    <PrintShell
      companyName={invoice.organization.legalName ?? invoice.organization.name}
      companySubtitle={
        <>
          {orgAddress && <p>{orgAddress}</p>}
          <p className="flex flex-wrap gap-x-3 gap-y-0.5">
            <span>{regimeMeta.shortLabel}</span>
            <span>
              {regimeMeta.taxIdLabel}:{" "}
              <span className="font-mono font-medium text-zinc-900">
                {orgTaxId ?? "Unregistered"}
              </span>
            </span>
            {orgPan && (
              <span>
                PAN:{" "}
                <span className="font-mono font-medium text-zinc-900">{orgPan}</span>
              </span>
            )}
            {sellerStateCode && sellerStateName && isIndiaGst && (
              <span>
                State: {sellerStateCode} — {sellerStateName}
              </span>
            )}
          </p>
          {invoice.organization.msmeUdyamNumber && (
            <p className="text-[11px] text-zinc-600">
              MSME UDYAM:{" "}
              <span className="font-mono font-medium text-zinc-800">
                {invoice.organization.msmeUdyamNumber}
              </span>
            </p>
          )}
        </>
      }
      headerNote={prefs.headerNote}
      footerNote={prefs.footerNote}
      documentTitle={docTitle}
      documentNumber={invoice.invoiceNumber}
      documentMeta={
        <>
          <div>Date: {formatDateShort(invoice.invoiceDate)}</div>
          <div>Due Date: {formatDateShort(invoice.dueDate)}</div>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 sm:justify-end">
            <span
              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusPillClasses(invoice.status)}`}
            >
              {humanizeEnum(invoice.status)}
            </span>
            {invoice.invoiceKind !== "STANDARD" && (
              <span className="inline-flex rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[10px] font-medium text-zinc-700">
                {humanizeEnum(invoice.invoiceKind)}
              </span>
            )}
            {regimeMeta.supportsReverseCharge && (
              <span
                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  isReverseCharge
                    ? "border-amber-400 bg-amber-50 text-amber-900"
                    : "border-zinc-300 bg-zinc-50 text-zinc-700"
                }`}
              >
                Reverse Charge: {isReverseCharge ? "YES" : "NO"}
              </span>
            )}
          </div>
        </>
      }
      watermark={watermark}
      backHref="/sales/invoices"
      backLabel="Back to Invoices"
      size="lg"
      statutoryFooter={
        <div className="space-y-4">
          {showMsmeNote && (
            <div className="rounded border border-amber-200 bg-amber-50/70 px-3 py-2 text-[10px] leading-relaxed text-amber-950">
              <strong className="font-semibold">
                MSMED Act, 2006 Payment Term Notice (Sec. 15 / 16 / 22 &amp; IT Act Sec. 43B(h)):
              </strong>{" "}
              Supplier is registered under UDYAM{" "}
              <span className="font-mono font-semibold">
                {invoice.organization.msmeUdyamNumber}
              </span>
              . Payment is due within 15 days (or agreed credit period not exceeding 45 days).
              Delayed payments attract compound interest at three times the RBI bank rate.
            </div>
          )}

          <div className="grid grid-cols-2 items-end gap-6 pt-2">
            <div className="space-y-1 text-[10px] text-zinc-600">
              <div className="font-semibold text-zinc-800">Declaration</div>
              <p>
                We declare that this invoice shows the actual price of the goods/services
                described and that all particulars are true and correct.
              </p>
              <p className="text-zinc-500">
                {isIndiaGst
                  ? "Subject to local jurisdiction. E. & O.E."
                  : "Thank you for your business. E. & O.E."}
              </p>
            </div>
            <div className="text-right text-[11px]">
              <div className="font-semibold text-zinc-900">
                For {invoice.organization.legalName ?? invoice.organization.name}
              </div>
              <div className="mt-8 border-t border-zinc-400 pt-1 text-[10px] font-medium text-zinc-700">
                Authorised Signatory
              </div>
            </div>
          </div>
        </div>
      }
    >
      {/* Recipient & Invoice Metadata */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-md border border-zinc-200 p-3 text-xs">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Billed To (Recipient)
          </div>
          <div className="text-sm font-semibold text-zinc-950">{invoice.customer.name}</div>
          {customerAddress && <p className="mt-0.5 text-zinc-600">{customerAddress}</p>}
          <div className="mt-1.5 space-y-0.5 text-zinc-700">
            <div>
              {regimeMeta.taxIdLabel}:{" "}
              <span className="font-mono font-medium text-zinc-950">
                {invoice.customer.taxId ?? "Unregistered"}
              </span>
            </div>
            <div>
              Place of Supply:{" "}
              <span className="font-medium text-zinc-950">{posDisplay}</span>
            </div>
          </div>
        </div>

        <div className="rounded-md border border-zinc-200 p-3 text-xs">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Invoice &amp; Settlement Details
          </div>
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-zinc-700">
            <dt>Currency</dt>
            <dd className="text-right font-mono font-medium text-zinc-950">
              {invoice.currencyCode}
              {hasFxDiff ? ` (@ ${d(invoice.exchangeRate).toFixed(4)})` : ""}
            </dd>
            {invoice.salesOrder && (
              <>
                <dt>Sales Order</dt>
                <dd className="text-right font-mono font-medium text-zinc-950">
                  {invoice.salesOrder.orderNumber}
                </dd>
              </>
            )}
            {isIndiaGst && snapshot.supplyType && (
              <>
                <dt>Supply Type</dt>
                <dd className="text-right font-medium text-zinc-950">
                  {humanizeEnum(snapshot.supplyType)}
                </dd>
              </>
            )}
            <dt>Payment Terms</dt>
            <dd className="text-right tabular-nums text-zinc-950">
              {invoice.customer.paymentTermsDays} days
            </dd>
            <dt>Balance Due</dt>
            <dd className="text-right font-semibold tabular-nums text-zinc-950">
              {formatCurrency(invoice.balanceDue, invoice.currencyCode)}
            </dd>
          </dl>
        </div>
      </div>

      {/* CGST Rule 96A Export / SEZ Endorsement Banner */}
      {(isExportLut || isExportWithTax) && (
        <div className="rounded-md border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[10px] leading-relaxed text-indigo-950">
          <div className="font-semibold uppercase tracking-wide">
            {isExportLut
              ? "SUPPLY MEANT FOR EXPORT / SEZ UNDER LETTER OF UNDERTAKING (LUT) WITHOUT PAYMENT OF INTEGRATED TAX (IGST)"
              : "SUPPLY MEANT FOR EXPORT / SEZ ON PAYMENT OF INTEGRATED TAX (IGST)"}
          </div>
          {isExportLut && (
            <div className="mt-0.5 text-indigo-900">
              LUT / ARN:{" "}
              <span className="font-mono font-semibold">
                {invoice.organization.lutNumber ?? "Pending LUT Registration (Form GST RFD-11)"}
              </span>
              {invoice.organization.lutValidUntil && (
                <span>
                  {" "}
                  · Valid Until: {formatDateShort(invoice.organization.lutValidUntil)}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* E-Invoice IRN / Ack / QR Block — rendered ONLY when IRN data exists */}
      {invoice.eInvoiceIrn && (
        <div className="print-avoid-break flex flex-col justify-between gap-3 rounded-md border border-zinc-300 bg-zinc-50/70 p-3 sm:flex-row sm:items-center">
          <div className="min-w-0 space-y-1 text-[10px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold uppercase tracking-wider text-zinc-700">
                E-Invoice Reference (IRP / Rule 48(4))
              </span>
              {snapshot.isSimulated && (
                <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-amber-800">
                  Draft / Simulated — Not Registered
                </span>
              )}
            </div>
            <div className="break-all font-mono text-[10px] text-zinc-900">
              <strong>IRN:</strong> {invoice.eInvoiceIrn}
            </div>
            <div className="flex flex-wrap gap-x-4 text-zinc-600">
              {snapshot.ackNo && (
                <span>
                  Ack No.: <span className="font-mono text-zinc-900">{snapshot.ackNo}</span>
                </span>
              )}
              {snapshot.ackDate && <span>Ack Date: {snapshot.ackDate}</span>}
            </div>
          </div>
          <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded border border-dashed border-zinc-400 bg-white p-1 text-center text-[9px] text-zinc-500">
            <span className="font-semibold text-zinc-700">QR Code</span>
            <span>{snapshot.signedQrCode ? "Signed QR" : "IRP Pending"}</span>
          </div>
        </div>
      )}

      {/* Primary Line Items Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-y border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
              <th className="p-2 text-left">#</th>
              <th className="p-2 text-left">Description</th>
              <th className="p-2 text-left">{regimeMeta.itemCodeLabel}</th>
              <th className="p-2 text-right">Qty</th>
              <th className="p-2 text-right">Rate</th>
              <th className="p-2 text-right">Taxable</th>
              <th className="p-2 text-right">Tax %</th>
              <th className="p-2 text-right">Tax Amt</th>
              <th className="p-2 text-right">Line Total</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((l) => {
              const taxable = roundMoney(mulMoney(l.quantity, l.unitPrice, 4), 2);
              return (
                <tr key={l.id} className="border-b border-zinc-200 align-top">
                  <td className="p-2 tabular-nums text-zinc-500">{l.lineOrder}</td>
                  <td className="p-2 text-zinc-950">
                    <div className="font-medium">{l.description}</div>
                    {l.itemCode && (
                      <div className="font-mono text-[10px] text-zinc-500">
                        Code: {l.itemCode}
                      </div>
                    )}
                  </td>
                  <td className="p-2 font-mono text-[11px] text-zinc-700">
                    {l.hsnSacCode ?? "—"}
                  </td>
                  <td className="p-2 text-right tabular-nums">{formatQuantity(l.quantity)}</td>
                  <td className="p-2 text-right tabular-nums">
                    {formatCurrency(l.unitPrice, invoice.currencyCode)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatCurrency(taxable, invoice.currencyCode)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatPercent(l.taxRatePct)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatCurrency(l.taxAmount, invoice.currencyCode)}
                  </td>
                  <td className="p-2 text-right font-medium tabular-nums text-zinc-950">
                    {formatCurrency(l.lineTotal, invoice.currencyCode)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Totals & Amount in Words */}
      <div className="print-avoid-break flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="flex-1 space-y-2">
          <div className="rounded-md border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-xs">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Invoice Total in Words
            </div>
            <div className="mt-0.5 font-medium text-zinc-950">
              {amountToWords(invoice.grandTotal.toString(), invoice.currencyCode)}
            </div>
          </div>
          {isReverseCharge && (
            <p className="text-[10px] font-medium text-amber-800">
              Note: Tax is payable on a Reverse Charge basis by the recipient and is excluded
              from the payable invoice total.
            </p>
          )}
        </div>

        <div className="w-full shrink-0 space-y-1 text-xs sm:w-72">
          <div className="flex justify-between text-zinc-700">
            <span>Taxable Subtotal</span>
            <span className="tabular-nums">
              {formatCurrency(invoice.subtotal, invoice.currencyCode)}
            </span>
          </div>
          {snapshot.components && snapshot.components.length > 0 ? (
            snapshot.components.map((c, idx) => (
              <div
                key={`${c.code}-${c.ratePercent}-${idx}`}
                className="flex justify-between text-zinc-600"
              >
                <span>{c.label}</span>
                <span className="tabular-nums">
                  {formatCurrency(c.taxAmount, invoice.currencyCode)}
                </span>
              </div>
            ))
          ) : (
            <div className="flex justify-between text-zinc-600">
              <span>Total Tax</span>
              <span className="tabular-nums">
                {formatCurrency(invoice.taxTotal, invoice.currencyCode)}
              </span>
            </div>
          )}
          <div className="flex justify-between border-y border-zinc-900 py-1.5 text-sm font-bold text-zinc-950">
            <span>Grand Total ({invoice.currencyCode})</span>
            <span className="tabular-nums">
              {formatCurrency(invoice.grandTotal, invoice.currencyCode)}
            </span>
          </div>
          {d(invoice.amountPaid).gt(0) && (
            <div className="flex justify-between text-emerald-700">
              <span>Amount Paid</span>
              <span className="tabular-nums">
                -{formatCurrency(invoice.amountPaid, invoice.currencyCode)}
              </span>
            </div>
          )}
          <div className="flex justify-between font-semibold text-zinc-900">
            <span>Balance Due</span>
            <span className="tabular-nums">
              {formatCurrency(invoice.balanceDue, invoice.currencyCode)}
            </span>
          </div>
        </div>
      </div>

      {/* Per-Rate HSN / SAC Tax Summary Table (India GST Rule 46 / Table 12) */}
      {isIndiaGst && hsnRows.length > 0 && (
        <section className="print-avoid-break space-y-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
            HSN / SAC Tax Rate Summary
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-zinc-200 text-[11px]">
              <thead>
                <tr className="border-b border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
                  <th className="p-1.5 text-left">HSN / SAC</th>
                  <th className="p-1.5 text-right">Tax Rate</th>
                  <th className="p-1.5 text-right">Taxable Value</th>
                  {isInterState ? (
                    <th className="p-1.5 text-right">IGST</th>
                  ) : (
                    <>
                      <th className="p-1.5 text-right">CGST</th>
                      <th className="p-1.5 text-right">{isUtgst ? "UTGST" : "SGST"}</th>
                    </>
                  )}
                  <th className="p-1.5 text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody>
                {hsnRows.map((row) => (
                  <tr
                    key={`${row.hsnSacCode}-${row.taxRatePercent}`}
                    className="border-b border-zinc-200"
                  >
                    <td className="p-1.5 font-mono text-zinc-900">{row.hsnSacCode}</td>
                    <td className="p-1.5 text-right tabular-nums">
                      {formatPercent(row.taxRatePercent)}
                    </td>
                    <td className="p-1.5 text-right tabular-nums">
                      {formatCurrency(row.taxableValue, invoice.currencyCode)}
                    </td>
                    {isInterState ? (
                      <td className="p-1.5 text-right tabular-nums">
                        {formatCurrency(row.igstAmount, invoice.currencyCode)}
                      </td>
                    ) : (
                      <>
                        <td className="p-1.5 text-right tabular-nums">
                          {formatCurrency(row.cgstAmount, invoice.currencyCode)}
                        </td>
                        <td className="p-1.5 text-right tabular-nums">
                          {formatCurrency(row.sgstOrUtgstAmount, invoice.currencyCode)}
                        </td>
                      </>
                    )}
                    <td className="p-1.5 text-right font-medium tabular-nums">
                      {formatCurrency(row.totalTaxAmount, invoice.currencyCode)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-zinc-50 font-semibold text-zinc-950">
                  <td className="p-1.5" colSpan={2}>
                    Total
                  </td>
                  <td className="p-1.5 text-right tabular-nums">
                    {formatCurrency(hsnTotals.taxable, invoice.currencyCode)}
                  </td>
                  {isInterState ? (
                    <td className="p-1.5 text-right tabular-nums">
                      {formatCurrency(hsnTotals.igst, invoice.currencyCode)}
                    </td>
                  ) : (
                    <>
                      <td className="p-1.5 text-right tabular-nums">
                        {formatCurrency(hsnTotals.cgst, invoice.currencyCode)}
                      </td>
                      <td className="p-1.5 text-right tabular-nums">
                        {formatCurrency(hsnTotals.stateTax, invoice.currencyCode)}
                      </td>
                    </>
                  )}
                  <td className="p-1.5 text-right tabular-nums">
                    {formatCurrency(hsnTotals.totalTax, invoice.currencyCode)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}
    </PrintShell>
  );
}
