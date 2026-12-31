"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, Play, Plus, Trash2, TrendingUp, Zap } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { sumMoney, toMoneyString } from "@/lib/decimal";
import {
  formatCurrency,
  formatPercent,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import type { DripStepDef } from "@/lib/suites/marketing-suite-service";

interface DripCampaignRow {
  id: string;
  kind: string;
  name: string;
  channel: string;
  status: string;
  configJson?: {
    budgetSpend?: string;
    segment?: string;
    utmCampaign?: string;
    dripSteps?: DripStepDef[];
  } | null;
  metricsJson?: {
    eligibleAudience?: number;
    sentCount?: number;
    clickedCount?: number;
  } | null;
}

interface RoiMap {
  [id: string]: {
    budgetSpend: string;
    attributedLeads: number;
    wonDeals: number;
    attributedRevenue: string;
    roiPct: string;
    roas: string;
  };
}

const DEFAULT_STEPS: DripStepDef[] = [
  {
    id: "step_1",
    order: 1,
    delayHours: 0,
    channel: "EMAIL",
    subject: "Welcome to our platform — Quick start guide",
    templateBody: "Thanks for signing up! Here is your 3-minute onboarding checklist.",
    condition: "On new DPDP-consented lead",
  },
  {
    id: "step_2",
    order: 2,
    delayHours: 48,
    channel: "WHATSAPP",
    subject: "Book a 15-min consultation",
    templateBody: "Ready to see a live walkthrough? Book a slot on our public Bookings link.",
    condition: "If no deal created within 48h",
  },
];

export default function MarketingAutomationPage() {
  const [drips, setDrips] = useState<DripCampaignRow[]>([]);
  const [roiMap, setRoiMap] = useState<RoiMap>({});
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [name, setName] = useState("");
  const [segment, setSegment] = useState<"ALL_CONSENTED" | "LEADS_ONLY" | "HIGH_INTENT_LEADS">("LEADS_ONLY");
  const [budgetSpend, setBudgetSpend] = useState("5000");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [steps, setSteps] = useState<DripStepDef[]>(DEFAULT_STEPS);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/marketing?kind=AUTOMATION_DRIP");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Marketing Automation." });
        return;
      }
      setDrips(data.campaigns ?? []);
      setRoiMap(data.roiByCampaign ?? {});
      setCurrencyCode(data.currencyCode ?? "INR");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function addStep() {
    setSteps((prev) => [
      ...prev,
      {
        id: `step_${Date.now()}`,
        order: prev.length + 1,
        delayHours: 24,
        channel: "EMAIL",
        subject: "Follow-up touchpoint",
        templateBody: "Following up on your recent interest.",
        condition: "If lead score >= 50",
      },
    ]);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "AUTOMATION_DRIP",
          name,
          channel: "OMNICHANNEL",
          segment,
          budgetSpend,
          utmCampaign: utmCampaign.trim() || undefined,
          dripSteps: steps.map((s, idx) => ({ ...s, order: idx + 1 })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create drip workflow." });
        return;
      }
      setDrawerOpen(false);
      setName("");
      setUtmCampaign("");
      setSteps(DEFAULT_STEPS);
      setFeedback({ type: "success", text: `Created drip workflow "${data.campaign.name}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleActivate(drip: DripCampaignRow) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "LAUNCH_CAMPAIGN", campaignId: drip.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to activate workflow." });
        return;
      }
      setFeedback({ type: "success", text: `Activated drip automation "${drip.name}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const totalAttributedRevenue = useMemo(
    () => toMoneyString(sumMoney(drips.map((dRow) => roiMap[dRow.id]?.attributedRevenue ?? "0"))),
    [drips, roiMap]
  );

  const totalSpend = useMemo(
    () =>
      toMoneyString(
        sumMoney(drips.map((dRow) => roiMap[dRow.id]?.budgetSpend ?? dRow.configJson?.budgetSpend ?? "0"))
      ),
    [drips, roiMap]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Marketing Automation"
        description="Multi-step drip workflows with behavioral lead nurturing and closed-loop Sales Invoice ROI attribution."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Drip Workflow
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
                Drip Workflows
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{drips.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Active Journeys
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {drips.filter((x) => x.status === "ACTIVE").length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Automation Spend
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {formatCurrency(totalSpend, currencyCode)}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Posted Invoice ROI Revenue
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {formatCurrency(totalAttributedRevenue, currencyCode)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : drips.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No drip workflows configured yet. Click &ldquo;New Drip Workflow&rdquo; to design a
            multi-step lead nurturing sequence.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {drips.map((drip) => {
            const roi = roiMap[drip.id];
            const dripSteps = drip.configJson?.dripSteps ?? [];
            return (
              <Card key={drip.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-border pb-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Zap className="h-4 w-4 text-primary" />
                      {drip.name}
                    </CardTitle>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      Segment: {humanizeEnum(drip.configJson?.segment ?? "ALL_CONSENTED")} · UTM:{" "}
                      <span className="font-mono">{drip.configJson?.utmCampaign ?? "—"}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={statusBadgeVariant(drip.status)} dot>
                      {humanizeEnum(drip.status)}
                    </Badge>
                    {drip.status !== "ACTIVE" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={submitting}
                        onClick={() => handleActivate(drip)}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Activate
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="p-4 space-y-4">
                  {/* Closed-loop ROI strip */}
                  <div className="grid grid-cols-1 gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs sm:grid-cols-3">
                    <div>
                      <div className="text-[10px] uppercase text-muted-foreground">Attributed Leads</div>
                      <div className="font-semibold tabular-nums">{roi?.attributedLeads ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-muted-foreground">Posted Revenue</div>
                      <div className="font-semibold tabular-nums">
                        {formatCurrency(roi?.attributedRevenue ?? "0", currencyCode)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-muted-foreground">ROI / ROAS</div>
                      <div className="font-semibold tabular-nums">
                        {formatPercent(roi?.roiPct ?? "0")} ({roi?.roas ?? "0.00"}x)
                      </div>
                    </div>
                  </div>

                  {/* Visual Drip Step Canvas */}
                  <div className="space-y-2">
                    {dripSteps.map((step, idx) => (
                      <div key={step.id} className="space-y-1.5">
                        <div className="rounded-md border border-border bg-background p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">
                              Step {idx + 1}: {step.subject}
                            </span>
                            <Badge variant="outline">
                              +{step.delayHours}h · {humanizeEnum(step.channel)}
                            </Badge>
                          </div>
                          {step.condition && (
                            <div className="mt-1 text-[11px] text-primary">{step.condition}</div>
                          )}
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {step.templateBody}
                          </p>
                        </div>
                        {idx < dripSteps.length - 1 && (
                          <div className="flex justify-center">
                            <ArrowDown className="h-3.5 w-3.5 text-muted-foreground" />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Build Automation Drip Workflow"
        description="Define timed multi-channel nurture steps with closed-loop revenue attribution."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Workflow Name" htmlFor="drip-name" required>
            <Input
              id="drip-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enterprise Trial Nurture Series"
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Target Segment" htmlFor="drip-seg">
              <Select
                id="drip-seg"
                value={segment}
                onChange={(e) =>
                  setSegment(e.target.value as "ALL_CONSENTED" | "LEADS_ONLY" | "HIGH_INTENT_LEADS")
                }
              >
                <option value="LEADS_ONLY">CRM Leads (DPDP Consented)</option>
                <option value="HIGH_INTENT_LEADS">High-Intent Leads (Score 60+)</option>
                <option value="ALL_CONSENTED">All Consented Contacts</option>
              </Select>
            </Field>
            <Field label={`Budget Spend (${currencyCode})`} htmlFor="drip-budget">
              <Input
                id="drip-budget"
                type="number"
                step="0.01"
                min="0"
                className="text-right tabular-nums"
                value={budgetSpend}
                onChange={(e) => setBudgetSpend(e.target.value)}
              />
            </Field>
          </div>

          <Field label="UTM Attribution Tag" htmlFor="drip-utm">
            <Input
              id="drip-utm"
              value={utmCampaign}
              onChange={(e) => setUtmCampaign(e.target.value)}
              placeholder="trial-nurture"
            />
          </Field>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-foreground">
                Drip Steps ({steps.length})
              </div>
              <Button type="button" size="sm" variant="outline" onClick={addStep}>
                <Plus className="h-3.5 w-3.5" />
                Add Step
              </Button>
            </div>
            {steps.map((step, idx) => (
              <div key={step.id} className="space-y-2 rounded-md border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">Step #{idx + 1}</span>
                  {steps.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setSteps((prev) => prev.filter((s) => s.id !== step.id))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label="Channel" htmlFor={`st-ch-${step.id}`}>
                    <Select
                      id={`st-ch-${step.id}`}
                      value={step.channel}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s) =>
                            s.id === step.id
                              ? { ...s, channel: e.target.value as DripStepDef["channel"] }
                              : s
                          )
                        )
                      }
                    >
                      <option value="EMAIL">Email</option>
                      <option value="WHATSAPP">WhatsApp</option>
                      <option value="SMS">SMS</option>
                      <option value="WEBHOOK">Webhook</option>
                    </Select>
                  </Field>
                  <Field label="Delay (Hours)" htmlFor={`st-del-${step.id}`}>
                    <Input
                      id={`st-del-${step.id}`}
                      type="number"
                      min="0"
                      className="text-right tabular-nums"
                      value={step.delayHours}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s) =>
                            s.id === step.id ? { ...s, delayHours: Number(e.target.value) || 0 } : s
                          )
                        )
                      }
                    />
                  </Field>
                </div>
                <Field label="Subject" htmlFor={`st-sub-${step.id}`}>
                  <Input
                    id={`st-sub-${step.id}`}
                    value={step.subject}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((s) => (s.id === step.id ? { ...s, subject: e.target.value } : s))
                      )
                    }
                  />
                </Field>
                <Field label="Body" htmlFor={`st-body-${step.id}`}>
                  <Textarea
                    id={`st-body-${step.id}`}
                    rows={2}
                    value={step.templateBody}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((s) =>
                          s.id === step.id ? { ...s, templateBody: e.target.value } : s
                        )
                      )
                    }
                  />
                </Field>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Saving..." : "Save Workflow"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
