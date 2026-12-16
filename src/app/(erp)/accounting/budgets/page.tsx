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

export default function BudgetsPage() {
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [fiscalYears, setFiscalYears] = useState<Array<{ id: string; code: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>("");
  const [varianceRows, setVarianceRows] = useState<VarianceRow[]>([]);

  const [name, setName] = useState("Annual Operating Budget");
  const [fiscalYearId, setFiscalYearId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [periodMonth, setPeriodMonth] = useState("4");
  const [budgetedAmount, setBudgetedAmount] = useState("100000");

  async function load() {
    const [bRes, aRes] = await Promise.all([
      fetch("/api/accounting/budgets"),
      fetch("/api/accounting/accounts"),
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
      if (!accountId && aData.accounts?.[0]) setAccountId(aData.accounts[0].id);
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
        lines: [
          {
            accountId,
            periodMonth: Number(periodMonth),
            budgetedAmount,
          },
        ],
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
      <h1 className="text-xl font-bold">Budgets & Actual Variance Analysis</h1>
      <Card>
        <CardHeader>
          <CardTitle>Create Budget Line</CardTitle>
          <CardDescription>Compare budgeted amounts against posted vouchers</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-6">
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
            <Select value={fiscalYearId} onChange={(e) => setFiscalYearId(e.target.value)}>
              {fiscalYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.code}
                </option>
              ))}
            </Select>
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
            <Input
              type="number"
              min={1}
              max={12}
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
              placeholder="Month (1-12)"
            />
            <Input
              value={budgetedAmount}
              onChange={(e) => setBudgetedAmount(e.target.value)}
              placeholder="Budget Amount"
            />
            <Button type="submit">Save Budget</Button>
          </form>
        </CardContent>
      </Card>

      {budgets.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Variance Report</CardTitle>
            <Select
              className="w-64"
              value={selectedBudgetId}
              onChange={(e) => setSelectedBudgetId(e.target.value)}
            >
              {budgets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.fiscalYear.code})
                </option>
              ))}
            </Select>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-muted/50">
                  <tr>
                    <th className="p-2">Ledger</th>
                    <th className="p-2">Month</th>
                    <th className="p-2">Budgeted</th>
                    <th className="p-2">Actual</th>
                    <th className="p-2">Variance</th>
                    <th className="p-2">Utilization %</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {varianceRows.map((r) => (
                    <tr key={r.id}>
                      <td className="p-2">
                        {r.accountCode} — {r.accountName}
                      </td>
                      <td className="p-2">{r.periodMonth}</td>
                      <td className="p-2">{r.budgetedAmount}</td>
                      <td className="p-2">{r.actualAmount}</td>
                      <td className="p-2">{r.varianceAmount}</td>
                      <td className="p-2">{r.utilizationPercent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
