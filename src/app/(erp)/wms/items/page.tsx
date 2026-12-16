"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  trackBatch: boolean;
  trackSerial: boolean;
  uom: { code: string };
}

export default function WmsItemsPage() {
  const [items, setItems] = useState<ItemRow[]>([]);
  const [uoms, setUoms] = useState<Array<{ id: string; code: string; name: string }>>([]);

  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [itemType, setItemType] = useState("FINISHED_GOOD");
  const [uomId, setUomId] = useState("");
  const [valuationMethod, setValuationMethod] = useState("WEIGHTED_AVG");
  const [standardCost, setStandardCost] = useState("500");

  async function load() {
    const res = await fetch("/api/wms/items");
    if (res.ok) {
      const data = await res.json();
      setItems(data.items ?? []);
      setUoms(data.uoms ?? []);
      if (!uomId && data.uoms?.[0]) setUomId(data.uoms[0].id);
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
      body: JSON.stringify({ sku, name, itemType, uomId, valuationMethod, standardCost }),
    });
    if (res.ok) {
      setSku("");
      setName("");
      await load();
    }
  }

  const columns: ColumnDef<ItemRow>[] = [
    { accessorKey: "sku", header: "SKU" },
    { accessorKey: "name", header: "Item Name" },
    { accessorKey: "itemType", header: "Type", cell: ({ row }) => <Badge variant="outline">{row.original.itemType}</Badge> },
    { id: "uom", header: "UoM", cell: ({ row }) => row.original.uom.code },
    { accessorKey: "valuationMethod", header: "Valuation" },
    { accessorKey: "onHandQty", header: "On Hand" },
    { accessorKey: "inventoryValue", header: "Stock Value" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Item Master & Live Inventory Valuation</h1>
        <p className="text-xs text-muted-foreground">FIFO & Weighted Average costing with Batch/Serial controls</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add Inventory Item</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-6">
            <Input required placeholder="SKU (FG-101)" value={sku} onChange={(e) => setSku(e.target.value)} />
            <Input required placeholder="Item Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Select value={itemType} onChange={(e) => setItemType(e.target.value)}>
              <option value="FINISHED_GOOD">Finished Good</option>
              <option value="RAW_MATERIAL">Raw Material</option>
              <option value="SUB_ASSEMBLY">Sub-Assembly</option>
              <option value="CONSUMABLE">Consumable</option>
            </Select>
            <Select value={uomId} onChange={(e) => setUomId(e.target.value)}>
              {uoms.map((u) => (
                <option key={u.id} value={u.id}>{u.code}</option>
              ))}
            </Select>
            <Select value={valuationMethod} onChange={(e) => setValuationMethod(e.target.value)}>
              <option value="WEIGHTED_AVG">Weighted Avg</option>
              <option value="FIFO">FIFO</option>
            </Select>
            <div className="flex gap-2">
              <Input value={standardCost} onChange={(e) => setStandardCost(e.target.value)} placeholder="Std Cost" />
              <Button type="submit">Add</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <DataGrid columns={columns} data={items} searchPlaceholder="Search items by SKU or name..." />
    </div>
  );
}
