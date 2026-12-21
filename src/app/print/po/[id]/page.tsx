import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { d, formatCurrency, roundMoney } from "@/lib/decimal";
import {
  formatDateShort,
  formatPercent,
  formatQuantity,
  humanizeEnum,
} from "@/lib/ui/formatters";

export const dynamic = "force-dynamic";

interface TemplatePrefs {
  headerNote?: string;
  footerNote?: string;
  watermark?: string;
  showWatermark?: boolean;
}

function formatOrgAddress(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === "string") return raw.trim() || null;
  if (typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const str = (k: string) => (typeof a[k] === "string" ? (a[k] as string).trim() : "");
  const parts = [
    str("addressLine1") || str("line1"),
    str("addressLine2") || str("line2"),
    str("city"),
    [str("state"), str("postalCode") || str("pin")].filter(Boolean).join(" ").trim(),
    str("country"),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

function integerToWordsIndian(num: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const belowHundred = (n: number) => (n < 20 ? ones[n] ?? "" : `${tens[Math.floor(n / 10)] ?? ""}${n % 10 ? ` ${ones[n % 10]}` : ""}`);
  const belowThousand = (n: number) => `${Math.floor(n / 100) ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? " " : ""}` : ""}${n % 100 ? belowHundred(n % 100) : ""}`;
  if (num === 0) return "Zero";
  let rem = Math.floor(Math.abs(num));
  const parts: string[] = [];
  if (Math.floor(rem / 10000000) > 0) {
    parts.push(`${integerToWordsIndian(Math.floor(rem / 10000000))} Crore`);
    rem %= 10000000;
  }
  if (Math.floor(rem / 100000) > 0) {
    parts.push(`${belowHundred(Math.floor(rem / 100000))} Lakh`);
    rem %= 100000;
  }
  if (Math.floor(rem / 1000) > 0) {
    parts.push(`${belowHundred(Math.floor(rem / 1000))} Thousand`);
    rem %= 1000;
  }
  if (rem > 0) parts.push(belowThousand(rem));
  return parts.join(" ");
}

function integerToWordsIntl(num: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const belowThousand = (n: number) => {
    const h = Math.floor(n / 100);
    const r = n % 100;
    const tail = r < 20 ? ones[r] ?? "" : `${tens[Math.floor(r / 10)] ?? ""}${r % 10 ? ` ${ones[r % 10]}` : ""}`;
    return `${h ? `${ones[h]} Hundred${r ? " " : ""}` : ""}${tail}`;
  };
  if (num === 0) return "Zero";
  let rem = Math.floor(Math.abs(num));
  const scales = ["", "Thousand", "Million", "Billion", "Trillion"];
  const chunks: string[] = [];
  let idx = 0;
  while (rem > 0 && idx < scales.length) {
    const chunk = rem % 1000;
    if (chunk > 0) chunks.unshift(`${belowThousand(chunk)}${scales[idx] ? ` ${scales[idx]}` : ""}`);
    rem = Math.floor(rem / 1000);
    idx += 1;
  }
  return chunks.join(" ");
}

function amountToWords(value: string, currencyCode: string): string {
  const rounded = roundMoney(value, 2);
  const [intStr, decStr] = rounded.abs().toFixed(2).split(".");
  const intPart = Number(intStr);
  const decPart = Number(decStr);
  const unitMap: Record<string, { major: string; minor: string; indian: boolean }> = {
    INR: { major: "Rupees", minor: "Paise", indian: true },
    USD: { major: "Dollars", minor: "Cents", indian: false },
    GBP: { major: "Pounds", minor: "Pence", indian: false },
    EUR: { major: "Euros", minor: "Cents", indian: false },
  };
  const cfg = unitMap[currencyCode] ?? { major: currencyCode, minor: "Subunits", indian: false };
  const whole = cfg.indian ? integerToWordsIndian(intPart) : integerToWordsIntl(intPart);
  const dec = decPart > 0 ? ` and ${cfg.indian ? integerToWordsIndian(decPart) : integerToWordsIntl(decPart)} ${cfg.minor}` : "";
  return `${rounded.isNegative() ? "Minus " : ""}${cfg.major} ${whole}${dec} Only`;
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

export default async function PrintPurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "purchases:read")) {
    return (
      <AccessDenied message="Your role does not have permission (purchases:read) to view or print purchase orders." />
    );
  }

  const { id } = await params;

  const po = await prisma.purchaseOrder.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      vendor: {
        include: {
          addresses: { orderBy: { isDefault: "desc" }, take: 1 },
        },
      },
      lines: { orderBy: { lineOrder: "asc" } },
    },
  });
  if (!po) notFound();

  const regime = po.organization.activeTaxRegime;
  const regimeMeta = TAX_REGIMES[regime] ?? TAX_REGIMES.GLOBAL_CUSTOM;
  const isIndiaGst = regime === "INDIA_GST";
  const prefs = (po.organization.templatePrefsJson as TemplatePrefs | null) ?? {};

  const orgTaxId =
    regime === "INDIA_GST"
      ? po.organization.gstin
      : regime === "US_SALES_TAX"
        ? po.organization.ein
        : regime === "UK_EU_VAT"
          ? po.organization.vatNumber
          : po.organization.gstin ?? po.organization.vatNumber ?? po.organization.ein;

  const orgAddress = formatOrgAddress(po.organization.addressJson);
  const vAddr = po.vendor.addresses[0];
  const vendorAddress = vAddr
    ? [
        vAddr.addressLine1,
        vAddr.city,
        [vAddr.state, vAddr.postalCode].filter(Boolean).join(" ").trim(),
        vAddr.country,
      ]
        .filter(Boolean)
        .join(", ")
    : null;

  const hasFxDiff = !d(po.exchangeRate).eq(1);
  const watermark =
    prefs.watermark?.trim() ||
    (prefs.showWatermark !== false &&
    ["DRAFT", "CANCELLED", "VOID", "REVERSED"].includes(po.status)
      ? humanizeEnum(po.status).toUpperCase()
      : null);

  return (
    <PrintShell
      companyName={po.organization.legalName ?? po.organization.name}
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
          </p>
          {po.organization.msmeUdyamNumber && (
            <p className="text-[11px] text-zinc-600">
              MSME UDYAM:{" "}
              <span className="font-mono font-medium text-zinc-800">
                {po.organization.msmeUdyamNumber}
              </span>
            </p>
          )}
        </>
      }
      headerNote={prefs.headerNote}
      footerNote={prefs.footerNote}
      documentTitle="PURCHASE ORDER"
      documentNumber={po.poNumber}
      documentMeta={
        <>
          <div>Order Date: {formatDateShort(po.orderDate)}</div>
          <div>
            Expected Delivery:{" "}
            {po.expectedDate ? formatDateShort(po.expectedDate) : "Standard"}
          </div>
          <div className="pt-0.5">
            <span className="inline-flex rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-800">
              {humanizeEnum(po.status)}
            </span>
          </div>
        </>
      }
      watermark={watermark}
      backHref="/purchases"
      backLabel="Back to Purchases"
      size="lg"
      statutoryFooter={
        <div className="space-y-3">
          {isIndiaGst && po.vendor.msmeUdyamNumber && (
            <div className="rounded border border-amber-200 bg-amber-50/70 px-3 py-2 text-[10px] text-amber-950">
              <strong className="font-semibold">
                MSME Supplier Payment Tracking (Sec. 43B(h) / MSMED Act 2006):
              </strong>{" "}
              Vendor UDYAM{" "}
              <span className="font-mono font-semibold">{po.vendor.msmeUdyamNumber}</span>.
              Ensure settlement within 15 days (or agreed term up to 45 days max) to avoid
              tax disallowance.
            </div>
          )}
          <div className="grid grid-cols-2 items-end gap-8 pt-2 text-[11px] text-zinc-700">
            <div className="mt-6 border-t border-zinc-400 pt-1.5 font-medium">
              Prepared By / Procurement
            </div>
            <div className="text-right">
              <div className="text-[10px] font-semibold text-zinc-900">
                For {po.organization.legalName ?? po.organization.name}
              </div>
              <div className="mt-6 border-t border-zinc-400 pt-1.5 font-medium">
                Authorised Signatory
              </div>
            </div>
          </div>
        </div>
      }
    >
      {/* Vendor & Order Metadata */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-md border border-zinc-200 p-3 text-xs">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Vendor / Supplier
          </div>
          <div className="text-sm font-semibold text-zinc-950">{po.vendor.name}</div>
          {vendorAddress && <p className="mt-0.5 text-zinc-600">{vendorAddress}</p>}
          <div className="mt-1.5 space-y-0.5 text-zinc-700">
            <div>
              {regimeMeta.taxIdLabel}:{" "}
              <span className="font-mono font-medium text-zinc-950">
                {po.vendor.taxId ?? "Unregistered"}
              </span>
            </div>
            {po.vendor.msmeUdyamNumber && (
              <div>
                UDYAM:{" "}
                <span className="font-mono font-medium text-zinc-950">
                  {po.vendor.msmeUdyamNumber}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-md border border-zinc-200 p-3 text-xs">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Order Metadata
          </div>
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-zinc-700">
            <dt>Currency</dt>
            <dd className="text-right font-mono font-medium text-zinc-950">
              {po.currencyCode}
              {hasFxDiff ? ` (@ ${d(po.exchangeRate).toFixed(4)})` : ""}
            </dd>
            <dt>Expected Delivery</dt>
            <dd className="text-right font-medium text-zinc-950">
              {po.expectedDate ? formatDateShort(po.expectedDate) : "Standard"}
            </dd>
            <dt>Payment Terms</dt>
            <dd className="text-right tabular-nums text-zinc-950">
              {po.vendor.paymentTermsDays} days
            </dd>
            <dt>Status</dt>
            <dd className="text-right font-medium text-zinc-950">
              {humanizeEnum(po.status)}
            </dd>
          </dl>
        </div>
      </div>

      {/* Line Items */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-y border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
              <th className="p-2 text-left">#</th>
              <th className="p-2 text-left">Item / Description</th>
              <th className="p-2 text-left">{regimeMeta.itemCodeLabel}</th>
              <th className="p-2 text-right">Qty</th>
              <th className="p-2 text-right">Rate</th>
              <th className="p-2 text-right">Tax %</th>
              <th className="p-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id} className="border-b border-zinc-200 align-top">
                <td className="p-2 tabular-nums text-zinc-500">{l.lineOrder}</td>
                <td className="p-2 text-zinc-950">
                  <div className="font-medium">{l.description}</div>
                  {l.itemCode && (
                    <div className="font-mono text-[10px] text-zinc-500">
                      SKU: {l.itemCode}
                    </div>
                  )}
                </td>
                <td className="p-2 font-mono text-[11px] text-zinc-700">
                  {l.hsnSacCode ?? "—"}
                </td>
                <td className="p-2 text-right tabular-nums">{formatQuantity(l.quantity)}</td>
                <td className="p-2 text-right tabular-nums">
                  {formatCurrency(l.unitPrice, po.currencyCode)}
                </td>
                <td className="p-2 text-right tabular-nums">{formatPercent(l.taxRatePct)}</td>
                <td className="p-2 text-right font-medium tabular-nums text-zinc-950">
                  {formatCurrency(l.lineTotal, po.currencyCode)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals & Words */}
      <div className="print-avoid-break flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="flex-1 rounded-md border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-xs">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Order Total in Words
          </div>
          <div className="mt-0.5 font-medium text-zinc-950">
            {amountToWords(po.grandTotal.toString(), po.currencyCode)}
          </div>
        </div>

        <div className="w-full shrink-0 space-y-1 text-xs sm:w-72">
          <div className="flex justify-between text-zinc-700">
            <span>Subtotal</span>
            <span className="tabular-nums">
              {formatCurrency(po.subtotal, po.currencyCode)}
            </span>
          </div>
          <div className="flex justify-between text-zinc-600">
            <span>Estimated Tax</span>
            <span className="tabular-nums">
              {formatCurrency(po.taxTotal, po.currencyCode)}
            </span>
          </div>
          <div className="flex justify-between border-y border-zinc-900 py-1.5 text-sm font-bold text-zinc-950">
            <span>Grand Total ({po.currencyCode})</span>
            <span className="tabular-nums">
              {formatCurrency(po.grandTotal, po.currencyCode)}
            </span>
          </div>
        </div>
      </div>
    </PrintShell>
  );
}
