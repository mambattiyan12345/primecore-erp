"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, PieChart, Plus, Trash2, TrendingDown, TrendingUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency, formatPercent } from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface Budget {
  id: string;
  name: string;
  fiscalYear: { code: string };
}

interface VarianceRow {
  id: string;
  accountCode: string;
  accountName: string;
  costCentreName: string;
  periodMonth: number;
  budgetedAmount: string;
  actualAmount: string;
  varianceAmount: string;
  utilizationPercent: string;
}

interface BudgetDraftLine {
  accountId: string;
  costCentreId: string;
  periodMonth: number;
  budgetedAmount: string;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export default function BudgetsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [fiscalYears, setFiscalYears] = useState<Array<{ id: string; code: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [costCentres, setCostCentres] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>("");
  const [varianceRows, setVarianceRows] = useState<VarianceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [rowsLoading, setRowsLoading] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [name, setName] = useState("Annual Operating Budget");
  const [fiscalYearId, setFiscalYearId] = useState("");
  const [draftLines, setDraftLines] = useState<BudgetDraftLine[]>([
    { accountId: "", costCentreId: "", periodMonth: 4, budgetedAmount: "100000" },
  ]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, aRes, cRes] = await Promise.all([
        fetch("/api/accounting/budgets"),
        fetch("/api/accounting/accounts"),
        fetch("/api/accounting/cost-centres"),
      ]);
      if (bRes.ok) {
        const bData = await bRes.json();
        const nextBudgets: Budget[] = bData.budgets ?? [];
        const nextFys: Array<{ id: string; code: string }> = bData.fiscalYears ?? [];
        setBudgets(nextBudgets);
        setFiscalYears(nextFys);
        setFiscalYearId((prev) => prev || nextFys[0]?.id || "");
        setSelectedBudgetId((prev) => prev || nextBudgets[0]?.id || "");
      }
      if (aRes.ok) {
        const aData = await aRes.json();
        const nextAccounts: Array<{ id: string; code: string; name: string }> = aData.accounts ?? [];
        setAccounts(nextAccounts);
        if (nextAccounts[0]) {
          setDraftLines((prev) =>
            prev.map((l) => ({ ...l, accountId: l.accountId || nextAccounts[0].id }))
          );
        }
      }
      if (cRes.ok) {
        const cData = await cRes.json();
        setCostCentres(cData.costCentres ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!selectedBudgetId) {
      setVarianceRows([]);
      return;
    }
    let cancelled = false;
    setRowsLoading(true);
    fetch(`/api/accounting/budgets?budgetId=${encodeURIComponent(selectedBudgetId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setVarianceRows(d.rows ?? []);
      })
      .finally(() => {
        if (!cancelled) setRowsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBudgetId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fiscalYearId,
          name,
          lines: draftLines.map((l) => ({
            accountId: l.accountId,
            costCentreId: l.costCentreId || null,
            periodMonth: Number(l.periodMonth),
            budgetedAmount: l.budgetedAmount,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Failed to create budget." });
        return;
      }
      setSelectedBudgetId(data.budget.id);
      setDrawerOpen(false);
      setStatusMsg({ type: "success", text: `Saved budget "${name}" with ${draftLines.length} lines.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const totals = useMemo(() => {
    let budgeted = 0;
    let actual = 0;
    let overCount = 0;
    for (const r of varianceRows) {
      const b = Number(r.budgetedAmount) || 0;
      const a = Number(r.actualAmount) || 0;
      budgeted += b;
      actual += a;
      if (a > b) overCount += 1;
    }
    return {
      budgeted,
      actual,
      variance: budgeted - actual,
      overCount,
    };
  }, [varianceRows]);

  const columns = useMemo<ColumnDef<VarianceRow, unknown>[]>(
    () => [
      {
        accessorKey: "accountCode",
        header: "Ledger Account",
        cell: ({ row }) => (
          <div className="min-w-0">
            <span className="font-mono text-[11px] text-muted-foreground">
              {row.original.accountCode}
            </span>{" "}
            <span className="font-medium text-foreground">{row.original.accountName}</span>
          </div>
        ),
      },
      {
        accessorKey: "costCentreName",
        header: "Cost Centre",
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.costCentreName || "All"}</span>
        ),
      },
      {
        accessorKey: "periodMonth",
        header: "Period",
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono">
            {MONTH_NAMES[(row.original.periodMonth - 1) % 12] ?? `M${row.original.periodMonth}`}
          </Badge>
        ),
      },
      {
        accessorKey: "budgetedAmount",
        header: "Budgeted",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.budgetedAmount, currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "actualAmount",
        header: "Actual",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.actualAmount, currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "varianceAmount",
        header: "Variance",
        meta: { align: "right" },
        cell: ({ row }) => {
          const over = Number(row.original.actualAmount) > Number(row.original.budgetedAmount);
          return (
            <span
              className={cn(
                "font-mono font-medium tabular-nums",
                over
                  ? "text-destructive"
                  : "text-emerald-700 dark:text-emerald-400"
              )}
            >
              {over ? "-" : "+"}
              {formatCurrency(Math.abs(Number(row.original.varianceAmount) || 0), currencyCode)}
            </span>
          );
        },
      },
      {
        accessorKey: "utilizationPercent",
        header: "Utilization",
        cell: ({ row }) => {
          const pctRaw = Number(row.original.utilizationPercent) || 0;
          const pct = Math.min(100, Math.max(0, pctRaw));
          const over = Number(row.original.actualAmount) > Number(row.original.budgetedAmount);
          return (
            <div className="flex min-w-[120px] items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    over ? "bg-destructive" : pct >= 85 ? "bg-warning" : "bg-primary"
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span
                className={cn(
                  "w-12 text-right font-mono text-[11px] tabular-nums",
                  over ? "font-semibold text-destructive" : "text-muted-foreground"
                )}
              >
                {formatPercent(pctRaw, 1)}
              </span>
            </div>
          );
        },
      },
    ],
    [currencyCode]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budgets & Cost Centre Variance"
        description="Track multi-line Ledger × Cost Centre × Period Month allocations against live posted actuals."
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {budgets.length} {budgets.length === 1 ? "budget" : "budgets"}
          </Badge>
        }
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Budget
          </Button>
        }
      />

      {statusMsg && (
        <div
          role={statusMsg.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            statusMsg.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {statusMsg.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Budgeted</span>
                <PieChart className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(totals.budgeted, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Across {varianceRows.length} allocation lines
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Actual Spend</span>
                <TrendingUp className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(totals.actual, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {totals.budgeted > 0
                  ? `${formatPercent((totals.actual / totals.budgeted) * 100, 1)} of budget`
                  : "No budget selected"}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Remaining Variance</span>
                <TrendingDown
                  className={cn(
                    "h-4 w-4",
                    totals.variance < 0
                      ? "text-destructive"
                      : "text-emerald-600 dark:text-emerald-400"
                  )}
                />
              </div>
              <div
                className={cn(
                  "mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums",
                  totals.variance < 0
                    ? "text-destructive"
                    : "text-emerald-700 dark:text-emerald-400"
                )}
              >
                {totals.variance < 0 ? "-" : "+"}
                {formatCurrency(Math.abs(totals.variance), currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {totals.variance < 0 ? "Over allocated limit" : "Within budget"}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Over-Budget Lines</span>
                <AlertTriangle
                  className={cn(
                    "h-4 w-4",
                    totals.overCount > 0 ? "text-destructive" : "text-muted-foreground"
                  )}
                />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {totals.overCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Lines exceeding 100% utilization
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={varianceRows}
        loading={loading || rowsLoading}
        searchPlaceholder="Filter variance by account, code, or cost centre..."
        emptyTitle="No budget variance lines"
        emptyDescription="Create a multi-line budget to track monthly ledger and cost-centre allocations."
        emptyAction={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Budget
          </Button>
        }
        toolbarLeft={
          budgets.length > 0 ? (
            <div className="flex items-center gap-2">
              <label htmlFor="budget-selector" className="text-xs font-medium text-muted-foreground">
                Budget:
              </label>
              <Select
                id="budget-selector"
                aria-label="Select Budget"
                className="h-8 w-64 text-xs"
                value={selectedBudgetId}
                onChange={(e) => setSelectedBudgetId(e.target.value)}
              >
                {budgets.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.fiscalYear.code})
                  </option>
                ))}
              </Select>
            </div>
          ) : undefined
        }
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Multi-Line Budget"
        description="Allocate monthly caps per Ledger Account and Cost Centre."
        size="xl"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-budget-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Multi-Line Budget"}
            </Button>
          </>
        }
      >
        <form id="create-budget-form" onSubmit={handleCreate} className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Budget Name" htmlFor="budget-name" required>
              <Input
                id="budget-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g. FY26 Operating Budget"
              />
            </Field>
            <Field label="Financial Year" htmlFor="budget-fy" required>
              <Select
                id="budget-fy"
                value={fiscalYearId}
                onChange={(e) => setFiscalYearId(e.target.value)}
                required
              >
                {fiscalYears.map((fy) => (
                  <option key={fy.id} value={fy.id}>
                    {fy.code}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-foreground">
                Allocation Lines ({draftLines.length})
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setDraftLines((p) => [
                    ...p,
                    {
                      accountId: accounts[0]?.id ?? "",
                      costCentreId: "",
                      periodMonth: Math.min(12, (p[p.length - 1]?.periodMonth ?? 3) + 1),
                      budgetedAmount: "50000",
                    },
                  ])
                }
              >
                <Plus className="h-3 w-3" />
                Add Line
              </Button>
            </div>

            <div className="space-y-3">
              {draftLines.map((line, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-card p-3 sm:grid-cols-2"
                >
                  <Field label="Ledger Account" htmlFor={`bl-acc-${idx}`} required>
                    <Select
                      id={`bl-acc-${idx}`}
                      value={line.accountId}
                      onChange={(e) => {
                        const next = [...draftLines];
                        next[idx] = { ...next[idx], accountId: e.target.value };
                        setDraftLines(next);
                      }}
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Cost Centre" htmlFor={`bl-cc-${idx}`}>
                    <Select
                      id={`bl-cc-${idx}`}
                      value={line.costCentreId}
                      onChange={(e) => {
                        const next = [...draftLines];
                        next[idx] = { ...next[idx], costCentreId: e.target.value };
                        setDraftLines(next);
                      }}
                    >
                      <option value="">All Cost Centres</option>
                      {costCentres.map((cc) => (
                        <option key={cc.id} value={cc.id}>
                          {cc.code} — {cc.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Period Month (1–12)" htmlFor={`bl-month-${idx}`} required>
                    <Input
                      id={`bl-month-${idx}`}
                      type="number"
                      min={1}
                      max={12}
                      value={line.periodMonth}
                      onChange={(e) => {
                        const next = [...draftLines];
                        next[idx] = { ...next[idx], periodMonth: Number(e.target.value) };
                        setDraftLines(next);
                      }}
                      className="text-right tabular-nums"
                    />
                  </Field>
                  <div className="flex items-end gap-2">
                    <Field
                      label={`Allocated (${currencyCode})`}
                      htmlFor={`bl-amt-${idx}`}
                      required
                      className="flex-1"
                    >
                      <Input
                        id={`bl-amt-${idx}`}
                        value={line.budgetedAmount}
                        onChange={(e) => {
                          const next = [...draftLines];
                          next[idx] = { ...next[idx], budgetedAmount: e.target.value };
                          setDraftLines(next);
                        }}
                        placeholder="0.00"
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-9 w-9 text-muted-foreground hover:text-destructive"
                      disabled={draftLines.length <= 1}
                      onClick={() => setDraftLines((p) => p.filter((_, i) => i !== idx))}
                      aria-label={`Remove line ${idx + 1}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
