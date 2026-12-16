"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function StockCountsPage() {
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string; onHandQty: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [counts, setCounts] = useState<Array<{ id: string; countNumber: string; countDate: string; voucher: { voucherNumber: string } | null }>>([]);
  const [transfers, setTransfers] = useState<Array<{ id: string; transferNumber: string; transferDate: string; fromGodown: { name: string }; toGodown: { name: string }; status: string }>>([]);

  const [godownId, setGodownId] = useState("");
  const [fromGodownId, setFromGodownId] = useState("");
  const [toGodownId, setToGodownId] = useState("");
  const [itemId, setItemId] = useState("");
  const [countedQty, setCountedQty] = useState("20");
  const [transferQty, setTransferQty] = useState("5");
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const [gRes, iRes, aRes, oRes] = await Promise.all([
      fetch("/api/wms/godowns"),
      fetch("/api/wms/items"),
      fetch("/api/accounting/accounts"),
      fetch("/api/wms/operations"),
    ]);
    if (gRes.ok) {
      const gd = await gRes.json();
      setGodowns(gd.godowns ?? []);
      if (!godownId && gd.godowns?.[0]) setGodownId(gd.godowns[0].id);
      if (!fromGodownId && gd.godowns?.[0]) setFromGodownId(gd.godowns[0].id);
      if (!toGodownId && gd.godowns?.[1]) setToGodownId(gd.godowns[1].id);
    }
    if (iRes.ok) {
      const id = await iRes.json();
      setItems(id.items ?? []);
      if (!itemId && id.items?.[0]) setItemId(id.items[0].id);
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      setAccounts(ad.accounts ?? []);
    }
    if (oRes.ok) {
      const od = await oRes.json();
      setCounts(od.stockCounts ?? []);
      setTransfers(od.transfers ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleReconcile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const invAcc = accounts.find((a) => a.code === "1300")?.id ?? accounts[0]?.id;
    const adjAcc = accounts.find((a) => a.code === "5000")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/wms/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "STOCK_COUNT",
        godownId,
        countDate: new Date().toISOString().slice(0, 10),
        inventoryAccountId: invAcc,
        adjustmentAccountId: adjAcc,
        lines: [{ itemId, countedQty }],
      }),
    });
    const d = await res.json();
    setMsg(res.ok ? `Stock count recorded.` : d.error ?? "Failed");
    await load();
  }

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/wms/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "TRANSFER",
        fromGodownId,
        toGodownId,
        transferDate: new Date().toISOString().slice(0, 10),
        lines: [{ itemId, quantity: transferQty }],
      }),
    });
    const d = await res.json();
    setMsg(res.ok ? `Transfer ${d.transfer?.transferNumber ?? "posted"}` : d.error ?? "Transfer failed");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Cycle Counts &amp; Inter-Godown Stock Transfers</h1>

      {msg && <div className="rounded border bg-card p-3 text-xs">{msg}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Reconcile Physical Stock Count</CardTitle>
            <CardDescription>Auto-computes variance against StockLedgerEntry and posts adjustment voucher</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleReconcile} className="grid gap-3 md:grid-cols-2 text-xs">
              <Select value={godownId} onChange={(e) => setGodownId(e.target.value)}>
                {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
              <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
                {items.map((i) => <option key={i.id} value={i.id}>{i.sku} (System: {i.onHandQty})</option>)}
              </Select>
              <Input value={countedQty} onChange={(e) => setCountedQty(e.target.value)} placeholder="Counted Qty" required />
              <Button type="submit">Post Stock Count</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Inter-Godown Transfer Order</CardTitle>
            <CardDescription>Move stock between warehouses without P&amp;L distortion</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleTransfer} className="grid gap-3 md:grid-cols-2 text-xs">
              <Select value={fromGodownId} onChange={(e) => setFromGodownId(e.target.value)}>
                {godowns.map((g) => <option key={g.id} value={g.id}>From: {g.name}</option>)}
              </Select>
              <Select value={toGodownId} onChange={(e) => setToGodownId(e.target.value)}>
                {godowns.map((g) => <option key={g.id} value={g.id}>To: {g.name}</option>)}
              </Select>
              <Input value={transferQty} onChange={(e) => setTransferQty(e.target.value)} placeholder="Transfer Qty" required />
              <Button type="submit" variant="outline" disabled={!fromGodownId || !toGodownId}>Transfer Stock</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Stock Count History ({counts.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {counts.map((c) => (
              <div key={c.id} className="flex justify-between rounded border p-2">
                <span><strong>{c.countNumber}</strong> ({c.countDate.slice(0, 10)})</span>
                <Badge variant="outline">{c.voucher?.voucherNumber ?? "No Variance"}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Stock Transfer Orders ({transfers.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {transfers.map((t) => (
              <div key={t.id} className="flex justify-between rounded border p-2">
                <span><strong>{t.transferNumber}</strong> • {t.fromGodown.name} → {t.toGodown.name}</span>
                <Badge variant="success">{t.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
