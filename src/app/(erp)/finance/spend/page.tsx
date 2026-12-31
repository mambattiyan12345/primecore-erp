"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CreditCard,
  PieChart,
  Plane,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  formatPercent,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface SpendOverviewPayload {
  kpis: {
    totalBudgeted: string;
    totalBudgetActual: string;
    budgetVariance: string;
    budgetUtilizationPct: string;
    totalCardLimit: string;
    totalCardSpend: string;
    cardUtilizationPct: string;
    unmatchedCardTxns: number;
    totalExpenseClaims: string;
    expenseClaimCount: number;
    eligibleItcTotal: string;
    blockedItc175Total: string;
    totalTripBudget: string;
    tripCount: number;
    totalVendorBilled: string;
    openApBalance: string;
    overdueApBalance: string;
    msmeAtRiskCount: number;
  };
  budgetRows: Array<{
    budgetName: string;
    accountCode: string;
    accountName: string;
    costCentre: string;
    budgeted: string;
    actual: string;
    variance: string;
    utilizationPct: string;
  }>;
  cardSummaries: Array<{
    id: string;
    cardLabel: string;
    last4: string;
    holderName: string;
    monthlyLimit: string;
    spent: string;
    utilizationPct: string;
    unmatchedCount: number;
  }>;
  recentClaims: Array<{
    id: string;
    claimNumber: string;
    claimDate: string;
    claimant: string;
    totalAmount: string;
    status: string;
  }>;
  upcomingPayables: Array<{
    id: string;
    billNumber: string;
    vendorName: string;
    isMsme: boolean;
    dueDate: string;
    balanceDueBase: string;
    status: string;
  }>;
}

export default function FinanceSpendControlPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [data, setData] = useState<SpendOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/suites/spend-overview");
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Failed to load spend control overview.");
        return;
      }
      setData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const kpis = data?.kpis;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spend Control Command Center"
        description="Unified CFO governance over Budgets vs Actual, Corporate Card limits, T&E Expense Claims, Sec 17(5) ITC eligibility, and Vendor AP / MSME 43B(h) obligations."
        actions={
          <>
            <Link href="/spend/expenses">
              <Button variant="outline" size="sm">
                <CreditCard className="h-3.5 w-3.5" />
                Manage T&amp;E
              </Button>
            </Link>
            <Link href="/accounting/budgets">
              <Button variant="outline" size="sm">
                <PieChart className="h-3.5 w-3.5" />
                Budgets
              </Button>
            </Link>
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              Refresh
            </Button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Budget Utilization</span>
                <PieChart className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatPercent(kpis?.budgetUtilizationPct ?? "0", 1)}
              </div>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                {formatCurrency(kpis?.totalBudgetActual ?? "0", currencyCode)} /{" "}
                {formatCurrency(kpis?.totalBudgeted ?? "0", currencyCode)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Corporate Card Spend</span>
                <CreditCard className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis?.totalCardSpend ?? "0", currencyCode)}
              </div>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                {formatPercent(kpis?.cardUtilizationPct ?? "0", 1)} of limit ·{" "}
                {kpis?.unmatchedCardTxns ?? 0} unmatched
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Expense Claims &amp; ITC</span>
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis?.totalExpenseClaims ?? "0", currencyCode)}
              </div>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                ITC 1200: {formatCurrency(kpis?.eligibleItcTotal ?? "0", currencyCode)} · Blocked
                6400: {formatCurrency(kpis?.blockedItc175Total ?? "0", currencyCode)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Open Vendor AP</span>
                <Wallet className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis?.openApBalance ?? "0", currencyCode)}
              </div>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                Overdue: {formatCurrency(kpis?.overdueApBalance ?? "0", currencyCode)} · MSME
                watch: {kpis?.msmeAtRiskCount ?? 0}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Budgets vs Actual */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Budgets vs Actual Spend</CardTitle>
            <CardDescription>Live posted GL variance across active fiscal year budgets</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : !data?.budgetRows.length ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No active budget lines configured yet. Create one under Accounting -&gt; Budgets.
              </div>
            ) : (
              <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Account</th>
                      <th className="px-3 py-2 text-right">Budget</th>
                      <th className="px-3 py-2 text-right">Actual</th>
                      <th className="px-3 py-2 text-right">Used %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {data.budgetRows.map((row, idx) => {
                      const pct = Number(row.utilizationPct) || 0;
                      return (
                        <tr key={idx}>
                          <td className="px-3 py-2">
                            <span className="font-mono text-muted-foreground">{row.accountCode}</span>{" "}
                            <span className="font-medium text-foreground">{row.accountName}</span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(row.budgeted, currencyCode)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(row.actual, currencyCode)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right">
                            <Badge
                              variant={pct > 100 ? "destructive" : pct > 80 ? "warning" : "success"}
                              className="font-mono tabular-nums"
                            >
                              {formatPercent(row.utilizationPct, 1)}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Corporate Card Utilization */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Corporate Card Limits &amp; Feeds</CardTitle>
            <CardDescription>
              Travel budget committed: {formatCurrency(kpis?.totalTripBudget ?? "0", currencyCode)} (
              {kpis?.tripCount ?? 0} trips)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : !data?.cardSummaries.length ? (
              <div className="flex flex-col items-center gap-1 py-8 text-center text-xs text-muted-foreground">
                <Plane className="h-4 w-4" />
                <span>No corporate cards issued yet.</span>
              </div>
            ) : (
              data.cardSummaries.map((card) => {
                const pct = Math.min(100, Number(card.utilizationPct) || 0);
                return (
                  <div
                    key={card.id}
                    className="space-y-1.5 rounded-lg border border-border bg-background p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-foreground">{card.cardLabel}</span>{" "}
                        <span className="font-mono text-muted-foreground">••{card.last4}</span>
                        <span className="ml-2 text-muted-foreground">({card.holderName})</span>
                      </div>
                      <Badge
                        variant={pct >= 90 ? "destructive" : pct >= 70 ? "warning" : "secondary"}
                        className="font-mono tabular-nums"
                      >
                        {formatPercent(card.utilizationPct, 1)}
                      </Badge>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all",
                          pct >= 90
                            ? "bg-destructive"
                            : pct >= 70
                            ? "bg-amber-500"
                            : "bg-primary"
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex justify-between font-mono text-[11px] tabular-nums text-muted-foreground">
                      <span>Spent: {formatCurrency(card.spent, currencyCode)}</span>
                      <span>Limit: {formatCurrency(card.monthlyLimit, currencyCode)}</span>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Upcoming Payables & Recent Claims */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              Upcoming Vendor Payables &amp; MSME 43B(h)
            </CardTitle>
            <CardDescription>Open vendor bills converted at booking exchange rates</CardDescription>
          </CardHeader>
          <CardContent>
            {!data?.upcomingPayables.length ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                All vendor bills are settled.
              </p>
            ) : (
              <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Bill #</th>
                      <th className="px-3 py-2">Vendor</th>
                      <th className="px-3 py-2">Due Date</th>
                      <th className="px-3 py-2 text-right">Balance Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {data.upcomingPayables.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-mono font-medium">{b.billNumber}</td>
                        <td className="px-3 py-2">
                          <span className="font-medium">{b.vendorName}</span>
                          {b.isMsme && (
                            <Badge variant="warning" className="ml-1.5 text-[10px]">
                              MSME 43B(h)
                            </Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">
                          {formatDateShort(b.dueDate)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(b.balanceDueBase, currencyCode)}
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
            <CardTitle className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-primary" />
              Recent Employee Expense Claims
            </CardTitle>
            <CardDescription>Policy-verified expense disbursements</CardDescription>
          </CardHeader>
          <CardContent>
            {!data?.recentClaims.length ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No employee expense claims logged yet.
              </p>
            ) : (
              <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Claim #</th>
                      <th className="px-3 py-2">Claimant</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {data.recentClaims.map((c) => (
                      <tr key={c.id}>
                        <td className="px-3 py-2 font-mono font-medium">{c.claimNumber}</td>
                        <td className="px-3 py-2">{c.claimant}</td>
                        <td className="px-3 py-2">
                          <Badge variant={statusBadgeVariant(c.status)} dot>
                            {humanizeEnum(c.status)}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(c.totalAmount, currencyCode)}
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
  );
}
