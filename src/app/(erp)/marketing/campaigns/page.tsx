"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Mail, Play, Plus, ShieldCheck, Trash2, TrendingUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { sumMoney, toMoneyString } from "@/lib/decimal";
import {
  formatCurrency,
  formatDateTimeShort,
  formatPercent,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface CampaignRow {
  id: string;
  kind: string;
  name: string;
  channel: string;
  status: string;
  scheduledAt: string | null;
  createdAt: string;
  configJson?: {
    budgetSpend?: string;
    segment?: string;
    subject?: string;
    utmCampaign?: string;
    webhookUrl?: string | null;
  } | null;
  metricsJson?: {
    eligibleAudience?: number;
    excludedNoConsent?: number;
    sentCount?: number;
    openedCount?: number;
    clickedCount?: number;
  } | null;
}

interface RoiMap {
  [campaignId: string]: {
    budgetSpend: string;
    attributedLeads: number;
    wonDeals: number;
    attributedRevenue: string;
    roiPct: string;
    roas: string;
  };
}

export default function MarketingCampaignsPage() {
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [roiMap, setRoiMap] = useState<RoiMap>({});
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [audience, setAudience] = useState<{
    eligibleCount: number;
    excludedNoConsentCount: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Form state
  const [kind, setKind] = useState<"EMAIL_CAMPAIGN" | "SMS_WHATSAPP">("EMAIL_CAMPAIGN");
  const [name, setName] = useState("");
  const [channel, setChannel] = useState("EMAIL");
  const [segment, setSegment] = useState<"ALL_CONSENTED" | "CUSTOMERS_ONLY" | "LEADS_ONLY" | "HIGH_INTENT_LEADS">("ALL_CONSENTED");
  const [budgetSpend, setBudgetSpend] = useState("0");
  const [subject, setSubject] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/marketing");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Campaigns." });
        return;
      }
      const all: CampaignRow[] = data.campaigns ?? [];
      setCampaigns(all.filter((c) => c.kind === "EMAIL_CAMPAIGN" || c.kind === "SMS_WHATSAPP"));
      setRoiMap(data.roiByCampaign ?? {});
      setCurrencyCode(data.currencyCode ?? "INR");
      setAudience(data.audience ?? null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          name,
          channel,
          segment,
          budgetSpend,
          subject,
          bodyText,
          utmCampaign: utmCampaign.trim() || undefined,
          webhookUrl: webhookUrl.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create campaign." });
        return;
      }
      setDrawerOpen(false);
      setName("");
      setSubject("");
      setBodyText("");
      setBudgetSpend("0");
      setUtmCampaign("");
      setWebhookUrl("");
      setFeedback({
        type: "success",
        text: `Created DPDP-filtered campaign "${data.campaign.name}" (${data.audience.eligibleCount} eligible contacts).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleLaunch = useCallback(
    async (camp: CampaignRow) => {
      setSubmitting(true);
      setFeedback(null);
      try {
        const res = await fetch("/api/suites/marketing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "LAUNCH_CAMPAIGN", campaignId: camp.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to launch campaign." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Dispatched "${camp.name}" to ${data.audience.eligibleCount} DPDP-consented contact(s).`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const handleDelete = useCallback(
    async (camp: CampaignRow) => {
      setSubmitting(true);
      setFeedback(null);
      try {
        const res = await fetch(`/api/suites/marketing?id=${encodeURIComponent(camp.id)}`, {
          method: "DELETE",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to delete campaign." });
          return;
        }
        setFeedback({ type: "success", text: `Deleted campaign "${camp.name}".` });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const totalSpend = useMemo(
    () =>
      toMoneyString(
        sumMoney(campaigns.map((c) => roiMap[c.id]?.budgetSpend ?? c.configJson?.budgetSpend ?? "0"))
      ),
    [campaigns, roiMap]
  );

  const totalRevenue = useMemo(
    () => toMoneyString(sumMoney(campaigns.map((c) => roiMap[c.id]?.attributedRevenue ?? "0"))),
    [campaigns, roiMap]
  );

  const columns = useMemo<ColumnDef<CampaignRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Campaign",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.name}</div>
            <div className="text-[11px] text-muted-foreground">
              {humanizeEnum(row.original.channel)} · {humanizeEnum(row.original.configJson?.segment ?? "ALL_CONSENTED")}
            </div>
          </div>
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
        id: "audience",
        header: "Consented Sent",
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="text-right tabular-nums">
            <div className="font-medium text-foreground">
              {row.original.metricsJson?.sentCount ?? row.original.metricsJson?.eligibleAudience ?? 0}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {row.original.metricsJson?.excludedNoConsent ?? 0} excluded
            </div>
          </div>
        ),
      },
      {
        id: "spend",
        header: "Budget Spend",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatCurrency(
              roiMap[row.original.id]?.budgetSpend ?? row.original.configJson?.budgetSpend ?? "0",
              currencyCode
            )}
          </span>
        ),
      },
      {
        id: "revenue",
        header: "Attributed Revenue",
        meta: { align: "right" },
        cell: ({ row }) => {
          const roi = roiMap[row.original.id];
          return (
            <div className="text-right tabular-nums">
              <div className="font-medium text-foreground">
                {formatCurrency(roi?.attributedRevenue ?? "0", currencyCode)}
              </div>
              <div className="text-[11px] text-muted-foreground">
                ROI {formatPercent(roi?.roiPct ?? "0")} · {roi?.attributedLeads ?? 0} leads
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "createdAt",
        header: "Created",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateTimeShort(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-1.5">
            {row.original.status === "DRAFT" && (
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => handleLaunch(row.original)}
              >
                <Play className="h-3.5 w-3.5" />
                Launch
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={submitting}
              onClick={() => handleDelete(row.original)}
              aria-label={`Delete ${row.original.name}`}
            >
              <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
          </div>
        ),
      },
    ],
    [currencyCode, handleDelete, handleLaunch, roiMap, submitting]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campaigns"
        description="DPDP-consented email, SMS & WhatsApp broadcasts with closed-loop Sales Invoice ROI attribution."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Broadcast Campaign
          </Button>
        }
      />

      {feedback && (
        <div
          role="alert"
          className={
            feedback.type === "success"
              ? "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              : "rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
          }
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Active &amp; Sent Campaigns
              </div>
              <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {campaigns.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                DPDP Eligible Audience
              </div>
              <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {audience?.eligibleCount ?? 0}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {audience?.excludedNoConsentCount ?? 0} excluded (no consent)
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Campaign Spend
              </div>
              <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(totalSpend, currencyCode)}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Closed-Loop Revenue
              </div>
              <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(totalRevenue, currencyCode)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={campaigns}
        loading={loading}
        searchPlaceholder="Search campaigns..."
        emptyDescription="No broadcast campaigns yet. Create a DPDP-filtered email or SMS/WhatsApp campaign."
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New Broadcast Campaign"
        description="Audience is filtered automatically to exclude non-consented DPDP contacts."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Campaign Type" htmlFor="camp-kind" required>
              <Select
                id="camp-kind"
                value={kind}
                onChange={(e) => {
                  const val = e.target.value as "EMAIL_CAMPAIGN" | "SMS_WHATSAPP";
                  setKind(val);
                  setChannel(val === "EMAIL_CAMPAIGN" ? "EMAIL" : "WHATSAPP");
                }}
              >
                <option value="EMAIL_CAMPAIGN">Email Broadcast</option>
                <option value="SMS_WHATSAPP">SMS / WhatsApp Broadcast</option>
              </Select>
            </Field>
            <Field label="Channel" htmlFor="camp-channel" required>
              <Select
                id="camp-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
              >
                <option value="EMAIL">Email</option>
                <option value="WHATSAPP">WhatsApp</option>
                <option value="SMS">SMS</option>
              </Select>
            </Field>
          </div>

          <Field label="Campaign Name" htmlFor="camp-name" required>
            <Input
              id="camp-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Q4 Annual Renewal Offer"
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="DPDP Audience Segment" htmlFor="camp-segment" required>
              <Select
                id="camp-segment"
                value={segment}
                onChange={(e) =>
                  setSegment(
                    e.target.value as
                      | "ALL_CONSENTED"
                      | "CUSTOMERS_ONLY"
                      | "LEADS_ONLY"
                      | "HIGH_INTENT_LEADS"
                  )
                }
              >
                <option value="ALL_CONSENTED">All Consented Contacts</option>
                <option value="CUSTOMERS_ONLY">Active Customers Only</option>
                <option value="LEADS_ONLY">Open CRM Leads Only</option>
                <option value="HIGH_INTENT_LEADS">High-Intent Leads (Score 60+)</option>
              </Select>
            </Field>
            <Field label={`Budget Spend (${currencyCode})`} htmlFor="camp-budget">
              <Input
                id="camp-budget"
                type="number"
                step="0.01"
                min="0"
                className="text-right tabular-nums"
                value={budgetSpend}
                onChange={(e) => setBudgetSpend(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Subject / Headline" htmlFor="camp-subject" required>
            <Input
              id="camp-subject"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Exclusive upgrade benefits for your workspace"
            />
          </Field>

          <Field label="Message Content" htmlFor="camp-body">
            <Textarea
              id="camp-body"
              rows={4}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              placeholder="Write your email or WhatsApp message body..."
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="UTM Attribution Tag" htmlFor="camp-utm">
              <Input
                id="camp-utm"
                value={utmCampaign}
                onChange={(e) => setUtmCampaign(e.target.value)}
                placeholder="q4-renewal-2026"
              />
            </Field>
            <Field label="Optional BYO Dispatch Webhook (HTTPS)" htmlFor="camp-webhook">
              <Input
                id="camp-webhook"
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hooks.provider.com/send"
              />
            </Field>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              <Mail className="h-4 w-4" />
              {submitting ? "Saving..." : "Save Campaign"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
