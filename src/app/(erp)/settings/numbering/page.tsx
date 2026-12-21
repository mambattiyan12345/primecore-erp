"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Hash, Plus } from "lucide-react";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { humanizeEnum } from "@/lib/ui/formatters";

interface SeriesRow {
  id: string;
  documentType: string;
  prefix: string;
  nextNumber: number;
  padding: number;
  fiscalYear: { code: string } | null;
}

const DOC_TYPES = [
  "SALES_INVOICE",
  "SALES_QUOTE",
  "SALES_ORDER",
  "PURCHASE_ORDER",
  "VENDOR_BILL",
  "VOUCHER_SALES",
  "VOUCHER_JOURNAL",
  "VOUCHER_PAYMENT",
  "VOUCHER_RECEIPT",
];

export default function NumberingSettingsPage() {
  const [series, setSeries] = useState<SeriesRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [documentType, setDocumentType] = useState("SALES_INVOICE");
  const [prefix, setPrefix] = useState("INV-");
  const [nextNumber, setNextNumber] = useState("1");
  const [padding, setPadding] = useState("5");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/numbering");
      if (res.ok) {
        const d = await res.json();
        setSeries(d.series ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/settings/numbering", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType, prefix, nextNumber, padding }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to save numbering series");
        return;
      }
      setMessage(`Saved numbering series for ${humanizeEnum(documentType)}.`);
      setDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const preview = `${prefix}${String(Number(nextNumber) || 1).padStart(
    Math.max(1, Math.min(12, Number(padding) || 5)),
    "0"
  )}`;

  const columns: ColumnDef<SeriesRow>[] = [
    {
      accessorKey: "documentType",
      header: "Document Type",
      cell: ({ row }) => (
        <span className="font-medium text-foreground">
          {humanizeEnum(row.original.documentType)}
        </span>
      ),
    },
    {
      accessorKey: "prefix",
      header: "Prefix",
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">{row.original.prefix}</span>
      ),
    },
    {
      accessorKey: "nextNumber",
      header: "Next #",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {row.original.nextNumber}
        </span>
      ),
    },
    {
      accessorKey: "padding",
      header: "Padding",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {row.original.padding} digits
        </span>
      ),
    },
    {
      id: "preview",
      header: "Next Preview",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => (
        <Badge variant="outline" className="font-mono tabular-nums">
          {row.original.prefix}
          {String(row.original.nextNumber).padStart(row.original.padding, "0")}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Numbering Series"
        description="Configure automatic prefixes, starting sequences, and zero-padding for invoices, orders, bills, and vouchers."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {series.length} active series
            </Badge>
          ) : null
        }
        actions={
          <Button type="button" size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Configure Series
          </Button>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      <DataGrid
        columns={columns}
        data={series}
        loading={loading}
        searchPlaceholder="Search numbering series by document type or prefix..."
        emptyTitle="No numbering series configured"
        emptyDescription="Define custom prefixes and zero-padding rules for automatic document IDs."
        emptyAction={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Hash className="h-3.5 w-3.5" />
            Configure Series
          </Button>
        }
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Configure Numbering Series"
        description="Applies automatically when new documents are created."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="numbering-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Series"}
            </Button>
          </>
        }
      >
        <form id="numbering-form" onSubmit={handleSave} className="space-y-4">
          <Field label="Document Type" htmlFor="num-doc">
            <Select
              id="num-doc"
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
            >
              {DOC_TYPES.map((dt) => (
                <option key={dt} value={dt}>
                  {humanizeEnum(dt)}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Prefix" htmlFor="num-prefix" required>
            <Input
              id="num-prefix"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="INV-"
              className="font-mono"
              required
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Next Number" htmlFor="num-next" required>
              <Input
                id="num-next"
                value={nextNumber}
                onChange={(e) => setNextNumber(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Zero-Padding Width" htmlFor="num-pad" required>
              <Input
                id="num-pad"
                value={padding}
                onChange={(e) => setPadding(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>

          <div className="rounded-md border border-border bg-muted/30 p-3 text-xs">
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Preview
            </div>
            <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
              {preview}
            </div>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
