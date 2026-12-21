"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarClock, Layers, Plus, RefreshCw, TrendingDown, TrendingUp, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatPercent,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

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

interface PlanRow {
  id: string;
  code: string;
  name: string;
  price: string;
  billingInterval: string;
}

export default function SubscriptionsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [addons, setAddons] = useState<Array<{ id: string; code: string; name: string; unitPrice: string }>>([]);
  const [coupons, setCoupons] = useState<
    Array<{ id: string; code: string; discountType: string; discountValue: string }>
  >([]);
  const [dunningRules, setDunningRules] = useState<
    Array<{ id: string; name: string; daysAfterDue: number; actionType: string }>
  >([]);
  const [metrics, setMetrics] = useState<{
    activeCount: number;
    churnCount: number;
    mrr: string;
    arr: string;
  } | null>(null);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"SUBSCRIPTIONS" | "CATALOG">("SUBSCRIPTIONS");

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

  const [enrollDrawerOpen, setEnrollDrawerOpen] = useState(false);
  const [catalogDrawerOpen, setCatalogDrawerOpen] = useState(false);
  const [catalogDrawerTab, setCatalogDrawerTab] = useState<"PLAN" | "ADDON" | "COUPON" | "DUNNING">("PLAN");
  const [recognizeModalOpen, setRecognizeModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, pRes, aRes] = await Promise.all([
        fetch("/api/sales/subscriptions"),
        fetch("/api/sales/parties?type=CUSTOMER"),
        fetch("/api/accounting/accounts"),
      ]);
      if (sRes.ok) {
        const sd = await sRes.json();
        const nextPlans: PlanRow[] = sd.plans ?? [];
        setPlans(nextPlans);
        setAddons(sd.addons ?? []);
        setCoupons(sd.coupons ?? []);
        setDunningRules(sd.dunningRules ?? []);
        setMetrics(sd.metrics ?? null);
        setSubscriptions(sd.subscriptions ?? []);
        setPlanId((prev) => prev || nextPlans[0]?.id || "");
      }
      if (pRes.ok) {
        const pd = await pRes.json();
        const custs = pd.parties ?? [];
        setCustomers(custs);
        setCustomerId((prev) => prev || custs[0]?.id || "");
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        setAccounts(ad.accounts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSubmitting(true);
    try {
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
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.error ?? "Failed to create plan." });
        return;
      }
      setPlanCode("");
      setPlanName("");
      setCatalogDrawerOpen(false);
      setMsg({ type: "success", text: `Created subscription plan "${planName}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateAddon(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/sales/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "ADDON", code: addonCode, name: addonName, unitPrice: addonPrice }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.error ?? "Failed to create addon." });
        return;
      }
      setAddonCode("");
      setAddonName("");
      setCatalogDrawerOpen(false);
      setMsg({ type: "success", text: `Created addon "${addonName}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/sales/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "COUPON",
          code: couponCode,
          discountType: "PERCENT",
          discountValue: couponValue,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.error ?? "Failed to create coupon." });
        return;
      }
      setCouponCode("");
      setCatalogDrawerOpen(false);
      setMsg({ type: "success", text: `Created coupon ${couponCode} (${couponValue}% off).` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateDunning(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/sales/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "DUNNING_RULE",
          name: dunningName,
          daysAfterDue: Number(dunningDays),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.error ?? "Failed to save dunning rule." });
        return;
      }
      setCatalogDrawerOpen(false);
      setMsg({ type: "success", text: `Saved dunning rule "${dunningName}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubscribe(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSubmitting(true);
    try {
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
      if (!res.ok) {
        setMsg({ type: "error", text: data.error ?? "Enrollment failed." });
        return;
      }
      setEnrollDrawerOpen(false);
      setMsg({ type: "success", text: `Activated subscription ${data.subscription.subscriptionNumber}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleSubStatus = useCallback(
    async (subscriptionId: string, status: string) => {
      await fetch("/api/sales/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "STATUS", subscriptionId, status }),
      });
      await load();
    },
    [load]
  );

  async function handleRecognize(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/sales/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "RECOGNIZE", asOfDate }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.error ?? "Revenue recognition failed." });
        return;
      }
      setRecognizeModalOpen(false);
      setMsg({
        type: "success",
        text: data.voucher
          ? `Recognized ${data.recognizedCount} due slices via ${data.voucher.voucherNumber}.`
          : "No due deferred revenue slices for this date.",
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const subColumns = useMemo<ColumnDef<SubscriptionRow, unknown>[]>(
    () => [
      {
        accessorKey: "subscriptionNumber",
        header: "Subscription #",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">
            {row.original.subscriptionNumber}
          </span>
        ),
      },
      {
        id: "customer",
        header: "Customer",
        accessorFn: (r) => r.customer.name,
        cell: ({ row }) => <span className="font-medium">{row.original.customer.name}</span>,
      },
      {
        id: "plan",
        header: "Plan",
        accessorFn: (r) => r.plan.name,
        cell: ({ row }) => <Badge variant="outline">{row.original.plan.name}</Badge>,
      },
      {
        accessorKey: "totalContractValue",
        header: "Contract Value",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.totalContractValue, currencyCode)}
          </span>
        ),
      },
      {
        id: "recognized",
        header: "Recognized",
        meta: { align: "right" },
        cell: ({ row }) => {
          const sched = row.original.schedules[0];
          return (
            <div className="text-right font-mono tabular-nums">
              <div>{formatCurrency(sched?.recognizedToDate ?? "0", currencyCode)}</div>
              <div className="text-[10px] text-muted-foreground">
                {sched?.recognitionMonths ?? 12} mo schedule
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.status)} dot>
            {humanizeEnum(row.original.status)}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => {
          const sub = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {sub.status === "ACTIVE" && (
                <Button size="xs" variant="outline" onClick={() => handleSubStatus(sub.id, "PAUSED")}>
                  Pause
                </Button>
              )}
              {sub.status === "PAUSED" && (
                <Button size="xs" variant="outline" onClick={() => handleSubStatus(sub.id, "ACTIVE")}>
                  Resume
                </Button>
              )}
              {sub.status !== "CANCELLED" && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => handleSubStatus(sub.id, "CANCELLED")}
                >
                  Cancel
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [currencyCode, handleSubStatus]
  );

  const planColumns = useMemo<ColumnDef<PlanRow, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: "Plan Code",
        cell: ({ row }) => <span className="font-mono font-medium">{row.original.code}</span>,
      },
      {
        accessorKey: "name",
        header: "Plan Name",
      },
      {
        accessorKey: "billingInterval",
        header: "Billing Cycle",
        cell: ({ row }) => (
          <Badge variant="secondary">{humanizeEnum(row.original.billingInterval)}</Badge>
        ),
      },
      {
        accessorKey: "price",
        header: "Price",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.price, currencyCode)}
          </span>
        ),
      },
    ],
    [currencyCode]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscriptions & Deferred Revenue"
        description="ASC 606 / Ind AS 115 recurring revenue recognition, SaaS MRR/ARR metrics, plans, addons, coupons, and dunning."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setCatalogDrawerOpen(true)}>
              <Layers className="h-3.5 w-3.5" />
              Catalog Setup
            </Button>
            <Button variant="outline" size="sm" onClick={() => setRecognizeModalOpen(true)}>
              <CalendarClock className="h-3.5 w-3.5" />
              Recognize Revenue
            </Button>
            <Button size="sm" onClick={() => setEnrollDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Enroll Customer
            </Button>
          </>
        }
      />

      {msg && (
        <div
          role={msg.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            msg.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {msg.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Subscriptions</span>
                <Users className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {metrics?.activeCount ?? 0}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {plans.length} plans configured
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Monthly Recurring (MRR)</span>
                <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(metrics?.mrr ?? "0", currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Normalized monthly run-rate</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Annual Recurring (ARR)</span>
                <RefreshCw className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(metrics?.arr ?? "0", currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">12 × MRR contract run-rate</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Churned</span>
                <TrendingDown className="h-4 w-4 text-destructive" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {metrics?.churnCount ?? 0}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {dunningRules.length} dunning rules active
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "SUBSCRIPTIONS", label: "Active & Past Subscriptions", count: subscriptions.length },
            { id: "CATALOG", label: "Plans, Addons, Coupons & Dunning", count: plans.length + addons.length + coupons.length + dunningRules.length },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === t.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{t.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "SUBSCRIPTIONS" ? (
        <DataGrid
          columns={subColumns}
          data={subscriptions}
          loading={loading}
          searchPlaceholder="Search subscriptions by number, customer, plan, or status..."
          emptyTitle="No subscriptions enrolled"
          emptyDescription="Create a recurring plan and enroll a customer to generate deferred revenue schedules."
          emptyAction={
            <Button size="sm" onClick={() => setEnrollDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Enroll Customer
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          <DataGrid
            columns={planColumns}
            data={plans}
            loading={loading}
            searchPlaceholder="Search subscription plans..."
            emptyTitle="No subscription plans yet"
            emptyDescription="Create monthly, quarterly, or annual plans mapped to revenue & deferred accounts."
            emptyAction={
              <Button
                size="sm"
                onClick={() => {
                  setCatalogDrawerTab("PLAN");
                  setCatalogDrawerOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Plan
              </Button>
            }
          />

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Addons ({addons.length})</CardTitle>
                <CardDescription>Metered or flat subscription add-ons</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {addons.length === 0 ? (
                  <p className="text-muted-foreground">No addons configured.</p>
                ) : (
                  addons.map((a) => (
                    <div key={a.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                      <div>
                        <span className="font-mono text-[11px] text-muted-foreground">{a.code}</span>{" "}
                        <span className="font-medium">{a.name}</span>
                      </div>
                      <span className="font-mono tabular-nums">
                        {formatCurrency(a.unitPrice, currencyCode)}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Coupons ({coupons.length})</CardTitle>
                <CardDescription>Promotional percentage discounts</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {coupons.length === 0 ? (
                  <p className="text-muted-foreground">No coupons configured.</p>
                ) : (
                  coupons.map((c) => (
                    <div key={c.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                      <span className="font-mono font-medium">{c.code}</span>
                      <Badge variant="success" className="tabular-nums">
                        {formatPercent(c.discountValue, 1)} off
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Dunning Rules ({dunningRules.length})</CardTitle>
                <CardDescription>Automated overdue retry workflows</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {dunningRules.length === 0 ? (
                  <p className="text-muted-foreground">No dunning rules configured.</p>
                ) : (
                  dunningRules.map((d) => (
                    <div key={d.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                      <span className="font-medium">{d.name}</span>
                      <Badge variant="warning" className="tabular-nums">
                        +{d.daysAfterDue}d overdue
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Enroll Customer Drawer */}
      <SlideOver
        open={enrollDrawerOpen}
        onClose={() => setEnrollDrawerOpen(false)}
        title="Enroll Customer Subscription"
        description="Activates a subscription, bills AR/Bank, and schedules deferred revenue recognition slices."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setEnrollDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="enroll-sub-form" size="sm" disabled={submitting}>
              {submitting ? "Activating..." : "Activate & Schedule Revenue"}
            </Button>
          </>
        }
      >
        <form id="enroll-sub-form" onSubmit={handleSubscribe} className="space-y-4">
          <Field label="Customer" htmlFor="sub-customer" required>
            <Select
              id="sub-customer"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              required
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Subscription Plan" htmlFor="sub-plan" required>
            <Select
              id="sub-plan"
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              required
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({formatCurrency(p.price, currencyCode)} · {humanizeEnum(p.billingInterval)})
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Start Date" htmlFor="sub-start-date" required>
              <Input
                id="sub-start-date"
                type="date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                required
              />
            </Field>
            <Field label="Recognition Months" htmlFor="sub-months" required>
              <Input
                id="sub-months"
                type="number"
                min={1}
                max={60}
                value={recognitionMonths}
                onChange={(e) => setRecognitionMonths(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      {/* Catalog Setup Drawer (Plans / Addons / Coupons / Dunning) */}
      <SlideOver
        open={catalogDrawerOpen}
        onClose={() => setCatalogDrawerOpen(false)}
        title="Subscription Catalog & Dunning"
        description="Configure plans, addons, discount coupons, and automated dunning policies."
        size="md"
      >
        <div className="space-y-5">
          <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
            {(
              [
                { id: "PLAN", label: "Plan" },
                { id: "ADDON", label: "Addon" },
                { id: "COUPON", label: "Coupon" },
                { id: "DUNNING", label: "Dunning Rule" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCatalogDrawerTab(tab.id)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                  catalogDrawerTab === tab.id
                    ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {catalogDrawerTab === "PLAN" && (
            <form onSubmit={handleCreatePlan} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Plan Code" htmlFor="plan-code" required>
                  <Input
                    id="plan-code"
                    required
                    placeholder="e.g. ENT-ANNUAL"
                    value={planCode}
                    onChange={(e) => setPlanCode(e.target.value)}
                    className="font-mono"
                  />
                </Field>
                <Field label="Billing Interval" htmlFor="plan-interval" required>
                  <Select
                    id="plan-interval"
                    value={planInterval}
                    onChange={(e) => setPlanInterval(e.target.value as typeof planInterval)}
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                    <option value="ANNUAL">Annual</option>
                  </Select>
                </Field>
              </div>
              <Field label="Plan Name" htmlFor="plan-name" required>
                <Input
                  id="plan-name"
                  required
                  placeholder="e.g. Enterprise Cloud Plan"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                />
              </Field>
              <Field label={`Price (${currencyCode})`} htmlFor="plan-price" required>
                <Input
                  id="plan-price"
                  required
                  value={planPrice}
                  onChange={(e) => setPlanPrice(e.target.value)}
                  className="text-right font-mono tabular-nums"
                />
              </Field>
              <Button type="submit" size="sm" className="w-full" disabled={submitting}>
                {submitting ? "Saving..." : "Create Subscription Plan"}
              </Button>
            </form>
          )}

          {catalogDrawerTab === "ADDON" && (
            <form onSubmit={handleCreateAddon} className="space-y-4">
              <Field label="Addon Code" htmlFor="addon-code" required>
                <Input
                  id="addon-code"
                  required
                  placeholder="e.g. EXTRA-SEAT"
                  value={addonCode}
                  onChange={(e) => setAddonCode(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field label="Addon Name" htmlFor="addon-name" required>
                <Input
                  id="addon-name"
                  required
                  placeholder="e.g. Additional User Seat"
                  value={addonName}
                  onChange={(e) => setAddonName(e.target.value)}
                />
              </Field>
              <Field label={`Unit Price (${currencyCode})`} htmlFor="addon-price" required>
                <Input
                  id="addon-price"
                  required
                  value={addonPrice}
                  onChange={(e) => setAddonPrice(e.target.value)}
                  className="text-right font-mono tabular-nums"
                />
              </Field>
              <Button type="submit" size="sm" className="w-full" disabled={submitting}>
                {submitting ? "Saving..." : "Add Addon"}
              </Button>
            </form>
          )}

          {catalogDrawerTab === "COUPON" && (
            <form onSubmit={handleCreateCoupon} className="space-y-4">
              <Field label="Coupon Code" htmlFor="coupon-code" required>
                <Input
                  id="coupon-code"
                  required
                  placeholder="e.g. SAVE15"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  className="font-mono uppercase"
                />
              </Field>
              <Field label="Percentage Discount (%)" htmlFor="coupon-pct" required>
                <Input
                  id="coupon-pct"
                  required
                  value={couponValue}
                  onChange={(e) => setCouponValue(e.target.value)}
                  className="text-right font-mono tabular-nums"
                />
              </Field>
              <Button type="submit" size="sm" className="w-full" disabled={submitting}>
                {submitting ? "Saving..." : "Create Coupon"}
              </Button>
            </form>
          )}

          {catalogDrawerTab === "DUNNING" && (
            <form onSubmit={handleCreateDunning} className="space-y-4">
              <Field label="Rule Name" htmlFor="dunning-name" required>
                <Input
                  id="dunning-name"
                  required
                  value={dunningName}
                  onChange={(e) => setDunningName(e.target.value)}
                />
              </Field>
              <Field label="Days After Due Date" htmlFor="dunning-days" required>
                <Input
                  id="dunning-days"
                  type="number"
                  min={1}
                  required
                  value={dunningDays}
                  onChange={(e) => setDunningDays(e.target.value)}
                  className="text-right font-mono tabular-nums"
                />
              </Field>
              <Button type="submit" size="sm" className="w-full" disabled={submitting}>
                {submitting ? "Saving..." : "Save Dunning Rule"}
              </Button>
            </form>
          )}
        </div>
      </SlideOver>

      {/* Recognize Due Revenue Modal */}
      <Modal
        open={recognizeModalOpen}
        onClose={() => setRecognizeModalOpen(false)}
        title="Recognize Due Deferred Revenue"
        description="Posts revenue recognition vouchers for all scheduled monthly slices due on or before the cutoff date."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRecognizeModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="recognize-rev-form" size="sm" disabled={submitting}>
              {submitting ? "Recognizing..." : "Recognize Due Slices"}
            </Button>
          </>
        }
      >
        <form id="recognize-rev-form" onSubmit={handleRecognize} className="space-y-4">
          <Field label="Recognition Cutoff Date" htmlFor="rec-as-of-date" required>
            <Input
              id="rec-as-of-date"
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              required
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
