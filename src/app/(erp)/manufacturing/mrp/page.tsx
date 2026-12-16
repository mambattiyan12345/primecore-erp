"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface MrpRunRow {
  id: string;
  runNumber: string;
  runDate: string;
  recommendations: Array<{
    id: string;
    actionType: string;
    isExecuted: boolean;
    grossRequired: string;
    onHandQty: string;
    netShortageQty: string;
    level: number;
    item: { sku: string; name: string };
  }>;
}

export default function MrpPage() {
  const [boms, setBoms] = useState<Array<{ id: string; bomCode: string; name: string }>>([]);
  const [runs, setRuns] = useState<MrpRunRow[]>([]);
  const [bomId, setBomId] = useState("");
  const [demandQty, setDemandQty] = useState("25");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [bRes, mRes] = await Promise.all([
      fetch("/api/manufacturing/boms"),
      fetch("/api/manufacturing/mrp"),
    ]);
    if (bRes.ok) {
      const bd = await bRes.json();
      setBoms(bd.boms ?? []);
      if (!bomId && bd.boms?.[0]) setBomId(bd.boms[0].id);
    }
    if (mRes.ok) {
      const md = await mRes.json();
      setRuns(md.runs ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRunMrp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/manufacturing/mrp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bomId, demandQty, horizonDays: 30 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "MRP execution failed");
      return;
    }
    setMessage("MRP explosion completed.");
    await load();
  }

  async function handleExecuteRecommendation(recommendationId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/manufacturing/mrp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "EXECUTE", recommendationId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to execute recommendation");
      return;
    }
    setMessage(
      data.createdType === "PO"
        ? `Draft Purchase Order ${data.po?.poNumber ?? ""} generated.`
        : `Production Order ${data.prodOrder?.orderNumber ?? ""} released.`
    );
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Material Requirements Planning (MRP) Engine</h1>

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

      <Card>
        <CardHeader>
          <CardTitle>Run Multi-Level MRP Explosion</CardTitle>
          <CardDescription>Computes gross demand, deducts on-hand stock, and outputs actionable PO / Production Orders</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRunMrp} className="grid gap-3 md:grid-cols-3">
            <Select value={bomId} onChange={(e) => setBomId(e.target.value)}>
              {boms.map((b) => (
                <option key={b.id} value={b.id}>{b.bomCode} — {b.name}</option>
              ))}
            </Select>
            <Input value={demandQty} onChange={(e) => setDemandQty(e.target.value)} placeholder="Target Qty" required />
            <Button type="submit">Execute MRP Run</Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {runs.map((run) => (
          <Card key={run.id}>
            <CardHeader>
              <CardTitle className="text-sm">{run.runNumber} • {run.runDate.slice(0, 10)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {run.recommendations.map((rec) => (
                <div key={rec.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
                  <span>
                    L{rec.level}: <strong>{rec.item.sku}</strong> — {rec.item.name} (Gross {rec.grossRequired} | Stock {rec.onHandQty} | Shortage {rec.netShortageQty})
                  </span>
                  <div className="flex items-center gap-2">
                    <Badge variant={rec.actionType === "CREATE_PO" ? "warning" : "default"}>
                      {rec.actionType}
                    </Badge>
                    {rec.isExecuted ? (
                      <Badge variant="success">Executed</Badge>
                    ) : Number(rec.netShortageQty) > 0 ? (
                      <Button size="sm" variant="outline" onClick={() => handleExecuteRecommendation(rec.id)}>
                        {rec.actionType === "CREATE_PO" ? "1-Click Create PO" : "1-Click Release Order"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
