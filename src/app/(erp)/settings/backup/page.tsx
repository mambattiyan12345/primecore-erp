"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function BackupRestorePage() {
  const [jobs, setJobs] = useState<Array<{ id: string; jobType: string; checksumSha256: string; recordCount: number; createdAt: string }>>([]);
  const [lastExportJson, setLastExportJson] = useState<string>("");
  const [lastZipBase64, setLastZipBase64] = useState<string>("");
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/system/backup");
    if (res.ok) {
      const data = await res.json();
      setJobs(data.jobs ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleExport() {
    const res = await fetch("/api/system/backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "EXPORT" }),
    });
    if (res.ok) {
      const data = await res.json();
      setLastExportJson(JSON.stringify(data.payload, null, 2));
      setLastZipBase64(data.zipBase64 ?? "");
      setVerifyMsg(`Exported ZIP (${data.job.recordCount} records) • SHA-256: ${data.checksumSha256}`);
      await load();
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

  async function handleVerifyRestore(applyRestore = false) {
    if (!lastExportJson) return;
    const res = await fetch("/api/system/backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: applyRestore ? "RESTORE_APPLY" : "RESTORE_VERIFY",
        backupJsonString: lastExportJson,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setVerifyMsg(
        `${applyRestore ? "Restored" : "Verified"} ${data.recordCount} records • SHA-256 ${data.verifiedChecksum}`
      );
      await load();
    } else {
      setVerifyMsg(data.error ?? "Verification failed");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">Full Organization Backup & SHA-256 Restore Verification</h1>
        <div className="flex flex-wrap gap-2">
          <Button onClick={handleExport}>Export ZIP Backup</Button>
          {lastZipBase64 && (
            <Button variant="outline" onClick={handleDownloadZip}>
              Download .ZIP
            </Button>
          )}
          {lastExportJson && (
            <>
              <Button variant="outline" onClick={() => handleVerifyRestore(false)}>
                Verify Checksum
              </Button>
              <Button variant="secondary" onClick={() => handleVerifyRestore(true)}>
                Apply Restore
              </Button>
            </>
          )}
        </div>
      </div>

      {verifyMsg && <div className="rounded-md border bg-card p-3 text-xs">{verifyMsg}</div>}

      <Card>
        <CardHeader>
          <CardTitle>Backup & Restore Audit Log</CardTitle>
          <CardDescription>Immutable SHA-256 checksums for every snapshot</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {jobs.map((j) => (
            <div key={j.id} className="flex justify-between rounded border p-2">
              <span>
                <Badge variant="outline">{j.jobType}</Badge> • {j.recordCount} records •{" "}
                <span className="font-mono">{j.checksumSha256.slice(0, 20)}…</span>
              </span>
              <span className="text-muted-foreground">{j.createdAt.slice(0, 19).replace("T", " ")}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
