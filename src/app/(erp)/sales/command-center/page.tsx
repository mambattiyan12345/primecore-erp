"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  GitBranch,
  Play,
  Plus,
  ToggleLeft,
  ToggleRight,
  Workflow,
  Zap,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import {
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface JourneyNode {
  id: string;
  nodeType: "TRIGGER" | "CONDITION_BRANCH" | "ACTION" | "DELAY";
  title: string;
  channel?: string;
  configSummary: string;
  branchTrueLabel?: string;
  branchFalseLabel?: string;
}

interface JourneyExecution {
  id: string;
  executedAt: string;
  actorName: string;
  triggerSubject: string;
  status: string;
  stepsExecuted: number;
  summary: string;
}

interface JourneyFlowRow {
  id: string;
  name: string;
  channel: string;
  status: "DRAFT" | "ACTIVE" | "PAUSED";
  configJson?: {
    trigger?: { type: string; label: string };
    nodes?: JourneyNode[];
  } | null;
  metricsJson?: {
    totalRuns?: number;
    completedRuns?: number;
    executions?: JourneyExecution[];
  } | null;
}

export default function SalesCommandCenterPage() {
  const [flows, setFlows] = useState<JourneyFlowRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [flowName, setFlowName] = useState("High-Value Lead Onboarding Journey");
  const [triggerType, setTriggerType] = useState<
    | "LEAD_CREATED"
    | "DEAL_WON"
    | "INVOICE_OVERDUE"
    | "BOOKING_CONFIRMED"
    | "FORM_SUBMITTED"
    | "LOYALTY_TIER_UPGRADE"
  >("LEAD_CREATED");
  const [conditionDesc, setConditionDesc] = useState("Lead Score >= 70 AND Estimated Value >= 50,000");
  const [trueAction, setTrueAction] = useState("Assign Enterprise AE + Send Booking Link via Email");
  const [falseAction, setFalseAction] = useState("Enroll in 7-Day Automated Education Nurture");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/sales-ops?kind=JOURNEY_FLOW");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load CommandCenter journeys." });
        return;
      }
      setFlows(data.journeyFlows ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateFlow(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const nodes: JourneyNode[] = [
        {
          id: "n_trigger",
          nodeType: "TRIGGER",
          title: `Trigger: ${humanizeEnum(triggerType)}`,
          configSummary: "Real-time PrimeCore ERP domain event listener",
        },
        {
          id: "n_branch",
          nodeType: "CONDITION_BRANCH",
          title: "Evaluate Qualification Branch",
          configSummary: conditionDesc,
          branchTrueLabel: trueAction,
          branchFalseLabel: falseAction,
        },
        {
          id: "n_action",
          nodeType: "ACTION",
          title: "Dispatch Omnichannel Action",
          channel: "EMAIL",
          configSummary: trueAction,
        },
      ];

      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "JOURNEY_FLOW",
          name: flowName,
          channel: "OMNICHANNEL",
          status: "ACTIVE",
          trigger: { type: triggerType, label: humanizeEnum(triggerType) },
          nodes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create journey flow." });
        return;
      }
      setDrawerOpen(false);
      setFeedback({ type: "success", text: `Published journey orchestration "${data.journeyFlow.name}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleFlow(flow: JourneyFlowRow) {
    const nextStatus = flow.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    const res = await fetch("/api/suites/sales-ops", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "JOURNEY_FLOW",
        flowId: flow.id,
        status: nextStatus,
      }),
    });
    if (res.ok) {
      await load();
    } else {
      const d = await res.json().catch(() => ({}));
      setFeedback({ type: "error", text: d.error ?? "Failed to update journey status." });
    }
  }

  async function handleRunFlow(flow: JourneyFlowRow) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "RUN_JOURNEY_FLOW",
          flowId: flow.id,
          triggerSubject: `Test Run — ${flow.name}`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to execute journey flow." });
        return;
      }
      setFeedback({
        type: "success",
        text: `${data.execution.summary} (${humanizeEnum(data.execution.status)}).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const totalExecutions = flows.reduce((s, f) => s + (f.metricsJson?.totalRuns ?? 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="CommandCenter — Customer Journey Orchestration"
        description="Declarative Trigger → Condition Branch → Action orchestration canvas with active toggles and verifiable execution logs."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Journey Blueprint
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Journey Blueprints</span>
                <Workflow className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {flows.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Flows</span>
                <Zap className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {flows.filter((f) => f.status === "ACTIVE").length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Journey Runs</span>
                <GitBranch className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {totalExecutions}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-56 w-full" />
      ) : flows.length === 0 ? (
        <Card>
          <CardContent className="space-y-2 py-10 text-center">
            <div className="text-sm font-semibold">No customer journeys orchestrated yet</div>
            <p className="text-xs text-muted-foreground">
              Design a Trigger → Condition Branch → Omnichannel Action blueprint to automate follow-ups across Sales & Finance.
            </p>
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Create Journey Blueprint
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-5">
          {flows.map((flow) => {
            const nodes = flow.configJson?.nodes ?? [];
            const execs = flow.metricsJson?.executions ?? [];
            return (
              <Card key={flow.id}>
                <CardContent className="space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{flow.name}</span>
                      <Badge variant={statusBadgeVariant(flow.status)} dot>
                        {humanizeEnum(flow.status)}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={submitting}
                        onClick={() => handleRunFlow(flow)}
                      >
                        <Play className="h-3 w-3" />
                        Run / Simulate
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => handleToggleFlow(flow)}
                        aria-label="Toggle active status"
                      >
                        {flow.status === "ACTIVE" ? (
                          <ToggleRight className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <ToggleLeft className="h-4 w-4 text-muted-foreground" />
                        )}
                      </Button>
                    </div>
                  </div>

                  {/* Declarative Node Flow Canvas */}
                  <div className="flex flex-col items-stretch gap-2 rounded-lg border border-border bg-muted/30 p-4">
                    {nodes.map((node, idx) => (
                      <React.Fragment key={node.id}>
                        <div className="rounded-md border border-border bg-background p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{node.title}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {humanizeEnum(node.nodeType)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-muted-foreground">{node.configSummary}</p>
                          {(node.branchTrueLabel || node.branchFalseLabel) && (
                            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {node.branchTrueLabel && (
                                <div className="rounded border border-emerald-600/25 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-300">
                                  <strong>IF YES:</strong> {node.branchTrueLabel}
                                </div>
                              )}
                              {node.branchFalseLabel && (
                                <div className="rounded border border-amber-600/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                                  <strong>IF NO:</strong> {node.branchFalseLabel}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        {idx < nodes.length - 1 && (
                          <div className="flex justify-center text-muted-foreground">
                            <ArrowDown className="h-3.5 w-3.5" />
                          </div>
                        )}
                      </React.Fragment>
                    ))}
                  </div>

                  {execs.length > 0 && (
                    <div className="space-y-1.5 border-t border-border pt-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Recent Execution Log ({flow.metricsJson?.totalRuns ?? execs.length} runs)
                      </div>
                      <div className="erp-scroll overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-border text-[11px] uppercase text-muted-foreground">
                              <th className="py-1.5 pr-3">Executed</th>
                              <th className="py-1.5 pr-3">Subject</th>
                              <th className="py-1.5 pr-3">Status</th>
                              <th className="py-1.5 text-right">Steps</th>
                            </tr>
                          </thead>
                          <tbody>
                            {execs.slice(0, 5).map((ex) => (
                              <tr key={ex.id} className="border-b border-border/50 last:border-0">
                                <td className="py-1.5 pr-3 font-mono tabular-nums text-muted-foreground">
                                  {formatDateTimeShort(ex.executedAt)}
                                </td>
                                <td className="py-1.5 pr-3 text-foreground">{ex.triggerSubject}</td>
                                <td className="py-1.5 pr-3">
                                  <Badge variant={statusBadgeVariant(ex.status)} dot>
                                    {humanizeEnum(ex.status)}
                                  </Badge>
                                </td>
                                <td className="py-1.5 text-right font-mono tabular-nums">
                                  {ex.stepsExecuted}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Build Customer Journey Blueprint"
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="cc-flow-form" size="sm" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Blueprint"}
            </Button>
          </>
        }
      >
        <form id="cc-flow-form" onSubmit={handleCreateFlow} className="space-y-4">
          <Field label="Journey Name" htmlFor="cc-name" required>
            <Input id="cc-name" required value={flowName} onChange={(e) => setFlowName(e.target.value)} />
          </Field>
          <Field label="Entry Trigger Event" htmlFor="cc-trig" required>
            <Select
              id="cc-trig"
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as typeof triggerType)}
            >
              <option value="LEAD_CREATED">CRM Lead Created</option>
              <option value="DEAL_WON">CRM Deal Won</option>
              <option value="INVOICE_OVERDUE">Sales Invoice Overdue</option>
              <option value="BOOKING_CONFIRMED">Consultation Booked</option>
              <option value="FORM_SUBMITTED">DPDP Intake Form Submitted</option>
              <option value="LOYALTY_TIER_UPGRADE">Thrive VIP Tier Upgraded</option>
            </Select>
          </Field>
          <Field label="Condition Branch Rule" htmlFor="cc-cond" required>
            <Textarea
              id="cc-cond"
              rows={2}
              required
              value={conditionDesc}
              onChange={(e) => setConditionDesc(e.target.value)}
            />
          </Field>
          <Field label="Action When Condition Matches (YES)" htmlFor="cc-yes" required>
            <Input id="cc-yes" required value={trueAction} onChange={(e) => setTrueAction(e.target.value)} />
          </Field>
          <Field label="Fallback Action (NO)" htmlFor="cc-no" required>
            <Input id="cc-no" required value={falseAction} onChange={(e) => setFalseAction(e.target.value)} />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
