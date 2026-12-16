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
  challans?: Array<{ id: string; challanNumber: string; direction: string; itc04Ref: string | null }>;
}

export default function JobWorkPage() {
  const [vendors, setVendors] = useState<Array<{ id: string; name: string }>>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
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

  // Job Work In (service income for customer)
  const [customerId, setCustomerId] = useState("");
  const [serviceDescription, setServiceDescription] = useState("Precision CNC Heat Treatment & Grinding Service");
  const [serviceFee, setServiceFee] = useState("12500");

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [pRes, cRes, iRes, gRes, aRes, jRes] = await Promise.all([
      fetch("/api/sales/parties?type=VENDOR"),
      fetch("/api/sales/parties?type=CUSTOMER"),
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
    if (cRes.ok) {
      const cd = await cRes.json();
      setCustomers(cd.parties ?? []);
      if (!customerId && cd.parties?.[0]) setCustomerId(cd.parties[0].id);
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
    setMessage(null);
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
    else setMessage("Job Work Out Challan issued.");
    await load();
  }

  async function handleJobWorkIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const arAcc = accounts.find((a) => a.code === "1100")?.id ?? accounts[0]?.id;
    const revAcc = accounts.find((a) => a.code === "4000")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/manufacturing/job-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "JOB_WORK_IN",
        customerId,
        serviceDescription,
        conversionFee: serviceFee,
        billingDate: new Date().toISOString().slice(0, 10),
        receivableAccountId: arAcc,
        serviceRevenueAccountId: revAcc,
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Job Work In billing failed");
    else setMessage(`Job Work In service voucher ${data.voucher?.voucherNumber ?? ""} posted.`);
    await load();
  }

  async function handleReceive(order: JobWorkRow) {
    setError(null);
    setMessage(null);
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
    if (!res.ok) setError(data.error ?? "Receive failed");
    else setMessage(`Finished goods received for ${order.jobWorkNumber}.`);
    await load();
  }

  async function handlePreclose(orderId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/manufacturing/job-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "PRECLOSE", jobWorkOrderId: orderId }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Pre-close failed");
    else setMessage("Job Work order pre-closed.");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Job Work Out (Subcontracting / ITC-04) & Job Work In</h1>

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
            <CardTitle>Issue Material for Job Work Out</CardTitle>
            <CardDescription>Tracks outbound raw materials via ITC-04 Challan & capitalizes conversion fee</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleIssue} className="grid gap-2 md:grid-cols-3">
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
          <CardHeader>
            <CardTitle>Bill Customer for Job Work In (Service)</CardTitle>
            <CardDescription>Bills conversion/machining services on customer-supplied goods without inflating inventory</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleJobWorkIn} className="grid gap-2 md:grid-cols-4">
              <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
              <Input
                value={serviceDescription}
                onChange={(e) => setServiceDescription(e.target.value)}
                placeholder="Service Description"
                className="md:col-span-2"
                required
              />
              <div className="flex gap-2">
                <Input value={serviceFee} onChange={(e) => setServiceFee(e.target.value)} placeholder="Fee" required />
                <Button type="submit">Post Service</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Job Work Orders & ITC-04 Challans</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {orders.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
              <div>
                <div>
                  <strong>{o.jobWorkNumber}</strong> • {o.subcontractor.name} → {o.outputItem.sku} ({o.receivedQty}/{o.expectedQty}) •{" "}
                  <Badge variant="outline">{o.status}</Badge>
                </div>
                {o.challans && o.challans.length > 0 && (
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    Challans: {o.challans.map((c) => `${c.challanNumber} [${c.direction}${c.itc04Ref ? ` / ${c.itc04Ref}` : ""}]`).join(", ")}
                  </div>
                )}
              </div>
              {o.status !== "COMPLETED" && o.status !== "CLOSED" && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => handleReceive(o)}>
                    Receive Finished Goods
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handlePreclose(o.id)}>
                    Pre-close
                  </Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
