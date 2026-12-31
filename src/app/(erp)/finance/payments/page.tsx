"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ArrowDownLeft,
  CheckCircle2,
  Landmark,
  Percent,
  Plus,
  RotateCcw,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface PaymentTxnRow {
  id: string;
  txnNumber: string;
  sourceType: string;
  method: string;
  grossAmount: string;
  gatewayFee: string;
  gatewayFeeTax: string;
  netSettlement: string;
  currencyCode: string;
  status: string;
  gatewayRef: string | null;
  settlementBatchRef: string | null;
  createdAt: string;
  metadataJson?: Record<string, unknown> | null;
  customer?: { id: string; name: string } | null;
  salesInvoice?: { id: string; invoiceNumber: string; status: string; balanceDue: string } | null;
  paymentPage?: { id: string; slug: string; title: string } | null;
  voucher?: { id: string; voucherNumber: string } | null;
}

interface BankLedger {
  id: string;
  code: string;
  name: string;
}

interface OpenInvoice {
  id: string;
  invoiceNumber: string;
  balanceDue: string;
  currencyCode: string;
  customer: { id: string; name: string };
}

interface PaymentsKpis {
  grossVolume: string;
  gatewayFees: string;
  feeItcTotal: string;
  pendingClearingNet: string;
  settledNetTotal: string;
  refundedTotal: string;
  capturedCount: number;
  settledCount: number;
  refundedCount: number;
}

export default function FinancePaymentsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [transactions, setTransactions] = useState<PaymentTxnRow[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankLedger[]>([]);
  const [openInvoices, setOpenInvoices] = useState<OpenInvoice[]>([]);
  const [kpis, setKpis] = useState<PaymentsKpis | null>(null);
  const [captureModeLabel, setCaptureModeLabel] = useState("SIMULATED / MANUAL CAPTURE");
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "CAPTURED" | "SETTLED" | "REFUNDED">("ALL");

  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [captureOpen, setCaptureOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [refundTarget, setRefundTarget] = useState<PaymentTxnRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Capture form state
  const [sourceType, setSourceType] = useState<"INVOICE" | "CHECKOUT" | "RETAINER" | "DONATION">("INVOICE");
  const [salesInvoiceId, setSalesInvoiceId] = useState("");
  const [method, setMethod] = useState<"UPI" | "CARD" | "NETBANKING" | "WALLET" | "BANK_TRANSFER">("UPI");
  const [grossAmount, setGrossAmount] = useState("10000");
  const [feePct, setFeePct] = useState("0");
  const [feeTaxRatePct, setFeeTaxRatePct] = useState("18");
  const [isInterStateFee, setIsInterStateFee] = useState(false);
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [payerName, setPayerName] = useState("");
  const [payerEmail, setPayerEmail] = useState("");

  // Settle batch state
  const [targetBankId, setTargetBankId] = useState("");
  const [batchRef, setBatchRef] = useState("");

  // Refund state
  const [refundReason, setRefundReason] = useState("Customer cancellation refund");
  const [refundMode, setRefundMode] = useState<"PAYMENT" | "CREDIT_NOTE">("PAYMENT");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/payments");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load payments ledger." });
        return;
      }
      setTransactions(data.transactions ?? []);
      const banks: BankLedger[] = data.bankAccounts ?? [];
      setBankAccounts(banks);
      const invs: OpenInvoice[] = data.openInvoices ?? [];
      setOpenInvoices(invs);
      setKpis(data.kpis ?? null);
      if (data.captureModeLabel) setCaptureModeLabel(data.captureModeLabel);
      setTargetBankId(
        (prev) => prev || banks.find((b) => b.code === "1010")?.id || banks[0]?.id || ""
      );
      if (invs.length > 0) {
        setSalesInvoiceId((prev) => {
          if (prev) return prev;
          setGrossAmount(Number(invs[0].balanceDue).toFixed(2));
          return invs[0].id;
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const capturedRows = useMemo(
    () => transactions.filter((t) => t.status === "CAPTURED"),
    [transactions]
  );

  const selectedCapturedIds = useMemo(
    () => capturedRows.filter((t) => selectedIds[t.id]).map((t) => t.id),
    [capturedRows, selectedIds]
  );

  const filteredTxns = useMemo(() => {
    if (statusFilter === "ALL") return transactions;
    return transactions.filter((t) => t.status === statusFilter);
  }, [transactions, statusFilter]);

  async function handleCapture(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CAPTURE",
          sourceType,
          salesInvoiceId: sourceType === "INVOICE" ? salesInvoiceId || null : null,
          method,
          grossAmount,
          feePct,
          feeTaxRatePct,
          isInterStateFee,
          taxRatePct: sourceType === "INVOICE" || sourceType === "DONATION" ? "0" : taxRatePct,
          isRetainerAdvance: sourceType === "RETAINER",
          currencyCode,
          payerName: payerName || null,
          payerEmail: payerEmail || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to capture payment." });
        return;
      }
      setCaptureOpen(false);
      setFeedback({
        type: "success",
        text: `Captured ${data.transaction.txnNumber} via voucher ${data.voucher.voucherNumber} (${captureModeLabel}).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSettleBatch(e: React.FormEvent) {
    e.preventDefault();
    const idsToSettle =
      selectedCapturedIds.length > 0
        ? selectedCapturedIds
        : capturedRows.map((t) => t.id);
    if (idsToSettle.length === 0) return;

    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SETTLE_BATCH",
          transactionIds: idsToSettle,
          bankAccountId: targetBankId || null,
          batchRef: batchRef.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Payout settlement failed." });
        return;
      }
      setSettleOpen(false);
      setSelectedIds({});
      setBatchRef("");
      setFeedback({
        type: "success",
        text: `Settled ${data.settledCount} transaction(s) (${formatCurrency(data.totalNet, currencyCode)}) via CONTRA ${data.voucher.voucherNumber}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTarget) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "REFUND",
          transactionId: refundTarget.id,
          reason: refundReason,
          refundMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Refund reversal failed." });
        return;
      }
      setRefundTarget(null);
      setFeedback({
        type: "success",
        text: `Refunded ${refundTarget.txnNumber} via non-destructive reversal ${data.reversalVoucher.voucherNumber}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const columns = useMemo<ColumnDef<PaymentTxnRow, unknown>[]>(
    () => [
      {
        id: "select",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const txn = row.original;
          if (txn.status !== "CAPTURED") return null;
          return (
            <input
              type="checkbox"
              aria-label={`Select ${txn.txnNumber} for payout settlement`}
              checked={Boolean(selectedIds[txn.id])}
              onChange={(e) =>
                setSelectedIds((prev) => ({ ...prev, [txn.id]: e.target.checked }))
              }
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
          );
        },
      },
      {
        accessorKey: "txnNumber",
        header: "Txn #",
        cell: ({ row }) => (
          <div>
            <div className="font-mono font-medium text-foreground">{row.original.txnNumber}</div>
            <div className="font-mono text-[10px] text-muted-foreground">
              {row.original.gatewayRef ?? "—"}
            </div>
          </div>
        ),
      },
      {
        id: "source",
        header: "Source / Reference",
        accessorFn: (r) =>
          `${r.sourceType} ${r.salesInvoice?.invoiceNumber ?? ""} ${r.customer?.name ?? ""}`,
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5">
              <Badge variant="outline">{humanizeEnum(row.original.sourceType)}</Badge>
              <Badge variant="secondary">{humanizeEnum(row.original.method)}</Badge>
            </div>
            <div className="text-[11px] text-muted-foreground">
              {row.original.salesInvoice
                ? `Invoice ${row.original.salesInvoice.invoiceNumber}`
                : row.original.paymentPage
                ? row.original.paymentPage.title
                : row.original.customer?.name ?? "Direct Capture"}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "grossAmount",
        header: "Gross",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.grossAmount, row.original.currencyCode)}
          </span>
        ),
      },
      {
        id: "fees",
        header: "Fee (6510) + ITC",
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="text-right font-mono tabular-nums">
            <div>{formatCurrency(row.original.gatewayFee, row.original.currencyCode)}</div>
            <div className="text-[10px] text-muted-foreground">
              ITC {formatCurrency(row.original.gatewayFeeTax, row.original.currencyCode)}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "netSettlement",
        header: "Net Clearing (1030)",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.netSettlement, row.original.currencyCode)}
          </span>
        ),
      },
      {
        id: "voucher",
        header: "GL / Batch",
        cell: ({ row }) => (
          <div className="font-mono text-[11px] text-muted-foreground">
            <div>{row.original.voucher?.voucherNumber ?? "—"}</div>
            {row.original.settlementBatchRef && (
              <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                {row.original.settlementBatchRef}
              </div>
            )}
          </div>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <Badge variant={statusBadgeVariant(row.original.status)} dot>
              {humanizeEnum(row.original.status)}
            </Badge>
            <div className="text-[10px] tabular-nums text-muted-foreground">
              {formatDateTimeShort(row.original.createdAt)}
            </div>
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.status !== "REFUNDED" ? (
            <Button
              size="xs"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => setRefundTarget(row.original)}
            >
              <RotateCcw className="h-3 w-3" />
              Refund
            </Button>
          ) : null,
      },
    ],
    [selectedIds]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments & Gateway Clearing"
        description="Capture payments with automated clearing (1030), merchant fees (6510), 18% Input GST ITC (1200/1203), CONTRA bank payout batches, and non-destructive refunds."
        badge={
          <Badge variant="warning" dot>
            {captureModeLabel}
          </Badge>
        }
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={capturedRows.length === 0}
              onClick={() => setSettleOpen(true)}
            >
              <Landmark className="h-3.5 w-3.5" />
              Settle Payout Batch (
              {selectedCapturedIds.length > 0 ? selectedCapturedIds.length : capturedRows.length})
            </Button>
            <Button size="sm" onClick={() => setCaptureOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Record Payment Capture
            </Button>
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
                <span>Pending Clearing (1030)</span>
                <Wallet className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis?.pendingClearingNet ?? "0", currencyCode)}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {kpis?.capturedCount ?? 0} captured txn(s) awaiting bank payout
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Settled to Bank (CONTRA)</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(kpis?.settledNetTotal ?? "0", currencyCode)}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {kpis?.settledCount ?? 0} settled payout transactions
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Gateway Fees (6510) + ITC</span>
                <Percent className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis?.gatewayFees ?? "0", currencyCode)}
              </div>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                Claimable Fee ITC: {formatCurrency(kpis?.feeItcTotal ?? "0", currencyCode)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Gross Volume / Refunds</span>
                <ArrowDownLeft className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis?.grossVolume ?? "0", currencyCode)}
              </div>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                Refunded: {formatCurrency(kpis?.refundedTotal ?? "0", currencyCode)} (
                {kpis?.refundedCount ?? 0})
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "ALL", label: "All Transactions", count: transactions.length },
            { id: "CAPTURED", label: "In Clearing (1030)", count: kpis?.capturedCount ?? 0 },
            { id: "SETTLED", label: "Settled to Bank", count: kpis?.settledCount ?? 0 },
            { id: "REFUNDED", label: "Refunded", count: kpis?.refundedCount ?? 0 },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              statusFilter === tab.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{tab.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      <DataGrid
        columns={columns}
        data={filteredTxns}
        loading={loading}
        searchPlaceholder="Search by txn #, invoice #, gateway ref, customer, or method..."
        emptyTitle="No payment transactions yet"
        emptyDescription="Record a manual payment capture or receive payments through a hosted /p/pay Checkout link."
        emptyAction={
          <Button size="sm" onClick={() => setCaptureOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Record Payment Capture
          </Button>
        }
      />

      {/* Capture Payment Drawer */}
      <SlideOver
        open={captureOpen}
        onClose={() => setCaptureOpen(false)}
        title="Record Payment Capture"
        description={`Posts balanced RECEIPT voucher (Dr 1030 + 6510 + 1200/1203). Mode: ${captureModeLabel}.`}
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCaptureOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="capture-payment-form" size="sm" disabled={submitting}>
              {submitting ? "Posting..." : "Capture & Post Voucher"}
            </Button>
          </>
        }
      >
        <form id="capture-payment-form" onSubmit={handleCapture} className="space-y-4">
          <div className="rounded-md border border-amber-600/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
            Zero-Key Mode: Captures are transparently tagged <strong>{captureModeLabel}</strong>{" "}
            and post live balanced double-entry vouchers to your General Ledger.
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Capture Classification" htmlFor="pay-src-type" required>
              <Select
                id="pay-src-type"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value as typeof sourceType)}
              >
                <option value="INVOICE">Invoice Settlement (Cr 1100 AR)</option>
                <option value="CHECKOUT">Direct Sales Receipt (Cr 4000)</option>
                <option value="RETAINER">Service Advance / Retainer (Cr 2220)</option>
                <option value="DONATION">Contribution / Other Receipt (Cr 4210)</option>
              </Select>
            </Field>
            <Field label="Payment Method" htmlFor="pay-method" required>
              <Select
                id="pay-method"
                value={method}
                onChange={(e) => {
                  const next = e.target.value as typeof method;
                  setMethod(next);
                  setFeePct(next === "UPI" ? "0" : "2");
                }}
              >
                <option value="UPI">UPI (0% MDR default)</option>
                <option value="CARD">Card (2% MDR default)</option>
                <option value="NETBANKING">NetBanking</option>
                <option value="WALLET">Digital Wallet</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
              </Select>
            </Field>
          </div>

          {sourceType === "INVOICE" && (
            <Field label="Open Sales Invoice" htmlFor="pay-invoice" required>
              <Select
                id="pay-invoice"
                value={salesInvoiceId}
                onChange={(e) => {
                  setSalesInvoiceId(e.target.value);
                  const found = openInvoices.find((i) => i.id === e.target.value);
                  if (found) setGrossAmount(Number(found.balanceDue).toFixed(2));
                }}
                required
              >
                <option value="">Select open invoice...</option>
                {openInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} — {inv.customer.name} (Due{" "}
                    {formatCurrency(inv.balanceDue, inv.currencyCode)})
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label={`Gross Amount (${currencyCode})`} htmlFor="pay-gross" required>
              <Input
                id="pay-gross"
                value={grossAmount}
                onChange={(e) => setGrossAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Gateway Fee %" htmlFor="pay-fee-pct">
              <Input
                id="pay-fee-pct"
                value={feePct}
                onChange={(e) => setFeePct(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Fee GST ITC %" htmlFor="pay-fee-tax">
              <Input
                id="pay-fee-tax"
                value={feeTaxRatePct}
                onChange={(e) => setFeeTaxRatePct(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>

          {(sourceType === "CHECKOUT" || sourceType === "RETAINER") && (
            <Field
              label="Inclusive Output Tax % (Sec 13(2) on Service Advances)"
              htmlFor="pay-out-tax"
            >
              <Input
                id="pay-out-tax"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          )}

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={isInterStateFee}
              onChange={(e) => setIsInterStateFee(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>Inter-state payment gateway vendor (post Fee ITC to 1203 Input IGST)</span>
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Payer Name" htmlFor="pay-payer-name">
              <Input
                id="pay-payer-name"
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                placeholder="Optional customer name"
              />
            </Field>
            <Field label="Payer Email" htmlFor="pay-payer-email">
              <Input
                id="pay-payer-email"
                type="email"
                value={payerEmail}
                onChange={(e) => setPayerEmail(e.target.value)}
                placeholder="payer@company.com"
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      {/* Settle Clearing Payout Batch Modal */}
      <Modal
        open={settleOpen}
        onClose={() => setSettleOpen(false)}
        title="Settle Gateway Clearing Payout Batch"
        description="Posts a single balanced CONTRA voucher (Dr Operating Bank / Cr 1030 Gateway Clearing) and marks captured transactions SETTLED."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setSettleOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="settle-batch-form" size="sm" disabled={submitting}>
              {submitting ? "Settling..." : "Post CONTRA Payout"}
            </Button>
          </>
        }
      >
        <form id="settle-batch-form" onSubmit={handleSettleBatch} className="space-y-4">
          <div className="rounded-md border border-border bg-muted/40 p-3 text-xs">
            Settling{" "}
            <strong className="font-mono tabular-nums">
              {selectedCapturedIds.length > 0 ? selectedCapturedIds.length : capturedRows.length}
            </strong>{" "}
            captured transaction(s) from Clearing A/c <span className="font-mono">1030</span>.
          </div>
          <Field label="Destination Bank Account" htmlFor="settle-bank" required>
            <Select
              id="settle-bank"
              value={targetBankId}
              onChange={(e) => setTargetBankId(e.target.value)}
              required
            >
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} — {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Custom Settlement Batch Ref (optional)" htmlFor="settle-ref">
            <Input
              id="settle-ref"
              value={batchRef}
              onChange={(e) => setBatchRef(e.target.value)}
              placeholder="Auto-generated if blank (e.g. STL-0001)"
              className="font-mono"
            />
          </Field>
        </form>
      </Modal>

      {/* Refund Reversal Modal */}
      <Modal
        open={Boolean(refundTarget)}
        onClose={() => setRefundTarget(null)}
        title={`Refund ${refundTarget?.txnNumber ?? ""}`}
        description="Non-destructive MCA-compliant reversal: original vouchers remain immutable and a balanced reversal voucher is posted."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRefundTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="refund-txn-form"
              variant="destructive"
              size="sm"
              disabled={submitting}
            >
              {submitting ? "Reversing..." : "Post Refund Reversal"}
            </Button>
          </>
        }
      >
        <form id="refund-txn-form" onSubmit={handleRefund} className="space-y-4">
          <div className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/10 p-3 text-xs text-destructive">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Refunding{" "}
              <strong className="font-mono tabular-nums">
                {refundTarget
                  ? formatCurrency(refundTarget.grossAmount, refundTarget.currencyCode)
                  : ""}
              </strong>{" "}
              will post a reversal voucher and restore invoice balance if linked.
            </span>
          </div>
          <Field label="Reversal Voucher Type" htmlFor="refund-mode">
            <Select
              id="refund-mode"
              value={refundMode}
              onChange={(e) => setRefundMode(e.target.value as typeof refundMode)}
            >
              <option value="PAYMENT">Payment Reversal Voucher</option>
              <option value="CREDIT_NOTE">Credit Note Reversal Voucher</option>
            </Select>
          </Field>
          <Field label="Refund Reason" htmlFor="refund-reason" required>
            <Input
              id="refund-reason"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              required
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
