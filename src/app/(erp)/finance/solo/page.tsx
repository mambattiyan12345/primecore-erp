"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import {
  ArrowUpRight,
  Link2,
  PenTool,
  Receipt,
  Sparkles,
  Store,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  grandTotal: string;
  balanceDue: string;
  status: string;
  customer: { name: string };
}

interface PayPageSummary {
  id: string;
  slug: string;
  title: string;
  totalCollected: string;
  isActive: boolean;
}

export default function FinanceSoloHubPage() {
  const { organization, user } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);
  const [pages, setPages] = useState<PayPageSummary[]>([]);
  const [pendingClearing, setPendingClearing] = useState("0.00");
  const [totalExpenses, setTotalExpenses] = useState("0.00");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [salesRes, checkoutRes, payRes, spendRes] = await Promise.all([
        fetch("/api/sales/documents"),
        fetch("/api/suites/checkout"),
        fetch("/api/suites/payments"),
        fetch("/api/suites/spend-overview"),
      ]);
      if (salesRes.ok) {
        const d = await salesRes.json();
        setInvoices((d.invoices ?? []).slice(0, 8));
      }
      if (checkoutRes.ok) {
        const d = await checkoutRes.json();
        setPages((d.pages ?? []).slice(0, 6));
      }
      if (payRes.ok) {
        const d = await payRes.json();
        setPendingClearing(d.kpis?.pendingClearingNet ?? "0.00");
      }
      if (spendRes.ok) {
        const d = await spendRes.json();
        setTotalExpenses(d.kpis?.totalExpenseClaims ?? "0.00");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const metrics = useMemo(() => {
    const active = invoices.filter((i) => i.status !== "CANCELLED");
    const openReceivables = active
      .reduce((acc, i) => acc.plus(new Decimal(i.balanceDue || "0")), new Decimal(0))
      .toDecimalPlaces(2)
      .toFixed(2);
    const invoicedTotal = active
      .reduce((acc, i) => acc.plus(new Decimal(i.grandTotal || "0")), new Decimal(0))
      .toDecimalPlaces(2)
      .toFixed(2);
    return { openReceivables, invoicedTotal };
  }, [invoices]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Solo — Solopreneur & Freelancer Cockpit"
        description={`Streamlined workspace for ${user.fullName} — issue invoices, share instant /p/pay links, collect e-signatures, and track expenses in one place.`}
        badge={
          <Badge variant="default" dot>
            All-in-One Solo Mode
          </Badge>
        }
        actions={
          <>
            <Link href="/sales/invoices">
              <Button size="sm">
                <Receipt className="h-3.5 w-3.5" />
                New Invoice
              </Button>
            </Link>
            <Link href="/finance/checkout">
              <Button variant="outline" size="sm">
                <Link2 className="h-3.5 w-3.5" />
                Create Pay Link
              </Button>
            </Link>
          </>
        }
      />

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Recent Invoiced</span>
                <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(metrics.invoicedTotal, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                Across {invoices.length} latest invoices
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Awaiting Payment (AR)</span>
                <Receipt className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(metrics.openReceivables, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Open client balances</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>In Clearing (1030)</span>
                <Wallet className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(pendingClearing, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Ready for bank payout</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Recorded Expenses</span>
                <Sparkles className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(totalExpenses, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">With ITC &amp; rebill tracking</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Quick Launch Action Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            title: "Hosted Payment Links",
            desc: "Share /p/pay UPI & card checkout links",
            href: "/finance/checkout",
            icon: Link2,
          },
          {
            title: "E-Sign Contracts",
            desc: "Send SHA-256 signed proposals & NDAs",
            href: "/finance/sign",
            icon: PenTool,
          },
          {
            title: "Online Storefront",
            desc: "Sell products or services via /p/store",
            href: "/store",
            icon: Store,
          },
          {
            title: "Log Business Expense",
            desc: "Mileage, per-diem & customer rebilling",
            href: "/spend/expenses",
            icon: Wallet,
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href}>
              <Card className="h-full transition-colors hover:border-primary/40">
                <CardContent className="flex items-start justify-between gap-3 p-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                      <Icon className="h-3.5 w-3.5 text-primary" />
                      {item.title}
                    </div>
                    <p className="text-[11px] text-muted-foreground">{item.desc}</p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Latest Client Invoices</CardTitle>
            <CardDescription>Click any invoice to view or print statutory copy</CardDescription>
          </CardHeader>
          <CardContent>
            {invoices.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No invoices issued yet.
              </p>
            ) : (
              <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Invoice #</th>
                      <th className="px-3 py-2">Client</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-3 py-2 font-mono font-medium">
                          <Link
                            href={`/print/invoice/${inv.id}`}
                            className="text-primary hover:underline"
                          >
                            {inv.invoiceNumber}
                          </Link>
                          <div className="text-[10px] text-muted-foreground">
                            {formatDateShort(inv.invoiceDate)}
                          </div>
                        </td>
                        <td className="px-3 py-2">{inv.customer.name}</td>
                        <td className="px-3 py-2">
                          <Badge variant={statusBadgeVariant(inv.status)} dot>
                            {humanizeEnum(inv.status)}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(inv.balanceDue, currencyCode)}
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
          <CardHeader className="pb-3">
            <CardTitle>Active Hosted Payment Links</CardTitle>
            <CardDescription>Instant checkout links ready to send to clients</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {pages.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">
                No payment links created yet.
              </p>
            ) : (
              pages.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{p.title}</div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      /p/pay/{p.slug}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold tabular-nums">
                      {formatCurrency(p.totalCollected, currencyCode)}
                    </span>
                    <Link href={`/p/pay/${p.slug}`} target="_blank">
                      <Button size="xs" variant="outline">
                        Open
                      </Button>
                    </Link>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
