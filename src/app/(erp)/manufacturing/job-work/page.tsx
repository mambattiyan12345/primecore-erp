"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface JobWorkRow {
  id: string;
  jobWorkNumber: string;
  expectedQty: string;
  receivedQty: string;
  conversionFee: string;
  status: string;
  subcontractor: { name: string };
  outputItem: { sku: string };
  voucher: { voucherNumber: string } | null;
}

export default function JobWorkPage() {
  const [vendors, setVendors] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string }>>([]);
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [orders, setOrders] = useState<JobWorkRow[]>([]);

  const [subcontractorId, setSubcontractorId] = useState("");
  const [outputItemId, setOutputItemId] = useState("");
  const [materialItemId, setMaterialItemId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [expectedQty, setExpectedQty] = useState("10");
  const [issuedQty, setIssuedQty] = useState("10");
  const [conversionFee, setConversionFee] = useState("3500");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [pRes, iRes, gRes, aRes, jRes] = await Promise.all([
      fetch("/api/sales/parties?type=VENDOR"),
      fetch("/api/wms/items"),
      fetch("/api/wms/godowns"),
      fetch("/api/accounting/accounts"),
      fetch("/api/manufacturing/job-work"),
    ]);
    if (pRes.ok) {
      const pd = await pRes.json();
      setVendors(pd.parties ?? []);
      if (!subcontractorId && pd.parties?.[0]) setSubcontractorId(pd.parties[0].id);
    }
    if (iRes.ok) {
      const id = await iRes.json();
      setItems(id.items ?? []);
      if (!materialItemId && id.items?.[0]) setMaterialItemId(id.items[0].id);
      if (!outputItemId && id.items?.[1]) setOutputItemId(id.items[1].id);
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
    if (jRes.ok) {
      const jd = await jRes.json();
      setOrders(jd.orders ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/manufacturing/job-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "ISSUE",
        subcontractorId,
        outputItemId,
        godownId,
        expectedQty,
        conversionFee,
        issueDate: new Date().toISOString().slice(0, 10),
        materials: [{ itemId: materialItemId, issuedQty }],
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Job Work issue failed");
    await load();
  }

  async function handleReceive(order: JobWorkRow) {
    setError(null);
    const invAcc = accounts.find((a) => a.code === "1300")?.id ?? accounts[0]?.id;
    const apAcc = accounts.find((a) => a.code === "2000")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/manufacturing/job-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "RECEIVE",
        jobWorkOrderId: order.id,
        receivedQty: order.expectedQty,
        receiptDate: new Date().toISOString().slice(0, 10),
        inventoryAccountId: invAcc,
        payableAccountId: apAcc,
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Job Work receipt failed");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Subcontracting & Job Work (ITC-04 Challans)</h1>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Issue Material for Job Work</CardTitle>
          <CardDescription>Tracks outbound raw materials via Challan & capitalizes conversion fee on receipt</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleIssue} className="grid gap-3 md:grid-cols-6">
            <Select value={subcontractorId} onChange={(e) => setSubcontractorId(e.target.value)}>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </Select>
            <Select value={materialItemId} onChange={(e) => setMaterialItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>RM: {i.sku}</option>
              ))}
            </Select>
            <Select value={outputItemId} onChange={(e) => setOutputItemId(e.target.value)}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>FG: {i.sku}</option>
              ))}
            </Select>
            <Input value={issuedQty} onChange={(e) => setIssuedQty(e.target.value)} placeholder="Issued Qty" />
            <Input value={conversionFee} onChange={(e) => setConversionFee(e.target.value)} placeholder="Conv. Fee" />
            <Button type="submit">Issue Job Work</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Job Work Orders</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {orders.map((o) => (
            <div key={o.id} className="flex items-center justify-between rounded border p-2.5">
              <span>
                <strong>{o.jobWorkNumber}</strong> • {o.subcontractor.name} → {o.outputItem.sku} ({o.receivedQty}/{o.expectedQty}) •{" "}
                <Badge variant="outline">{o.status}</Badge>
              </span>
              {o.status !== "COMPLETED" && (
                <Button size="sm" onClick={() => handleReceive(o)}>
                  Receive Finished Goods
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
