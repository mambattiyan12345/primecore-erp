"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ClipboardList, FileText, Landmark, ShieldAlert, ShoppingCart, Wallet } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton, TableSkeleton } from "@/components/ui/skeleton";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface VendorPortalPayload {
  organization: { name: string; baseCurrencyCode: string };
  vendor: { name: string; code: string; taxId: string | null };
  purchaseOrders: Array<{
    id: string;
    poNumber: string;
    orderDate: string;
    grandTotal: string;
    status: string;
  }>;
  bills: Array<{
    id: string;
    billNumber: string;
    billDate: string;
    grandTotal: string;
    balanceDue: string;
    matchStatus: string;
  }>;
  rfqs: Array<{
    id: string;
    rfqNumber: string;
    title: string;
    status: string;
    invites: Array<{ quotedTotal: string | null }>;
  }>;
  error?: string;
}

function VendorPortalSkeleton() {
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

function VendorPortalInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [data, setData] = useState<VendorPortalPayload | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [bidTotals, setBidTotals] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    fetch(`/api/portal/vendor?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then(setData)
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  async function submitBid(rfqId: string) {
    const val = bidTotals[rfqId];
    if (!val) return;
    setStatusMsg(null);
    setSubmittingId(rfqId);
    try {
      const res = await fetch("/api/portal/vendor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, rfqId, quotedTotal: val }),
      });
      if (res.ok) {
        setStatusMsg("Your quotation has been submitted.");
      }
      load();
    } finally {
      setSubmittingId(null);
    }
  }

  const totalDue = useMemo(
    () => (data?.bills ?? []).reduce((s, b) => s + (Number(b.balanceDue) || 0), 0),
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
              The Vendor Self-Service Portal requires a valid access token URL (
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
        <VendorPortalSkeleton />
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
                {data.organization.name} — Vendor Portal
              </h1>
              <p className="text-xs text-muted-foreground">
                Supplier: <strong className="text-foreground">{data.vendor.name}</strong> (
                <span className="font-mono">{data.vendor.code}</span>) · Tax ID:{" "}
                <span className="font-mono">{data.vendor.taxId ?? "—"}</span>
              </p>
            </div>
          </div>
          <Badge variant="success" dot>
            Supplier Self-Service
          </Badge>
        </header>

        {statusMsg && (
          <div
            role="status"
            className="rounded-lg border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          >
            {statusMsg}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Open RFQs</span>
                <ClipboardList className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {data.rfqs.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Sourcing bid requests</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Purchase Orders</span>
                <ShoppingCart className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {data.purchaseOrders.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Issued supplier POs</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Vendor Bills</span>
                <FileText className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {data.bills.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">3-way matched invoices</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Balance Receivable</span>
                <Wallet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(totalDue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Pending settlement ({currencyCode})</p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Open RFQs &amp; Bid Submission</CardTitle>
            <CardDescription>Submit competitive total quotes in {currencyCode}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {data.rfqs.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">No open RFQs at this time.</p>
            ) : (
              data.rfqs.map((r) => (
                <div
                  key={r.id}
                  className="space-y-3 rounded-lg border border-border bg-card p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-primary">{r.rfqNumber}</span>{" "}
                      <span className="font-medium text-foreground">— {r.title}</span>
                    </div>
                    <Badge variant={statusBadgeVariant(r.status)} dot>
                      {humanizeEnum(r.status)}
                    </Badge>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <Field
                      label={`Your Quoted Total (${currencyCode})`}
                      htmlFor={`rfq-bid-${r.id}`}
                      className="flex-1"
                    >
                      <Input
                        id={`rfq-bid-${r.id}`}
                        placeholder="0.00"
                        value={bidTotals[r.id] ?? r.invites[0]?.quotedTotal ?? ""}
                        onChange={(e) =>
                          setBidTotals((b) => ({ ...b, [r.id]: e.target.value }))
                        }
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                    <Button
                      size="sm"
                      disabled={submittingId === r.id}
                      onClick={() => submitBid(r.id)}
                    >
                      {submittingId === r.id ? "Submitting..." : "Submit Bid"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Purchase Orders ({data.purchaseOrders.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {data.purchaseOrders.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">No purchase orders.</p>
              ) : (
                <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">PO #</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2 text-right">Total</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {data.purchaseOrders.map((po) => (
                        <tr key={po.id}>
                          <td className="px-3 py-2 font-mono font-medium">{po.poNumber}</td>
                          <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">
                            {formatDateShort(po.orderDate)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(po.grandTotal, currencyCode)}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={statusBadgeVariant(po.status)} dot>
                              {humanizeEnum(po.status)}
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
              <CardTitle>Vendor Bills ({data.bills.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {data.bills.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">No bills recorded.</p>
              ) : (
                <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Bill #</th>
                        <th className="px-3 py-2">3-Way Match</th>
                        <th className="px-3 py-2 text-right">Balance Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {data.bills.map((b) => (
                        <tr key={b.id}>
                          <td className="px-3 py-2 font-mono font-medium">{b.billNumber}</td>
                          <td className="px-3 py-2">
                            <Badge variant={statusBadgeVariant(b.matchStatus)} dot>
                              {humanizeEnum(b.matchStatus)}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {formatCurrency(b.balanceDue, currencyCode)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function VendorPortalPage() {
  return (
    <Suspense fallback={<VendorPortalSkeleton />}>
      <VendorPortalInner />
    </Suspense>
  );
}
