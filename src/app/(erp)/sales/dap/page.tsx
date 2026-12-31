"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Compass, Play, Plus, ToggleLeft, ToggleRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { statusBadgeVariant } from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";
import type { DapStepItem, DapTourAsset } from "@/components/suites/DapTourOverlay";

interface DapTourRow extends DapTourAsset {
  analyticsJson?: { starts?: number; completions?: number; dismissals?: number } | null;
}

export default function SalesDapPage() {
  const [tours, setTours] = useState<DapTourRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [title, setTitle] = useState("Sales Team Quickstart Walkthrough");
  const [targetRoute, setTargetRoute] = useState("/sales/crm");
  const [audienceRole, setAudienceRole] = useState("ALL");
  const [description, setDescription] = useState("Guides new team members from CRM Lead intake to Sales Invoice posting.");
  const [stepsText, setStepsText] = useState(
    "Capture & Score Leads|/sales/crm|Click New Lead to capture prospects with automatic 0-100 lead scoring.\nTrack Bigin Pipelines|/sales/bigin|Move deals across Sales, Onboarding, and Renewal Kanban stages.\nPost Sales Invoices|/sales/invoices|Review auto-generated tax invoices and e-Invoice compliance status."
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/sales-ops?kind=DAP_TOUR");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load DAP walkthrough tours." });
        return;
      }
      setTours(data.assets ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateTour(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const steps: DapStepItem[] = stepsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, idx) => {
          const [sTitle, sHref, sBody] = line.split("|");
          const safeHref = sHref?.trim().startsWith("/") ? sHref.trim() : targetRoute;
          return {
            id: `step_${idx + 1}`,
            title: (sTitle ?? `Step ${idx + 1}`).trim(),
            routeHref: safeHref,
            body: (sBody ?? "Follow the guided action on this PrimeCore ERP screen.").trim(),
          };
        });

      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "DAP_TOUR",
          title,
          targetRoute,
          audienceRole,
          description,
          isPublished: true,
          steps,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create DAP tour." });
        return;
      }
      setDrawerOpen(false);
      setFeedback({ type: "success", text: `Published interactive DAP tour "${data.asset.title}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleTour(tour: DapTourRow) {
    const res = await fetch("/api/suites/sales-ops", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "WEB_ASSET",
        assetId: tour.id,
        isPublished: !tour.isPublished,
      }),
    });
    if (res.ok) {
      await load();
    } else {
      const d = await res.json().catch(() => ({}));
      setFeedback({ type: "error", text: d.error ?? "Failed to toggle tour status." });
    }
  }

  function launchTourLive(tour: DapTourRow) {
    window.dispatchEvent(
      new CustomEvent("primecore:start-dap-tour", {
        detail: { tourId: tour.id, tour },
      })
    );
  }

  const totalCompletions = tours.reduce((s, t) => s + (t.analyticsJson?.completions ?? 0), 0);
  const totalStarts = tours.reduce((s, t) => s + (t.analyticsJson?.starts ?? 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="DAP — Digital Adoption & In-App Product Tours"
        description="Build multi-page guided onboarding walkthroughs rendered live inside the PrimeCore ERP shell with completion analytics."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Walkthrough Tour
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
                <span>Active Walkthroughs</span>
                <Compass className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {tours.filter((t) => t.isPublished).length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-xs text-muted-foreground">Tour Starts</div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {totalStarts}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="text-xs text-muted-foreground">Tour Completions</div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {totalCompletions}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-48 w-full" />
      ) : tours.length === 0 ? (
        <Card>
          <CardContent className="space-y-2 py-10 text-center">
            <div className="text-sm font-semibold">No DAP walkthroughs published yet</div>
            <p className="text-xs text-muted-foreground">
              Create your first interactive product tour and launch it live across PrimeCore ERP screens.
            </p>
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Create Walkthrough Tour
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {tours.map((tour) => {
            const steps = tour.contentJson?.steps ?? [];
            return (
              <Card key={tour.id}>
                <CardContent className="space-y-3 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">{tour.title}</span>
                        <Badge
                          variant={statusBadgeVariant(tour.isPublished ? "PUBLISHED" : "DRAFT")}
                          dot
                        >
                          {tour.isPublished ? "Live" : "Draft"}
                        </Badge>
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        Trigger Route:{" "}
                        <span className="font-mono text-foreground">
                          {tour.contentJson?.targetRoute ?? "/dashboard"}
                        </span>{" "}
                        · {steps.length} steps
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => handleToggleTour(tour)}
                      aria-label="Toggle tour live status"
                    >
                      {tour.isPublished ? (
                        <ToggleRight className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <ToggleLeft className="h-4 w-4 text-muted-foreground" />
                      )}
                    </Button>
                  </div>

                  <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-3 text-xs">
                    {steps.map((s, idx) => (
                      <div key={s.id} className="flex items-center justify-between gap-2">
                        <span className="truncate text-foreground">
                          <span className="font-mono text-primary">{idx + 1}.</span> {s.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {s.routeHref}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      Starts: {tour.analyticsJson?.starts ?? 0} · Completed:{" "}
                      {tour.analyticsJson?.completions ?? 0}
                    </span>
                    <Button size="xs" onClick={() => launchTourLive(tour)}>
                      <Play className="h-3 w-3" />
                      Launch Tour Live
                    </Button>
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
        title="Build Interactive DAP Walkthrough"
        description="Published tours auto-trigger when team members visit the target route or can be launched live anytime."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="dap-tour-form" size="sm" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Walkthrough"}
            </Button>
          </>
        }
      >
        <form id="dap-tour-form" onSubmit={handleCreateTour} className="space-y-4">
          <Field label="Tour Name" htmlFor="dap-title" required>
            <Input id="dap-title" required value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Entry Target Route" htmlFor="dap-route" required>
              <Input
                id="dap-route"
                required
                value={targetRoute}
                onChange={(e) => setTargetRoute(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Target Role" htmlFor="dap-role">
              <Select id="dap-role" value={audienceRole} onChange={(e) => setAudienceRole(e.target.value)}>
                <option value="ALL">All Roles</option>
                <option value="STAFF">Sales & Staff</option>
                <option value="ACCOUNTANT">Accountant</option>
                <option value="CASHIER_POS">POS Cashier</option>
              </Select>
            </Field>
          </div>
          <Field label="Overview" htmlFor="dap-desc">
            <Input id="dap-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field
            label="Walkthrough Steps (Title|/route|Instruction — one per line)"
            htmlFor="dap-steps"
            required
          >
            <Textarea
              id="dap-steps"
              rows={6}
              required
              value={stepsText}
              onChange={(e) => setStepsText(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
