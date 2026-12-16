"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";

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
  const [currencies, setCurrencies] = useState<Array<{ code: string; name: string; symbol: string }>>([]);
  const [rates, setRates] = useState<Array<{ id: string; fromCurrency: string; toCurrency: string; rate: string; effectiveDate: string }>>([]);
  const [runs, setRuns] = useState<RevalRun[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);

  const [newCurrCode, setNewCurrCode] = useState("AED");
  const [newCurrName, setNewCurrName] = useState("UAE Dirham");
  const [newCurrSymbol, setNewCurrSymbol] = useState("AED");

  const [fromCurrency, setFromCurrency] = useState("USD");
  const [rate, setRate] = useState("84.5000");
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [fxGainLossAccountId, setFxGainLossAccountId] = useState("");
  const [autoReverseNextMonth, setAutoReverseNextMonth] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function load() {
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
      setAccounts(acc.accounts ?? []);
      const fxAcc = (acc.accounts ?? []).find((a: { code: string }) => a.code === "4200");
      if (fxAcc && !fxGainLossAccountId) setFxGainLossAccountId(fxAcc.id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleAddCurrency(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/accounting/forex-revalue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE_CURRENCY",
        code: newCurrCode,
        name: newCurrName,
        symbol: newCurrSymbol,
      }),
    });
    await load();
  }

  async function handleSaveRate(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/accounting/forex-revalue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fromCurrency,
        toCurrency: organization.baseCurrencyCode,
        rate,
        effectiveDate,
      }),
    });
    await load();
  }

  async function handleRevalue() {
    setStatusMsg(null);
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
    setStatusMsg(
      data.voucher
        ? `Posted Forex Revaluation Voucher ${data.voucher.voucherNumber}${data.reversalVoucher ? ` + Auto-Reversal ${data.reversalVoucher.voucherNumber}` : ""}`
        : "No open foreign-currency ledger balances required revaluation."
    );
    await load();
  }

  const currencyChoices = currencies.length > 0 ? currencies.map((c) => c.code) : ["USD", "GBP", "EUR", "AED", "SAR"];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Multi-Currency &amp; Forex Revaluation</h1>
          <p className="text-xs text-muted-foreground">
            Base currency: {organization.baseCurrencyCode} • Posts unrealized FX gain/loss vouchers
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select className="w-56" value={fxGainLossAccountId} onChange={(e) => setFxGainLossAccountId(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
          </Select>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={autoReverseNextMonth} onChange={(e) => setAutoReverseNextMonth(e.target.checked)} />
            Auto-Reverse 1st of Next Month
          </label>
          <Button onClick={handleRevalue}>Run Period-End Revaluation</Button>
        </div>
      </div>

      {statusMsg && <div className="rounded-md border bg-card p-3 text-xs">{statusMsg}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Active ISO Currencies</CardTitle>
            <CardDescription>Add AED, SAR, CAD, SGD, or any ISO 4217 currency</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddCurrency} className="grid gap-2 grid-cols-4 text-xs">
              <Input value={newCurrCode} onChange={(e) => setNewCurrCode(e.target.value.toUpperCase())} placeholder="Code" required />
              <Input value={newCurrName} onChange={(e) => setNewCurrName(e.target.value)} placeholder="Name" required />
              <Input value={newCurrSymbol} onChange={(e) => setNewCurrSymbol(e.target.value)} placeholder="Symbol" required />
              <Button type="submit" variant="outline">Add</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Update Exchange Rate</CardTitle>
            <CardDescription>Stored at 8-decimal precision for exact base-currency conversion</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveRate} className="grid gap-2 grid-cols-4 text-xs">
              <Select value={fromCurrency} onChange={(e) => setFromCurrency(e.target.value)}>
                {currencyChoices.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
              <Input value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Rate" required />
              <Input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required />
              <Button type="submit">Save Rate</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Configured Rates</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {rates.map((r) => (
              <div key={r.id} className="flex justify-between border-b pb-1">
                <span>1 {r.fromCurrency} = {r.rate} {r.toCurrency}</span>
                <span className="text-muted-foreground">{r.effectiveDate.slice(0, 10)}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Revaluation Run History &amp; Line Breakdown</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {runs.map((run) => (
              <div key={run.id} className="space-y-1 rounded border p-2">
                <div className="flex justify-between font-semibold">
                  <span>{run.revalDate.slice(0, 10)} • {run.voucher?.voucherNumber ?? "No Voucher"}</span>
                  <span className="font-mono">Net: {run.netGainOrLoss}</span>
                </div>
                {run.lines.map((ln) => (
                  <div key={ln.id} className="flex justify-between text-[11px] text-muted-foreground">
                    <span>{ln.currencyCode} Bal {ln.foreignBalance} @ {ln.closingRate}</span>
                    <span>Gain/Loss: {ln.unrealizedGainLoss}</span>
                  </div>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
