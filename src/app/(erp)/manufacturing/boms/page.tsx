"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface BomRow {
  id: string;
  bomCode: string;
  name: string;
  outputQty: string;
  outputItem: { sku: string; name: string };
  routing: { code: string; name: string } | null;
  components: Array<{ id: string; qtyPerBatch: string; scrapPercent: string; item: { sku: string; name: string } }>;
}

export default function BomsPage() {
  const [boms, setBoms] = useState<BomRow[]>([]);
  const [workCenters, setWorkCenters] = useState<Array<{ id: string; code: string; name: string; hourlyLaborRate: string; hourlyOverheadRate: string }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string }>>([]);

  const [bomCode, setBomCode] = useState("");
  const [name, setName] = useState("");
  const [outputItemId, setOutputItemId] = useState("");
  const [compItemId, setCompItemId] = useState("");
  const [qtyPerBatch, setQtyPerBatch] = useState("2");
  const [scrapPercent, setScrapPercent] = useState("5");

  async function load() {
    const [bRes, iRes] = await Promise.all([
      fetch("/api/manufacturing/boms"),
      fetch("/api/wms/items"),
    ]);
    if (bRes.ok) {
      const bd = await bRes.json();
      setBoms(bd.boms ?? []);
      setWorkCenters(bd.workCenters ?? []);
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

  async function handleCreateBom(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/manufacturing/boms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "BOM",
        bomCode,
        name,
        outputItemId,
        outputQty: "1",
        components: [{ itemId: compItemId, qtyPerBatch, scrapPercent }],
      }),
    });
    if (res.ok) {
      setBomCode("");
      setName("");
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Multi-Level BOMs, Routings & Work Centers</h1>

      <Card>
        <CardHeader>
          <CardTitle>Create Bill of Materials</CardTitle>
          <CardDescription>Supports recursive sub-assembly BOMs and scrap% allowances</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateBom} className="grid gap-3 md:grid-cols-6">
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
            <Button type="submit">Create BOM</Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Active Bills of Material</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            {boms.map((b) => (
              <div key={b.id} className="rounded border p-3">
                <div className="flex justify-between font-semibold">
                  <span>{b.bomCode} — {b.name}</span>
                  <Badge variant="outline">{b.outputItem.sku}</Badge>
                </div>
                <div className="mt-1 text-muted-foreground">
                  Components: {b.components.map((c) => `${c.item.sku} × ${c.qtyPerBatch} (+${c.scrapPercent}% scrap)`).join(", ")}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Work Centers (Hourly Absorption Rates)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {workCenters.map((wc) => (
              <div key={wc.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{wc.code}</strong> — {wc.name}</span>
                <span className="font-mono">Labor: {wc.hourlyLaborRate}/hr | OH: {wc.hourlyOverheadRate}/hr</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
