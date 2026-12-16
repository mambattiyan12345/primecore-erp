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
  const [plans, setPlans] = useState<Array<{ id: string; code: string; name: string; price: string; billingInterval: string }>>([]);
  const [addons, setAddons] = useState<Array<{ id: string; code: string; name: string; unitPrice: string }>>([]);
  const [coupons, setCoupons] = useState<Array<{ id: string; code: string; discountType: string; discountValue: string }>>([]);
  const [dunningRules, setDunningRules] = useState<Array<{ id: string; name: string; daysAfterDue: number; actionType: string }>>([]);
  const [metrics, setMetrics] = useState<{ activeCount: number; churnCount: number; mrr: string; arr: string } | null>(null);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRow[]>([]);

  const [customerId, setCustomerId] = useState("");
  const [planId, setPlanId] = useState("");
  const [recognitionMonths, setRecognitionMonths] = useState("12");
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().slice(0, 10));

  const [planCode, setPlanCode] = useState("");
  const [planName, setPlanName] = useState("");
  const [planInterval, setPlanInterval] = useState<"MONTHLY" | "QUARTERLY" | "ANNUAL">("MONTHLY");
  const [planPrice, setPlanPrice] = useState("9999");

  const [addonCode, setAddonCode] = useState("");
  const [addonName, setAddonName] = useState("");
  const [addonPrice, setAddonPrice] = useState("1500");

  const [couponCode, setCouponCode] = useState("");
  const [couponValue, setCouponValue] = useState("15");

  const [dunningName, setDunningName] = useState("Auto-Retry 7d Overdue");
  const [dunningDays, setDunningDays] = useState("7");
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
      setAddons(sd.addons ?? []);
      setCoupons(sd.coupons ?? []);
      setDunningRules(sd.dunningRules ?? []);
      setMetrics(sd.metrics ?? null);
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

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    const rev = accounts.find((a) => a.code === "4000")?.id ?? accounts[0]?.id;
    const def = accounts.find((a) => a.code === "2200")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/sales/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "PLAN",
        code: planCode,
        name: planName,
        billingInterval: planInterval,
        price: planPrice,
        revenueAccountId: rev,
        deferredAccountId: def,
      }),
    });
    if (res.ok) {
      setPlanCode("");
      setPlanName("");
      await load();
    }
  }

  async function handleCreateAddon(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/sales/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "ADDON", code: addonCode, name: addonName, unitPrice: addonPrice }),
    });
    setAddonCode("");
    setAddonName("");
    await load();
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/sales/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "COUPON", code: couponCode, discountType: "PERCENT", discountValue: couponValue }),
    });
    setCouponCode("");
    await load();
  }

  async function handleCreateDunning(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/sales/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "DUNNING_RULE", name: dunningName, daysAfterDue: Number(dunningDays) }),
    });
    await load();
  }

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
    setMsg(res.ok ? `Activated ${data.subscription.subscriptionNumber}` : data.error ?? "Failed");
    await load();
  }

  async function handleSubStatus(subscriptionId: string, status: string) {
    await fetch("/api/sales/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "STATUS", subscriptionId, status }),
    });
    await load();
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
      setMsg(data.voucher ? `Recognized ${data.recognizedCount} due slices via ${data.voucher.voucherNumber}` : "No due slices.");
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Subscriptions, SaaS Metrics, Addons, Coupons &amp; Dunning</h1>
          <p className="text-xs text-muted-foreground">ASC 606 / Ind AS 115 Deferred Revenue Recognition</p>
        </div>
        <div className="flex items-center gap-2">
          <Input type="date" className="w-40" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
          <Button onClick={handleRecognize}>Recognize Due Revenue</Button>
        </div>
      </div>

      {metrics && (
        <div className="grid gap-3 sm:grid-cols-4">
          <Card><CardHeader className="pb-2"><CardDescription>Active Subscriptions</CardDescription><CardTitle>{metrics.activeCount}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-2"><CardDescription>MRR</CardDescription><CardTitle>{metrics.mrr}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-2"><CardDescription>ARR</CardDescription><CardTitle>{metrics.arr}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-2"><CardDescription>Churned</CardDescription><CardTitle>{metrics.churnCount}</CardTitle></CardHeader></Card>
        </div>
      )}

      {msg && <div className="rounded-md border bg-card p-3 text-xs">{msg}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Create Subscription Plan</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleCreatePlan} className="grid gap-2 grid-cols-5 text-xs">
              <Input required placeholder="Code" value={planCode} onChange={(e) => setPlanCode(e.target.value)} />
              <Input required placeholder="Name" value={planName} onChange={(e) => setPlanName(e.target.value)} />
              <Select value={planInterval} onChange={(e) => setPlanInterval(e.target.value as typeof planInterval)}>
                <option value="MONTHLY">MONTHLY</option>
                <option value="QUARTERLY">QUARTERLY</option>
                <option value="ANNUAL">ANNUAL</option>
              </Select>
              <Input required placeholder="Price" value={planPrice} onChange={(e) => setPlanPrice(e.target.value)} />
              <Button type="submit" variant="outline">Add Plan</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Addons, Coupons &amp; Dunning Rules</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <form onSubmit={handleCreateAddon} className="grid grid-cols-4 gap-2">
              <Input required placeholder="Addon Code" value={addonCode} onChange={(e) => setAddonCode(e.target.value)} />
              <Input required placeholder="Addon Name" value={addonName} onChange={(e) => setAddonName(e.target.value)} />
              <Input required placeholder="Price" value={addonPrice} onChange={(e) => setAddonPrice(e.target.value)} />
              <Button type="submit" variant="outline">Add Addon</Button>
            </form>
            <form onSubmit={handleCreateCoupon} className="grid grid-cols-3 gap-2">
              <Input required placeholder="Coupon (SAVE15)" value={couponCode} onChange={(e) => setCouponCode(e.target.value)} />
              <Input required placeholder="% Off" value={couponValue} onChange={(e) => setCouponValue(e.target.value)} />
              <Button type="submit" variant="outline">Add Coupon</Button>
            </form>
            <form onSubmit={handleCreateDunning} className="grid grid-cols-3 gap-2">
              <Input required value={dunningName} onChange={(e) => setDunningName(e.target.value)} />
              <Input required type="number" value={dunningDays} onChange={(e) => setDunningDays(e.target.value)} />
              <Button type="submit" variant="outline">Add Dunning</Button>
            </form>
            <div className="text-[11px] text-muted-foreground">
              Addons: {addons.length} • Coupons: {coupons.map((c) => `${c.code} (${c.discountValue}%)`).join(", ") || "0"} • Dunning Rules: {dunningRules.length}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Enroll Customer Subscription</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleSubscribe} className="grid gap-3 md:grid-cols-4 text-xs">
            <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.price})</option>)}
            </Select>
            <Input value={recognitionMonths} onChange={(e) => setRecognitionMonths(e.target.value)} placeholder="Months" />
            <Button type="submit">Activate &amp; Schedule Revenue</Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-3">
        {subscriptions.map((sub) => (
          <Card key={sub.id}>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm">{sub.subscriptionNumber} — {sub.customer.name} ({sub.plan.name})</CardTitle>
              <div className="flex items-center gap-2">
                <Badge variant={sub.status === "ACTIVE" ? "success" : "warning"}>{sub.status}</Badge>
                {sub.status === "ACTIVE" && (
                  <Button size="sm" variant="outline" onClick={() => handleSubStatus(sub.id, "PAUSED")}>Pause</Button>
                )}
                {sub.status === "PAUSED" && (
                  <Button size="sm" variant="outline" onClick={() => handleSubStatus(sub.id, "ACTIVE")}>Resume</Button>
                )}
                {sub.status !== "CANCELLED" && (
                  <Button size="sm" variant="destructive" onClick={() => handleSubStatus(sub.id, "CANCELLED")}>Cancel</Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Total Contract Value: {sub.totalContractValue} • Recognized To Date:{" "}
              {sub.schedules[0]?.recognizedToDate ?? "0.00"} / {sub.schedules[0]?.recognitionMonths ?? 12} months
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
