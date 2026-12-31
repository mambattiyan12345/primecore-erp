"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  PenTool,
  Plus,
  Printer,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import {
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface RecipientRow {
  id: string;
  name: string;
  email: string;
  role: string;
  routingOrder: number;
  token: string;
  status: string;
  signedAt: string | null;
}

interface EnvelopeRow {
  id: string;
  envelopeNumber: string;
  title: string;
  sourceEntityType: string | null;
  documentSha256: string;
  signingOrder: string;
  status: string;
  completedAt: string | null;
  createdAt: string;
  documentFile?: { id: string; fileName: string } | null;
  recipients: RecipientRow[];
}

export default function FinanceSignPage() {
  const [envelopes, setEnvelopes] = useState<EnvelopeRow[]>([]);
  const [documents, setDocuments] = useState<Array<{ id: string; fileName: string; folder: string }>>([]);
  const [quotes, setQuotes] = useState<Array<{ id: string; quoteNumber: string; customer: { name: string } }>>([]);
  const [invoices, setInvoices] = useState<Array<{ id: string; invoiceNumber: string; customer: { name: string } }>>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<
    Array<{ id: string; poNumber: string; vendor: { name: string } }>
  >([]);
  const [disclosure, setDisclosure] = useState("");
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Create form state
  const [title, setTitle] = useState("");
  const [signingOrder, setSigningOrder] = useState<"SEQUENTIAL" | "PARALLEL">("SEQUENTIAL");
  const [documentFileId, setDocumentFileId] = useState("");
  const [sourceEntityType, setSourceEntityType] = useState<"" | "SalesQuote" | "SalesInvoice" | "PurchaseOrder">("");
  const [sourceEntityId, setSourceEntityId] = useState("");
  const [documentSummary, setDocumentSummary] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [sendImmediately, setSendImmediately] = useState(true);
  const [recipients, setRecipients] = useState<
    Array<{ name: string; email: string; role: "SIGNER" | "APPROVER" | "CC"; routingOrder: number }>
  >([{ name: "", email: "", role: "SIGNER", routingOrder: 1 }]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/sign");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load sign envelopes." });
        return;
      }
      setEnvelopes(data.envelopes ?? []);
      setDocuments(data.documents ?? []);
      setQuotes(data.quotes ?? []);
      setInvoices(data.invoices ?? []);
      setPurchaseOrders(data.purchaseOrders ?? []);
      setDisclosure(data.disclosure ?? "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateEnvelope(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CREATE",
          title,
          signingOrder,
          documentFileId: documentFileId || null,
          sourceEntityType: sourceEntityType || null,
          sourceEntityId: sourceEntityType ? sourceEntityId || null : null,
          documentSummary: documentSummary || null,
          expiresAt: expiresAt || null,
          sendImmediately,
          recipients,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create sign envelope." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setDocumentSummary("");
      setExpiresAt("");
      setRecipients([{ name: "", email: "", role: "SIGNER", routingOrder: 1 }]);
      setFeedback({
        type: "success",
        text: `Created envelope ${data.envelope.envelopeNumber} sealed with SHA-256 ${data.envelope.documentSha256.slice(0, 12)}...`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleTransition = useCallback(
    async (envelopeId: string, kind: "SEND" | "VOID") => {
      setFeedback(null);
      const res = await fetch("/api/suites/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, envelopeId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Envelope action failed." });
        return;
      }
      setFeedback({
        type: "success",
        text: `Envelope ${data.envelope.envelopeNumber} transitioned to ${humanizeEnum(data.envelope.status)}.`,
      });
      await load();
    },
    [load]
  );

  function copySignerLink(token: string) {
    const url = `${window.location.origin}/p/sign/${token}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 1800);
  }

  const stats = useMemo(() => {
    const completed = envelopes.filter((e) => e.status === "COMPLETED").length;
    const awaiting = envelopes.filter((e) => e.status === "SENT" || e.status === "IN_PROGRESS").length;
    const declined = envelopes.filter((e) => e.status === "DECLINED" || e.status === "VOIDED").length;
    return { completed, awaiting, declined };
  }, [envelopes]);

  const columns = useMemo<ColumnDef<EnvelopeRow, unknown>[]>(
    () => [
      {
        accessorKey: "envelopeNumber",
        header: "Envelope #",
        cell: ({ row }) => (
          <div>
            <div className="font-mono font-medium text-foreground">{row.original.envelopeNumber}</div>
            <div className="font-mono text-[10px] text-muted-foreground">
              SHA-256: {row.original.documentSha256.slice(0, 14)}…
            </div>
          </div>
        ),
      },
      {
        accessorKey: "title",
        header: "Document & Routing",
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <div className="font-medium text-foreground">{row.original.title}</div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <Badge variant="outline">{humanizeEnum(row.original.signingOrder)}</Badge>
              {row.original.documentFile && <span>{row.original.documentFile.fileName}</span>}
              {row.original.sourceEntityType && (
                <span>· {humanizeEnum(row.original.sourceEntityType)}</span>
              )}
            </div>
          </div>
        ),
      },
      {
        id: "recipients",
        header: "Recipients & Signing Links",
        cell: ({ row }) => (
          <div className="space-y-1">
            {row.original.recipients.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-mono text-[10px] text-muted-foreground">#{r.routingOrder}</span>
                <span className="font-medium text-foreground">{r.name}</span>
                <Badge variant={statusBadgeVariant(r.status)}>{humanizeEnum(r.status)}</Badge>
                {row.original.status !== "DRAFT" &&
                  row.original.status !== "VOIDED" &&
                  row.original.status !== "DECLINED" &&
                  r.status === "PENDING" && (
                    <button
                      type="button"
                      onClick={() => copySignerLink(r.token)}
                      className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-primary hover:bg-accent"
                    >
                      {copiedToken === r.token ? (
                        <Check className="h-2.5 w-2.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-2.5 w-2.5" />
                      )}
                      Sign Link
                    </button>
                  )}
              </div>
            ))}
          </div>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <Badge variant={statusBadgeVariant(row.original.status)} dot>
              {humanizeEnum(row.original.status)}
            </Badge>
            <div className="text-[10px] tabular-nums text-muted-foreground">
              {formatDateTimeShort(row.original.completedAt ?? row.original.createdAt)}
            </div>
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => {
          const env = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {env.status === "DRAFT" && (
                <Button size="xs" variant="outline" onClick={() => handleTransition(env.id, "SEND")}>
                  <Send className="h-3 w-3" />
                  Send
                </Button>
              )}
              <Link href={`/print/sign/${env.id}`}>
                <Button size="xs" variant="outline">
                  <Printer className="h-3 w-3" />
                  Certificate
                </Button>
              </Link>
              {env.status !== "COMPLETED" && env.status !== "VOIDED" && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => handleTransition(env.id, "VOID")}
                >
                  <XCircle className="h-3 w-3" />
                  Void
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [copiedToken, handleTransition]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sign — Electronic Signatures & Audit Certificates"
        description="Tamper-evident SHA-256 e-signature envelopes with sequential/parallel routing, public /p/sign portals, and printable certificates."
        badge={
          <Badge variant="default" dot>
            IT Act Sec 3A · SHA-256
          </Badge>
        }
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Sign Envelope
          </Button>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            feedback.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Envelopes</span>
                <PenTool className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {envelopes.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">SHA-256 fingerprinted</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Completed & Sealed</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {stats.completed}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Certificate ready to print</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Awaiting Signatures</span>
                <FileCheck2 className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {stats.awaiting}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Active public signer links</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Declined / Voided</span>
                <ShieldCheck className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {stats.declined}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Immutable audit trail kept</p>
            </CardContent>
          </Card>
        </div>
      )}

      {disclosure && (
        <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
          {disclosure}
        </div>
      )}

      <DataGrid
        columns={columns}
        data={envelopes}
        loading={loading}
        searchPlaceholder="Search envelopes by number, title, signer, or status..."
        emptyTitle="No signature envelopes created"
        emptyDescription="Create an e-sign envelope linked to a Quote, Invoice, Purchase Order, or uploaded document."
        emptyAction={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Sign Envelope
          </Button>
        }
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create E-Signature Envelope"
        description="Computes a tamper-evident SHA-256 digest and mints unique cryptographic signing tokens."
        size="lg"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-sign-env-form" size="sm" disabled={submitting}>
              {submitting ? "Sealing..." : "Create & Seal Envelope"}
            </Button>
          </>
        }
      >
        <form id="create-sign-env-form" onSubmit={handleCreateEnvelope} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Envelope Title" htmlFor="sign-title" required>
              <Input
                id="sign-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Master Services Agreement 2026"
                required
              />
            </Field>
            <Field label="Routing Order" htmlFor="sign-order" required>
              <Select
                id="sign-order"
                value={signingOrder}
                onChange={(e) => setSigningOrder(e.target.value as typeof signingOrder)}
              >
                <option value="SEQUENTIAL">Sequential (Order #1 -&gt; #2 -&gt; ...)</option>
                <option value="PARALLEL">Parallel (Any Signer Anytime)</option>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Linked Document Vault File (optional)" htmlFor="sign-doc">
              <Select
                id="sign-doc"
                value={documentFileId}
                onChange={(e) => setDocumentFileId(e.target.value)}
              >
                <option value="">None</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.folder} / {d.fileName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Link ERP Commercial Document (optional)" htmlFor="sign-src">
              <Select
                id="sign-src"
                value={sourceEntityType}
                onChange={(e) => {
                  setSourceEntityType(e.target.value as typeof sourceEntityType);
                  setSourceEntityId("");
                }}
              >
                <option value="">None</option>
                <option value="SalesQuote">Sales Quote</option>
                <option value="SalesInvoice">Sales Invoice</option>
                <option value="PurchaseOrder">Purchase Order</option>
              </Select>
            </Field>
          </div>

          {sourceEntityType && (
            <Field label={`Select ${humanizeEnum(sourceEntityType)}`} htmlFor="sign-src-id">
              <Select
                id="sign-src-id"
                value={sourceEntityId}
                onChange={(e) => setSourceEntityId(e.target.value)}
              >
                <option value="">Choose record...</option>
                {sourceEntityType === "SalesQuote" &&
                  quotes.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.quoteNumber} — {q.customer.name}
                    </option>
                  ))}
                {sourceEntityType === "SalesInvoice" &&
                  invoices.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.invoiceNumber} — {i.customer.name}
                    </option>
                  ))}
                {sourceEntityType === "PurchaseOrder" &&
                  purchaseOrders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.poNumber} — {p.vendor.name}
                    </option>
                  ))}
              </Select>
            </Field>
          )}

          <Field label="Document Terms / Agreement Summary" htmlFor="sign-summary">
            <Textarea
              id="sign-summary"
              value={documentSummary}
              onChange={(e) => setDocumentSummary(e.target.value)}
              placeholder="Included in the cryptographic SHA-256 fingerprint and displayed to signers..."
            />
          </Field>

          <Field label="Envelope Expiration Date (optional)" htmlFor="sign-expires">
            <Input
              id="sign-expires"
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
            />
          </Field>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Recipients</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setRecipients((prev) => [
                    ...prev,
                    { name: "", email: "", role: "SIGNER", routingOrder: prev.length + 1 },
                  ])
                }
              >
                <Plus className="h-3 w-3" />
                Add Recipient
              </Button>
            </div>

            {recipients.map((rec, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-2 rounded-md border border-border p-2.5 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-4">
                  <Field label="Name" htmlFor={`rec-name-${idx}`} required>
                    <Input
                      id={`rec-name-${idx}`}
                      value={rec.name}
                      onChange={(e) => {
                        const next = [...recipients];
                        next[idx] = { ...next[idx], name: e.target.value };
                        setRecipients(next);
                      }}
                      placeholder="Full Name"
                      required
                    />
                  </Field>
                </div>
                <div className="sm:col-span-4">
                  <Field label="Email" htmlFor={`rec-email-${idx}`} required>
                    <Input
                      id={`rec-email-${idx}`}
                      type="email"
                      value={rec.email}
                      onChange={(e) => {
                        const next = [...recipients];
                        next[idx] = { ...next[idx], email: e.target.value };
                        setRecipients(next);
                      }}
                      placeholder="signer@company.com"
                      required
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label="Role" htmlFor={`rec-role-${idx}`}>
                    <Select
                      id={`rec-role-${idx}`}
                      value={rec.role}
                      onChange={(e) => {
                        const next = [...recipients];
                        next[idx] = {
                          ...next[idx],
                          role: e.target.value as "SIGNER" | "APPROVER" | "CC",
                        };
                        setRecipients(next);
                      }}
                    >
                      <option value="SIGNER">Signer</option>
                      <option value="APPROVER">Approver</option>
                      <option value="CC">CC</option>
                    </Select>
                  </Field>
                </div>
                <div className="flex items-end gap-1 sm:col-span-2">
                  <Field label="Order" htmlFor={`rec-ord-${idx}`}>
                    <Input
                      id={`rec-ord-${idx}`}
                      type="number"
                      min={1}
                      value={rec.routingOrder}
                      onChange={(e) => {
                        const next = [...recipients];
                        next[idx] = { ...next[idx], routingOrder: Number(e.target.value) || 1 };
                        setRecipients(next);
                      }}
                      className="text-right font-mono tabular-nums"
                    />
                  </Field>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={recipients.length <= 1}
                    onClick={() => setRecipients((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove recipient"
                    className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={sendImmediately}
              onChange={(e) => setSendImmediately(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>Activate public signing links immediately (status: SENT)</span>
          </label>
        </form>
      </SlideOver>
    </div>
  );
}
