"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Factory, GitBranch, Layers, Plus, Wrench } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency, formatPercent, formatQuantity } from "@/lib/ui/formatters";

interface WorkCenterRow {
  id: string;
  code: string;
  name: string;
  hourlyLaborRate: string;
  hourlyOverheadRate: string;
}

interface RoutingRow {
  id: string;
  code: string;
  name: string;
  operations: Array<{
    id: string;
    sequence: number;
    operationName: string;
    setupMinutes: string;
    runMinutesPerUnit: string;
    workCenter: { code: string; name: string };
  }>;
}

interface BomRow {
  id: string;
  bomCode: string;
  name: string;
  outputQty: string;
  outputItem: { sku: string; name: string };
  routing: { code: string; name: string } | null;
  components: Array<{
    id: string;
    qtyPerBatch: string;
    scrapPercent: string;
    item: { sku: string; name: string };
  }>;
  byProducts?: Array<{
    id: string;
    qtyPerBatch: string;
    recoveryValue: string;
    item: { sku: string; name: string };
  }>;
}

type ActiveTab = "BOMS" | "WORK_CENTERS" | "ROUTINGS";

export default function BomsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [boms, setBoms] = useState<BomRow[]>([]);
  const [workCenters, setWorkCenters] = useState<WorkCenterRow[]>([]);
  const [routings, setRoutings] = useState<RoutingRow[]>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("BOMS");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [bomDrawerOpen, setBomDrawerOpen] = useState(false);
  const [wcDrawerOpen, setWcDrawerOpen] = useState(false);
  const [rtDrawerOpen, setRtDrawerOpen] = useState(false);

  // Work Center state
  const [wcCode, setWcCode] = useState("");
  const [wcName, setWcName] = useState("");
  const [wcLaborRate, setWcLaborRate] = useState("450");
  const [wcOhRate, setWcOhRate] = useState("250");

  // Routing state
  const [rtCode, setRtCode] = useState("");
  const [rtName, setRtName] = useState("");
  const [rtWcId, setRtWcId] = useState("");
  const [rtOpName, setRtOpName] = useState("CNC Turning & Inspection");
  const [rtSetupMin, setRtSetupMin] = useState("15");
  const [rtRunMin, setRtRunMin] = useState("10");

  // BOM state
  const [bomCode, setBomCode] = useState("");
  const [name, setName] = useState("");
  const [outputItemId, setOutputItemId] = useState("");
  const [routingId, setRoutingId] = useState("");
  const [compItemId, setCompItemId] = useState("");
  const [qtyPerBatch, setQtyPerBatch] = useState("2");
  const [scrapPercent, setScrapPercent] = useState("5");
  const [byProdItemId, setByProdItemId] = useState("");
  const [byProdQty, setByProdQty] = useState("0");
  const [byProdRecovery, setByProdRecovery] = useState("0");

  async function load() {
    setLoading(true);
    try {
      const [bRes, iRes] = await Promise.all([
        fetch("/api/manufacturing/boms"),
        fetch("/api/wms/items"),
      ]);
      if (bRes.ok) {
        const bd = await bRes.json();
        setBoms(bd.boms ?? []);
        setWorkCenters(bd.workCenters ?? []);
        setRoutings(bd.routings ?? []);
        if (!rtWcId && bd.workCenters?.[0]) setRtWcId(bd.workCenters[0].id);
        if (!routingId && bd.routings?.[0]) setRoutingId(bd.routings[0].id);
      }
      if (iRes.ok) {
        const id = await iRes.json();
        setItems(id.items ?? []);
        if (!outputItemId && id.items?.[1]) setOutputItemId(id.items[1].id);
        if (!compItemId && id.items?.[0]) setCompItemId(id.items[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateWorkCenter(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/manufacturing/boms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "WORK_CENTER",
          code: wcCode,
          name: wcName,
          hourlyLaborRate: wcLaborRate,
          hourlyOverheadRate: wcOhRate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create Work Center");
        return;
      }
      setWcCode("");
      setWcName("");
      setWcDrawerOpen(false);
      setMessage("Work Center added.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateRouting(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/manufacturing/boms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ROUTING",
          code: rtCode,
          name: rtName,
          operations: [
            {
              sequence: 10,
              workCenterId: rtWcId,
              operationName: rtOpName,
              setupMinutes: rtSetupMin,
              runMinutesPerUnit: rtRunMin,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create Routing");
        return;
      }
      setRtCode("");
      setRtName("");
      setRtDrawerOpen(false);
      setMessage("Routing created.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateBom(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const hasByProduct = Boolean(byProdItemId && Number(byProdQty) > 0);
      const res = await fetch("/api/manufacturing/boms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "BOM",
          bomCode,
          name,
          outputItemId,
          outputQty: "1",
          routingId: routingId || null,
          components: [{ itemId: compItemId, qtyPerBatch, scrapPercent }],
          byProducts: hasByProduct
            ? [{ itemId: byProdItemId, qtyPerBatch: byProdQty, recoveryValue: byProdRecovery }]
            : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create BOM");
        return;
      }
      setBomCode("");
      setName("");
      setByProdQty("0");
      setByProdRecovery("0");
      setBomDrawerOpen(false);
      setMessage("Bill of Materials created.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const avgHourlyRate = useMemo(() => {
    if (workCenters.length === 0) return 0;
    const total = workCenters.reduce(
      (sum, wc) => sum + Number(wc.hourlyLaborRate || 0) + Number(wc.hourlyOverheadRate || 0),
      0
    );
    return total / workCenters.length;
  }, [workCenters]);

  const totalComponents = useMemo(
    () => boms.reduce((sum, b) => sum + b.components.length, 0),
    [boms]
  );

  const bomColumns: ColumnDef<BomRow>[] = [
    {
      accessorKey: "bomCode",
      header: "BOM Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.bomCode}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "BOM Name",
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.name}</div>
          <div className="text-[11px] text-muted-foreground">
            Output: <span className="font-mono">{row.original.outputItem.sku}</span> ({formatQuantity(row.original.outputQty)} unit)
          </div>
        </div>
      ),
    },
    {
      id: "routing",
      header: "Routing",
      accessorFn: (row) => row.routing?.code ?? "—",
      cell: ({ row }) =>
        row.original.routing ? (
          <Badge variant="secondary" className="font-mono">
            {row.original.routing.code}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">Unassigned</span>
        ),
    },
    {
      id: "components",
      header: "Components",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="space-y-0.5 text-xs">
          {row.original.components.map((c) => (
            <div key={c.id} className="flex items-center gap-1.5 text-muted-foreground">
              <span className="font-mono text-foreground">{c.item.sku}</span>
              <span className="tabular-nums">× {formatQuantity(c.qtyPerBatch)}</span>
              <span className="text-[11px] tabular-nums">({formatPercent(c.scrapPercent)} scrap)</span>
            </div>
          ))}
        </div>
      ),
    },
    {
      id: "byProducts",
      header: "By-Product Recovery",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.byProducts && row.original.byProducts.length > 0 ? (
          <div className="space-y-0.5 text-xs">
            {row.original.byProducts.map((bp) => (
              <div key={bp.id} className="text-emerald-700 dark:text-emerald-400">
                <span className="font-mono">{bp.item.sku}</span>{" "}
                <span className="tabular-nums">
                  × {formatQuantity(bp.qtyPerBatch)} ({formatCurrency(bp.recoveryValue, currencyCode)})
                </span>
              </div>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  const workCenterColumns: ColumnDef<WorkCenterRow>[] = [
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.code}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "Work Center",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      accessorKey: "hourlyLaborRate",
      header: "Labor / hr",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.hourlyLaborRate || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.hourlyLaborRate, currencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "hourlyOverheadRate",
      header: "Overhead / hr",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.hourlyOverheadRate || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.hourlyOverheadRate, currencyCode)}
        </span>
      ),
    },
    {
      id: "combinedRate",
      header: "Total Rate / hr",
      meta: { align: "right" },
      accessorFn: (row) =>
        Number(row.hourlyLaborRate || 0) + Number(row.hourlyOverheadRate || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatCurrency(
            Number(row.original.hourlyLaborRate || 0) +
              Number(row.original.hourlyOverheadRate || 0),
            currencyCode
          )}
        </span>
      ),
    },
  ];

  const routingColumns: ColumnDef<RoutingRow>[] = [
    {
      accessorKey: "code",
      header: "Routing Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.code}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "Routing Name",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      id: "operations",
      header: "Operation Sequence",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1.5">
          {row.original.operations.map((op) => (
            <Badge key={op.id} variant="outline" className="font-mono">
              #{op.sequence} {op.operationName} ({op.workCenter.code})
            </Badge>
          ))}
        </div>
      ),
    },
    {
      id: "opCount",
      header: "Steps",
      meta: { align: "right" },
      accessorFn: (row) => row.operations.length,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.operations.length, 0)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="BOMs, Routings & Work Centers"
        description="Configure multi-level bills of materials, scrap allowances, by-product recovery, production routings, and hourly absorption rates."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {boms.length} {boms.length === 1 ? "BOM" : "BOMs"}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setWcDrawerOpen(true);
              }}
            >
              <Factory className="h-3.5 w-3.5" />
              New Work Center
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setRtDrawerOpen(true);
              }}
            >
              <GitBranch className="h-3.5 w-3.5" />
              New Routing
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setBomDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New BOM
            </Button>
          </>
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
                <span>Bills of Materials</span>
                <Layers className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(boms.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {totalComponents} total component lines
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Work Centers</span>
                <Factory className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(workCenters.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Shopfloor cost stations</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Routings</span>
                <GitBranch className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(routings.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Linked operation sequences</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Avg Rate / hr</span>
                <Wrench className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {workCenters.length > 0 ? formatCurrency(avgHourlyRate, currencyCode) : "—"}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Labor + overhead combined</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: "BOMS", label: "Bills of Materials", count: boms.length },
            { id: "WORK_CENTERS", label: "Work Centers", count: workCenters.length },
            { id: "ROUTINGS", label: "Routings", count: routings.length },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{tab.label}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                    : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                }
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {activeTab === "BOMS" && (
        <DataGrid
          columns={bomColumns}
          data={boms}
          loading={loading}
          searchPlaceholder="Search BOMs by code, name, or output SKU..."
          emptyTitle="No bills of materials yet"
          emptyDescription="Create a BOM to define raw material recipes, scrap rates, and routings."
          emptyAction={
            <Button size="sm" onClick={() => setBomDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New BOM
            </Button>
          }
        />
      )}

      {activeTab === "WORK_CENTERS" && (
        <DataGrid
          columns={workCenterColumns}
          data={workCenters}
          loading={loading}
          searchPlaceholder="Search work centers by code or name..."
          emptyTitle="No work centers defined"
          emptyDescription="Add a work center to track hourly labor and machine overhead absorption."
          emptyAction={
            <Button size="sm" variant="outline" onClick={() => setWcDrawerOpen(true)}>
              <Factory className="h-3.5 w-3.5" />
              New Work Center
            </Button>
          }
        />
      )}

      {activeTab === "ROUTINGS" && (
        <DataGrid
          columns={routingColumns}
          data={routings}
          loading={loading}
          searchPlaceholder="Search routings by code or name..."
          emptyTitle="No routings configured"
          emptyDescription="Create a routing to auto-generate shopfloor job cards from production orders."
          emptyAction={
            <Button size="sm" variant="outline" onClick={() => setRtDrawerOpen(true)}>
              <GitBranch className="h-3.5 w-3.5" />
              New Routing
            </Button>
          }
        />
      )}

      <SlideOver
        open={bomDrawerOpen}
        onClose={() => setBomDrawerOpen(false)}
        title="Create Bill of Materials"
        description="Link finished output item, raw material component, scrap allowance, routing, and optional by-product recovery."
        size="lg"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setBomDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-bom-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save BOM"}
            </Button>
          </>
        }
      >
        <form id="create-bom-form" onSubmit={handleCreateBom} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="BOM Code" htmlFor="bom-code" required>
              <Input
                id="bom-code"
                required
                placeholder="e.g. BOM-002"
                value={bomCode}
                onChange={(e) => setBomCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="BOM Name" htmlFor="bom-name" required>
              <Input
                id="bom-name"
                required
                placeholder="e.g. Gearbox Assembly v2"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Output Item" htmlFor="bom-output" required>
              <Select
                id="bom-output"
                value={outputItemId}
                onChange={(e) => setOutputItemId(e.target.value)}
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} — {i.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Routing" htmlFor="bom-routing" hint="Optional operation routing">
              <Select
                id="bom-routing"
                value={routingId}
                onChange={(e) => setRoutingId(e.target.value)}
              >
                <option value="">No Routing</option>
                {routings.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="space-y-3 rounded-lg border border-border p-4">
            <h3 className="text-xs font-semibold text-foreground">Primary Component</h3>
            <Field label="Component Item" htmlFor="bom-comp" required>
              <Select
                id="bom-comp"
                value={compItemId}
                onChange={(e) => setCompItemId(e.target.value)}
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} — {i.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Quantity per Batch" htmlFor="bom-qty" required>
                <Input
                  id="bom-qty"
                  value={qtyPerBatch}
                  onChange={(e) => setQtyPerBatch(e.target.value)}
                  placeholder="2"
                  className="text-right font-mono tabular-nums"
                />
              </Field>
              <Field label="Scrap Allowance (%)" htmlFor="bom-scrap">
                <Input
                  id="bom-scrap"
                  value={scrapPercent}
                  onChange={(e) => setScrapPercent(e.target.value)}
                  placeholder="5"
                  className="text-right font-mono tabular-nums"
                />
              </Field>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-border p-4">
            <h3 className="text-xs font-semibold text-foreground">
              By-Product / Scrap Recovery (Optional)
            </h3>
            <Field label="By-Product Item" htmlFor="bom-bp-item">
              <Select
                id="bom-bp-item"
                value={byProdItemId}
                onChange={(e) => setByProdItemId(e.target.value)}
              >
                <option value="">None</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} — {i.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="By-Product Qty" htmlFor="bom-bp-qty">
                <Input
                  id="bom-bp-qty"
                  value={byProdQty}
                  onChange={(e) => setByProdQty(e.target.value)}
                  placeholder="0"
                  className="text-right font-mono tabular-nums"
                />
              </Field>
              <Field label={`Recovery Value (${currencyCode})`} htmlFor="bom-bp-recovery">
                <Input
                  id="bom-bp-recovery"
                  value={byProdRecovery}
                  onChange={(e) => setByProdRecovery(e.target.value)}
                  placeholder="0"
                  className="text-right font-mono tabular-nums"
                />
              </Field>
            </div>
          </div>
        </form>
      </SlideOver>

      <SlideOver
        open={wcDrawerOpen}
        onClose={() => setWcDrawerOpen(false)}
        title="Create Work Center"
        description="Define hourly labor and machine overhead absorption rates."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setWcDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-wc-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Center"}
            </Button>
          </>
        }
      >
        <form id="create-wc-form" onSubmit={handleCreateWorkCenter} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Code" htmlFor="wc-code" required>
              <Input
                id="wc-code"
                required
                placeholder="e.g. WC-CNC2"
                value={wcCode}
                onChange={(e) => setWcCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Name" htmlFor="wc-name" required>
              <Input
                id="wc-name"
                required
                placeholder="e.g. CNC Bay 2"
                value={wcName}
                onChange={(e) => setWcName(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Labor Rate / hr (${currencyCode})`} htmlFor="wc-labor" required>
              <Input
                id="wc-labor"
                required
                placeholder="450"
                value={wcLaborRate}
                onChange={(e) => setWcLaborRate(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Overhead Rate / hr (${currencyCode})`} htmlFor="wc-oh" required>
              <Input
                id="wc-oh"
                required
                placeholder="250"
                value={wcOhRate}
                onChange={(e) => setWcOhRate(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      <SlideOver
        open={rtDrawerOpen}
        onClose={() => setRtDrawerOpen(false)}
        title="Create Routing"
        description="Map production operation steps to work centers for shopfloor Job Cards."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRtDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-rt-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Routing"}
            </Button>
          </>
        }
      >
        <form id="create-rt-form" onSubmit={handleCreateRouting} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Routing Code" htmlFor="rt-code" required>
              <Input
                id="rt-code"
                required
                placeholder="e.g. RT-002"
                value={rtCode}
                onChange={(e) => setRtCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Routing Name" htmlFor="rt-name" required>
              <Input
                id="rt-name"
                required
                placeholder="e.g. Precision Machining"
                value={rtName}
                onChange={(e) => setRtName(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Work Center" htmlFor="rt-wc" required>
            <Select id="rt-wc" value={rtWcId} onChange={(e) => setRtWcId(e.target.value)}>
              {workCenters.map((wc) => (
                <option key={wc.id} value={wc.id}>
                  {wc.code} — {wc.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Operation Name" htmlFor="rt-op" required>
            <Input
              id="rt-op"
              required
              placeholder="e.g. CNC Turning & Inspection"
              value={rtOpName}
              onChange={(e) => setRtOpName(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Setup Minutes" htmlFor="rt-setup">
              <Input
                id="rt-setup"
                placeholder="15"
                value={rtSetupMin}
                onChange={(e) => setRtSetupMin(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Run Minutes / Unit" htmlFor="rt-run">
              <Input
                id="rt-run"
                placeholder="10"
                value={rtRunMin}
                onChange={(e) => setRtRunMin(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
