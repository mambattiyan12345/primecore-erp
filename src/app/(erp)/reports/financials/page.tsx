"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Printer } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, TableSkeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCompactCurrency, formatCurrency } from "@/lib/decimal";
import { cn } from "@/lib/utils";
import type { TrialBalanceRow } from "@/types/accounting";

interface FinancialResponse {
  trialBalance: {
    rows: TrialBalanceRow[];
    totals: { closingDebit: string; closingCredit: string; isBalanced: boolean };
  };
  summary: {
    totalIncome: string;
    totalExpense: string;
    netProfit: string;
    totalAssets: string;
    totalLiabilities: string;
    totalEquityIncludingProfit: string;
  };
  cashFlow: { operatingCashFlow: string; cashAndBankClosing: string };
  ratios: { currentRatio: string; netMarginPct: string; debtToEquity: string };
  aging: {
    receivables: { b0_30: string; b31_60: string; b61_90: string; b90plus: string };
    payables: { b0_30: string; b31_60: string; b61_90: string; b90plus: string };
  };
}

export default function FinancialsReportPage() {
  const { organization } = useErp();
  const [data, setData] = useState<FinancialResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [bsFormat, setBsFormat] = useState<"T_FORMAT" | "VERTICAL" | "SCHEDULE_III">("T_FORMAT");

  useEffect(() => {
    let active = true;
    fetch("/api/reports/financials")
      .then((r) => r.json())
      .then((d) => {
        if (active) setData(d);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const curr = organization.baseCurrencyCode;
  const netProfitNum = Number(data?.summary.netProfit ?? 0);
  const isLoss = netProfitNum < 0;

  const columns: ColumnDef<TrialBalanceRow>[] = [
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span>,
    },
    {
      accessorKey: "name",
      header: "Ledger Account",
      cell: ({ row }) => (
        <Link
          href={`/reports/ledger-book?accountId=${row.original.accountId}`}
          className="font-medium text-primary hover:underline"
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      accessorKey: "groupName",
      header: "Group",
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.groupName}</span>,
    },
    {
      accessorKey: "scheduleIIICode",
      header: "Schedule III",
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.original.scheduleIIICode ?? "—"}
        </span>
      ),
    },
    {
      accessorKey: "periodDebit",
      header: "Period Debit",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono tabular-nums">{formatCurrency(row.original.periodDebit, curr)}</span>
      ),
    },
    {
      accessorKey: "periodCredit",
      header: "Period Credit",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono tabular-nums">{formatCurrency(row.original.periodCredit, curr)}</span>
      ),
    },
    {
      accessorKey: "closingDebit",
      header: "Closing Dr",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono tabular-nums">{formatCurrency(row.original.closingDebit, curr)}</span>
      ),
    },
    {
      accessorKey: "closingCredit",
      header: "Closing Cr",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono tabular-nums">{formatCurrency(row.original.closingCredit, curr)}</span>
      ),
    },
  ];

  const assetRows = (data?.trialBalance.rows ?? []).filter(
    (r) => r.nature === "ASSET" && (Number(r.closingDebit) > 0 || Number(r.closingCredit) > 0)
  );
  const liabEqRows = (data?.trialBalance.rows ?? []).filter(
    (r) =>
      (r.nature === "LIABILITY" || r.nature === "EQUITY") &&
      (Number(r.closingDebit) > 0 || Number(r.closingCredit) > 0)
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Financial Statements & Ratios"
        description="Trial Balance, Balance Sheet (T-Format, Vertical, Schedule III), Cash Flow, and AR/AP Aging. Click any ledger to drill down."
        actions={
          <>
            {data && (
              <Badge
                variant={data.trialBalance.totals.isBalanced ? "success" : "destructive"}
                dot
                className="font-mono tabular-nums"
              >
                Trial Balance: {data.trialBalance.totals.isBalanced ? "Tallied" : "Out of Balance"}
              </Badge>
            )}
            <Button size="sm" variant="outline" onClick={() => window.print()} className="no-print">
              <Printer className="h-3.5 w-3.5" />
              Print / PDF
            </Button>
          </>
        }
      />

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        data && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-[11px] uppercase tracking-wider">
                  {isLoss ? "P&L Net Loss" : "P&L Net Profit"}
                </CardDescription>
                <div
                  className={cn(
                    "text-xl font-semibold tabular-nums",
                    isLoss
                      ? "text-red-600 dark:text-red-400"
                      : "text-emerald-700 dark:text-emerald-400"
                  )}
                >
                  {formatCurrency(data.summary.netProfit, curr)}
                </div>
              </CardHeader>
              <CardContent className="text-[11px] tabular-nums text-muted-foreground">
                Income {formatCurrency(data.summary.totalIncome, curr)} · Expense{" "}
                {formatCurrency(data.summary.totalExpense, curr)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-[11px] uppercase tracking-wider">
                  Cash &amp; Bank Closing
                </CardDescription>
                <div className="text-xl font-semibold tabular-nums text-foreground">
                  {formatCurrency(data.cashFlow.cashAndBankClosing, curr)}
                </div>
              </CardHeader>
              <CardContent className="text-[11px] tabular-nums text-muted-foreground">
                Operating CF: {formatCurrency(data.cashFlow.operatingCashFlow, curr)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-[11px] uppercase tracking-wider">
                  Liquidity &amp; Margin Ratios
                </CardDescription>
                <div className="text-xl font-semibold tabular-nums text-foreground">
                  CR {data.ratios.currentRatio}x
                </div>
              </CardHeader>
              <CardContent className="text-[11px] tabular-nums text-muted-foreground">
                Net Margin {data.ratios.netMarginPct}% · D/E {data.ratios.debtToEquity}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-[11px] uppercase tracking-wider">
                  AR / AP Aging (0–30 / 31–60 / 61–90 / 90+)
                </CardDescription>
                <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
                  AR: {formatCompactCurrency(data.aging.receivables.b0_30, curr)} /{" "}
                  {formatCompactCurrency(data.aging.receivables.b31_60, curr)} /{" "}
                  {formatCompactCurrency(data.aging.receivables.b61_90, curr)} /{" "}
                  {formatCompactCurrency(data.aging.receivables.b90plus, curr)}
                </div>
              </CardHeader>
              <CardContent className="font-mono text-[11px] tabular-nums text-muted-foreground">
                AP: {formatCompactCurrency(data.aging.payables.b0_30, curr)} /{" "}
                {formatCompactCurrency(data.aging.payables.b31_60, curr)} /{" "}
                {formatCompactCurrency(data.aging.payables.b61_90, curr)} /{" "}
                {formatCompactCurrency(data.aging.payables.b90plus, curr)}
              </CardContent>
            </Card>
          </div>
        )
      )}

      {/* 3-Way Balance Sheet Format Toggle */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-4">
          <div>
            <CardTitle>Balance Sheet</CardTitle>
            <CardDescription>
              Switch between Horizontal T-Format, Vertical, and India Schedule III grouping
            </CardDescription>
          </div>
          <div className="no-print inline-flex rounded-md border border-border bg-muted p-0.5 text-xs">
            {(
              [
                ["T_FORMAT", "T-Format"],
                ["VERTICAL", "Vertical"],
                ["SCHEDULE_III", "Schedule III"],
              ] as const
            ).map(([fmt, lbl]) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setBsFormat(fmt)}
                className={cn(
                  "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                  bsFormat === fmt
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {lbl}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={4} cols={2} />
          ) : bsFormat === "T_FORMAT" ? (
            <div className="grid gap-4 text-xs md:grid-cols-2">
              <div className="space-y-1.5 rounded-lg border border-border p-4">
                <div className="border-b border-border pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Liabilities &amp; Equity
                </div>
                {liabEqRows.map((r) => (
                  <div key={r.accountId} className="flex justify-between py-1">
                    <Link
                      href={`/reports/ledger-book?accountId=${r.accountId}`}
                      className="text-foreground hover:text-primary hover:underline"
                    >
                      {r.name}
                    </Link>
                    <span className="font-mono tabular-nums text-foreground">
                      {Number(r.closingCredit) > 0
                        ? formatCurrency(r.closingCredit, curr)
                        : formatCurrency(`-${r.closingDebit}`, curr)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-border pt-2 font-semibold">
                  <span>Current Period {isLoss ? "Net Loss" : "Net Profit"}</span>
                  <span
                    className={cn(
                      "font-mono tabular-nums",
                      isLoss
                        ? "text-red-600 dark:text-red-400"
                        : "text-emerald-700 dark:text-emerald-400"
                    )}
                  >
                    {formatCurrency(data?.summary.netProfit ?? "0", curr)}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 rounded-lg border border-border p-4">
                <div className="border-b border-border pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Assets
                </div>
                {assetRows.map((r) => (
                  <div key={r.accountId} className="flex justify-between py-1">
                    <Link
                      href={`/reports/ledger-book?accountId=${r.accountId}`}
                      className="text-foreground hover:text-primary hover:underline"
                    >
                      {r.name}
                    </Link>
                    <span className="font-mono tabular-nums text-foreground">
                      {Number(r.closingDebit) > 0
                        ? formatCurrency(r.closingDebit, curr)
                        : formatCurrency(`-${r.closingCredit}`, curr)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-border pt-2 font-semibold text-foreground">
                  <span>Total Assets</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(data?.summary.totalAssets ?? "0", curr)}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5 text-xs">
              <div className="pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {bsFormat === "SCHEDULE_III"
                  ? "Schedule III Division I Grouping"
                  : "Vertical Balance Sheet"}
              </div>
              {[...assetRows, ...liabEqRows].map((r) => (
                <div
                  key={r.accountId}
                  className="flex justify-between border-b border-border/60 py-1.5"
                >
                  <Link
                    href={`/reports/ledger-book?accountId=${r.accountId}`}
                    className="hover:text-primary hover:underline"
                  >
                    {bsFormat === "SCHEDULE_III" ? (
                      <span className="mr-1.5 font-mono text-[11px] text-muted-foreground">
                        [{r.scheduleIIICode ?? "OTHER"}]
                      </span>
                    ) : null}
                    {r.name}
                  </Link>
                  <span className="font-mono tabular-nums">
                    {Number(r.closingDebit) > 0
                      ? `${formatCurrency(r.closingDebit, curr)} Dr`
                      : `${formatCurrency(r.closingCredit, curr)} Cr`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <DataGrid
        columns={columns}
        data={data?.trialBalance.rows ?? []}
        loading={loading}
        searchPlaceholder="Filter Trial Balance by code, ledger, or Schedule III..."
      />
    </div>
  );
}
