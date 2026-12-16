"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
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

const VOUCHER_TYPES = [
  { code: "JOURNAL", label: "Journal (F7)" },
  { code: "CONTRA", label: "Contra (F4)" },
  { code: "PAYMENT", label: "Payment (F5)" },
  { code: "RECEIPT", label: "Receipt (F6)" },
  { code: "SALES", label: "Sales (F8)" },
  { code: "PURCHASE", label: "Purchase (F9)" },
  { code: "CREDIT_NOTE", label: "Credit Note (Alt+F6)" },
  { code: "DEBIT_NOTE", label: "Debit Note (Alt+F5)" },
  { code: "POS", label: "POS (F10)" },
  { code: "MANUFACTURING", label: "Manufacturing (Alt+F7)" },
  { code: "PAYROLL", label: "Payroll (Ctrl+F4)" },
  { code: "DEPRECIATION", label: "Depreciation" },
  { code: "FOREX_REVAL", label: "Forex Reval" },
  { code: "DEF_REV", label: "Deferred Revenue" },
];

function VoucherFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { activeTaxRegime, organization } = useErp();
  const formRef = useRef<HTMLDivElement>(null);

  const editId = searchParams.get("editId");
  const urlType = searchParams.get("type");

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [costCentres, setCostCentres] = useState<CostCentreOption[]>([]);

  const [voucherNumber, setVoucherNumber] = useState<string | null>(null);
  const [voucherType, setVoucherType] = useState(urlType ?? "JOURNAL");
  const [entryMode, setEntryMode] = useState<"STANDARD" | "OPTIONAL" | "MEMORANDUM" | "REVERSING" | "POST_DATED">("STANDARD");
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
    if (urlType) setVoucherType(urlType);
  }, [urlType]);

  useEffect(() => {
    Promise.all([
      fetch("/api/accounting/accounts").then((r) => r.json()),
      fetch("/api/accounting/cost-centres").then((r) => r.json()),
    ]).then(([accData, ccData]) => {
      const accs = accData.accounts ?? [];
      setAccounts(accs);
      setCostCentres(ccData.costCentres ?? []);
      if (accs.length >= 2 && !editId) {
        setLines((prev) =>
          prev.map((l, idx) => ({
            ...l,
            accountId: l.accountId || accs[idx % accs.length].id,
          }))
        );
      }
    });
  }, [editId]);

  useEffect(() => {
    if (!editId) return;
    fetch(`/api/accounting/vouchers/${editId}`)
      .then((r) => r.json())
      .then((d) => {
        if (!d.voucher) return;
        const v = d.voucher;
        setVoucherNumber(v.voucherNumber);
        setVoucherType(v.voucherType);
        setEntryMode(v.entryMode ?? "STANDARD");
        setPostingDate(v.postingDate.slice(0, 10));
        setCurrencyCode(v.currencyCode);
        setExchangeRate(v.exchangeRate);
        setNarration(v.narration ?? "");
        if (Array.isArray(v.lines) && v.lines.length >= 2) {
          setLines(
            v.lines.map((l: { account: { id: string }; costCentre: { id: string } | null; debitAmount: string; creditAmount: string; narration: string | null }) => ({
              accountId: l.account.id,
              costCentreId: l.costCentre?.id ?? "",
              debitAmount: Number(l.debitAmount).toFixed(2),
              creditAmount: Number(l.creditAmount).toFixed(2),
              narration: l.narration ?? "",
            }))
          );
        }
      });
  }, [editId]);

  const totals = useMemo(() => {
    const rate = new Decimal(exchangeRate || "1");
    const dr = lines.reduce((acc, l) => acc.plus(new Decimal(l.debitAmount || "0")), new Decimal(0));
    const cr = lines.reduce((acc, l) => acc.plus(new Decimal(l.creditAmount || "0")), new Decimal(0));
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

  const submitVoucher = useCallback(async () => {
    setError(null);
    setSubmitting(true);
    try {
      if (editId) {
        const res = await fetch(`/api/accounting/vouchers/${editId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "ALTER",
            postingDate,
            narration,
            entryMode,
            reason: "Altered from Voucher Editor",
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
          setError(data.error ?? "Failed to update voucher");
          return;
        }
      } else {
        try {
          window.localStorage.setItem("primecore_last_narration", narration);
        } catch {
          // ignore
        }
        const res = await fetch("/api/accounting/vouchers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            voucherType,
            entryMode,
            postingDate,
            currencyCode,
            exchangeRate,
            narration,
            postImmediately: entryMode === "STANDARD" || entryMode === "REVERSING",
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
      }
      router.push("/accounting/vouchers");
      router.refresh();
    } catch {
      setError("Network error saving voucher");
    } finally {
      setSubmitting(false);
    }
  }, [editId, postingDate, narration, entryMode, lines, voucherType, currencyCode, exchangeRate, taxPreview, router]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey && e.key === "Enter") || (e.ctrlKey && e.key.toLowerCase() === "a")) {
        e.preventDefault();
        if (totals.balanced && !submitting) submitVoucher();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setEntryMode((m) => (m === "OPTIONAL" ? "STANDARD" : "OPTIONAL"));
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        setEntryMode((m) => (m === "POST_DATED" ? "STANDARD" : "POST_DATED"));
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        try {
          const prev = window.localStorage.getItem("primecore_last_narration") ?? "";
          if (prev) setNarration(prev);
        } catch {
          // ignore
        }
        return;
      }
      if (!editId) {
        if (e.key === "F4" && !e.ctrlKey) { e.preventDefault(); setVoucherType("CONTRA"); }
        if (e.key === "F5" && !e.altKey) { e.preventDefault(); setVoucherType("PAYMENT"); }
        if (e.key === "F6" && !e.altKey) { e.preventDefault(); setVoucherType("RECEIPT"); }
        if (e.key === "F7" && !e.altKey) { e.preventDefault(); setVoucherType("JOURNAL"); }
        if (e.altKey && e.key === "F5") { e.preventDefault(); setVoucherType("DEBIT_NOTE"); }
        if (e.altKey && e.key === "F6") { e.preventDefault(); setVoucherType("CREDIT_NOTE"); }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [totals.balanced, submitting, submitVoucher, editId]);

  function handleFormKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || e.ctrlKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    if (target.tagName !== "INPUT" && target.tagName !== "SELECT") return;
    e.preventDefault();
    const container = formRef.current;
    if (!container) return;
    const focusables = Array.from(
      container.querySelectorAll<HTMLElement>("input:not([disabled]), select:not([disabled]), button:not([disabled])")
    ).filter((el) => el.tabIndex !== -1);
    const idx = focusables.indexOf(target);
    if (idx >= 0 && idx < focusables.length - 1) {
      focusables[idx + 1].focus();
    }
  }

  return (
    <div ref={formRef} onKeyDown={handleFormKeyDown} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">
            {editId ? `Alter Voucher ${voucherNumber ?? ""}` : "Double-Entry Voucher Entry"}
          </h1>
          <p className="text-xs text-muted-foreground">
            Enter: Next Field • Ctrl+A / Ctrl+Enter: Accept • Ctrl+L: Optional • Ctrl+T: Post-Dated • Alt+R: Repeat Narration
          </p>
        </div>
        <div className="flex items-center gap-2">
          {entryMode !== "STANDARD" && <Badge variant="warning">{entryMode} (Non-Posted)</Badge>}
          <Badge variant={totals.balanced ? "success" : "destructive"}>
            {totals.balanced ? "BALANCED" : "UNBALANCED"} (Base Dr {totals.baseDr} / Cr {totals.baseCr})
          </Badge>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Voucher Header</CardTitle>
          <CardDescription>Press F4–F7 or Alt+F5/F6 inside the form to switch voucher register</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-6">
          <div className="space-y-1">
            <label className="text-xs font-medium">Voucher Type</label>
            <Select value={voucherType} disabled={Boolean(editId)} onChange={(e) => setVoucherType(e.target.value)}>
              {VOUCHER_TYPES.map((vt) => (
                <option key={vt.code} value={vt.code}>
                  {vt.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Entry Mode</label>
            <Select
              value={entryMode}
              onChange={(e) => setEntryMode(e.target.value as typeof entryMode)}
            >
              <option value="STANDARD">Standard (Posted)</option>
              <option value="OPTIONAL">Optional (Ctrl+L)</option>
              <option value="POST_DATED">Post-Dated (Ctrl+T)</option>
              <option value="MEMORANDUM">Memorandum</option>
              <option value="REVERSING">Reversing Journal</option>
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
            <Select value={currencyCode} disabled={Boolean(editId)} onChange={(e) => setCurrencyCode(e.target.value)}>
              <option value="INR">INR</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="EUR">EUR</option>
              <option value="AED">AED</option>
              <option value="SAR">SAR</option>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Rate to {organization.baseCurrencyCode}</label>
            <Input
              value={exchangeRate}
              disabled={Boolean(editId)}
              onChange={(e) => setExchangeRate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Narration (Alt+R)</label>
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
            <CardDescription>Tag optional Cost Centres per line (Press Alt+C to create a master inline)</CardDescription>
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
          Cancel (Esc)
        </Button>
        <Button disabled={!totals.balanced || submitting} onClick={submitVoucher}>
          {submitting ? "Saving..." : editId ? "Save Altered Voucher (Ctrl+A)" : "Accept / Save Voucher (Ctrl+A)"}
        </Button>
      </div>
    </div>
  );
}

export default function NewVoucherPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-muted-foreground">Loading Voucher Editor...</div>}>
      <VoucherFormInner />
    </Suspense>
  );
}
