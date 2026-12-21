"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { BookOpen, Clock, Factory, Plus, PlayCircle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface ProdOrderRow {
  id: string;
  orderNumber: string;
  targetQty: string;
  completedQty: string;
  status: string;
  item: { sku: string; name: string };
}

interface JobCardRow {
  id: string;
  jobCardNumber: string;
  operationName: string;
  sequence: number;
  plannedMinutes: string;
  actualMinutes: string;
  completedQty: string;
  scrapQty: string;
  status: string;
  productionOrder: { orderNumber: string };
  workCenter: { code: string; name: string };
  timeLogs: Array<{
    id: string;
    workerName: string;
    minutesSpent: string;
    goodQty: string;
    scrapQty: string;
    loggedAt: string;
  }>;
}

interface JournalRow {
  id: string;
  journalNumber: string;
  producedQty: string;
  materialCost: string;
  laborOverheadCost: string;
  totalFinishedCost: string;
  voucher: { voucherNumber: string } | null;
}

type ActiveTab = "ORDERS" | "JOB_CARDS" | "JOURNALS";

export default function ProductionOrdersPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [boms, setBoms] = useState<Array<{ id: string; bomCode: string; name: string }>>([]);
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [orders, setOrders] = useState<ProdOrderRow[]>([]);
  const [jobCards, setJobCards] = useState<JobCardRow[]>([]);
  const [journals, setJournals] = useState<JournalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("ORDERS");

  const [orderDrawerOpen, setOrderDrawerOpen] = useState(false);
  const [jobCardDrawerOpen, setJobCardDrawerOpen] = useState(false);

  const [bomId, setBomId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [targetQty, setTargetQty] = useState("5");
  const [selectedJobCardId, setSelectedJobCardId] = useState("");
  const [workerName, setWorkerName] = useState("Shop Operator 1");
  const [minutesSpent, setMinutesSpent] = useState("45");
  const [goodQty, setGoodQty] = useState("5");
  const [scrapQty, setScrapQty] = useState("0");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [bRes, gRes, aRes, pRes] = await Promise.all([
        fetch("/api/manufacturing/boms"),
        fetch("/api/wms/godowns"),
        fetch("/api/accounting/accounts"),
        fetch("/api/manufacturing/production"),
      ]);
      if (bRes.ok) {
        const bd = await bRes.json();
        setBoms(bd.boms ?? []);
        if (!bomId && bd.boms?.[0]) setBomId(bd.boms[0].id);
      }
      if (gRes.ok) {
        const gd = await gRes.json();
        setGodowns(gd.godowns ?? []);
        if (!godownId && gd.godowns?.[0]) setGodownId(gd.godowns[0].id);
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        setAccounts(ad.accounts ?? []);
      }
      if (pRes.ok) {
        const pd = await pRes.json();
        setOrders(pd.orders ?? []);
        setJobCards(pd.jobCards ?? []);
        setJournals(pd.journals ?? []);
        if (!selectedJobCardId && pd.jobCards?.[0]) setSelectedJobCardId(pd.jobCards[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleReleaseOrder(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/manufacturing/production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ORDER",
          bomId,
          godownId,
          targetQty,
          plannedDate: new Date().toISOString().slice(0, 10),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create production order");
        return;
      }
      setOrderDrawerOpen(false);
      setMessage("Production order released with Job Cards.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogJobCard(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/manufacturing/production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "JOB_CARD_LOG",
          jobCardId: selectedJobCardId,
          workerName,
          minutesSpent,
          goodQty,
          scrapQty,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to log job card");
        return;
      }
      setJobCardDrawerOpen(false);
      setMessage("Shopfloor Job Card time & output logged.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePostJournal(order: ProdOrderRow) {
    setError(null);
    setMessage(null);
    const invAcc = accounts.find((a) => a.code === "1300")?.id ?? accounts[0]?.id;
    const ohAcc = accounts.find((a) => a.code === "6000")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/manufacturing/production", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "JOURNAL",
        productionOrderId: order.id,
        producedQty: order.targetQty,
        postingDate: new Date().toISOString().slice(0, 10),
        inventoryAccountId: invAcc,
        overheadAbsorptionAccountId: ohAcc,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to post production journal");
    } else {
      setMessage("Manufacturing Journal posted (Stock + Balanced Voucher).");
    }
    await load();
  }

  const totalFinishedCost = useMemo(
    () => journals.reduce((sum, j) => sum + Number(j.totalFinishedCost || 0), 0),
    [journals]
  );

  const openOrders = useMemo(
    () => orders.filter((o) => o.status !== "COMPLETED").length,
    [orders]
  );

  const orderColumns: ColumnDef<ProdOrderRow>[] = [
    {
      accessorKey: "orderNumber",
      header: "Order #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.orderNumber}
        </span>
      ),
    },
    {
      id: "item",
      header: "Finished Item",
      accessorFn: (row) => `${row.item.sku} ${row.item.name}`,
      cell: ({ row }) => (
        <div>
          <div className="font-mono text-xs font-medium text-foreground">
            {row.original.item.sku}
          </div>
          <div className="text-[11px] text-muted-foreground">{row.original.item.name}</div>
        </div>
      ),
    },
    {
      accessorKey: "completedQty",
      header: "Completed",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.completedQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.completedQty)}
        </span>
      ),
    },
    {
      accessorKey: "targetQty",
      header: "Target Qty",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.targetQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatQuantity(row.original.targetQty)}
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
      header: "Actions",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) =>
        row.original.status !== "COMPLETED" ? (
          <Button size="xs" onClick={() => handlePostJournal(row.original)}>
            Post Journal
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">Posted</span>
        ),
    },
  ];

  const jobCardColumns: ColumnDef<JobCardRow>[] = [
    {
      accessorKey: "jobCardNumber",
      header: "Job Card #",
      cell: ({ row }) => (
        <div>
          <div className="font-mono text-xs font-medium text-foreground">
            {row.original.jobCardNumber}
          </div>
          <div className="font-mono text-[11px] text-muted-foreground">
            {row.original.productionOrder.orderNumber}
          </div>
        </div>
      ),
    },
    {
      id: "operation",
      header: "Operation",
      accessorFn: (row) => `${row.operationName} ${row.workCenter.code}`,
      cell: ({ row }) => (
        <div>
          <div className="text-xs font-medium text-foreground">
            #{row.original.sequence} {row.original.operationName}
          </div>
          <div className="text-[11px] text-muted-foreground">
            <span className="font-mono">{row.original.workCenter.code}</span> ·{" "}
            {row.original.workCenter.name}
          </div>
        </div>
      ),
    },
    {
      id: "time",
      header: "Actual / Planned (min)",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.actualMinutes || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.actualMinutes, 0)} /{" "}
          {formatQuantity(row.original.plannedMinutes, 0)}
        </span>
      ),
    },
    {
      accessorKey: "completedQty",
      header: "Good Qty",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.completedQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
          {formatQuantity(row.original.completedQty)}
        </span>
      ),
    },
    {
      accessorKey: "scrapQty",
      header: "Scrap Qty",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.scrapQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatQuantity(row.original.scrapQty)}
        </span>
      ),
    },
    {
      id: "lastLog",
      header: "Last Operator Log",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.timeLogs.length > 0 ? (
          <span className="text-[11px] text-muted-foreground">
            {row.original.timeLogs[0].workerName} ({formatQuantity(row.original.timeLogs[0].minutesSpent, 0)}m)
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <Badge
          variant={row.original.status === "COMPLETED" ? "success" : "warning"}
          dot
        >
          {humanizeEnum(row.original.status)}
        </Badge>
      ),
    },
  ];

  const journalColumns: ColumnDef<JournalRow>[] = [
    {
      accessorKey: "journalNumber",
      header: "Journal #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.journalNumber}
        </span>
      ),
    },
    {
      id: "voucher",
      header: "Voucher #",
      accessorFn: (row) => row.voucher?.voucherNumber ?? "—",
      cell: ({ row }) =>
        row.original.voucher?.voucherNumber ? (
          <Badge variant="default" className="font-mono">
            {row.original.voucher.voucherNumber}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      accessorKey: "producedQty",
      header: "Produced Qty",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.producedQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.producedQty)}
        </span>
      ),
    },
    {
      accessorKey: "materialCost",
      header: "Material Cost",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.materialCost || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatCurrency(row.original.materialCost, currencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "laborOverheadCost",
      header: "Labor & OH",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.laborOverheadCost || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatCurrency(row.original.laborOverheadCost, currencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "totalFinishedCost",
      header: "Finished Cost",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.totalFinishedCost || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatCurrency(row.original.totalFinishedCost, currencyCode)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Production Orders & Job Cards"
        description="Release manufacturing orders, log operator job card hours and scrap, and post balanced production costing journals."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {orders.length} {orders.length === 1 ? "order" : "orders"}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={jobCards.length === 0}
              onClick={() => {
                setError(null);
                setJobCardDrawerOpen(true);
              }}
            >
              <Clock className="h-3.5 w-3.5" />
              Log Job Card
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setOrderDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Release Order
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
                <span>Production Orders</span>
                <Factory className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(orders.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {openOrders} open on shopfloor
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Shopfloor Job Cards</span>
                <PlayCircle className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(jobCards.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {jobCards.filter((j) => j.status === "COMPLETED").length} completed
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Posted Journals</span>
                <BookOpen className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(journals.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Stock + voucher posted</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Finished Cost</span>
                <Clock className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalFinishedCost, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Material + labor/overhead</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: "ORDERS", label: "Production Orders", count: orders.length },
            { id: "JOB_CARDS", label: "Shopfloor Job Cards", count: jobCards.length },
            { id: "JOURNALS", label: "Posted Journals", count: journals.length },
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

      {activeTab === "ORDERS" && (
        <DataGrid
          columns={orderColumns}
          data={orders}
          loading={loading}
          searchPlaceholder="Search production orders by number or SKU..."
          emptyTitle="No production orders released"
          emptyDescription="Release a production order from a BOM to auto-create shopfloor job cards."
          emptyAction={
            <Button size="sm" onClick={() => setOrderDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Release Order
            </Button>
          }
        />
      )}

      {activeTab === "JOB_CARDS" && (
        <DataGrid
          columns={jobCardColumns}
          data={jobCards}
          loading={loading}
          searchPlaceholder="Search job cards by number, order, or operation..."
          emptyTitle="No shopfloor job cards"
          emptyDescription="Job cards are generated automatically when you release an order whose BOM has a routing."
        />
      )}

      {activeTab === "JOURNALS" && (
        <DataGrid
          columns={journalColumns}
          data={journals}
          loading={loading}
          searchPlaceholder="Search production journals by number or voucher..."
          emptyTitle="No production journals posted"
          emptyDescription="Post a manufacturing journal from an open production order to capitalize finished goods."
        />
      )}

      <SlideOver
        open={orderDrawerOpen}
        onClose={() => setOrderDrawerOpen(false)}
        title="Release Production Order"
        description="Auto-creates shopfloor Job Cards from the selected BOM routing."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOrderDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="release-order-form" size="sm" disabled={submitting}>
              {submitting ? "Releasing..." : "Release Order"}
            </Button>
          </>
        }
      >
        <form id="release-order-form" onSubmit={handleReleaseOrder} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Bill of Materials" htmlFor="po-bom" required>
            <Select id="po-bom" value={bomId} onChange={(e) => setBomId(e.target.value)}>
              {boms.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bomCode} — {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Target Godown" htmlFor="po-godown" required>
            <Select id="po-godown" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Target Quantity" htmlFor="po-qty" required>
            <Input
              id="po-qty"
              value={targetQty}
              onChange={(e) => setTargetQty(e.target.value)}
              placeholder="5"
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={jobCardDrawerOpen}
        onClose={() => setJobCardDrawerOpen(false)}
        title="Log Shopfloor Job Card"
        description="Capture operator minutes, good output quantity, and scrap quantity for overhead costing."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setJobCardDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="log-jobcard-form"
              size="sm"
              disabled={submitting || !selectedJobCardId}
            >
              {submitting ? "Logging..." : "Log Time"}
            </Button>
          </>
        }
      >
        <form id="log-jobcard-form" onSubmit={handleLogJobCard} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Job Card" htmlFor="jc-select" required>
            <Select
              id="jc-select"
              value={selectedJobCardId}
              onChange={(e) => setSelectedJobCardId(e.target.value)}
            >
              {jobCards.map((jc) => (
                <option key={jc.id} value={jc.id}>
                  {jc.jobCardNumber} — {jc.operationName}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Operator Name" htmlFor="jc-worker" required>
              <Input
                id="jc-worker"
                value={workerName}
                onChange={(e) => setWorkerName(e.target.value)}
                placeholder="Shop Operator 1"
                required
              />
            </Field>
            <Field label="Minutes Spent" htmlFor="jc-minutes" required>
              <Input
                id="jc-minutes"
                value={minutesSpent}
                onChange={(e) => setMinutesSpent(e.target.value)}
                placeholder="45"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Good Quantity" htmlFor="jc-good">
              <Input
                id="jc-good"
                value={goodQty}
                onChange={(e) => setGoodQty(e.target.value)}
                placeholder="5"
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Scrap Quantity" htmlFor="jc-scrap">
              <Input
                id="jc-scrap"
                value={scrapQty}
                onChange={(e) => setScrapQty(e.target.value)}
                placeholder="0"
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
