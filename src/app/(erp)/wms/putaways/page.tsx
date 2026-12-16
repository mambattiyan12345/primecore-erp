"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function PutawaysPickShipPage() {
  const [godowns, setGodowns] = useState<Array<{ id: string; code: string; name: string; bins: Array<{ id: string; binCode: string }> }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string; standardCost: string }>>([]);
  const [putaways, setPutaways] = useState<Array<{ id: string; taskNumber: string; status: string; godown: { name: string } }>>([]);
  const [shipments, setShipments] = useState<Array<{ id: string; shipmentNumber: string; carrierName: string; trackingNumber: string | null }>>([]);

  const [godownId, setGodownId] = useState("");
  const [binId, setBinId] = useState("");
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("25");
  const [unitCost, setUnitCost] = useState("1200");
  const [batchNumber, setBatchNumber] = useState("BATCH-2026-01");
  const [carrierName, setCarrierName] = useState("BlueDart Express");
  const [error, setError] = useState<string | null>(null);

  async function load() {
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
      setShipments(od.shipments ?? []);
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
    const res = await fetch("/api/wms/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "PUTAWAY",
        godownId,
        lines: [{ itemId, targetBinId: binId, quantity, unitCost, batchNumber: batchNumber || undefined }],
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Putaway failed");
    await load();
  }

  async function handlePickShip() {
    setError(null);
    const res = await fetch("/api/wms/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "PICK_SHIP",
        godownId,
        carrierName,
        lines: [{ itemId, sourceBinId: binId, quantity, batchNumber: batchNumber || undefined }],
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Pick/Ship failed");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Putaways, Picklists, Packages & Shipments</h1>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Inbound Putaway / Outbound Pick-Pack-Ship</CardTitle>
          <CardDescription>Executes FIFO/Weighted-Avg StockLedgerEntries with Batch tracking</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={handlePutaway} className="grid gap-3 md:grid-cols-6">
            <Select value={godownId} onChange={(e) => setGodownId(e.target.value)}>
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </Select>
            <Select value={binId} onChange={(e) => setBinId(e.target.value)}>
              {activeBins.map((b) => (
                <option key={b.id} value={b.id}>{b.binCode}</option>
              ))}
            </Select>
            <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>
              ))}
            </Select>
            <Input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Qty" />
            <Input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder="Unit Cost" />
            <Input value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} placeholder="Batch #" />
            <Input value={carrierName} onChange={(e) => setCarrierName(e.target.value)} placeholder="Carrier" />
            <div className="flex gap-2 md:col-span-2">
              <Button type="submit">Complete Inbound Putaway</Button>
              <Button type="button" variant="outline" onClick={handlePickShip}>
                Pick, Pack & Ship Out
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Putaway Tasks</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {putaways.map((p) => (
              <div key={p.id} className="flex justify-between rounded border p-2">
                <span><strong>{p.taskNumber}</strong> ({p.godown.name})</span>
                <Badge variant="success">{p.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Dispatched Shipments</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {shipments.map((s) => (
              <div key={s.id} className="flex justify-between rounded border p-2">
                <span><strong>{s.shipmentNumber}</strong> • {s.carrierName}</span>
                <Badge variant="success">DISPATCHED</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
