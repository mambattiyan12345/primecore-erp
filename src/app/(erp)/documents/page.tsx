"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, ExternalLink, FolderOpen, HardDrive, Plus, Trash2, Upload } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { formatDateShort } from "@/lib/ui/formatters";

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

const FOLDERS = [
  "ALL",
  "Tax & Compliance",
  "Vendor Bills",
  "Contracts & NDA",
  "HR & KYC",
  "General",
] as const;

export default function DocumentsVaultPage() {
  const [documents, setDocuments] = useState<DocRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [folderFilter, setFolderFilter] = useState<(typeof FOLDERS)[number]>("ALL");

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
    setLoading(true);
    try {
      const res = await fetch("/api/documents");
      if (res.ok) {
        const data = await res.json();
        setDocuments(data.documents ?? []);
      }
    } finally {
      setLoading(false);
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
    setSubmitting(true);
    try {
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
      setUploadOpen(false);
      setMessage("Document indexed securely in database vault.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    await fetch(`/api/documents?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await load();
  }

  const filteredDocs = useMemo(() => {
    if (folderFilter === "ALL") return documents;
    return documents.filter((d) => d.folder === folderFilter);
  }, [documents, folderFilter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: documents.length };
    for (const d of documents) {
      map[d.folder] = (map[d.folder] ?? 0) + 1;
    }
    return map;
  }, [documents]);

  const totalSizeKb = useMemo(
    () => documents.reduce((sum, d) => sum + (d.sizeBytes || 0), 0) / 1024,
    [documents]
  );

  const columns: ColumnDef<DocRow>[] = [
    {
      accessorKey: "fileName",
      header: "Document",
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.fileName}</div>
          <div className="text-[11px] text-muted-foreground">
            {row.original.uploadedBy ?? "System"} · {formatDateShort(row.original.createdAt)}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "folder",
      header: "Folder",
      cell: ({ row }) => <Badge variant="outline">{row.original.folder}</Badge>,
    },
    {
      accessorKey: "entityType",
      header: "Linked Module",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">{row.original.entityType ?? "General"}</span>
      ),
    },
    {
      accessorKey: "sizeBytes",
      header: "Size",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {row.original.sizeBytes > 0 ? `${(row.original.sizeBytes / 1024).toFixed(1)} KB` : "Link"}
        </span>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="flex items-center justify-end gap-1.5">
            {d.dataUrl && (
              <a
                href={d.dataUrl}
                download={d.fileName}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Download className="h-3 w-3" />
                Download
              </a>
            )}
            {d.externalUrl && (
              <a
                href={d.externalUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <ExternalLink className="h-3 w-3" />
                Open
              </a>
            )}
            <Button
              size="xs"
              variant="ghost"
              aria-label={`Delete ${d.fileName}`}
              onClick={() => handleDelete(d.id)}
            >
              <Trash2 className="h-3.5 w-3.5 text-destructive" />
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Document Vault"
        description="Structured folders for compliance records, vendor bills, contracts, and KYC attachments stored securely without local disk writes."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {documents.length} files
            </Badge>
          ) : null
        }
        actions={
          <Button type="button" size="sm" onClick={() => setUploadOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Upload Document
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

      {loading ? (
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Stored Files</CardTitle>
              <FolderOpen className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {documents.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Indexed across vault folders</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Inline Vault Size</CardTitle>
              <HardDrive className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {totalSizeKb.toFixed(1)} KB
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">2 MB max inline per file</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Active Folders</CardTitle>
              <Upload className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {Object.keys(counts).length - 1}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Categories containing records</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {FOLDERS.map((f) => {
          const active = folderFilter === f;
          const count = counts[f] ?? 0;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFolderFilter(f)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{f === "ALL" ? "All Folders" : f}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                    : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <DataGrid
        columns={columns}
        data={filteredDocs}
        loading={loading}
        searchPlaceholder="Search documents by name, folder, or module..."
        emptyTitle="No documents in this folder"
        emptyDescription="Upload a file up to 2 MB inline or index an external document link."
        emptyAction={
          <Button size="sm" onClick={() => setUploadOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Upload Document
          </Button>
        }
      />

      <SlideOver
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Attach Supporting Document or Link"
        description="Stores metadata and encrypted inline payloads up to 2 MB in the database."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="upload-doc-form" size="sm" disabled={submitting}>
              {submitting ? "Uploading..." : "Upload / Index"}
            </Button>
          </>
        }
      >
        <form id="upload-doc-form" onSubmit={handleSave} className="space-y-4">
          <Field label="Folder" htmlFor="doc-folder" required>
            <Select id="doc-folder" value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="Tax & Compliance">Tax &amp; Compliance</option>
              <option value="Vendor Bills">Vendor Bills</option>
              <option value="Contracts & NDA">Contracts &amp; NDA</option>
              <option value="HR & KYC">HR &amp; KYC</option>
              <option value="General">General</option>
            </Select>
          </Field>

          <Field label="Linked Module" htmlFor="doc-entity" hint="e.g. Voucher, Bill, Invoice">
            <Input
              id="doc-entity"
              value={entityType}
              onChange={(e) => setEntityType(e.target.value)}
            />
          </Field>

          <Field label="Upload File (max 2 MB)" htmlFor="doc-file">
            <label
              htmlFor="doc-file"
              className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{fileName || "Choose a file to attach"}</span>
              <input id="doc-file" type="file" onChange={handleFileChange} className="sr-only" />
            </label>
          </Field>

          <Field label="Or External URL" htmlFor="doc-url" hint="Optional link for files over 2 MB">
            <Input
              id="doc-url"
              type="url"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              placeholder="https://..."
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
