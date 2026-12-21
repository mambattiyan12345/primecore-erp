"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowDownToLine, ArrowUpFromLine, PackageCheck, Printer, QrCode, Truck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatDateShort,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface GodownOption {
  id: string;
  code: string;
  name: string;
  bins: Array<{ id: string; binCode: string }>;
}

interface ItemOption {
  id: string;
  sku: string;
  name: string;
  standardCost: string;
}

interface PutawayRow {
  id: string;
  taskNumber: string;
  status: string;
  godown: { name: string };
}

interface PicklistRow {
  id: string;
  pickNumber: string;
  status: string;
  godown: { name: string };
}

interface ShipmentRow {
  id: string;
  shipmentNumber: string;
  carrierName: string;
  trackingNumber: string | null;
  pkg: { id: string; packageNumber: string } | null;
}

interface BatchRow {
  id: string;
  batchNumber: string;
  qtyOnHand: string;
  expiryDate: string | null;
  item: { sku: string };
}

interface SerialRow {
  id: string;
  serialCode: string;
  status: string;
  item: { sku: string };
}

type OpsTab = "PUTAWAYS" | "PICKLISTS" | "SHIPMENTS" | "BATCHES" | "SERIALS";

export default function PutawaysPickShipPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [godowns, setGodowns] = useState<GodownOption[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [putaways, setPutaways] = useState<PutawayRow[]>([]);
  const [picklists, setPicklists] = useState<PicklistRow[]>([]);
  const [shipments, setShipments] = useState<ShipmentRow[]>([]);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [serials, setSerials] = useState<SerialRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<OpsTab>("PUTAWAYS");

  const [putawayDrawerOpen, setPutawayDrawerOpen] = useState(false);
  const [shipDrawerOpen, setShipDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [godownId, setGodownId] = useState("");
  const [binId, setBinId] = useState("");
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("25");
  const [unitCost, setUnitCost] = useState("1200");
  const [batchNumber, setBatchNumber] = useState("BATCH-2026-01");
  const [carrierName, setCarrierName] = useState("BlueDart Express");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [gRes, iRes, oRes] = await Promise.all([
        fetch("/api/wms/godowns"),
        fetch("/api/wms/items"),
        fetch("/api/wms/operations"),
      ]);
      if (gRes.ok) {
        const gd = await gRes.json();
        setGodowns(gd.godowns ?? []);
        if (!godownId && gd.godowns?.[0]) {
          setGodownId(gd.godowns[0].id);
          if (gd.godowns[0].bins?.[0]) setBinId(gd.godowns[0].bins[0].id);
        }
      }
      if (iRes.ok) {
        const id = await iRes.json();
        setItems(id.items ?? []);
        if (!itemId && id.items?.[0]) setItemId(id.items[0].id);
      }
      if (oRes.ok) {
        const od = await oRes.json();
        setPutaways(od.putaways ?? []);
        setPicklists(od.picklists ?? []);
        setShipments(od.shipments ?? []);
        setBatches(od.batches ?? []);
        setSerials(od.serials ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeBins = godowns.find((g) => g.id === godownId)?.bins ?? [];

  async function handlePutaway(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "PUTAWAY",
          godownId,
          lines: [
            {
              itemId,
              targetBinId: binId,
              quantity,
              unitCost,
              batchNumber: batchNumber || undefined,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Putaway failed");
        return;
      }
      setPutawayDrawerOpen(false);
      setMessage("Inbound putaway completed.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePickShip(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "PICK_SHIP",
          godownId,
          carrierName,
          trackingNumber: trackingNumber || undefined,
          lines: [
            {
              itemId,
              sourceBinId: binId,
              quantity,
              batchNumber: batchNumber || undefined,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Pick/Ship failed");
        return;
      }
      setShipDrawerOpen(false);
      setTrackingNumber("");
      setMessage("Order picked, packed, and shipped.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const putawayColumns: ColumnDef<PutawayRow>[] = [
    {
      accessorKey: "taskNumber",
      header: "Task Number",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.taskNumber}
        </span>
      ),
    },
    {
      id: "godown",
      header: "Godown",
      accessorFn: (row) => row.godown.name,
      cell: ({ row }) => <span className="text-xs text-foreground">{row.original.godown.name}</span>,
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

  const picklistColumns: ColumnDef<PicklistRow>[] = [
    {
      accessorKey: "pickNumber",
      header: "Picklist Number",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.pickNumber}
        </span>
      ),
    },
    {
      id: "godown",
      header: "Godown",
      accessorFn: (row) => row.godown.name,
      cell: ({ row }) => <span className="text-xs text-foreground">{row.original.godown.name}</span>,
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

  const shipmentColumns: ColumnDef<ShipmentRow>[] = [
    {
      accessorKey: "shipmentNumber",
      header: "Shipment #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.shipmentNumber}
        </span>
      ),
    },
    {
      accessorKey: "carrierName",
      header: "Carrier",
      cell: ({ row }) => <span className="text-xs text-foreground">{row.original.carrierName}</span>,
    },
    {
      accessorKey: "trackingNumber",
      header: "Tracking #",
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">
          {row.original.trackingNumber ?? "—"}
        </span>
      ),
    },
    {
      id: "package",
      header: "Package",
      accessorFn: (row) => row.pkg?.packageNumber ?? "",
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">
          {row.original.pkg?.packageNumber ?? "—"}
        </span>
      ),
    },
    {
      id: "actions",
      header: "Packing Slip",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) =>
        row.original.pkg ? (
          <Link href={`/print/package/${row.original.pkg.id}`}>
            <Button size="xs" variant="outline">
              <Printer className="h-3 w-3" />
              Slip
            </Button>
          </Link>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  const batchColumns: ColumnDef<BatchRow>[] = [
    {
      accessorKey: "batchNumber",
      header: "Batch #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.batchNumber}
        </span>
      ),
    },
    {
      id: "sku",
      header: "Item SKU",
      accessorFn: (row) => row.item.sku,
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">{row.original.item.sku}</span>
      ),
    },
    {
      accessorKey: "expiryDate",
      header: "Expiry Date",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {row.original.expiryDate ? formatDateShort(row.original.expiryDate) : "—"}
        </span>
      ),
    },
    {
      accessorKey: "qtyOnHand",
      header: "Qty On Hand",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.qtyOnHand || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatQuantity(row.original.qtyOnHand)}
        </span>
      ),
    },
  ];

  const serialColumns: ColumnDef<SerialRow>[] = [
    {
      accessorKey: "serialCode",
      header: "Serial Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.serialCode}
        </span>
      ),
    },
    {
      id: "sku",
      header: "Item SKU",
      accessorFn: (row) => row.item.sku,
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">{row.original.item.sku}</span>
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
  ];

  const tabs: Array<{ id: OpsTab; label: string; count: number }> = [
    { id: "PUTAWAYS", label: "Putaways", count: putaways.length },
    { id: "PICKLISTS", label: "Picklists", count: picklists.length },
    { id: "SHIPMENTS", label: "Shipments", count: shipments.length },
    { id: "BATCHES", label: "Batches", count: batches.length },
    { id: "SERIALS", label: "Serials", count: serials.length },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Putaways, Pick & Ship"
        description="Execute inbound putaways and outbound pick-pack-ship workflows backed by FIFO/weighted-average stock ledger entries and batch/serial tracking."
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setShipDrawerOpen(true);
              }}
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              Pick, Pack &amp; Ship
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setPutawayDrawerOpen(true);
              }}
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              Inbound Putaway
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
                <span>Putaway Tasks</span>
                <ArrowDownToLine className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(putaways.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Inbound bin allocations</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Picklists</span>
                <PackageCheck className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(picklists.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Outbound wave picks</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Shipments</span>
                <Truck className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(shipments.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Dispatched packages</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Batches &amp; Serials</span>
                <QrCode className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(batches.length + serials.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {batches.length} batches · {serials.length} serials
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {tabs.map((tab) => {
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

      {activeTab === "PUTAWAYS" && (
        <DataGrid
          columns={putawayColumns}
          data={putaways}
          loading={loading}
          searchPlaceholder="Search putaway tasks..."
          emptyTitle="No putaway tasks yet"
          emptyDescription="Complete an inbound putaway to allocate received stock into storage bins."
          emptyAction={
            <Button size="sm" onClick={() => setPutawayDrawerOpen(true)}>
              <ArrowDownToLine className="h-3.5 w-3.5" />
              Inbound Putaway
            </Button>
          }
        />
      )}

      {activeTab === "PICKLISTS" && (
        <DataGrid
          columns={picklistColumns}
          data={picklists}
          loading={loading}
          searchPlaceholder="Search picklists..."
          emptyTitle="No picklists generated"
          emptyDescription="Picklists are created when you execute an outbound Pick, Pack & Ship."
          emptyAction={
            <Button size="sm" variant="outline" onClick={() => setShipDrawerOpen(true)}>
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              Pick, Pack &amp; Ship
            </Button>
          }
        />
      )}

      {activeTab === "SHIPMENTS" && (
        <DataGrid
          columns={shipmentColumns}
          data={shipments}
          loading={loading}
          searchPlaceholder="Search shipments by number, carrier, or tracking..."
          emptyTitle="No shipments dispatched"
          emptyDescription="Ship an outbound order to generate package slips and tracking records."
        />
      )}

      {activeTab === "BATCHES" && (
        <DataGrid
          columns={batchColumns}
          data={batches}
          loading={loading}
          searchPlaceholder="Search batches by batch number or SKU..."
          emptyTitle="No active batches"
          emptyDescription="Batch numbers appear here once stock is received with batch tracking."
        />
      )}

      {activeTab === "SERIALS" && (
        <DataGrid
          columns={serialColumns}
          data={serials}
          loading={loading}
          searchPlaceholder="Search serial numbers or SKUs..."
          emptyTitle="No serial numbers recorded"
          emptyDescription="Serialized inventory items appear here as units are received and tracked."
        />
      )}

      <SlideOver
        open={putawayDrawerOpen}
        onClose={() => setPutawayDrawerOpen(false)}
        title="Complete Inbound Putaway"
        description="Post stock ledger receipt into a target storage bin with optional batch tracking."
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPutawayDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="putaway-form" size="sm" disabled={submitting}>
              {submitting ? "Posting..." : "Complete Putaway"}
            </Button>
          </>
        }
      >
        <form id="putaway-form" onSubmit={handlePutaway} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Godown" htmlFor="pa-godown" required>
              <Select
                id="pa-godown"
                value={godownId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setGodownId(nextId);
                  const nextBins = godowns.find((g) => g.id === nextId)?.bins ?? [];
                  setBinId(nextBins[0]?.id ?? "");
                }}
              >
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Target Bin" htmlFor="pa-bin" required>
              <Select id="pa-bin" value={binId} onChange={(e) => setBinId(e.target.value)}>
                {activeBins.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.binCode}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Item" htmlFor="pa-item" required>
            <Select id="pa-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.sku} — {i.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Quantity" htmlFor="pa-qty" required>
              <Input
                id="pa-qty"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="25"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label={`Unit Cost (${currencyCode})`} htmlFor="pa-cost" required>
              <Input
                id="pa-cost"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                placeholder="1200"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
          <Field label="Batch Number" htmlFor="pa-batch" hint="Optional lot or batch identifier">
            <Input
              id="pa-batch"
              value={batchNumber}
              onChange={(e) => setBatchNumber(e.target.value)}
              placeholder="BATCH-2026-01"
              className="font-mono"
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={shipDrawerOpen}
        onClose={() => setShipDrawerOpen(false)}
        title="Pick, Pack & Ship Out"
        description="Deduct stock from source bin, generate a package slip, and record shipment tracking."
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShipDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="pick-ship-form" size="sm" disabled={submitting}>
              {submitting ? "Dispatching..." : "Pick, Pack & Ship"}
            </Button>
          </>
        }
      >
        <form id="pick-ship-form" onSubmit={handlePickShip} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Godown" htmlFor="ps-godown" required>
              <Select
                id="ps-godown"
                value={godownId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setGodownId(nextId);
                  const nextBins = godowns.find((g) => g.id === nextId)?.bins ?? [];
                  setBinId(nextBins[0]?.id ?? "");
                }}
              >
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Source Bin" htmlFor="ps-bin" required>
              <Select id="ps-bin" value={binId} onChange={(e) => setBinId(e.target.value)}>
                {activeBins.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.binCode}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Item" htmlFor="ps-item" required>
            <Select id="ps-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.sku} — {i.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Quantity" htmlFor="ps-qty" required>
              <Input
                id="ps-qty"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="25"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Batch Number" htmlFor="ps-batch" hint="Optional batch filter">
              <Input
                id="ps-batch"
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                placeholder="BATCH-2026-01"
                className="font-mono"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Carrier Name" htmlFor="ps-carrier" required>
              <Input
                id="ps-carrier"
                value={carrierName}
                onChange={(e) => setCarrierName(e.target.value)}
                placeholder="BlueDart Express"
                required
              />
            </Field>
            <Field label="Tracking Number" htmlFor="ps-tracking" hint="Optional waybill/AWB">
              <Input
                id="ps-tracking"
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                placeholder="e.g. AWB-982341"
                className="font-mono"
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
