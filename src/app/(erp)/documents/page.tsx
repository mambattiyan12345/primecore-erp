"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface DocRow {
  id: string;
  folder: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  entityType: string | null;
  uploadedBy: string | null;
  dataUrl: string | null;
  externalUrl: string | null;
  createdAt: string;
}

export default function DocumentsVaultPage() {
  const [documents, setDocuments] = useState<DocRow[]>([]);
  const [folder, setFolder] = useState("Tax & Compliance");
  const [entityType, setEntityType] = useState("Voucher");
  const [externalUrl, setExternalUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [mimeType, setMimeType] = useState("application/pdf");
  const [sizeBytes, setSizeBytes] = useState(0);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/documents");
    if (res.ok) {
      const data = await res.json();
      setDocuments(data.documents ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2_000_000) {
      setError("Max inline serverless storage per document is 2 MB (use External URL for larger files).");
      return;
    }
    setError(null);
    setFileName(file.name);
    setMimeType(file.type || "application/octet-stream");
    setSizeBytes(file.size);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folder,
        fileName: fileName || "External_Document_Link",
        mimeType,
        sizeBytes,
        entityType: entityType || null,
        dataUrl,
        externalUrl: externalUrl || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Upload failed");
      return;
    }
    setFileName("");
    setDataUrl(null);
    setExternalUrl("");
    setSizeBytes(0);
    setMessage("Document indexed securely in Neon Postgres.");
    await load();
  }

  async function handleDelete(id: string) {
    await fetch(`/api/documents?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Document Vault & Attachments (Zoho Books Folders)</h1>

      {error && <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}
      {message && <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Attach Supporting Document or Link</CardTitle>
          <CardDescription>Zero local disk writes — stores metadata & inline encrypted payload up to 2 MB in Neon Postgres</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="grid gap-2 md:grid-cols-5">
            <Select value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="Tax & Compliance">Tax & Compliance</option>
              <option value="Vendor Bills">Vendor Bills</option>
              <option value="Contracts & NDA">Contracts & NDA</option>
              <option value="HR & KYC">HR & KYC</option>
              <option value="General">General</option>
            </Select>
            <Input value={entityType} onChange={(e) => setEntityType(e.target.value)} placeholder="Linked Module (Bill/Voucher)" />
            <Input type="file" onChange={handleFileChange} className="text-xs" />
            <Input value={externalUrl} onChange={(e) => setExternalUrl(e.target.value)} placeholder="Or External URL (optional)" />
            <Button type="submit">Upload / Index</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm">Stored Documents ({documents.length})</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {documents.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
              <div>
                <div className="font-semibold">{d.fileName}</div>
                <div className="text-muted-foreground">
                  <Badge variant="outline">{d.folder}</Badge> • {d.entityType ?? "General"} • {(d.sizeBytes / 1024).toFixed(1)} KB • {d.uploadedBy ?? "—"}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {d.dataUrl && (
                  <a href={d.dataUrl} download={d.fileName} className="rounded border px-2 py-1 text-primary hover:bg-muted">
                    Download
                  </a>
                )}
                {d.externalUrl && (
                  <a href={d.externalUrl} target="_blank" rel="noreferrer" className="rounded border px-2 py-1 text-primary hover:bg-muted">
                    Open Link
                  </a>
                )}
                <Button size="sm" variant="outline" onClick={() => handleDelete(d.id)}>Delete</Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
