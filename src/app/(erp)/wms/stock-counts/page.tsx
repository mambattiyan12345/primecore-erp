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

  const [godownId, setGodownId] = useState("");
  const [itemId, setItemId] = useState("");
  const [countedQty, setCountedQty] = useState("20");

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
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleReconcile(e: React.FormEvent) {
    e.preventDefault();
    const invAcc = accounts.find((a) => a.code === "1300")?.id ?? accounts[0]?.id;
    const adjAcc = accounts.find((a) => a.code === "5000")?.id ?? accounts[0]?.id;
    await fetch("/api/wms/operations", {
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
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Cycle Counts & Stock Reconciliation</h1>
      <Card>
        <CardHeader>
          <CardTitle>Reconcile Physical Stock Count</CardTitle>
          <CardDescription>Auto-computes variance against StockLedgerEntry and posts JOURNAL adjustment voucher</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleReconcile} className="grid gap-3 md:grid-cols-4">
            <Select value={godownId} onChange={(e) => setGodownId(e.target.value)}>
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </Select>
            <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>{i.sku} (System: {i.onHandQty})</option>
              ))}
            </Select>
            <Input value={countedQty} onChange={(e) => setCountedQty(e.target.value)} placeholder="Counted Qty" required />
            <Button type="submit">Post Stock Count</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Stock Count History</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {counts.map((c) => (
            <div key={c.id} className="flex justify-between rounded border p-2">
              <span><strong>{c.countNumber}</strong> ({c.countDate.slice(0, 10)})</span>
              <Badge variant="outline">{c.voucher?.voucherNumber ?? "No Variance"}</Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
