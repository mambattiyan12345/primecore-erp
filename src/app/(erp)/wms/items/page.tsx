"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";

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

function SkuBarcode({ sku }: { sku: string }) {
  const bars = sku.split("").flatMap((ch) => {
    const code = ch.charCodeAt(0);
    return [1 + (code % 3), 1 + ((code >> 2) % 2), 1 + ((code >> 4) % 3)];
  });
  return (
    <svg width={Math.min(120, bars.length * 3)} height="22" className="bg-white p-0.5 rounded border">
      {bars.map((w, idx) => {
        const x = bars.slice(0, idx).reduce((a, b) => a + b + 1, 2);
        return idx % 2 === 0 ? <rect key={idx} x={x} y={2} width={w} height={18} fill="#111" /> : null;
      })}
    </svg>
  );
}

export default function WmsItemsPage() {
  const [items, setItems] = useState<ItemRow[]>([]);
  const [uoms, setUoms] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [conversions, setConversions] = useState<Array<{ id: string; factor: string; fromUom: { code: string }; toUom: { code: string } }>>([]);
  const [priceLists, setPriceLists] = useState<Array<{ id: string; name: string; currencyCode: string; prices: Array<{ id: string; unitPrice: string; item: { sku: string; name: string } }> }>>([]);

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
  const [loading, setLoading] = useState(true);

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
    if (res.ok) {
      setSku("");
      setName("");
      await load();
    }
  }

  async function handleCreateUom(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/wms/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "UOM", code: uomCode, name: uomName }),
    });
    setUomCode("");
    setUomName("");
    await load();
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/wms/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "CATEGORY", name: catName }),
    });
    setCatName("");
    await load();
  }

  async function handleCreateConversion(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/wms/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "UOM_CONVERSION", fromUomId: convFrom, toUomId: convTo, factor: convFactor }),
    });
    await load();
  }

  async function handleCreatePriceList(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/wms/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "PRICE_LIST", name: plName }),
    });
    setPlName("");
    await load();
  }

  async function handleSetItemPrice(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/wms/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "ITEM_PRICE", priceListId: plId, itemId: plItemId, unitPrice: plPrice }),
    });
    await load();
  }

  const columns: ColumnDef<ItemRow>[] = [
    { accessorKey: "sku", header: "SKU" },
    { id: "barcode", header: "Barcode", cell: ({ row }) => <SkuBarcode sku={row.original.sku} /> },
    { accessorKey: "name", header: "Item Name" },
    { accessorKey: "itemType", header: "Type", cell: ({ row }) => <Badge variant="outline">{row.original.itemType}</Badge> },
    { id: "cat", header: "Category", cell: ({ row }) => row.original.category?.name ?? "—" },
    { id: "uom", header: "UoM", cell: ({ row }) => row.original.uom.code },
    { accessorKey: "valuationMethod", header: "Valuation" },
    { accessorKey: "onHandQty", header: "On Hand" },
    { accessorKey: "inventoryValue", header: "Stock Value" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Items, Multi-UoM, Categories, Price Lists &amp; Barcodes</h1>
        <p className="text-xs text-muted-foreground">FIFO &amp; Weighted Average costing, alternate UoM conversions &amp; channel price lists</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">UoMs &amp; Categories</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <form onSubmit={handleCreateUom} className="grid grid-cols-3 gap-2">
              <Input required placeholder="BOX" value={uomCode} onChange={(e) => setUomCode(e.target.value.toUpperCase())} />
              <Input required placeholder="Box (12 pcs)" value={uomName} onChange={(e) => setUomName(e.target.value)} />
              <Button type="submit" variant="outline">Add UoM</Button>
            </form>
            <form onSubmit={handleCreateCategory} className="grid grid-cols-3 gap-2">
              <Input required placeholder="Category Name" value={catName} onChange={(e) => setCatName(e.target.value)} className="col-span-2" />
              <Button type="submit" variant="outline">Add Cat</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Compound UoM Conversion</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <form onSubmit={handleCreateConversion} className="grid grid-cols-4 gap-2">
              <Select value={convFrom} onChange={(e) => setConvFrom(e.target.value)}>
                {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
              </Select>
              <Select value={convTo} onChange={(e) => setConvTo(e.target.value)}>
                {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
              </Select>
              <Input value={convFactor} onChange={(e) => setConvFactor(e.target.value)} placeholder="Factor" />
              <Button type="submit" variant="outline">Map</Button>
            </form>
            <div className="text-[11px] text-muted-foreground">
              {conversions.map((c) => `1 ${c.fromUom.code} = ${c.factor} ${c.toUom.code}`).join(" | ") || "No conversions yet"}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Price Lists</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <form onSubmit={handleCreatePriceList} className="flex gap-2">
              <Input required placeholder="Wholesale Price List" value={plName} onChange={(e) => setPlName(e.target.value)} />
              <Button type="submit" variant="outline">Create</Button>
            </form>
            {priceLists.length > 0 && items.length > 0 && (
              <form onSubmit={handleSetItemPrice} className="grid grid-cols-4 gap-1">
                <Select value={plId} onChange={(e) => setPlId(e.target.value)}>
                  {priceLists.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
                </Select>
                <Select value={plItemId} onChange={(e) => setPlItemId(e.target.value)}>
                  {items.map((it) => <option key={it.id} value={it.id}>{it.sku}</option>)}
                </Select>
                <Input value={plPrice} onChange={(e) => setPlPrice(e.target.value)} />
                <Button type="submit" variant="outline">Set</Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add Inventory Item</CardTitle>
          <CardDescription>Auto-generates barcode strip for WMS &amp; POS lookup</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-4 text-xs">
            <Input required placeholder="SKU (FG-101)" value={sku} onChange={(e) => setSku(e.target.value)} />
            <Input required placeholder="Item Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Select value={itemType} onChange={(e) => setItemType(e.target.value)}>
              <option value="FINISHED_GOOD">Finished Good</option>
              <option value="RAW_MATERIAL">Raw Material</option>
              <option value="SUB_ASSEMBLY">Sub-Assembly</option>
              <option value="CONSUMABLE">Consumable</option>
              <option value="SERVICE">Service</option>
            </Select>
            <Select value={uomId} onChange={(e) => setUomId(e.target.value)}>
              {uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
            </Select>
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">No Category</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Select value={valuationMethod} onChange={(e) => setValuationMethod(e.target.value)}>
              <option value="WEIGHTED_AVG">Weighted Avg</option>
              <option value="FIFO">FIFO</option>
            </Select>
            <Input value={standardCost} onChange={(e) => setStandardCost(e.target.value)} placeholder="Std Cost" />
            <div className="flex gap-2">
              <Input value={sellingPrice} onChange={(e) => setSellingPrice(e.target.value)} placeholder="Sell Price" />
              <Button type="submit">Add</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <DataGrid columns={columns} data={items} loading={loading} searchPlaceholder="Search items by SKU or name..." />
    </div>
  );
}
