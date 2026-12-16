"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface ProdOrderRow {
  id: string;
  orderNumber: string;
  targetQty: string;
  completedQty: string;
  status: string;
  item: { sku: string; name: string };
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

export default function ProductionOrdersPage() {
  const [boms, setBoms] = useState<Array<{ id: string; bomCode: string; name: string }>>([]);
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [orders, setOrders] = useState<ProdOrderRow[]>([]);
  const [journals, setJournals] = useState<JournalRow[]>([]);

  const [bomId, setBomId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [targetQty, setTargetQty] = useState("5");
  const [error, setError] = useState<string | null>(null);

  async function load() {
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
      setJournals(pd.journals ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleReleaseOrder(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
    if (!res.ok) setError(data.error ?? "Failed to create production order");
    await load();
  }

  async function handlePostJournal(order: ProdOrderRow) {
    setError(null);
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
      setError(data.error ?? "Production Journal failed");
      return;
    }
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Production Orders, Job Cards & Manufacturing Journals</h1>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Release Production Order</CardTitle>
          <CardDescription>Auto-creates shopfloor Job Cards from BOM Routing</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleReleaseOrder} className="grid gap-3 md:grid-cols-4">
            <Select value={bomId} onChange={(e) => setBomId(e.target.value)}>
              {boms.map((b) => (
                <option key={b.id} value={b.id}>{b.bomCode} — {b.name}</option>
              ))}
            </Select>
            <Select value={godownId} onChange={(e) => setGodownId(e.target.value)}>
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </Select>
            <Input value={targetQty} onChange={(e) => setTargetQty(e.target.value)} placeholder="Target Qty" required />
            <Button type="submit">Release Order</Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Production Orders</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {orders.map((o) => (
              <div key={o.id} className="flex items-center justify-between rounded border p-2.5">
                <div>
                  <div className="font-semibold">{o.orderNumber} — {o.item.sku}</div>
                  <div className="text-muted-foreground">
                    Completed: {o.completedQty} / {o.targetQty} • <Badge variant="outline">{o.status}</Badge>
                  </div>
                </div>
                {o.status !== "COMPLETED" && (
                  <Button size="sm" onClick={() => handlePostJournal(o)}>
                    Post Production Journal
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Posted Production Journals</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {journals.map((j) => (
              <div key={j.id} className="rounded border p-2.5">
                <div className="flex justify-between font-semibold">
                  <span>{j.journalNumber} ({j.voucher?.voucherNumber ?? "—"})</span>
                  <span>Total: {j.totalFinishedCost}</span>
                </div>
                <div className="text-muted-foreground">
                  Qty {j.producedQty} | Material {j.materialCost} + Labor/OH {j.laborOverheadCost}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
