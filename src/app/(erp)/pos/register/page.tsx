"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Award,
  Barcode,
  CreditCard,
  Monitor,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  ShoppingBag,
  StopCircle,
  Trash2,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { AccountingAdvisorBanner } from "@/components/shared/AccountingAdvisorBanner";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { formatCurrency, formatDateTimeShort, humanizeEnum } from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface Terminal {
  id: string;
  code: string;
  name: string;
}

interface Shift {
  id: string;
  terminalId: string;
  status: string;
  openingFloat: string;
  closingFloat: string | null;
  terminal: Terminal;
}

interface PosInvoiceRow {
  id: string;
  shiftId?: string | null;
  receiptNumber: string;
  grandTotal: string;
  taxRegime: string;
  voucher: { voucherNumber: string } | null;
  payments: Array<{ method: string; amount: string }>;
}

interface PosCartLine {
  itemCode?: string;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
}

interface ParkedCart {
  id: string;
  label: string;
  parkedAt: string;
  customerId: string;
  lines: PosCartLine[];
}

interface LoyaltyProgramData {
  id: string;
  name: string;
  earnRatePerCurrency: string;
  redemptionValuePerPoint: string;
  accounts: Array<{ id: string; partyId: string; pointsBalance: number; tierName: string }>;
}

export default function PosRegisterPage() {
  const { activeTaxRegime, organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;
  const regimeLabel = TAX_REGIMES[activeTaxRegime]?.shortLabel ?? humanizeEnum(activeTaxRegime);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);

  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [invoices, setInvoices] = useState<PosInvoiceRow[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string; phone?: string | null }>>([]);
  const [loyaltyProgram, setLoyaltyProgram] = useState<LoyaltyProgramData | null>(null);
  const [catalogItems, setCatalogItems] = useState<
    Array<{ id: string; sku: string; name: string; sellingPrice: string; taxRatePct?: string }>
  >([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);

  const [terminalId, setTerminalId] = useState("");
  const [openingFloat, setOpeningFloat] = useState("5000");
  const [closingFloatInput, setClosingFloatInput] = useState("5000");

  const [newTermCode, setNewTermCode] = useState("");
  const [newTermName, setNewTermName] = useState("");

  // HID Barcode Wedge Scan state (F2 focus)
  const [barcodeInput, setBarcodeInput] = useState("");

  // Customer & Thrive Loyalty state
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [earnLoyalty, setEarnLoyalty] = useState(true);
  const [redeemPoints, setRedeemPoints] = useState("0");

  // Hold / Park Cart state (persisted per org in localStorage)
  const [parkedCarts, setParkedCarts] = useState<ParkedCart[]>([]);
  const [parkedDrawerOpen, setParkedDrawerOpen] = useState(false);
  const [parkLabelInput, setParkLabelInput] = useState("");

  const [cart, setCart] = useState<PosCartLine[]>([
    { description: "POS Retail Item", quantity: "1", unitPrice: "1000", taxRatePct: "18" },
  ]);
  const [cashTender, setCashTender] = useState("680");
  const [cardTender, setCardTender] = useState("0");
  const [upiTender, setUpiTender] = useState("500");
  const [walletTender, setWalletTender] = useState("0");
  const [bankTender, setBankTender] = useState("0");

  const [terminalDrawerOpen, setTerminalDrawerOpen] = useState(false);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [closeShiftModalOpen, setCloseShiftModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const parkStorageKey = `primecore_pos_parked_carts_${organization.id}`;

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(parkStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setParkedCarts(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, [parkStorageKey]);

  const persistParkedCarts = useCallback(
    (next: ParkedCart[]) => {
      setParkedCarts(next);
      try {
        window.localStorage.setItem(parkStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
    },
    [parkStorageKey]
  );

  // F2 keyboard shortcut focuses HID keyboard-wedge barcode input
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "F2") {
        e.preventDefault();
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [posRes, itemRes, accRes] = await Promise.all([
        fetch("/api/pos"),
        fetch("/api/wms/items"),
        fetch("/api/accounting/accounts"),
      ]);
      if (posRes.ok) {
        const data = await posRes.json();
        const terms: Terminal[] = data.terminals ?? [];
        setTerminals(terms);
        setShifts(data.shifts ?? []);
        setInvoices(data.invoices ?? []);
        setCustomers(data.customers ?? []);
        setLoyaltyProgram(data.loyaltyProgram ?? null);
        setTerminalId((prev) => prev || terms[0]?.id || "");
      }
      if (itemRes.ok) {
        const idata = await itemRes.json();
        setCatalogItems(idata.items ?? []);
      }
      if (accRes.ok) {
        const adata = await accRes.json();
        setAccounts(adata.accounts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const activeShift = useMemo(() => shifts.find((s) => s.status === "OPEN"), [shifts]);

  const customerLoyaltyAccount = useMemo(() => {
    if (!loyaltyProgram || !selectedCustomerId) return null;
    return loyaltyProgram.accounts.find((a) => a.partyId === selectedCustomerId) ?? null;
  }, [loyaltyProgram, selectedCustomerId]);

  const expectedShiftCash = useMemo(() => {
    if (!activeShift) return undefined;
    let total = new Decimal(activeShift.openingFloat || "0");
    for (const inv of invoices) {
      if (!inv.shiftId || inv.shiftId !== activeShift.id) continue;
      for (const p of inv.payments) {
        if (p.method === "CASH") {
          try {
            total = total.plus(new Decimal(p.amount || "0"));
          } catch {
            // ignore malformed
          }
        }
      }
    }
    return total.toDecimalPlaces(2).toFixed(2);
  }, [activeShift, invoices]);

  const computedTotal = useMemo(() => {
    return cart
      .reduce((acc, l) => {
        try {
          const lineSub = new Decimal(l.quantity || "0").times(l.unitPrice || "0");
          const lineTot = lineSub.times(
            new Decimal(1).plus(new Decimal(l.taxRatePct || "0").dividedBy(100))
          );
          return acc.plus(lineTot);
        } catch {
          return acc;
        }
      }, new Decimal(0))
      .toDecimalPlaces(2)
      .toFixed(2);
  }, [cart]);

  const tenderSum = useMemo(() => {
    const vals = [cashTender, cardTender, upiTender, walletTender, bankTender];
    return vals
      .reduce((acc, v) => {
        try {
          return acc.plus(new Decimal(v || "0"));
        } catch {
          return acc;
        }
      }, new Decimal(0))
      .toDecimalPlaces(2)
      .toFixed(2);
  }, [cashTender, cardTender, upiTender, walletTender, bankTender]);

  const tenderDelta = useMemo(() => {
    return new Decimal(tenderSum).minus(new Decimal(computedTotal)).toDecimalPlaces(2);
  }, [tenderSum, computedTotal]);

  const posAdvisoryPayload = useMemo(
    () => ({
      grandTotal: computedTotal,
      cashTender,
      cardTender,
      upiTender,
      walletTender,
      bankTender,
      expectedCash: expectedShiftCash,
      closingFloat: closeShiftModalOpen ? closingFloatInput : undefined,
      lines: cart,
    }),
    [
      computedTotal,
      cashTender,
      cardTender,
      upiTender,
      walletTender,
      bankTender,
      expectedShiftCash,
      closeShiftModalOpen,
      closingFloatInput,
      cart,
    ]
  );

  const handleApplyPosFix = useCallback((patch: Record<string, unknown>) => {
    if (typeof patch.cashTender === "string") setCashTender(patch.cashTender);
    if (typeof patch.cardTender === "string") setCardTender(patch.cardTender);
    if (typeof patch.upiTender === "string") setUpiTender(patch.upiTender);
    if (typeof patch.walletTender === "string") setWalletTender(patch.walletTender);
    if (typeof patch.bankTender === "string") setBankTender(patch.bankTender);
  }, []);

  function handleBarcodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const scanned = barcodeInput.trim();
    if (!scanned) return;
    const match = catalogItems.find(
      (it) =>
        it.sku.toLowerCase() === scanned.toLowerCase() ||
        it.name.toLowerCase() === scanned.toLowerCase()
    );
    if (!match) {
      setFeedback({ type: "error", text: `Barcode / SKU "${scanned}" not found in active catalog.` });
      setBarcodeInput("");
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex(
        (l) => l.itemCode && l.itemCode.toLowerCase() === match.sku.toLowerCase()
      );
      if (idx >= 0) {
        const next = [...prev];
        const nextQty = new Decimal(next[idx].quantity || "0").plus(1).toFixed(0);
        next[idx] = { ...next[idx], quantity: nextQty };
        return next;
      }
      return [
        ...prev,
        {
          itemCode: match.sku,
          description: match.name,
          quantity: "1",
          unitPrice: match.sellingPrice,
          taxRatePct: match.taxRatePct ?? "18",
        },
      ];
    });
    setFeedback({ type: "success", text: `Scanned ${match.sku} — ${match.name} (+1).` });
    setBarcodeInput("");
  }

  function handleParkCurrentCart() {
    if (cart.length === 0) return;
    const label =
      parkLabelInput.trim() ||
      customers.find((c) => c.id === selectedCustomerId)?.name ||
      `Parked Cart #${parkedCarts.length + 1}`;
    const entry: ParkedCart = {
      id: `park_${Date.now()}`,
      label,
      parkedAt: new Date().toISOString(),
      customerId: selectedCustomerId,
      lines: cart,
    };
    persistParkedCarts([entry, ...parkedCarts]);
    setCart([{ description: "", quantity: "1", unitPrice: "0", taxRatePct: "18" }]);
    setParkLabelInput("");
    setFeedback({ type: "success", text: `Parked cart "${label}" (${entry.lines.length} line(s)).` });
  }

  function handleResumeParkedCart(parked: ParkedCart) {
    setCart(parked.lines);
    setSelectedCustomerId(parked.customerId);
    persistParkedCarts(parkedCarts.filter((p) => p.id !== parked.id));
    setParkedDrawerOpen(false);
    setFeedback({ type: "success", text: `Resumed parked cart "${parked.label}".` });
  }

  async function handleCreateTerminal(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const cashAcc = accounts.find((a) => a.code === "1000")?.id ?? accounts[0]?.id;
      const bankAcc = accounts.find((a) => a.code === "1010")?.id ?? accounts[0]?.id;
      const salesAcc = accounts.find((a) => a.code === "4000")?.id ?? accounts[0]?.id;
      const taxAcc = accounts.find((a) => a.code === "2100")?.id ?? accounts[0]?.id;
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "TERMINAL",
          code: newTermCode,
          name: newTermName,
          cashAccountId: cashAcc,
          bankAccountId: bankAcc,
          salesAccountId: salesAcc,
          taxAccountId: taxAcc,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create terminal." });
        return;
      }
      setNewTermCode("");
      setNewTermName("");
      setTerminalDrawerOpen(false);
      setFeedback({ type: "success", text: `Created POS terminal "${newTermName}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "OPEN_SHIFT", terminalId, openingFloat }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to open shift." });
        return;
      }
      setShiftModalOpen(false);
      setFeedback({ type: "success", text: "POS shift opened and ready for checkout." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!activeShift) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CLOSE_SHIFT",
          shiftId: activeShift.id,
          closingFloat: closingFloatInput,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to close shift." });
        return;
      }
      setCloseShiftModalOpen(false);
      setFeedback({ type: "success", text: "POS shift closed." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!activeShift) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const payments = [];
      if (Number(cashTender) > 0) payments.push({ method: "CASH", amount: cashTender });
      if (Number(cardTender) > 0) payments.push({ method: "CARD", amount: cardTender });
      if (Number(upiTender) > 0) payments.push({ method: "UPI", amount: upiTender });
      if (Number(walletTender) > 0) payments.push({ method: "WALLET", amount: walletTender });
      if (Number(bankTender) > 0) payments.push({ method: "BANK_TRANSFER", amount: bankTender });

      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CHECKOUT",
          terminalId: activeShift.terminalId,
          shiftId: activeShift.id,
          customerId: selectedCustomerId || null,
          earnLoyalty,
          loyaltyRedeemPoints: Math.max(0, Number(redeemPoints) || 0),
          lines: cart,
          payments,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Checkout failed." });
        return;
      }
      const loyaltyNote = data.loyaltySummary
        ? ` · Thrive Loyalty: +${data.loyaltySummary.earnedPoints} earned / -${data.loyaltySummary.redeemedPoints} redeemed (Bal: ${data.loyaltySummary.newBalance} pts)${
            data.loyaltySummary.warning ? ` · Note: ${data.loyaltySummary.warning}` : ""
          }`
        : "";
      setRedeemPoints("0");
      setFeedback({
        type: "success",
        text: `Completed POS sale ${data.invoice?.receiptNumber ?? ""} and posted double-entry voucher${loyaltyNote}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const totalSales = useMemo(
    () =>
      invoices
        .reduce((sum, inv) => sum.plus(new Decimal(inv.grandTotal || "0")), new Decimal(0))
        .toDecimalPlaces(2)
        .toFixed(2),
    [invoices]
  );

  const receiptColumns = useMemo<ColumnDef<PosInvoiceRow, unknown>[]>(
    () => [
      {
        accessorKey: "receiptNumber",
        header: "Receipt #",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">
            {row.original.receiptNumber}
          </span>
        ),
      },
      {
        id: "tenders",
        header: "Tenders Received",
        accessorFn: (r) => r.payments.map((p) => p.method).join(" "),
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.payments.map((p, i) => (
              <Badge key={i} variant="secondary" className="font-mono text-[10px] tabular-nums">
                {humanizeEnum(p.method)}: {formatCurrency(p.amount, currencyCode)}
              </Badge>
            ))}
          </div>
        ),
      },
      {
        id: "voucher",
        header: "GL Voucher",
        accessorFn: (r) => r.voucher?.voucherNumber ?? "",
        cell: ({ row }) => (
          <span className="font-mono text-muted-foreground">
            {row.original.voucher?.voucherNumber ?? "—"}
          </span>
        ),
      },
      {
        accessorKey: "grandTotal",
        header: "Grand Total",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.grandTotal, currencyCode)}
          </span>
        ),
      },
      {
        id: "print",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <Link href={`/print/pos/${row.original.id}`}>
            <Button size="xs" variant="outline">
              <Printer className="h-3 w-3" />
              Receipt
            </Button>
          </Link>
        ),
      },
    ],
    [currencyCode]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Retail POS Register & 5-Tender Checkout"
        description={`Active regime: ${regimeLabel} · Barcode scan (F2), Hold/Park Carts, Thrive Loyalty earn/redeem, and split-tender GL checkout.`}
        badge={
          activeShift ? (
            <Badge variant="success" dot>
              Shift Open · {activeShift.terminal.name}
            </Badge>
          ) : (
            <Badge variant="warning" dot>
              Shift Closed
            </Badge>
          )
        }
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setParkedDrawerOpen(true)}
            >
              <PauseCircle className="h-3.5 w-3.5" />
              Parked Carts ({parkedCarts.length})
            </Button>
            <Button variant="outline" size="sm" onClick={() => setTerminalDrawerOpen(true)}>
              <Monitor className="h-3.5 w-3.5" />
              Add Terminal
            </Button>
            {!activeShift ? (
              <Button
                size="sm"
                disabled={terminals.length === 0}
                onClick={() => setShiftModalOpen(true)}
              >
                <PlayCircle className="h-3.5 w-3.5" />
                Open POS Shift
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setClosingFloatInput(expectedShiftCash ?? activeShift.openingFloat);
                  setCloseShiftModalOpen(true);
                }}
              >
                <StopCircle className="h-3.5 w-3.5" />
                Close Shift
              </Button>
            )}
          </>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            feedback.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Shift</span>
                <Monitor className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 truncate text-lg font-semibold tracking-tight">
                {activeShift ? activeShift.terminal.name : "No Open Shift"}
              </div>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                {activeShift
                  ? `Opening Float: ${formatCurrency(activeShift.openingFloat, currencyCode)}`
                  : `${terminals.length} terminals registered`}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>POS Receipts</span>
                <Receipt className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {invoices.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Posted retail invoices</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Gross POS Volume</span>
                <CreditCard className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(totalSales, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Across all tenders</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Catalog SKUs</span>
                <ShoppingBag className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {catalogItems.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Press <kbd className="rounded border border-border px-1 font-mono text-[10px]">F2</kbd>{" "}
                for HID barcode scan
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Live CA & Compliance Advisor for POS Split-Tender & Sec 269ST */}
      <AccountingAdvisorBanner
        context="POS_SALE"
        payload={posAdvisoryPayload}
        onApplyFix={handleApplyPosFix}
      />

      {/* Split-Pane Fast Checkout (when Shift is Open) */}
      {activeShift ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Barcode Scanner (F2) &amp; SKU Tiles</CardTitle>
              <CardDescription>Scan HID barcode or click any catalog item to append</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <form onSubmit={handleBarcodeSubmit} className="flex gap-1.5">
                <div className="relative flex-1">
                  <Barcode className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    ref={barcodeInputRef}
                    aria-label="Scan barcode or enter SKU"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="Scan barcode / SKU (F2)..."
                    className="h-8 pl-8 font-mono text-xs"
                  />
                </div>
                <Button type="submit" size="xs" variant="outline">
                  Add
                </Button>
              </form>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {catalogItems.length === 0 ? (
                  <p className="col-span-full py-6 text-center text-muted-foreground">
                    No catalog items yet. Add items in Inventory -&gt; Items.
                  </p>
                ) : (
                  catalogItems.slice(0, 12).map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() =>
                        setCart((p) => [
                          ...p,
                          {
                            itemCode: it.sku,
                            description: it.name,
                            quantity: "1",
                            unitPrice: it.sellingPrice,
                            taxRatePct: it.taxRatePct ?? "18",
                          },
                        ])
                      }
                      className="rounded-lg border border-border bg-background p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-accent"
                    >
                      <div className="truncate font-semibold text-foreground">{it.name}</div>
                      <div className="mt-0.5 flex items-center justify-between font-mono text-[11px] tabular-nums text-muted-foreground">
                        <span className="truncate">{it.sku}</span>
                        <span className="font-semibold text-foreground">
                          {formatCurrency(it.sellingPrice, currencyCode)}
                        </span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Multi-Line Checkout</CardTitle>
                <CardDescription>
                  Split tenders across Cash, Card, UPI, Wallet, and Bank Transfer + Thrive Loyalty
                </CardDescription>
              </div>
              <div className="text-right">
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Grand Total
                </div>
                <div className="font-mono text-xl font-bold tabular-nums text-foreground">
                  {formatCurrency(computedTotal, currencyCode)}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCheckout} className="space-y-4 text-xs">
                {/* Customer & Thrive Loyalty Bar */}
                <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-12 sm:items-end">
                  <div className="sm:col-span-5">
                    <Field label="Walk-In / Loyalty Customer" htmlFor="pos-cust">
                      <Select
                        id="pos-cust"
                        value={selectedCustomerId}
                        onChange={(e) => {
                          setSelectedCustomerId(e.target.value);
                          setRedeemPoints("0");
                        }}
                        className="h-8 text-xs"
                      >
                        <option value="">Walk-in Retail Customer</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <div className="sm:col-span-4">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                      <Award className="h-3.5 w-3.5 text-primary" />
                      <span>
                        {loyaltyProgram ? loyaltyProgram.name : "Thrive Loyalty Hook"}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {!selectedCustomerId ? (
                        "Select customer to earn/redeem points"
                      ) : customerLoyaltyAccount ? (
                        <span className="font-mono tabular-nums">
                          {customerLoyaltyAccount.pointsBalance} pts ({customerLoyaltyAccount.tierName})
                        </span>
                      ) : loyaltyProgram ? (
                        "Auto-enrolls customer on checkout"
                      ) : (
                        "Configure Thrive program to activate"
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-3">
                    <Field label="Redeem Pts" htmlFor="pos-redeem">
                      <Input
                        id="pos-redeem"
                        type="number"
                        min={0}
                        max={customerLoyaltyAccount?.pointsBalance ?? 0}
                        disabled={!selectedCustomerId || !customerLoyaltyAccount}
                        value={redeemPoints}
                        onChange={(e) => setRedeemPoints(e.target.value)}
                        className="h-8 text-right font-mono tabular-nums text-xs"
                      />
                    </Field>
                  </div>
                </div>

                {selectedCustomerId && loyaltyProgram && (
                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={earnLoyalty}
                      onChange={(e) => setEarnLoyalty(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-input accent-primary"
                    />
                    <span>
                      Earn Thrive Loyalty points ({loyaltyProgram.earnRatePerCurrency} pts / 100{" "}
                      {currencyCode}) on this POS sale
                    </span>
                  </label>
                )}

                <div className="space-y-2">
                  <div className="hidden grid-cols-12 gap-2 border-b border-border pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground sm:grid">
                    <span className="col-span-5">Item / Description</span>
                    <span className="col-span-2 text-right">Qty</span>
                    <span className="col-span-2 text-right">Rate</span>
                    <span className="col-span-2 text-right">Tax %</span>
                    <span className="col-span-1" />
                  </div>

                  {cart.map((line, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 gap-2 rounded-md border border-border/70 p-2 sm:grid-cols-12 sm:items-center sm:border-0 sm:p-0"
                    >
                      <div className="sm:col-span-5">
                        <Input
                          aria-label={`Line ${idx + 1} description`}
                          placeholder="Item description"
                          value={line.description}
                          onChange={(e) => {
                            const n = [...cart];
                            n[idx] = { ...n[idx], description: e.target.value };
                            setCart(n);
                          }}
                          required
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Input
                          aria-label={`Line ${idx + 1} quantity`}
                          placeholder="Qty"
                          value={line.quantity}
                          onChange={(e) => {
                            const n = [...cart];
                            n[idx] = { ...n[idx], quantity: e.target.value };
                            setCart(n);
                          }}
                          className="text-right font-mono tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Input
                          aria-label={`Line ${idx + 1} unit price`}
                          placeholder="Rate"
                          value={line.unitPrice}
                          onChange={(e) => {
                            const n = [...cart];
                            n[idx] = { ...n[idx], unitPrice: e.target.value };
                            setCart(n);
                          }}
                          className="text-right font-mono tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Input
                          aria-label={`Line ${idx + 1} tax rate percent`}
                          placeholder="Tax %"
                          value={line.taxRatePct}
                          onChange={(e) => {
                            const n = [...cart];
                            n[idx] = { ...n[idx], taxRatePct: e.target.value };
                            setCart(n);
                          }}
                          className="text-right font-mono tabular-nums"
                        />
                      </div>
                      <div className="flex justify-end sm:col-span-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          disabled={cart.length <= 1}
                          onClick={() => setCart((p) => p.filter((_, i) => i !== idx))}
                          aria-label={`Remove line ${idx + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        setCart((p) => [
                          ...p,
                          { description: "", quantity: "1", unitPrice: "0", taxRatePct: "18" },
                        ])
                      }
                    >
                      <Plus className="h-3 w-3" />
                      Add Custom Line
                    </Button>
                    <div className="flex items-center gap-1.5">
                      <Input
                        aria-label="Park cart label"
                        value={parkLabelInput}
                        onChange={(e) => setParkLabelInput(e.target.value)}
                        placeholder="Hold note (e.g. Table 4)"
                        className="h-7 w-40 text-xs"
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={handleParkCurrentCart}
                      >
                        <PauseCircle className="h-3 w-3" />
                        Hold / Park Cart
                      </Button>
                    </div>
                  </div>
                </div>

                {/* 5-Tender Split Grid */}
                <div className="space-y-3 border-t border-border pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Tender Split ({currencyCode})
                    </span>
                    <Badge
                      variant={tenderDelta.isZero() ? "success" : "warning"}
                      dot
                      className="font-mono tabular-nums"
                    >
                      Tendered {formatCurrency(tenderSum, currencyCode)}
                      {!tenderDelta.isZero() &&
                        ` (${tenderDelta.gt(0) ? "+" : ""}${formatCurrency(
                          tenderDelta.toFixed(2),
                          currencyCode
                        )})`}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-5">
                    <Field label="Cash" htmlFor="pos-cash">
                      <Input
                        id="pos-cash"
                        value={cashTender}
                        onChange={(e) => setCashTender(e.target.value)}
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                    <Field label="Card" htmlFor="pos-card">
                      <Input
                        id="pos-card"
                        value={cardTender}
                        onChange={(e) => setCardTender(e.target.value)}
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                    <Field label="UPI" htmlFor="pos-upi">
                      <Input
                        id="pos-upi"
                        value={upiTender}
                        onChange={(e) => setUpiTender(e.target.value)}
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                    <Field label="Wallet" htmlFor="pos-wallet">
                      <Input
                        id="pos-wallet"
                        value={walletTender}
                        onChange={(e) => setWalletTender(e.target.value)}
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                    <Field label="Bank Transfer" htmlFor="pos-bank">
                      <Input
                        id="pos-bank"
                        value={bankTender}
                        onChange={(e) => setBankTender(e.target.value)}
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCashTender(computedTotal);
                        setCardTender("0");
                        setUpiTender("0");
                        setWalletTender("0");
                        setBankTender("0");
                      }}
                    >
                      Exact Cash
                    </Button>
                    <Button type="submit" size="sm" disabled={submitting}>
                      {submitting ? "Posting Sale..." : "Complete POS Sale & Post Voucher"}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      ) : (
        !loading && (
          <Card>
            <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Monitor className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-foreground">
                  {terminals.length === 0 ? "No POS Terminal Configured" : "No Active POS Shift"}
                </div>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {terminals.length === 0
                    ? "Create a POS counter terminal first to start ringing up split-tender retail sales."
                    : "Open a cashier shift with an opening cash float to launch the split-pane POS register."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {terminals.length === 0 ? (
                  <Button size="sm" onClick={() => setTerminalDrawerOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    Add POS Terminal
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => setShiftModalOpen(true)}>
                    <PlayCircle className="h-3.5 w-3.5" />
                    Open POS Shift
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )
      )}

      <DataGrid
        columns={receiptColumns}
        data={invoices}
        loading={loading}
        searchPlaceholder="Search POS receipts by receipt #, voucher #, or tender..."
        emptyTitle="No POS receipts yet"
        emptyDescription="Complete a register checkout to generate printable thermal receipts and GL vouchers."
      />

      {/* Hold / Parked Carts SlideOver */}
      <SlideOver
        open={parkedDrawerOpen}
        onClose={() => setParkedDrawerOpen(false)}
        title={`Held / Parked Carts (${parkedCarts.length})`}
        description="Resume any parked checkout cart or discard abandoned holds."
        size="sm"
      >
        <div className="space-y-3">
          {parkedCarts.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              No carts currently on hold. Use &quot;Hold / Park Cart&quot; during checkout to save a
              customer&apos;s basket while serving the next shopper.
            </p>
          ) : (
            parkedCarts.map((pk) => (
              <div
                key={pk.id}
                className="space-y-2 rounded-lg border border-border bg-background p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">{pk.label}</span>
                  <span className="text-[10px] tabular-nums text-muted-foreground">
                    {formatDateTimeShort(pk.parkedAt)}
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {pk.lines.length} line(s):{" "}
                  {pk.lines
                    .slice(0, 3)
                    .map((l) => `${l.description || "Item"} ×${l.quantity}`)
                    .join(", ")}
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() =>
                      persistParkedCarts(parkedCarts.filter((x) => x.id !== pk.id))
                    }
                  >
                    <Trash2 className="h-3 w-3" />
                    Discard
                  </Button>
                  <Button size="xs" onClick={() => handleResumeParkedCart(pk)}>
                    <RotateCcw className="h-3 w-3" />
                    Resume Cart
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </SlideOver>

      {/* Add POS Terminal SlideOver */}
      <SlideOver
        open={terminalDrawerOpen}
        onClose={() => setTerminalDrawerOpen(false)}
        title="Add POS Terminal"
        description="Creates a retail counter terminal mapped to Cash, Bank, Sales, and Tax ledgers."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTerminalDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="add-terminal-form" size="sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create Terminal"}
            </Button>
          </>
        }
      >
        <form id="add-terminal-form" onSubmit={handleCreateTerminal} className="space-y-4">
          <Field label="Terminal Code" htmlFor="pos-term-code" required>
            <Input
              id="pos-term-code"
              required
              placeholder="e.g. POS-02"
              value={newTermCode}
              onChange={(e) => setNewTermCode(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Terminal Name" htmlFor="pos-term-name" required>
            <Input
              id="pos-term-name"
              required
              placeholder="e.g. Main Retail Counter"
              value={newTermName}
              onChange={(e) => setNewTermName(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      {/* Open Shift Modal */}
      <Modal
        open={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        title="Open POS Shift"
        description="Select a terminal and enter the starting cash drawer float."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setShiftModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="open-shift-form"
              size="sm"
              disabled={!terminalId || submitting}
            >
              {submitting ? "Opening..." : "Open Shift"}
            </Button>
          </>
        }
      >
        <form id="open-shift-form" onSubmit={handleOpenShift} className="space-y-4">
          <Field label="POS Terminal" htmlFor="shift-terminal" required>
            <Select
              id="shift-terminal"
              value={terminalId}
              onChange={(e) => setTerminalId(e.target.value)}
              required
            >
              {terminals.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} — {t.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`Opening Cash Float (${currencyCode})`} htmlFor="shift-open-float" required>
            <Input
              id="shift-open-float"
              value={openingFloat}
              onChange={(e) => setOpeningFloat(e.target.value)}
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </Modal>

      {/* Close Shift Modal */}
      <Modal
        open={closeShiftModalOpen}
        onClose={() => setCloseShiftModalOpen(false)}
        title="Close Active POS Shift"
        description={
          activeShift
            ? `Reconcile closing cash drawer for ${activeShift.terminal.name}.`
            : "Close the current shift."
        }
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCloseShiftModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="close-shift-form" size="sm" disabled={submitting}>
              {submitting ? "Closing..." : "Confirm Close Shift"}
            </Button>
          </>
        }
      >
        <form id="close-shift-form" onSubmit={handleCloseShift} className="space-y-4">
          <Field label={`Closing Cash Float (${currencyCode})`} htmlFor="shift-close-float" required>
            <Input
              id="shift-close-float"
              value={closingFloatInput}
              onChange={(e) => setClosingFloatInput(e.target.value)}
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
