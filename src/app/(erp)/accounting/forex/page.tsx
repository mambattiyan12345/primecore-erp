"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRightLeft, Coins, Globe2, Plus, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, TableSkeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency, formatDateShort } from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface ExchangeRateRow {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rate: string;
  effectiveDate: string;
}

interface RevalRun {
  id: string;
  revalDate: string;
  netGainOrLoss: string;
  voucher: { voucherNumber: string } | null;
  lines: Array<{
    id: string;
    currencyCode: string;
    foreignBalance: string;
    previousBase: string;
    closingRate: string;
    revaluedBase: string;
    unrealizedGainLoss: string;
  }>;
}

export default function ForexPage() {
  const { organization } = useErp();
  const baseCurrency = organization.baseCurrencyCode;

  const [currencies, setCurrencies] = useState<Array<{ code: string; name: string; symbol: string }>>([]);
  const [rates, setRates] = useState<ExchangeRateRow[]>([]);
  const [runs, setRuns] = useState<RevalRun[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"RATES" | "REVALUATIONS">("RATES");

  const [newCurrCode, setNewCurrCode] = useState("AED");
  const [newCurrName, setNewCurrName] = useState("UAE Dirham");
  const [newCurrSymbol, setNewCurrSymbol] = useState("AED");

  const [fromCurrency, setFromCurrency] = useState("USD");
  const [rate, setRate] = useState("84.5000");
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [fxGainLossAccountId, setFxGainLossAccountId] = useState("");
  const [autoReverseNextMonth, setAutoReverseNextMonth] = useState(true);

  const [currDrawerOpen, setCurrDrawerOpen] = useState(false);
  const [rateDrawerOpen, setRateDrawerOpen] = useState(false);
  const [revalModalOpen, setRevalModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [fxRes, accRes] = await Promise.all([
        fetch("/api/accounting/forex-revalue"),
        fetch("/api/accounting/accounts"),
      ]);
      if (fxRes.ok) {
        const fx = await fxRes.json();
        setCurrencies(fx.currencies ?? []);
        setRates(fx.rates ?? []);
        setRuns(fx.runs ?? []);
      }
      if (accRes.ok) {
        const acc = await accRes.json();
        const list: Array<{ id: string; code: string; name: string }> = acc.accounts ?? [];
        setAccounts(list);
        const fxAcc = list.find((a) => a.code === "4200") ?? list[0];
        if (fxAcc) setFxGainLossAccountId((prev) => prev || fxAcc.id);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleAddCurrency(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/forex-revalue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_CURRENCY",
          code: newCurrCode,
          name: newCurrName,
          symbol: newCurrSymbol,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Failed to add currency." });
        return;
      }
      setCurrDrawerOpen(false);
      setStatusMsg({ type: "success", text: `Added currency ${newCurrCode} (${newCurrName}).` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveRate(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/forex-revalue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromCurrency,
          toCurrency: baseCurrency,
          rate,
          effectiveDate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Failed to save exchange rate." });
        return;
      }
      setRateDrawerOpen(false);
      setStatusMsg({
        type: "success",
        text: `Saved rate: 1 ${fromCurrency} = ${rate} ${baseCurrency} effective ${effectiveDate}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevalue(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/forex-revalue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REVALUE",
          revalDate: effectiveDate,
          fxGainLossAccountId,
          autoReverseNextMonth,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Forex revaluation failed." });
        return;
      }
      setRevalModalOpen(false);
      setStatusMsg({
        type: "success",
        text: data.voucher
          ? `Posted Forex Revaluation Voucher ${data.voucher.voucherNumber}${
              data.reversalVoucher ? ` + Auto-Reversal ${data.reversalVoucher.voucherNumber}` : ""
            }.`
          : "No open foreign-currency ledger balances required revaluation.",
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const currencyChoices = useMemo(
    () => (currencies.length > 0 ? currencies.map((c) => c.code) : ["USD", "GBP", "EUR", "AED", "SAR"]),
    [currencies]
  );

  const rateColumns = useMemo<ColumnDef<ExchangeRateRow, unknown>[]>(
    () => [
      {
        id: "pair",
        header: "Currency Pair",
        accessorFn: (r) => `${r.fromCurrency}/${r.toCurrency}`,
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">
            1 {row.original.fromCurrency} → {row.original.toCurrency}
          </span>
        ),
      },
      {
        accessorKey: "rate",
        header: "Exchange Rate",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums text-foreground">
            {Number(row.original.rate).toFixed(4)} {row.original.toCurrency}
          </span>
        ),
      },
      {
        accessorKey: "effectiveDate",
        header: "Effective Date",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateShort(row.original.effectiveDate)}
          </span>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Multi-Currency & Forex Revaluation"
        description={`Base currency ${baseCurrency} · 8-decimal exchange rates and period-end unrealized FX gain/loss vouchers.`}
        badge={
          <Badge variant="outline" className="font-mono">
            Base: {baseCurrency}
          </Badge>
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setCurrDrawerOpen(true)}>
              <Globe2 className="h-3.5 w-3.5" />
              Add Currency
            </Button>
            <Button variant="outline" size="sm" onClick={() => setRateDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Update Rate
            </Button>
            <Button size="sm" onClick={() => setRevalModalOpen(true)}>
              <RefreshCw className="h-3.5 w-3.5" />
              Run Revaluation
            </Button>
          </>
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
                <span>Base Currency</span>
                <Coins className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight">
                {baseCurrency}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Functional reporting ledger</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active ISO Currencies</span>
                <Globe2 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {currencies.length}
              </div>
              <p className="mt-1 truncate text-[11px] font-mono text-muted-foreground">
                {currencies.map((c) => c.code).join(", ") || "Default ISO set"}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Configured Rates</span>
                <ArrowRightLeft className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {rates.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">8-decimal historical rates</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Revaluation Runs</span>
                <RefreshCw className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {runs.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Period-end AS 11 / Ind AS 21</p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Segmented View Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "RATES", label: "Exchange Rates", count: rates.length },
            { id: "REVALUATIONS", label: "Revaluation Runs", count: runs.length },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === t.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{t.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "RATES" ? (
        <DataGrid
          columns={rateColumns}
          data={rates}
          loading={loading}
          searchPlaceholder="Filter exchange rates by currency code or date..."
          emptyTitle="No exchange rates configured"
          emptyDescription="Add an ISO exchange rate to convert foreign-currency vouchers and invoices."
          emptyAction={
            <Button size="sm" onClick={() => setRateDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Update Rate
            </Button>
          }
        />
      ) : loading ? (
        <Card>
          <TableSkeleton rows={4} cols={5} />
        </Card>
      ) : runs.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <div className="text-sm font-medium text-foreground">No revaluation runs recorded</div>
            <p className="mt-1 text-xs text-muted-foreground">
              Run period-end forex revaluation to compute unrealized gain or loss on foreign balances.
            </p>
            <Button size="sm" className="mt-4" onClick={() => setRevalModalOpen(true)}>
              <RefreshCw className="h-3.5 w-3.5" />
              Run Revaluation
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {runs.map((run) => {
            const netNum = Number(run.netGainOrLoss) || 0;
            const isLoss = netNum < 0;
            return (
              <Card key={run.id}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border/70 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-sm tabular-nums">
                      {formatDateShort(run.revalDate)}
                    </CardTitle>
                    <Badge variant="outline" className="font-mono">
                      {run.voucher?.voucherNumber ?? "No Voucher"}
                    </Badge>
                  </div>
                  <Badge variant={isLoss ? "destructive" : "success"} dot className="font-mono tabular-nums">
                    Net {isLoss ? "-" : "+"}
                    {formatCurrency(Math.abs(netNum), baseCurrency)}
                  </Badge>
                </CardHeader>
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2">Currency</th>
                        <th className="px-4 py-2 text-right">Foreign Balance</th>
                        <th className="px-4 py-2 text-right">Previous Base</th>
                        <th className="px-4 py-2 text-right">Closing Rate</th>
                        <th className="px-4 py-2 text-right">Revalued Base</th>
                        <th className="px-4 py-2 text-right">Unrealized Gain / Loss</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {run.lines.map((ln) => {
                        const gl = Number(ln.unrealizedGainLoss) || 0;
                        return (
                          <tr key={ln.id}>
                            <td className="px-4 py-2 font-mono font-medium">{ln.currencyCode}</td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums">
                              {formatCurrency(ln.foreignBalance, ln.currencyCode)}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                              {formatCurrency(ln.previousBase, baseCurrency)}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums">
                              {Number(ln.closingRate).toFixed(4)}
                            </td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums">
                              {formatCurrency(ln.revaluedBase, baseCurrency)}
                            </td>
                            <td
                              className={cn(
                                "px-4 py-2 text-right font-mono font-semibold tabular-nums",
                                gl < 0
                                  ? "text-destructive"
                                  : "text-emerald-700 dark:text-emerald-400"
                              )}
                            >
                              {gl < 0 ? "-" : "+"}
                              {formatCurrency(Math.abs(gl), baseCurrency)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Add ISO Currency Drawer */}
      <SlideOver
        open={currDrawerOpen}
        onClose={() => setCurrDrawerOpen(false)}
        title="Add ISO Currency"
        description="Register any ISO 4217 currency (AED, SAR, CAD, SGD, EUR, etc.) for multi-currency billing."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCurrDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="add-currency-form" size="sm" disabled={submitting}>
              {submitting ? "Adding..." : "Add Currency"}
            </Button>
          </>
        }
      >
        <form id="add-currency-form" onSubmit={handleAddCurrency} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="ISO Code" htmlFor="fx-code" required>
              <Input
                id="fx-code"
                value={newCurrCode}
                onChange={(e) => setNewCurrCode(e.target.value.toUpperCase())}
                placeholder="AED"
                className="font-mono uppercase"
                required
              />
            </Field>
            <Field label="Display Symbol" htmlFor="fx-symbol" required>
              <Input
                id="fx-symbol"
                value={newCurrSymbol}
                onChange={(e) => setNewCurrSymbol(e.target.value)}
                placeholder="AED"
                required
              />
            </Field>
          </div>
          <Field label="Currency Name" htmlFor="fx-name" required>
            <Input
              id="fx-name"
              value={newCurrName}
              onChange={(e) => setNewCurrName(e.target.value)}
              placeholder="UAE Dirham"
              required
            />
          </Field>
        </form>
      </SlideOver>

      {/* Update Exchange Rate Drawer */}
      <SlideOver
        open={rateDrawerOpen}
        onClose={() => setRateDrawerOpen(false)}
        title="Update Exchange Rate"
        description={`Convert foreign currency into base ${baseCurrency} at 8-decimal precision.`}
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setRateDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="save-rate-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Exchange Rate"}
            </Button>
          </>
        }
      >
        <form id="save-rate-form" onSubmit={handleSaveRate} className="space-y-4">
          <Field label="Foreign Currency" htmlFor="rate-from" required>
            <Select
              id="rate-from"
              value={fromCurrency}
              onChange={(e) => setFromCurrency(e.target.value)}
            >
              {currencyChoices.map((c) => (
                <option key={c} value={c}>
                  {c} → {baseCurrency}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`Rate (1 ${fromCurrency} in ${baseCurrency})`} htmlFor="rate-val" required>
            <Input
              id="rate-val"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
          <Field label="Effective Date" htmlFor="rate-date" required>
            <Input
              id="rate-date"
              type="date"
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
              required
            />
          </Field>
        </form>
      </SlideOver>

      {/* Run Period-End Revaluation Modal */}
      <Modal
        open={revalModalOpen}
        onClose={() => setRevalModalOpen(false)}
        title="Run Period-End Forex Revaluation"
        description="Revalues open foreign-currency balances at latest closing rates and posts unrealized FX gain/loss."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setRevalModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="reval-form" size="sm" disabled={submitting}>
              {submitting ? "Posting..." : "Post Revaluation Voucher"}
            </Button>
          </>
        }
      >
        <form id="reval-form" onSubmit={handleRevalue} className="space-y-4">
          <Field label="Revaluation Date" htmlFor="reval-date" required>
            <Input
              id="reval-date"
              type="date"
              value={effectiveDate}
              onChange={(e) => setEffectiveDate(e.target.value)}
              required
            />
          </Field>
          <Field label="Unrealized FX Gain/Loss Account" htmlFor="reval-acc" required>
            <Select
              id="reval-acc"
              value={fxGainLossAccountId}
              onChange={(e) => setFxGainLossAccountId(e.target.value)}
              required
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2.5 text-xs text-foreground">
            <input
              type="checkbox"
              checked={autoReverseNextMonth}
              onChange={(e) => setAutoReverseNextMonth(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>Auto-reverse unrealized entry on the 1st of next month</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}
