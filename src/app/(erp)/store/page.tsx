"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Minus, Package, Plus, Search, ShoppingBag, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { formatCurrency, formatPercent, humanizeEnum } from "@/lib/ui/formatters";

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

export default function StorefrontCatalogPage() {
  const { organization, activeTaxRegime } = useErp();
  const currencyCode = organization.baseCurrencyCode;
  const itemCodeLabel = TAX_REGIMES[activeTaxRegime]?.itemCodeLabel ?? "Tax Code";

  const [items, setItems] = useState<StoreItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch("/api/wms/items")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.items) setItems(d.items);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  const cartCount = useMemo(
    () => Object.values(cart).reduce((a, b) => a + b, 0),
    [cart]
  );

  const cartSubtotal = useMemo(() => {
    let sum = 0;
    for (const it of items) {
      const qty = cart[it.id] ?? 0;
      if (qty > 0) sum += qty * (Number(it.sellingPrice) || 0);
    }
    return sum;
  }, [items, cart]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="B2B / B2C Storefront Catalog"
        description="Live product catalog backed by Inventory items, price lists, and active tax classifications."
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {items.length} SKUs
          </Badge>
        }
        actions={
          <Link href="/sales/invoices">
            <Button size="sm" variant={cartCount > 0 ? "default" : "outline"}>
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>
                Draft Order ({cartCount})
                {cartCount > 0 ? ` · ${formatCurrency(cartSubtotal, currencyCode)}` : ""}
              </span>
            </Button>
          </Link>
        }
      />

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
        {!loading && (
          <span className="text-xs tabular-nums text-muted-foreground">
            Showing {visibleItems.length} of {items.length} items
          </span>
        )}
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Card key={idx}>
              <CardHeader className="space-y-2">
                <div className="flex justify-between">
                  <Skeleton className="h-5 w-20" />
                  <Skeleton className="h-5 w-24" />
                </div>
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-3.5 w-36" />
              </CardHeader>
              <CardContent className="flex items-center justify-between pt-2">
                <Skeleton className="h-6 w-24" />
                <Skeleton className="h-8 w-28" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Package className="h-4 w-4" />
            </div>
            <div className="text-sm font-medium text-foreground">No matching catalog items</div>
            <p className="text-xs text-muted-foreground">
              {search
                ? "Clear your search filter to view all storefront items."
                : "Add sellable items under Inventory → Items & Stock Valuation."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((it) => {
            const qty = cart[it.id] ?? 0;
            return (
              <Card key={it.id} className="flex flex-col justify-between transition-colors hover:border-primary/35">
                <CardHeader className="space-y-2 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {it.sku}
                    </Badge>
                    <Badge variant="secondary">
                      {it.category?.name ?? humanizeEnum(it.itemType)}
                    </Badge>
                  </div>
                  <CardTitle className="text-sm font-semibold text-foreground">{it.name}</CardTitle>
                  <CardDescription className="tabular-nums">
                    {itemCodeLabel}: {it.hsnSacCode ?? "—"} · Tax {formatPercent(it.taxRatePct, 2)}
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
  );
}
