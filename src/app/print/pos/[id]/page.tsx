import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintPosReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
  const { id } = await params;

  const receipt = await prisma.posInvoice.findFirst({
    where: { id, organizationId: session.organizationId },
    include: { organization: true, terminal: true, customer: true, lines: true, payments: true },
  });
  if (!receipt) notFound();

  return (
    <div className="mx-auto max-w-xs bg-white p-4 font-mono text-xs text-black">
      <div className="mb-3 border-b border-dashed pb-2 text-center">
        <div className="text-sm font-bold">{receipt.organization.name}</div>
        <div className="text-[10px]">
          {receipt.terminal.name} ({receipt.terminal.code})
        </div>
        <div className="text-[10px]">Receipt: {receipt.receiptNumber}</div>
        <div className="text-[10px]">{receipt.saleDate.toISOString().slice(0, 19).replace("T", " ")}</div>
        {receipt.customer && <div className="text-[10px]">Customer: {receipt.customer.name}</div>}
        <div className="mt-2"><PrintButton /></div>
      </div>

      <div className="border-b border-dashed pb-2">
        {receipt.lines.map((l) => (
          <div key={l.id} className="mb-1 flex justify-between text-[11px]">
            <div>
              <div>{l.description}</div>
              <div className="text-[10px] text-gray-600">
                {l.quantity.toString()} × {l.unitPrice.toString()} (Tax {l.taxRatePct.toString()}%)
              </div>
            </div>
            <div className="font-bold">{l.lineTotal.toString()}</div>
          </div>
        ))}
      </div>

      <div className="my-2 space-y-0.5 text-[11px]">
        <div className="flex justify-between"><span>Subtotal:</span><span>{receipt.subtotal.toString()}</span></div>
        <div className="flex justify-between"><span>Tax ({receipt.taxRegime}):</span><span>{receipt.taxTotal.toString()}</span></div>
        <div className="flex justify-between border-t border-dashed pt-1 text-xs font-bold">
          <span>TOTAL ({receipt.organization.baseCurrencyCode}):</span>
          <span>{receipt.grandTotal.toString()}</span>
        </div>
      </div>

      <div className="border-t border-dashed pt-2 text-[10px]">
        <div className="font-bold">Tenders Received:</div>
        {receipt.payments.map((p) => (
          <div key={p.id} className="flex justify-between">
            <span>{p.method}</span>
            <span>{p.amount.toString()}</span>
          </div>
        ))}
      </div>

      <div className="mt-4 text-center text-[10px] text-gray-600">Thank you for shopping with us!</div>
    </div>
  );
}
