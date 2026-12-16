"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";

interface PortalPayload {
  organization: { name: string; baseCurrencyCode: string; gstin: string | null };
  customer: { name: string; code: string; email: string | null; taxId: string | null };
  quotes: Array<{ id: string; quoteNumber: string; quoteDate: string; grandTotal: string; status: string }>;
  orders: Array<{ id: string; orderNumber: string; orderDate: string; grandTotal: string; status: string }>;
  invoices: Array<{ id: string; invoiceNumber: string; invoiceDate: string; dueDate: string; grandTotal: string; balanceDue: string; status: string }>;
  subscriptions: Array<{ id: string; subscriptionNumber: string; status: string; plan: { name: string } }>;
  error?: string;
}

function CustomerPortalInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [data, setData] = useState<PortalPayload | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/portal/customer?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then(setData);
  }, [token]);

  if (!token) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center text-sm text-muted-foreground">
        Customer Portal requires a valid access token URL (?token=...). Generate one from Sales → Customers.
      </div>
    );
  }
  if (!data) return <div className="p-8 text-center text-sm">Loading Customer Portal...</div>;
  if (data.error) return <div className="p-8 text-center text-sm text-destructive">{data.error}</div>;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">{data.organization.name} — Customer Portal</h1>
          <p className="text-xs text-muted-foreground">
            Account: {data.customer.name} ({data.customer.code}) • Tax ID: {data.customer.taxId ?? "—"}
          </p>
        </div>
        <Badge variant="success">Self-Service Portal</Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Your Invoices ({data.invoices.length})</CardTitle>
            <CardDescription>Currency: {data.organization.baseCurrencyCode}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.invoices.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between rounded border p-2">
                <span>
                  <strong>{inv.invoiceNumber}</strong> • Due {inv.dueDate.slice(0, 10)} • Bal {inv.balanceDue}
                </span>
                <Badge variant={inv.status === "PAID" ? "success" : "warning"}>{inv.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Quotes, Orders &amp; Subscriptions</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.orders.map((o) => (
              <div key={o.id} className="flex justify-between rounded border p-2">
                <span>Order {o.orderNumber}</span>
                <span>{o.grandTotal} ({o.status})</span>
              </div>
            ))}
            {data.quotes.map((q) => (
              <div key={q.id} className="flex justify-between rounded border p-2">
                <span>Quote {q.quoteNumber}</span>
                <span>{q.grandTotal} ({q.status})</span>
              </div>
            ))}
            {data.subscriptions.map((s) => (
              <div key={s.id} className="flex justify-between rounded border p-2">
                <span>Subscription {s.subscriptionNumber} ({s.plan.name})</span>
                <Badge variant="outline">{s.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function CustomerPortalPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs">Loading Portal...</div>}>
      <CustomerPortalInner />
    </Suspense>
  );
}
