"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  ArrowRightLeft,
  CheckCircle2,
  FileText,
  Kanban,
  Plus,
  Receipt,
  Sparkles,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  formatPercent,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface PipelineRow {
  id: string;
  name: string;
  teamType: string;
  stagesJson: string[];
  isDefault: boolean;
}

interface LeadRow {
  id: string;
  leadNumber: string;
  name: string;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  source: string;
  status: string;
  score: number;
  estimatedValue: string;
  currencyCode: string;
  ownerName: string | null;
  notes: string | null;
  convertedPartyId: string | null;
  convertedParty?: { id: string; code: string; name: string } | null;
  createdAt: string;
}

interface DealRow {
  id: string;
  dealNumber: string;
  pipelineId: string;
  title: string;
  stage: string;
  amount: string;
  currencyCode: string;
  probabilityPct: string;
  expectedCloseDate: string | null;
  status: string;
  ownerName: string | null;
  partyId: string | null;
  salesQuoteId: string | null;
  salesInvoiceId: string | null;
  pipeline: { id: string; name: string; teamType: string; stagesJson: string[] };
  party?: { id: string; code: string; name: string } | null;
  salesQuote?: { id: string; quoteNumber: string; grandTotal: string } | null;
  salesInvoice?: { id: string; invoiceNumber: string; grandTotal: string } | null;
}

interface ActivityRow {
  id: string;
  activityType: string;
  subject: string;
  notes: string | null;
  status: string;
  dueAt: string | null;
  createdAt: string;
  lead?: { id: string; leadNumber: string; name: string } | null;
  deal?: { id: string; dealNumber: string; title: string } | null;
  party?: { id: string; code: string; name: string } | null;
}

interface PartyOption {
  id: string;
  code: string;
  name: string;
}

export default function SalesCrmPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [pipelines, setPipelines] = useState<PipelineRow[]>([]);
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [deals, setDeals] = useState<DealRow[]>([]);
  const [activities, setActivities] = useState<ActivityRow[]>([]);
  const [parties, setParties] = useState<PartyOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"LEADS" | "DEALS" | "ACTIVITIES">("LEADS");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Lead Drawer state
  const [leadDrawerOpen, setLeadDrawerOpen] = useState(false);
  const [leadName, setLeadName] = useState("");
  const [leadCompany, setLeadCompany] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [leadSource, setLeadSource] = useState("INBOUND");
  const [leadEstValue, setLeadEstValue] = useState("50000");
  const [leadOwner, setLeadOwner] = useState("");
  const [leadNotes, setLeadNotes] = useState("");

  // Deal Drawer state
  const [dealDrawerOpen, setDealDrawerOpen] = useState(false);
  const [dealPipelineId, setDealPipelineId] = useState("");
  const [dealTitle, setDealTitle] = useState("");
  const [dealAmount, setDealAmount] = useState("75000");
  const [dealProb, setDealProb] = useState("40");
  const [dealCloseDate, setDealCloseDate] = useState("");
  const [dealPartyId, setDealPartyId] = useState("");
  const [dealOwner, setDealOwner] = useState("");

  // Activity Drawer state
  const [activityDrawerOpen, setActivityDrawerOpen] = useState(false);
  const [actType, setActType] = useState<"NOTE" | "TASK" | "EMAIL" | "MEETING">("TASK");
  const [actSubject, setActSubject] = useState("");
  const [actNotes, setActNotes] = useState("");
  const [actDueAt, setActDueAt] = useState("");
  const [actLeadId, setActLeadId] = useState("");
  const [actDealId, setActDealId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/crm");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load CRM workspace." });
        return;
      }
      const nextPipelines: PipelineRow[] = data.pipelines ?? [];
      setPipelines(nextPipelines);
      setLeads(data.leads ?? []);
      setDeals(data.deals ?? []);
      setActivities(data.activities ?? []);
      setParties(data.parties ?? []);
      setDealPipelineId((prev) => prev || nextPipelines[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const metrics = useMemo(() => {
    let openPipeline = new Decimal(0);
    let weightedForecast = new Decimal(0);
    let wonValue = new Decimal(0);
    for (const deal of deals) {
      const amt = new Decimal(deal.amount || "0");
      const prob = new Decimal(deal.probabilityPct || "0");
      if (deal.status === "WON") {
        wonValue = wonValue.plus(amt);
      } else if (deal.status === "OPEN") {
        openPipeline = openPipeline.plus(amt);
        weightedForecast = weightedForecast.plus(amt.times(prob).dividedBy(100));
      }
    }
    const qualifiedLeads = leads.filter(
      (l) => l.status === "QUALIFIED" || l.status === "CONVERTED"
    ).length;
    return {
      openPipeline: openPipeline.toDecimalPlaces(2).toFixed(2),
      weightedForecast: weightedForecast.toDecimalPlaces(2).toFixed(2),
      wonValue: wonValue.toDecimalPlaces(2).toFixed(2),
      qualifiedLeads,
    };
  }, [deals, leads]);

  async function handleCreateLead(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "LEAD",
          name: leadName,
          companyName: leadCompany || null,
          email: leadEmail || null,
          phone: leadPhone || null,
          source: leadSource,
          estimatedValue: leadEstValue || "0",
          currencyCode,
          ownerName: leadOwner || null,
          notes: leadNotes || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create lead." });
        return;
      }
      setLeadDrawerOpen(false);
      setLeadName("");
      setLeadCompany("");
      setLeadEmail("");
      setLeadPhone("");
      setLeadNotes("");
      setFeedback({
        type: "success",
        text: `Created lead ${data.lead.leadNumber} (Deterministic Score: ${data.lead.score}/100).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateDeal(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "DEAL",
          pipelineId: dealPipelineId,
          title: dealTitle,
          amount: dealAmount || "0",
          currencyCode,
          probabilityPct: dealProb || "25",
          expectedCloseDate: dealCloseDate || null,
          partyId: dealPartyId || null,
          ownerName: dealOwner || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create deal." });
        return;
      }
      setDealDrawerOpen(false);
      setDealTitle("");
      setFeedback({ type: "success", text: `Created deal ${data.deal.dealNumber}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateActivity(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ACTIVITY",
          activityType: actType,
          subject: actSubject,
          notes: actNotes || null,
          dueAt: actDueAt || null,
          leadId: actLeadId || null,
          dealId: actDealId || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to log activity." });
        return;
      }
      setActivityDrawerOpen(false);
      setActSubject("");
      setActNotes("");
      setFeedback({ type: "success", text: "CRM activity logged." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleLeadStatus = useCallback(
    async (lead: LeadRow, nextStatus: string) => {
      setFeedback(null);
      const res = await fetch("/api/suites/crm", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "LEAD", leadId: lead.id, status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to update lead status." });
        return;
      }
      setFeedback({
        type: "success",
        text: `${lead.leadNumber} moved to ${humanizeEnum(nextStatus)} (Score ${data.lead.score}/100).`,
      });
      await load();
    },
    [load]
  );

  const handleConvertLead = useCallback(
    async (lead: LeadRow) => {
      setFeedback(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/crm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "CONVERT_LEAD",
            leadId: lead.id,
            createDeal: true,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to convert lead." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Converted ${lead.leadNumber} → Customer ${data.party.code}${data.deal ? ` & Deal ${data.deal.dealNumber}` : ""}.`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const handleConvertDeal = useCallback(
    async (deal: DealRow, targetType: "QUOTE" | "INVOICE") => {
      setFeedback(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/crm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "CONVERT_DEAL",
            dealId: deal.id,
            targetType,
            taxRatePct: "18",
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({
            type: "error",
            text: data.error ?? `Failed to convert deal to ${targetType.toLowerCase()}.`,
          });
          return;
        }
        setFeedback({
          type: "success",
          text:
            targetType === "INVOICE"
              ? `Deal ${deal.dealNumber} marked WON & posted Sales Invoice ${data.invoice.invoiceNumber}.`
              : `Created Sales Quote ${data.quote.quoteNumber} from ${deal.dealNumber}.`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const handleCompleteActivity = useCallback(
    async (act: ActivityRow) => {
      const res = await fetch("/api/suites/crm", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "ACTIVITY", activityId: act.id, status: "COMPLETED" }),
      });
      if (res.ok) {
        await load();
      } else {
        const d = await res.json().catch(() => ({}));
        setFeedback({ type: "error", text: d.error ?? "Failed to update activity." });
      }
    },
    [load]
  );

  const leadColumns = useMemo<ColumnDef<LeadRow, unknown>[]>(
    () => [
      {
        accessorKey: "leadNumber",
        header: "Lead #",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">{row.original.leadNumber}</span>
        ),
      },
      {
        accessorKey: "name",
        header: "Prospect & Company",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.name}</div>
            <div className="text-[11px] text-muted-foreground">
              {row.original.companyName ?? "Individual"}
              {row.original.email ? ` · ${row.original.email}` : ""}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "source",
        header: "Source",
        cell: ({ row }) => <Badge variant="outline">{humanizeEnum(row.original.source)}</Badge>,
      },
      {
        accessorKey: "score",
        header: "Score",
        meta: { align: "right" },
        cell: ({ row }) => (
          <Badge
            variant={
              row.original.score >= 70
                ? "success"
                : row.original.score >= 40
                ? "warning"
                : "secondary"
            }
            className="font-mono tabular-nums"
          >
            {row.original.score} / 100
          </Badge>
        ),
      },
      {
        accessorKey: "estimatedValue",
        header: "Est. Value",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.estimatedValue, row.original.currencyCode || currencyCode)}
          </span>
        ),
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
        cell: ({ row }) => {
          const lead = row.original;
          if (lead.convertedPartyId) {
            return (
              <Badge variant="success" className="font-mono text-[10px]">
                {lead.convertedParty?.code ?? "Converted"}
              </Badge>
            );
          }
          return (
            <div className="flex items-center justify-end gap-1.5">
              {lead.status === "NEW" && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => handleLeadStatus(lead, "QUALIFIED")}
                >
                  Qualify
                </Button>
              )}
              {lead.status !== "DISQUALIFIED" && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => handleConvertLead(lead)}
                >
                  <ArrowRightLeft className="h-3 w-3" />
                  Convert → Customer
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [currencyCode, handleConvertLead, handleLeadStatus, submitting]
  );

  const dealColumns = useMemo<ColumnDef<DealRow, unknown>[]>(
    () => [
      {
        accessorKey: "dealNumber",
        header: "Deal #",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">{row.original.dealNumber}</span>
        ),
      },
      {
        accessorKey: "title",
        header: "Opportunity",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.title}</div>
            <div className="text-[11px] text-muted-foreground">
              {row.original.pipeline.name}
              {row.original.party ? ` · ${row.original.party.name}` : ""}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "stage",
        header: "Stage",
        cell: ({ row }) => <Badge variant="outline">{humanizeEnum(row.original.stage)}</Badge>,
      },
      {
        accessorKey: "amount",
        header: "Value",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.amount, row.original.currencyCode || currencyCode)}
          </span>
        ),
      },
      {
        id: "weighted",
        header: "Weighted",
        meta: { align: "right" },
        cell: ({ row }) => {
          const weighted = new Decimal(row.original.amount || "0")
            .times(new Decimal(row.original.probabilityPct || "0"))
            .dividedBy(100)
            .toDecimalPlaces(2)
            .toFixed(2);
          return (
            <div className="text-right">
              <div className="font-mono text-xs tabular-nums">
                {formatCurrency(weighted, row.original.currencyCode || currencyCode)}
              </div>
              <div className="font-mono text-[10px] tabular-nums text-muted-foreground">
                {formatPercent(row.original.probabilityPct)}
              </div>
            </div>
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
        cell: ({ row }) => {
          const deal = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              {deal.salesQuote ? (
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {deal.salesQuote.quoteNumber}
                </Badge>
              ) : deal.status !== "LOST" ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => handleConvertDeal(deal, "QUOTE")}
                >
                  <FileText className="h-3 w-3" />
                  Quote
                </Button>
              ) : null}
              {deal.salesInvoice ? (
                <Badge variant="success" className="font-mono text-[10px]">
                  {deal.salesInvoice.invoiceNumber}
                </Badge>
              ) : deal.status !== "LOST" ? (
                <Button
                  size="xs"
                  disabled={submitting}
                  onClick={() => handleConvertDeal(deal, "INVOICE")}
                >
                  <Receipt className="h-3 w-3" />
                  Invoice
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [currencyCode, handleConvertDeal, submitting]
  );

  const activityColumns = useMemo<ColumnDef<ActivityRow, unknown>[]>(
    () => [
      {
        accessorKey: "activityType",
        header: "Type",
        cell: ({ row }) => (
          <Badge variant="outline">{humanizeEnum(row.original.activityType)}</Badge>
        ),
      },
      {
        accessorKey: "subject",
        header: "Activity & Context",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.subject}</div>
            {row.original.notes && (
              <div className="line-clamp-1 text-[11px] text-muted-foreground">
                {row.original.notes}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "linked",
        header: "Linked Record",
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
        accessorKey: "dueAt",
        header: "Due / Logged",
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">
            {formatDateShort(row.original.dueAt ?? row.original.createdAt)}
          </span>
        ),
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
          row.original.status === "OPEN" ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => handleCompleteActivity(row.original)}
            >
              <CheckCircle2 className="h-3 w-3" />
              Complete
            </Button>
          ) : null,
      },
    ],
    [handleCompleteActivity]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="CRM — Leads, Deals & Revenue Forecast"
        description="Deterministic lead scoring, weighted revenue pipelines, and 1-click ERP conversion to Customer Party, Sales Quote, and Sales Invoice."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setActivityDrawerOpen(true)}>
              <Activity className="h-3.5 w-3.5" />
              Log Activity
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDealDrawerOpen(true)}>
              <Kanban className="h-3.5 w-3.5" />
              New Deal
            </Button>
            <Button size="sm" onClick={() => setLeadDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Lead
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
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Leads</span>
                <Users className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {leads.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {metrics.qualifiedLeads} qualified / converted
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Open Pipeline</span>
                <Target className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(metrics.openPipeline, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {deals.filter((d) => d.status === "OPEN").length} active opportunities
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Weighted Forecast</span>
                <Sparkles className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-primary">
                {formatCurrency(metrics.weightedForecast, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Probability-adjusted pipeline
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Closed Won Revenue</span>
                <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(metrics.wonValue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Directly billable to ERP GL
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "LEADS", label: "Leads & Scoring", count: leads.length },
            { id: "DEALS", label: "Deals & Conversions", count: deals.length },
            { id: "ACTIVITIES", label: "Activities & Timeline", count: activities.length },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{tab.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "LEADS" && (
        <DataGrid
          columns={leadColumns}
          data={leads}
          loading={loading}
          searchPlaceholder="Filter leads by number, name, company, source, or status..."
          emptyTitle="No CRM leads yet"
          emptyDescription="Capture inbound prospects and convert qualified leads directly into ERP customers and deals."
          emptyAction={
            <Button size="sm" onClick={() => setLeadDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Lead
            </Button>
          }
        />
      )}

      {activeTab === "DEALS" && (
        <DataGrid
          columns={dealColumns}
          data={deals}
          loading={loading}
          searchPlaceholder="Filter deals by number, title, pipeline, stage, or status..."
          emptyTitle="No active CRM deals"
          emptyDescription="Convert a lead or create an opportunity to track weighted revenue and post Quotes or Invoices in 1 click."
          emptyAction={
            <Button size="sm" onClick={() => setDealDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Deal
            </Button>
          }
        />
      )}

      {activeTab === "ACTIVITIES" && (
        <DataGrid
          columns={activityColumns}
          data={activities}
          loading={loading}
          searchPlaceholder="Filter tasks, calls, meetings, notes, and chat transcripts..."
          emptyTitle="No CRM activities recorded"
          emptyDescription="Log follow-up tasks, emails, meetings, or calls linked to leads and deals."
          emptyAction={
            <Button size="sm" onClick={() => setActivityDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Log Activity
            </Button>
          }
        />
      )}

      {/* New Lead SlideOver */}
      <SlideOver
        open={leadDrawerOpen}
        onClose={() => setLeadDrawerOpen(false)}
        title="Capture CRM Lead"
        description="Lead score (0–100) is computed deterministically from contact completeness, source quality, and deal value."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setLeadDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="crm-lead-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Create Lead"}
            </Button>
          </>
        }
      >
        <form id="crm-lead-form" onSubmit={handleCreateLead} className="space-y-4">
          <Field label="Contact Name" htmlFor="crm-lead-name" required>
            <Input
              id="crm-lead-name"
              required
              placeholder="e.g. Rohan Deshmukh"
              value={leadName}
              onChange={(e) => setLeadName(e.target.value)}
            />
          </Field>
          <Field label="Company Name" htmlFor="crm-lead-company">
            <Input
              id="crm-lead-company"
              placeholder="e.g. Apex Precision Tools Pvt Ltd"
              value={leadCompany}
              onChange={(e) => setLeadCompany(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Email" htmlFor="crm-lead-email">
              <Input
                id="crm-lead-email"
                type="email"
                placeholder="rohan@apex.in"
                value={leadEmail}
                onChange={(e) => setLeadEmail(e.target.value)}
              />
            </Field>
            <Field label="Phone" htmlFor="crm-lead-phone">
              <Input
                id="crm-lead-phone"
                placeholder="+91 98200 11223"
                value={leadPhone}
                onChange={(e) => setLeadPhone(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Lead Source" htmlFor="crm-lead-source">
              <Select
                id="crm-lead-source"
                value={leadSource}
                onChange={(e) => setLeadSource(e.target.value)}
              >
                <option value="REFERRAL">Referral</option>
                <option value="PARTNER">Partner</option>
                <option value="INBOUND">Inbound Web</option>
                <option value="FORM">Intake Form</option>
                <option value="BOOKING">Booking Page</option>
                <option value="SALESIQ">SalesIQ Chat</option>
                <option value="DIRECT">Direct Outbound</option>
              </Select>
            </Field>
            <Field label={`Est. Value (${currencyCode})`} htmlFor="crm-lead-val">
              <Input
                id="crm-lead-val"
                value={leadEstValue}
                onChange={(e) => setLeadEstValue(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field label="Owner" htmlFor="crm-lead-owner">
            <Input
              id="crm-lead-owner"
              placeholder="Account Executive name"
              value={leadOwner}
              onChange={(e) => setLeadOwner(e.target.value)}
            />
          </Field>
          <Field label="Notes" htmlFor="crm-lead-notes">
            <Textarea
              id="crm-lead-notes"
              rows={3}
              placeholder="Requirements, timeline, or budget signals..."
              value={leadNotes}
              onChange={(e) => setLeadNotes(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      {/* New Deal SlideOver */}
      <SlideOver
        open={dealDrawerOpen}
        onClose={() => setDealDrawerOpen(false)}
        title="Create CRM Deal"
        description="Track opportunity probability and convert directly into an ERP Sales Quote or Tax Invoice."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDealDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="crm-deal-form" size="sm" disabled={submitting || !dealPipelineId}>
              {submitting ? "Saving..." : "Create Deal"}
            </Button>
          </>
        }
      >
        <form id="crm-deal-form" onSubmit={handleCreateDeal} className="space-y-4">
          <Field label="Pipeline" htmlFor="crm-deal-pipeline" required>
            <Select
              id="crm-deal-pipeline"
              value={dealPipelineId}
              onChange={(e) => setDealPipelineId(e.target.value)}
              required
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({humanizeEnum(p.teamType)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Deal Title" htmlFor="crm-deal-title" required>
            <Input
              id="crm-deal-title"
              required
              placeholder="e.g. Annual ERP Implementation"
              value={dealTitle}
              onChange={(e) => setDealTitle(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={`Amount (${currencyCode})`} htmlFor="crm-deal-amount" required>
              <Input
                id="crm-deal-amount"
                required
                value={dealAmount}
                onChange={(e) => setDealAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Win Probability (%)" htmlFor="crm-deal-prob" required>
              <Input
                id="crm-deal-prob"
                type="number"
                min={0}
                max={100}
                value={dealProb}
                onChange={(e) => setDealProb(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field label="Customer Party (Optional)" htmlFor="crm-deal-party">
            <Select
              id="crm-deal-party"
              value={dealPartyId}
              onChange={(e) => setDealPartyId(e.target.value)}
            >
              <option value="">Auto-create on conversion</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Expected Close Date" htmlFor="crm-deal-close">
              <Input
                id="crm-deal-close"
                type="date"
                value={dealCloseDate}
                onChange={(e) => setDealCloseDate(e.target.value)}
              />
            </Field>
            <Field label="Deal Owner" htmlFor="crm-deal-owner">
              <Input
                id="crm-deal-owner"
                placeholder="Owner name"
                value={dealOwner}
                onChange={(e) => setDealOwner(e.target.value)}
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      {/* Log Activity SlideOver */}
      <SlideOver
        open={activityDrawerOpen}
        onClose={() => setActivityDrawerOpen(false)}
        title="Log CRM Activity"
        description="Attach a follow-up task, note, meeting, or email to a Lead or Deal."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setActivityDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="crm-act-form" size="sm" disabled={submitting}>
              {submitting ? "Logging..." : "Log Activity"}
            </Button>
          </>
        }
      >
        <form id="crm-act-form" onSubmit={handleCreateActivity} className="space-y-4">
          <Field label="Activity Type" htmlFor="crm-act-type" required>
            <Select
              id="crm-act-type"
              value={actType}
              onChange={(e) => setActType(e.target.value as typeof actType)}
            >
              <option value="TASK">Task</option>
              <option value="NOTE">Note</option>
              <option value="EMAIL">Email</option>
              <option value="MEETING">Meeting</option>
            </Select>
          </Field>
          <Field label="Subject" htmlFor="crm-act-subj" required>
            <Input
              id="crm-act-subj"
              required
              placeholder="e.g. Send revised commercial proposal"
              value={actSubject}
              onChange={(e) => setActSubject(e.target.value)}
            />
          </Field>
          <Field label="Due Date" htmlFor="crm-act-due">
            <Input
              id="crm-act-due"
              type="date"
              value={actDueAt}
              onChange={(e) => setActDueAt(e.target.value)}
            />
          </Field>
          <Field label="Link to Lead (Optional)" htmlFor="crm-act-lead">
            <Select
              id="crm-act-lead"
              value={actLeadId}
              onChange={(e) => setActLeadId(e.target.value)}
            >
              <option value="">None</option>
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.leadNumber} — {l.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Link to Deal (Optional)" htmlFor="crm-act-deal">
            <Select
              id="crm-act-deal"
              value={actDealId}
              onChange={(e) => setActDealId(e.target.value)}
            >
              <option value="">None</option>
              {deals.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.dealNumber} — {d.title}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notes" htmlFor="crm-act-notes">
            <Textarea
              id="crm-act-notes"
              rows={3}
              value={actNotes}
              onChange={(e) => setActNotes(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
