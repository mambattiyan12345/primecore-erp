"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Decimal from "decimal.js";
import { ArrowRight, Kanban, Layers, Plus, Receipt } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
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

interface DealRow {
  id: string;
  dealNumber: string;
  pipelineId: string;
  title: string;
  stage: string;
  amount: string;
  currencyCode: string;
  probabilityPct: string;
  status: string;
  ownerName: string | null;
  salesInvoiceId: string | null;
  party?: { id: string; code: string; name: string } | null;
  salesInvoice?: { id: string; invoiceNumber: string } | null;
}

export default function SalesBiginPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [pipelines, setPipelines] = useState<PipelineRow[]>([]);
  const [deals, setDeals] = useState<DealRow[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Create Pipeline Drawer
  const [pipeDrawerOpen, setPipeDrawerOpen] = useState(false);
  const [pipeName, setPipeName] = useState("");
  const [pipeTeamType, setPipeTeamType] = useState<"SALES" | "ONBOARDING" | "RENEWALS" | "SUPPORT">("ONBOARDING");
  const [pipeStagesCsv, setPipeStagesCsv] = useState("INTAKE, IN_REVIEW, ACTIVE, COMPLETED");

  // Create Deal Drawer
  const [dealDrawerOpen, setDealDrawerOpen] = useState(false);
  const [dealTitle, setDealTitle] = useState("");
  const [dealStage, setDealStage] = useState("");
  const [dealAmount, setDealAmount] = useState("35000");
  const [dealProb, setDealProb] = useState("50");
  const [dealOwner, setDealOwner] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/crm");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Bigin pipelines." });
        return;
      }
      const nextPipes: PipelineRow[] = data.pipelines ?? [];
      setPipelines(nextPipes);
      setDeals(data.deals ?? []);
      setSelectedPipelineId((prev) =>
        prev && nextPipes.some((p) => p.id === prev) ? prev : nextPipes[0]?.id || ""
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const activePipeline = useMemo(
    () => pipelines.find((p) => p.id === selectedPipelineId) ?? pipelines[0] ?? null,
    [pipelines, selectedPipelineId]
  );

  const stages = useMemo(
    () =>
      activePipeline && Array.isArray(activePipeline.stagesJson)
        ? activePipeline.stagesJson
        : ["QUALIFICATION", "PROPOSAL", "CLOSED_WON"],
    [activePipeline]
  );

  const pipelineDeals = useMemo(
    () => deals.filter((d) => d.pipelineId === activePipeline?.id),
    [deals, activePipeline]
  );

  const boardMetrics = useMemo(() => {
    let totalValue = new Decimal(0);
    let weighted = new Decimal(0);
    for (const d of pipelineDeals) {
      const amt = new Decimal(d.amount || "0");
      totalValue = totalValue.plus(amt);
      if (d.status !== "LOST") {
        weighted = weighted.plus(amt.times(new Decimal(d.probabilityPct || "0")).dividedBy(100));
      }
    }
    return {
      totalValue: totalValue.toDecimalPlaces(2).toFixed(2),
      weighted: weighted.toDecimalPlaces(2).toFixed(2),
    };
  }, [pipelineDeals]);

  async function handleCreatePipeline(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const parsedStages = pipeStagesCsv
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/suites/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "PIPELINE",
          name: pipeName,
          teamType: pipeTeamType,
          stages: parsedStages,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create team pipeline." });
        return;
      }
      setPipeDrawerOpen(false);
      setPipeName("");
      setSelectedPipelineId(data.pipeline.id);
      setFeedback({ type: "success", text: `Created pipeline "${data.pipeline.name}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateDeal(e: React.FormEvent) {
    e.preventDefault();
    if (!activePipeline) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "DEAL",
          pipelineId: activePipeline.id,
          title: dealTitle,
          stage: dealStage || stages[0],
          amount: dealAmount || "0",
          currencyCode,
          probabilityPct: dealProb || "50",
          ownerName: dealOwner || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to add card." });
        return;
      }
      setDealDrawerOpen(false);
      setDealTitle("");
      setFeedback({ type: "success", text: `Added ${data.deal.dealNumber} to ${activePipeline.name}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdvanceStage(deal: DealRow, targetStage: string) {
    setFeedback(null);
    const res = await fetch("/api/suites/crm", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "DEAL",
        dealId: deal.id,
        stage: targetStage,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ type: "error", text: data.error ?? "Failed to move card." });
      return;
    }
    setFeedback({
      type: "success",
      text: `Moved ${deal.dealNumber} → ${humanizeEnum(targetStage)}.`,
    });
    await load();
  }

  async function handleQuickInvoice(deal: DealRow) {
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CONVERT_DEAL",
          dealId: deal.id,
          targetType: "INVOICE",
          taxRatePct: "18",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to invoice card." });
        return;
      }
      setFeedback({
        type: "success",
        text: `Posted Sales Invoice ${data.invoice.invoiceNumber} from ${deal.dealNumber}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bigin — Multi-Team Kanban Pipelines"
        description="Lightweight customer-facing Kanban boards across Sales, Onboarding, Renewals, and Support teams."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setPipeDrawerOpen(true)}>
              <Layers className="h-3.5 w-3.5" />
              New Team Pipeline
            </Button>
            <Button
              size="sm"
              disabled={!activePipeline}
              onClick={() => {
                setDealStage(stages[0] ?? "");
                setDealDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Card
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

      {/* Team Pipeline Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {pipelines.map((p) => {
          const count = deals.filter((d) => d.pipelineId === p.id).length;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedPipelineId(p.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                activePipeline?.id === p.id
                  ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Kanban className="h-3.5 w-3.5" />
              <span>{p.name}</span>
              <Badge variant="outline" className="text-[10px]">
                {humanizeEnum(p.teamType)}
              </Badge>
              <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-4">
              <div className="text-xs text-muted-foreground">Cards in Board</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {pipelineDeals.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-xs text-muted-foreground">Board Gross Value</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {formatCurrency(boardMetrics.totalValue, currencyCode)}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-xs text-muted-foreground">Weighted Value</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-primary">
                {formatCurrency(boardMetrics.weighted, currencyCode)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Horizontal Kanban Columns */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <div className="erp-scroll flex gap-4 overflow-x-auto pb-4">
          {stages.map((stage, stageIdx) => {
            const colDeals = pipelineDeals.filter((d) => d.stage === stage);
            const colTotal = colDeals
              .reduce((acc, d) => acc.plus(new Decimal(d.amount || "0")), new Decimal(0))
              .toDecimalPlaces(2)
              .toFixed(2);
            const nextStage = stages[stageIdx + 1] ?? null;

            return (
              <div
                key={stage}
                className="flex w-72 shrink-0 flex-col rounded-lg border border-border bg-card"
              >
                <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-semibold text-foreground">
                      {humanizeEnum(stage)}
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatCurrency(colTotal, currencyCode)}
                    </div>
                  </div>
                  <Badge variant="secondary" className="font-mono text-[10px] tabular-nums">
                    {colDeals.length}
                  </Badge>
                </div>

                <div className="space-y-2.5 p-2.5">
                  {colDeals.length === 0 ? (
                    <div className="rounded-md border border-dashed border-border p-4 text-center text-[11px] text-muted-foreground">
                      No cards in {humanizeEnum(stage)}
                    </div>
                  ) : (
                    colDeals.map((deal) => (
                      <div
                        key={deal.id}
                        className="space-y-2 rounded-md border border-border bg-background p-3 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {deal.dealNumber}
                          </span>
                          <Badge variant={statusBadgeVariant(deal.status)} dot>
                            {humanizeEnum(deal.status)}
                          </Badge>
                        </div>
                        <div className="text-xs font-semibold text-foreground">{deal.title}</div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-semibold tabular-nums text-foreground">
                            {formatCurrency(deal.amount, deal.currencyCode || currencyCode)}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatPercent(deal.probabilityPct)}
                          </span>
                        </div>
                        {deal.party && (
                          <div className="text-[11px] text-muted-foreground">
                            {deal.party.name}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border pt-2">
                          {nextStage && deal.status !== "LOST" ? (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => handleAdvanceStage(deal, nextStage)}
                            >
                              {humanizeEnum(nextStage)}
                              <ArrowRight className="h-3 w-3" />
                            </Button>
                          ) : (
                            <span className="text-[10px] text-muted-foreground">Final stage</span>
                          )}
                          {deal.salesInvoice ? (
                            <Badge variant="success" className="font-mono text-[10px]">
                              {deal.salesInvoice.invoiceNumber}
                            </Badge>
                          ) : deal.status !== "LOST" ? (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={submitting}
                              onClick={() => handleQuickInvoice(deal)}
                            >
                              <Receipt className="h-3 w-3" />
                              Bill
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* New Team Pipeline SlideOver */}
      <SlideOver
        open={pipeDrawerOpen}
        onClose={() => setPipeDrawerOpen(false)}
        title="Create Team Pipeline"
        description="Define custom Kanban stages for Sales, Onboarding, Renewals, or Support operations."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setPipeDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="bigin-pipe-form" size="sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create Pipeline"}
            </Button>
          </>
        }
      >
        <form id="bigin-pipe-form" onSubmit={handleCreatePipeline} className="space-y-4">
          <Field label="Pipeline Name" htmlFor="bg-name" required>
            <Input
              id="bg-name"
              required
              placeholder="e.g. Enterprise Onboarding"
              value={pipeName}
              onChange={(e) => setPipeName(e.target.value)}
            />
          </Field>
          <Field label="Team Function" htmlFor="bg-team" required>
            <Select
              id="bg-team"
              value={pipeTeamType}
              onChange={(e) => setPipeTeamType(e.target.value as typeof pipeTeamType)}
            >
              <option value="SALES">Sales</option>
              <option value="ONBOARDING">Onboarding</option>
              <option value="RENEWALS">Renewals</option>
              <option value="SUPPORT">Support</option>
            </Select>
          </Field>
          <Field
            label="Stages (comma-separated)"
            htmlFor="bg-stages"
            hint="Minimum 2 stages, ordered left-to-right"
            required
          >
            <Input
              id="bg-stages"
              required
              value={pipeStagesCsv}
              onChange={(e) => setPipeStagesCsv(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      {/* Add Card SlideOver */}
      <SlideOver
        open={dealDrawerOpen}
        onClose={() => setDealDrawerOpen(false)}
        title={`Add Card to ${activePipeline?.name ?? "Pipeline"}`}
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDealDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="bigin-card-form" size="sm" disabled={submitting}>
              {submitting ? "Adding..." : "Add Card"}
            </Button>
          </>
        }
      >
        <form id="bigin-card-form" onSubmit={handleCreateDeal} className="space-y-4">
          <Field label="Card Title" htmlFor="bg-card-title" required>
            <Input
              id="bg-card-title"
              required
              placeholder="e.g. Q3 Annual Renewal — Zenith Logistics"
              value={dealTitle}
              onChange={(e) => setDealTitle(e.target.value)}
            />
          </Field>
          <Field label="Initial Stage" htmlFor="bg-card-stage" required>
            <Select
              id="bg-card-stage"
              value={dealStage}
              onChange={(e) => setDealStage(e.target.value)}
            >
              {stages.map((s) => (
                <option key={s} value={s}>
                  {humanizeEnum(s)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={`Value (${currencyCode})`} htmlFor="bg-card-amt" required>
              <Input
                id="bg-card-amt"
                value={dealAmount}
                onChange={(e) => setDealAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Probability (%)" htmlFor="bg-card-prob">
              <Input
                id="bg-card-prob"
                type="number"
                min={0}
                max={100}
                value={dealProb}
                onChange={(e) => setDealProb(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field label="Owner" htmlFor="bg-card-owner">
            <Input
              id="bg-card-owner"
              placeholder="Team member"
              value={dealOwner}
              onChange={(e) => setDealOwner(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
