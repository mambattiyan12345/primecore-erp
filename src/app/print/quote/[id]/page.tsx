import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintQuotePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
  const { id } = await params;

  const quote = await prisma.salesQuote.findFirst({
    where: { id, organizationId: session.organizationId },
    include: { organization: true, customer: true, lines: { orderBy: { lineOrder: "asc" } } },
  });
  if (!quote) notFound();

  return (
    <div className="mx-auto max-w-3xl bg-white p-8 text-black">
      <div className="mb-6 flex items-start justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">{quote.organization.legalName ?? quote.organization.name}</h1>
          <p className="text-xs text-gray-600">
            Tax ID: {quote.organization.gstin ?? quote.organization.ein ?? quote.organization.vatNumber ?? "N/A"}
          </p>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold">QUOTATION / ESTIMATE</div>
          <div className="text-sm font-mono">{quote.quoteNumber}</div>
          <div className="text-xs text-gray-600">Date: {quote.quoteDate.toISOString().slice(0, 10)}</div>
          <div className="mt-2"><PrintButton /></div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 text-xs">
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Prepared For</div>
          <div className="text-sm font-bold">{quote.customer.name}</div>
          <div>Tax ID: {quote.customer.taxId ?? "—"}</div>
        </div>
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Validity & Currency</div>
          <div>Valid Until: {quote.validUntil ? quote.validUntil.toISOString().slice(0, 10) : "30 Days"}</div>
          <div>Currency: {quote.currencyCode}</div>
          <div>Status: {quote.status}</div>
        </div>
      </div>

      <table className="mb-6 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b bg-gray-100 text-left">
            <th className="p-2">#</th>
            <th className="p-2">Description</th>
            <th className="p-2">Qty</th>
            <th className="p-2">Rate</th>
            <th className="p-2">Tax %</th>
            <th className="p-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {quote.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="p-2">{l.lineOrder}</td>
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
          <div className="flex justify-between"><span>Subtotal:</span><span className="font-mono">{quote.subtotal.toString()}</span></div>
          <div className="flex justify-between"><span>Tax:</span><span className="font-mono">{quote.taxTotal.toString()}</span></div>
          <div className="flex justify-between border-t pt-1 text-sm font-bold">
            <span>Total Quote ({quote.currencyCode}):</span>
            <span className="font-mono">{quote.grandTotal.toString()}</span>
          </div>
        </div>
      </div>

      {quote.notes && <div className="mt-6 rounded border bg-gray-50 p-3 text-xs">{quote.notes}</div>}
    </div>
  );
}
