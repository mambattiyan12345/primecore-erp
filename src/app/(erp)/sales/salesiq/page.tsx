"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Check,
  Code2,
  Copy,
  MessageCircle,
  Plus,
  Settings2,
  UserPlus,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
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

interface WidgetAsset {
  id: string;
  slug: string;
  title: string;
  contentJson?: {
    brandName?: string;
    greetingMessage?: string;
    routingQueue?: string;
    offlineEmail?: string | null;
    autoTriggerSeconds?: number;
  } | null;
}

interface ChatSessionRow {
  id: string;
  subject: string;
  notes: string | null;
  status: string;
  leadId: string | null;
  createdAt: string;
  metadataJson?: {
    visitorName?: string;
    visitorEmail?: string | null;
    companyName?: string | null;
    pageUrl?: string;
    intentScore?: number;
    convertedLeadNumber?: string;
  } | null;
}

export default function SalesIqPage() {
  const [widgets, setWidgets] = useState<WidgetAsset[]>([]);
  const [sessions, setSessions] = useState<ChatSessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [widgetDrawerOpen, setWidgetDrawerOpen] = useState(false);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Widget form
  const [wTitle, setWTitle] = useState("Primary Website Sales Chat");
  const [brandName, setBrandName] = useState("PrimeCore Desk");
  const [greeting, setGreeting] = useState("Hi there! Ask us anything about pricing, GST compliance, or onboarding.");
  const [routingQueue, setRoutingQueue] = useState("Inbound Sales");
  const [offlineEmail, setOfflineEmail] = useState("");

  // Visitor session form
  const [visitorName, setVisitorName] = useState("");
  const [visitorEmail, setVisitorEmail] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [pageUrl, setPageUrl] = useState("/pricing");
  const [intentScore, setIntentScore] = useState("78");
  const [transcript, setTranscript] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/sales-ops?kind=SALESIQ_WIDGET");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load SalesIQ workspace." });
        return;
      }
      setWidgets(data.assets ?? []);
      setSessions(data.activities ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSaveWidget(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SALESIQ_WIDGET",
          title: wTitle,
          brandName,
          greetingMessage: greeting,
          routingQueue,
          offlineEmail: offlineEmail.trim() || "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to save chat widget." });
        return;
      }
      setWidgetDrawerOpen(false);
      setFeedback({ type: "success", text: `Published SalesIQ chat widget "${data.asset.title}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogChat(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CHAT_SESSION",
          visitorName,
          visitorEmail: visitorEmail.trim() || "",
          companyName,
          pageUrl,
          intentScore: Number(intentScore) || 50,
          transcript,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to log chat session." });
        return;
      }
      setChatDrawerOpen(false);
      setVisitorName("");
      setVisitorEmail("");
      setCompanyName("");
      setTranscript("");
      setFeedback({ type: "success", text: "Recorded live visitor chat transcript." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleConvertChat = useCallback(
    async (row: ChatSessionRow) => {
      setFeedback(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/sales-ops", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "CONVERT_CHAT_TO_LEAD", activityId: row.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to convert chat to CRM lead." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Converted chat session into CRM Lead ${data.lead.leadNumber}.`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  function buildSafeEmbedSnippet(widget: WidgetAsset): string {
    const escapeAttr = (val: string) =>
      val.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const safeSlug = escapeAttr(widget.slug);
    const safeQueue = escapeAttr(widget.contentJson?.routingQueue ?? "Sales");
    return `<!-- PrimeCore SalesIQ Widget (${safeSlug}) -->\n<script defer src="https://cdn.primecore.erp/salesiq-widget.js" data-widget="${safeSlug}" data-queue="${safeQueue}"></script>`;
  }

  function copySnippet(widget: WidgetAsset) {
    navigator.clipboard?.writeText(buildSafeEmbedSnippet(widget)).catch(() => {});
    setCopiedId(widget.id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  const columns = useMemo<ColumnDef<ChatSessionRow, unknown>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: "Started",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateTimeShort(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "visitor",
        header: "Website Visitor",
        accessorFn: (r) => `${r.metadataJson?.visitorName ?? r.subject} ${r.metadataJson?.visitorEmail ?? ""}`,
        cell: ({ row }) => {
          const m = row.original.metadataJson ?? {};
          return (
            <div>
              <div className="font-medium text-foreground">{m.visitorName ?? row.original.subject}</div>
              <div className="text-[11px] text-muted-foreground">
                {m.companyName ? `${m.companyName} · ` : ""}
                {m.visitorEmail ?? "Anonymous"} · <span className="font-mono">{m.pageUrl ?? "/"}</span>
              </div>
            </div>
          );
        },
      },
      {
        id: "intent",
        header: "Intent",
        meta: { align: "right" },
        cell: ({ row }) => {
          const score = row.original.metadataJson?.intentScore ?? 0;
          return (
            <Badge
              variant={score >= 70 ? "success" : score >= 40 ? "warning" : "secondary"}
              className="font-mono tabular-nums"
            >
              {score} / 100
            </Badge>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.status)} dot>
            {humanizeEnum(row.original.status)}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.leadId ? (
            <Badge variant="success" className="font-mono text-[10px]">
              {row.original.metadataJson?.convertedLeadNumber ?? "Lead Created"}
            </Badge>
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={submitting}
              onClick={() => handleConvertChat(row.original)}
            >
              <UserPlus className="h-3 w-3" />
              Convert → Lead
            </Button>
          ),
      },
    ],
    [handleConvertChat, submitting]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="SalesIQ — Website Live Chat & Visitor Intent"
        description="Configure safe website chat widgets, track high-intent visitors, and convert live transcripts into qualified CRM Leads in 1 click."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setWidgetDrawerOpen(true)}>
              <Settings2 className="h-3.5 w-3.5" />
              New Chat Widget
            </Button>
            <Button size="sm" onClick={() => setChatDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Log Visitor Chat
            </Button>
          </>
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Chat Widgets</span>
                <Code2 className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {widgets.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Visitor Sessions</span>
                <MessageCircle className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {sessions.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Converted to CRM Leads</span>
                <UserPlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {sessions.filter((s) => Boolean(s.leadId)).length}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {widgets.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {widgets.map((widget) => (
            <Card key={widget.id}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-foreground">{widget.title}</div>
                    <div className="text-xs text-muted-foreground">
                      Queue: {widget.contentJson?.routingQueue ?? "Sales"} ·{" "}
                      {widget.contentJson?.brandName ?? "PrimeCore"}
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => copySnippet(widget)}
                  >
                    {copiedId === widget.id ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedId === widget.id ? "Copied" : "Copy Embed"}
                  </Button>
                </div>
                <pre className="erp-scroll overflow-x-auto rounded-md border border-border bg-muted/50 p-2.5 font-mono text-[11px] text-foreground">
                  <code>{buildSafeEmbedSnippet(widget)}</code>
                </pre>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <DataGrid
        columns={columns}
        data={sessions}
        loading={loading}
        searchPlaceholder="Filter chat sessions by visitor, email, page URL, or status..."
        emptyTitle="No visitor chat sessions logged"
        emptyDescription="Configure a SalesIQ widget and capture live website visitor conversations for 1-click CRM lead conversion."
        emptyAction={
          <Button size="sm" onClick={() => setChatDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Log Visitor Chat
          </Button>
        }
      />

      <SlideOver
        open={widgetDrawerOpen}
        onClose={() => setWidgetDrawerOpen(false)}
        title="Configure SalesIQ Chat Widget"
        description="Produces an escaped, safe embed snippet preview for your external marketing site."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setWidgetDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="siq-widget-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Widget"}
            </Button>
          </>
        }
      >
        <form id="siq-widget-form" onSubmit={handleSaveWidget} className="space-y-4">
          <Field label="Widget Name" htmlFor="siq-title" required>
            <Input id="siq-title" required value={wTitle} onChange={(e) => setWTitle(e.target.value)} />
          </Field>
          <Field label="Displayed Brand Name" htmlFor="siq-brand" required>
            <Input id="siq-brand" required value={brandName} onChange={(e) => setBrandName(e.target.value)} />
          </Field>
          <Field label="Routing Queue" htmlFor="siq-queue" required>
            <Input id="siq-queue" required value={routingQueue} onChange={(e) => setRoutingQueue(e.target.value)} />
          </Field>
          <Field label="Offline Escalation Email" htmlFor="siq-email">
            <Input id="siq-email" type="email" value={offlineEmail} onChange={(e) => setOfflineEmail(e.target.value)} />
          </Field>
          <Field label="Greeting Message" htmlFor="siq-greet" required>
            <Textarea id="siq-greet" rows={3} required value={greeting} onChange={(e) => setGreeting(e.target.value)} />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={chatDrawerOpen}
        onClose={() => setChatDrawerOpen(false)}
        title="Log Live Visitor Chat Session"
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setChatDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="siq-chat-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Record Session"}
            </Button>
          </>
        }
      >
        <form id="siq-chat-form" onSubmit={handleLogChat} className="space-y-4">
          <Field label="Visitor Name" htmlFor="siq-vname" required>
            <Input id="siq-vname" required value={visitorName} onChange={(e) => setVisitorName(e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Visitor Email" htmlFor="siq-vemail">
              <Input id="siq-vemail" type="email" value={visitorEmail} onChange={(e) => setVisitorEmail(e.target.value)} />
            </Field>
            <Field label="Company" htmlFor="siq-vco">
              <Input id="siq-vco" value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Landing Page URL" htmlFor="siq-vpage">
              <Input id="siq-vpage" value={pageUrl} onChange={(e) => setPageUrl(e.target.value)} className="font-mono" />
            </Field>
            <Field label="Intent Score (0–100)" htmlFor="siq-vint">
              <Input
                id="siq-vint"
                type="number"
                min={0}
                max={100}
                value={intentScore}
                onChange={(e) => setIntentScore(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field label="Chat Transcript" htmlFor="siq-vtrans" required>
            <Textarea
              id="siq-vtrans"
              rows={4}
              required
              placeholder="Visitor asked about multi-branch GST invoicing and 50 user seats..."
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
