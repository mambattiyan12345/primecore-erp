"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";

export default function ForexPage() {
  const { organization } = useErp();
  const [rates, setRates] = useState<Array<{ id: string; fromCurrency: string; toCurrency: string; rate: string; effectiveDate: string }>>([]);
  const [runs, setRuns] = useState<Array<{ id: string; revalDate: string; netGainOrLoss: string; voucher: { voucherNumber: string } | null }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Multi-Currency & Forex Revaluation</h1>
          <p className="text-xs text-muted-foreground">
            Base currency: {organization.baseCurrencyCode} • Posts unrealized FX gain/loss vouchers
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select
            className="w-56"
            value={fxGainLossAccountId}
            onChange={(e) => setFxGainLossAccountId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={autoReverseNextMonth}
              onChange={(e) => setAutoReverseNextMonth(e.target.checked)}
            />
            Auto-Reverse on 1st of Next Month
          </label>
          <Button onClick={handleRevalue}>Run Period-End Revaluation</Button>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-md border bg-card p-3 text-xs">{statusMsg}</div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Update Exchange Rate</CardTitle>
          <CardDescription>Stored at 8-decimal precision for exact base-currency conversion</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveRate} className="grid gap-3 md:grid-cols-4">
            <Select value={fromCurrency} onChange={(e) => setFromCurrency(e.target.value)}>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="EUR">EUR</option>
            </Select>
            <Input value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Rate" required />
            <Input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required />
            <Button type="submit">Save Exchange Rate</Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Configured Rates</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {rates.map((r) => (
              <div key={r.id} className="flex justify-between border-b pb-1">
                <span>
                  1 {r.fromCurrency} = {r.rate} {r.toCurrency}
                </span>
                <span className="text-muted-foreground">{r.effectiveDate.slice(0, 10)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Revaluation History</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {runs.map((run) => (
              <div key={run.id} className="flex justify-between border-b pb-1">
                <span>{run.revalDate.slice(0, 10)} ({run.voucher?.voucherNumber ?? "—"})</span>
                <span className="font-mono">{run.netGainOrLoss}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
