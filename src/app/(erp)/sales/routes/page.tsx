"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  CalendarCheck2,
  CheckCircle2,
  MapPin,
  Navigation,
  Plus,
  Receipt,
  Route,
  Trash2,
  Wallet,
} from "lucide-react";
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

interface RouteStop {
  sequence?: number;
  partyId?: string | null;
  customerName: string;
  address?: string;
  postalCode?: string;
  priority?: number;
  lat?: number;
  lng?: number;
  targetCollection?: string;
  collectedAmt?: string;
  status: "PENDING" | "VISITED" | "SKIPPED";
  notes?: string;
  paymentId?: string | null;
  receiptNumber?: string | null;
}

interface JourneyPlanRow {
  id: string;
  planDate: string;
  targetVisits: number;
  actualVisits: number;
  collectedAmt: string;
  status: string;
  stopsJson?: RouteStop[] | null;
  notes?: string | null;
  route: { code: string; name: string; regionName: string };
}

interface CustomerOption {
  id: string;
  code: string;
  name: string;
  addresses?: Array<{ addressLine1: string; city: string; postalCode: string | null }>;
}

export default function SalesRoutesPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [routes, setRoutes] = useState<SalesRouteRow[]>([]);
  const [plans, setPlans] = useState<JourneyPlanRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"PLANS" | "ROUTES">("PLANS");

  // New Route state
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [regionName, setRegionName] = useState("South Zone");
  const [salespersonName, setSalespersonName] = useState("");

  // New Journey Plan + Multi-Stop Itinerary state
  const [selRouteId, setSelRouteId] = useState("");
  const [planDate, setPlanDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [targetVisits, setTargetVisits] = useState("8");
  const [planNotes, setPlanNotes] = useState("");
  const [draftStops, setDraftStops] = useState<RouteStop[]>([]);
  const [stopPartyId, setStopPartyId] = useState("");
  const [stopName, setStopName] = useState("");
  const [stopPostal, setStopPostal] = useState("");
  const [stopLat, setStopLat] = useState("");
  const [stopLng, setStopLng] = useState("");
  const [stopTargetAmt, setStopTargetAmt] = useState("0");
  const [autoOptimize, setAutoOptimize] = useState(true);

  // Live Check-In & Customer Receipt Drawer state
  const [checkInPlan, setCheckInPlan] = useState<JourneyPlanRow | null>(null);
  const [checkInVisits, setCheckInVisits] = useState("0");
  const [checkInCollectedAmt, setCheckInCollectedAmt] = useState("0.00");
  const [checkInStatus, setCheckInStatus] = useState<"IN_PROGRESS" | "COMPLETED">("COMPLETED");
  const [checkInNotes, setCheckInNotes] = useState("");
  const [checkInStops, setCheckInStops] = useState<RouteStop[]>([]);
  const [postReceiptEnabled, setPostReceiptEnabled] = useState(false);
  const [receiptPartyId, setReceiptPartyId] = useState("");
  const [receiptAmount, setReceiptAmount] = useState("0.00");
  const [receiptMode, setReceiptMode] = useState<"CASH" | "BANK">("CASH");
  const [receiptRef, setReceiptRef] = useState("");
  const [receiptStopSeq, setReceiptStopSeq] = useState<string>("");

  const [routeDrawerOpen, setRouteDrawerOpen] = useState(false);
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/sales/routes");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: "error", text: data.error ?? "Failed to load RouteIQ data." });
        return;
      }
      const nextRoutes: SalesRouteRow[] = data.routes ?? [];
      setRoutes(nextRoutes);
      setPlans(data.plans ?? []);
      setCustomers(data.customers ?? []);
      setSelRouteId((prev) => prev || nextRoutes[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function addDraftStop() {
    const cust = customers.find((c) => c.id === stopPartyId);
    const resolvedName = stopName.trim() || cust?.name || "";
    if (!resolvedName) return;
    const addr = cust?.addresses?.[0];
    const parsedLat = stopLat.trim() ? Number(stopLat) : undefined;
    const parsedLng = stopLng.trim() ? Number(stopLng) : undefined;

    setDraftStops((prev) => [
      ...prev,
      {
        sequence: prev.length + 1,
        partyId: cust?.id ?? null,
        customerName: resolvedName,
        address: addr ? `${addr.addressLine1}, ${addr.city}` : undefined,
        postalCode: stopPostal.trim() || addr?.postalCode || undefined,
        priority: 5,
        ...(parsedLat !== undefined && Number.isFinite(parsedLat) ? { lat: parsedLat } : {}),
        ...(parsedLng !== undefined && Number.isFinite(parsedLng) ? { lng: parsedLng } : {}),
        targetCollection: stopTargetAmt.trim() || "0",
        status: "PENDING",
      },
    ]);
    setStopPartyId("");
    setStopName("");
    setStopPostal("");
    setStopLat("");
    setStopLng("");
    setStopTargetAmt("0");
  }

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
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: "error", text: data.error ?? "Failed to create route." });
        return;
      }
      setCode("");
      setName("");
      setRouteDrawerOpen(false);
      setMessage({ type: "success", text: "Sales territory route created." });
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
          targetVisits: draftStops.length > 0 ? draftStops.length : Number(targetVisits) || 10,
          stopsJson: draftStops.length > 0 ? draftStops : undefined,
          autoOptimize,
          notes: planNotes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: "error", text: data.error ?? "Failed to schedule journey plan." });
        return;
      }
      setPlanNotes("");
      setDraftStops([]);
      setPlanDrawerOpen(false);
      setMessage({ type: "success", text: "RouteIQ multi-stop beat journey plan scheduled." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleOptimizePlan = useCallback(
    async (plan: JourneyPlanRow) => {
      setMessage(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/sales/routes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "OPTIMIZE_STOPS", planId: plan.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage({ type: "error", text: data.error ?? "Failed to optimize beat stops." });
          return;
        }
        const opt = data.optimization;
        setMessage({
          type: "success",
          text: `Optimized ${opt.stops.length} stops (${humanizeEnum(opt.strategy)} · Est. ${opt.totalDistanceKm} km).`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const openCheckInDrawer = useCallback((plan: JourneyPlanRow) => {
    const stops = Array.isArray(plan.stopsJson) ? plan.stopsJson : [];
    setCheckInPlan(plan);
    setCheckInStops(stops);
    setCheckInVisits(String(plan.actualVisits > 0 ? plan.actualVisits : plan.targetVisits));
    setCheckInCollectedAmt(
      new Decimal(plan.collectedAmt || "0").gt(0)
        ? new Decimal(plan.collectedAmt).toDecimalPlaces(2).toFixed(2)
        : "0.00"
    );
    setCheckInStatus("COMPLETED");
    setCheckInNotes(plan.notes ?? "");
    setPostReceiptEnabled(false);
    const firstWithParty = stops.find((s) => s.partyId && !s.paymentId);
    setReceiptPartyId(firstWithParty?.partyId ?? "");
    setReceiptStopSeq(firstWithParty?.sequence ? String(firstWithParty.sequence) : "");
    setReceiptAmount(firstWithParty?.targetCollection ?? "0.00");
    setReceiptMode("CASH");
    setReceiptRef("");
  }, []);

  async function handleCheckInSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!checkInPlan) return;
    setMessage(null);
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        planId: checkInPlan.id,
        actualVisits: Math.max(0, Number(checkInVisits) || 0),
        collectedAmt: checkInCollectedAmt.trim() || "0",
        status: checkInStatus,
        ...(checkInStops.length > 0 ? { stopsJson: checkInStops } : {}),
        notes: checkInNotes.trim() || null,
      };
      if (postReceiptEnabled && receiptPartyId) {
        payload.postReceipt = {
          partyId: receiptPartyId,
          amount: receiptAmount.trim() || "0",
          paymentMode: receiptMode,
          reference: receiptRef.trim() || null,
          ...(receiptStopSeq ? { stopSequence: Number(receiptStopSeq) } : {}),
        };
      }
      const res = await fetch("/api/sales/routes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: "error", text: data.error ?? "Failed to record beat check-in." });
        return;
      }
      setCheckInPlan(null);
      setMessage({
        type: "success",
        text: data.payment
          ? `Beat check-in saved & posted Receipt ${data.payment.receiptNumber} (Voucher ${data.voucherNumber}).`
          : "Beat visits & field collections synced.",
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const kpis = useMemo(() => {
    let completed = 0;
    let totalStops = 0;
    let totalCollected = new Decimal(0);
    for (const p of plans) {
      if (p.status === "COMPLETED") completed += 1;
      if (Array.isArray(p.stopsJson)) totalStops += p.stopsJson.length;
      totalCollected = totalCollected.plus(new Decimal(p.collectedAmt || "0"));
    }
    return {
      completed,
      totalStops,
      totalCollected: totalCollected.toDecimalPlaces(2).toFixed(2),
    };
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
        cell: ({ row }) => {
          const stopCount = Array.isArray(row.original.stopsJson)
            ? row.original.stopsJson.length
            : 0;
          return (
            <div>
              <span className="font-mono font-medium text-foreground">
                {row.original.route.code}
              </span>{" "}
              <span>{row.original.route.name}</span>
              <div className="text-[11px] text-muted-foreground">
                {row.original.route.regionName}
                {stopCount > 0 ? ` · ${stopCount} sequenced stops` : ""}
              </div>
            </div>
          );
        },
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
        cell: ({ row }) => {
          const hasStops =
            Array.isArray(row.original.stopsJson) && row.original.stopsJson.length >= 2;
          return (
            <div className="flex items-center justify-end gap-1.5">
              {hasStops && row.original.status !== "COMPLETED" && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={submitting}
                  onClick={() => handleOptimizePlan(row.original)}
                >
                  <Navigation className="h-3 w-3" />
                  Optimize
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                onClick={() => openCheckInDrawer(row.original)}
              >
                Check-In / Receipt
              </Button>
            </div>
          );
        },
      },
    ],
    [currencyCode, handleOptimizePlan, openCheckInDrawer, submitting]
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
          <span className="text-muted-foreground">
            {row.original.salespersonName ?? "Unassigned"}
          </span>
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
        title="RouteIQ — Field Sales Routes & Beat Optimizer"
        description="Multi-stop outlet itineraries, zero-key Nearest-Neighbor route sequencing, live beat check-ins, and GL Customer Receipt posting."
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
              Schedule Beat Plan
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
              <p className="mt-1 text-[11px] text-muted-foreground">
                {kpis.totalStops} mapped itinerary stops
              </p>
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
          emptyDescription="Define a territory route and schedule multi-stop outlet visits with nearest-neighbor sequencing."
          emptyAction={
            routes.length === 0 ? (
              <Button size="sm" onClick={() => setRouteDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Define Route
              </Button>
            ) : (
              <Button size="sm" onClick={() => setPlanDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Schedule Beat Plan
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

      {/* Schedule Multi-Stop Journey Plan Drawer */}
      <SlideOver
        open={planDrawerOpen}
        onClose={() => setPlanDrawerOpen(false)}
        title="Schedule Multi-Stop Beat Plan"
        description="Add customer stops with optional GPS coordinates for automatic Nearest-Neighbor Haversine optimization."
        size="md"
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
                value={draftStops.length > 0 ? String(draftStops.length) : targetVisits}
                onChange={(e) => setTargetVisits(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>

          {/* Multi-stop builder */}
          <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Itinerary Stops</span>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={autoOptimize}
                  onChange={(e) => setAutoOptimize(e.target.checked)}
                />
                Auto-optimize stop order
              </label>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="ERP Customer (Optional)" htmlFor="st-party">
                <Select
                  id="st-party"
                  value={stopPartyId}
                  onChange={(e) => {
                    setStopPartyId(e.target.value);
                    const c = customers.find((x) => x.id === e.target.value);
                    if (c) setStopName(c.name);
                  }}
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Outlet / Customer Name" htmlFor="st-name">
                <Input
                  id="st-name"
                  placeholder="Outlet name"
                  value={stopName}
                  onChange={(e) => setStopName(e.target.value)}
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="Postal / PIN Code" htmlFor="st-pin">
                <Input
                  id="st-pin"
                  placeholder="600001"
                  value={stopPostal}
                  onChange={(e) => setStopPostal(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field label={`Target Collection (${currencyCode})`} htmlFor="st-target">
                <Input
                  id="st-target"
                  value={stopTargetAmt}
                  onChange={(e) => setStopTargetAmt(e.target.value)}
                  className="text-right font-mono tabular-nums"
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="Latitude (Optional)" htmlFor="st-lat">
                <Input
                  id="st-lat"
                  placeholder="13.0827"
                  value={stopLat}
                  onChange={(e) => setStopLat(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </Field>
              <Field label="Longitude (Optional)" htmlFor="st-lng">
                <Input
                  id="st-lng"
                  placeholder="80.2707"
                  value={stopLng}
                  onChange={(e) => setStopLng(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </Field>
            </div>
            <Button type="button" variant="outline" size="xs" onClick={addDraftStop}>
              <Plus className="h-3 w-3" />
              Add Stop to Itinerary
            </Button>

            {draftStops.length > 0 && (
              <div className="space-y-1.5 pt-2">
                {draftStops.map((s, idx) => (
                  <div
                    key={`${s.customerName}-${idx}`}
                    className="flex items-center justify-between rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-primary">#{idx + 1}</span>{" "}
                      <span className="font-medium">{s.customerName}</span>
                      {s.postalCode && (
                        <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">
                          ({s.postalCode})
                        </span>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label="Remove stop"
                      onClick={() => setDraftStops((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-3 w-3 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Field label="Beat Notes (Optional)" htmlFor="jp-notes">
            <Input
              id="jp-notes"
              placeholder="Priority outlets, delivery focus, or collection reminders"
              value={planNotes}
              onChange={(e) => setPlanNotes(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      {/* Live Check-In & Customer Receipt Posting Drawer */}
      <SlideOver
        open={Boolean(checkInPlan)}
        onClose={() => setCheckInPlan(null)}
        title="Live Beat Check-In & Receipt Posting"
        description={
          checkInPlan
            ? `${checkInPlan.route.code} — ${checkInPlan.route.name} (${formatDateShort(checkInPlan.planDate)})`
            : ""
        }
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCheckInPlan(null)}>
              Cancel
            </Button>
            <Button type="submit" form="beat-checkin-form" size="sm" disabled={submitting}>
              {submitting ? "Syncing..." : postReceiptEnabled ? "Save & Post Receipt" : "Save Check-In"}
            </Button>
          </>
        }
      >
        <form id="beat-checkin-form" onSubmit={handleCheckInSubmit} className="space-y-4">
          {checkInStops.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-xs font-semibold text-foreground">
                Sequenced Itinerary ({checkInStops.length} stops)
              </div>
              <div className="space-y-2">
                {checkInStops.map((stop, idx) => (
                  <div
                    key={`${stop.customerName}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background p-2.5 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-primary">
                        #{stop.sequence ?? idx + 1}
                      </span>{" "}
                      <span className="font-medium text-foreground">{stop.customerName}</span>
                      {stop.receiptNumber && (
                        <Badge variant="success" className="ml-2 font-mono text-[10px]">
                          {stop.receiptNumber}
                        </Badge>
                      )}
                    </div>
                    <Select
                      aria-label={`Status for ${stop.customerName}`}
                      value={stop.status}
                      onChange={(e) => {
                        const nextStatus = e.target.value as RouteStop["status"];
                        setCheckInStops((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, status: nextStatus } : item))
                        );
                      }}
                      className="h-7 w-28 text-xs"
                    >
                      <option value="PENDING">Pending</option>
                      <option value="VISITED">Visited</option>
                      <option value="SKIPPED">Skipped</option>
                    </Select>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Actual Visits Completed" htmlFor="ci-visits" required>
              <Input
                id="ci-visits"
                type="number"
                min={0}
                value={checkInVisits}
                onChange={(e) => setCheckInVisits(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label={`Total Collections (${currencyCode})`} htmlFor="ci-collected" required>
              <Input
                id="ci-collected"
                value={checkInCollectedAmt}
                onChange={(e) => setCheckInCollectedAmt(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>

          <Field label="Beat Status" htmlFor="ci-status">
            <Select
              id="ci-status"
              value={checkInStatus}
              onChange={(e) => setCheckInStatus(e.target.value as "IN_PROGRESS" | "COMPLETED")}
            >
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
            </Select>
          </Field>

          {/* Optional GL Customer Receipt */}
          <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3.5">
            <label className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <input
                type="checkbox"
                checked={postReceiptEnabled}
                onChange={(e) => setPostReceiptEnabled(e.target.checked)}
              />
              <Receipt className="h-3.5 w-3.5 text-primary" />
              Post GL Customer Receipt (Dr 1000 Cash / 1010 Bank · Cr 1100 AR)
            </label>
            {postReceiptEnabled && (
              <div className="space-y-3 pt-1">
                <Field label="Customer Party" htmlFor="ci-rcpt-party" required>
                  <Select
                    id="ci-rcpt-party"
                    value={receiptPartyId}
                    onChange={(e) => {
                      const nextPartyId = e.target.value;
                      setReceiptPartyId(nextPartyId);
                      const matchingStop = checkInStops.find(
                        (s) => s.partyId === nextPartyId && !s.paymentId
                      );
                      setReceiptStopSeq(
                        matchingStop?.sequence ? String(matchingStop.sequence) : ""
                      );
                      if (matchingStop?.targetCollection) {
                        setReceiptAmount(matchingStop.targetCollection);
                      }
                    }}
                    required
                  >
                    <option value="">Select customer...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label={`Receipt Amount (${currencyCode})`} htmlFor="ci-rcpt-amt" required>
                    <Input
                      id="ci-rcpt-amt"
                      value={receiptAmount}
                      onChange={(e) => setReceiptAmount(e.target.value)}
                      className="text-right font-mono tabular-nums"
                      required
                    />
                  </Field>
                  <Field label="Tender Ledger" htmlFor="ci-rcpt-mode">
                    <Select
                      id="ci-rcpt-mode"
                      value={receiptMode}
                      onChange={(e) => setReceiptMode(e.target.value as "CASH" | "BANK")}
                    >
                      <option value="CASH">Cash-in-Hand (1000)</option>
                      <option value="BANK">Bank Account (1010)</option>
                    </Select>
                  </Field>
                </div>
                <Field label="UTR / Cash Slip Ref" htmlFor="ci-rcpt-ref">
                  <Input
                    id="ci-rcpt-ref"
                    placeholder="Optional receipt reference"
                    value={receiptRef}
                    onChange={(e) => setReceiptRef(e.target.value)}
                    className="font-mono"
                  />
                </Field>
              </div>
            )}
          </div>

          <Field label="Field Notes" htmlFor="ci-notes">
            <Input
              id="ci-notes"
              placeholder="Outlets visited, orders taken, or payment receipt refs"
              value={checkInNotes}
              onChange={(e) => setCheckInNotes(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
