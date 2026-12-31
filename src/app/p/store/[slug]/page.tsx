"use client";

import React, { use, useCallback, useEffect, useMemo, useState } from "react";
import Decimal from "decimal.js";
import {
  CheckCircle2,
  Lock,
  Minus,
  Package,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Tag,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency, formatPercent, humanizeEnum } from "@/lib/ui/formatters";

interface PublicStoreItem {
  id: string;
  sku: string;
  name: string;
  itemType: string;
  sellingPrice: string;
  taxRatePct: string;
  category?: { name: string } | null;
}

interface StorefrontMeta {
  slug: string;
  title: string;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
  currencyCode: string;
  tagline: string;
  shippingFlatRate: string;
  freeShippingThreshold: string;
  upiVpa: string;
  enableCoupons: boolean;
  captureModeLabel: string;
}

interface OrderConfirmation {
  id: string;
  orderNumber: string;
  subtotal: string;
  discountTotal: string;
  shippingTotal: string;
  taxTotal: string;
  grandTotal: string;
  currencyCode: string;
  paymentStatus: string;
  captureMode: string | null;
}

export default function PublicStorefrontPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [storefront, setStorefront] = useState<StorefrontMeta | null>(null);
  const [items, setItems] = useState<PublicStoreItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [cart, setCart] = useState<Record<string, number>>({});
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [city, setCity] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [payNow, setPayNow] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<"UPI" | "CARD" | "NETBANKING" | "WALLET" | "BANK_TRANSFER">("UPI");
  const [honeypot, setHoneypot] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<OrderConfirmation | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/store/${encodeURIComponent(slug)}`);
      const data = await res.json();
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Storefront unavailable.");
        return;
      }
      setStorefront(data.storefront);
      setItems(data.items ?? []);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const cartSummary = useMemo(() => {
    let sub = new Decimal(0);
    let tax = new Decimal(0);
    let count = 0;
    for (const it of items) {
      const qty = cart[it.id] ?? 0;
      if (qty <= 0) continue;
      count += qty;
      const lineSub = new Decimal(it.sellingPrice).times(qty).toDecimalPlaces(2);
      const lineTax = lineSub.times(it.taxRatePct).dividedBy(100).toDecimalPlaces(2);
      sub = sub.plus(lineSub);
      tax = tax.plus(lineTax);
    }
    const flatShip = new Decimal(storefront?.shippingFlatRate || "0");
    const freeThreshold = new Decimal(storefront?.freeShippingThreshold || "0");
    const shipping =
      count > 0 && flatShip.gt(0) && (freeThreshold.lte(0) || sub.lt(freeThreshold))
        ? flatShip
        : new Decimal(0);
    const estTotal = sub.plus(tax).plus(shipping).toDecimalPlaces(2);
    return {
      count,
      sub: sub.toFixed(2),
      tax: tax.toFixed(2),
      shipping: shipping.toFixed(2),
      estTotal: estTotal.toFixed(2),
    };
  }, [items, cart, storefront]);

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!storefront) return;
    const lines = Object.entries(cart)
      .filter(([, q]) => q > 0)
      .map(([itemId, q]) => ({ itemId, quantity: String(q) }));
    if (lines.length === 0) {
      setError("Add at least one item to your cart before checking out.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/store/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          customerEmail,
          customerPhone: customerPhone.trim() || null,
          shippingAddress:
            addressLine1.trim() && city.trim()
              ? { line1: addressLine1.trim(), city: city.trim(), country: "IN" }
              : null,
          couponCode: couponCode.trim() || null,
          payNow,
          paymentMethod,
          lines,
          _hp: honeypot,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Checkout failed.");
        return;
      }
      setConfirmation(data.order);
      setCart({});
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 p-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-44 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (notFoundErr || !storefront) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">Storefront Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Store not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const currencyCode = storefront.currencyCode;

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Storefront Banner */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {storefront.organizationName}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {storefront.title}
            </h1>
            {storefront.tagline && (
              <p className="mt-1 text-xs text-muted-foreground">{storefront.tagline}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="font-mono tabular-nums">
              <ShoppingCart className="mr-1 h-3 w-3" />
              {cartSummary.count} item(s) · {formatCurrency(cartSummary.estTotal, currencyCode)}
            </Badge>
          </div>
        </header>

        {storefront.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>Storefront Locked (423):</strong> {storefront.organizationName} is currently{" "}
              {humanizeEnum(storefront.organizationStatus)} and cannot accept new orders.
            </span>
          </div>
        )}

        {confirmation ? (
          <Card className="mx-auto max-w-lg">
            <CardContent className="space-y-4 py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-foreground">Order Confirmed</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Thank you! Your order has been received by {storefront.organizationName}.
                </p>
              </div>
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-4 text-left text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Order #</span>
                  <span className="font-mono font-semibold">{confirmation.orderNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(confirmation.subtotal, confirmation.currencyCode)}
                  </span>
                </div>
                {Number(confirmation.discountTotal) > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span>Coupon Discount</span>
                    <span className="font-mono tabular-nums">
                      -{formatCurrency(confirmation.discountTotal, confirmation.currencyCode)}
                    </span>
                  </div>
                )}
                {Number(confirmation.shippingTotal) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Shipping</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(confirmation.shippingTotal, confirmation.currencyCode)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tax</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(confirmation.taxTotal, confirmation.currencyCode)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-border pt-1.5 font-semibold">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(confirmation.grandTotal, confirmation.currencyCode)}
                  </span>
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={() => setConfirmation(null)}>
                Continue Shopping
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Catalog Grid */}
            <div className="space-y-4 lg:col-span-2">
              {items.length === 0 ? (
                <Card>
                  <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
                    <Package className="h-5 w-5 text-muted-foreground" />
                    <div className="text-sm font-medium">Catalog is empty</div>
                  </CardContent>
                </Card>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {items.map((it) => {
                    const qty = cart[it.id] ?? 0;
                    return (
                      <Card key={it.id} className="flex flex-col justify-between">
                        <CardHeader className="space-y-1.5 pb-3">
                          <div className="flex items-center justify-between gap-2">
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {it.sku}
                            </Badge>
                            <Badge variant="secondary">
                              {it.category?.name ?? humanizeEnum(it.itemType)}
                            </Badge>
                          </div>
                          <CardTitle className="text-sm">{it.name}</CardTitle>
                          <CardDescription className="tabular-nums">
                            Tax {formatPercent(it.taxRatePct, 2)}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="flex items-center justify-between border-t border-border/60 pt-3">
                          <span className="font-mono text-base font-semibold tabular-nums">
                            {formatCurrency(it.sellingPrice, currencyCode)}
                          </span>
                          {qty > 0 ? (
                            <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 p-0.5">
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7"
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
                              disabled={storefront.isLocked}
                              onClick={() =>
                                setCart((prev) => ({ ...prev, [it.id]: (prev[it.id] ?? 0) + 1 }))
                              }
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Add
                            </Button>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Checkout Cart Column */}
            <div>
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2">
                    <ShoppingBag className="h-4 w-4 text-primary" />
                    Checkout Summary
                  </CardTitle>
                  <CardDescription>{storefront.captureModeLabel}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Items ({cartSummary.count})</span>
                      <span className="font-mono tabular-nums">
                        {formatCurrency(cartSummary.sub, currencyCode)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Estimated Tax</span>
                      <span className="font-mono tabular-nums">
                        {formatCurrency(cartSummary.tax, currencyCode)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Shipping</span>
                      <span className="font-mono tabular-nums">
                        {Number(cartSummary.shipping) > 0
                          ? formatCurrency(cartSummary.shipping, currencyCode)
                          : "Free"}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-1.5 font-semibold">
                      <span>Estimated Total</span>
                      <span className="font-mono tabular-nums">
                        {formatCurrency(cartSummary.estTotal, currencyCode)}
                      </span>
                    </div>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                    >
                      {error}
                    </div>
                  )}

                  <form onSubmit={handleCheckout} className="space-y-3">
                    <input
                      type="text"
                      name="_hp"
                      value={honeypot}
                      onChange={(e) => setHoneypot(e.target.value)}
                      tabIndex={-1}
                      autoComplete="off"
                      aria-hidden="true"
                      className="hidden"
                    />

                    <Field label="Full Name" htmlFor="st-name" required>
                      <Input
                        id="st-name"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        required
                      />
                    </Field>
                    <Field label="Email Address" htmlFor="st-email" required>
                      <Input
                        id="st-email"
                        type="email"
                        value={customerEmail}
                        onChange={(e) => setCustomerEmail(e.target.value)}
                        required
                      />
                    </Field>
                    <Field label="Phone" htmlFor="st-phone">
                      <Input
                        id="st-phone"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                      />
                    </Field>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label="Shipping Street" htmlFor="st-addr">
                        <Input
                          id="st-addr"
                          value={addressLine1}
                          onChange={(e) => setAddressLine1(e.target.value)}
                        />
                      </Field>
                      <Field label="City" htmlFor="st-city">
                        <Input id="st-city" value={city} onChange={(e) => setCity(e.target.value)} />
                      </Field>
                    </div>

                    {storefront.enableCoupons && (
                      <Field label="Coupon Code" htmlFor="st-coupon">
                        <div className="relative">
                          <Tag className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            id="st-coupon"
                            value={couponCode}
                            onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                            placeholder="PROMO CODE"
                            className="pl-8 font-mono uppercase"
                          />
                        </div>
                      </Field>
                    )}

                    <label className="flex items-center gap-2 text-xs text-foreground">
                      <input
                        type="checkbox"
                        checked={payNow}
                        onChange={(e) => setPayNow(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-input accent-primary"
                      />
                      <span>Mark prepaid ({storefront.captureModeLabel})</span>
                    </label>

                    {payNow && (
                      <Field label="Payment Method" htmlFor="st-method">
                        <Select
                          id="st-method"
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                        >
                          <option value="UPI">UPI</option>
                          <option value="CARD">Card</option>
                          <option value="NETBANKING">NetBanking</option>
                          <option value="WALLET">Wallet</option>
                        </Select>
                      </Field>
                    )}

                    <Button
                      type="submit"
                      className="w-full"
                      disabled={submitting || storefront.isLocked || cartSummary.count === 0}
                    >
                      {submitting ? "Placing Order..." : "Place Store Order"}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
