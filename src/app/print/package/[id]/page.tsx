import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { TAX_REGIMES } from "@/lib/tax/regimes";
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

export default async function PrintPackageSlipPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "wms:operate")) {
    return (
      <AccessDenied message="Your role does not have permission (wms:operate) to view or print warehouse packing slips." />
    );
  }

  const { id } = await params;

  const pkg = await prisma.package.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      picklist: { include: { godown: true } },
      lines: { include: { item: true } },
      shipments: { orderBy: { shippedDate: "desc" } },
    },
  });
  if (!pkg) notFound();

  const regime = pkg.organization.activeTaxRegime;
  const regimeMeta = TAX_REGIMES[regime] ?? TAX_REGIMES.GLOBAL_CUSTOM;
  const prefs = (pkg.organization.templatePrefsJson as TemplatePrefs | null) ?? {};
  const orgAddress = formatOrgAddress(pkg.organization.addressJson);
  const totalPackedQty = sumMoney(pkg.lines.map((l) => l.quantity));

  return (
    <PrintShell
      companyName={pkg.organization.legalName ?? pkg.organization.name}
      companySubtitle={
        <>
          {orgAddress && <p>{orgAddress}</p>}
          <p>Warehouse Fulfillment Packing Slip</p>
        </>
      }
      headerNote={prefs.headerNote}
      footerNote={prefs.footerNote}
      watermark={prefs.watermark?.trim() || null}
      documentTitle="PACKING SLIP"
      documentNumber={pkg.packageNumber}
      documentMeta={
        <>
          <div>Packed Date: {formatDateShort(pkg.createdAt)}</div>
          <div className="tabular-nums">
            Gross Weight: {formatQuantity(pkg.weightKg, 3)} kg
          </div>
        </>
      }
      backHref="/wms/putaways"
      backLabel="Back to Warehouse"
      size="md"
      statutoryFooter={
        <div className="grid grid-cols-3 items-end gap-6 pt-6 text-[11px] text-zinc-700">
          <div className="mt-6 border-t border-zinc-400 pt-1.5 font-medium">Packed By</div>
          <div className="mt-6 border-t border-zinc-400 pt-1.5 text-center font-medium">
            Quality Checked
          </div>
          <div className="mt-6 border-t border-zinc-400 pt-1.5 text-right font-medium">
            Dispatch Signatory
          </div>
        </div>
      }
    >
      {/* Fulfillment Metadata */}
      <div className="grid grid-cols-2 gap-3 rounded-md border border-zinc-200 bg-zinc-50/60 p-3 text-xs sm:grid-cols-4">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Picklist Ref
          </div>
          <div className="mt-0.5 font-mono font-medium text-zinc-950">
            {pkg.picklist?.picklistNumber ?? "—"}
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Godown / Warehouse
          </div>
          <div className="mt-0.5 font-medium text-zinc-950">
            {pkg.picklist?.godown.name ?? "Main Warehouse"}
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            SO Reference
          </div>
          <div className="mt-0.5 font-mono font-medium text-zinc-950">
            {pkg.picklist?.salesOrderRef ?? "—"}
          </div>
        </div>
        <div className="sm:text-right">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Gross Weight
          </div>
          <div className="mt-0.5 font-medium tabular-nums text-zinc-950">
            {formatQuantity(pkg.weightKg, 3)} kg
          </div>
        </div>
      </div>

      {/* Packed Items Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-y border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
              <th className="p-2 text-left">#</th>
              <th className="p-2 text-left">SKU</th>
              <th className="p-2 text-left">Item Name</th>
              <th className="p-2 text-left">{regimeMeta.itemCodeLabel}</th>
              <th className="p-2 text-right">Packed Qty</th>
            </tr>
          </thead>
          <tbody>
            {pkg.lines.map((l, idx) => (
              <tr key={l.id} className="border-b border-zinc-200">
                <td className="p-2 tabular-nums text-zinc-500">{idx + 1}</td>
                <td className="p-2 font-mono text-[11px] text-zinc-800">{l.item.sku}</td>
                <td className="p-2 font-medium text-zinc-950">{l.item.name}</td>
                <td className="p-2 font-mono text-[11px] text-zinc-700">
                  {l.item.hsnSacCode ?? "—"}
                </td>
                <td className="p-2 text-right font-medium tabular-nums text-zinc-950">
                  {formatQuantity(l.quantity)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-semibold text-zinc-950">
              <td className="p-2" colSpan={4}>
                Total Packed Units ({pkg.lines.length} SKU
                {pkg.lines.length === 1 ? "" : "s"})
              </td>
              <td className="p-2 text-right tabular-nums">
                {formatQuantity(totalPackedQty)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Dispatch / Shipment Tracking */}
      {pkg.shipments.length > 0 && (
        <section className="print-avoid-break space-y-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
            Dispatch &amp; Carrier Tracking
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-zinc-200 text-[11px]">
              <thead>
                <tr className="border-b border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
                  <th className="p-1.5 text-left">Shipment #</th>
                  <th className="p-1.5 text-left">Carrier</th>
                  <th className="p-1.5 text-left">Tracking #</th>
                  <th className="p-1.5 text-left">Shipped Date</th>
                  <th className="p-1.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                {pkg.shipments.map((s) => (
                  <tr key={s.id} className="border-b border-zinc-200">
                    <td className="p-1.5 font-mono text-zinc-900">{s.shipmentNumber}</td>
                    <td className="p-1.5 text-zinc-900">{s.carrierName}</td>
                    <td className="p-1.5 font-mono text-zinc-700">
                      {s.trackingNumber ?? "—"}
                    </td>
                    <td className="p-1.5 text-zinc-700">
                      {formatDateShort(s.shippedDate)}
                    </td>
                    <td className="p-1.5 font-medium text-zinc-800">
                      {humanizeEnum(s.status)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </PrintShell>
  );
}
