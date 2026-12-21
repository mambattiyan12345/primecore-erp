"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ArchiveRestore,
  DatabaseBackup,
  Download,
  FileJson,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import {
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface BackupJobRow {
  id: string;
  jobType: string;
  checksumSha256: string;
  recordCount: number;
  createdAt: string;
}

export default function BackupRestorePage() {
  const [jobs, setJobs] = useState<BackupJobRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [lastExportJson, setLastExportJson] = useState<string>("");
  const [lastZipBase64, setLastZipBase64] = useState<string>("");
  const [restoreJson, setRestoreJson] = useState<string>("");
  const [expectedChecksum, setExpectedChecksum] = useState<string>("");
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/system/backup");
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

  async function handleExport() {
    setVerifyMsg(null);
    setIsError(false);
    setExporting(true);
    try {
      const res = await fetch("/api/system/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "EXPORT" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIsError(true);
        setVerifyMsg(data.error ?? "Backup export failed");
        return;
      }
      const prettyJson = JSON.stringify(data.payload, null, 2);
      setLastExportJson(prettyJson);
      setRestoreJson(prettyJson);
      setExpectedChecksum(data.checksumSha256 ?? "");
      setLastZipBase64(data.zipBase64 ?? "");
      setUploadedFileName(null);
      setVerifyMsg(
        `Exported ZIP snapshot (${data.job.recordCount} records) — SHA-256: ${data.checksumSha256}`
      );
      await load();
    } finally {
      setExporting(false);
    }
  }

  function handleDownloadZip() {
    if (!lastZipBase64) return;
    const bytes = Uint8Array.from(atob(lastZipBase64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `primecore_backup_${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDownloadJson() {
    if (!lastExportJson) return;
    const blob = new Blob([lastExportJson], { type: "application/json;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `primecore_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleJsonFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifyMsg(null);
    setIsError(false);
    try {
      const text = await file.text();
      setRestoreJson(text);
      setUploadedFileName(file.name);
      setExpectedChecksum("");
      setVerifyMsg(`Loaded "${file.name}" (${(file.size / 1024).toFixed(1)} KB). Ready to verify or restore.`);
    } catch {
      setIsError(true);
      setVerifyMsg("Could not read selected file.");
    }
  }

  async function handleVerifyRestore(applyRestore = false) {
    const payload = restoreJson.trim();
    if (!payload) {
      setIsError(true);
      setVerifyMsg("Upload a backup .json file or paste backup JSON before verifying.");
      return;
    }

    setVerifyMsg(null);
    setIsError(false);
    setRestoring(true);
    try {
      const body: {
        kind: "RESTORE_APPLY" | "RESTORE_VERIFY";
        backupJsonString: string;
        expectedChecksum?: string;
      } = {
        kind: applyRestore ? "RESTORE_APPLY" : "RESTORE_VERIFY",
        backupJsonString: payload,
      };
      if (expectedChecksum.trim()) {
        body.expectedChecksum = expectedChecksum.trim();
      }

      const res = await fetch("/api/system/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) {
        setVerifyMsg(
          `${applyRestore ? "Restored" : "Verified"} ${data.recordCount} records — SHA-256: ${data.verifiedChecksum}`
        );
        setConfirmOpen(false);
        await load();
      } else {
        setIsError(true);
        setVerifyMsg(data.error ?? "Verification failed");
      }
    } finally {
      setRestoring(false);
    }
  }

  const exportCount = useMemo(
    () => jobs.filter((j) => j.jobType.includes("EXPORT")).length,
    [jobs]
  );
  const restoreCount = useMemo(
    () => jobs.filter((j) => j.jobType.includes("RESTORE")).length,
    [jobs]
  );
  const latestJob = jobs[0];

  const columns: ColumnDef<BackupJobRow>[] = [
    {
      accessorKey: "jobType",
      header: "Operation",
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.jobType.includes("APPLIED")
              ? "success"
              : row.original.jobType.includes("VERIFIED")
              ? "default"
              : statusBadgeVariant(row.original.jobType)
          }
          dot
        >
          {humanizeEnum(row.original.jobType)}
        </Badge>
      ),
    },
    {
      accessorKey: "recordCount",
      header: "Records",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {row.original.recordCount.toLocaleString()}
        </span>
      ),
    },
    {
      accessorKey: "checksumSha256",
      header: "SHA-256 Checksum",
      cell: ({ row }) => (
        <span
          title={row.original.checksumSha256}
          className="font-mono text-[11px] text-muted-foreground"
        >
          {row.original.checksumSha256.slice(0, 28)}…
        </span>
      ),
    },
    {
      accessorKey: "createdAt",
      header: "Timestamp",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          {formatDateTimeShort(row.original.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Backup & Restore"
        description="Generate SHA-256 verified organization snapshots and restore master collections from uploaded or pasted backup JSON."
        actions={
          <>
            {lastExportJson && (
              <Button type="button" size="sm" variant="outline" onClick={handleDownloadJson}>
                <FileJson className="h-3.5 w-3.5" />
                Download .JSON
              </Button>
            )}
            {lastZipBase64 && (
              <Button type="button" size="sm" variant="outline" onClick={handleDownloadZip}>
                <Download className="h-3.5 w-3.5" />
                Download .ZIP
              </Button>
            )}
            <Button type="button" size="sm" onClick={handleExport} disabled={exporting}>
              <DatabaseBackup className="h-3.5 w-3.5" />
              {exporting ? "Exporting..." : "Export Backup"}
            </Button>
          </>
        }
      />

      {verifyMsg && (
        <div
          role={isError ? "alert" : "status"}
          className={
            isError
              ? "rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              : "rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          {verifyMsg}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Snapshots Exported</CardTitle>
              <DatabaseBackup className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {exportCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Full organization backups</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Restore Checks &amp; Runs</CardTitle>
              <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {restoreCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">SHA-256 verified operations</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Latest Snapshot Size</CardTitle>
              <ArchiveRestore className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {latestJob ? latestJob.recordCount.toLocaleString() : "0"}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {latestJob ? formatDateTimeShort(latestJob.createdAt) : "No snapshots yet"}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ArchiveRestore className="h-4 w-4 text-muted-foreground" />
            Restore from Backup JSON
          </CardTitle>
          <CardDescription>
            Upload a previously exported backup.json file or paste raw JSON to verify SHA-256
            integrity and upsert master records without wiping active user sessions.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Upload Backup File (.json)" htmlFor="restore-file">
              <label
                htmlFor="restore-file"
                className="flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/30 px-3 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
              >
                <Upload className="h-3.5 w-3.5" />
                <span className="truncate">
                  {uploadedFileName ?? "Choose backup.json file..."}
                </span>
                <input
                  id="restore-file"
                  type="file"
                  accept=".json,application/json"
                  onChange={handleJsonFileUpload}
                  className="sr-only"
                />
              </label>
            </Field>

            <Field
              label="Expected SHA-256 Checksum (optional)"
              htmlFor="restore-checksum"
              hint="If provided, restore aborts on any mismatch"
            >
              <Input
                id="restore-checksum"
                value={expectedChecksum}
                onChange={(e) => setExpectedChecksum(e.target.value)}
                placeholder="Paste 64-character hex checksum..."
                className="font-mono text-xs"
              />
            </Field>
          </div>

          <Field
            label="Backup Payload JSON"
            htmlFor="restore-json"
            hint="Must include schemaVersion and data object from a PrimeCore backup export"
          >
            <Textarea
              id="restore-json"
              rows={8}
              value={restoreJson}
              onChange={(e) => setRestoreJson(e.target.value)}
              placeholder='{\n  "schemaVersion": "1.0.0",\n  "data": { ... }\n}'
              className="font-mono text-xs"
            />
          </Field>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-muted-foreground tabular-nums">
              {restoreJson.trim()
                ? `${restoreJson.length.toLocaleString()} characters loaded`
                : "No backup JSON loaded"}
            </div>
            <div className="flex flex-wrap gap-2">
              {restoreJson.trim() && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setRestoreJson("");
                    setExpectedChecksum("");
                    setUploadedFileName(null);
                  }}
                >
                  Clear
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={restoring || !restoreJson.trim()}
                onClick={() => handleVerifyRestore(false)}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {restoring ? "Verifying..." : "Verify Checksum"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={restoring || !restoreJson.trim()}
                onClick={() => setConfirmOpen(true)}
              >
                <ArchiveRestore className="h-3.5 w-3.5" />
                Apply Restore
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <div className="text-xs font-semibold text-foreground">Backup &amp; Restore Audit Log</div>
        <DataGrid
          columns={columns}
          data={jobs}
          loading={loading}
          searchPlaceholder="Search audit log by operation or checksum..."
          emptyTitle="No backup history yet"
          emptyDescription="Export an organization snapshot or verify a backup JSON file to record an immutable SHA-256 entry."
          emptyAction={
            <Button size="sm" onClick={handleExport}>
              <DatabaseBackup className="h-3.5 w-3.5" />
              Export Backup
            </Button>
          }
        />
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Organization Restore"
        description="Upserts master collections from the verified backup payload into this organization."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={restoring}
              onClick={() => handleVerifyRestore(true)}
            >
              {restoring ? "Restoring..." : "Confirm & Apply Restore"}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs text-muted-foreground">
          <p>
            This operation validates the JSON payload (and optional SHA-256 checksum) and upserts{" "}
            <strong className="text-foreground">Cost Centres</strong>,{" "}
            <strong className="text-foreground">Parties</strong>,{" "}
            <strong className="text-foreground">Godowns</strong>, and{" "}
            <strong className="text-foreground">Items</strong> inside a single database transaction.
          </p>
          <p>Active user accounts and sessions are preserved.</p>
          {expectedChecksum.trim() && (
            <div className="rounded-md border border-border bg-muted/40 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Expected SHA-256
              </div>
              <div className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                {expectedChecksum.trim()}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
