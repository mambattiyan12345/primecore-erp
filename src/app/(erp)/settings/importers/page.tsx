"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { FileCode2, Play, RotateCcw, SearchCheck, Upload } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Select, Textarea, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";

interface ImportJob {
  id: string;
  sourceType: string;
  fileName: string;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  status: string;
}

const SAMPLE_TALLY_XML = `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>
  <VOUCHER VCHTYPE="Journal">
    <DATE>20261216</DATE>
    <VOUCHERNUMBER>JV-TALLY-01</VOUCHERNUMBER>
    <NARRATION>Migrated TallyPrime Opening Entry</NARRATION>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>Cash-in-Hand</LEDGERNAME>
      <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
      <AMOUNT>-15000.00</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>Retained Earnings / Surplus</LEDGERNAME>
      <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
      <AMOUNT>15000.00</AMOUNT>
    </ALLLEDGERENTRIES.LIST>
  </VOUCHER>
</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

const SAMPLE_ZOHO_CSV = `Name,Type,Email,TaxId,Currency
Apex Logistics Ltd,Customer,billing@apexlog.test,27AAACX9001F1Z1,INR
Precision Fasteners,Vendor,ar@fasteners.test,29AAACF8001D1Z8,INR`;

export default function ImportersPage() {
  const [sourceType, setSourceType] = useState("TALLY_XML");
  const [rawContent, setRawContent] = useState(SAMPLE_TALLY_XML);
  const [uploadedName, setUploadedName] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<{
    counts: Record<string, number>;
    validVouchers: number;
    errors: Array<{ rowNumber: number; errorMessage: string }>;
  } | null>(null);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/system/import");
      if (res.ok) {
        const data = await res.json();
        setJobs(data.jobs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function loadSample(type: string) {
    setSourceType(type);
    setUploadedName(null);
    setDryRunResult(null);
    if (type === "TALLY_XML") setRawContent(SAMPLE_TALLY_XML);
    else if (type === "ZOHO_CSV") setRawContent(SAMPLE_ZOHO_CSV);
    else {
      setRawContent(
        JSON.stringify(
          [
            {
              voucherType: "JOURNAL",
              postingDate: "2026-12-16",
              narration: "Sample Tally JSON Voucher",
              entries: [
                { ledgerName: "Cash-in-Hand", amount: "25000", isDebit: true },
                { ledgerName: "Retained Earnings / Surplus", amount: "25000", isDebit: false },
              ],
            },
          ],
          null,
          2
        )
      );
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadedName(file.name);
    const text = await file.text();
    setRawContent(text);
    setDryRunResult(null);
  }

  async function runImport(dryRun: boolean) {
    setError(null);
    setMessage(null);
    setRunning(true);
    try {
      const res = await fetch("/api/system/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType,
          fileName: uploadedName ?? (sourceType === "ZOHO_CSV" ? "zoho_contacts.csv" : "tally_migration"),
          rawContent,
          dryRun,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Migration operation failed");
        return;
      }
      if (dryRun) {
        setDryRunResult(data);
        setMessage("Dry-run validation completed. Review summary before committing.");
      } else {
        setDryRunResult(null);
        setMessage("Migration committed successfully.");
        await load();
      }
    } finally {
      setRunning(false);
    }
  }

  async function handleRollback(importJobId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/system/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "ROLLBACK", importJobId }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "Rollback failed");
      return;
    }
    setMessage("Import job rolled back.");
    await load();
  }

  const jobColumns: ColumnDef<ImportJob>[] = [
    {
      accessorKey: "sourceType",
      header: "Source",
      cell: ({ row }) => (
        <Badge variant="outline">{humanizeEnum(row.original.sourceType)}</Badge>
      ),
    },
    {
      accessorKey: "fileName",
      header: "File Name",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.fileName}
        </span>
      ),
    },
    {
      accessorKey: "importedRows",
      header: "Imported",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {row.original.importedRows} / {row.original.totalRows}
        </span>
      ),
    },
    {
      accessorKey: "failedRows",
      header: "Errors",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span
          className={
            row.original.failedRows > 0
              ? "font-mono text-xs font-medium tabular-nums text-destructive"
              : "font-mono text-xs tabular-nums text-muted-foreground"
          }
        >
          {row.original.failedRows}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const j = row.original;
        const variant =
          j.status === "ROLLED_BACK"
            ? "secondary"
            : j.failedRows > 0
            ? "warning"
            : statusBadgeVariant(j.status);
        return (
          <Badge variant={variant} dot>
            {humanizeEnum(j.status)}
          </Badge>
        );
      },
    },
    {
      id: "action",
      header: "Action",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) =>
        row.original.status === "COMPLETED" ? (
          <Button
            size="xs"
            variant="destructive"
            onClick={() => handleRollback(row.original.id)}
          >
            <RotateCcw className="h-3 w-3" />
            Rollback
          </Button>
        ) : (
          <span className="text-[11px] text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data Migration Wizard"
        description="Safe 4-step import pipeline for Tally XML/JSON and Zoho CSV: Upload or load sample, Dry-run validate, Commit, and Rollback."
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => loadSample("TALLY_XML")}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Tally XML Sample
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => loadSample("ZOHO_CSV")}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Zoho CSV Sample
            </Button>
          </>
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

      <Card>
        <CardHeader>
          <CardTitle>Step 1 &amp; 2: Upload, Validate &amp; Dry-Run Preview</CardTitle>
          <CardDescription>
            Parses XML, JSON, and CSV strictly in memory before committing records
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Source Format" htmlFor="imp-source">
              <Select
                id="imp-source"
                value={sourceType}
                onChange={(e) => loadSample(e.target.value)}
              >
                <option value="TALLY_XML">TallyPrime XML (&lt;ENVELOPE&gt;)</option>
                <option value="TALLY_JSON">TallyPrime JSON Export</option>
                <option value="ZOHO_CSV">Zoho ERP / Books CSV</option>
              </Select>
            </Field>
            <Field label="Upload File" htmlFor="imp-file">
              <label
                htmlFor="imp-file"
                className="flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/30 px-3 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
              >
                <Upload className="h-3.5 w-3.5" />
                <span className="truncate">
                  {uploadedName ?? "Choose .xml, .json, .csv, or .txt"}
                </span>
                <input
                  id="imp-file"
                  type="file"
                  accept=".xml,.json,.csv,.txt"
                  onChange={handleFileUpload}
                  className="sr-only"
                />
              </label>
            </Field>
          </div>

          <Field label="Payload Preview / Paste" htmlFor="imp-raw">
            <Textarea
              id="imp-raw"
              rows={9}
              value={rawContent}
              onChange={(e) => setRawContent(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={running}
              onClick={() => runImport(true)}
            >
              <SearchCheck className="h-3.5 w-3.5" />
              Dry-Run Preview
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={running}
              onClick={() => runImport(false)}
            >
              <Play className="h-3.5 w-3.5" />
              Commit Migration
            </Button>
          </div>

          {dryRunResult && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3.5 text-xs">
              <div className="flex flex-wrap items-center gap-3 font-medium text-foreground tabular-nums">
                <span>Valid vouchers: {dryRunResult.validVouchers}</span>
                <span>Errors: {dryRunResult.errors?.length ?? 0}</span>
                {Object.entries(dryRunResult.counts ?? {}).map(([k, v]) => (
                  <Badge key={k} variant="outline" className="tabular-nums">
                    {humanizeEnum(k)}: {v}
                  </Badge>
                ))}
              </div>
              {dryRunResult.errors?.length > 0 && (
                <div className="space-y-1 border-t border-border/70 pt-2">
                  {dryRunResult.errors.map((err) => (
                    <div key={err.rowNumber} className="text-destructive">
                      Row {err.rowNumber}: {err.errorMessage}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-2">
        <div className="text-xs font-semibold text-foreground">
          Import Jobs &amp; One-Click Rollback
        </div>
        <DataGrid
          columns={jobColumns}
          data={jobs}
          loading={loading}
          searchPlaceholder="Search import jobs by source or file name..."
          emptyTitle="No migration jobs yet"
          emptyDescription="Commit a validated XML, JSON, or CSV payload above to track history and rollback options."
        />
      </div>
    </div>
  );
}
