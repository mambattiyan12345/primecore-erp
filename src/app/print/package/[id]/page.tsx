import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintPackageSlipPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
  const { id } = await params;

  const pkg = await prisma.package.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      picklist: { include: { godown: true } },
      lines: { include: { item: true } },
      shipments: true,
    },
  });
  if (!pkg) notFound();

  return (
    <div className="mx-auto max-w-2xl bg-white p-8 text-black">
      <div className="mb-6 flex items-start justify-between border-b pb-4">
        <div>
          <h1 className="text-xl font-bold">{pkg.organization.name}</h1>
          <p className="text-xs text-gray-600">Warehouse Fulfillment Packing Slip</p>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold">PACKING SLIP</div>
          <div className="text-sm font-mono">{pkg.packageNumber}</div>
          <div className="mt-2"><PrintButton /></div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 rounded border p-3 text-xs">
        <div><strong>Picklist Ref:</strong> {pkg.picklist?.picklistNumber ?? "—"}</div>
        <div><strong>Godown:</strong> {pkg.picklist?.godown.name ?? "Main Warehouse"}</div>
        <div><strong>SO Ref:</strong> {pkg.picklist?.salesOrderRef ?? "—"}</div>
        <div><strong>Gross Weight:</strong> {pkg.weightKg.toString()} kg</div>
      </div>

      <table className="mb-6 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b bg-gray-100 text-left">
            <th className="p-2">SKU</th>
            <th className="p-2">Item Name</th>
            <th className="p-2 text-right">Packed Qty</th>
          </tr>
        </thead>
        <tbody>
          {pkg.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="p-2 font-mono">{l.item.sku}</td>
              <td className="p-2">{l.item.name}</td>
              <td className="p-2 text-right font-mono">{l.quantity.toString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {pkg.shipments.length > 0 && (
        <div className="rounded border bg-gray-50 p-3 text-xs">
          <strong>Dispatch Tracking:</strong>{" "}
          {pkg.shipments.map((s) => `${s.shipmentNumber} (${s.carrierName} / ${s.trackingNumber ?? "N/A"})`).join(", ")}
        </div>
      )}
    </div>
  );
}
