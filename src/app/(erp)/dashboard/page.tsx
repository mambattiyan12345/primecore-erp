"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency } from "@/lib/decimal";

interface FinancialSummary {
  totalIncome: string;
  totalExpense: string;
  netProfit: string;
  totalAssets: string;
  totalLiabilities: string;
  totalEquityIncludingProfit: string;
}

export default function DashboardPage() {
  const { uxMode, organization } = useErp();
  const [summary, setSummary] = useState<FinancialSummary | null>(null);
  const [voucherCount, setVoucherCount] = useState<number>(0);
  const [pendingApprovals, setPendingApprovals] = useState<number>(0);

  useEffect(() => {
    async function load() {
      const [finRes, vouRes, appRes] = await Promise.all([
        fetch("/api/reports/financials"),
        fetch("/api/accounting/vouchers"),
        fetch("/api/governance/approvals"),
      ]);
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
    }
    load();
  }, []);

  const chartData = summary
    ? [
        { name: "Income", amount: Number(summary.totalIncome) },
        { name: "Expense", amount: Number(summary.totalExpense) },
        { name: "Net Profit", amount: Number(summary.netProfit) },
        { name: "Assets", amount: Number(summary.totalAssets) },
        { name: "Liabilities", amount: Number(summary.totalLiabilities) },
      ]
    : [];

  if (uxMode === "POWER") {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Gateway of PrimeCore (TallyPrime Power Mode)</CardTitle>
            <CardDescription>
              Keyboard-first navigation — use Alt+G or F4–F9 anywhere
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="font-semibold uppercase text-muted-foreground">Masters & Transactions</div>
            <div className="grid gap-1.5">
              <Link href="/accounting/coa" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>C</strong> — Chart of Accounts (Groups & Ledgers)
              </Link>
              <Link href="/accounting/vouchers/new" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>F7</strong> — Accounting Vouchers (Double-Entry)
              </Link>
              <Link href="/accounting/vouchers" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>K</strong> — Day Book & Posted Vouchers ({voucherCount})
              </Link>
              <Link href="/accounting/cost-centres" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>O</strong> — Cost Centres & Categories
              </Link>
              <Link href="/accounting/budgets" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>B</strong> — Budgets & Variance
              </Link>
              <Link href="/accounting/fixed-assets" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>A</strong> — Fixed Assets & Depreciation (SLM/WDV)
              </Link>
              <Link href="/accounting/forex" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>X</strong> — Multi-Currency Forex Revaluation
              </Link>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Reports & Governance</CardTitle>
            <CardDescription>Real-time Trial Balance, Schedule III & MCA Audit</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded border p-3">
                <div className="text-muted-foreground">Total Assets</div>
                <div className="text-base font-bold">
                  {formatCurrency(summary?.totalAssets ?? "0", organization.baseCurrencyCode)}
                </div>
              </div>
              <div className="rounded border p-3">
                <div className="text-muted-foreground">Net Profit</div>
                <div className="text-base font-bold">
                  {formatCurrency(summary?.netProfit ?? "0", organization.baseCurrencyCode)}
                </div>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Link href="/reports/financials" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>R</strong> — Trial Balance, P&L & Balance Sheet (Schedule III)
              </Link>
              <Link href="/settings/approvals" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>W</strong> — Approval Workflows ({pendingApprovals} pending)
              </Link>
              <Link href="/settings/locking-audit" className="rounded border px-3 py-2 hover:bg-accent">
                <strong>L</strong> — Period Locks & Permanent MCA Edit Log
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Executive Financial Overview</h1>
          <p className="text-xs text-muted-foreground">
            Phase 1 Core Financials • Unified Multi-Currency Double-Entry Ledger
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/accounting/vouchers/new">
            <Button size="sm">+ New Voucher</Button>
          </Link>
          <Link href="/reports/financials">
            <Button size="sm" variant="outline">
              Schedule III Reports
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardDescription>Total Income</CardDescription>
            <CardTitle className="text-xl">
              {formatCurrency(summary?.totalIncome ?? "0", organization.baseCurrencyCode)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Total Expenses</CardDescription>
            <CardTitle className="text-xl">
              {formatCurrency(summary?.totalExpense ?? "0", organization.baseCurrencyCode)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Net Profit</CardDescription>
            <CardTitle className="text-xl">
              {formatCurrency(summary?.netProfit ?? "0", organization.baseCurrencyCode)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Posted Vouchers / Pending Approvals</CardDescription>
            <CardTitle className="flex items-center gap-2 text-xl">
              <span>{voucherCount}</span>
              <Badge variant={pendingApprovals > 0 ? "warning" : "success"}>
                {pendingApprovals} pending
              </Badge>
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Financial Position Snapshot</CardTitle>
          <CardDescription>Live aggregation from posted base-currency voucher lines</CardDescription>
        </CardHeader>
        <CardContent className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="name" fontSize={12} />
              <YAxis fontSize={12} />
              <Tooltip />
              <Bar dataKey="amount" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  );
}
