"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowLeftRight, ClipboardCheck, Package, Warehouse } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import {
  formatDateShort,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface StockCountRow {
  id: string;
  countNumber: string;
  countDate: string;
  voucher: { voucherNumber: string } | null;
}

interface TransferRow {
  id: string;
  transferNumber: string;
  transferDate: string;
  fromGodown: { name: string };
  toGodown: { name: string };
  status: string;
}

type ActiveTab = "COUNTS" | "TRANSFERS";

export default function StockCountsPage() {
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string; onHandQty: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [counts, setCounts] = useState<StockCountRow[]>([]);
  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("COUNTS");

  const [countDrawerOpen, setCountDrawerOpen] = useState(false);
  const [transferDrawerOpen, setTransferDrawerOpen] = useState(false);

  const [godownId, setGodownId] = useState("");
  const [fromGodownId, setFromGodownId] = useState("");
  const [toGodownId, setToGodownId] = useState("");
  const [itemId, setItemId] = useState("");
  const [countedQty, setCountedQty] = useState("20");
  const [transferQty, setTransferQty] = useState("5");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [gRes, iRes, aRes, oRes] = await Promise.all([
        fetch("/api/wms/godowns"),
        fetch("/api/wms/items"),
        fetch("/api/accounting/accounts"),
        fetch("/api/wms/operations"),
      ]);
      if (gRes.ok) {
        const gd = await gRes.json();
        setGodowns(gd.godowns ?? []);
        if (!godownId && gd.godowns?.[0]) setGodownId(gd.godowns[0].id);
        if (!fromGodownId && gd.godowns?.[0]) setFromGodownId(gd.godowns[0].id);
        if (!toGodownId && gd.godowns?.[1]) setToGodownId(gd.godowns[1].id);
      }
      if (iRes.ok) {
        const id = await iRes.json();
        setItems(id.items ?? []);
        if (!itemId && id.items?.[0]) setItemId(id.items[0].id);
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        setAccounts(ad.accounts ?? []);
      }
      if (oRes.ok) {
        const od = await oRes.json();
        setCounts(od.stockCounts ?? []);
        setTransfers(od.transfers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleReconcile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setError(null);
    setSubmitting(true);
    try {
      const invAcc = accounts.find((a) => a.code === "1300")?.id ?? accounts[0]?.id;
      const adjAcc = accounts.find((a) => a.code === "5000")?.id ?? accounts[0]?.id;
      const res = await fetch("/api/wms/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "STOCK_COUNT",
          godownId,
          countDate: new Date().toISOString().slice(0, 10),
          inventoryAccountId: invAcc,
          adjustmentAccountId: adjAcc,
          lines: [{ itemId, countedQty }],
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? "Failed to record stock count");
        return;
      }
      setMsg("Stock count recorded.");
      setCountDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "TRANSFER",
          fromGodownId,
          toGodownId,
          transferDate: new Date().toISOString().slice(0, 10),
          lines: [{ itemId, quantity: transferQty }],
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? "Transfer failed");
        return;
      }
      setMsg(`Transfer ${d.transfer?.transferNumber ?? "posted"}`);
      setTransferDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const countColumns: ColumnDef<StockCountRow>[] = [
    {
      accessorKey: "countNumber",
      header: "Count #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.countNumber}
        </span>
      ),
    },
    {
      accessorKey: "countDate",
      header: "Count Date",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {formatDateShort(row.original.countDate.slice(0, 10))}
        </span>
      ),
    },
    {
      id: "voucher",
      header: "Adjustment Voucher",
      accessorFn: (row) => row.voucher?.voucherNumber ?? "No Variance",
      cell: ({ row }) =>
        row.original.voucher?.voucherNumber ? (
          <Badge variant="default" className="font-mono">
            {row.original.voucher.voucherNumber}
          </Badge>
        ) : (
          <Badge variant="secondary" dot>
            No Variance
          </Badge>
        ),
    },
  ];

  const transferColumns: ColumnDef<TransferRow>[] = [
    {
      accessorKey: "transferNumber",
      header: "Transfer #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.transferNumber}
        </span>
      ),
    },
    {
      accessorKey: "transferDate",
      header: "Transfer Date",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {formatDateShort(row.original.transferDate.slice(0, 10))}
        </span>
      ),
    },
    {
      id: "fromGodown",
      header: "Source Godown",
      accessorFn: (row) => row.fromGodown.name,
      cell: ({ row }) => <span className="text-xs text-foreground">{row.original.fromGodown.name}</span>,
    },
    {
      id: "toGodown",
      header: "Destination Godown",
      accessorFn: (row) => row.toGodown.name,
      cell: ({ row }) => <span className="text-xs text-foreground">{row.original.toGodown.name}</span>,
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
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock Counts & Transfers"
        description="Reconcile physical cycle counts against the stock ledger and execute inter-godown transfers without P&L distortion."
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setTransferDrawerOpen(true);
              }}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Transfer Stock
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setCountDrawerOpen(true);
              }}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Post Stock Count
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
      {msg && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300"
        >
          {msg}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Stock Counts</span>
                <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(counts.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {counts.filter((c) => Boolean(c.voucher)).length} with variance vouchers
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Transfer Orders</span>
                <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(transfers.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Inter-godown stock moves</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Godowns</span>
                <Warehouse className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(godowns.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Eligible transfer nodes</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Tracked SKUs</span>
                <Package className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(items.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Available for cycle counts</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab("COUNTS")}
          className={
            activeTab === "COUNTS"
              ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
              : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          }
        >
          <span>Stock Count History</span>
          <span
            className={
              activeTab === "COUNTS"
                ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
            }
          >
            {counts.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("TRANSFERS")}
          className={
            activeTab === "TRANSFERS"
              ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
              : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          }
        >
          <span>Stock Transfer Orders</span>
          <span
            className={
              activeTab === "TRANSFERS"
                ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
            }
          >
            {transfers.length}
          </span>
        </button>
      </div>

      {activeTab === "COUNTS" ? (
        <DataGrid
          columns={countColumns}
          data={counts}
          loading={loading}
          searchPlaceholder="Search stock counts by number or voucher..."
          emptyTitle="No stock counts recorded"
          emptyDescription="Post a physical stock count to compute variances against ledger balances."
          emptyAction={
            <Button size="sm" onClick={() => setCountDrawerOpen(true)}>
              <ClipboardCheck className="h-3.5 w-3.5" />
              Post Stock Count
            </Button>
          }
        />
      ) : (
        <DataGrid
          columns={transferColumns}
          data={transfers}
          loading={loading}
          searchPlaceholder="Search transfers by number or godown..."
          emptyTitle="No transfer orders yet"
          emptyDescription="Move inventory between godowns without affecting P&L."
          emptyAction={
            <Button size="sm" variant="outline" onClick={() => setTransferDrawerOpen(true)}>
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Transfer Stock
            </Button>
          }
        />
      )}

      <SlideOver
        open={countDrawerOpen}
        onClose={() => setCountDrawerOpen(false)}
        title="Reconcile Physical Stock Count"
        description="Auto-computes variance against the stock ledger and posts an adjustment voucher when needed."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCountDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="stock-count-form" size="sm" disabled={submitting}>
              {submitting ? "Posting..." : "Post Stock Count"}
            </Button>
          </>
        }
      >
        <form id="stock-count-form" onSubmit={handleReconcile} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Godown" htmlFor="sc-godown" required>
            <Select
              id="sc-godown"
              value={godownId}
              onChange={(e) => setGodownId(e.target.value)}
            >
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Item" htmlFor="sc-item" required>
            <Select id="sc-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.sku} — {i.name} (System: {formatQuantity(i.onHandQty)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Physical Counted Quantity" htmlFor="sc-qty" required>
            <Input
              id="sc-qty"
              value={countedQty}
              onChange={(e) => setCountedQty(e.target.value)}
              placeholder="20"
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={transferDrawerOpen}
        onClose={() => setTransferDrawerOpen(false)}
        title="Inter-Godown Transfer Order"
        description="Transfer stock between warehouses without P&L distortion."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTransferDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="transfer-form"
              size="sm"
              disabled={submitting || !fromGodownId || !toGodownId}
            >
              {submitting ? "Transferring..." : "Transfer Stock"}
            </Button>
          </>
        }
      >
        <form id="transfer-form" onSubmit={handleTransfer} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="From Godown" htmlFor="tr-from" required>
              <Select
                id="tr-from"
                value={fromGodownId}
                onChange={(e) => setFromGodownId(e.target.value)}
              >
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="To Godown" htmlFor="tr-to" required>
              <Select
                id="tr-to"
                value={toGodownId}
                onChange={(e) => setToGodownId(e.target.value)}
              >
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Item" htmlFor="tr-item" required>
            <Select id="tr-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.sku} — {i.name} (System: {formatQuantity(i.onHandQty)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Transfer Quantity" htmlFor="tr-qty" required>
            <Input
              id="tr-qty"
              value={transferQty}
              onChange={(e) => setTransferQty(e.target.value)}
              placeholder="5"
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
