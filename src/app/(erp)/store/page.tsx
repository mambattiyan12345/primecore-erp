"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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
  const [items, setItems] = useState<StoreItem[]>([]);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});

  useEffect(() => {
    fetch("/api/wms/items")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.items) setItems(d.items);
      });
  }, []);

  const visibleItems = items.filter(
    (i) =>
      i.sku.toLowerCase().includes(search.toLowerCase()) ||
      i.name.toLowerCase().includes(search.toLowerCase())
  );

  const cartCount = Object.values(cart).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">B2B / B2C Commerce Storefront Catalog Preview</h1>
          <p className="text-xs text-muted-foreground">Live catalog backed by PrimeCore WMS Items & Price Lists</p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            placeholder="Search SKUs or products..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-60"
          />
          <Link href="/sales/invoices">
            <Button variant="outline">Draft Order ({cartCount} items)</Button>
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visibleItems.map((it) => {
          const qty = cart[it.id] ?? 0;
          return (
            <Card key={it.id} className="flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <Badge variant="outline">{it.sku}</Badge>
                  <Badge variant="outline">{it.category?.name ?? it.itemType}</Badge>
                </div>
                <CardTitle className="pt-2 text-base">{it.name}</CardTitle>
                <CardDescription>HSN/SAC: {it.hsnSacCode ?? "—"} • Tax {it.taxRatePct}%</CardDescription>
              </CardHeader>
              <CardContent className="flex items-center justify-between pt-2">
                <div className="font-mono text-lg font-bold">{it.sellingPrice}</div>
                <div className="flex items-center gap-2">
                  {qty > 0 && <Badge variant="success">In Cart: {qty}</Badge>}
                  <Button
                    size="sm"
                    onClick={() => setCart((prev) => ({ ...prev, [it.id]: (prev[it.id] ?? 0) + 1 }))}
                  >
                    Add to Order
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
