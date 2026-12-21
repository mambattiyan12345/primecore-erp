"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Layers, Package, Plus, Ruler, Tag } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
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

interface ItemRow {
  id: string;
  sku: string;
  name: string;
  itemType: string;
  valuationMethod: string;
  standardCost: string;
  sellingPrice: string;
  onHandQty: string;
  inventoryValue: string;
  uom: { code: string };
  category: { name: string } | null;
}

interface UomRow {
  id: string;
  code: string;
  name: string;
}

interface CategoryRow {
  id: string;
  name: string;
}

interface ConversionRow {
  id: string;
  factor: string;
  fromUom: { code: string };
  toUom: { code: string };
}

interface PriceListRow {
  id: string;
  name: string;
  currencyCode: string;
  prices: Array<{
    id: string;
    unitPrice: string;
    item: { sku: string; name: string };
  }>;
}

const ITEM_TYPE_FILTERS = [
  "ALL",
  "FINISHED_GOOD",
  "RAW_MATERIAL",
  "SUB_ASSEMBLY",
  "CONSUMABLE",
  "SERVICE",
] as const;

function SkuBarcode({ sku }: { sku: string }) {
  const bars = sku.split("").flatMap((ch) => {
    const code = ch.charCodeAt(0);
    return [1 + (code % 3), 1 + ((code >> 2) % 2), 1 + ((code >> 4) % 3)];
  });
  const totalWidth = Math.min(116, bars.reduce((acc, w) => acc + w + 1, 4));
  let cursor = 2;

  return (
    <svg
      width={totalWidth}
      height="22"
      viewBox={`0 0 ${totalWidth} 22`}
      className="rounded border border-border bg-card p-0.5 text-foreground"
      role="img"
      aria-label={`Barcode for ${sku}`}
    >
      {bars.map((w, idx) => {
        const x = cursor;
        cursor += w + 1;
        if (idx % 2 !== 0 || x + w > totalWidth - 1) return null;
        return <rect key={idx} x={x} y={2} width={w} height={18} fill="currentColor" />;
      })}
    </svg>
  );
}

export default function WmsItemsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [items, setItems] = useState<ItemRow[]>([]);
  const [uoms, setUoms] = useState<UomRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [conversions, setConversions] = useState<ConversionRow[]>([]);
  const [priceLists, setPriceLists] = useState<PriceListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState<(typeof ITEM_TYPE_FILTERS)[number]>("ALL");

  const [itemDrawerOpen, setItemDrawerOpen] = useState(false);
  const [uomModalOpen, setUomModalOpen] = useState(false);
  const [priceListModalOpen, setPriceListModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [itemType, setItemType] = useState("FINISHED_GOOD");
  const [uomId, setUomId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [valuationMethod, setValuationMethod] = useState("WEIGHTED_AVG");
  const [standardCost, setStandardCost] = useState("500");
  const [sellingPrice, setSellingPrice] = useState("850");

  const [uomCode, setUomCode] = useState("");
  const [uomName, setUomName] = useState("");
  const [catName, setCatName] = useState("");
  const [convFrom, setConvFrom] = useState("");
  const [convTo, setConvTo] = useState("");
  const [convFactor, setConvFactor] = useState("12");

  const [plName, setPlName] = useState("");
  const [plId, setPlId] = useState("");
  const [plItemId, setPlItemId] = useState("");
  const [plPrice, setPlPrice] = useState("799");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/wms/items");
      if (res.ok) {
        const data = await res.json();
        setItems(data.items ?? []);
        setUoms(data.uoms ?? []);
        setCategories(data.categories ?? []);
        setConversions(data.conversions ?? []);
        setPriceLists(data.priceLists ?? []);
        if (!uomId && data.uoms?.[0]) setUomId(data.uoms[0].id);
        if (!convFrom && data.uoms?.[0]) setConvFrom(data.uoms[0].id);
        if (!convTo && data.uoms?.[0]) setConvTo(data.uoms[data.uoms.length - 1].id);
        if (!plId && data.priceLists?.[0]) setPlId(data.priceLists[0].id);
        if (!plItemId && data.items?.[0]) setPlItemId(data.items[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku,
          name,
          itemType,
          uomId,
          categoryId: categoryId || null,
          valuationMethod,
          standardCost,
          sellingPrice,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to create item");
        return;
      }
      setSku("");
      setName("");
      setItemDrawerOpen(false);
      setMessage("Inventory item added.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateUom(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "UOM", code: uomCode, name: uomName }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to add unit of measure");
        return;
      }
      setUomCode("");
      setUomName("");
      setMessage("Unit of measure added.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "CATEGORY", name: catName }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to add category");
        return;
      }
      setCatName("");
      setMessage("Category added.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateConversion(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "UOM_CONVERSION",
          fromUomId: convFrom,
          toUomId: convTo,
          factor: convFactor,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to save UoM conversion");
        return;
      }
      setMessage("UoM conversion saved.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePriceList(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "PRICE_LIST", name: plName }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to create price list");
        return;
      }
      setPlName("");
      setMessage("Price list created.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSetItemPrice(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ITEM_PRICE",
          priceListId: plId,
          itemId: plItemId,
          unitPrice: plPrice,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to set item price");
        return;
      }
      setMessage("Item price updated.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const filteredItems = useMemo(() => {
    if (typeFilter === "ALL") return items;
    return items.filter((item) => item.itemType === typeFilter);
  }, [items, typeFilter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: items.length };
    for (const item of items) {
      map[item.itemType] = (map[item.itemType] ?? 0) + 1;
    }
    return map;
  }, [items]);

  const totalInventoryValue = useMemo(
    () => items.reduce((sum, item) => sum + Number(item.inventoryValue || 0), 0),
    [items]
  );

  const totalOnHand = useMemo(
    () => items.reduce((sum, item) => sum + Number(item.onHandQty || 0), 0),
    [items]
  );

  const columns: ColumnDef<ItemRow>[] = [
    {
      accessorKey: "sku",
      header: "SKU",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.sku}</span>
      ),
    },
    {
      id: "barcode",
      header: "Barcode",
      enableSorting: false,
      cell: ({ row }) => <SkuBarcode sku={row.original.sku} />,
    },
    {
      accessorKey: "name",
      header: "Item Name",
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.name}</div>
          <div className="text-[11px] text-muted-foreground">
            {row.original.category?.name ?? "Uncategorized"}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "itemType",
      header: "Type",
      cell: ({ row }) => (
        <Badge variant={statusBadgeVariant(row.original.itemType)} dot>
          {humanizeEnum(row.original.itemType)}
        </Badge>
      ),
    },
    {
      id: "uom",
      header: "UoM",
      accessorFn: (row) => row.uom.code,
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">{row.original.uom.code}</span>
      ),
    },
    {
      accessorKey: "valuationMethod",
      header: "Valuation",
      cell: ({ row }) => (
        <Badge variant="secondary">{humanizeEnum(row.original.valuationMethod)}</Badge>
      ),
    },
    {
      accessorKey: "standardCost",
      header: "Std Cost",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.standardCost || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatCurrency(row.original.standardCost, currencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "sellingPrice",
      header: "Sell Price",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.sellingPrice || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.sellingPrice, currencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "onHandQty",
      header: "On Hand",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.onHandQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatQuantity(row.original.onHandQty)}
        </span>
      ),
    },
    {
      accessorKey: "inventoryValue",
      header: "Stock Value",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.inventoryValue || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatCurrency(row.original.inventoryValue, currencyCode)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Items & Pricing"
        description="Manage inventory SKUs, FIFO & weighted-average costing, multi-UoM conversions, categories, channel price lists, and barcodes."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {items.length} {items.length === 1 ? "SKU" : "SKUs"}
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
                setUomModalOpen(true);
              }}
            >
              <Ruler className="h-3.5 w-3.5" />
              UoMs &amp; Categories
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setPriceListModalOpen(true);
              }}
            >
              <Tag className="h-3.5 w-3.5" />
              Price Lists
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setItemDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Item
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
                <span>Active SKUs</span>
                <Package className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(items.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {categories.length} categories configured
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Inventory Valuation</span>
                <Layers className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalInventoryValue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {formatQuantity(totalOnHand)} total units on hand
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Units of Measure</span>
                <Ruler className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(uoms.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {conversions.length} compound conversions
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Price Lists</span>
                <Tag className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(priceLists.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {priceLists.reduce((sum, pl) => sum + pl.prices.length, 0)} SKU overrides
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {ITEM_TYPE_FILTERS.map((type) => {
          const active = typeFilter === type;
          const count = counts[type] ?? 0;
          return (
            <button
              key={type}
              type="button"
              onClick={() => setTypeFilter(type)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{type === "ALL" ? "All Items" : humanizeEnum(type)}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                    : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <DataGrid
        columns={columns}
        data={filteredItems}
        loading={loading}
        searchPlaceholder="Search items by SKU, name, or category..."
        emptyTitle="No matching items found"
        emptyDescription="Add an inventory item to start tracking stock, costing, and barcodes."
        emptyAction={
          <Button size="sm" onClick={() => setItemDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Item
          </Button>
        }
      />

      {!loading && (conversions.length > 0 || priceLists.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Compound UoM Conversions</CardTitle>
              <CardDescription>Alternate unit conversion rules used across purchasing and sales</CardDescription>
            </CardHeader>
            <CardContent>
              {conversions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No conversion rules defined yet.</p>
              ) : (
                <div className="divide-y divide-border/70 rounded-md border border-border">
                  {conversions.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-foreground">1 {c.fromUom.code}</span>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        = {formatQuantity(c.factor)} {c.toUom.code}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Channel Price Lists</CardTitle>
              <CardDescription>Active price books and SKU-level price overrides</CardDescription>
            </CardHeader>
            <CardContent>
              {priceLists.length === 0 ? (
                <p className="text-xs text-muted-foreground">No price lists created yet.</p>
              ) : (
                <div className="divide-y divide-border/70 rounded-md border border-border">
                  {priceLists.map((pl) => (
                    <div
                      key={pl.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{pl.name}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {pl.currencyCode || currencyCode}
                        </div>
                      </div>
                      <Badge variant="secondary" className="tabular-nums">
                        {pl.prices.length} {pl.prices.length === 1 ? "price" : "prices"}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <SlideOver
        open={itemDrawerOpen}
        onClose={() => setItemDrawerOpen(false)}
        title="Add Inventory Item"
        description="Configure SKU metadata, valuation method, and pricing. Barcodes are auto-generated."
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setItemDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-item-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Item"}
            </Button>
          </>
        }
      >
        <form id="create-item-form" onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="SKU" htmlFor="item-sku" required>
              <Input
                id="item-sku"
                required
                placeholder="e.g. FG-101"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Item Type" htmlFor="item-type">
              <Select
                id="item-type"
                value={itemType}
                onChange={(e) => setItemType(e.target.value)}
              >
                <option value="FINISHED_GOOD">Finished Good</option>
                <option value="RAW_MATERIAL">Raw Material</option>
                <option value="SUB_ASSEMBLY">Sub-Assembly</option>
                <option value="CONSUMABLE">Consumable</option>
                <option value="SERVICE">Service</option>
              </Select>
            </Field>
          </div>

          <Field label="Item Name" htmlFor="item-name" required>
            <Input
              id="item-name"
              required
              placeholder="e.g. Hydraulic Control Valve"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Base Unit of Measure" htmlFor="item-uom" required>
              <Select id="item-uom" value={uomId} onChange={(e) => setUomId(e.target.value)}>
                {uoms.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Category" htmlFor="item-category">
              <Select
                id="item-category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">No Category</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Valuation Method" htmlFor="item-valuation">
            <Select
              id="item-valuation"
              value={valuationMethod}
              onChange={(e) => setValuationMethod(e.target.value)}
            >
              <option value="WEIGHTED_AVG">Weighted Avg</option>
              <option value="FIFO">FIFO</option>
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Standard Cost (${currencyCode})`} htmlFor="item-std-cost">
              <Input
                id="item-std-cost"
                value={standardCost}
                onChange={(e) => setStandardCost(e.target.value)}
                placeholder="500"
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Selling Price (${currencyCode})`} htmlFor="item-sell-price">
              <Input
                id="item-sell-price"
                value={sellingPrice}
                onChange={(e) => setSellingPrice(e.target.value)}
                placeholder="850"
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      <Modal
        open={uomModalOpen}
        onClose={() => setUomModalOpen(false)}
        title="Units of Measure & Categories"
        description="Configure base units, item categories, and compound UoM conversion factors."
        size="lg"
        footer={
          <Button type="button" variant="outline" size="sm" onClick={() => setUomModalOpen(false)}>
            Done
          </Button>
        }
      >
        <div className="space-y-5">
          <form onSubmit={handleCreateUom} className="space-y-3 rounded-lg border border-border p-4">
            <h3 className="text-xs font-semibold text-foreground">Add Unit of Measure</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="UoM Code" htmlFor="uom-code" required>
                <Input
                  id="uom-code"
                  required
                  placeholder="BOX"
                  value={uomCode}
                  onChange={(e) => setUomCode(e.target.value.toUpperCase())}
                  className="font-mono"
                />
              </Field>
              <Field label="UoM Name" htmlFor="uom-name" required>
                <Input
                  id="uom-name"
                  required
                  placeholder="Box (12 pcs)"
                  value={uomName}
                  onChange={(e) => setUomName(e.target.value)}
                />
              </Field>
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm" variant="outline" disabled={submitting}>
                Add UoM
              </Button>
            </div>
          </form>

          <form
            onSubmit={handleCreateCategory}
            className="space-y-3 rounded-lg border border-border p-4"
          >
            <h3 className="text-xs font-semibold text-foreground">Add Item Category</h3>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field label="Category Name" htmlFor="cat-name" required className="flex-1">
                <Input
                  id="cat-name"
                  required
                  placeholder="e.g. Raw Metals"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                />
              </Field>
              <Button type="submit" size="sm" variant="outline" disabled={submitting}>
                Add Category
              </Button>
            </div>
          </form>

          <form
            onSubmit={handleCreateConversion}
            className="space-y-3 rounded-lg border border-border p-4"
          >
            <h3 className="text-xs font-semibold text-foreground">Compound UoM Conversion</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="From UoM" htmlFor="conv-from">
                <Select
                  id="conv-from"
                  value={convFrom}
                  onChange={(e) => setConvFrom(e.target.value)}
                >
                  {uoms.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="To UoM" htmlFor="conv-to">
                <Select id="conv-to" value={convTo} onChange={(e) => setConvTo(e.target.value)}>
                  {uoms.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field label="Conversion Factor" htmlFor="conv-factor" className="flex-1">
                <Input
                  id="conv-factor"
                  value={convFactor}
                  onChange={(e) => setConvFactor(e.target.value)}
                  placeholder="12"
                  className="text-right font-mono tabular-nums"
                />
              </Field>
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={submitting || !convFrom || !convTo}
              >
                Map Conversion
              </Button>
            </div>
            {conversions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {conversions.map((c) => (
                  <Badge key={c.id} variant="secondary" className="font-mono tabular-nums">
                    1 {c.fromUom.code} = {formatQuantity(c.factor)} {c.toUom.code}
                  </Badge>
                ))}
              </div>
            )}
          </form>
        </div>
      </Modal>

      <Modal
        open={priceListModalOpen}
        onClose={() => setPriceListModalOpen(false)}
        title="Price Lists & SKU Pricing"
        description="Create channel price lists and assign item-specific selling prices."
        size="lg"
        footer={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setPriceListModalOpen(false)}
          >
            Done
          </Button>
        }
      >
        <div className="space-y-5">
          <form
            onSubmit={handleCreatePriceList}
            className="space-y-3 rounded-lg border border-border p-4"
          >
            <h3 className="text-xs font-semibold text-foreground">Create Price List</h3>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field label="Price List Name" htmlFor="pl-name" required className="flex-1">
                <Input
                  id="pl-name"
                  required
                  placeholder="e.g. Wholesale Price List"
                  value={plName}
                  onChange={(e) => setPlName(e.target.value)}
                />
              </Field>
              <Button type="submit" size="sm" disabled={submitting}>
                Create List
              </Button>
            </div>
          </form>

          {priceLists.length > 0 && items.length > 0 && (
            <form
              onSubmit={handleSetItemPrice}
              className="space-y-3 rounded-lg border border-border p-4"
            >
              <h3 className="text-xs font-semibold text-foreground">Set Item Price Override</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Price List" htmlFor="pl-select">
                  <Select id="pl-select" value={plId} onChange={(e) => setPlId(e.target.value)}>
                    {priceLists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Item SKU" htmlFor="pl-item">
                  <Select
                    id="pl-item"
                    value={plItemId}
                    onChange={(e) => setPlItemId(e.target.value)}
                  >
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.sku} — {it.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Field label={`Unit Price (${currencyCode})`} htmlFor="pl-price" className="flex-1">
                  <Input
                    id="pl-price"
                    value={plPrice}
                    onChange={(e) => setPlPrice(e.target.value)}
                    className="text-right font-mono tabular-nums"
                  />
                </Field>
                <Button type="submit" size="sm" variant="outline" disabled={submitting}>
                  Set Price
                </Button>
              </div>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
}
