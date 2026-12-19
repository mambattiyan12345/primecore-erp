"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Inbox, Plus, Printer, Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { TableSkeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import { d, formatCurrency, roundMoney } from "@/lib/decimal";

interface VendorOption {
  id: string;
  code: string;
  name: string;
}

interface PoRow {
  id: string;
  poNumber: string;
  vendorId: string;
  grandTotal: string;
  status: string;
  vendor: { name: string };
}

interface GrnRow {
  id: string;
  grnNumber: string;
  purchaseOrderId: string | null;
  receiptDate: string;
  vendor: { name: string };
}

interface BillRow {
  id: string;
  billNumber: string;
  vendorId: string;
  grandTotal: string;
  balanceDue: string;
  matchStatus: string;
  status: string;
  vendor: { name: string };
  purchaseOrder: { poNumber: string } | null;
  grn: { grnNumber: string } | null;
  voucher: { voucherNumber: string } | null;
}

interface RfqRow {
  id: string;
  rfqNumber: string;
  title: string;
  status: string;
  invites: Array<{
    id: string;
    vendorId: string;
    quotedTotal: string | null;
    score: string;
    status: string;
  }>;
}

interface ReqRow {
  id: string;
  requisitionNumber: string;
  department: string | null;
  status: string;
  lines: Array<{
    itemCode?: string | null;
    description: string;
    quantity: string;
    estimatedRate: string;
  }>;
}

type P2pTab = "BILLS" | "REQS" | "RFQS" | "POS" | "GRNS" | "DEBIT_NOTES" | "PAYMENTS";

function humanizeStatus(status: string): string {
  return status
    .toLowerCase()
    .split("_")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function EmptyP2pState({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Inbox className="h-4 w-4" />
      </div>
      <div className="text-sm font-medium text-foreground">No {label.toLowerCase()} yet</div>
      <p className="text-xs text-muted-foreground">
        Create a procurement document to initiate the 3-way match pipeline.
      </p>
      <Button size="sm" variant="outline" className="mt-2" onClick={onOpen}>
        <Plus className="h-3.5 w-3.5" />
        New Procurement Document
      </Button>
    </div>
  );
}

export default function P2pBillsPage() {
  const { organization } = useErp();
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [requisitions, setRequisitions] = useState<ReqRow[]>([]);
  const [rfqs, setRfqs] = useState<RfqRow[]>([]);
  const [pos, setPos] = useState<PoRow[]>([]);
  const [grns, setGrns] = useState<GrnRow[]>([]);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [debitNotes, setDebitNotes] = useState<
    Array<{ id: string; debitNoteNumber: string; grandTotal: string; vendor: { name: string } }>
  >([]);
  const [payments, setPayments] = useState<
    Array<{ id: string; paymentNumber: string; amountPaid: string; vendor: { name: string } }>
  >([]);
  const [loading, setLoading] = useState(true);

  const [tab, setTab] = useState<P2pTab>("BILLS");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [vendorId, setVendorId] = useState("");
  const [selectedPoId, setSelectedPoId] = useState("");
  const [selectedGrnId, setSelectedGrnId] = useState("");
  const [lines, setLines] = useState([
    { itemCode: "", description: "", quantity: "1", unitPrice: "0", taxRatePct: "18" },
  ]);
  const [overrideVariance, setOverrideVariance] = useState(false);

  const [rfqTitle, setRfqTitle] = useState("");
  const [landedLabel, setLandedLabel] = useState("Inbound Freight & Customs");
  const [landedAmt, setLandedAmt] = useState("2500");

  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [inputTaxAccountId, setInputTaxAccountId] = useState("");
  const [payableAccountId, setPayableAccountId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [pRes, aRes, dRes] = await Promise.all([
        fetch("/api/sales/parties?type=VENDOR"),
        fetch("/api/accounting/accounts"),
        fetch("/api/purchases/documents"),
      ]);
      if (pRes.ok) {
        const pd = await pRes.json();
        setVendors(pd.parties ?? []);
        if (!vendorId && pd.parties?.[0]) setVendorId(pd.parties[0].id);
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        const accs: Array<{ id: string; code: string }> = ad.accounts ?? [];
        const findCode = (c: string) => accs.find((a) => a.code === c)?.id ?? accs[0]?.id ?? "";
        if (!expenseAccountId) setExpenseAccountId(findCode("5000"));
        if (!inputTaxAccountId) setInputTaxAccountId(findCode("1200"));
        if (!payableAccountId) setPayableAccountId(findCode("2000"));
        if (!bankAccountId) setBankAccountId(findCode("1010"));
      }
      if (dRes.ok) {
        const dd = await dRes.json();
        setRequisitions(dd.requisitions ?? []);
        setRfqs(dd.rfqs ?? []);
        setPos(dd.purchaseOrders ?? []);
        setGrns(dd.goodsReceipts ?? []);
        setBills(dd.vendorBills ?? []);
        setDebitNotes(dd.debitNotes ?? []);
        setPayments(dd.vendorPayments ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lineSummary = useMemo(() => {
    const safeD = (v: string) => {
      try {
        return d(v);
      } catch {
        return d(0);
      }
    };
    let subtotal = d(0);
    let tax = d(0);
    for (const l of lines) {
      const lineSub = safeD(l.quantity).times(safeD(l.unitPrice));
      subtotal = subtotal.plus(lineSub);
      tax = tax.plus(lineSub.times(safeD(l.taxRatePct)).dividedBy(100));
    }
    const subRounded = roundMoney(subtotal, 2);
    const taxRounded = roundMoney(tax, 2);
    return {
      subtotal: subRounded.toFixed(2),
      tax: taxRounded.toFixed(2),
      total: subRounded.plus(taxRounded).toFixed(2),
    };
  }, [lines]);

  async function createStep(kind: "REQUISITION" | "RFQ" | "PO" | "GRN" | "BILL" | "DEBIT_NOTE") {
    setError(null);
    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      let payload: Record<string, unknown> = {};

      if (kind === "REQUISITION") {
        payload = {
          kind: "REQUISITION",
          requiredDate: today,
          lines: lines.map((l) => ({
            itemCode: l.itemCode || null,
            description: l.description || "Procurement Item",
            quantity: l.quantity,
            estimatedCost: l.unitPrice,
          })),
        };
      } else if (kind === "RFQ") {
        payload = {
          kind: "RFQ",
          title: rfqTitle || "Material Sourcing RFQ",
          requiredByDate: today,
          vendorIds: vendors.slice(0, 3).map((v) => v.id),
          lines,
        };
      } else if (kind === "PO") {
        payload = {
          kind: "PO",
          vendorId,
          orderDate: today,
          currencyCode: organization.baseCurrencyCode,
          exchangeRate: "1",
          lines,
        };
      } else if (kind === "GRN") {
        payload = {
          kind: "GRN",
          purchaseOrderId: selectedPoId || undefined,
          vendorId,
          receiptDate: today,
          lines: lines.map((l) => ({
            itemCode: l.itemCode || null,
            description: l.description || "Received Material",
            acceptedQty: l.quantity,
            unitCost: l.unitPrice,
          })),
        };
      } else if (kind === "DEBIT_NOTE") {
        payload = {
          kind: "DEBIT_NOTE",
          vendorId,
          noteDate: today,
          currencyCode: organization.baseCurrencyCode,
          exchangeRate: "1",
          expenseAccountId,
          inputTaxAccountId,
          payableAccountId,
          lines,
        };
      } else {
        payload = {
          kind: "BILL",
          vendorId,
          purchaseOrderId: selectedPoId || null,
          grnId: selectedGrnId || null,
          billDate: today,
          dueDate: today,
          currencyCode: organization.baseCurrencyCode,
          exchangeRate: "1",
          overrideVariance,
          expenseAccountId,
          inputTaxAccountId,
          payableAccountId,
          lines,
        };
      }

      const res = await fetch("/api/purchases/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Procurement operation failed");
        return;
      }
      if (kind === "PO" && data.po) setSelectedPoId(data.po.id);
      if (kind === "GRN" && data.grn) setSelectedGrnId(data.grn.id);
      const tabMap: Record<typeof kind, P2pTab> = {
        REQUISITION: "REQS",
        RFQ: "RFQS",
        PO: "POS",
        GRN: "GRNS",
        BILL: "BILLS",
        DEBIT_NOTE: "DEBIT_NOTES",
      };
      setTab(tabMap[kind]);
      setLines([{ itemCode: "", description: "", quantity: "1", unitPrice: "0", taxRatePct: "18" }]);
      setDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePayVendor(bill: BillRow) {
    setError(null);
    const res = await fetch("/api/purchases/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "PAYMENT",
        vendorId: bill.vendorId,
        paymentDate: new Date().toISOString().slice(0, 10),
        currencyCode: organization.baseCurrencyCode,
        exchangeRate: "1",
        bankAccountId,
        payableAccountId,
        allocations: [{ billId: bill.id, allocatedAmount: bill.balanceDue }],
      }),
    });
    const d = await res.json();
    if (!res.ok) setError(d.error ?? "Vendor payment failed");
    await load();
  }

  async function handleAwardRfq(rfqId: string, awardVendorId: string) {
    await fetch("/api/purchases/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "RFQ_AWARD", rfqId, vendorId: awardVendorId }),
    });
    setTab("POS");
    await load();
  }

  async function handleAddLandedCost(grnId: string) {
    await fetch("/api/purchases/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "LANDED_COST",
        grnId,
        costLabel: landedLabel,
        amount: landedAmt,
      }),
    });
    await load();
  }

  const tabs: Array<{ key: P2pTab; label: string; count: number }> = [
    { key: "BILLS", label: "Vendor Bills", count: bills.length },
    { key: "POS", label: "Purchase Orders", count: pos.length },
    { key: "GRNS", label: "Goods Receipts", count: grns.length },
    { key: "REQS", label: "Requisitions", count: requisitions.length },
    { key: "RFQS", label: "RFQs", count: rfqs.length },
    { key: "DEBIT_NOTES", label: "Debit Notes", count: debitNotes.length },
    { key: "PAYMENTS", label: "Payments", count: payments.length },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Purchases & 3-Way Match"
        description="Requisitions → Sourcing RFQs → Purchase Orders → Goods Receipts & Landed Costs → 3-Way Matched Vendor Bills."
        actions={
          <Button
            size="sm"
            onClick={() => {
              setError(null);
              setDrawerOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            New Procurement Doc
          </Button>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-3">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{t.label}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 text-[10px] tabular-nums"
                    : "rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground"
                }
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : (
          <CardContent className="p-0">
            {tab === "BILLS" &&
              (bills.length === 0 ? (
                <EmptyP2pState label="Vendor Bills" onOpen={() => setDrawerOpen(true)} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Bill #</th>
                        <th className="px-4 py-2.5">Vendor</th>
                        <th className="px-4 py-2.5">PO / GRN / Voucher</th>
                        <th className="px-4 py-2.5 text-right">Grand Total</th>
                        <th className="px-4 py-2.5 text-right">Balance Due</th>
                        <th className="px-4 py-2.5">3-Way Match</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {bills.map((b) => {
                        const due = Number(b.balanceDue);
                        return (
                          <tr key={b.id} className="transition-colors hover:bg-muted/40">
                            <td className="px-4 py-3 font-mono font-semibold text-foreground">
                              {b.billNumber}
                            </td>
                            <td className="px-4 py-3 font-medium text-foreground">{b.vendor.name}</td>
                            <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                              {b.purchaseOrder?.poNumber ?? "—"} / {b.grn?.grnNumber ?? "—"} /{" "}
                              {b.voucher?.voucherNumber ?? "—"}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                              {formatCurrency(b.grandTotal, organization.baseCurrencyCode)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                              {formatCurrency(b.balanceDue, organization.baseCurrencyCode)}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={b.matchStatus === "MATCHED" ? "success" : "warning"} dot>
                                {humanizeStatus(b.matchStatus)}
                              </Badge>
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={b.status === "PAID" ? "success" : "outline"} dot>
                                {humanizeStatus(b.status)}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-right">
                              {due > 0 && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={() => handlePayVendor(b)}
                                >
                                  Pay Vendor
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "POS" &&
              (pos.length === 0 ? (
                <EmptyP2pState label="Purchase Orders" onOpen={() => setDrawerOpen(true)} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">PO #</th>
                        <th className="px-4 py-2.5">Vendor</th>
                        <th className="px-4 py-2.5 text-right">Total</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {pos.map((po) => (
                        <tr key={po.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {po.poNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{po.vendor.name}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                            {formatCurrency(po.grandTotal, organization.baseCurrencyCode)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" dot>
                              {humanizeStatus(po.status)}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Link href={`/print/po/${po.id}`}>
                              <Button size="xs" variant="ghost">
                                <Printer className="h-3.5 w-3.5" />
                                Print PO
                              </Button>
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "GRNS" &&
              (grns.length === 0 ? (
                <EmptyP2pState label="Goods Receipts" onOpen={() => setDrawerOpen(true)} />
              ) : (
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-muted/25 p-3">
                    <Field label="Landed Cost Component" htmlFor="landed-label" className="w-56">
                      <Input
                        id="landed-label"
                        value={landedLabel}
                        onChange={(e) => setLandedLabel(e.target.value)}
                        placeholder="Freight / Customs"
                      />
                    </Field>
                    <Field label="Amount" htmlFor="landed-amt" className="w-36">
                      <Input
                        id="landed-amt"
                        value={landedAmt}
                        onChange={(e) => setLandedAmt(e.target.value)}
                        className="text-right font-mono tabular-nums"
                      />
                    </Field>
                  </div>
                  <div className="erp-scroll overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2.5">GRN #</th>
                          <th className="px-4 py-2.5">Vendor</th>
                          <th className="px-4 py-2.5">Receipt Date</th>
                          <th className="px-4 py-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {grns.map((g) => (
                          <tr key={g.id} className="transition-colors hover:bg-muted/40">
                            <td className="px-4 py-3 font-mono font-semibold text-foreground">
                              {g.grnNumber}
                            </td>
                            <td className="px-4 py-3 font-medium text-foreground">
                              {g.vendor.name}
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">
                              {g.receiptDate.slice(0, 10)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => handleAddLandedCost(g.id)}
                              >
                                Allocate Landed Cost
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}

            {tab === "REQS" &&
              (requisitions.length === 0 ? (
                <EmptyP2pState label="Purchase Requisitions" onOpen={() => setDrawerOpen(true)} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Requisition #</th>
                        <th className="px-4 py-2.5">Department</th>
                        <th className="px-4 py-2.5 text-right">Lines</th>
                        <th className="px-4 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {requisitions.map((r) => (
                        <tr key={r.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {r.requisitionNumber}
                          </td>
                          <td className="px-4 py-3 text-foreground">{r.department ?? "General"}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {r.lines.length}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant="outline" dot>
                              {humanizeStatus(r.status)}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "RFQS" &&
              (rfqs.length === 0 ? (
                <EmptyP2pState label="Sourcing RFQs" onOpen={() => setDrawerOpen(true)} />
              ) : (
                <div className="space-y-3 p-4 text-xs">
                  {rfqs.map((r) => (
                    <div key={r.id} className="space-y-2.5 rounded-lg border border-border p-3.5">
                      <div className="flex items-center justify-between font-semibold">
                        <span>
                          <span className="font-mono text-primary">{r.rfqNumber}</span> — {r.title}
                        </span>
                        <Badge variant="outline" dot>
                          {r.status}
                        </Badge>
                      </div>
                      <div className="space-y-1.5">
                        {r.invites.map((inv) => {
                          const vName =
                            vendors.find((v) => v.id === inv.vendorId)?.name ?? inv.vendorId;
                          return (
                            <div
                              key={inv.id}
                              className="flex items-center justify-between rounded-md bg-muted/40 px-3 py-2"
                            >
                              <div>
                                <span className="font-medium text-foreground">{vName}</span>
                                <span className="ml-2 text-muted-foreground">
                                  Quote:{" "}
                                  <span className="font-mono tabular-nums">
                                    {inv.quotedTotal
                                      ? formatCurrency(inv.quotedTotal, organization.baseCurrencyCode)
                                      : "Awaiting"}
                                  </span>{" "}
                                  · {inv.status}
                                </span>
                              </div>
                              {r.status !== "AWARDED" && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={() => handleAwardRfq(r.id, inv.vendorId)}
                                >
                                  Award PO
                                </Button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))}

            {tab === "DEBIT_NOTES" &&
              (debitNotes.length === 0 ? (
                <EmptyP2pState label="Debit Notes" onOpen={() => setDrawerOpen(true)} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Debit Note #</th>
                        <th className="px-4 py-2.5">Vendor</th>
                        <th className="px-4 py-2.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {debitNotes.map((dn) => (
                        <tr key={dn.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {dn.debitNoteNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{dn.vendor.name}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {formatCurrency(dn.grandTotal, organization.baseCurrencyCode)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "PAYMENTS" &&
              (payments.length === 0 ? (
                <EmptyP2pState label="Vendor Payments" onOpen={() => setDrawerOpen(true)} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Payment #</th>
                        <th className="px-4 py-2.5">Vendor</th>
                        <th className="px-4 py-2.5 text-right">Amount Paid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {payments.map((p) => (
                        <tr key={p.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {p.paymentNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{p.vendor.name}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {formatCurrency(p.amountPaid, organization.baseCurrencyCode)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
          </CardContent>
        )}
      </Card>

      {/* Progressive Disclosure Drawer: Create Procurement Document */}
      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Procurement Document"
        description="Configure vendor, linked PO/GRN references, line items, and post any stage of the P2P pipeline."
        size="xl"
      >
        <div className="space-y-5">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Vendor" htmlFor="p2p-vendor" required>
              <Select
                id="p2p-vendor"
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
              >
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.code} — {v.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="RFQ Title (for RFQs)" htmlFor="p2p-rfq-title">
              <Input
                id="p2p-rfq-title"
                value={rfqTitle}
                onChange={(e) => setRfqTitle(e.target.value)}
                placeholder="e.g. Q1 Raw Material Sourcing RFQ"
              />
            </Field>
            <Field label="Linked Purchase Order" htmlFor="p2p-po">
              <Select
                id="p2p-po"
                value={selectedPoId}
                onChange={(e) => setSelectedPoId(e.target.value)}
              >
                <option value="">No Linked PO</option>
                {pos.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.poNumber} ({formatCurrency(po.grandTotal, organization.baseCurrencyCode)})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Linked Goods Receipt (GRN)" htmlFor="p2p-grn">
              <Select
                id="p2p-grn"
                value={selectedGrnId}
                onChange={(e) => setSelectedGrnId(e.target.value)}
              >
                <option value="">No Linked GRN</option>
                {grns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.grnNumber}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">Line Items</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setLines((p) => [
                    ...p,
                    { itemCode: "", description: "", quantity: "1", unitPrice: "0", taxRatePct: "18" },
                  ])
                }
              >
                <Plus className="h-3 w-3" />
                Add Line
              </Button>
            </div>

            <div className="hidden grid-cols-12 gap-2 border-b border-border pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground sm:grid">
              <div className="col-span-2">SKU</div>
              <div className="col-span-5">Description</div>
              <div className="col-span-2 text-right">Qty</div>
              <div className="col-span-2 text-right">Unit Cost</div>
              <div className="col-span-1" />
            </div>

            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 items-center gap-2 rounded-md border border-border/60 p-2.5 sm:grid-cols-12 sm:border-0 sm:p-0">
                <div className="space-y-1 sm:col-span-2 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    SKU
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} SKU`}
                    placeholder="Optional"
                    value={line.itemCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, itemCode: val } : row))
                      );
                    }}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1 sm:col-span-5 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    Description
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} Description`}
                    placeholder="Material or service description"
                    value={line.description}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, description: val } : row))
                      );
                    }}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    Qty
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} Qty`}
                    placeholder="1"
                    value={line.quantity}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                      );
                    }}
                    className="text-right font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    Unit Cost
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} Unit Cost`}
                    placeholder="0.00"
                    value={line.unitPrice}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, unitPrice: val } : row))
                      );
                    }}
                    className="text-right font-mono tabular-nums"
                  />
                </div>
                <div className="flex justify-end sm:col-span-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={lines.length <= 1}
                    onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                    aria-label={`Remove line ${idx + 1}`}
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}

            <div className="space-y-1 rounded-lg border border-border bg-muted/25 p-3 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(lineSummary.subtotal, organization.baseCurrencyCode)}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>Estimated Tax (18%)</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(lineSummary.tax, organization.baseCurrencyCode)}
                </span>
              </div>
              <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-foreground">
                <span>Estimated Total</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(lineSummary.total, organization.baseCurrencyCode)}
                </span>
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={overrideVariance}
              onChange={(e) => setOverrideVariance(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>Override 3-Way Match Variance (require admin audit reason)</span>
          </label>

          <div className="space-y-2 border-t border-border pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Post Document Stage
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => createStep("REQUISITION")}
              >
                + Requisition
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => createStep("RFQ")}
              >
                + Send RFQ
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => createStep("PO")}
              >
                1. Create PO
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => createStep("GRN")}
              >
                2. Record GRN
              </Button>
              <Button size="sm" disabled={submitting} onClick={() => createStep("BILL")}>
                3. Post Bill (3-Way)
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => createStep("DEBIT_NOTE")}
              >
                + Debit Note
              </Button>
            </div>
          </div>
        </div>
      </SlideOver>
    </div>
  );
}
