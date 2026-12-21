import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { INDIA_GST_STATE_CODES, extractGstStateCode } from "@/lib/tax/india-gst";
import { sumMoney } from "@/lib/decimal";
import { formatDateShort, formatQuantity, humanizeEnum } from "@/lib/ui/formatters";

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

export default async function PrintChallanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "sales:read")) {
    return (
      <AccessDenied message="Your role does not have permission (sales:read) to view or print delivery challans." />
    );
  }

  const { id } = await params;

  const challan = await prisma.deliveryChallan.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      customer: {
        include: {
          addresses: { orderBy: { isDefault: "desc" }, take: 1 },
        },
      },
      salesOrder: true,
      lines: true,
    },
  });
  if (!challan) notFound();

  const regime = challan.organization.activeTaxRegime;
  const regimeMeta = TAX_REGIMES[regime] ?? TAX_REGIMES.GLOBAL_CUSTOM;
  const isIndiaGst = regime === "INDIA_GST";
  const prefs = (challan.organization.templatePrefsJson as TemplatePrefs | null) ?? {};

  const orgTaxId =
    regime === "INDIA_GST"
      ? challan.organization.gstin
      : regime === "US_SALES_TAX"
        ? challan.organization.ein
        : regime === "UK_EU_VAT"
          ? challan.organization.vatNumber
          : challan.organization.gstin ??
            challan.organization.vatNumber ??
            challan.organization.ein;

  const orgAddress = formatOrgAddress(challan.organization.addressJson);
  const custAddr = challan.customer.addresses[0];
  const customerAddress = custAddr
    ? [
        custAddr.addressLine1,
        custAddr.city,
        [custAddr.state, custAddr.postalCode].filter(Boolean).join(" ").trim(),
        custAddr.country,
      ]
        .filter(Boolean)
        .join(", ")
    : null;

  const posCode =
    extractGstStateCode(challan.customer.placeOfSupply) ??
    extractGstStateCode(challan.customer.taxId);
  const posDisplay =
    isIndiaGst && posCode && INDIA_GST_STATE_CODES[posCode]
      ? `${posCode} — ${INDIA_GST_STATE_CODES[posCode]}`
      : challan.customer.placeOfSupply ?? "—";

  const totalQty = sumMoney(challan.lines.map((l) => l.quantity));

  const watermark =
    prefs.watermark?.trim() ||
    (prefs.showWatermark !== false &&
    ["DRAFT", "CANCELLED", "VOID", "REVERSED"].includes(challan.status)
      ? humanizeEnum(challan.status).toUpperCase()
      : null);

  return (
    <PrintShell
      companyName={challan.organization.legalName ?? challan.organization.name}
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
        </>
      }
      headerNote={prefs.headerNote}
      footerNote={prefs.footerNote}
      documentTitle="DELIVERY CHALLAN"
      documentNumber={challan.challanNumber}
      documentMeta={
        <>
          <div>Dispatch Date: {formatDateShort(challan.dispatchDate)}</div>
          <div className="pt-0.5">
            <span className="inline-flex rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-800">
              {humanizeEnum(challan.status)}
            </span>
          </div>
          {isIndiaGst && (
            <div className="pt-0.5 text-[10px] font-semibold text-amber-800">
              Rule 55 CGST Rules — Not for Tax Invoice
            </div>
          )}
        </>
      }
      watermark={watermark}
      backHref="/sales"
      backLabel="Back to Sales"
      size="lg"
      statutoryFooter={
        <div className="grid grid-cols-2 items-end gap-8 pt-6 text-[11px] text-zinc-700">
          <div>
            <div className="mt-6 border-t border-zinc-400 pt-1.5 font-medium">
              Receiver&apos;s Signature, Name &amp; Stamp
            </div>
            <p className="mt-0.5 text-[10px] text-zinc-500">
              Goods received in good order and condition.
            </p>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-semibold text-zinc-900">
              For {challan.organization.legalName ?? challan.organization.name}
            </div>
            <div className="mt-6 border-t border-zinc-400 pt-1.5 font-medium">
              Authorised Dispatch Signatory
            </div>
          </div>
        </div>
      }
    >
      {/* Statutory Rule 55 Disclosure Banner */}
      <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950">
        {isIndiaGst ? (
          <>
            <strong className="font-semibold">Not a Tax Invoice — Rule 55, CGST Rules, 2017:</strong>{" "}
            Issued with a consecutive serial number solely for transportation/delivery of
            goods without issue of a tax invoice (e.g., dispatch against order, approval, job
            work, or stock movement). No GST is charged on this document.
          </>
        ) : (
          <>
            <strong className="font-semibold">Non-Taxable Delivery Note:</strong> This
            delivery challan accompanies the shipment of goods for verification and is not a
            tax invoice.
          </>
        )}
      </div>

      {/* Consignee & Transport Details */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-md border border-zinc-200 p-3 text-xs">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Consignee / Delivered To
          </div>
          <div className="text-sm font-semibold text-zinc-950">{challan.customer.name}</div>
          {customerAddress && <p className="mt-0.5 text-zinc-600">{customerAddress}</p>}
          <div className="mt-1.5 space-y-0.5 text-zinc-700">
            <div>
              {regimeMeta.taxIdLabel}:{" "}
              <span className="font-mono font-medium text-zinc-950">
                {challan.customer.taxId ?? "Unregistered"}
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
            Transport &amp; Dispatch Details
          </div>
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-zinc-700">
            <dt>Challan No.</dt>
            <dd className="text-right font-mono font-medium text-zinc-950">
              {challan.challanNumber}
            </dd>
            <dt>SO Reference</dt>
            <dd className="text-right font-mono font-medium text-zinc-950">
              {challan.salesOrder?.orderNumber ?? "Direct"}
            </dd>
            <dt>Vehicle Number</dt>
            <dd className="text-right font-mono font-medium text-zinc-950">
              {challan.vehicleNumber ?? "TBA"}
            </dd>
            <dt>Status</dt>
            <dd className="text-right font-medium text-zinc-950">
              {humanizeEnum(challan.status)}
            </dd>
          </dl>
        </div>
      </div>

      {/* Dispatched Line Items */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-y border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
              <th className="p-2 text-left">#</th>
              <th className="p-2 text-left">Item / SKU ({regimeMeta.itemCodeLabel})</th>
              <th className="p-2 text-left">Description</th>
              <th className="p-2 text-right">Dispatched Qty</th>
            </tr>
          </thead>
          <tbody>
            {challan.lines.map((l, idx) => (
              <tr key={l.id} className="border-b border-zinc-200">
                <td className="p-2 tabular-nums text-zinc-500">{idx + 1}</td>
                <td className="p-2 font-mono text-[11px] text-zinc-800">
                  {l.itemCode ?? "—"}
                </td>
                <td className="p-2 text-zinc-950">{l.description}</td>
                <td className="p-2 text-right font-medium tabular-nums text-zinc-950">
                  {formatQuantity(l.quantity)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-semibold text-zinc-950">
              <td className="p-2" colSpan={3}>
                Total Dispatched Quantity ({challan.lines.length} line
                {challan.lines.length === 1 ? "" : "s"})
              </td>
              <td className="p-2 text-right tabular-nums">{formatQuantity(totalQty)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </PrintShell>
  );
}
