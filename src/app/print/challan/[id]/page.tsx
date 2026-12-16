import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintChallanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
  const { id } = await params;

  const challan = await prisma.deliveryChallan.findFirst({
    where: { id, organizationId: session.organizationId },
    include: { organization: true, customer: true, salesOrder: true, lines: true },
  });
  if (!challan) notFound();

  return (
    <div className="mx-auto max-w-3xl bg-white p-8 text-black">
      <div className="mb-6 flex items-start justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">{challan.organization.legalName ?? challan.organization.name}</h1>
          <p className="text-xs text-gray-600">Non-Taxable Goods Dispatch / Delivery Note</p>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold">DELIVERY CHALLAN</div>
          <div className="text-sm font-mono">{challan.challanNumber}</div>
          <div className="text-xs text-gray-600">Dispatch: {challan.dispatchDate.toISOString().slice(0, 10)}</div>
          <div className="mt-2"><PrintButton /></div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 text-xs">
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Consignee</div>
          <div className="text-sm font-bold">{challan.customer.name}</div>
          <div>Tax ID: {challan.customer.taxId ?? "—"}</div>
        </div>
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Transport Details</div>
          <div>SO Reference: {challan.salesOrder?.orderNumber ?? "Direct"}</div>
          <div>Vehicle #: {challan.vehicleNumber ?? "TBA"}</div>
          <div>Status: {challan.status}</div>
        </div>
      </div>

      <table className="mb-8 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b bg-gray-100 text-left">
            <th className="p-2">#</th>
            <th className="p-2">SKU</th>
            <th className="p-2">Item / Description</th>
            <th className="p-2 text-right">Dispatched Qty</th>
          </tr>
        </thead>
        <tbody>
          {challan.lines.map((l, idx) => (
            <tr key={l.id} className="border-b">
              <td className="p-2">{idx + 1}</td>
              <td className="p-2 font-mono">{l.itemCode ?? "—"}</td>
              <td className="p-2">{l.description}</td>
              <td className="p-2 text-right font-mono">{l.quantity.toString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="grid grid-cols-2 gap-8 pt-6 text-xs text-gray-600">
        <div className="border-t pt-2">Receiver Signature & Stamp</div>
        <div className="border-t pt-2 text-right">Authorized Dispatch Signatory</div>
      </div>
    </div>
  );
}
