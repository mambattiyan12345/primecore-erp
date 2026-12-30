"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Decimal from "decimal.js";
import { CheckCircle2, AlertCircle, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { AccountingAdvisorBanner } from "@/components/shared/AccountingAdvisorBanner";
import { useErp } from "@/components/layout/ErpContext";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { formatCurrency } from "@/lib/decimal";

interface AccountOption {
  id: string;
  code: string;
  name: string;
  isBankOrCash?: boolean;
  group?: { nature?: string };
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
  const regimeMeta = TAX_REGIMES[activeTaxRegime];

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [costCentres, setCostCentres] = useState<CostCentreOption[]>([]);
  const [loadingLedgers, setLoadingLedgers] = useState(true);
  const [loadingVoucher, setLoadingVoucher] = useState(Boolean(editId));

  const [voucherNumber, setVoucherNumber] = useState<string | null>(null);
  const [voucherStatus, setVoucherStatus] = useState<string | null>(null);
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
  const [originalPostedLines, setOriginalPostedLines] = useState<EditableLine[] | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (urlType) setVoucherType(urlType);
  }, [urlType]);

  useEffect(() => {
    let active = true;
    setLoadingLedgers(true);
    Promise.all([
      fetch("/api/accounting/accounts").then((r) => {
        if (!r.ok) throw new Error("Failed to load ledger accounts");
        return r.json();
      }),
      fetch("/api/accounting/cost-centres").then((r) => (r.ok ? r.json() : { costCentres: [] })),
    ])
      .then(([accData, ccData]) => {
        if (!active) return;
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
      })
      .catch(() => {
        if (active) {
          setError("Failed to load ledger accounts. Please refresh and try again.");
        }
      })
      .finally(() => {
        if (active) setLoadingLedgers(false);
      });

    return () => {
      active = false;
    };
  }, [editId]);

  useEffect(() => {
    if (!editId) {
      setLoadingVoucher(false);
      return;
    }
    let active = true;
    setLoadingVoucher(true);
    fetch(`/api/accounting/vouchers/${editId}`)
      .then((r) => {
        if (!r.ok) throw new Error("Failed to load voucher");
        return r.json();
      })
      .then((d) => {
        if (!active || !d.voucher) return;
        const v = d.voucher;
        setVoucherNumber(v.voucherNumber);
        setVoucherStatus(v.status ?? null);
        setVoucherType(v.voucherType);
        setEntryMode(v.entryMode ?? "STANDARD");
        setPostingDate(v.postingDate.slice(0, 10));
        setCurrencyCode(v.currencyCode);
        setExchangeRate(v.exchangeRate);
        setNarration(v.narration ?? "");
        if (Array.isArray(v.lines) && v.lines.length >= 2) {
          const mappedLines: EditableLine[] = v.lines.map(
            (l: {
              account: { id: string };
              costCentre: { id: string } | null;
              debitAmount: string;
              creditAmount: string;
              narration: string | null;
            }) => ({
              accountId: l.account.id,
              costCentreId: l.costCentre?.id ?? "",
              debitAmount: new Decimal(l.debitAmount || "0").toFixed(2),
              creditAmount: new Decimal(l.creditAmount || "0").toFixed(2),
              narration: l.narration ?? "",
            })
          );
          setLines(mappedLines);
          setOriginalPostedLines(mappedLines);
        }
      })
      .catch(() => {
        if (active) {
          setError("Failed to load voucher details. Please refresh and try again.");
        }
      })
      .finally(() => {
        if (active) setLoadingVoucher(false);
      });

    return () => {
      active = false;
    };
  }, [editId]);

  const totals = useMemo(() => {
    const safeDec = (val: string) => {
      try {
        return new Decimal(val || "0");
      } catch {
        return new Decimal(0);
      }
    };
    const rate = safeDec(exchangeRate || "1");
    const dr = lines.reduce((acc, l) => acc.plus(safeDec(l.debitAmount)), new Decimal(0));
    const cr = lines.reduce((acc, l) => acc.plus(safeDec(l.creditAmount)), new Decimal(0));
    const baseDr = dr.times(rate);
    const baseCr = cr.times(rate);
    const diff = baseDr.minus(baseCr).abs();
    const balanced = baseDr.gt(0) && baseDr.toFixed(4) === baseCr.toFixed(4);
    return {
      dr: dr.toFixed(2),
      cr: cr.toFixed(2),
      baseDr: baseDr.toFixed(2),
      baseCr: baseCr.toFixed(2),
      diff: diff.toFixed(2),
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

  const [reversing, setReversing] = useState(false);

  const handleCreateReversalVoucher = useCallback(async () => {
    const sourceLines = originalPostedLines && originalPostedLines.length >= 2 ? originalPostedLines : lines;
    if (!editId || sourceLines.length < 2) return;
    setError(null);
    setReversing(true);
    try {
      const reversedLines = sourceLines.map((l) => ({
        accountId: l.accountId,
        costCentreId: l.costCentreId || null,
        debitAmount: l.creditAmount || "0",
        creditAmount: l.debitAmount || "0",
        narration: l.narration
          ? `Reversal: ${l.narration}`
          : `Reversal of ${voucherNumber ?? editId}`,
      }));
      const res = await fetch("/api/accounting/vouchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          voucherType: "JOURNAL",
          entryMode: "STANDARD",
          postingDate: new Date().toISOString().slice(0, 10),
          referenceNumber: voucherNumber ?? undefined,
          currencyCode,
          exchangeRate,
          narration: `Reversal of ${voucherNumber ?? editId}${narration ? ` — ${narration}` : ""}`,
          postImmediately: true,
          lines: reversedLines,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create reversal voucher");
        return;
      }
      router.push("/accounting/vouchers");
      router.refresh();
    } catch {
      setError("Network error creating reversal voucher");
    } finally {
      setReversing(false);
    }
  }, [editId, originalPostedLines, lines, voucherNumber, currencyCode, exchangeRate, narration, router]);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const advisoryPayload = useMemo(
    () => ({
      voucherType,
      entryMode,
      postingDate,
      narration,
      voucherStatus: voucherStatus ?? undefined,
      isEditingExisting: Boolean(editId),
      lines: lines.map((l) => {
        const acc = accountMap.get(l.accountId);
        return {
          accountId: l.accountId,
          accountCode: acc?.code,
          accountName: acc?.name,
          nature: acc?.group?.nature,
          isBankOrCash: acc?.isBankOrCash,
          debitAmount: l.debitAmount || "0",
          creditAmount: l.creditAmount || "0",
        };
      }),
    }),
    [voucherType, entryMode, postingDate, narration, voucherStatus, editId, lines, accountMap]
  );

  const handleApplyAdvisorFix = useCallback(
    (patch: Record<string, unknown>) => {
      if (patch.action === "CREATE_REVERSAL") {
        void handleCreateReversalVoucher();
        return;
      }
      if (typeof patch.voucherType === "string" && !editId) {
        setVoucherType(patch.voucherType);
      }
      if (typeof patch.entryMode === "string") {
        setEntryMode(patch.entryMode as typeof entryMode);
      }
      if (typeof patch.narration === "string") {
        setNarration(patch.narration);
      }
    },
    [editId, handleCreateReversalVoucher]
  );

  const allLinesHaveAccount = useMemo(
    () => lines.every((l) => Boolean(l.accountId)),
    [lines]
  );

  const isHydrating = loadingLedgers || loadingVoucher;

  const canSubmit = totals.balanced && allLinesHaveAccount && !isHydrating && !submitting;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey && e.key === "Enter") || (e.ctrlKey && e.key.toLowerCase() === "a")) {
        e.preventDefault();
        if (canSubmit) submitVoucher();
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
  }, [canSubmit, submitVoucher, editId]);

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
      <PageHeader
        title={editId ? `Alter Voucher ${voucherNumber ?? ""}` : "Double-Entry Voucher Entry"}
        description="Enter moves to next field · Ctrl+A accepts · Ctrl+L Optional · Ctrl+T Post-Dated · Alt+R repeats narration."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {editId && voucherStatus === "POSTED" && (
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={reversing || isHydrating}
                onClick={handleCreateReversalVoucher}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {reversing ? "Reversing..." : "Create Reversal Voucher"}
              </Button>
            )}
            {entryMode !== "STANDARD" && (
              <Badge variant="warning" dot>
                {entryMode
                  .toLowerCase()
                  .split("_")
                  .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
                  .join("-")}{" "}
                (Non-Posted)
              </Badge>
            )}
            <Badge variant={totals.balanced ? "success" : "destructive"} className="font-mono tabular-nums">
              {totals.balanced ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <AlertCircle className="h-3 w-3" />
              )}
              {totals.balanced
                ? `Balanced · ${formatCurrency(totals.baseDr, organization.baseCurrencyCode)}`
                : `Out of balance by ${formatCurrency(totals.diff, organization.baseCurrencyCode)}`}
            </Badge>
          </div>
        }
      />

      {/* Live CA, Tax & Legal Advisory Banner */}
      <AccountingAdvisorBanner
        context="VOUCHER"
        payload={advisoryPayload}
        onApplyFix={handleApplyAdvisorFix}
      />

      {/* Uniformly Aligned Header Card */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle>Voucher Header</CardTitle>
          <CardDescription>
            Press F4–F7 or Alt+F5/F6 anywhere inside the editor to switch registers
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12">
          <Field label="Voucher Type" htmlFor="v-type" className="lg:col-span-3">
            <Select
              id="v-type"
              value={voucherType}
              disabled={Boolean(editId)}
              onChange={(e) => setVoucherType(e.target.value)}
            >
              {VOUCHER_TYPES.map((vt) => (
                <option key={vt.code} value={vt.code}>
                  {vt.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Entry Mode" htmlFor="v-mode" className="lg:col-span-3">
            <Select
              id="v-mode"
              value={entryMode}
              onChange={(e) => setEntryMode(e.target.value as typeof entryMode)}
            >
              <option value="STANDARD">Standard (Posted)</option>
              <option value="OPTIONAL">Optional (Ctrl+L)</option>
              <option value="POST_DATED">Post-Dated (Ctrl+T)</option>
              <option value="MEMORANDUM">Memorandum</option>
              <option value="REVERSING">Reversing Journal</option>
            </Select>
          </Field>

          <Field label="Posting Date" htmlFor="v-date" className="lg:col-span-2">
            <Input
              id="v-date"
              type="date"
              value={postingDate}
              onChange={(e) => setPostingDate(e.target.value)}
              className="font-mono tabular-nums"
            />
          </Field>

          <Field label="Currency" htmlFor="v-curr" className="lg:col-span-2">
            <Select
              id="v-curr"
              value={currencyCode}
              disabled={Boolean(editId)}
              onChange={(e) => setCurrencyCode(e.target.value)}
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="GBP">GBP (£)</option>
              <option value="EUR">EUR (€)</option>
              <option value="AED">AED</option>
              <option value="SAR">SAR</option>
            </Select>
          </Field>

          <Field
            label={`Rate to ${organization.baseCurrencyCode}`}
            htmlFor="v-rate"
            className="lg:col-span-2"
          >
            <Input
              id="v-rate"
              value={exchangeRate}
              disabled={Boolean(editId)}
              onChange={(e) => setExchangeRate(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>

          <Field
            label="Narration (Alt+R to repeat last)"
            htmlFor="v-narration"
            className="sm:col-span-2 lg:col-span-12"
          >
            <Input
              id="v-narration"
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              placeholder="Being accounting entry recorded for..."
            />
          </Field>
        </CardContent>
      </Card>

      {/* Voucher Lines Card with Explicit Column Headers, Right-Aligned Inputs & Totals Footer */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-4">
          <div>
            <CardTitle>Voucher Lines</CardTitle>
            <CardDescription>
              Tag optional Cost Centres per line · Press Alt+C to create a ledger or cost centre inline
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isHydrating}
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
            <Plus className="h-3.5 w-3.5" />
            Add Line
          </Button>
        </CardHeader>

        <CardContent className="space-y-2.5">
          {/* Column Header Row */}
          <div className="hidden grid-cols-12 gap-2.5 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground md:grid">
            <div className="col-span-5">Ledger Account</div>
            <div className="col-span-2">Cost Centre</div>
            <div className="col-span-2 text-right">Debit ({currencyCode})</div>
            <div className="col-span-2 text-right">Credit ({currencyCode})</div>
            <div className="col-span-1 text-right">Action</div>
          </div>

          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-1 items-center gap-2.5 rounded-md border border-border/60 p-2.5 md:grid-cols-12 md:border-0 md:p-0">
              <div className="space-y-1 md:col-span-5 md:space-y-0">
                <span className="block text-[11px] font-medium text-muted-foreground md:hidden">
                  Ledger Account
                </span>
                <Select
                  aria-label={`Line ${idx + 1} Ledger Account`}
                  value={isHydrating ? "" : line.accountId}
                  disabled={isHydrating}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, accountId: val } : row))
                    );
                  }}
                >
                  {isHydrating ? (
                    <option value="" disabled>
                      {loadingLedgers ? "Loading ledgers…" : "Loading voucher…"}
                    </option>
                  ) : (
                    <>
                      <option value="" disabled>
                        {accounts.length === 0 ? "No ledgers available" : "Select ledger…"}
                      </option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </>
                  )}
                </Select>
              </div>
              <div className="space-y-1 md:col-span-2 md:space-y-0">
                <span className="block text-[11px] font-medium text-muted-foreground md:hidden">
                  Cost Centre
                </span>
                <Select
                  aria-label={`Line ${idx + 1} Cost Centre`}
                  value={line.costCentreId}
                  disabled={loadingVoucher}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, costCentreId: val } : row))
                    );
                  }}
                >
                  <option value="">No Cost Centre</option>
                  {costCentres.map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {cc.code} — {cc.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1 md:col-span-2 md:space-y-0">
                <span className="block text-[11px] font-medium text-muted-foreground md:hidden">
                  Debit ({currencyCode})
                </span>
                <Input
                  aria-label={`Line ${idx + 1} Debit Amount`}
                  placeholder="0.00"
                  value={line.debitAmount}
                  className="text-right font-mono tabular-nums"
                  onChange={(e) => {
                    const val = e.target.value;
                    setLines((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? {
                              ...row,
                              debitAmount: val,
                              creditAmount: Number(val) > 0 ? "0" : row.creditAmount,
                            }
                          : row
                      )
                    );
                  }}
                />
              </div>
              <div className="space-y-1 md:col-span-2 md:space-y-0">
                <span className="block text-[11px] font-medium text-muted-foreground md:hidden">
                  Credit ({currencyCode})
                </span>
                <Input
                  aria-label={`Line ${idx + 1} Credit Amount`}
                  placeholder="0.00"
                  value={line.creditAmount}
                  className="text-right font-mono tabular-nums"
                  onChange={(e) => {
                    const val = e.target.value;
                    setLines((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? {
                              ...row,
                              creditAmount: val,
                              debitAmount: Number(val) > 0 ? "0" : row.debitAmount,
                            }
                          : row
                      )
                    );
                  }}
                />
              </div>
              <div className="flex justify-end md:col-span-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={lines.length <= 2}
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label={`Remove line ${idx + 1}`}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}

          {/* Totals Footer Row */}
          <div className="mt-3 grid grid-cols-2 items-center gap-2.5 border-t border-border pt-3 text-xs md:grid-cols-12">
            <div className="font-medium text-muted-foreground md:col-span-7">
              Total ({organization.baseCurrencyCode} Base: Dr {formatCurrency(totals.baseDr, organization.baseCurrencyCode)} / Cr {formatCurrency(totals.baseCr, organization.baseCurrencyCode)})
            </div>
            <div className="text-right font-mono text-sm font-semibold tabular-nums text-foreground md:col-span-2">
              {formatCurrency(totals.dr, currencyCode)}
            </div>
            <div className="text-right font-mono text-sm font-semibold tabular-nums text-foreground md:col-span-2">
              {formatCurrency(totals.cr, currencyCode)}
            </div>
            <div className="hidden md:col-span-1 md:block" />
          </div>
        </CardContent>
      </Card>

      {/* Tax Snapshot Preview Card with Human-Readable Regime Label */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Tax Snapshot Preview</CardTitle>
              <CardDescription>
                Active Regime: {regimeMeta.label} · Frozen immutably onto the posted voucher
              </CardDescription>
            </div>
            <Badge variant="outline">{regimeMeta.shortLabel}</Badge>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4 text-xs">
          <Field label="Tax Rate (%)" htmlFor="v-tax-rate" className="w-28">
            <Input
              id="v-tax-rate"
              className="text-right font-mono tabular-nums"
              value={taxRatePercent}
              onChange={(e) => setTaxRatePercent(e.target.value)}
            />
          </Field>

          {activeTaxRegime === "INDIA_GST" && (
            <label className="mb-2 flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                checked={isInterState}
                onChange={(e) => setIsInterState(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-primary"
              />
              <span>Inter-State Supply (IGST)</span>
            </label>
          )}

          <div className="mb-1 flex flex-wrap gap-2">
            {taxPreview.components.map((c) => (
              <Badge key={c.code} variant="secondary" className="font-mono tabular-nums">
                {c.label}: {formatCurrency(c.taxAmount, organization.baseCurrencyCode)}
              </Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        {editId && voucherStatus === "POSTED" && (
          <Button
            type="button"
            variant="secondary"
            disabled={reversing || isHydrating}
            onClick={handleCreateReversalVoucher}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {reversing ? "Creating Reversal..." : "Create Reversal Voucher"}
          </Button>
        )}
        <Button type="button" disabled={!canSubmit} onClick={submitVoucher}>
          {submitting
            ? "Saving..."
            : editId
            ? "Save Altered Voucher (Ctrl+A)"
            : "Post Voucher (Ctrl+A)"}
        </Button>
      </div>
    </div>
  );
}

export default function NewVoucherPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-5" aria-busy="true">
          <div className="space-y-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <Card>
            <CardContent className="space-y-3 pt-5">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </CardContent>
          </Card>
        </div>
      }
    >
      <VoucherFormInner />
    </Suspense>
  );
}
