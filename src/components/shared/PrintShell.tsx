import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PrintButton } from "@/components/shared/PrintButton";
import { cn } from "@/lib/utils";

export interface PrintShellProps {
  /** Legal or display name of the issuing organization */
  companyName: string;
  /** Tax IDs, regime label, UDYAM, or address metadata shown below company name */
  companySubtitle?: React.ReactNode;
  /** Optional custom header note from organization templatePrefsJson */
  headerNote?: string | null;
  /** Optional custom footer note from organization templatePrefsJson */
  footerNote?: string | null;
  /** Optional statutory declaration or signature block */
  statutoryFooter?: React.ReactNode;
  /** Document title displayed top-right (e.g. "TAX INVOICE", "PURCHASE ORDER") */
  documentTitle: string;
  /** Monospace document identifier (e.g. "INV-2026-0001") */
  documentNumber?: string;
  /** Secondary document metadata lines (Date, Status, IRN, etc.) */
  documentMeta?: React.ReactNode;
  /** Optional diagonal watermark (e.g. "DRAFT", "CANCELLED") */
  watermark?: string | null;
  /** Optional return link hidden during print */
  backHref?: string;
  backLabel?: string;
  /** Label for the Print / Save PDF button */
  printLabel?: string;
  /** Width preset for standard sheets vs 80mm thermal receipts */
  size?: "receipt" | "md" | "lg" | "wide";
  /** Applies `@page landscape-sheet` for wide registers (>= 7 columns) */
  landscape?: boolean;
  children: React.ReactNode;
}

const WIDTH_CLASSES: Record<NonNullable<PrintShellProps["size"]>, string> = {
  receipt: "max-w-xs",
  md: "max-w-2xl",
  lg: "max-w-3xl",
  wide: "max-w-5xl",
};

export function PrintShell({
  companyName,
  companySubtitle,
  headerNote,
  footerNote,
  statutoryFooter,
  documentTitle,
  documentNumber,
  documentMeta,
  watermark,
  backHref = "/dashboard",
  backLabel = "Back to ERP",
  printLabel = "Print / Save PDF",
  size = "lg",
  landscape = false,
  children,
}: PrintShellProps) {
  const isReceipt = size === "receipt";

  return (
    <div
      className={cn(
        "min-h-screen bg-zinc-100 px-3 py-6 text-zinc-950 sm:px-6 print:min-h-0 print:bg-white print:p-0",
        landscape && "print-landscape"
      )}
    >
      {/* Screen-Only Action Chrome (Hidden in @media print) */}
      <div
        className={cn(
          "no-print mx-auto mb-4 flex flex-wrap items-center justify-between gap-2",
          WIDTH_CLASSES[size]
        )}
      >
        <Link
          href={backHref}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 shadow-sm transition-colors hover:bg-zinc-50 hover:text-zinc-950"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{backLabel}</span>
        </Link>
        <PrintButton label={printLabel} />
      </div>

      {/* Printable Light-Mode Document Sheet */}
      <article
        className={cn(
          "relative mx-auto overflow-hidden rounded-lg border border-zinc-200 bg-white text-zinc-950 shadow-sm print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:p-0 print:shadow-none",
          WIDTH_CLASSES[size],
          isReceipt ? "p-4 font-mono text-xs" : "p-6 text-xs sm:p-8"
        )}
      >
        {watermark && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center -rotate-12 select-none text-6xl font-black tracking-widest text-zinc-200/60"
          >
            {watermark}
          </div>
        )}

        <div className="relative z-10">
          {/* Unified Company & Document Header */}
          {isReceipt ? (
            <header className="mb-3 border-b border-dashed border-zinc-400 pb-2.5 text-center">
              <h1 className="text-sm font-bold tracking-tight text-zinc-950">{companyName}</h1>
              {companySubtitle && (
                <div className="mt-0.5 text-[10px] text-zinc-600">{companySubtitle}</div>
              )}
              <div className="mt-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-800">
                {documentTitle}
              </div>
              {documentNumber && (
                <div className="font-mono text-[11px] font-semibold text-zinc-950">
                  {documentNumber}
                </div>
              )}
              {documentMeta && (
                <div className="mt-0.5 space-y-0.5 text-[10px] text-zinc-600">{documentMeta}</div>
              )}
              {headerNote && (
                <p className="mt-1 text-[10px] text-zinc-600">{headerNote}</p>
              )}
            </header>
          ) : (
            <header className="mb-6 flex flex-col justify-between gap-4 border-b border-zinc-300 pb-4 sm:flex-row sm:items-start">
              <div className="min-w-0 space-y-1">
                <h1 className="text-xl font-bold tracking-tight text-zinc-950">{companyName}</h1>
                {companySubtitle && (
                  <div className="space-y-0.5 text-xs text-zinc-600">{companySubtitle}</div>
                )}
                {headerNote && (
                  <p className="pt-1 text-[11px] text-zinc-600">{headerNote}</p>
                )}
              </div>
              <div className="shrink-0 space-y-0.5 sm:text-right">
                <div className="text-base font-bold uppercase tracking-wide text-zinc-950">
                  {documentTitle}
                </div>
                {documentNumber && (
                  <div className="font-mono text-sm font-semibold tabular-nums text-zinc-900">
                    {documentNumber}
                  </div>
                )}
                {documentMeta && (
                  <div className="space-y-0.5 text-xs text-zinc-600">{documentMeta}</div>
                )}
              </div>
            </header>
          )}

          {/* Primary Document Body */}
          <div className="space-y-5">{children}</div>

          {/* Statutory & Custom Organization Footer */}
          {(footerNote || statutoryFooter) && (
            <footer className="print-avoid-break mt-8 space-y-3 border-t border-zinc-200 pt-4 text-[11px] text-zinc-600">
              {footerNote && <p className="leading-relaxed">{footerNote}</p>}
              {statutoryFooter}
            </footer>
          )}
        </div>
      </article>
    </div>
  );
}
