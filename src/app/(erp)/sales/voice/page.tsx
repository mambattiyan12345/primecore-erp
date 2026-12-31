"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { PhoneCall, PhoneIncoming, PhoneOutgoing, Plus, Settings2 } from "lucide-react";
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

interface PbxAsset {
  id: string;
  title: string;
  contentJson?: {
    businessPhone?: string;
    recordingDisclosure?: string;
    ivrs?: Array<{ key: string; label: string; queueName: string }>;
    queues?: Array<{ name: string; agents: string; ringStrategy: string; workingHours: string }>;
  } | null;
}

interface CdrRow {
  id: string;
  subject: string;
  notes: string | null;
  createdAt: string;
  metadataJson?: {
    direction?: string;
    callerNumber?: string;
    calleeNumber?: string;
    durationSeconds?: number;
    disposition?: string;
    queueName?: string;
    agentName?: string;
  } | null;
  lead?: { leadNumber: string; name: string } | null;
  deal?: { dealNumber: string; title: string } | null;
  party?: { code: string; name: string } | null;
}

interface LookupOption {
  id: string;
  label: string;
}

export default function SalesVoicePage() {
  const [pbxConfigs, setPbxConfigs] = useState<PbxAsset[]>([]);
  const [cdrs, setCdrs] = useState<CdrRow[]>([]);
  const [leads, setLeads] = useState<LookupOption[]>([]);
  const [deals, setDeals] = useState<LookupOption[]>([]);
  const [parties, setParties] = useState<LookupOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [pbxDrawerOpen, setPbxDrawerOpen] = useState(false);
  const [cdrDrawerOpen, setCdrDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // PBX form
  const [pbxTitle, setPbxTitle] = useState("Main Sales Cloud PBX");
  const [businessPhone, setBusinessPhone] = useState("+91 44 4000 1200");
  const [ivrMenuText, setIvrMenuText] = useState("1:Enterprise Sales:Sales Queue\n2:Billing & GST:Accounts Queue\n3:Technical Support:Support Queue");
  const [queueAgents, setQueueAgents] = useState("Arjun, Priya, Karthik");

  // CDR form
  const [subject, setSubject] = useState("");
  const [direction, setDirection] = useState<"INBOUND" | "OUTBOUND">("OUTBOUND");
  const [callerNumber, setCallerNumber] = useState("+91 44 4000 1200");
  const [calleeNumber, setCalleeNumber] = useState("");
  const [durationSeconds, setDurationSeconds] = useState("180");
  const [disposition, setDisposition] = useState<"ANSWERED" | "MISSED" | "VOICEMAIL" | "BUSY">("ANSWERED");
  const [queueName, setQueueName] = useState("Sales Queue");
  const [leadId, setLeadId] = useState("");
  const [dealId, setDealId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [notes, setNotes] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/sales-ops?kind=VOICE_PBX_CONFIG");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Voice PBX workspace." });
        return;
      }
      setPbxConfigs(data.assets ?? []);
      setCdrs(data.activities ?? []);
      setLeads(
        (data.leads ?? []).map((l: { id: string; leadNumber: string; name: string }) => ({
          id: l.id,
          label: `${l.leadNumber} — ${l.name}`,
        }))
      );
      setDeals(
        (data.deals ?? []).map((d: { id: string; dealNumber: string; title: string }) => ({
          id: d.id,
          label: `${d.dealNumber} — ${d.title}`,
        }))
      );
      setParties(
        (data.parties ?? []).map((p: { id: string; code: string; name: string }) => ({
          id: p.id,
          label: `${p.code} — ${p.name}`,
        }))
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSavePbx(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const ivrs = ivrMenuText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, i) => {
          const [key, label, q] = line.split(":");
          return {
            key: (key ?? String(i + 1)).trim(),
            label: (label ?? "Sales").trim(),
            queueName: (q ?? "General Queue").trim(),
          };
        });
      const queues = ivrs.map((ivr) => ({
        name: ivr.queueName,
        agents: queueAgents,
        ringStrategy: "ROUND_ROBIN" as const,
        workingHours: "09:00-18:30 IST",
      }));

      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "VOICE_PBX_CONFIG",
          title: pbxTitle,
          businessPhone,
          ivrs,
          queues,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to save PBX configuration." });
        return;
      }
      setPbxDrawerOpen(false);
      setFeedback({ type: "success", text: `Saved Cloud PBX & IVR "${data.asset.title}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogCdr(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CALL_CDR",
          subject,
          direction,
          callerNumber,
          calleeNumber,
          durationSeconds: Number(durationSeconds) || 0,
          disposition,
          queueName,
          leadId: leadId || null,
          dealId: dealId || null,
          partyId: partyId || null,
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to log call detail record." });
        return;
      }
      setCdrDrawerOpen(false);
      setSubject("");
      setCalleeNumber("");
      setNotes("");
      setFeedback({ type: "success", text: "Logged CRM-linked Call Detail Record (CDR)." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const metrics = useMemo(() => {
    const answered = cdrs.filter((c) => c.metadataJson?.disposition === "ANSWERED").length;
    const totalSecs = cdrs.reduce((sum, c) => sum + (c.metadataJson?.durationSeconds ?? 0), 0);
    const avgSecs = cdrs.length > 0 ? Math.round(totalSecs / cdrs.length) : 0;
    return { answered, avgSecs };
  }, [cdrs]);

  const columns = useMemo<ColumnDef<CdrRow, unknown>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: "Call Time",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateTimeShort(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "direction",
        header: "Direction & Numbers",
        cell: ({ row }) => {
          const m = row.original.metadataJson ?? {};
          return (
            <div className="flex items-center gap-2">
              {m.direction === "INBOUND" ? (
                <PhoneIncoming className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <PhoneOutgoing className="h-3.5 w-3.5 text-primary" />
              )}
              <div>
                <div className="font-medium text-foreground">{row.original.subject}</div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  {m.callerNumber ?? "—"} → {m.calleeNumber ?? "—"}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        id: "linked",
        header: "CRM Record",
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted-foreground">
            {row.original.deal?.dealNumber ??
              row.original.lead?.leadNumber ??
              row.original.party?.code ??
              "—"}
          </span>
        ),
      },
      {
        id: "duration",
        header: "Duration",
        meta: { align: "right" },
        cell: ({ row }) => {
          const s = row.original.metadataJson?.durationSeconds ?? 0;
          const mins = Math.floor(s / 60);
          const rem = s % 60;
          return (
            <span className="font-mono tabular-nums">
              {mins}m {String(rem).padStart(2, "0")}s
            </span>
          );
        },
      },
      {
        id: "disposition",
        header: "Disposition",
        cell: ({ row }) => {
          const disp = row.original.metadataJson?.disposition ?? "ANSWERED";
          return (
            <Badge
              variant={statusBadgeVariant(disp === "ANSWERED" ? "COMPLETED" : "WARNING")}
              dot
            >
              {humanizeEnum(disp)}
            </Badge>
          );
        },
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Voice — Cloud PBX, IVR Queues & CRM Call Logs"
        description="Configure multi-level IVR routing queues and log CRM-linked Call Detail Records (CDR) across leads, deals, and customers."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setPbxDrawerOpen(true)}>
              <Settings2 className="h-3.5 w-3.5" />
              Configure PBX / IVR
            </Button>
            <Button size="sm" onClick={() => setCdrDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Log Call (CDR)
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
                <span>Configured PBX Lines</span>
                <PhoneCall className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {pbxConfigs.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Logged CDR Calls</span>
                <PhoneOutgoing className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {cdrs.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{metrics.answered} answered</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Avg Call Duration</span>
                <PhoneIncoming className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {Math.floor(metrics.avgSecs / 60)}m {String(metrics.avgSecs % 60).padStart(2, "0")}s
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {pbxConfigs.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {pbxConfigs.map((pbx) => (
            <Card key={pbx.id}>
              <CardContent className="space-y-2.5 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-foreground">{pbx.title}</span>
                  <Badge variant="success" dot>
                    Active PBX
                  </Badge>
                </div>
                <div className="font-mono text-xs text-primary">
                  {pbx.contentJson?.businessPhone ?? "—"}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(pbx.contentJson?.ivrs ?? []).map((ivr) => (
                    <Badge key={`${ivr.key}-${ivr.label}`} variant="outline" className="text-[11px]">
                      Press {ivr.key}: {ivr.label} → {ivr.queueName}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <DataGrid
        columns={columns}
        data={cdrs}
        loading={loading}
        searchPlaceholder="Filter call detail records by subject, number, or CRM link..."
        emptyTitle="No call logs recorded"
        emptyDescription="Configure your Cloud PBX IVR rules and record CRM-linked sales & support calls."
        emptyAction={
          <Button size="sm" onClick={() => setCdrDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Log Call (CDR)
          </Button>
        }
      />

      <SlideOver
        open={pbxDrawerOpen}
        onClose={() => setPbxDrawerOpen(false)}
        title="Configure Cloud PBX & IVR Routing"
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setPbxDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="voice-pbx-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save PBX Config"}
            </Button>
          </>
        }
      >
        <form id="voice-pbx-form" onSubmit={handleSavePbx} className="space-y-4">
          <Field label="PBX Profile Name" htmlFor="vx-title" required>
            <Input
              id="vx-title"
              required
              value={pbxTitle}
              onChange={(e) => setPbxTitle(e.target.value)}
            />
          </Field>
          <Field label="Business Hotline / DID Number" htmlFor="vx-phone" required>
            <Input
              id="vx-phone"
              required
              value={businessPhone}
              onChange={(e) => setBusinessPhone(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field
            label="IVR Rules (Key:Label:Queue per line)"
            htmlFor="vx-ivr"
            required
          >
            <Textarea
              id="vx-ivr"
              rows={4}
              required
              value={ivrMenuText}
              onChange={(e) => setIvrMenuText(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
          <Field label="Queue Agents" htmlFor="vx-agents" required>
            <Input
              id="vx-agents"
              required
              value={queueAgents}
              onChange={(e) => setQueueAgents(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={cdrDrawerOpen}
        onClose={() => setCdrDrawerOpen(false)}
        title="Log Call Detail Record (CDR)"
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCdrDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="voice-cdr-form" size="sm" disabled={submitting}>
              {submitting ? "Logging..." : "Log Call"}
            </Button>
          </>
        }
      >
        <form id="voice-cdr-form" onSubmit={handleLogCdr} className="space-y-4">
          <Field label="Call Summary / Subject" htmlFor="cdr-subj" required>
            <Input
              id="cdr-subj"
              required
              placeholder="e.g. Discovery call with Procurement Head"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Direction" htmlFor="cdr-dir">
              <Select
                id="cdr-dir"
                value={direction}
                onChange={(e) => setDirection(e.target.value as typeof direction)}
              >
                <option value="OUTBOUND">Outbound</option>
                <option value="INBOUND">Inbound</option>
              </Select>
            </Field>
            <Field label="Disposition" htmlFor="cdr-disp">
              <Select
                id="cdr-disp"
                value={disposition}
                onChange={(e) => setDisposition(e.target.value as typeof disposition)}
              >
                <option value="ANSWERED">Answered</option>
                <option value="MISSED">Missed</option>
                <option value="VOICEMAIL">Voicemail</option>
                <option value="BUSY">Busy</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Caller Number" htmlFor="cdr-from" required>
              <Input
                id="cdr-from"
                required
                value={callerNumber}
                onChange={(e) => setCallerNumber(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Callee Number" htmlFor="cdr-to" required>
              <Input
                id="cdr-to"
                required
                placeholder="+91 98..."
                value={calleeNumber}
                onChange={(e) => setCalleeNumber(e.target.value)}
                className="font-mono"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Duration (Seconds)" htmlFor="cdr-sec">
              <Input
                id="cdr-sec"
                type="number"
                min={0}
                value={durationSeconds}
                onChange={(e) => setDurationSeconds(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Queue Name" htmlFor="cdr-q">
              <Input
                id="cdr-q"
                value={queueName}
                onChange={(e) => setQueueName(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Link CRM Lead" htmlFor="cdr-lead">
            <Select id="cdr-lead" value={leadId} onChange={(e) => setLeadId(e.target.value)}>
              <option value="">None</option>
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Link CRM Deal" htmlFor="cdr-deal">
            <Select id="cdr-deal" value={dealId} onChange={(e) => setDealId(e.target.value)}>
              <option value="">None</option>
              {deals.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Link Customer Party" htmlFor="cdr-party">
            <Select id="cdr-party" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
              <option value="">None</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Call Notes" htmlFor="cdr-notes">
            <Textarea id="cdr-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
