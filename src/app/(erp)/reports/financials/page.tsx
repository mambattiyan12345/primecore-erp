"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";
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
  const [data, setData] = useState<FinancialResponse | null>(null);
  const [bsFormat, setBsFormat] = useState<"T_FORMAT" | "VERTICAL" | "SCHEDULE_III">("T_FORMAT");

  useEffect(() => {
    fetch("/api/reports/financials")
      .then((r) => r.json())
      .then(setData);
  }, []);

  const columns: ColumnDef<TrialBalanceRow>[] = [
    { accessorKey: "code", header: "Code" },
    {
      accessorKey: "name",
      header: "Ledger Account (Click to Drill Down)",
      cell: ({ row }) => (
        <Link
          href={`/reports/ledger-book?accountId=${row.original.accountId}`}
          className="font-medium text-primary hover:underline"
        >
          {row.original.name}
        </Link>
      ),
    },
    { accessorKey: "groupName", header: "Group" },
    { accessorKey: "scheduleIIICode", header: "Schedule III" },
    { accessorKey: "periodDebit", header: "Period Debit" },
    { accessorKey: "periodCredit", header: "Period Credit" },
    { accessorKey: "closingDebit", header: "Closing Dr" },
    { accessorKey: "closingCredit", header: "Closing Cr" },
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Financial Statements, Ratios & AR/AP Aging</h1>
          <p className="text-xs text-muted-foreground">
            Click any Ledger Account below to drill down to monthly transactions & Vouchers
          </p>
        </div>
        <div className="flex items-center gap-2">
          {data && (
            <Badge variant={data.trialBalance.totals.isBalanced ? "success" : "destructive"}>
              Trial Balance: {data.trialBalance.totals.isBalanced ? "TALLIED" : "OUT OF BALANCE"} (Dr{" "}
              {data.trialBalance.totals.closingDebit} / Cr {data.trialBalance.totals.closingCredit})
            </Badge>
          )}
          <Button size="sm" variant="outline" onClick={() => window.print()} className="no-print">
            Print / PDF
          </Button>
        </div>
      </div>

      {/* 3-Way Balance Sheet Format Toggle */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Balance Sheet</CardTitle>
            <CardDescription>Toggle between Tally Horizontal T-Format, Zoho Vertical & India Schedule III</CardDescription>
          </div>
          <div className="flex gap-1 no-print">
            <Button size="sm" variant={bsFormat === "T_FORMAT" ? "default" : "outline"} onClick={() => setBsFormat("T_FORMAT")}>
              Tally T-Format
            </Button>
            <Button size="sm" variant={bsFormat === "VERTICAL" ? "default" : "outline"} onClick={() => setBsFormat("VERTICAL")}>
              Zoho Vertical
            </Button>
            <Button size="sm" variant={bsFormat === "SCHEDULE_III" ? "default" : "outline"} onClick={() => setBsFormat("SCHEDULE_III")}>
              Schedule III
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {bsFormat === "T_FORMAT" ? (
            <div className="grid gap-4 md:grid-cols-2 text-xs">
              <div className="rounded border p-3 space-y-1.5">
                <div className="font-semibold border-b pb-1">Liabilities & Equity</div>
                {liabEqRows.map((r) => (
                  <div key={r.accountId} className="flex justify-between">
                    <Link href={`/reports/ledger-book?accountId=${r.accountId}`} className="hover:underline">
                      {r.name}
                    </Link>
                    <span className="font-mono">{Number(r.closingCredit) > 0 ? r.closingCredit : `-${r.closingDebit}`}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t pt-1 font-semibold">
                  <span>Current Period Net Profit</span>
                  <span className="font-mono">{data?.summary.netProfit ?? "0.00"}</span>
                </div>
              </div>
              <div className="rounded border p-3 space-y-1.5">
                <div className="font-semibold border-b pb-1">Assets</div>
                {assetRows.map((r) => (
                  <div key={r.accountId} className="flex justify-between">
                    <Link href={`/reports/ledger-book?accountId=${r.accountId}`} className="hover:underline">
                      {r.name}
                    </Link>
                    <span className="font-mono">{Number(r.closingDebit) > 0 ? r.closingDebit : `-${r.closingCredit}`}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t pt-1 font-semibold">
                  <span>Total Assets</span>
                  <span className="font-mono">{data?.summary.totalAssets ?? "0.00"}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              <div className="font-semibold text-muted-foreground">
                {bsFormat === "SCHEDULE_III" ? "Schedule III Division I Grouping" : "Vertical Balance Sheet"}
              </div>
              {[...assetRows, ...liabEqRows].map((r) => (
                <div key={r.accountId} className="flex justify-between border-b pb-1">
                  <span>
                    {bsFormat === "SCHEDULE_III" ? `[${r.scheduleIIICode ?? "OTHER"}] ` : ""}
                    {r.name}
                  </span>
                  <span className="font-mono">
                    {Number(r.closingDebit) > 0 ? `${r.closingDebit} Dr` : `${r.closingCredit} Cr`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {data && (
        <div className="grid gap-4 md:grid-cols-4">
          <Card>
            <CardHeader>
              <CardDescription>P&L Net Profit</CardDescription>
              <CardTitle>{data.summary.netProfit}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs">
              Income {data.summary.totalIncome} | Expense {data.summary.totalExpense}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>Cash Flow & Liquidity</CardDescription>
              <CardTitle>{data.cashFlow.cashAndBankClosing}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs">Operating CF: {data.cashFlow.operatingCashFlow}</CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>Financial Ratios</CardDescription>
              <CardTitle>CR: {data.ratios.currentRatio}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs">
              Net Margin {data.ratios.netMarginPct}% | D/E {data.ratios.debtToEquity}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>AR / AP Aging (0-30 / 31-60 / 61-90 / 90+)</CardDescription>
              <CardTitle className="text-xs font-mono">
                AR: {data.aging.receivables.b0_30} / {data.aging.receivables.b31_60} / {data.aging.receivables.b61_90} / {data.aging.receivables.b90plus}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs font-mono">
              AP: {data.aging.payables.b0_30} / {data.aging.payables.b31_60} / {data.aging.payables.b61_90} / {data.aging.payables.b90plus}
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={data?.trialBalance.rows ?? []}
        searchPlaceholder="Filter Trial Balance..."
      />
    </div>
  );
}
