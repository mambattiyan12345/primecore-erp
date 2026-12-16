import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";
import type { TaxSnapshot } from "@/types/tax";

export const dynamic = "force-dynamic";

export default async function PrintInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
  const { id } = await params;

  const invoice = await prisma.salesInvoice.findFirst({
    where: { id, organizationId: session.organizationId },
    include: { organization: true, customer: true, lines: { orderBy: { lineOrder: "asc" } } },
  });
  if (!invoice) notFound();

  const snapshot = invoice.taxSnapshotJson as unknown as TaxSnapshot;
  const prefs = (invoice.organization.templatePrefsJson as { headerNote?: string; footerNote?: string; showWatermark?: boolean } | null) ?? {};

  return (
    <div className="relative mx-auto max-w-3xl bg-white p-8 text-black">
      {prefs.showWatermark && invoice.status === "DRAFT" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-6xl font-black text-gray-200/50 -rotate-12">
          DRAFT
        </div>
      )}
      <div className="mb-6 flex items-start justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">{invoice.organization.legalName ?? invoice.organization.name}</h1>
          <p className="text-xs text-gray-600">
            Tax Regime: {invoice.taxRegime} • ID: {invoice.organization.gstin ?? invoice.organization.ein ?? invoice.organization.vatNumber ?? "N/A"}
          </p>
          {invoice.organization.msmeUdyamNumber && (
            <p className="text-[11px] text-gray-500">MSME UDYAM: {invoice.organization.msmeUdyamNumber}</p>
          )}
          {prefs.headerNote && <p className="mt-1 text-[11px] text-gray-600">{prefs.headerNote}</p>}
        </div>
        <div className="text-right">
          <div className="text-lg font-bold">TAX INVOICE</div>
          <div className="text-sm font-mono">{invoice.invoiceNumber}</div>
          <div className="text-xs text-gray-600">Date: {invoice.invoiceDate.toISOString().slice(0, 10)}</div>
          {invoice.eInvoiceIrn && (
            <div className="mt-1 text-[10px] font-mono text-gray-500">IRN: {invoice.eInvoiceIrn.slice(0, 20)}…</div>
          )}
          <div className="mt-2">
            <PrintButton />
          </div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 text-xs">
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Billed To</div>
          <div className="text-sm font-bold">{invoice.customer.name}</div>
          <div>Tax ID: {invoice.customer.taxId ?? "Unregistered"}</div>
          <div>Place of Supply: {invoice.customer.placeOfSupply ?? "—"}</div>
        </div>
        <div className="rounded border p-3">
          <div className="font-semibold text-gray-500">Settlement Summary</div>
          <div>Currency: {invoice.currencyCode} (Rate: {invoice.exchangeRate.toString()})</div>
          <div>Status: {invoice.status}</div>
          <div>Balance Due: {invoice.balanceDue.toString()}</div>
        </div>
      </div>

      <table className="mb-6 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b bg-gray-100 text-left">
            <th className="p-2">#</th>
            <th className="p-2">Description</th>
            <th className="p-2">HSN/Code</th>
            <th className="p-2">Qty</th>
            <th className="p-2">Rate</th>
            <th className="p-2">Tax %</th>
            <th className="p-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="p-2">{l.lineOrder}</td>
              <td className="p-2">{l.description}</td>
              <td className="p-2">{l.hsnSacCode ?? "—"}</td>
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
          <div className="flex justify-between">
            <span>Taxable Subtotal:</span>
            <span className="font-mono">{invoice.subtotal.toString()}</span>
          </div>
          {snapshot?.components?.map((c) => (
            <div key={c.code} className="flex justify-between text-gray-700">
              <span>{c.label}:</span>
              <span className="font-mono">{c.taxAmount}</span>
            </div>
          ))}
          <div className="flex justify-between border-t pt-1 text-sm font-bold">
            <span>Grand Total ({invoice.currencyCode}):</span>
            <span className="font-mono">{invoice.grandTotal.toString()}</span>
          </div>
        </div>
      </div>

      {prefs.footerNote && (
        <div className="mt-8 border-t pt-3 text-[11px] text-gray-600">{prefs.footerNote}</div>
      )}
    </div>
  );
}
