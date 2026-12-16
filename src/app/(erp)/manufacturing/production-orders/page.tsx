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

interface JobCardRow {
  id: string;
  jobCardNumber: string;
  operationName: string;
  sequence: number;
  plannedMinutes: string;
  actualMinutes: string;
  completedQty: string;
  scrapQty: string;
  status: string;
  productionOrder: { orderNumber: string };
  workCenter: { code: string; name: string };
  timeLogs: Array<{ id: string; workerName: string; minutesSpent: string; goodQty: string; scrapQty: string; loggedAt: string }>;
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
  const [jobCards, setJobCards] = useState<JobCardRow[]>([]);
  const [journals, setJournals] = useState<JournalRow[]>([]);

  const [bomId, setBomId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [targetQty, setTargetQty] = useState("5");
  const [selectedJobCardId, setSelectedJobCardId] = useState("");
  const [workerName, setWorkerName] = useState("Shop Operator 1");
  const [minutesSpent, setMinutesSpent] = useState("45");
  const [goodQty, setGoodQty] = useState("5");
  const [scrapQty, setScrapQty] = useState("0");
  const [message, setMessage] = useState<string | null>(null);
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
      setJobCards(pd.jobCards ?? []);
      setJournals(pd.journals ?? []);
      if (!selectedJobCardId && pd.jobCards?.[0]) setSelectedJobCardId(pd.jobCards[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleReleaseOrder(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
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
    else setMessage("Production order released with Job Cards.");
    await load();
  }

  async function handleLogJobCard(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/manufacturing/production", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "JOB_CARD_LOG",
        jobCardId: selectedJobCardId,
        workerName,
        minutesSpent,
        goodQty,
        scrapQty,
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Failed to log job card");
    else setMessage("Shopfloor Job Card time & output logged.");
    await load();
  }

  async function handlePostJournal(order: ProdOrderRow) {
    setError(null);
    setMessage(null);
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
      setError(data.error ?? "Failed to post production journal");
    } else {
      setMessage("Manufacturing Journal posted (Stock + Balanced Voucher).");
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
      {message && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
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

        <Card>
          <CardHeader>
            <CardTitle>Log Shopfloor Job Card Time & Output</CardTitle>
            <CardDescription>Captures operator minutes, good qty & scrap qty for overhead costing</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLogJobCard} className="grid gap-2 md:grid-cols-6">
              <Select value={selectedJobCardId} onChange={(e) => setSelectedJobCardId(e.target.value)} className="md:col-span-2">
                {jobCards.map((jc) => (
                  <option key={jc.id} value={jc.id}>
                    {jc.jobCardNumber} ({jc.operationName})
                  </option>
                ))}
              </Select>
              <Input value={workerName} onChange={(e) => setWorkerName(e.target.value)} placeholder="Worker" required />
              <Input value={minutesSpent} onChange={(e) => setMinutesSpent(e.target.value)} placeholder="Min" required />
              <div className="flex gap-1">
                <Input value={goodQty} onChange={(e) => setGoodQty(e.target.value)} placeholder="Good" title="Good Qty" />
                <Input value={scrapQty} onChange={(e) => setScrapQty(e.target.value)} placeholder="Scrap" title="Scrap Qty" />
              </div>
              <Button type="submit">Log Time</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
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
                    Post Journal
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Shopfloor Job Cards</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {jobCards.map((jc) => (
              <div key={jc.id} className="rounded border p-2.5">
                <div className="flex items-center justify-between font-semibold">
                  <span>{jc.jobCardNumber} — {jc.workCenter.code}</span>
                  <Badge variant={jc.status === "COMPLETED" ? "success" : "warning"}>{jc.status}</Badge>
                </div>
                <div className="text-muted-foreground">
                  {jc.productionOrder.orderNumber} • Op #{jc.sequence} {jc.operationName}
                </div>
                <div className="mt-1 font-mono text-[11px]">
                  Time: {jc.actualMinutes}/{jc.plannedMinutes} min | Good: {jc.completedQty} | Scrap: {jc.scrapQty}
                </div>
                {jc.timeLogs.length > 0 && (
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    Last log: {jc.timeLogs[0].workerName} ({jc.timeLogs[0].minutesSpent}m)
                  </div>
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
