"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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
  components: Array<{ id: string; qtyPerBatch: string; scrapPercent: string; item: { sku: string; name: string } }>;
  byProducts?: Array<{ id: string; qtyPerBatch: string; recoveryValue: string; item: { sku: string; name: string } }>;
}

export default function BomsPage() {
  const [boms, setBoms] = useState<BomRow[]>([]);
  const [workCenters, setWorkCenters] = useState<WorkCenterRow[]>([]);
  const [routings, setRoutings] = useState<RoutingRow[]>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string }>>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateWorkCenter(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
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
    setMessage("Work Center added.");
    await load();
  }

  async function handleCreateRouting(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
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
    setMessage("Routing created.");
    await load();
  }

  async function handleCreateBom(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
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
    setMessage("Bill of Materials created.");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Multi-Level BOMs, Routings & Work Centers</h1>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Create Work Center</CardTitle>
            <CardDescription>Hourly labor & machine overhead absorption rates</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateWorkCenter} className="grid gap-2 md:grid-cols-5">
              <Input required placeholder="WC-CNC2" value={wcCode} onChange={(e) => setWcCode(e.target.value)} />
              <Input required placeholder="CNC Bay 2" value={wcName} onChange={(e) => setWcName(e.target.value)} />
              <Input required placeholder="Labor/hr" value={wcLaborRate} onChange={(e) => setWcLaborRate(e.target.value)} />
              <Input required placeholder="OH/hr" value={wcOhRate} onChange={(e) => setWcOhRate(e.target.value)} />
              <Button type="submit">Add Center</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Create Routing</CardTitle>
            <CardDescription>Operation steps mapped to Work Centers for Job Cards</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateRouting} className="grid gap-2 md:grid-cols-6">
              <Input required placeholder="RT-002" value={rtCode} onChange={(e) => setRtCode(e.target.value)} />
              <Input required placeholder="Routing Name" value={rtName} onChange={(e) => setRtName(e.target.value)} />
              <Select value={rtWcId} onChange={(e) => setRtWcId(e.target.value)}>
                {workCenters.map((wc) => (
                  <option key={wc.id} value={wc.id}>{wc.code}</option>
                ))}
              </Select>
              <Input required placeholder="Operation" value={rtOpName} onChange={(e) => setRtOpName(e.target.value)} />
              <div className="flex gap-1">
                <Input placeholder="Setup" value={rtSetupMin} onChange={(e) => setRtSetupMin(e.target.value)} title="Setup minutes" />
                <Input placeholder="Run" value={rtRunMin} onChange={(e) => setRtRunMin(e.target.value)} title="Run min/unit" />
              </div>
              <Button type="submit">Add Routing</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Create Bill of Materials (with By-Product Recovery)</CardTitle>
          <CardDescription>Supports recursive sub-assemblies, routing link, scrap% & co/by-product recovery</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateBom} className="space-y-3">
            <div className="grid gap-3 md:grid-cols-6">
              <Input required placeholder="BOM-002" value={bomCode} onChange={(e) => setBomCode(e.target.value)} />
              <Input required placeholder="BOM Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Select value={outputItemId} onChange={(e) => setOutputItemId(e.target.value)}>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>Out: {i.sku}</option>
                ))}
              </Select>
              <Select value={compItemId} onChange={(e) => setCompItemId(e.target.value)}>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>Comp: {i.sku}</option>
                ))}
              </Select>
              <div className="flex gap-1">
                <Input value={qtyPerBatch} onChange={(e) => setQtyPerBatch(e.target.value)} placeholder="Qty" />
                <Input value={scrapPercent} onChange={(e) => setScrapPercent(e.target.value)} placeholder="Scrap%" />
              </div>
              <Select value={routingId} onChange={(e) => setRoutingId(e.target.value)}>
                <option value="">No Routing</option>
                {routings.map((r) => (
                  <option key={r.id} value={r.id}>Route: {r.code}</option>
                ))}
              </Select>
            </div>
            <div className="grid gap-3 md:grid-cols-4">
              <Select value={byProdItemId} onChange={(e) => setByProdItemId(e.target.value)}>
                <option value="">Optional By-Product / Scrap Item...</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>By-Product: {i.sku} — {i.name}</option>
                ))}
              </Select>
              <Input value={byProdQty} onChange={(e) => setByProdQty(e.target.value)} placeholder="By-Product Qty" />
              <Input value={byProdRecovery} onChange={(e) => setByProdRecovery(e.target.value)} placeholder="Scrap Recovery Value" />
              <Button type="submit">Save BOM</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader><CardTitle>Bills of Materials</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            {boms.map((b) => (
              <div key={b.id} className="rounded border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span>{b.bomCode} — {b.name}</span>
                  <div className="flex gap-1.5">
                    {b.routing && <Badge variant="outline">Route: {b.routing.code}</Badge>}
                    <Badge variant="outline">{b.outputItem.sku}</Badge>
                  </div>
                </div>
                <div className="mt-1 text-muted-foreground">
                  Components: {b.components.map((c) => `${c.item.sku} × ${c.qtyPerBatch} (+${c.scrapPercent}% scrap)`).join(", ")}
                </div>
                {b.byProducts && b.byProducts.length > 0 && (
                  <div className="mt-1 text-emerald-700 dark:text-emerald-400">
                    By-Products: {b.byProducts.map((bp) => `${bp.item.sku} × ${bp.qtyPerBatch} (Recovery ${bp.recoveryValue})`).join(", ")}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Work Centers</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {workCenters.map((wc) => (
                <div key={wc.id} className="flex justify-between rounded border p-2.5">
                  <span><strong>{wc.code}</strong> — {wc.name}</span>
                  <span className="font-mono">L: {wc.hourlyLaborRate} | OH: {wc.hourlyOverheadRate}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Routings</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {routings.map((r) => (
                <div key={r.id} className="rounded border p-2.5">
                  <div className="font-semibold">{r.code} — {r.name}</div>
                  <div className="mt-1 text-muted-foreground">
                    {r.operations.map((op) => `#${op.sequence} ${op.operationName} (${op.workCenter.code})`).join(" → ")}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
