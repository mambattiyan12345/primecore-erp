"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, CheckCircle2, Play, ShoppingCart, Sparkles } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { formatDateShort, formatQuantity, humanizeEnum } from "@/lib/ui/formatters";

interface MrpRunRow {
  id: string;
  runNumber: string;
  runDate: string;
  recommendations: Array<{
    id: string;
    actionType: string;
    isExecuted: boolean;
    grossRequired: string;
    onHandQty: string;
    netShortageQty: string;
    level: number;
    item: { sku: string; name: string };
  }>;
}

interface FlatRecRow {
  id: string;
  runId: string;
  runNumber: string;
  runDate: string;
  level: number;
  sku: string;
  itemName: string;
  grossRequired: string;
  onHandQty: string;
  netShortageQty: string;
  actionType: string;
  isExecuted: boolean;
}

export default function MrpPage() {
  const [boms, setBoms] = useState<Array<{ id: string; bomCode: string; name: string }>>([]);
  const [runs, setRuns] = useState<MrpRunRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [runFilter, setRunFilter] = useState<string>("ALL");
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [bomId, setBomId] = useState("");
  const [demandQty, setDemandQty] = useState("25");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [bRes, mRes] = await Promise.all([
        fetch("/api/manufacturing/boms"),
        fetch("/api/manufacturing/mrp"),
      ]);
      if (bRes.ok) {
        const bd = await bRes.json();
        setBoms(bd.boms ?? []);
        if (!bomId && bd.boms?.[0]) setBomId(bd.boms[0].id);
      }
      if (mRes.ok) {
        const md = await mRes.json();
        setRuns(md.runs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRunMrp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/manufacturing/mrp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bomId, demandQty, horizonDays: 30 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "MRP execution failed");
        return;
      }
      setDrawerOpen(false);
      setMessage("MRP explosion completed.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExecuteRecommendation(recommendationId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/manufacturing/mrp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "EXECUTE", recommendationId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to execute recommendation");
      return;
    }
    setMessage(
      data.createdType === "PO"
        ? `Draft Purchase Order ${data.po?.poNumber ?? ""} generated.`
        : `Production Order ${data.prodOrder?.orderNumber ?? ""} released.`
    );
    await load();
  }

  const allRecommendations: FlatRecRow[] = useMemo(
    () =>
      runs.flatMap((run) =>
        run.recommendations.map((rec) => ({
          id: rec.id,
          runId: run.id,
          runNumber: run.runNumber,
          runDate: run.runDate,
          level: rec.level,
          sku: rec.item.sku,
          itemName: rec.item.name,
          grossRequired: rec.grossRequired,
          onHandQty: rec.onHandQty,
          netShortageQty: rec.netShortageQty,
          actionType: rec.actionType,
          isExecuted: rec.isExecuted,
        }))
      ),
    [runs]
  );

  const filteredRecs = useMemo(() => {
    if (runFilter === "ALL") return allRecommendations;
    return allRecommendations.filter((rec) => rec.runId === runFilter);
  }, [allRecommendations, runFilter]);

  const openShortages = useMemo(
    () => allRecommendations.filter((r) => !r.isExecuted && Number(r.netShortageQty) > 0).length,
    [allRecommendations]
  );
  const executedCount = useMemo(
    () => allRecommendations.filter((r) => r.isExecuted).length,
    [allRecommendations]
  );

  const columns: ColumnDef<FlatRecRow>[] = [
    {
      accessorKey: "runNumber",
      header: "MRP Run",
      cell: ({ row }) => (
        <div>
          <div className="font-mono text-xs font-medium text-foreground">
            {row.original.runNumber}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {formatDateShort(row.original.runDate.slice(0, 10))}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "level",
      header: "Level",
      meta: { align: "center" },
      cell: ({ row }) => (
        <Badge variant="secondary" className="font-mono tabular-nums">
          L{row.original.level}
        </Badge>
      ),
    },
    {
      accessorKey: "sku",
      header: "Item",
      cell: ({ row }) => (
        <div>
          <div className="font-mono text-xs font-medium text-foreground">{row.original.sku}</div>
          <div className="text-[11px] text-muted-foreground">{row.original.itemName}</div>
        </div>
      ),
    },
    {
      accessorKey: "grossRequired",
      header: "Gross Demand",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.grossRequired || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.grossRequired)}
        </span>
      ),
    },
    {
      accessorKey: "onHandQty",
      header: "On Hand",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.onHandQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatQuantity(row.original.onHandQty)}
        </span>
      ),
    },
    {
      accessorKey: "netShortageQty",
      header: "Net Shortage",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.netShortageQty || 0),
      cell: ({ row }) => {
        const shortage = Number(row.original.netShortageQty || 0);
        return (
          <span
            className={
              shortage > 0
                ? "font-mono text-xs font-medium tabular-nums text-amber-700 dark:text-amber-400"
                : "font-mono text-xs tabular-nums text-muted-foreground"
            }
          >
            {formatQuantity(shortage)}
          </span>
        );
      },
    },
    {
      accessorKey: "actionType",
      header: "Action Type",
      cell: ({ row }) => (
        <Badge
          variant={row.original.actionType === "CREATE_PO" ? "warning" : "default"}
          dot
        >
          {humanizeEnum(row.original.actionType)}
        </Badge>
      ),
    },
    {
      id: "statusAction",
      header: "Execution",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => {
        if (row.original.isExecuted) {
          return (
            <Badge variant="success" dot>
              Executed
            </Badge>
          );
        }
        if (Number(row.original.netShortageQty) > 0) {
          return (
            <Button
              size="xs"
              variant="outline"
              onClick={() => handleExecuteRecommendation(row.original.id)}
            >
              {row.original.actionType === "CREATE_PO" ? "Create PO" : "Release Order"}
            </Button>
          );
        }
        return (
          <Badge variant="secondary" dot>
            Covered
          </Badge>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="MRP Engine"
        description="Run multi-level BOM explosions, calculate net material shortages against on-hand stock, and convert recommendations into POs or production orders."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {runs.length} {runs.length === 1 ? "run" : "runs"}
            </Badge>
          ) : null
        }
        actions={
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setError(null);
              setDrawerOpen(true);
            }}
          >
            <Play className="h-3.5 w-3.5" />
            Run MRP Explosion
          </Button>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>MRP Runs</span>
                <Sparkles className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(runs.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">30-day planning horizon</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Recommendations</span>
                <ShoppingCart className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(allRecommendations.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Across all MRP levels</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Open Shortages</span>
                <AlertTriangle className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(openShortages, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Awaiting PO or order release</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Executed Actions</span>
                <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(executedCount, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Converted to orders</p>
            </CardContent>
          </Card>
        </div>
      )}

      {runs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setRunFilter("ALL")}
            className={
              runFilter === "ALL"
                ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            }
          >
            <span>All Runs</span>
            <span
              className={
                runFilter === "ALL"
                  ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                  : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
              }
            >
              {allRecommendations.length}
            </span>
          </button>
          {runs.slice(0, 6).map((run) => {
            const active = runFilter === run.id;
            return (
              <button
                key={run.id}
                type="button"
                onClick={() => setRunFilter(run.id)}
                className={
                  active
                    ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 font-mono text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                    : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 font-mono text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                }
              >
                <span>{run.runNumber}</span>
                <span
                  className={
                    active
                      ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                      : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                  }
                >
                  {run.recommendations.length}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <DataGrid
        columns={columns}
        data={filteredRecs}
        loading={loading}
        searchPlaceholder="Search recommendations by run, SKU, or item name..."
        emptyTitle="No MRP recommendations yet"
        emptyDescription="Run a multi-level MRP explosion on a BOM to compute net shortages and replenishment actions."
        emptyAction={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Play className="h-3.5 w-3.5" />
            Run MRP Explosion
          </Button>
        }
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Run Multi-Level MRP Explosion"
        description="Computes gross demand, deducts on-hand stock, and outputs actionable PO or Production Order recommendations."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="mrp-run-form" size="sm" disabled={submitting || !bomId}>
              {submitting ? "Running..." : "Execute MRP Run"}
            </Button>
          </>
        }
      >
        <form id="mrp-run-form" onSubmit={handleRunMrp} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Bill of Materials" htmlFor="mrp-bom" required>
            <Select id="mrp-bom" value={bomId} onChange={(e) => setBomId(e.target.value)}>
              {boms.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bomCode} — {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Target Demand Quantity"
            htmlFor="mrp-qty"
            required
            hint="Horizon defaults to 30 days"
          >
            <Input
              id="mrp-qty"
              value={demandQty}
              onChange={(e) => setDemandQty(e.target.value)}
              placeholder="25"
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
