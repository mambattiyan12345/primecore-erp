"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  FileSpreadsheet,
  Plus,
  ReceiptText,
  Scale,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import { formatCompactCurrency, formatCurrency } from "@/lib/decimal";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { cn } from "@/lib/utils";

interface FinancialSummary {
  totalIncome: string;
  totalExpense: string;
  netProfit: string;
  totalAssets: string;
  totalLiabilities: string;
  totalEquityIncludingProfit: string;
}

interface ChartDatum {
  name: string;
  amount: number;
  fill: string;
}

function ChartTooltip({
  active,
  payload,
  label,
  currencyCode,
}: {
  active?: boolean;
  payload?: Array<{ value: number }>;
  label?: string;
  currencyCode: string;
}) {
  if (!active || !payload?.length) return null;
  const val = payload[0]?.value ?? 0;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="font-medium text-muted-foreground">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-popover-foreground">
        {formatCurrency(val, currencyCode)}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const {
    uxMode,
    organization,
    activeTaxRegime,
    goToOpen,
    findOpen,
    altCOpen,
    helpOpen,
    companyModalOpen,
    botDrawerOpen,
  } = useErp();
  const [summary, setSummary] = useState<FinancialSummary | null>(null);
  const [voucherCount, setVoucherCount] = useState<number>(0);
  const [pendingApprovals, setPendingApprovals] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    if (uxMode !== "POWER") return;
    const anyModalOpen = goToOpen || findOpen || altCOpen || helpOpen || companyModalOpen || botDrawerOpen;
    if (anyModalOpen) return;

    const gatewayMap: Record<string, string> = {
      c: "/accounting/coa",
      k: "/accounting/vouchers",
      o: "/accounting/cost-centres",
      b: "/accounting/budgets",
      a: "/accounting/fixed-assets",
      r: "/reports/financials",
      v: "/reports/ledger-book",
      w: "/settings/approvals",
      t: "/reports/compliance",
      n: "/banking/reconciliation",
    };

    function onGatewayKey(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const dest = gatewayMap[e.key.toLowerCase()];
      if (dest) {
        e.preventDefault();
        router.push(dest);
      }
    }
    window.addEventListener("keydown", onGatewayKey);
    return () => window.removeEventListener("keydown", onGatewayKey);
  }, [uxMode, goToOpen, findOpen, altCOpen, helpOpen, companyModalOpen, botDrawerOpen, router]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [finRes, vouRes, appRes] = await Promise.all([
          fetch("/api/reports/financials"),
          fetch("/api/accounting/vouchers"),
          fetch("/api/governance/approvals"),
        ]);
        if (!active) return;
        if (finRes.ok) {
          const fin = await finRes.json();
          setSummary(fin.summary);
        }
        if (vouRes.ok) {
          const vou = await vouRes.json();
          setVoucherCount((vou.vouchers ?? []).length);
        }
        if (appRes.ok) {
          const app = await appRes.json();
          setPendingApprovals(
            (app.requests ?? []).filter((r: { status: string }) => r.status === "PENDING").length
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const totalIncomeNum = Number(summary?.totalIncome ?? 0);
  const totalExpenseNum = Number(summary?.totalExpense ?? 0);
  const netProfitNum = Number(summary?.netProfit ?? 0);
  const totalAssetsNum = Number(summary?.totalAssets ?? 0);
  const totalLiabilitiesNum = Number(summary?.totalLiabilities ?? 0);
  const totalEquityNum = Number(summary?.totalEquityIncludingProfit ?? 0);

  const isLoss = netProfitNum < 0;
  const netMarginPct =
    totalIncomeNum > 0 ? ((netProfitNum / totalIncomeNum) * 100).toFixed(1) : null;
  const regimeMeta = TAX_REGIMES[activeTaxRegime];

  const pnlChartData: ChartDatum[] = summary
    ? [
        { name: "Income", amount: totalIncomeNum, fill: "#10B981" },
        { name: "Expenses", amount: totalExpenseNum, fill: "#F59E0B" },
        {
          name: isLoss ? "Net Loss" : "Net Profit",
          amount: netProfitNum,
          fill: isLoss ? "#EF4444" : "#635BFF",
        },
      ]
    : [];

  const balanceChartData: ChartDatum[] = summary
    ? [
        { name: "Assets", amount: totalAssetsNum, fill: "#635BFF" },
        { name: "Liabilities", amount: totalLiabilitiesNum, fill: "#94A3B8" },
        { name: "Equity & Profit", amount: totalEquityNum, fill: "#10B981" },
      ]
    : [];

  if (uxMode === "POWER") {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Gateway of PrimeCore"
          description={`Keyboard-first workspace · ${organization.name} · ${regimeMeta.shortLabel} · Press Alt+G or F4–F10 anywhere`}
          badge={<Badge variant="default">Power Mode</Badge>}
          actions={
            <Link href="/accounting/vouchers/new">
              <Button size="sm">
                <Plus className="h-3.5 w-3.5" />
                New Voucher (F7)
              </Button>
            </Link>
          }
        />

        {/* Live Financial Strip (Always synced with Modern Mode, Skeletons while loading) */}
        {loading ? (
          <KpiSkeletonGrid count={4} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Income
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                {formatCurrency(summary?.totalIncome ?? "0", organization.baseCurrencyCode)}
              </div>
            </Card>
            <Card className="p-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Expenses
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                {formatCurrency(summary?.totalExpense ?? "0", organization.baseCurrencyCode)}
              </div>
            </Card>
            <Card className="p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {isLoss ? "Net Loss" : "Net Profit"}
                </span>
                <Badge variant={isLoss ? "destructive" : "success"} dot className="shrink-0">
                  {isLoss ? "Loss" : "Profit"}
                </Badge>
              </div>
              <div
                className={cn(
                  "mt-1 text-lg font-semibold tabular-nums",
                  isLoss
                    ? "text-red-600 dark:text-red-400"
                    : "text-emerald-700 dark:text-emerald-400"
                )}
              >
                {formatCurrency(summary?.netProfit ?? "0", organization.baseCurrencyCode)}
              </div>
            </Card>
            <Card className="p-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Assets
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                {formatCurrency(summary?.totalAssets ?? "0", organization.baseCurrencyCode)}
              </div>
            </Card>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Masters &amp; Transactions</CardTitle>
              <CardDescription>Fast keyboard dispatch into ledgers and journals</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1 text-xs">
              {[
                { href: "/accounting/coa", key: "C", label: "Chart of Accounts (Groups & Ledgers)" },
                { href: "/accounting/vouchers/new", key: "F7", label: "Accounting Vouchers (Double-Entry)" },
                { href: "/accounting/vouchers", key: "K", label: `Day Book & Posted Vouchers (${voucherCount})` },
                { href: "/sales/invoices", key: "F8", label: "Sales & Order-to-Cash (O2C)" },
                { href: "/purchases/bills", key: "F9", label: "Purchases & 3-Way Match (P2P)" },
                { href: "/accounting/cost-centres", key: "O", label: "Cost Centres & Categories" },
                { href: "/accounting/budgets", key: "B", label: "Budgets & Variance" },
                { href: "/accounting/fixed-assets", key: "A", label: "Fixed Assets & Depreciation" },
                { href: "/accounting/forex", key: "Alt+Z", label: "Multi-Currency Forex Revaluation" },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center justify-between gap-2 rounded-md border border-transparent px-3 py-2 transition-colors hover:border-border hover:bg-accent"
                >
                  <span className="font-medium text-foreground">{item.label}</span>
                  <kbd className="shrink-0 whitespace-nowrap rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary dark:text-indigo-300">
                    {item.key}
                  </kbd>
                </Link>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Reports, Compliance &amp; Governance</CardTitle>
              <CardDescription>Real-time Trial Balance, Schedule III &amp; MCA Audit</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1 text-xs">
              {[
                { href: "/reports/financials", key: "R", label: "Trial Balance, P&L & Balance Sheet (Schedule III)" },
                { href: "/reports/ledger-book", key: "V", label: "Drill-Down Ledger Book" },
                { href: "/reports/suite?report=statistics", key: "Alt+E", label: "Display More Reports & Statistics" },
                { href: "/reports/compliance", key: "T", label: "Tax Compliance & E-Invoice" },
                { href: "/banking/reconciliation", key: "N", label: "Bank Reconciliation" },
                { href: "/settings/approvals", key: "W", label: `Approval Workflows (${pendingApprovals} pending)` },
                { href: "/settings/locking-audit", key: "Alt+K", label: "Period Locks & Permanent MCA Edit Log" },
                { href: "/settings/backup", key: "Alt+Y", label: "Backup & Restore" },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center justify-between gap-2 rounded-md border border-transparent px-3 py-2 transition-colors hover:border-border hover:bg-accent"
                >
                  <span className="font-medium text-foreground">{item.label}</span>
                  <kbd className="shrink-0 whitespace-nowrap rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                    {item.key}
                  </kbd>
                </Link>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Financial Overview"
        description={`Live multi-currency general ledger & governance snapshot · ${regimeMeta.label}`}
        actions={
          <>
            <Link href="/reports/financials">
              <Button size="sm" variant="outline">
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Financial Statements
              </Button>
            </Link>
            <Link href="/accounting/vouchers/new">
              <Button size="sm">
                <Plus className="h-3.5 w-3.5" />
                New Voucher
              </Button>
            </Link>
          </>
        }
      />

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Total Income */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Total Income
                </span>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <TrendingUp className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="pt-1 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(summary?.totalIncome ?? "0", organization.baseCurrencyCode)}
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <p className="text-[11px] text-muted-foreground">
                Posted base-currency revenue ledgers
              </p>
            </CardContent>
          </Card>

          {/* Total Expenses */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Total Expenses
                </span>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-400">
                  <Wallet className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="pt-1 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(summary?.totalExpense ?? "0", organization.baseCurrencyCode)}
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <p className="text-[11px] text-muted-foreground">
                Direct &amp; indirect operating costs
              </p>
            </CardContent>
          </Card>

          {/* Net Profit / Net Loss with Semantic Status + Icon */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {isLoss ? "Net Loss" : "Net Profit"}
                </span>
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
                    isLoss
                      ? "bg-red-500/10 text-red-600 dark:text-red-400"
                      : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  )}
                >
                  {isLoss ? (
                    <TrendingDown className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  )}
                </span>
              </div>
              <div
                className={cn(
                  "pt-1 text-2xl font-semibold tracking-tight tabular-nums",
                  isLoss
                    ? "text-red-600 dark:text-red-400"
                    : "text-emerald-700 dark:text-emerald-400"
                )}
              >
                {formatCurrency(summary?.netProfit ?? "0", organization.baseCurrencyCode)}
              </div>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-2 pt-0">
              <Badge variant={isLoss ? "destructive" : "success"} dot>
                {isLoss ? (
                  <span className="inline-flex items-center gap-0.5">
                    <ArrowDownRight className="h-3 w-3" />
                    Deficit
                  </span>
                ) : (
                  "Surplus"
                )}
              </Badge>
              {netMarginPct !== null && (
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {netMarginPct}% net margin
                </span>
              )}
            </CardContent>
          </Card>

          {/* Posted Vouchers & Governance */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Ledger Activity
                </span>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary dark:text-indigo-300">
                  <ReceiptText className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="pt-1 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {voucherCount}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">vouchers</span>
              </div>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-0">
              <Badge variant={pendingApprovals > 0 ? "warning" : "success"} dot>
                {pendingApprovals > 0 ? `${pendingApprovals} pending approval` : "All approved"}
              </Badge>
              <Link
                href="/accounting/vouchers"
                className="shrink-0 whitespace-nowrap text-[11px] font-medium text-primary hover:underline"
              >
                Day Book →
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Separated P&L vs Balance Sheet Charts (No Magnitude Distortion, Compact Formatted Axes) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <CardTitle>Profit &amp; Loss Performance</CardTitle>
                <CardDescription>
                  Operating income vs. expenses and resulting period profit/loss
                </CardDescription>
              </div>
              <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                {organization.baseCurrencyCode}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="h-72">
            {loading ? (
              <div className="flex h-full items-end gap-6 px-6 pb-6">
                <Skeleton className="h-44 flex-1" />
                <Skeleton className="h-56 flex-1" />
                <Skeleton className="h-28 flex-1" />
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pnlChartData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                  <CartesianGrid
                    stroke="hsl(var(--border))"
                    strokeOpacity={0.65}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="name"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={64}
                    tickFormatter={(v) => formatCompactCurrency(v, organization.baseCurrencyCode)}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                    content={<ChartTooltip currencyCode={organization.baseCurrencyCode} />}
                  />
                  {isLoss && <ReferenceLine y={0} stroke="hsl(var(--border))" strokeWidth={1.5} />}
                  <Bar dataKey="amount" radius={[6, 6, 0, 0]} maxBarSize={56}>
                    {pnlChartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <CardTitle>Balance Sheet Position</CardTitle>
                <CardDescription>
                  Total assets compared with liabilities and equity including current profit
                </CardDescription>
              </div>
              <Link
                href="/reports/financials"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline"
              >
                <Scale className="h-3.5 w-3.5 shrink-0" />
                Drill down
              </Link>
            </div>
          </CardHeader>
          <CardContent className="h-72">
            {loading ? (
              <div className="flex h-full items-end gap-6 px-6 pb-6">
                <Skeleton className="h-52 flex-1" />
                <Skeleton className="h-36 flex-1" />
                <Skeleton className="h-44 flex-1" />
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={balanceChartData}
                  margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid
                    stroke="hsl(var(--border))"
                    strokeOpacity={0.65}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="name"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={64}
                    tickFormatter={(v) => formatCompactCurrency(v, organization.baseCurrencyCode)}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  />
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                    content={<ChartTooltip currencyCode={organization.baseCurrencyCode} />}
                  />
                  {isLoss && <ReferenceLine y={0} stroke="hsl(var(--border))" strokeWidth={1.5} />}
                  <Bar dataKey="amount" radius={[6, 6, 0, 0]} maxBarSize={56}>
                    {balanceChartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
