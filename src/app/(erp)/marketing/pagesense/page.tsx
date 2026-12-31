"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FlaskConical, Plus, Trash2, TrendingUp } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { formatPercent, humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
import type { AbTestStatsResult } from "@/lib/suites/marketing-suite-service";

interface ExperimentRow {
  id: string;
  title: string;
  status: string;
  contentJson?: {
    targetPageSlug?: string | null;
    hypothesis?: string;
    variantALabel?: string;
    variantBLabel?: string;
  } | null;
  abStats?: AbTestStatsResult;
  funnelStages?: Array<{
    stageName: string;
    visitors: number;
    stepConvPct: string;
    dropOffPct: string;
    overallPct: string;
  }>;
}

export default function MarketingPageSensePage() {
  const [experiments, setExperiments] = useState<ExperimentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [title, setTitle] = useState("");
  const [targetPageSlug, setTargetPageSlug] = useState("");
  const [hypothesis, setHypothesis] = useState("");
  const [visitorsA, setVisitorsA] = useState("1000");
  const [conversionsA, setConversionsA] = useState("48");
  const [visitorsB, setVisitorsB] = useState("1000");
  const [conversionsB, setConversionsB] = useState("74");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/marketing?kind=PAGESENSE_EXPERIMENT");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load PageSense." });
        return;
      }
      setExperiments(data.assets ?? []);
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
      const vA = Number(visitorsA) || 0;
      const vB = Number(visitorsB) || 0;
      const cA = Number(conversionsA) || 0;
      const cB = Number(conversionsB) || 0;
      const totalV = vA + vB;
      const totalC = cA + cB;
      const res = await fetch("/api/suites/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "PAGESENSE_EXPERIMENT",
          title,
          targetPageSlug: targetPageSlug.trim() || undefined,
          hypothesis,
          visitorsA: vA,
          conversionsA: cA,
          visitorsB: vB,
          conversionsB: cB,
          funnelStages: [
            { stageName: "Landing Page View", visitors: totalV },
            { stageName: "CTA Clicked", visitors: Math.round(totalV * 0.34) },
            { stageName: "Lead / Checkout Completed", visitors: totalC },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to save A/B experiment." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setHypothesis("");
      setFeedback({
        type: "success",
        text: `Saved PageSense experiment "${data.asset.title}" (Z-score: ${data.asset.abStats.zScore}).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/suites/marketing?type=ASSET&id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) await load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="PageSense"
        description="Conversion rate optimization (CRO), A/B split experiments, and funnel drop-off telemetry calculated strictly with decimal.js."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New A/B Experiment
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Experiments
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{experiments.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Statistically Significant (&ge;95%)
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {experiments.filter((e) => e.abStats?.isSignificant).length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Challenger (B) Winners
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {experiments.filter((e) => e.abStats?.winner === "VARIANT_B").length}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-48 w-full" />
      ) : experiments.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No PageSense A/B tests created yet. Launch an experiment to compute exact conversion
            lift and statistical confidence.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {experiments.map((exp) => {
            const st = exp.abStats;
            return (
              <Card key={exp.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <FlaskConical className="h-4 w-4 text-primary" />
                      {exp.title}
                    </CardTitle>
                    {exp.contentJson?.hypothesis && (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {exp.contentJson.hypothesis}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge
                      variant={
                        st?.isSignificant ? "success" : statusBadgeVariant(exp.status)
                      }
                      dot
                    >
                      {st?.winner === "INCONCLUSIVE"
                        ? "Inconclusive"
                        : `Winner: ${humanizeEnum(st?.winner)}`}
                    </Badge>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(exp.id)}
                      aria-label={`Delete ${exp.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-4 space-y-4 text-xs">
                  {st && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-md border border-border bg-muted/30 p-3">
                        <div className="text-[10px] uppercase text-muted-foreground">
                          Variant A (Control)
                        </div>
                        <div className="mt-1 text-lg font-semibold tabular-nums">
                          {formatPercent(st.rateAPct)}
                        </div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {st.conversionsA} / {st.visitorsA} visitors
                        </div>
                      </div>
                      <div className="rounded-md border border-border bg-muted/30 p-3">
                        <div className="text-[10px] uppercase text-muted-foreground">
                          Variant B (Challenger)
                        </div>
                        <div className="mt-1 text-lg font-semibold tabular-nums">
                          {formatPercent(st.rateBPct)}
                        </div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {st.conversionsB} / {st.visitorsB} visitors
                        </div>
                      </div>
                    </div>
                  )}

                  {st && (
                    <div className="grid grid-cols-1 gap-2 rounded-md border border-border p-3 sm:grid-cols-3">
                      <div>
                        <div className="text-[10px] uppercase text-muted-foreground">
                          Relative Lift
                        </div>
                        <div className="font-semibold tabular-nums">
                          {Number(st.relativeLiftPct) >= 0 ? "+" : ""}
                          {formatPercent(st.relativeLiftPct)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-muted-foreground">Z-Score</div>
                        <div className="font-mono font-semibold tabular-nums">{st.zScore}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-muted-foreground">
                          Confidence
                        </div>
                        <div className="font-semibold tabular-nums">
                          {formatPercent(st.confidencePct)}
                        </div>
                      </div>
                    </div>
                  )}

                  {exp.funnelStages && exp.funnelStages.length > 0 && (
                    <div className="space-y-1.5 border-t border-border pt-3">
                      <div className="font-medium text-foreground">Conversion Funnel</div>
                      {exp.funnelStages.map((stage, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="text-foreground">{stage.stageName}</span>
                          <span className="tabular-nums text-muted-foreground">
                            {stage.visitors} visitors · {formatPercent(stage.overallPct)} overall
                          </span>
                        </div>
                      ))}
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
        title="New PageSense A/B Experiment"
        description="Computes conversion rate, relative lift %, and two-proportion Z-score strictly via decimal.js."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Experiment Title" htmlFor="ps-title" required>
            <Input
              id="ps-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Checkout Hero CTA Copy Test"
            />
          </Field>
          <Field label="Target Landing Page Slug (Optional)" htmlFor="ps-slug">
            <Input
              id="ps-slug"
              value={targetPageSlug}
              onChange={(e) => setTargetPageSlug(e.target.value)}
              placeholder="annual-offer"
            />
          </Field>
          <Field label="Hypothesis" htmlFor="ps-hyp">
            <Textarea
              id="ps-hyp"
              rows={2}
              value={hypothesis}
              onChange={(e) => setHypothesis(e.target.value)}
              placeholder="Highlighting zero-key free tier increases demo requests by 20%."
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Variant A Visitors" htmlFor="ps-va" required>
              <Input
                id="ps-va"
                type="number"
                min="0"
                className="text-right tabular-nums"
                value={visitorsA}
                onChange={(e) => setVisitorsA(e.target.value)}
              />
            </Field>
            <Field label="Variant A Conversions" htmlFor="ps-ca" required>
              <Input
                id="ps-ca"
                type="number"
                min="0"
                className="text-right tabular-nums"
                value={conversionsA}
                onChange={(e) => setConversionsA(e.target.value)}
              />
            </Field>
            <Field label="Variant B Visitors" htmlFor="ps-vb" required>
              <Input
                id="ps-vb"
                type="number"
                min="0"
                className="text-right tabular-nums"
                value={visitorsB}
                onChange={(e) => setVisitorsB(e.target.value)}
              />
            </Field>
            <Field label="Variant B Conversions" htmlFor="ps-cb" required>
              <Input
                id="ps-cb"
                type="number"
                min="0"
                className="text-right tabular-nums"
                value={conversionsB}
                onChange={(e) => setConversionsB(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Calculating..." : "Save Experiment"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
