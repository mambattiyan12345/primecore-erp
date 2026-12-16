import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintPurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
  const { id } = await params;

  const po = await prisma.purchaseOrder.findFirst({
    where: { id, organizationId: session.organizationId },
    include: { organization: true, vendor: true, lines: { orderBy: { lineOrder: "asc" } } },
  });
  if (!po) notFound();

  const prefs = (po.organization.templatePrefsJson as { footerNote?: string } | null) ?? {};

  return (
    <div className="mx-auto max-w-3xl bg-white p-8 text-black">
      <div className="mb-6 flex items-start justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">{po.organization.legalName ?? po.organization.name}</h1>
          <p className="text-xs text-gray-600">
            Tax ID: {po.organization.gstin ?? po.organization.ein ?? po.organization.vatNumber ?? "N/A"}
          </p>
          {po.organization.msmeUdyamNumber && (
            <p className="text-[11px] text-gray-500">MSME UDYAM: {po.organization.msmeUdyamNumber}</p>
          )}
        </div>
        <div className="text-right">
          <div className="text-lg font-bold">PURCHASE ORDER</div>
          <div className="text-sm font-mono">{po.poNumber}</div>
          <div className="text-xs text-gray-600">Date: {po.orderDate.toISOString().slice(0, 10)}</div>
          <div className="mt-2"><PrintButton /></div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 text-xs">
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Vendor / Supplier</div>
          <div className="text-sm font-bold">{po.vendor.name}</div>
          <div>Tax ID: {po.vendor.taxId ?? "Unregistered"}</div>
          <div>Currency: {po.currencyCode}</div>
        </div>
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Order Metadata</div>
          <div>Status: {po.status}</div>
          <div>Expected Delivery: {po.expectedDate ? po.expectedDate.toISOString().slice(0, 10) : "Standard"}</div>
          <div>Rate: {po.exchangeRate.toString()}</div>
        </div>
      </div>

      <table className="mb-6 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b bg-gray-100 text-left">
            <th className="p-2">#</th>
            <th className="p-2">SKU</th>
            <th className="p-2">Description</th>
            <th className="p-2">Qty</th>
            <th className="p-2">Rate</th>
            <th className="p-2">Tax %</th>
            <th className="p-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {po.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="p-2">{l.lineOrder}</td>
              <td className="p-2 font-mono">{l.itemCode ?? "—"}</td>
              <td className="p-2">{l.description}</td>
              <td className="p-2">{l.quantity.toString()}</td>
              <td className="p-2">{l.unitPrice.toString()}</td>
              <td className="p-2">{l.taxRatePct.toString()}%</td>
              <td className="p-2 text-right font-mono">{l.lineTotal.toString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex justify-end">
        <div className="w-72 space-y-1 text-xs">
          <div className="flex justify-between"><span>Subtotal:</span><span className="font-mono">{po.subtotal.toString()}</span></div>
          <div className="flex justify-between"><span>Estimated Tax:</span><span className="font-mono">{po.taxTotal.toString()}</span></div>
          <div className="flex justify-between border-t pt-1 text-sm font-bold">
            <span>Grand Total ({po.currencyCode}):</span>
            <span className="font-mono">{po.grandTotal.toString()}</span>
          </div>
        </div>
      </div>

      {prefs.footerNote && <div className="mt-8 border-t pt-3 text-[11px] text-gray-600">{prefs.footerNote}</div>}
    </div>
  );
}
