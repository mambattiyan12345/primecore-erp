"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileText, Landmark, ReceiptText, RefreshCw, ShieldAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { KpiSkeletonGrid, Skeleton, TableSkeleton } from "@/components/ui/skeleton";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface PortalPayload {
  organization: { name: string; baseCurrencyCode: string; gstin: string | null };
  customer: { name: string; code: string; email: string | null; taxId: string | null };
  quotes: Array<{ id: string; quoteNumber: string; quoteDate: string; grandTotal: string; status: string }>;
  orders: Array<{ id: string; orderNumber: string; orderDate: string; grandTotal: string; status: string }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
    grandTotal: string;
    balanceDue: string;
    status: string;
  }>;
  subscriptions: Array<{ id: string; subscriptionNumber: string; status: string; plan: { name: string } }>;
  error?: string;
}

function PortalSkeleton() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6" aria-busy="true">
      <div className="space-y-2 border-b border-border pb-4">
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-4 w-56" />
      </div>
      <KpiSkeletonGrid count={4} />
      <Card>
        <TableSkeleton rows={5} cols={4} />
      </Card>
    </div>
  );
}

function CustomerPortalInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [data, setData] = useState<PortalPayload | null>(null);
  const [loading, setLoading] = useState(Boolean(token));

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/portal/customer?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((payload) => {
        if (!cancelled) setData(payload);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const totalDue = useMemo(
    () => (data?.invoices ?? []).reduce((s, inv) => s + (Number(inv.balanceDue) || 0), 0),
    [data]
  );

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md text-center">
          <CardContent className="space-y-2 p-6">
            <ShieldAlert className="mx-auto h-7 w-7 text-muted-foreground" />
            <div className="text-sm font-semibold text-foreground">Access Token Required</div>
            <p className="text-xs text-muted-foreground">
              The Customer Self-Service Portal requires a valid access token URL (
              <code className="font-mono">?token=...</code>). Generate one from Sales → Customers &amp; Vendors.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <PortalSkeleton />
      </div>
    );
  }

  if (data.error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md border-destructive/40 text-center">
          <CardContent className="space-y-2 p-6">
            <ShieldAlert className="mx-auto h-7 w-7 text-destructive" />
            <div className="text-sm font-semibold text-destructive">Portal Access Denied</div>
            <p className="text-xs text-muted-foreground">{data.error}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const currencyCode = data.organization.baseCurrencyCode;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        <header className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Landmark className="h-4 w-4" />
            </span>
            <div className="space-y-0.5">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                {data.organization.name} — Customer Portal
              </h1>
              <p className="text-xs text-muted-foreground">
                Account: <strong className="text-foreground">{data.customer.name}</strong> (
                <span className="font-mono">{data.customer.code}</span>) · Tax ID:{" "}
                <span className="font-mono">{data.customer.taxId ?? "—"}</span>
              </p>
            </div>
          </div>
          <Badge variant="success" dot>
            Self-Service Portal
          </Badge>
        </header>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Balance Due</span>
                <ReceiptText className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(totalDue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Open invoice receivables</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Invoices</span>
                <FileText className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {data.invoices.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Currency: {currencyCode}</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Orders &amp; Quotes</span>
                <FileText className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {data.orders.length + data.quotes.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {data.orders.length} orders · {data.quotes.length} quotes
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Subscriptions</span>
                <RefreshCw className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {data.subscriptions.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Recurring plans</p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Your Invoices ({data.invoices.length})</CardTitle>
            <CardDescription>Billed in {currencyCode}</CardDescription>
          </CardHeader>
          <CardContent>
            {data.invoices.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">No invoices found.</p>
            ) : (
              <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3.5 py-2">Invoice #</th>
                      <th className="px-3.5 py-2">Due Date</th>
                      <th className="px-3.5 py-2 text-right">Total</th>
                      <th className="px-3.5 py-2 text-right">Balance Due</th>
                      <th className="px-3.5 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {data.invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-3.5 py-2.5 font-mono font-medium">{inv.invoiceNumber}</td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 tabular-nums text-muted-foreground">
                          {formatDateShort(inv.dueDate)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(inv.grandTotal, currencyCode)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(inv.balanceDue, currencyCode)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <Badge variant={statusBadgeVariant(inv.status)} dot>
                            {humanizeEnum(inv.status)}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Sales Orders &amp; Quotations</CardTitle>
            </CardHeader>
            <CardContent>
              {data.orders.length === 0 && data.quotes.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No orders or quotes yet.
                </p>
              ) : (
                <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Document</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {data.orders.map((o) => (
                        <tr key={o.id}>
                          <td className="px-3 py-2 font-mono font-medium">Order {o.orderNumber}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(o.grandTotal, currencyCode)}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={statusBadgeVariant(o.status)} dot>
                              {humanizeEnum(o.status)}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                      {data.quotes.map((q) => (
                        <tr key={q.id}>
                          <td className="px-3 py-2 font-mono font-medium">Quote {q.quoteNumber}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(q.grandTotal, currencyCode)}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={statusBadgeVariant(q.status)} dot>
                              {humanizeEnum(q.status)}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Active Subscriptions ({data.subscriptions.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {data.subscriptions.length === 0 ? (
                <p className="py-6 text-center text-muted-foreground">No subscriptions enrolled.</p>
              ) : (
                data.subscriptions.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2.5"
                  >
                    <div>
                      <div className="font-mono font-medium">{s.subscriptionNumber}</div>
                      <div className="text-[11px] text-muted-foreground">{s.plan.name}</div>
                    </div>
                    <Badge variant={statusBadgeVariant(s.status)} dot>
                      {humanizeEnum(s.status)}
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function CustomerPortalPage() {
  return (
    <Suspense fallback={<PortalSkeleton />}>
      <CustomerPortalInner />
    </Suspense>
  );
}
