"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  CalendarClock,
  ExternalLink,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Users,
} from "lucide-react";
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
  taxRatePct?: string;
}

interface AddonRow {
  id: string;
  code: string;
  name: string;
  unitPrice: string;
}

interface CouponRow {
  id: string;
  code: string;
  discountType: string;
  discountValue: string;
  isActive?: boolean;
}

export default function SubscriptionsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [addons, setAddons] = useState<AddonRow[]>([]);
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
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

  // Enroll form with wired Addons, Coupons, Upfront Tax & Proration/Usage Preview
  const [customerId, setCustomerId] = useState("");
  const [planId, setPlanId] = useState("");
  const [recognitionMonths, setRecognitionMonths] = useState("12");
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedAddonQty, setSelectedAddonQty] = useState<Record<string, number>>({});
  const [enrollCouponCode, setEnrollCouponCode] = useState("");
  const [upfrontTaxPct, setUpfrontTaxPct] = useState("18");
  const [applyProration, setApplyProration] = useState(false);
  const [prorateDays, setProrateDays] = useState("30");
  const [cycleDays, setCycleDays] = useState("30");

  // Catalog setup forms
  const [planCode, setPlanCode] = useState("");
  const [planName, setPlanName] = useState("");
  const [planInterval, setPlanInterval] = useState<"MONTHLY" | "QUARTERLY" | "ANNUAL">("MONTHLY");
  const [planPrice, setPlanPrice] = useState("9999");

  const [addonCode, setAddonCode] = useState("");
  const [addonName, setAddonName] = useState("");
  const [addonPrice, setAddonPrice] = useState("1500");

  const [couponCode, setCouponCode] = useState("");
  const [couponType, setCouponType] = useState<"PERCENT" | "FIXED">("PERCENT");
  const [couponValue, setCouponValue] = useState("15");

  const [dunningName, setDunningName] = useState("Auto-Retry 7d Overdue");
  const [dunningDays, setDunningDays] = useState("7");

  const [createdCheckoutUrl, setCreatedCheckoutUrl] = useState<string | null>(null);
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

  // Live decimal.js enrollment contract preview (Plan + Addons/Usage - Coupon + Upfront Tax + Proration)
  const enrollmentPreview = useMemo(() => {
    const selectedPlan = plans.find((p) => p.id === planId);
    let planBase = new Decimal(selectedPlan?.price ?? "0");
    let addonSum = new Decimal(0);
    for (const a of addons) {
      const qty = selectedAddonQty[a.id] ?? 0;
      if (qty > 0) {
        addonSum = addonSum.plus(new Decimal(a.unitPrice).times(qty));
      }
    }
    const gross = planBase.plus(addonSum).toDecimalPlaces(2);
    const cpn = coupons.find(
      (c) => c.code.toUpperCase() === enrollCouponCode.trim().toUpperCase()
    );
    let disc = new Decimal(0);
    if (cpn) {
      disc =
        cpn.discountType === "PERCENT"
          ? gross.times(cpn.discountValue).dividedBy(100).toDecimalPlaces(2)
          : new Decimal(cpn.discountValue).toDecimalPlaces(2);
      if (disc.gt(gross)) disc = gross;
    }
    const netAfterDiscount = gross.minus(disc).toDecimalPlaces(2);
    const months = Math.max(1, Number(recognitionMonths) || 1);
    const pDays = Math.max(1, Number(prorateDays) || 30);
    const cDays = Math.max(1, Number(cycleDays) || 30);
    const oneCycle = netAfterDiscount.dividedBy(months);
    const proratedFirstCycle =
      pDays < cDays
        ? oneCycle.times(pDays).dividedBy(cDays).toDecimalPlaces(2)
        : oneCycle.toDecimalPlaces(2);
    const prorationReduction =
      applyProration && pDays < cDays
        ? Decimal.max(0, oneCycle.toDecimalPlaces(2).minus(proratedFirstCycle)).toDecimalPlaces(2)
        : new Decimal(0);
    const netContract = Decimal.max(0, netAfterDiscount.minus(prorationReduction)).toDecimalPlaces(2);
    const taxAmt = netContract
      .times(new Decimal(upfrontTaxPct || "0"))
      .dividedBy(100)
      .toDecimalPlaces(2);
    const totalBilled = netContract.plus(taxAmt).toDecimalPlaces(2);

    return {
      gross: gross.toFixed(2),
      discount: disc.toFixed(2),
      prorationReduction: prorationReduction.toFixed(2),
      netContract: netContract.toFixed(2),
      taxAmt: taxAmt.toFixed(2),
      totalBilled: totalBilled.toFixed(2),
      proratedSlice: proratedFirstCycle.toFixed(2),
    };
  }, [
    plans,
    planId,
    addons,
    selectedAddonQty,
    coupons,
    enrollCouponCode,
    upfrontTaxPct,
    recognitionMonths,
    applyProration,
    prorateDays,
    cycleDays,
  ]);

  const handleCreateCheckoutLink = useCallback(
    async (plan: PlanRow) => {
      setMsg(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `${plan.name} Subscription`,
            pageType: "RECURRING",
            amount: plan.price,
            currencyCode,
            taxRatePct: plan.taxRatePct ?? "18",
            subscriptionPlanId: plan.id,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setMsg({ type: "error", text: data.error ?? "Failed to create checkout link." });
          return;
        }
        setCreatedCheckoutUrl(data.publicUrl);
        if (typeof window !== "undefined") {
          navigator.clipboard?.writeText(`${window.location.origin}${data.publicUrl}`).catch(() => {});
        }
        setMsg({
          type: "success",
          text: `Created hosted Checkout link ${data.publicUrl} for "${plan.name}" (copied to clipboard).`,
        });
      } finally {
        setSubmitting(false);
      }
    },
    [currencyCode]
  );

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
          discountType: couponType,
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
      setMsg({ type: "success", text: `Created coupon ${couponCode}.` });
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
      const wiredAddons = Object.entries(selectedAddonQty)
        .filter(([, q]) => q > 0)
        .map(([addonId, quantity]) => ({ addonId, quantity }));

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
          taxRatePct: upfrontTaxPct,
          addons: wiredAddons.length > 0 ? wiredAddons : undefined,
          couponCode: enrollCouponCode.trim() || null,
          ...(applyProration
            ? {
                prorationDays: Math.max(1, Number(prorateDays) || 30),
                cycleDays: Math.max(1, Number(cycleDays) || 30),
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.error ?? "Enrollment failed." });
        return;
      }
      setEnrollDrawerOpen(false);
      setSelectedAddonQty({});
      setEnrollCouponCode("");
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
      { accessorKey: "name", header: "Plan Name" },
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
      {
        id: "checkout",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <Button
            size="xs"
            variant="outline"
            disabled={submitting}
            onClick={() => handleCreateCheckoutLink(row.original)}
          >
            <Link2 className="h-3 w-3" />
            Create Checkout Link
          </Button>
        ),
      },
    ],
    [currencyCode, handleCreateCheckoutLink, submitting]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscriptions, Addons & Deferred Revenue"
        description="ASC 606 / Ind AS 115 recurring revenue recognition, metered addons, promo coupons, proration preview, and 1-click hosted Checkout links."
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
            "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs",
            msg.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          <span>{msg.text}</span>
          {createdCheckoutUrl && msg.type === "success" && (
            <Link href={createdCheckoutUrl} target="_blank">
              <Button size="xs" variant="outline">
                <ExternalLink className="h-3 w-3" />
                Open Hosted Link
              </Button>
            </Link>
          )}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Subscriptions</span>
                <Users className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {metrics?.activeCount ?? 0}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{plans.length} plans configured</p>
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
            {
              id: "CATALOG",
              label: "Plans, Addons, Coupons & Dunning",
              count: plans.length + addons.length + coupons.length + dunningRules.length,
            },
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
          emptyDescription="Create a recurring plan and enroll a customer with addons and coupons to generate deferred revenue schedules."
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
            emptyDescription="Create monthly, quarterly, or annual plans and publish 1-click hosted /p/pay Checkout links."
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

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Addons &amp; Metered Units ({addons.length})</CardTitle>
                <CardDescription>Extra seats, storage, or usage blocks wired to enrollments</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {addons.length === 0 ? (
                  <p className="text-muted-foreground">No addons configured.</p>
                ) : (
                  addons.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                    >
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
                <CardDescription>Promotional percentage or fixed discounts</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {coupons.length === 0 ? (
                  <p className="text-muted-foreground">No coupons configured.</p>
                ) : (
                  coupons.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                    >
                      <span className="font-mono font-medium">{c.code}</span>
                      <Badge variant="success" className="tabular-nums">
                        {c.discountType === "PERCENT"
                          ? `${formatPercent(c.discountValue, 1)} off`
                          : `${formatCurrency(c.discountValue, currencyCode)} off`}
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
                    <div
                      key={d.id}
                      className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                    >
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

      {/* Enroll Customer Drawer (Addons + Coupons + Tax + Proration Calculator) */}
      <SlideOver
        open={enrollDrawerOpen}
        onClose={() => setEnrollDrawerOpen(false)}
        title="Enroll Customer Subscription"
        description="Wires subscription plan, metered addons, coupon discount, upfront Output GST (210x), and deferred revenue slices."
        size="lg"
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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
            <Field label="Upfront Output Tax %" htmlFor="sub-tax-pct">
              <Input
                id="sub-tax-pct"
                value={upfrontTaxPct}
                onChange={(e) => setUpfrontTaxPct(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>

          {/* Wired Addons / Usage Quantities */}
          {addons.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="text-xs font-semibold text-foreground">
                Addons &amp; Metered Usage Quantities
              </div>
              <div className="space-y-2">
                {addons.map((addon) => (
                  <div
                    key={addon.id}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {addon.code}
                      </span>{" "}
                      <span className="font-medium">{addon.name}</span>{" "}
                      <span className="font-mono text-muted-foreground">
                        ({formatCurrency(addon.unitPrice, currencyCode)}/unit)
                      </span>
                    </div>
                    <Input
                      type="number"
                      min={0}
                      max={999}
                      aria-label={`Quantity for ${addon.name}`}
                      value={selectedAddonQty[addon.id] ?? 0}
                      onChange={(e) =>
                        setSelectedAddonQty((prev) => ({
                          ...prev,
                          [addon.id]: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="h-8 w-20 text-right font-mono tabular-nums"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Coupon & Proration Controls */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Apply Coupon Code" htmlFor="sub-coupon">
              <Input
                id="sub-coupon"
                value={enrollCouponCode}
                onChange={(e) => setEnrollCouponCode(e.target.value.toUpperCase())}
                placeholder="e.g. SAVE15"
                className="font-mono uppercase"
              />
            </Field>
            <Field label="Proration Active Days" htmlFor="sub-pro-days">
              <Input
                id="sub-pro-days"
                type="number"
                min={1}
                max={366}
                value={prorateDays}
                onChange={(e) => setProrateDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Cycle Total Days" htmlFor="sub-cycle-days">
              <Input
                id="sub-cycle-days"
                type="number"
                min={1}
                max={366}
                value={cycleDays}
                onChange={(e) => setCycleDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={applyProration}
              onChange={(e) => setApplyProration(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>
              Apply first-cycle proration ({prorateDays}/{cycleDays} days) to contract value
            </span>
          </label>

          {/* Live Contract & Proration Summary */}
          <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Plan + Addons Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatCurrency(enrollmentPreview.gross, currencyCode)}
              </span>
            </div>
            {Number(enrollmentPreview.discount) > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>Coupon Discount ({enrollCouponCode})</span>
                <span className="font-mono tabular-nums">
                  -{formatCurrency(enrollmentPreview.discount, currencyCode)}
                </span>
              </div>
            )}
            {Number(enrollmentPreview.prorationReduction) > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>
                  First-Cycle Proration Credit ({prorateDays}/{cycleDays} days)
                </span>
                <span className="font-mono tabular-nums">
                  -{formatCurrency(enrollmentPreview.prorationReduction, currencyCode)}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">Deferred Contract Value (2200)</span>
              <span className="font-mono font-medium tabular-nums">
                {formatCurrency(enrollmentPreview.netContract, currencyCode)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Upfront Output Tax (210x)</span>
              <span className="font-mono tabular-nums">
                {formatCurrency(enrollmentPreview.taxAmt, currencyCode)}
              </span>
            </div>
            <div className="flex justify-between border-t border-border pt-1.5 font-semibold">
              <span>Total Billed (Dr AR 1100)</span>
              <span className="font-mono tabular-nums">
                {formatCurrency(enrollmentPreview.totalBilled, currencyCode)}
              </span>
            </div>
            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>
                Prorated Cycle Estimate ({prorateDays}/{cycleDays} days)
              </span>
              <span className="font-mono tabular-nums">
                {formatCurrency(enrollmentPreview.proratedSlice, currencyCode)}
              </span>
            </div>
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
              <Field label="Discount Type" htmlFor="coupon-type">
                <Select
                  id="coupon-type"
                  value={couponType}
                  onChange={(e) => setCouponType(e.target.value as "PERCENT" | "FIXED")}
                >
                  <option value="PERCENT">Percentage (%)</option>
                  <option value="FIXED">Fixed Amount ({currencyCode})</option>
                </Select>
              </Field>
              <Field
                label={couponType === "PERCENT" ? "Percentage Discount (%)" : `Fixed Discount (${currencyCode})`}
                htmlFor="coupon-pct"
                required
              >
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
