"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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

export default function BudgetsPage() {
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [fiscalYears, setFiscalYears] = useState<Array<{ id: string; code: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [costCentres, setCostCentres] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>("");
  const [varianceRows, setVarianceRows] = useState<VarianceRow[]>([]);

  const [name, setName] = useState("Annual Operating Budget");
  const [fiscalYearId, setFiscalYearId] = useState("");
  const [draftLines, setDraftLines] = useState<BudgetDraftLine[]>([
    { accountId: "", costCentreId: "", periodMonth: 4, budgetedAmount: "100000" },
  ]);

  async function load() {
    const [bRes, aRes, cRes] = await Promise.all([
      fetch("/api/accounting/budgets"),
      fetch("/api/accounting/accounts"),
      fetch("/api/accounting/cost-centres"),
    ]);
    if (bRes.ok) {
      const bData = await bRes.json();
      setBudgets(bData.budgets ?? []);
      setFiscalYears(bData.fiscalYears ?? []);
      if (!fiscalYearId && bData.fiscalYears?.[0]) setFiscalYearId(bData.fiscalYears[0].id);
      if (!selectedBudgetId && bData.budgets?.[0]) setSelectedBudgetId(bData.budgets[0].id);
    }
    if (aRes.ok) {
      const aData = await aRes.json();
      setAccounts(aData.accounts ?? []);
      if (aData.accounts?.[0]) {
        setDraftLines((prev) =>
          prev.map((l) => ({ ...l, accountId: l.accountId || aData.accounts[0].id }))
        );
      }
    }
    if (cRes.ok) {
      const cData = await cRes.json();
      setCostCentres(cData.costCentres ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedBudgetId) return;
    fetch(`/api/accounting/budgets?budgetId=${selectedBudgetId}`)
      .then((r) => r.json())
      .then((d) => setVarianceRows(d.rows ?? []));
  }, [selectedBudgetId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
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
    if (res.ok) {
      const created = await res.json();
      setSelectedBudgetId(created.budget.id);
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Multi-Line Budgets &amp; Cost Centre Variance</h1>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Create Multi-Line Budget</CardTitle>
            <CardDescription>Track Ledger × Cost Centre × Period Month allocations</CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setDraftLines((p) => [
                ...p,
                { accountId: accounts[0]?.id ?? "", costCentreId: "", periodMonth: 5, budgetedAmount: "50000" },
              ])
            }
          >
            + Add Budget Line
          </Button>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="space-y-3 text-xs">
            <div className="grid gap-3 md:grid-cols-3">
              <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Budget Name" />
              <Select value={fiscalYearId} onChange={(e) => setFiscalYearId(e.target.value)}>
                {fiscalYears.map((fy) => (
                  <option key={fy.id} value={fy.id}>{fy.code}</option>
                ))}
              </Select>
              <Button type="submit">Save Multi-Line Budget</Button>
            </div>
            {draftLines.map((line, idx) => (
              <div key={idx} className="grid gap-2 md:grid-cols-5 items-center">
                <Select
                  value={line.accountId}
                  onChange={(e) => {
                    const next = [...draftLines];
                    next[idx].accountId = e.target.value;
                    setDraftLines(next);
                  }}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                  ))}
                </Select>
                <Select
                  value={line.costCentreId}
                  onChange={(e) => {
                    const next = [...draftLines];
                    next[idx].costCentreId = e.target.value;
                    setDraftLines(next);
                  }}
                >
                  <option value="">All Cost Centres</option>
                  {costCentres.map((cc) => (
                    <option key={cc.id} value={cc.id}>{cc.code} — {cc.name}</option>
                  ))}
                </Select>
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={line.periodMonth}
                  onChange={(e) => {
                    const next = [...draftLines];
                    next[idx].periodMonth = Number(e.target.value);
                    setDraftLines(next);
                  }}
                  placeholder="Month (1-12)"
                />
                <Input
                  value={line.budgetedAmount}
                  onChange={(e) => {
                    const next = [...draftLines];
                    next[idx].budgetedAmount = e.target.value;
                    setDraftLines(next);
                  }}
                  placeholder="Allocated Amount"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={draftLines.length <= 1}
                  onClick={() => setDraftLines((p) => p.filter((_, i) => i !== idx))}
                >
                  Remove
                </Button>
              </div>
            ))}
          </form>
        </CardContent>
      </Card>

      {budgets.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Variance Report</CardTitle>
            <Select className="w-64" value={selectedBudgetId} onChange={(e) => setSelectedBudgetId(e.target.value)}>
              {budgets.map((b) => (
                <option key={b.id} value={b.id}>{b.name} ({b.fiscalYear.code})</option>
              ))}
            </Select>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {varianceRows.map((vr) => {
              const pct = Math.min(100, Number(vr.utilizationPercent));
              const over = Number(vr.actualAmount) > Number(vr.budgetedAmount);
              return (
                <div key={vr.id} className="space-y-1 rounded border p-3">
                  <div className="flex justify-between font-medium">
                    <span>
                      {vr.accountCode} {vr.accountName} • {vr.costCentreName} (Month {vr.periodMonth})
                    </span>
                    <span className={over ? "text-destructive font-semibold" : ""}>
                      Actual {vr.actualAmount} / Budget {vr.budgetedAmount} ({vr.utilizationPercent}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded bg-muted">
                    <div
                      className={`h-2 rounded ${over ? "bg-destructive" : "bg-primary"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
