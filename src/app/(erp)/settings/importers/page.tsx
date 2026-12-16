"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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
  const [dryRunResult, setDryRunResult] = useState<{
    counts: Record<string, number>;
    validVouchers: number;
    errors: Array<{ rowNumber: number; errorMessage: string }>;
  } | null>(null);
  const [jobs, setJobs] = useState<
    Array<{
      id: string;
      sourceType: string;
      fileName: string;
      totalRows: number;
      importedRows: number;
      failedRows: number;
      status: string;
    }>
  >([]);

  async function load() {
    const res = await fetch("/api/system/import");
    if (res.ok) {
      const data = await res.json();
      setJobs(data.jobs ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function loadSample(type: string) {
    setSourceType(type);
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
    const text = await file.text();
    setRawContent(text);
    setDryRunResult(null);
  }

  async function runImport(dryRun: boolean) {
    const res = await fetch("/api/system/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType,
        fileName: sourceType === "ZOHO_CSV" ? "zoho_contacts.csv" : "tally_migration",
        rawContent,
        dryRun,
      }),
    });
    const data = await res.json();
    if (dryRun) {
      setDryRunResult(data);
    } else {
      setDryRunResult(null);
      await load();
    }
  }

  async function handleRollback(importJobId: string) {
    await fetch("/api/system/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "ROLLBACK", importJobId }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Tally XML/JSON & Zoho CSV Migration Wizard</h1>
          <p className="text-xs text-muted-foreground">
            4-Step Safe Pipeline: Upload / Sample → Dry-Run Preview → Commit → One-Click Rollback
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => loadSample("TALLY_XML")}>
            Load Tally XML Sample
          </Button>
          <Button size="sm" variant="outline" onClick={() => loadSample("ZOHO_CSV")}>
            Load Zoho CSV Sample
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Step 1 & 2: Upload, Validate & Dry-Run Preview</CardTitle>
          <CardDescription>Uses fast-xml-parser & papaparse strictly in memory (Vercel-safe)</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-3">
            <Select className="w-60" value={sourceType} onChange={(e) => loadSample(e.target.value)}>
              <option value="TALLY_XML">TallyPrime XML (&lt;ENVELOPE&gt;)</option>
              <option value="TALLY_JSON">TallyPrime JSON Export</option>
              <option value="ZOHO_CSV">Zoho ERP / Books CSV</option>
            </Select>
            <input type="file" accept=".xml,.json,.csv,.txt" onChange={handleFileUpload} className="text-xs" />
          </div>
          <textarea
            rows={8}
            value={rawContent}
            onChange={(e) => setRawContent(e.target.value)}
            className="w-full rounded-md border bg-background p-2 font-mono text-xs"
          />
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => runImport(true)}>
              Step 2: Dry-Run Preview
            </Button>
            <Button type="button" onClick={() => runImport(false)}>
              Step 3: Commit Migration
            </Button>
          </div>
          {dryRunResult && (
            <div className="rounded-md border bg-muted/40 p-3 text-xs space-y-1">
              <div className="font-semibold">
                Dry-Run Summary: {JSON.stringify(dryRunResult.counts)} | Valid: {dryRunResult.validVouchers} | Errors: {dryRunResult.errors?.length ?? 0}
              </div>
              {dryRunResult.errors?.map((err) => (
                <div key={err.rowNumber} className="text-destructive">
                  Row {err.rowNumber}: {err.errorMessage}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Step 4: Import Jobs & One-Click Rollback</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {jobs.map((j) => (
            <div key={j.id} className="flex items-center justify-between rounded border p-2.5">
              <span>
                <strong>{j.sourceType}</strong> • {j.fileName} ({j.importedRows}/{j.totalRows} imported)
              </span>
              <div className="flex items-center gap-2">
                <Badge variant={j.status === "ROLLED_BACK" ? "outline" : j.failedRows > 0 ? "warning" : "success"}>
                  {j.status}
                </Badge>
                {j.status === "COMPLETED" && (
                  <Button size="sm" variant="destructive" onClick={() => handleRollback(j.id)}>
                    Rollback
                  </Button>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
