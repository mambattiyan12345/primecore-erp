"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Decimal from "decimal.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";

interface AccountOption {
  id: string;
  code: string;
  name: string;
}

interface CostCentreOption {
  id: string;
  code: string;
  name: string;
}

interface EditableLine {
  accountId: string;
  costCentreId: string;
  debitAmount: string;
  creditAmount: string;
  narration: string;
}

export default function NewVoucherPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { activeTaxRegime, organization } = useErp();

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [costCentres, setCostCentres] = useState<CostCentreOption[]>([]);

  const [voucherType, setVoucherType] = useState(searchParams.get("type") ?? "JOURNAL");
  const [postingDate, setPostingDate] = useState(new Date().toISOString().slice(0, 10));
  const [currencyCode, setCurrencyCode] = useState(organization.baseCurrencyCode);
  const [exchangeRate, setExchangeRate] = useState("1");
  const [narration, setNarration] = useState("");
  const [taxRatePercent, setTaxRatePercent] = useState("18");
  const [isInterState, setIsInterState] = useState(false);

  const [lines, setLines] = useState<EditableLine[]>([
    { accountId: "", costCentreId: "", debitAmount: "1000.00", creditAmount: "0", narration: "" },
    { accountId: "", costCentreId: "", debitAmount: "0", creditAmount: "1000.00", narration: "" },
  ]);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/accounting/accounts").then((r) => r.json()),
      fetch("/api/accounting/cost-centres").then((r) => r.json()),
    ]).then(([accData, ccData]) => {
      const accs = accData.accounts ?? [];
      setAccounts(accs);
      setCostCentres(ccData.costCentres ?? []);
      if (accs.length >= 2) {
        setLines((prev) =>
          prev.map((l, idx) => ({
            ...l,
            accountId: l.accountId || accs[idx % accs.length].id,
          }))
        );
      }
    });
  }, []);

  const totals = useMemo(() => {
    const rate = new Decimal(exchangeRate || "1");
    const dr = lines.reduce((acc, l) => acc.plus(new Decimal(l.debitAmount || "0")), new Decimal(0));
    const cr = lines.reduce(
      (acc, l) => acc.plus(new Decimal(l.creditAmount || "0")),
      new Decimal(0)
    );
    const baseDr = dr.times(rate);
    const baseCr = cr.times(rate);
    const balanced = baseDr.gt(0) && baseDr.toFixed(4) === baseCr.toFixed(4);
    return {
      dr: dr.toFixed(2),
      cr: cr.toFixed(2),
      baseDr: baseDr.toFixed(2),
      baseCr: baseCr.toFixed(2),
      balanced,
    };
  }, [lines, exchangeRate]);

  const taxPreview = useMemo(() => {
    return buildTaxSnapshot({
      regime: activeTaxRegime,
      taxableAmount: totals.baseDr,
      taxRatePercent: taxRatePercent || "0",
      isInterState,
    });
  }, [activeTaxRegime, totals.baseDr, taxRatePercent, isInterState]);

  async function submitVoucher() {
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/vouchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          voucherType,
          postingDate,
          currencyCode,
          exchangeRate,
          narration,
          postImmediately: true,
          taxSnapshotJson: taxPreview,
          lines: lines.map((l) => ({
            accountId: l.accountId,
            costCentreId: l.costCentreId || null,
            debitAmount: l.debitAmount || "0",
            creditAmount: l.creditAmount || "0",
            narration: l.narration || null,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to post voucher");
        return;
      }
      router.push("/accounting/vouchers");
      router.refresh();
    } catch {
      setError("Network error posting voucher");
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        if (totals.balanced && !submitting) {
          submitVoucher();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totals.balanced, submitting, lines, voucherType, postingDate, currencyCode, exchangeRate, narration]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Double-Entry Voucher Entry</h1>
          <p className="text-xs text-muted-foreground">
            Enforces SUM(baseDebits) === SUM(baseCredits) via decimal.js + Prisma transaction
          </p>
        </div>
        <Badge variant={totals.balanced ? "success" : "destructive"}>
          {totals.balanced ? "BALANCED" : "UNBALANCED"} (Base Dr {totals.baseDr} / Cr {totals.baseCr})
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Voucher Header</CardTitle>
          <CardDescription>Press Ctrl+Enter at any time to post in Power Mode</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-5">
          <div className="space-y-1">
            <label className="text-xs font-medium">Voucher Type</label>
            <Select value={voucherType} onChange={(e) => setVoucherType(e.target.value)}>
              <option value="JOURNAL">Journal (F7)</option>
              <option value="CONTRA">Contra (F4)</option>
              <option value="PAYMENT">Payment (F5)</option>
              <option value="RECEIPT">Receipt (F6)</option>
              <option value="SALES">Sales (F8)</option>
              <option value="PURCHASE">Purchase (F9)</option>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Posting Date</label>
            <Input
              type="date"
              value={postingDate}
              onChange={(e) => setPostingDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Currency</label>
            <Select value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
              <option value="INR">INR</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="EUR">EUR</option>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Exchange Rate to {organization.baseCurrencyCode}</label>
            <Input
              value={exchangeRate}
              onChange={(e) => setExchangeRate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Narration</label>
            <Input
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              placeholder="Being entry recorded for..."
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Voucher Lines</CardTitle>
            <CardDescription>Tag optional Cost Centres per line</CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setLines((prev) => [
                ...prev,
                {
                  accountId: accounts[0]?.id ?? "",
                  costCentreId: "",
                  debitAmount: "0",
                  creditAmount: "0",
                  narration: "",
                },
              ])
            }
          >
            + Add Line
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {lines.map((line, idx) => (
            <div key={idx} className="grid gap-2 md:grid-cols-6 items-center">
              <Select
                value={line.accountId}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].accountId = e.target.value;
                  setLines(next);
                }}
                className="md:col-span-2"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </Select>
              <Select
                value={line.costCentreId}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].costCentreId = e.target.value;
                  setLines(next);
                }}
              >
                <option value="">No Cost Centre</option>
                {costCentres.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} — {cc.name}
                  </option>
                ))}
              </Select>
              <Input
                placeholder="Debit"
                value={line.debitAmount}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].debitAmount = e.target.value;
                  if (Number(e.target.value) > 0) next[idx].creditAmount = "0";
                  setLines(next);
                }}
              />
              <Input
                placeholder="Credit"
                value={line.creditAmount}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].creditAmount = e.target.value;
                  if (Number(e.target.value) > 0) next[idx].debitAmount = "0";
                  setLines(next);
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={lines.length <= 2}
                onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
              >
                Remove
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Immutable Tax Snapshot Preview ({activeTaxRegime})</CardTitle>
          <CardDescription>
            Live-computed via the top-bar Tax Swapper and frozen onto the posted voucher
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <span>Rate %:</span>
            <Input
              className="w-24"
              value={taxRatePercent}
              onChange={(e) => setTaxRatePercent(e.target.value)}
            />
          </div>
          {activeTaxRegime === "INDIA_GST" && (
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={isInterState}
                onChange={(e) => setIsInterState(e.target.checked)}
              />
              Inter-State (IGST)
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {taxPreview.components.map((c) => (
              <Badge key={c.code} variant="outline">
                {c.label}: {c.taxAmount}
              </Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button disabled={!totals.balanced || submitting} onClick={submitVoucher}>
          {submitting ? "Posting..." : "Post Balanced Voucher (Ctrl+Enter)"}
        </Button>
      </div>
    </div>
  );
}
