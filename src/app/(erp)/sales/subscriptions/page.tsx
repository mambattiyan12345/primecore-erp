"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface SubscriptionRow {
  id: string;
  subscriptionNumber: string;
  totalContractValue: string;
  status: string;
  customer: { name: string };
  plan: { name: string };
  schedules: Array<{
    id: string;
    recognitionMonths: number;
    recognizedToDate: string;
    recognitions: Array<{
      id: string;
      recognitionDate: string;
      recognitionAmount: string;
      isRecognized: boolean;
    }>;
  }>;
}

export default function SubscriptionsPage() {
  const [plans, setPlans] = useState<Array<{ id: string; code: string; name: string; price: string }>>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRow[]>([]);

  const [customerId, setCustomerId] = useState("");
  const [planId, setPlanId] = useState("");
  const [recognitionMonths, setRecognitionMonths] = useState("12");
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().slice(0, 10));
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const [sRes, pRes, aRes] = await Promise.all([
      fetch("/api/sales/subscriptions"),
      fetch("/api/sales/parties?type=CUSTOMER"),
      fetch("/api/accounting/accounts"),
    ]);
    if (sRes.ok) {
      const sd = await sRes.json();
      setPlans(sd.plans ?? []);
      setSubscriptions(sd.subscriptions ?? []);
      if (!planId && sd.plans?.[0]) setPlanId(sd.plans[0].id);
    }
    if (pRes.ok) {
      const pd = await pRes.json();
      setCustomers(pd.parties ?? []);
      if (!customerId && pd.parties?.[0]) setCustomerId(pd.parties[0].id);
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      setAccounts(ad.accounts ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubscribe(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const arAcc = accounts.find((a) => a.code === "1100")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/sales/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "SUBSCRIBE",
        customerId,
        planId,
        startDate: asOfDate,
        recognitionMonths: Number(recognitionMonths),
        receivableOrBankAccountId: arAcc,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setMsg(`Activated ${data.subscription.subscriptionNumber} with ${recognitionMonths}-month schedule.`);
      await load();
    } else {
      setMsg(data.error ?? "Failed to activate subscription");
    }
  }

  async function handleRecognize() {
    setMsg(null);
    const res = await fetch("/api/sales/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "RECOGNIZE", asOfDate }),
    });
    const data = await res.json();
    if (res.ok) {
      setMsg(
        data.voucher
          ? `Recognized ${data.recognizedCount} due slices via Voucher ${data.voucher.voucherNumber}`
          : "No due deferred revenue slices found up to selected date."
      );
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Subscriptions & Deferred Revenue Schedules</h1>
          <p className="text-xs text-muted-foreground">
            ASC 606 / Ind AS 115 unearned liability & automated monthly revenue recognition (DEF_REV)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Input type="date" className="w-40" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
          <Button onClick={handleRecognize}>Recognize Due Revenue</Button>
        </div>
      </div>

      {msg && <div className="rounded-md border bg-card p-3 text-xs">{msg}</div>}

      <Card>
        <CardHeader>
          <CardTitle>Enroll Customer Subscription</CardTitle>
          <CardDescription>Books Unearned Revenue Liability and builds monthly recognition slices</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubscribe} className="grid gap-3 md:grid-cols-4">
            <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            <Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.price})</option>
              ))}
            </Select>
            <Input
              type="number"
              min={1}
              max={60}
              value={recognitionMonths}
              onChange={(e) => setRecognitionMonths(e.target.value)}
              placeholder="Months"
            />
            <Button type="submit">Activate & Schedule</Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        {subscriptions.map((sub) => (
          <Card key={sub.id}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-sm">
                <span>
                  {sub.subscriptionNumber} — {sub.customer.name} ({sub.plan.name})
                </span>
                <Badge variant="success">{sub.status}</Badge>
              </CardTitle>
              <CardDescription>
                Contract Value: {sub.totalContractValue} • Recognized to Date:{" "}
                {sub.schedules[0]?.recognizedToDate ?? "0.00"}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1.5 text-[11px]">
              {sub.schedules[0]?.recognitions.map((r) => (
                <Badge key={r.id} variant={r.isRecognized ? "success" : "outline"}>
                  {r.recognitionDate.slice(0, 7)}: {r.recognitionAmount}
                </Badge>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
