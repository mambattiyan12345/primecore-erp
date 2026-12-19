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
import { TAX_REGIMES } from "@/lib/tax/regimes";

interface PartyOption {
  id: string;
  code: string;
  name: string;
}

interface AccountOption {
  id: string;
  code: string;
  name: string;
}

interface DocLine {
  itemCode?: string | null;
  description: string;
  hsnSacCode?: string | null;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
}

interface SalesDocRow {
  id: string;
  quoteNumber?: string;
  orderNumber?: string;
  challanNumber?: string;
  invoiceNumber?: string;
  creditNoteNumber?: string;
  receiptNumber?: string;
  customerId?: string;
  grandTotal?: string;
  balanceDue?: string;
  amountReceived?: string;
  status: string;
  customer: { id: string; name: string };
  voucher?: { voucherNumber: string } | null;
  lines?: DocLine[];
}

type O2cTab = "INVOICES" | "QUOTES" | "ORDERS" | "CHALLANS" | "CREDIT_NOTES" | "PAYMENTS";
type DocKind = "INVOICE" | "ORDER" | "QUOTE" | "CHALLAN" | "CREDIT_NOTE";

const TAB_TO_DOC_KIND: Record<O2cTab, DocKind> = {
  INVOICES: "INVOICE",
  QUOTES: "QUOTE",
  ORDERS: "ORDER",
  CHALLANS: "CHALLAN",
  CREDIT_NOTES: "CREDIT_NOTE",
  PAYMENTS: "INVOICE",
};

const DOC_KIND_LABEL: Record<DocKind, string> = {
  QUOTE: "Sales Quote",
  ORDER: "Sales Order",
  CHALLAN: "Delivery Challan",
  INVOICE: "Sales Invoice",
  CREDIT_NOTE: "Credit Note",
};

function humanizeStatus(status: string): string {
  return status
    .toLowerCase()
    .split("_")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function statusVariant(status: string): "success" | "warning" | "destructive" | "outline" {
  if (status === "PAID" || status === "CONVERTED" || status === "DELIVERED" || status === "POSTED") {
    return "success";
  }
  if (status === "CANCELLED" || status === "OVERDUE") return "destructive";
  if (status === "UNPAID" || status === "PARTIAL" || status === "OPEN" || status === "DRAFT") {
    return "warning";
  }
  return "outline";
}

function EmptyDocState({
  label,
  onCreate,
}: {
  label: string;
  onCreate: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Inbox className="h-4 w-4" />
      </div>
      <div className="text-sm font-medium text-foreground">No {label.toLowerCase()} yet</div>
      <p className="text-xs text-muted-foreground">
        Create your first document to start tracking Order-to-Cash activity.
      </p>
      <Button size="sm" variant="outline" className="mt-2" onClick={onCreate}>
        <Plus className="h-3.5 w-3.5" />
        Create Document
      </Button>
    </div>
  );
}

export default function O2cInvoicesPage() {
  const { activeTaxRegime, organization } = useErp();
  const regimeMeta = TAX_REGIMES[activeTaxRegime];

  const [customers, setCustomers] = useState<PartyOption[]>([]);
  const [quotes, setQuotes] = useState<SalesDocRow[]>([]);
  const [orders, setOrders] = useState<SalesDocRow[]>([]);
  const [challans, setChallans] = useState<SalesDocRow[]>([]);
  const [invoices, setInvoices] = useState<SalesDocRow[]>([]);
  const [creditNotes, setCreditNotes] = useState<SalesDocRow[]>([]);
  const [payments, setPayments] = useState<SalesDocRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [tab, setTab] = useState<O2cTab>("INVOICES");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [docKind, setDocKind] = useState<DocKind>("INVOICE");
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<DocLine[]>([
    {
      description: "",
      hsnSacCode: "",
      quantity: "1",
      unitPrice: "0",
      taxRatePct: String(regimeMeta.defaultRates.includes(18) ? 18 : regimeMeta.defaultRates[1] ?? 0),
    },
  ]);
  const [isInterState, setIsInterState] = useState(false);

  const [receivableAccountId, setReceivableAccountId] = useState("");
  const [revenueAccountId, setRevenueAccountId] = useState("");
  const [outputTaxAccountId, setOutputTaxAccountId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [pRes, aRes, dRes] = await Promise.all([
        fetch("/api/sales/parties?type=CUSTOMER"),
        fetch("/api/accounting/accounts"),
        fetch("/api/sales/documents"),
      ]);
      if (pRes.ok) {
        const pd = await pRes.json();
        setCustomers(pd.parties ?? []);
        if (!customerId && pd.parties?.[0]) setCustomerId(pd.parties[0].id);
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        const accs: AccountOption[] = ad.accounts ?? [];
        const findCode = (c: string) => accs.find((a) => a.code === c)?.id ?? accs[0]?.id ?? "";
        if (!receivableAccountId) setReceivableAccountId(findCode("1100"));
        if (!revenueAccountId) setRevenueAccountId(findCode("4000"));
        if (!outputTaxAccountId) setOutputTaxAccountId(findCode("2100"));
        if (!bankAccountId) setBankAccountId(findCode("1010"));
      }
      if (dRes.ok) {
        const dd = await dRes.json();
        setQuotes(dd.quotes ?? []);
        setOrders(dd.orders ?? []);
        setChallans(dd.challans ?? []);
        setInvoices(dd.invoices ?? []);
        setCreditNotes(dd.creditNotes ?? []);
        setPayments(dd.payments ?? []);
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
      const qty = safeD(l.quantity);
      const price = safeD(l.unitPrice);
      const rate = safeD(l.taxRatePct);
      const lineSub = qty.times(price);
      subtotal = subtotal.plus(lineSub);
      if (docKind !== "CHALLAN") {
        tax = tax.plus(lineSub.times(rate).dividedBy(100));
      }
    }
    const subRounded = roundMoney(subtotal, 2);
    const taxRounded = roundMoney(tax, 2);
    return {
      subtotal: subRounded.toFixed(2),
      tax: taxRounded.toFixed(2),
      total: subRounded.plus(taxRounded).toFixed(2),
    };
  }, [lines, docKind]);

  function openNewDrawer(preferredKind?: DocKind) {
    setError(null);
    setDocKind(preferredKind ?? TAB_TO_DOC_KIND[tab]);
    setDrawerOpen(true);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const payload =
        docKind === "INVOICE"
          ? {
              kind: "INVOICE",
              customerId,
              invoiceDate: today,
              dueDate: today,
              currencyCode: organization.baseCurrencyCode,
              exchangeRate: "1",
              isInterState,
              receivableAccountId,
              revenueAccountId,
              outputTaxAccountId,
              lines,
            }
          : docKind === "CREDIT_NOTE"
          ? {
              kind: "CREDIT_NOTE",
              customerId,
              noteDate: today,
              currencyCode: organization.baseCurrencyCode,
              exchangeRate: "1",
              receivableAccountId,
              revenueAccountId,
              outputTaxAccountId,
              lines,
            }
          : docKind === "CHALLAN"
          ? {
              kind: "CHALLAN",
              customerId,
              dispatchDate: today,
              lines: lines.map((l) => ({
                itemCode: l.itemCode ?? null,
                description: l.description,
                quantity: l.quantity,
              })),
            }
          : docKind === "ORDER"
          ? {
              kind: "ORDER",
              customerId,
              orderDate: today,
              currencyCode: organization.baseCurrencyCode,
              exchangeRate: "1",
              isInterState,
              lines,
            }
          : {
              kind: "QUOTE",
              customerId,
              quoteDate: today,
              currencyCode: organization.baseCurrencyCode,
              exchangeRate: "1",
              isInterState,
              lines,
            };

      const res = await fetch("/api/sales/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save document");
        return;
      }
      setDrawerOpen(false);
      setLines([
        {
          description: "",
          hsnSacCode: "",
          quantity: "1",
          unitPrice: "0",
          taxRatePct: String(regimeMeta.defaultRates.includes(18) ? 18 : regimeMeta.defaultRates[1] ?? 0),
        },
      ]);
      const targetTab: Record<DocKind, O2cTab> = {
        INVOICE: "INVOICES",
        QUOTE: "QUOTES",
        ORDER: "ORDERS",
        CHALLAN: "CHALLANS",
        CREDIT_NOTE: "CREDIT_NOTES",
      };
      setTab(targetTab[docKind]);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function convertQuoteToOrder(q: SalesDocRow) {
    setError(null);
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch("/api/sales/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "ORDER",
        customerId: q.customer.id,
        quoteId: q.id,
        orderDate: today,
        currencyCode: organization.baseCurrencyCode,
        exchangeRate: "1",
        lines: q.lines ?? [],
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Failed to convert quote to order");
      return;
    }
    setTab("ORDERS");
    await load();
  }

  async function convertOrderToChallan(o: SalesDocRow) {
    setError(null);
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch("/api/sales/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "CHALLAN",
        customerId: o.customer.id,
        salesOrderId: o.id,
        dispatchDate: today,
        lines: (o.lines ?? []).map((l) => ({
          itemCode: l.itemCode ?? null,
          description: l.description,
          quantity: l.quantity,
        })),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Failed to create delivery challan");
      return;
    }
    setTab("CHALLANS");
    await load();
  }

  async function convertOrderToInvoice(o: SalesDocRow) {
    setError(null);
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch("/api/sales/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "INVOICE",
        customerId: o.customer.id,
        salesOrderId: o.id,
        invoiceDate: today,
        dueDate: today,
        currencyCode: organization.baseCurrencyCode,
        exchangeRate: "1",
        receivableAccountId,
        revenueAccountId,
        outputTaxAccountId,
        lines: o.lines ?? [],
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Failed to convert order to invoice");
      return;
    }
    setTab("INVOICES");
    await load();
  }

  async function handleCollectPayment(inv: SalesDocRow) {
    setError(null);
    const res = await fetch("/api/sales/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "PAYMENT",
        customerId: inv.customer.id,
        paymentDate: new Date().toISOString().slice(0, 10),
        currencyCode: organization.baseCurrencyCode,
        exchangeRate: "1",
        bankAccountId,
        receivableAccountId,
        allocations: [{ invoiceId: inv.id, allocatedAmount: inv.balanceDue }],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to record receipt");
      return;
    }
    await load();
  }

  const tabs: Array<{ key: O2cTab; label: string; count: number }> = [
    { key: "INVOICES", label: "Invoices", count: invoices.length },
    { key: "QUOTES", label: "Quotes", count: quotes.length },
    { key: "ORDERS", label: "Orders", count: orders.length },
    { key: "CHALLANS", label: "Challans", count: challans.length },
    { key: "CREDIT_NOTES", label: "Credit Notes", count: creditNotes.length },
    { key: "PAYMENTS", label: "Payments", count: payments.length },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales & Order-to-Cash"
        description={`${regimeMeta.label} · Auto-posts Sales, Credit Note, and Receipt vouchers to the general ledger.`}
        actions={
          <Button size="sm" onClick={() => openNewDrawer()}>
            <Plus className="h-3.5 w-3.5" />
            New {DOC_KIND_LABEL[TAB_TO_DOC_KIND[tab]]}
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

      {/* Segmented Pipeline Tabs with Live Record Counts */}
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

      {/* Structured Tabular Document Views */}
      <Card className="overflow-hidden">
        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : (
          <CardContent className="p-0">
            {tab === "INVOICES" &&
              (invoices.length === 0 ? (
                <EmptyDocState label="Sales Invoices" onCreate={() => openNewDrawer("INVOICE")} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Invoice #</th>
                        <th className="px-4 py-2.5">Customer</th>
                        <th className="px-4 py-2.5">Voucher</th>
                        <th className="px-4 py-2.5 text-right">Grand Total</th>
                        <th className="px-4 py-2.5 text-right">Balance Due</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {invoices.map((inv) => {
                        const due = Number(inv.balanceDue ?? 0);
                        return (
                          <tr key={inv.id} className="transition-colors hover:bg-muted/40">
                            <td className="px-4 py-3 font-mono font-semibold text-foreground">
                              {inv.invoiceNumber}
                            </td>
                            <td className="px-4 py-3 font-medium text-foreground">
                              {inv.customer.name}
                            </td>
                            <td className="px-4 py-3 font-mono text-muted-foreground">
                              {inv.voucher?.voucherNumber ?? "—"}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                              {formatCurrency(inv.grandTotal ?? "0", organization.baseCurrencyCode)}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono tabular-nums ${
                                due > 0
                                  ? "font-medium text-amber-700 dark:text-amber-400"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {formatCurrency(inv.balanceDue ?? "0", organization.baseCurrencyCode)}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={statusVariant(inv.status)} dot>
                                {humanizeStatus(inv.status)}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {due > 0 && (
                                  <Button
                                    size="xs"
                                    variant="outline"
                                    onClick={() => handleCollectPayment(inv)}
                                  >
                                    Receive Payment
                                  </Button>
                                )}
                                <Link href={`/print/invoice/${inv.id}`}>
                                  <Button size="xs" variant="ghost" title="Print Invoice">
                                    <Printer className="h-3.5 w-3.5" />
                                    Print
                                  </Button>
                                </Link>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "QUOTES" &&
              (quotes.length === 0 ? (
                <EmptyDocState label="Sales Quotes" onCreate={() => openNewDrawer("QUOTE")} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Quote #</th>
                        <th className="px-4 py-2.5">Customer</th>
                        <th className="px-4 py-2.5 text-right">Total</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {quotes.map((q) => (
                        <tr key={q.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {q.quoteNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{q.customer.name}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                            {formatCurrency(q.grandTotal ?? "0", organization.baseCurrencyCode)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={statusVariant(q.status)} dot>
                              {humanizeStatus(q.status)}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => convertQuoteToOrder(q)}
                              >
                                Convert to Order
                              </Button>
                              <Link href={`/print/quote/${q.id}`}>
                                <Button size="xs" variant="ghost">
                                  <Printer className="h-3.5 w-3.5" />
                                  Print
                                </Button>
                              </Link>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "ORDERS" &&
              (orders.length === 0 ? (
                <EmptyDocState label="Sales Orders" onCreate={() => openNewDrawer("ORDER")} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Order #</th>
                        <th className="px-4 py-2.5">Customer</th>
                        <th className="px-4 py-2.5 text-right">Total</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {orders.map((o) => (
                        <tr key={o.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {o.orderNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{o.customer.name}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                            {formatCurrency(o.grandTotal ?? "0", organization.baseCurrencyCode)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={statusVariant(o.status)} dot>
                              {humanizeStatus(o.status)}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => convertOrderToChallan(o)}
                              >
                                Create Challan
                              </Button>
                              <Button size="xs" onClick={() => convertOrderToInvoice(o)}>
                                Convert to Invoice
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "CHALLANS" &&
              (challans.length === 0 ? (
                <EmptyDocState label="Delivery Challans" onCreate={() => openNewDrawer("CHALLAN")} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Challan #</th>
                        <th className="px-4 py-2.5">Customer</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {challans.map((c) => (
                        <tr key={c.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {c.challanNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{c.customer.name}</td>
                          <td className="px-4 py-3">
                            <Badge variant={statusVariant(c.status)} dot>
                              {humanizeStatus(c.status)}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Link href={`/print/challan/${c.id}`}>
                              <Button size="xs" variant="ghost">
                                <Printer className="h-3.5 w-3.5" />
                                Print Challan
                              </Button>
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "CREDIT_NOTES" &&
              (creditNotes.length === 0 ? (
                <EmptyDocState label="Credit Notes" onCreate={() => openNewDrawer("CREDIT_NOTE")} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Credit Note #</th>
                        <th className="px-4 py-2.5">Customer</th>
                        <th className="px-4 py-2.5">Voucher</th>
                        <th className="px-4 py-2.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {creditNotes.map((cn) => (
                        <tr key={cn.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {cn.creditNoteNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{cn.customer.name}</td>
                          <td className="px-4 py-3 font-mono text-muted-foreground">
                            {cn.voucher?.voucherNumber ?? "—"}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                            {formatCurrency(cn.grandTotal ?? "0", organization.baseCurrencyCode)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            {tab === "PAYMENTS" &&
              (payments.length === 0 ? (
                <EmptyDocState label="Customer Payments" onCreate={() => openNewDrawer("INVOICE")} />
              ) : (
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5">Receipt #</th>
                        <th className="px-4 py-2.5">Customer</th>
                        <th className="px-4 py-2.5">Voucher</th>
                        <th className="px-4 py-2.5 text-right">Amount Received</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {payments.map((p) => (
                        <tr key={p.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-4 py-3 font-mono font-semibold text-foreground">
                            {p.receiptNumber}
                          </td>
                          <td className="px-4 py-3 font-medium text-foreground">{p.customer.name}</td>
                          <td className="px-4 py-3 font-mono text-muted-foreground">
                            {p.voucher?.voucherNumber ?? "—"}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatCurrency(p.amountReceived ?? "0", organization.baseCurrencyCode)}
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

      {/* Progressive Disclosure Drawer: Create Multi-Line O2C Document */}
      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={`Create ${DOC_KIND_LABEL[docKind]}`}
        description={`Quote → Order → Challan → Invoice → Credit Note (${regimeMeta.shortLabel})`}
        size="xl"
        footer={
          <div className="flex w-full items-center justify-between gap-4">
            <div className="text-xs text-muted-foreground">
              Estimated Total:{" "}
              <strong className="font-mono text-sm tabular-nums text-foreground">
                {formatCurrency(lineSummary.total, organization.baseCurrencyCode)}
              </strong>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="o2c-create-form" size="sm" disabled={submitting}>
                {submitting ? "Posting..." : `Create ${DOC_KIND_LABEL[docKind]}`}
              </Button>
            </div>
          </div>
        }
      >
        <form id="o2c-create-form" onSubmit={handleCreate} className="space-y-5">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Document Type" htmlFor="o2c-kind" required>
              <Select
                id="o2c-kind"
                value={docKind}
                onChange={(e) => setDocKind(e.target.value as DocKind)}
              >
                <option value="QUOTE">Sales Quote</option>
                <option value="ORDER">Sales Order</option>
                <option value="CHALLAN">Delivery Challan</option>
                <option value="INVOICE">Sales Invoice (Auto-Posts Sales Voucher)</option>
                <option value="CREDIT_NOTE">Credit Note / Sales Return</option>
              </Select>
            </Field>

            <Field label="Customer" htmlFor="o2c-customer" required>
              <Select
                id="o2c-customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {activeTaxRegime === "INDIA_GST" && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={isInterState}
                onChange={(e) => setIsInterState(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-primary"
              />
              <span>Inter-State Supply (Apply IGST instead of CGST + SGST)</span>
            </label>
          )}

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
                    {
                      description: "",
                      hsnSacCode: "",
                      quantity: "1",
                      unitPrice: "0",
                      taxRatePct: String(
                        regimeMeta.defaultRates.includes(18) ? 18 : regimeMeta.defaultRates[1] ?? 0
                      ),
                    },
                  ])
                }
              >
                <Plus className="h-3 w-3" />
                Add Line
              </Button>
            </div>

            <div className="hidden grid-cols-12 gap-2 border-b border-border pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground sm:grid">
              <div className="col-span-4">Description</div>
              <div className="col-span-2">{regimeMeta.itemCodeLabel}</div>
              <div className="col-span-1 text-right">Qty</div>
              <div className="col-span-2 text-right">Unit Price</div>
              <div className="col-span-2 text-right">Tax %</div>
              <div className="col-span-1" />
            </div>

            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 items-center gap-2 rounded-md border border-border/60 p-2.5 sm:grid-cols-12 sm:border-0 sm:p-0">
                <div className="space-y-1 sm:col-span-4 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    Description
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} Description`}
                    placeholder="Item or service description"
                    value={line.description}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, description: val } : row))
                      );
                    }}
                    required
                  />
                </div>
                <div className="space-y-1 sm:col-span-2 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    {regimeMeta.itemCodeLabel}
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} ${regimeMeta.itemCodeLabel}`}
                    placeholder="998314"
                    value={line.hsnSacCode ?? ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, hsnSacCode: val } : row))
                      );
                    }}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1 sm:col-span-1 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    Qty
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} Quantity`}
                    placeholder="1"
                    value={line.quantity}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                      );
                    }}
                    className="text-right font-mono tabular-nums"
                    required
                  />
                </div>
                <div className="space-y-1 sm:col-span-2 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    Unit Price
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} Unit Price`}
                    placeholder="0.00"
                    value={line.unitPrice}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, unitPrice: val } : row))
                      );
                    }}
                    className="text-right font-mono tabular-nums"
                    required
                  />
                </div>
                <div className="space-y-1 sm:col-span-2 sm:space-y-0">
                  <span className="block text-[11px] font-medium text-muted-foreground sm:hidden">
                    Tax %
                  </span>
                  <Input
                    aria-label={`Line ${idx + 1} Tax Rate`}
                    placeholder="18"
                    value={line.taxRatePct}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, taxRatePct: val } : row))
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

            <div className="rounded-lg border border-border bg-muted/25 p-3 text-xs space-y-1">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(lineSummary.subtotal, organization.baseCurrencyCode)}
                </span>
              </div>
              {docKind !== "CHALLAN" && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Estimated Tax</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(lineSummary.tax, organization.baseCurrencyCode)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-foreground">
                <span>Grand Total</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(lineSummary.total, organization.baseCurrencyCode)}
                </span>
              </div>
            </div>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
