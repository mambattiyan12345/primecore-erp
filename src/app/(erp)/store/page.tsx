"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  CheckCircle2,
  ExternalLink,
  Minus,
  Package,
  Plus,
  Printer,
  Search,
  Settings2,
  ShoppingBag,
  Tag,
  ToggleLeft,
  ToggleRight,
  Truck,
  X,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import {
  formatCurrency,
  formatDateTimeShort,
  formatPercent,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface StoreItem {
  id: string;
  sku: string;
  name: string;
  itemType: string;
  sellingPrice: string;
  taxRatePct: string;
  hsnSacCode: string | null;
  category?: { name: string } | null;
}

interface CommerceOrderRow {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  subtotal: string;
  discountTotal: string;
  shippingTotal: string;
  taxTotal: string;
  grandTotal: string;
  currencyCode: string;
  couponCode: string | null;
  paymentStatus: string;
  fulfillmentStatus: string;
  createdAt: string;
  lines: Array<{ id: string; sku: string; name: string; quantity: string; lineTotal: string }>;
  salesInvoice?: { id: string; invoiceNumber: string; status: string } | null;
  paymentTxn?: { id: string; txnNumber: string; status: string } | null;
}

interface CouponRow {
  id: string;
  code: string;
  discountType: string;
  discountValue: string;
  maxRedemptions: number;
  redemptionCount: number;
  isActive: boolean;
}

interface StorefrontConfig {
  slug: string;
  title: string;
  isPublished: boolean;
  tagline: string;
  themeColor: string;
  seoTitle: string;
  seoDescription: string;
  shippingFlatRate: string;
  freeShippingThreshold: string;
  upiVpa: string;
  supportEmail: string;
  enableCoupons: boolean;
}

interface CommerceKpis {
  orderCount: number;
  pendingConfirmCount: number;
  confirmedCount: number;
  gmvTotal: string;
  activeSkuCount: number;
  activeCouponCount: number;
}

export default function CommerceHubPage() {
  const { organization, activeTaxRegime } = useErp();
  const currencyCode = organization.baseCurrencyCode;
  const itemCodeLabel = TAX_REGIMES[activeTaxRegime]?.itemCodeLabel ?? "Tax Code";

  const [activeTab, setActiveTab] = useState<"ORDERS" | "CATALOG" | "COUPONS" | "STOREFRONT">("ORDERS");
  const [storefront, setStorefront] = useState<StorefrontConfig | null>(null);
  const [orders, setOrders] = useState<CommerceOrderRow[]>([]);
  const [items, setItems] = useState<StoreItem[]>([]);
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [godowns, setGodowns] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [kpis, setKpis] = useState<CommerceKpis | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Catalog search & quick order cart
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [orderDrawerOpen, setOrderDrawerOpen] = useState(false);
  const [custName, setCustName] = useState("");
  const [custEmail, setCustEmail] = useState("");
  const [orderCoupon, setOrderCoupon] = useState("");
  const [orderPayStatus, setOrderPayStatus] = useState<"PENDING" | "PAID">("PAID");

  // Confirm godown choice
  const [selectedGodownId, setSelectedGodownId] = useState("");

  // Coupon form
  const [couponDrawerOpen, setCouponDrawerOpen] = useState(false);
  const [cpnCode, setCpnCode] = useState("");
  const [cpnType, setCpnType] = useState<"PERCENT" | "FIXED">("PERCENT");
  const [cpnVal, setCpnVal] = useState("10");
  const [cpnMax, setCpnMax] = useState("100");

  // Storefront config form state
  const [sfSlug, setSfSlug] = useState("");
  const [sfTitle, setSfTitle] = useState("");
  const [sfTagline, setSfTagline] = useState("");
  const [sfPublished, setSfPublished] = useState(true);
  const [sfTheme, setSfTheme] = useState("#4F46E5");
  const [sfSeoTitle, setSfSeoTitle] = useState("");
  const [sfSeoDesc, setSfSeoDesc] = useState("");
  const [sfShipFlat, setSfShipFlat] = useState("0.00");
  const [sfFreeShip, setSfFreeShip] = useState("0.00");
  const [sfUpi, setSfUpi] = useState("");
  const [sfSupportEmail, setSfSupportEmail] = useState("");
  const [sfEnableCoupons, setSfEnableCoupons] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/commerce");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load commerce hub." });
        return;
      }
      setOrders(data.orders ?? []);
      setItems(data.items ?? []);
      setCoupons(data.coupons ?? []);
      const gds = data.godowns ?? [];
      setGodowns(gds);
      setSelectedGodownId((prev) => prev || gds[0]?.id || "");
      setKpis(data.kpis ?? null);
      if (data.storefront) {
        const sf: StorefrontConfig = data.storefront;
        setStorefront(sf);
        setSfSlug(sf.slug);
        setSfTitle(sf.title);
        setSfTagline(sf.tagline);
        setSfPublished(sf.isPublished);
        setSfTheme(sf.themeColor);
        setSfSeoTitle(sf.seoTitle);
        setSfSeoDesc(sf.seoDescription);
        setSfShipFlat(sf.shippingFlatRate);
        setSfFreeShip(sf.freeShippingThreshold);
        setSfUpi(sf.upiVpa);
        setSfSupportEmail(sf.supportEmail);
        setSfEnableCoupons(sf.enableCoupons);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleConfirmOrder = useCallback(
    async (orderId: string) => {
      setFeedback(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/commerce", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "CONFIRM_ORDER",
            orderId,
            godownId: selectedGodownId || null,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to confirm order." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Confirmed ${data.order.orderNumber} -> Invoice ${data.invoice.invoiceNumber}${
            Number(data.totalCogs) > 0
              ? ` · COGS ${formatCurrency(data.totalCogs, currencyCode)} posted (5000/1300)`
              : ""
          }.`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [currencyCode, load, selectedGodownId]
  );

  const handleFulfillmentUpdate = useCallback(
    async (orderId: string, fulfillmentStatus: "SHIPPED" | "DELIVERED" | "CANCELLED") => {
      setFeedback(null);
      const res = await fetch("/api/suites/commerce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "UPDATE_FULFILLMENT", orderId, fulfillmentStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to update fulfillment status." });
        return;
      }
      await load();
    },
    [load]
  );

  async function handlePlaceOrder(e: React.FormEvent) {
    e.preventDefault();
    const lines = Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, qty]) => ({ itemId, quantity: String(qty) }));
    if (lines.length === 0) return;

    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/commerce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CREATE_ORDER",
          customerName: custName,
          customerEmail: custEmail,
          couponCode: orderCoupon.trim() || null,
          paymentStatus: orderPayStatus,
          lines,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to place order." });
        return;
      }
      setCart({});
      setOrderDrawerOpen(false);
      setCustName("");
      setCustEmail("");
      setOrderCoupon("");
      setActiveTab("ORDERS");
      setFeedback({
        type: "success",
        text: `Created storefront order ${data.order.orderNumber}. Click Confirm to post Invoice, Stock OUT & COGS.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/commerce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CREATE_COUPON",
          code: cpnCode,
          discountType: cpnType,
          discountValue: cpnVal,
          maxRedemptions: Number(cpnMax) || 100,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create coupon." });
        return;
      }
      setCouponDrawerOpen(false);
      setCpnCode("");
      setFeedback({ type: "success", text: `Created coupon ${data.coupon.code}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleToggleCoupon = useCallback(
    async (coupon: CouponRow) => {
      const res = await fetch("/api/suites/commerce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "TOGGLE_COUPON", couponId: coupon.id, isActive: !coupon.isActive }),
      });
      if (res.ok) await load();
    },
    [load]
  );

  async function handleSaveStorefront(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/commerce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SAVE_STOREFRONT",
          slug: sfSlug,
          title: sfTitle,
          isPublished: sfPublished,
          tagline: sfTagline,
          themeColor: sfTheme,
          seoTitle: sfSeoTitle,
          seoDescription: sfSeoDesc,
          shippingFlatRate: sfShipFlat,
          freeShippingThreshold: sfFreeShip,
          upiVpa: sfUpi,
          supportEmail: sfSupportEmail,
          enableCoupons: sfEnableCoupons,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to save storefront settings." });
        return;
      }
      setFeedback({
        type: "success",
        text: `Saved storefront configuration. Public URL: ${data.publicUrl}`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.sku.toLowerCase().includes(q) ||
        i.name.toLowerCase().includes(q) ||
        (i.category?.name ?? "").toLowerCase().includes(q)
    );
  }, [items, search]);

  const cartCount = useMemo(() => Object.values(cart).reduce((a, b) => a + b, 0), [cart]);
  const cartSubtotal = useMemo(() => {
    let sum = new Decimal(0);
    for (const it of items) {
      const qty = cart[it.id] ?? 0;
      if (qty > 0) {
        sum = sum.plus(new Decimal(it.sellingPrice || "0").times(qty));
      }
    }
    return sum.toDecimalPlaces(2).toFixed(2);
  }, [items, cart]);

  const orderColumns = useMemo<ColumnDef<CommerceOrderRow, unknown>[]>(
    () => [
      {
        accessorKey: "orderNumber",
        header: "Order #",
        cell: ({ row }) => (
          <div>
            <div className="font-mono font-medium text-foreground">{row.original.orderNumber}</div>
            <div className="text-[10px] tabular-nums text-muted-foreground">
              {formatDateTimeShort(row.original.createdAt)}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "customerName",
        header: "Customer",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.customerName}</div>
            <div className="text-[11px] text-muted-foreground">{row.original.customerEmail}</div>
          </div>
        ),
      },
      {
        id: "payment",
        header: "Payment / Coupon",
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant={statusBadgeVariant(row.original.paymentStatus)} dot>
              {humanizeEnum(row.original.paymentStatus)}
            </Badge>
            {row.original.couponCode && (
              <Badge variant="outline" className="font-mono text-[10px]">
                {row.original.couponCode}
              </Badge>
            )}
          </div>
        ),
      },
      {
        accessorKey: "grandTotal",
        header: "Total",
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="text-right font-mono tabular-nums">
            <div className="font-semibold text-foreground">
              {formatCurrency(row.original.grandTotal, row.original.currencyCode)}
            </div>
            <div className="text-[10px] text-muted-foreground">
              {row.original.lines.length} line(s)
            </div>
          </div>
        ),
      },
      {
        accessorKey: "fulfillmentStatus",
        header: "Fulfillment & GL",
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <Badge variant={statusBadgeVariant(row.original.fulfillmentStatus)} dot>
              {humanizeEnum(row.original.fulfillmentStatus)}
            </Badge>
            {row.original.salesInvoice && (
              <div>
                <Link
                  href={`/print/invoice/${row.original.salesInvoice.id}`}
                  className="inline-flex items-center gap-1 font-mono text-[10px] text-primary hover:underline"
                >
                  <Printer className="h-2.5 w-2.5" />
                  {row.original.salesInvoice.invoiceNumber}
                </Link>
              </div>
            )}
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => {
          const ord = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {ord.fulfillmentStatus === "NEW" && (
                <Button
                  size="xs"
                  disabled={submitting}
                  onClick={() => handleConfirmOrder(ord.id)}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  Confirm -&gt; Invoice/COGS
                </Button>
              )}
              {ord.fulfillmentStatus === "CONFIRMED" && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => handleFulfillmentUpdate(ord.id, "SHIPPED")}
                >
                  <Truck className="h-3 w-3" />
                  Ship
                </Button>
              )}
              {ord.fulfillmentStatus === "SHIPPED" && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => handleFulfillmentUpdate(ord.id, "DELIVERED")}
                >
                  Deliver
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [handleConfirmOrder, handleFulfillmentUpdate, submitting]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Commerce Hub & Online Storefront"
        description="Manage online orders with atomic Invoice + Stock OUT + COGS (5000/1300) posting, live catalog, discount coupons, and public /p/store storefront."
        badge={
          storefront?.isPublished ? (
            <Badge variant="success" dot>
              Store Live
            </Badge>
          ) : (
            <Badge variant="warning" dot>
              Store Draft
            </Badge>
          )
        }
        actions={
          <>
            {storefront && (
              <Link href={`/p/store/${storefront.slug}`} target="_blank">
                <Button variant="outline" size="sm">
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open /p/store/{storefront.slug}
                </Button>
              </Link>
            )}
            <Button
              size="sm"
              variant={cartCount > 0 ? "default" : "outline"}
              onClick={() => {
                if (cartCount > 0) setOrderDrawerOpen(true);
                else setActiveTab("CATALOG");
              }}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>
                Cart ({cartCount})
                {cartCount > 0 ? ` · ${formatCurrency(cartSubtotal, currencyCode)}` : ""}
              </span>
            </Button>
          </>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            feedback.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Storefront GMV</span>
                <ShoppingBag className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis?.gmvTotal ?? "0", currencyCode)}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                Across {kpis?.orderCount ?? 0} total orders
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Pending Confirmation</span>
                <Package className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {kpis?.pendingConfirmCount ?? 0}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Ready for atomic Invoice + Stock OUT
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Catalog SKUs</span>
                <Tag className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {kpis?.activeSkuCount ?? items.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Synced with Inventory items</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Coupons</span>
                <Settings2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {kpis?.activeCouponCount ?? 0}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                GST Sec 15(3) pre-supply discounts
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "ORDERS", label: "Orders & Fulfillment", count: orders.length },
              { id: "CATALOG", label: "Product Catalog", count: items.length },
              { id: "COUPONS", label: "Coupons", count: coupons.length },
              { id: "STOREFRONT", label: "Storefront Settings", count: storefront?.isPublished ? 1 : 0 },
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

        {activeTab === "ORDERS" && godowns.length > 0 && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">Fulfillment Godown:</span>
            <Select
              aria-label="Fulfillment Godown"
              value={selectedGodownId}
              onChange={(e) => setSelectedGodownId(e.target.value)}
              className="h-8 w-44 text-xs"
            >
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.name}
                </option>
              ))}
            </Select>
          </div>
        )}

        {activeTab === "COUPONS" && (
          <Button size="xs" onClick={() => setCouponDrawerOpen(true)}>
            <Plus className="h-3 w-3" />
            New Coupon
          </Button>
        )}
      </div>

      {/* TAB 1: ORDERS */}
      {activeTab === "ORDERS" && (
        <DataGrid
          columns={orderColumns}
          data={orders}
          loading={loading}
          searchPlaceholder="Search orders by order #, customer, email, or status..."
          emptyTitle="No online store orders yet"
          emptyDescription="Publish your /p/store storefront or place a direct catalog order to test atomic invoicing & COGS."
          emptyAction={
            <Button size="sm" onClick={() => setActiveTab("CATALOG")}>
              <ShoppingBag className="h-3.5 w-3.5" />
              Browse Catalog
            </Button>
          }
        />
      )}

      {/* TAB 2: CATALOG */}
      {activeTab === "CATALOG" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search SKUs or products"
                placeholder="Search by SKU, product name, or category..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 pl-8 pr-8 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {cartCount > 0 && (
              <Button size="sm" onClick={() => setOrderDrawerOpen(true)}>
                <ShoppingBag className="h-3.5 w-3.5" />
                Checkout Order ({cartCount} · {formatCurrency(cartSubtotal, currencyCode)})
              </Button>
            )}
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Card key={idx}>
                  <CardHeader className="space-y-2">
                    <Skeleton className="h-5 w-32" />
                    <Skeleton className="h-4 w-48" />
                  </CardHeader>
                </Card>
              ))}
            </div>
          ) : visibleItems.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-xs text-muted-foreground">
                No matching catalog items found.
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map((it) => {
                const qty = cart[it.id] ?? 0;
                return (
                  <Card
                    key={it.id}
                    className="flex flex-col justify-between transition-colors hover:border-primary/35"
                  >
                    <CardHeader className="space-y-2 pb-3">
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {it.sku}
                        </Badge>
                        <Badge variant="secondary">
                          {it.category?.name ?? humanizeEnum(it.itemType)}
                        </Badge>
                      </div>
                      <CardTitle className="text-sm font-semibold text-foreground">
                        {it.name}
                      </CardTitle>
                      <CardDescription className="tabular-nums">
                        {itemCodeLabel}: {it.hsnSacCode ?? "—"} · Tax{" "}
                        {formatPercent(it.taxRatePct, 2)}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex items-center justify-between gap-2 border-t border-border/60 pt-3.5">
                      <div className="font-mono text-lg font-semibold tabular-nums text-foreground">
                        {formatCurrency(it.sellingPrice, currencyCode)}
                      </div>
                      {qty > 0 ? (
                        <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 p-0.5">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            aria-label={`Decrease quantity for ${it.name}`}
                            onClick={() =>
                              setCart((prev) => {
                                const next = { ...prev };
                                if ((next[it.id] ?? 0) <= 1) delete next[it.id];
                                else next[it.id] -= 1;
                                return next;
                              })
                            }
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="min-w-[20px] text-center font-mono text-xs font-semibold tabular-nums">
                            {qty}
                          </span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            aria-label={`Increase quantity for ${it.name}`}
                            onClick={() =>
                              setCart((prev) => ({ ...prev, [it.id]: (prev[it.id] ?? 0) + 1 }))
                            }
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          onClick={() =>
                            setCart((prev) => ({ ...prev, [it.id]: (prev[it.id] ?? 0) + 1 }))
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add to Order
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: COUPONS */}
      {activeTab === "COUPONS" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {coupons.length === 0 ? (
            <Card className="sm:col-span-2 lg:col-span-3">
              <CardContent className="py-10 text-center">
                <p className="text-xs text-muted-foreground">No promotional coupons configured.</p>
                <Button size="sm" className="mt-3" onClick={() => setCouponDrawerOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Create First Coupon
                </Button>
              </CardContent>
            </Card>
          ) : (
            coupons.map((cpn) => (
              <Card key={cpn.id}>
                <CardContent className="flex items-center justify-between gap-3 p-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-foreground">{cpn.code}</span>
                      <Badge variant={cpn.isActive ? "success" : "secondary"}>
                        {cpn.isActive ? "Active" : "Paused"}
                      </Badge>
                    </div>
                    <div className="font-mono text-xs tabular-nums text-muted-foreground">
                      {cpn.discountType === "PERCENT"
                        ? `${formatPercent(cpn.discountValue, 1)} off`
                        : `${formatCurrency(cpn.discountValue, currencyCode)} flat off`}{" "}
                      · Used {cpn.redemptionCount}/{cpn.maxRedemptions}
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => handleToggleCoupon(cpn)}
                    aria-label={`Toggle coupon ${cpn.code}`}
                  >
                    {cpn.isActive ? (
                      <ToggleRight className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <ToggleLeft className="h-4 w-4 text-muted-foreground" />
                    )}
                  </Button>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 4: STOREFRONT CONFIG */}
      {activeTab === "STOREFRONT" && (
        <Card>
          <CardHeader>
            <CardTitle>Public Storefront Configuration</CardTitle>
            <CardDescription>
              Controls branding, shipping rules, UPI checkout, SEO metadata, and live /p/store/[slug] publishing.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveStorefront} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Storefront Title" htmlFor="sf-title" required>
                  <Input
                    id="sf-title"
                    value={sfTitle}
                    onChange={(e) => setSfTitle(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Public URL Slug (/p/store/[slug])" htmlFor="sf-slug" required>
                  <Input
                    id="sf-slug"
                    value={sfSlug}
                    onChange={(e) => setSfSlug(e.target.value)}
                    className="font-mono"
                    required
                  />
                </Field>
              </div>

              <Field label="Storefront Tagline" htmlFor="sf-tagline">
                <Input
                  id="sf-tagline"
                  value={sfTagline}
                  onChange={(e) => setSfTagline(e.target.value)}
                />
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label={`Flat Shipping Rate (${currencyCode})`} htmlFor="sf-ship-flat">
                  <Input
                    id="sf-ship-flat"
                    value={sfShipFlat}
                    onChange={(e) => setSfShipFlat(e.target.value)}
                    className="text-right font-mono tabular-nums"
                  />
                </Field>
                <Field label={`Free Shipping Above (${currencyCode})`} htmlFor="sf-free-ship">
                  <Input
                    id="sf-free-ship"
                    value={sfFreeShip}
                    onChange={(e) => setSfFreeShip(e.target.value)}
                    className="text-right font-mono tabular-nums"
                  />
                </Field>
                <Field label="Accent Theme Color" htmlFor="sf-theme">
                  <Input
                    id="sf-theme"
                    value={sfTheme}
                    onChange={(e) => setSfTheme(e.target.value)}
                    className="font-mono"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="UPI VPA for Store Checkout" htmlFor="sf-upi">
                  <Input
                    id="sf-upi"
                    value={sfUpi}
                    onChange={(e) => setSfUpi(e.target.value)}
                    placeholder="store@bank"
                    className="font-mono"
                  />
                </Field>
                <Field label="Customer Support Email" htmlFor="sf-email">
                  <Input
                    id="sf-email"
                    type="email"
                    value={sfSupportEmail}
                    onChange={(e) => setSfSupportEmail(e.target.value)}
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="SEO Title" htmlFor="sf-seo-title">
                  <Input
                    id="sf-seo-title"
                    value={sfSeoTitle}
                    onChange={(e) => setSfSeoTitle(e.target.value)}
                  />
                </Field>
                <Field label="SEO Meta Description" htmlFor="sf-seo-desc">
                  <Textarea
                    id="sf-seo-desc"
                    value={sfSeoDesc}
                    onChange={(e) => setSfSeoDesc(e.target.value)}
                    className="min-h-[40px]"
                  />
                </Field>
              </div>

              <div className="flex flex-wrap gap-6 pt-1">
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={sfPublished}
                    onChange={(e) => setSfPublished(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-input accent-primary"
                  />
                  <span>Publish public storefront live at /p/store/{sfSlug || "..."}</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={sfEnableCoupons}
                    onChange={(e) => setSfEnableCoupons(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-input accent-primary"
                  />
                  <span>Allow promo coupon codes at checkout</span>
                </label>
              </div>

              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={submitting}>
                  {submitting ? "Saving..." : "Save Storefront Settings"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Place Internal Store Order Drawer */}
      <SlideOver
        open={orderDrawerOpen}
        onClose={() => setOrderDrawerOpen(false)}
        title="Place Commerce Order"
        description="Creates a CommerceOrder with coupon & shipping rules ready for atomic Invoice/Stock/COGS confirmation."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOrderDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="place-commerce-order-form" size="sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create Order"}
            </Button>
          </>
        }
      >
        <form id="place-commerce-order-form" onSubmit={handlePlaceOrder} className="space-y-4">
          <div className="rounded-md border border-border bg-muted/40 p-3 text-xs">
            <div className="font-semibold text-foreground">{cartCount} item(s) in cart</div>
            <div className="font-mono tabular-nums text-muted-foreground">
              Est. Subtotal: {formatCurrency(cartSubtotal, currencyCode)}
            </div>
          </div>
          <Field label="Customer Name" htmlFor="co-name" required>
            <Input
              id="co-name"
              value={custName}
              onChange={(e) => setCustName(e.target.value)}
              required
            />
          </Field>
          <Field label="Customer Email" htmlFor="co-email" required>
            <Input
              id="co-email"
              type="email"
              value={custEmail}
              onChange={(e) => setCustEmail(e.target.value)}
              required
            />
          </Field>
          <Field label="Promo Coupon Code (optional)" htmlFor="co-coupon">
            <Input
              id="co-coupon"
              value={orderCoupon}
              onChange={(e) => setOrderCoupon(e.target.value.toUpperCase())}
              placeholder="e.g. WELCOME10"
              className="font-mono uppercase"
            />
          </Field>
          <Field label="Payment Mode" htmlFor="co-pay">
            <Select
              id="co-pay"
              value={orderPayStatus}
              onChange={(e) => setOrderPayStatus(e.target.value as "PENDING" | "PAID")}
            >
              <option value="PAID">Prepaid (Auto-settle invoice on Confirm)</option>
              <option value="PENDING">Pay on Invoice / COD</option>
            </Select>
          </Field>
        </form>
      </SlideOver>

      {/* Create Coupon Drawer */}
      <SlideOver
        open={couponDrawerOpen}
        onClose={() => setCouponDrawerOpen(false)}
        title="Create Storefront Coupon"
        description="Configure a percentage or fixed discount coupon for online checkout."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCouponDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-store-coupon-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Coupon"}
            </Button>
          </>
        }
      >
        <form id="create-store-coupon-form" onSubmit={handleCreateCoupon} className="space-y-4">
          <Field label="Coupon Code" htmlFor="sc-code" required>
            <Input
              id="sc-code"
              value={cpnCode}
              onChange={(e) => setCpnCode(e.target.value.toUpperCase())}
              placeholder="e.g. FESTIVE15"
              className="font-mono uppercase"
              required
            />
          </Field>
          <Field label="Discount Type" htmlFor="sc-type">
            <Select
              id="sc-type"
              value={cpnType}
              onChange={(e) => setCpnType(e.target.value as "PERCENT" | "FIXED")}
            >
              <option value="PERCENT">Percentage (%)</option>
              <option value="FIXED">Fixed Amount ({currencyCode})</option>
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Discount Value" htmlFor="sc-val" required>
              <Input
                id="sc-val"
                value={cpnVal}
                onChange={(e) => setCpnVal(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Max Redemptions" htmlFor="sc-max" required>
              <Input
                id="sc-max"
                type="number"
                min={1}
                value={cpnMax}
                onChange={(e) => setCpnMax(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
