"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarCheck2, CheckCircle2, MapPin, Plus, Route, Wallet } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface SalesRouteRow {
  id: string;
  code: string;
  name: string;
  regionName: string;
  salespersonName: string | null;
  _count: { plans: number };
}

interface JourneyPlanRow {
  id: string;
  planDate: string;
  targetVisits: number;
  actualVisits: number;
  collectedAmt: string;
  status: string;
  route: { code: string; name: string; regionName: string };
}

export default function SalesRoutesPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [routes, setRoutes] = useState<SalesRouteRow[]>([]);
  const [plans, setPlans] = useState<JourneyPlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"PLANS" | "ROUTES">("PLANS");

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [regionName, setRegionName] = useState("South Zone");
  const [salespersonName, setSalespersonName] = useState("Arjun Mehta");

  const [selRouteId, setSelRouteId] = useState("");
  const [planDate, setPlanDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [targetVisits, setTargetVisits] = useState("12");

  const [routeDrawerOpen, setRouteDrawerOpen] = useState(false);
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/sales/routes");
      if (res.ok) {
        const d = await res.json();
        const nextRoutes: SalesRouteRow[] = d.routes ?? [];
        setRoutes(nextRoutes);
        setPlans(d.plans ?? []);
        setSelRouteId((prev) => prev || nextRoutes[0]?.id || "");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateRoute(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/sales/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "ROUTE", code, name, regionName, salespersonName }),
      });
      const d = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: d.error ?? "Failed to create route." });
        return;
      }
      setCode("");
      setName("");
      setRouteDrawerOpen(false);
      setMessage({ type: "success", text: "Sales route created." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/sales/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "JOURNEY_PLAN",
          routeId: selRouteId,
          planDate,
          targetVisits: Number(targetVisits) || 10,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: d.error ?? "Failed to schedule journey plan." });
        return;
      }
      setPlanDrawerOpen(false);
      setMessage({ type: "success", text: "Beat journey plan scheduled." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleCheckIn = useCallback(
    async (planId: string, target: number) => {
      setMessage(null);
      const res = await fetch("/api/sales/routes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId, actualVisits: target, collectedAmt: "45000", status: "COMPLETED" }),
      });
      if (res.ok) {
        setMessage({ type: "success", text: "Beat visits & field collections synced." });
        await load();
      }
    },
    [load]
  );

  const kpis = useMemo(() => {
    let completed = 0;
    let totalCollected = 0;
    for (const p of plans) {
      if (p.status === "COMPLETED") completed += 1;
      totalCollected += Number(p.collectedAmt) || 0;
    }
    return { completed, totalCollected };
  }, [plans]);

  const planColumns = useMemo<ColumnDef<JourneyPlanRow, unknown>[]>(
    () => [
      {
        accessorKey: "planDate",
        header: "Plan Date",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateShort(row.original.planDate)}
          </span>
        ),
      },
      {
        id: "route",
        header: "Route / Beat",
        accessorFn: (r) => `${r.route.code} ${r.route.name} ${r.route.regionName}`,
        cell: ({ row }) => (
          <div>
            <span className="font-mono font-medium text-foreground">{row.original.route.code}</span>{" "}
            <span>{row.original.route.name}</span>
            <div className="text-[11px] text-muted-foreground">{row.original.route.regionName}</div>
          </div>
        ),
      },
      {
        id: "visits",
        header: "Outlet Visits",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {row.original.actualVisits} / {row.original.targetVisits}
          </span>
        ),
      },
      {
        accessorKey: "collectedAmt",
        header: "Collected",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.collectedAmt, currencyCode)}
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
          row.original.status !== "COMPLETED" ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => handleCheckIn(row.original.id, row.original.targetVisits)}
            >
              Complete Beat
            </Button>
          ) : null,
      },
    ],
    [currencyCode, handleCheckIn]
  );

  const routeColumns = useMemo<ColumnDef<SalesRouteRow, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: "Route Code",
        cell: ({ row }) => <span className="font-mono font-medium">{row.original.code}</span>,
      },
      {
        accessorKey: "name",
        header: "Territory Name",
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
      },
      {
        accessorKey: "regionName",
        header: "Region",
        cell: ({ row }) => <Badge variant="outline">{row.original.regionName}</Badge>,
      },
      {
        accessorKey: "salespersonName",
        header: "Field Representative",
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.salespersonName ?? "Unassigned"}</span>
        ),
      },
      {
        id: "planCount",
        header: "Journey Plans",
        meta: { align: "right" },
        accessorFn: (r) => r._count.plans,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">{row.original._count.plans}</span>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Field Sales Routes & Beat Planning"
        description="Manage distribution territories, daily outlet beat schedules, and field cash collections."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setRouteDrawerOpen(true)}>
              <MapPin className="h-3.5 w-3.5" />
              New Route
            </Button>
            <Button
              size="sm"
              disabled={routes.length === 0}
              onClick={() => setPlanDrawerOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Schedule Journey Plan
            </Button>
          </>
        }
      />

      {message && (
        <div
          role={message.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            message.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {message.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Territory Routes</span>
                <Route className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {routes.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Defined distribution beats</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Scheduled Plans</span>
                <CalendarCheck2 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {plans.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Assigned daily beat runs</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Completed Beats</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {kpis.completed}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Synced outlet check-ins</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Field Collections</span>
                <Wallet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(kpis.totalCollected, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Collected across beats</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "PLANS", label: "Journey Plans & Check-Ins", count: plans.length },
            { id: "ROUTES", label: "Territory Routes", count: routes.length },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === t.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{t.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "PLANS" ? (
        <DataGrid
          columns={planColumns}
          data={plans}
          loading={loading}
          searchPlaceholder="Filter journey plans by route, region, or status..."
          emptyTitle="No journey plans scheduled"
          emptyDescription="Define a territory route and schedule daily outlet beat visits."
          emptyAction={
            routes.length === 0 ? (
              <Button size="sm" onClick={() => setRouteDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Define Route
              </Button>
            ) : (
              <Button size="sm" onClick={() => setPlanDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Schedule Journey Plan
              </Button>
            )
          }
        />
      ) : (
        <DataGrid
          columns={routeColumns}
          data={routes}
          loading={loading}
          searchPlaceholder="Filter routes by code, territory, region, or rep..."
          emptyTitle="No territory routes configured"
          emptyDescription="Create your first sales beat territory and assign a field representative."
          emptyAction={
            <Button size="sm" onClick={() => setRouteDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Route
            </Button>
          }
        />
      )}

      {/* Define Sales Route Drawer */}
      <SlideOver
        open={routeDrawerOpen}
        onClose={() => setRouteDrawerOpen(false)}
        title="Define Sales Beat / Route"
        description="Assign a territory code, geographic zone, and field sales representative."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setRouteDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-route-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Route"}
            </Button>
          </>
        }
      >
        <form id="create-route-form" onSubmit={handleCreateRoute} className="space-y-4">
          <Field label="Route Code" htmlFor="rt-code" required>
            <Input
              id="rt-code"
              required
              placeholder="e.g. RT-SOUTH-01"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Route / Corridor Name" htmlFor="rt-name" required>
            <Input
              id="rt-name"
              required
              placeholder="e.g. Chennai Industrial Corridor"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Region / Zone" htmlFor="rt-region" required>
            <Input
              id="rt-region"
              required
              placeholder="e.g. South Zone"
              value={regionName}
              onChange={(e) => setRegionName(e.target.value)}
            />
          </Field>
          <Field label="Field Sales Representative" htmlFor="rt-rep">
            <Input
              id="rt-rep"
              placeholder="e.g. Arjun Mehta"
              value={salespersonName}
              onChange={(e) => setSalespersonName(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      {/* Schedule Journey Plan Drawer */}
      <SlideOver
        open={planDrawerOpen}
        onClose={() => setPlanDrawerOpen(false)}
        title="Schedule Beat Journey Plan"
        description="Assign daily target outlet visits to a territory route."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setPlanDrawerOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-plan-form"
              size="sm"
              disabled={!selRouteId || submitting}
            >
              {submitting ? "Scheduling..." : "Schedule Plan"}
            </Button>
          </>
        }
      >
        <form id="create-plan-form" onSubmit={handleCreatePlan} className="space-y-4">
          <Field label="Territory Route" htmlFor="jp-route" required>
            <Select
              id="jp-route"
              value={selRouteId}
              onChange={(e) => setSelRouteId(e.target.value)}
              required
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} — {r.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Plan Date" htmlFor="jp-date" required>
              <Input
                id="jp-date"
                type="date"
                value={planDate}
                onChange={(e) => setPlanDate(e.target.value)}
                required
              />
            </Field>
            <Field label="Target Outlet Visits" htmlFor="jp-visits" required>
              <Input
                id="jp-visits"
                type="number"
                min={1}
                value={targetVisits}
                onChange={(e) => setTargetVisits(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
