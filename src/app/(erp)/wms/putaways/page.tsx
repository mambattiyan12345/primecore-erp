"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function PutawaysPickShipPage() {
  const [godowns, setGodowns] = useState<Array<{ id: string; code: string; name: string; bins: Array<{ id: string; binCode: string }> }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string; standardCost: string }>>([]);
  const [putaways, setPutaways] = useState<Array<{ id: string; taskNumber: string; status: string; godown: { name: string } }>>([]);
  const [picklists, setPicklists] = useState<Array<{ id: string; pickNumber: string; status: string; godown: { name: string } }>>([]);
  const [shipments, setShipments] = useState<Array<{ id: string; shipmentNumber: string; carrierName: string; trackingNumber: string | null; pkg: { id: string; packageNumber: string } | null }>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; batchNumber: string; qtyOnHand: string; expiryDate: string | null; item: { sku: string } }>>([]);
  const [serials, setSerials] = useState<Array<{ id: string; serialCode: string; status: string; item: { sku: string } }>>([]);

  const [godownId, setGodownId] = useState("");
  const [binId, setBinId] = useState("");
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("25");
  const [unitCost, setUnitCost] = useState("1200");
  const [batchNumber, setBatchNumber] = useState("BATCH-2026-01");
  const [carrierName, setCarrierName] = useState("BlueDart Express");
  const [trackingNumber, setTrackingNumber] = useState("");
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
      setPicklists(od.picklists ?? []);
      setShipments(od.shipments ?? []);
      setBatches(od.batches ?? []);
      setSerials(od.serials ?? []);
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
        trackingNumber: trackingNumber || undefined,
        lines: [{ itemId, sourceBinId: binId, quantity, batchNumber: batchNumber || undefined }],
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Pick/Ship failed");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Putaways, Picklists, Packages, Shipments &amp; Batch/Serials</h1>

      {error && <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}

      <Card>
        <CardHeader>
          <CardTitle>Inbound Putaway / Outbound Pick-Pack-Ship</CardTitle>
          <CardDescription>Executes FIFO/Weighted-Avg StockLedgerEntries with Batch tracking</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handlePutaway} className="grid gap-3 md:grid-cols-4 text-xs">
            <Select value={godownId} onChange={(e) => setGodownId(e.target.value)}>
              {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </Select>
            <Select value={binId} onChange={(e) => setBinId(e.target.value)}>
              {activeBins.map((b) => <option key={b.id} value={b.id}>{b.binCode}</option>)}
            </Select>
            <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {items.map((i) => <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>)}
            </Select>
            <Input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Qty" />
            <Input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder="Unit Cost" />
            <Input value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} placeholder="Batch #" />
            <Input value={carrierName} onChange={(e) => setCarrierName(e.target.value)} placeholder="Carrier" />
            <Input value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} placeholder="Tracking #" />
            <div className="flex gap-2 md:col-span-4">
              <Button type="submit">Complete Inbound Putaway</Button>
              <Button type="button" variant="outline" onClick={handlePickShip}>Pick, Pack &amp; Ship Out</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">Putaways ({putaways.length}) &amp; Picklists ({picklists.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {putaways.slice(0, 6).map((p) => (
              <div key={p.id} className="flex justify-between rounded border p-2">
                <span><strong>{p.taskNumber}</strong> ({p.godown.name})</span>
                <Badge variant="success">{p.status}</Badge>
              </div>
            ))}
            {picklists.slice(0, 6).map((pk) => (
              <div key={pk.id} className="flex justify-between rounded border p-2">
                <span>Pick <strong>{pk.pickNumber}</strong> ({pk.godown.name})</span>
                <Badge variant="outline">{pk.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Shipments &amp; Package Slips ({shipments.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {shipments.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded border p-2">
                <span>
                  <strong>{s.shipmentNumber}</strong> • {s.carrierName} {s.trackingNumber ? `(${s.trackingNumber})` : ""}
                </span>
                {s.pkg && (
                  <Link href={`/print/package/${s.pkg.id}`}>
                    <Button size="sm" variant="ghost">Slip</Button>
                  </Link>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Active Batches &amp; Serials</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {batches.slice(0, 6).map((b) => (
              <div key={b.id} className="flex justify-between rounded border p-2">
                <span>{b.item.sku} • <strong>{b.batchNumber}</strong></span>
                <span>Qty: {b.qtyOnHand}</span>
              </div>
            ))}
            {serials.slice(0, 6).map((sr) => (
              <div key={sr.id} className="flex justify-between rounded border p-2">
                <span>{sr.item.sku} • <strong>{sr.serialCode}</strong></span>
                <Badge variant="outline">{sr.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
