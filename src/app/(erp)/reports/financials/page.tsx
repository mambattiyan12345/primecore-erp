"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, Layers, Printer, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, TableSkeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCompactCurrency, formatCurrency } from "@/lib/decimal";
import { cn } from "@/lib/utils";
import type { TrialBalanceRow } from "@/types/accounting";

interface FinancialResponse {
  period?: { fromDate: string | null; asOfDate: string };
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
    currentAssets?: string;
    currentLiabilities?: string;
  };
  cashFlow: {
    operatingCashFlow: string;
    investingCashFlow?: string;
    financingCashFlow?: string;
    netCashChange?: string;
    cashAndBankOpening?: string;
    cashAndBankClosing: string;
    reconciledClosingCash?: string;
    cashReconciles?: boolean;
    indirectBreakdown?: {
      netProfit: string;
      depreciationAddBack: string;
      deltaReceivables: string;
      deltaInventory: string;
      deltaPayables: string;
      deltaOtherCurrentAssets: string;
      deltaOtherCurrentLiabilities: string;
      workingCapitalAdjustment: string;
    };
  };
  ratios: {
    currentRatio: string;
    quickRatio?: string;
    netMarginPct: string;
    debtToEquity: string;
    dsoDays?: string;
    dpoDays?: string;
    monthlyBurn?: string;
    cashRunwayMonths?: string;
  };
  aging: {
    receivables: { b0_30: string; b31_60: string; b61_90: string; b90plus: string; total?: string };
    payables: { b0_30: string; b31_60: string; b61_90: string; b90plus: string; total?: string };
  };
  scheduleIII?: {
    equityAndLiabilities: Array<{ code: string; label: string; amount: string }>;
    assets: Array<{ code: string; label: string; amount: string }>;
    statementOfProfitAndLoss?: {
      revenueFromOperations: string;
      otherIncome: string;
      totalIncome: string;
      costOfGoodsAndMaterials: string;
      employeeBenefitsExpense: string;
      depreciationAndAmortization: string;
      otherExpenses: string;
      totalExpenses: string;
      profitBeforeTax: string;
    };
    msmePayablesDisclosure?: {
      msmeTotalOutstanding: string;
      msmeOverdueBeyondStatutoryLimit: string;
      msmeOverdueBillCount: number;
      nonMsmeTotalOutstanding: string;
      ageingBuckets: {
        msme: { lt1Yr: string; y1To2: string; y2To3: string; gt3Yr: string };
        others: { lt1Yr: string; y1To2: string; y2To3: string; gt3Yr: string };
      };
    };
  };
}

interface GroupCompanyListItem {
  id: string;
  name: string;
  reportingCurrencyCode: string;
  members: Array<{
    memberOrganizationId: string;
    ownershipPct: string;
    memberOrganization: { name: string; baseCurrencyCode: string };
  }>;
}

interface ConsolidatedPayload {
  groupCompany: {
    id: string;
    name: string;
    reportingCurrencyCode: string;
    memberCount: number;
  };
  summary: {
    totalIncome: string;
    totalExpense: string;
    netProfit: string;
    totalAssets: string;
    totalLiabilities: string;
    totalEquityIncludingProfit: string;
    cashClosing: string;
  };
  trialBalance: {
    rows: Array<{
      code: string;
      name: string;
      nature: string;
      groupName: string;
      closingDebit: string;
      closingCredit: string;
    }>;
    totals: { closingDebit: string; closingCredit: string; isBalanced: boolean };
  };
  memberComparisons: Array<{
    organizationId: string;
    name: string;
    baseCurrencyCode: string;
    ownershipPct: string;
    fxRateToReporting: string;
    fxRateMissing: boolean;
    totalIncome: string;
    totalExpense: string;
    netProfit: string;
    totalAssets: string;
    totalLiabilities: string;
    cashClosing: string;
  }>;
}

type StatementTab = "OVERVIEW" | "PNL" | "CASHFLOW" | "MSME" | "GROUP";

export default function FinancialsReportPage() {
  const { organization, activeFiscalYear } = useErp();
  const [data, setData] = useState<FinancialResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [statementTab, setStatementTab] = useState<StatementTab>("OVERVIEW");
  const [scopeMode, setScopeMode] = useState<"ACTIVE_FY" | "ALL_TIME">("ACTIVE_FY");
  const [bsFormat, setBsFormat] = useState<"T_FORMAT" | "VERTICAL" | "SCHEDULE_III">("T_FORMAT");

  // Group Consolidated Financials state
  const [groups, setGroups] = useState<GroupCompanyListItem[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [consolidated, setConsolidated] = useState<ConsolidatedPayload | null>(null);
  const [groupLoading, setGroupLoading] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    const params = new URLSearchParams();
    if (scopeMode === "ACTIVE_FY" && activeFiscalYear?.startDate && activeFiscalYear?.endDate) {
      params.set("fromDate", activeFiscalYear.startDate);
      params.set("asOfDate", activeFiscalYear.endDate);
    }
    const qs = params.toString();
    fetch(`/api/reports/financials${qs ? `?${qs}` : ""}`)
      .then(async (r) => {
        const payload = await r.json().catch(() => ({}));
        if (!r.ok) {
          throw new Error(payload.error ?? "Failed to load financial statements.");
        }
        return payload as FinancialResponse;
      })
      .then((d) => {
        if (active) setData(d);
      })
      .catch((err) => {
        if (active) {
          setData(null);
          setLoadError(err instanceof Error ? err.message : "Failed to load financial statements.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scopeMode, activeFiscalYear?.id, activeFiscalYear?.startDate, activeFiscalYear?.endDate]);

  useEffect(() => {
    if (statementTab !== "GROUP") return;
    fetch("/api/organization/companies")
      .then((r) => (r.ok ? r.json() : { groupCompanies: [] }))
      .then((d) => {
        const list: GroupCompanyListItem[] = Array.isArray(d.groupCompanies) ? d.groupCompanies : [];
        setGroups(list);
        setSelectedGroupId((prev) => prev || list[0]?.id || "");
      })
      .catch(() => null);
  }, [statementTab]);

  const loadConsolidated = useCallback(
    async (groupId: string) => {
      if (!groupId) {
        setConsolidated(null);
        return;
      }
      setGroupLoading(true);
      setGroupError(null);
      try {
        const params = new URLSearchParams({
          action: "CONSOLIDATED",
          groupCompanyId: groupId,
        });
        if (scopeMode === "ACTIVE_FY" && activeFiscalYear?.startDate && activeFiscalYear?.endDate) {
          params.set("fromDate", activeFiscalYear.startDate);
          params.set("asOfDate", activeFiscalYear.endDate);
        }
        const res = await fetch(`/api/organization/companies?${params.toString()}`);
        const payload = await res.json();
        if (!res.ok) {
          setGroupError(payload.error ?? "Failed to compute group consolidation.");
          setConsolidated(null);
          return;
        }
        setConsolidated(payload.consolidated ?? null);
      } catch {
        setGroupError("Network error while loading group consolidated financials.");
      } finally {
        setGroupLoading(false);
      }
    },
    [scopeMode, activeFiscalYear?.startDate, activeFiscalYear?.endDate]
  );

  useEffect(() => {
    if (statementTab === "GROUP" && selectedGroupId) {
      loadConsolidated(selectedGroupId);
    }
  }, [statementTab, selectedGroupId, loadConsolidated]);

  const curr = organization.baseCurrencyCode;
  const netProfitNum = Number(data?.summary.netProfit ?? 0);
  const isLoss = netProfitNum < 0;

  const columns: ColumnDef<TrialBalanceRow>[] = useMemo(
    () => [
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
    ],
    [curr]
  );

  const assetRows = (data?.trialBalance.rows ?? []).filter(
    (r) => r.nature === "ASSET" && (Number(r.closingDebit) > 0 || Number(r.closingCredit) > 0)
  );
  const liabEqRows = (data?.trialBalance.rows ?? []).filter(
    (r) =>
      (r.nature === "LIABILITY" || r.nature === "EQUITY") &&
      (Number(r.closingDebit) > 0 || Number(r.closingCredit) > 0)
  );

  const pnl = data?.scheduleIII?.statementOfProfitAndLoss;
  const msme = data?.scheduleIII?.msmePayablesDisclosure;
  const cf = data?.cashFlow;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Financial Statements & Ratios"
        description="Schedule III Balance Sheet & Statement of P&L, AS 3 / Ind AS 7 Indirect Cash Flow, MSME Ageing Disclosure, Liquidity Ratios, and Group Consolidation."
        badge={
          activeFiscalYear && scopeMode === "ACTIVE_FY" ? (
            <Badge variant="outline" className="font-mono text-[10px]">
              {activeFiscalYear.code} ({activeFiscalYear.startDate} → {activeFiscalYear.endDate})
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-[10px]">
              Cumulative All-Time
            </Badge>
          )
        }
        actions={
          <>
            <div className="no-print inline-flex rounded-md border border-border bg-muted p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setScopeMode("ACTIVE_FY")}
                className={cn(
                  "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                  scopeMode === "ACTIVE_FY"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Active FY
              </button>
              <button
                type="button"
                onClick={() => setScopeMode("ALL_TIME")}
                className={cn(
                  "rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                  scopeMode === "ALL_TIME"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Cumulative
              </button>
            </div>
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

      {/* Financial Statement View Tabs */}
      {loadError && statementTab !== "GROUP" && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {loadError}
        </div>
      )}
      <div className="no-print flex flex-wrap items-center gap-1.5 border-b border-border pb-3">
        {(
          [
            ["OVERVIEW", "Balance Sheet & Trial Balance"],
            ["PNL", "Schedule III Statement of P&L"],
            ["CASHFLOW", "Cash Flow (AS 3 / Ind AS 7)"],
            ["MSME", "MSME & Payables Ageing"],
            ["GROUP", "Group Consolidated Financials"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatementTab(key)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              statementTab === key
                ? "bg-primary text-primary-foreground shadow-sm"
                : "border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            {key === "GROUP" && <Layers className="h-3.5 w-3.5" />}
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* KPI Strip: P&L, Cash, Liquidity Ratios (CR/Quick), Efficiency & Runway (DSO/DPO/Burn/Runway) */}
      {statementTab !== "GROUP" && (
        loading ? (
          <KpiSkeletonGrid count={4} />
        ) : (
          data && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
                  CFO {formatCurrency(data.cashFlow.operatingCashFlow, curr)} · Runway{" "}
                  {data.ratios.cashRunwayMonths ?? "—"} mo
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription className="text-[11px] uppercase tracking-wider">
                    Liquidity &amp; Margin Ratios
                  </CardDescription>
                  <div className="text-xl font-semibold tabular-nums text-foreground">
                    CR {data.ratios.currentRatio}x · QR {data.ratios.quickRatio ?? "N/A"}x
                  </div>
                </CardHeader>
                <CardContent className="text-[11px] tabular-nums text-muted-foreground">
                  Net Margin {data.ratios.netMarginPct}% · D/E {data.ratios.debtToEquity}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription className="text-[11px] uppercase tracking-wider">
                    Working Capital &amp; Burn
                  </CardDescription>
                  <div className="text-xl font-semibold tabular-nums text-foreground">
                    DSO {data.ratios.dsoDays ?? "0.0"}d · DPO {data.ratios.dpoDays ?? "0.0"}d
                  </div>
                </CardHeader>
                <CardContent className="text-[11px] tabular-nums text-muted-foreground">
                  Monthly Burn:{" "}
                  {formatCompactCurrency(data.ratios.monthlyBurn ?? "0", curr)} / mo
                </CardContent>
              </Card>
            </div>
          )
        )
      )}

      {/* TAB 1: Balance Sheet + Trial Balance */}
      {statementTab === "OVERVIEW" && (
        <>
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
                <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-2">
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
              ) : bsFormat === "SCHEDULE_III" && data?.scheduleIII ? (
                <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-2">
                  <div className="space-y-1.5 rounded-lg border border-border p-4">
                    <div className="border-b border-border pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      I. Equity and Liabilities (Schedule III Division I)
                    </div>
                    {data.scheduleIII.equityAndLiabilities.map((line) => (
                      <div key={line.code} className="flex justify-between py-1">
                        <span>
                          <span className="mr-1.5 font-mono text-[10px] text-muted-foreground">
                            [{line.code}]
                          </span>
                          {line.label}
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatCurrency(line.amount, curr)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1.5 rounded-lg border border-border p-4">
                    <div className="border-b border-border pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      II. Assets (Schedule III Division I)
                    </div>
                    {data.scheduleIII.assets.map((line) => (
                      <div key={line.code} className="flex justify-between py-1">
                        <span>
                          <span className="mr-1.5 font-mono text-[10px] text-muted-foreground">
                            [{line.code}]
                          </span>
                          {line.label}
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatCurrency(line.amount, curr)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 text-xs">
                  <div className="pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Vertical Balance Sheet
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
        </>
      )}

      {/* TAB 2: Schedule III Statement of Profit & Loss */}
      {statementTab === "PNL" && (
        <Card>
          <CardHeader>
            <CardTitle>Statement of Profit and Loss (Companies Act 2013 Schedule III)</CardTitle>
            <CardDescription>
              Statutory line classification across Revenue from Operations, Other Income, COGS, Employee Benefits, Depreciation, and Other Expenses
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton rows={9} cols={2} />
            ) : !pnl ? (
              <p className="text-xs text-muted-foreground">No P&amp;L lines computed.</p>
            ) : (
              <div className="erp-scroll overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Particulars</th>
                      <th className="px-4 py-2.5 text-right">Amount ({curr})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    <tr>
                      <td className="px-4 py-2.5 font-medium">I. Revenue from Operations</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.revenueFromOperations, curr)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5">II. Other Income</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.otherIncome, curr)}
                      </td>
                    </tr>
                    <tr className="bg-muted/30 font-semibold">
                      <td className="px-4 py-2.5">III. Total Income (I + II)</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.totalIncome, curr)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5">
                        IV(a). Cost of Materials Consumed &amp; Direct Cost of Goods Sold
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.costOfGoodsAndMaterials, curr)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5">IV(b). Employee Benefits Expense</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.employeeBenefitsExpense, curr)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5">IV(c). Depreciation and Amortization Expense</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.depreciationAndAmortization, curr)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5">IV(d). Other Expenses</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.otherExpenses, curr)}
                      </td>
                    </tr>
                    <tr className="bg-muted/30 font-semibold">
                      <td className="px-4 py-2.5">Total Expenses (IV)</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(pnl.totalExpenses, curr)}
                      </td>
                    </tr>
                    <tr className="bg-primary/5 font-bold">
                      <td className="px-4 py-3 text-foreground">
                        V. Profit / (Loss) Before Tax (III − IV)
                      </td>
                      <td
                        className={cn(
                          "px-4 py-3 text-right font-mono text-sm tabular-nums",
                          Number(pnl.profitBeforeTax) < 0
                            ? "text-destructive"
                            : "text-emerald-700 dark:text-emerald-400"
                        )}
                      >
                        {formatCurrency(pnl.profitBeforeTax, curr)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 3: AS 3 / Ind AS 7 Indirect Cash Flow Statement */}
      {statementTab === "CASHFLOW" && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Statement of Cash Flows (AS 3 / Ind AS 7 — Indirect Method)</CardTitle>
              <CardDescription>
                Full Operating (CFO), Investing (CFI), and Financing (CFF) reconciliation with Opening &amp; Closing Cash
              </CardDescription>
            </div>
            {cf && (
              <Badge variant={cf.cashReconciles ? "success" : "warning"} dot>
                {cf.cashReconciles ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertTriangle className="h-3 w-3" />
                )}
                {cf.cashReconciles
                  ? "Opening + Net Cash Flow === Closing Cash"
                  : "Cash Variance Detected"}
              </Badge>
            )}
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton rows={10} cols={2} />
            ) : !cf ? (
              <p className="text-xs text-muted-foreground">No cash flow data available.</p>
            ) : (
              <div className="erp-scroll overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Cash Flow Activity</th>
                      <th className="px-4 py-2.5 text-right">Amount ({curr})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    <tr className="bg-muted/20 font-semibold">
                      <td className="px-4 py-2">A. Cash Flow from Operating Activities (CFO)</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {formatCurrency(cf.operatingCashFlow, curr)}
                      </td>
                    </tr>
                    {cf.indirectBreakdown && (
                      <>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">Net Profit / (Loss)</td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.netProfit, curr)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">
                            Add: Non-Cash Depreciation &amp; Amortization
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.depreciationAddBack, curr)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">
                            Change in Trade Receivables (ΔAR)
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.deltaReceivables, curr)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">
                            Change in Inventory (ΔInventory)
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.deltaInventory, curr)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">
                            Change in Trade Payables (ΔAP)
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.deltaPayables, curr)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">
                            Change in Other Current Assets (Input GST / Advances)
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.deltaOtherCurrentAssets, curr)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">
                            Change in Other Current Liabilities (Output Tax / Payroll)
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.deltaOtherCurrentLiabilities, curr)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-6 py-2 text-muted-foreground">
                            Net Working Capital Adjustment
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {formatCurrency(cf.indirectBreakdown.workingCapitalAdjustment, curr)}
                          </td>
                        </tr>
                      </>
                    )}
                    <tr className="bg-muted/20 font-semibold">
                      <td className="px-4 py-2">B. Cash Flow from Investing Activities (CFI)</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {formatCurrency(cf.investingCashFlow ?? "0", curr)}
                      </td>
                    </tr>
                    <tr className="bg-muted/20 font-semibold">
                      <td className="px-4 py-2">C. Cash Flow from Financing Activities (CFF)</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {formatCurrency(cf.financingCashFlow ?? "0", curr)}
                      </td>
                    </tr>
                    <tr className="font-semibold">
                      <td className="px-4 py-2.5">Net Increase / (Decrease) in Cash (A + B + C)</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(cf.netCashChange ?? "0", curr)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2">Opening Cash &amp; Cash Equivalents</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {formatCurrency(cf.cashAndBankOpening ?? "0", curr)}
                      </td>
                    </tr>
                    <tr className="bg-primary/5 font-bold">
                      <td className="px-4 py-3">
                        Closing Cash &amp; Cash Equivalents (Reconciled:{" "}
                        {formatCurrency(cf.reconciledClosingCash ?? cf.cashAndBankClosing, curr)})
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-sm tabular-nums">
                        {formatCurrency(cf.cashAndBankClosing, curr)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 4: Schedule III MSME vs Non-MSME Payables Ageing Disclosure + AR/AP Aging */}
      {statementTab === "MSME" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>
                  Schedule III Trade Payables Ageing Disclosure (MSME vs Others)
                </CardTitle>
                <CardDescription>
                  Companies Act 2013 Schedule III &amp; Income Tax Sec 43B(h) Micro &amp; Small Enterprise ageing buckets
                </CardDescription>
              </div>
              {msme && (
                <Badge
                  variant={msme.msmeOverdueBillCount > 0 ? "warning" : "success"}
                  dot
                  className="tabular-nums"
                >
                  {msme.msmeOverdueBillCount} MSME Bill(s) at 43B(h) Risk (
                  {formatCurrency(msme.msmeOverdueBeyondStatutoryLimit, curr)})
                </Badge>
              )}
            </CardHeader>
            <CardContent>
              {loading ? (
                <TableSkeleton rows={3} cols={6} />
              ) : !msme ? (
                <p className="text-xs text-muted-foreground">No payables ageing disclosure available.</p>
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Trade Payables Category</th>
                        <th className="px-4 py-2.5 text-right">&lt; 1 Year</th>
                        <th className="px-4 py-2.5 text-right">1–2 Years</th>
                        <th className="px-4 py-2.5 text-right">2–3 Years</th>
                        <th className="px-4 py-2.5 text-right">&gt; 3 Years</th>
                        <th className="px-4 py-2.5 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      <tr>
                        <td className="px-4 py-2.5 font-medium">
                          (i) MSME (Micro &amp; Small Enterprises — Sec 43B(h))
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.msme.lt1Yr, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.msme.y1To2, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.msme.y2To3, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.msme.gt3Yr, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(msme.msmeTotalOutstanding, curr)}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium">(ii) Others (Non-MSME Vendors)</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.others.lt1Yr, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.others.y1To2, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.others.y2To3, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(msme.ageingBuckets.others.gt3Yr, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatCurrency(msme.nonMsmeTotalOutstanding, curr)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {data && (
            <Card>
              <CardHeader>
                <CardTitle>30 / 60 / 90+ Day Receivables &amp; Payables Aging</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Ledger</th>
                        <th className="px-4 py-2.5 text-right">0–30 Days</th>
                        <th className="px-4 py-2.5 text-right">31–60 Days</th>
                        <th className="px-4 py-2.5 text-right">61–90 Days</th>
                        <th className="px-4 py-2.5 text-right">90+ Days</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      <tr>
                        <td className="px-4 py-2.5 font-medium">Accounts Receivable (AR)</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.receivables.b0_30, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.receivables.b31_60, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.receivables.b61_90, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.receivables.b90plus, curr)}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium">Accounts Payable (AP)</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.payables.b0_30, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.payables.b31_60, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.payables.b61_90, curr)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(data.aging.payables.b90plus, curr)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* TAB 5: Group Consolidated Financials (TallyPrime Group Company / Alt+N Side-by-Side) */}
      {statementTab === "GROUP" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Group Consolidated Financials</CardTitle>
                <CardDescription>
                  Multi-company consolidated Trial Balance, P&amp;L, Balance Sheet &amp; Tally Alt+N side-by-side entity comparison
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {groups.length > 0 ? (
                  <Select
                    aria-label="Select Group Company"
                    value={selectedGroupId}
                    onChange={(e) => setSelectedGroupId(e.target.value)}
                    className="h-8 w-64 text-xs"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.reportingCurrencyCode} · {g.members.length} entities)
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Link href="/settings/companies">
                    <Button size="sm" variant="outline">
                      Create Group Company
                    </Button>
                  </Link>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {groupError && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {groupError}
                </div>
              )}

              {groups.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  No Group Companies configured yet. Combine 2+ companies in{" "}
                  <Link href="/settings/companies" className="font-medium text-primary underline">
                    Settings → Companies &amp; Groups
                  </Link>{" "}
                  to view consolidated multi-entity financial statements.
                </div>
              ) : groupLoading ? (
                <TableSkeleton rows={5} cols={6} />
              ) : (
                consolidated && (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                        <div className="text-[11px] uppercase text-muted-foreground">
                          Consolidated Income
                        </div>
                        <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                          {formatCurrency(
                            consolidated.summary.totalIncome,
                            consolidated.groupCompany.reportingCurrencyCode
                          )}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                        <div className="text-[11px] uppercase text-muted-foreground">
                          Consolidated Net Profit
                        </div>
                        <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatCurrency(
                            consolidated.summary.netProfit,
                            consolidated.groupCompany.reportingCurrencyCode
                          )}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                        <div className="text-[11px] uppercase text-muted-foreground">
                          Consolidated Assets
                        </div>
                        <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                          {formatCurrency(
                            consolidated.summary.totalAssets,
                            consolidated.groupCompany.reportingCurrencyCode
                          )}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-muted/20 p-3">
                        <div className="text-[11px] uppercase text-muted-foreground">
                          Consolidated Cash
                        </div>
                        <div className="mt-1 font-mono text-lg font-semibold tabular-nums">
                          {formatCurrency(
                            consolidated.summary.cashClosing,
                            consolidated.groupCompany.reportingCurrencyCode
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="erp-scroll overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                          <tr>
                            <th className="px-3.5 py-2.5">Member Company</th>
                            <th className="px-3.5 py-2.5 text-right">Ownership %</th>
                            <th className="px-3.5 py-2.5 text-right">FX Rate</th>
                            <th className="px-3.5 py-2.5 text-right">Income</th>
                            <th className="px-3.5 py-2.5 text-right">Net Profit</th>
                            <th className="px-3.5 py-2.5 text-right">Total Assets</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                          {consolidated.memberComparisons.map((m) => (
                            <tr key={m.organizationId}>
                              <td className="px-3.5 py-2.5 font-medium text-foreground">
                                {m.name}{" "}
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  ({m.baseCurrencyCode})
                                </span>
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                                {m.ownershipPct}%
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                                {m.fxRateToReporting}
                                {m.fxRateMissing && (
                                  <Badge variant="warning" className="ml-1 text-[9px]">
                                    1:1 Fallback
                                  </Badge>
                                )}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                                {formatCurrency(
                                  m.totalIncome,
                                  consolidated.groupCompany.reportingCurrencyCode
                                )}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                                {formatCurrency(
                                  m.netProfit,
                                  consolidated.groupCompany.reportingCurrencyCode
                                )}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                                {formatCurrency(
                                  m.totalAssets,
                                  consolidated.groupCompany.reportingCurrencyCode
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
