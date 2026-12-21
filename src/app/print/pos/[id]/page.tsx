import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { formatCurrency } from "@/lib/decimal";
import {
  formatDateTimeShort,
  formatPercent,
  formatQuantity,
  humanizeEnum,
} from "@/lib/ui/formatters";
import type { TaxSnapshot } from "@/types/tax";

export const dynamic = "force-dynamic";

interface TemplatePrefs {
  headerNote?: string;
  footerNote?: string;
  watermark?: string;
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

export default async function PrintPosReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "pos:operate")) {
    return (
      <AccessDenied message="Your role does not have permission (pos:operate) to view or print POS receipts." />
    );
  }

  const { id } = await params;

  const receipt = await prisma.posInvoice.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      terminal: true,
      customer: true,
      lines: true,
      payments: true,
    },
  });
  if (!receipt) notFound();

  const regimeMeta = TAX_REGIMES[receipt.taxRegime] ?? TAX_REGIMES.GLOBAL_CUSTOM;
  const currency = receipt.organization.baseCurrencyCode;
  const snapshot = (receipt.taxSnapshotJson ?? {}) as Partial<TaxSnapshot>;
  const prefs = (receipt.organization.templatePrefsJson as TemplatePrefs | null) ?? {};

  const orgTaxId =
    receipt.taxRegime === "INDIA_GST"
      ? receipt.organization.gstin
      : receipt.taxRegime === "US_SALES_TAX"
        ? receipt.organization.ein
        : receipt.taxRegime === "UK_EU_VAT"
          ? receipt.organization.vatNumber
          : receipt.organization.gstin ??
            receipt.organization.vatNumber ??
            receipt.organization.ein;

  const docTitle =
    receipt.taxRegime === "INDIA_GST" ? "RETAIL TAX INVOICE" : "SALES RECEIPT";

  return (
    <PrintShell
      size="receipt"
      companyName={receipt.organization.legalName ?? receipt.organization.name}
      companySubtitle={
        <div className="space-y-0.5">
          {orgTaxId && (
            <div>
              {regimeMeta.taxIdLabel}: {orgTaxId}
            </div>
          )}
          <div>
            {receipt.terminal.name} ({receipt.terminal.code})
          </div>
        </div>
      }
      headerNote={prefs.headerNote}
      footerNote={prefs.footerNote}
      watermark={prefs.watermark?.trim() || null}
      documentTitle={docTitle}
      documentNumber={receipt.receiptNumber}
      documentMeta={
        <>
          <div>{formatDateTimeShort(receipt.saleDate)}</div>
          {receipt.customer && <div>Customer: {receipt.customer.name}</div>}
          {receipt.customer?.taxId && (
            <div>
              {regimeMeta.taxIdLabel}: {receipt.customer.taxId}
            </div>
          )}
        </>
      }
      backHref="/pos/register"
      backLabel="Back to POS"
      printLabel="Print Receipt"
      statutoryFooter={
        <div className="space-y-1 text-center text-[10px] text-zinc-600">
          <div className="font-semibold text-zinc-800">
            Thank you for shopping with us!
          </div>
          <div>
            {receipt.taxRegime === "INDIA_GST"
              ? "B2C Retail Invoice • Retain for returns/exchange."
              : "Please retain this receipt for your records."}
          </div>
        </div>
      }
    >
      {/* Itemized Lines */}
      <div className="space-y-2 border-b border-dashed border-zinc-400 pb-2.5">
        <div className="flex justify-between text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
          <span>Item</span>
          <span>Amount</span>
        </div>
        {receipt.lines.map((l) => (
          <div key={l.id} className="flex items-start justify-between gap-2 text-[11px]">
            <div className="min-w-0">
              <div className="font-medium text-zinc-950">{l.description}</div>
              <div className="text-[10px] tabular-nums text-zinc-600">
                {formatQuantity(l.quantity)} × {formatCurrency(l.unitPrice, currency)} • Tax{" "}
                {formatPercent(l.taxRatePct)}
              </div>
              {l.itemCode && (
                <div className="text-[9px] text-zinc-500">
                  {regimeMeta.itemCodeLabel}: {l.itemCode}
                </div>
              )}
            </div>
            <div className="shrink-0 font-semibold tabular-nums text-zinc-950">
              {formatCurrency(l.lineTotal, currency)}
            </div>
          </div>
        ))}
      </div>

      {/* Subtotal, Tax Breakdown & Grand Total */}
      <div className="space-y-1 text-[11px]">
        <div className="flex justify-between text-zinc-700">
          <span>Subtotal</span>
          <span className="tabular-nums">{formatCurrency(receipt.subtotal, currency)}</span>
        </div>
        {snapshot.components && snapshot.components.length > 0 ? (
          snapshot.components.map((c, idx) => (
            <div
              key={`${c.code}-${c.ratePercent}-${idx}`}
              className="flex justify-between text-zinc-600"
            >
              <span>{c.label}</span>
              <span className="tabular-nums">{formatCurrency(c.taxAmount, currency)}</span>
            </div>
          ))
        ) : (
          <div className="flex justify-between text-zinc-600">
            <span>Tax ({regimeMeta.shortLabel})</span>
            <span className="tabular-nums">{formatCurrency(receipt.taxTotal, currency)}</span>
          </div>
        )}
        <div className="flex justify-between border-y border-dashed border-zinc-500 py-1.5 text-xs font-bold text-zinc-950">
          <span>TOTAL ({currency})</span>
          <span className="tabular-nums">
            {formatCurrency(receipt.grandTotal, currency)}
          </span>
        </div>
      </div>

      {/* Tender Splits */}
      <div className="space-y-1 border-t border-dashed border-zinc-400 pt-2 text-[10px]">
        <div className="font-semibold uppercase tracking-wider text-zinc-700">
          Tenders Received
        </div>
        {receipt.payments.map((p) => (
          <div key={p.id} className="flex justify-between gap-2 text-zinc-800">
            <span>
              {humanizeEnum(p.method)}
              {p.reference ? ` (${p.reference})` : ""}
            </span>
            <span className="tabular-nums font-medium">
              {formatCurrency(p.amount, currency)}
            </span>
          </div>
        ))}
      </div>
    </PrintShell>
  );
}
