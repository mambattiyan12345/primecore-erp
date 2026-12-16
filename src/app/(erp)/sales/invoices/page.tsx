"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";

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

export default function O2cInvoicesPage() {
  const { activeTaxRegime, organization } = useErp();
  const [customers, setCustomers] = useState<PartyOption[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [quotes, setQuotes] = useState<SalesDocRow[]>([]);
  const [orders, setOrders] = useState<SalesDocRow[]>([]);
  const [challans, setChallans] = useState<SalesDocRow[]>([]);
  const [invoices, setInvoices] = useState<SalesDocRow[]>([]);
  const [creditNotes, setCreditNotes] = useState<SalesDocRow[]>([]);
  const [payments, setPayments] = useState<SalesDocRow[]>([]);

  const [tab, setTab] = useState<"INVOICES" | "QUOTES" | "ORDERS" | "CHALLANS" | "CREDIT_NOTES" | "PAYMENTS">("INVOICES");
  const [docKind, setDocKind] = useState<"INVOICE" | "ORDER" | "QUOTE" | "CHALLAN" | "CREDIT_NOTE">("INVOICE");
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<DocLine[]>([
    { description: "Enterprise ERP Implementation", hsnSacCode: "998314", quantity: "1", unitPrice: "50000", taxRatePct: "18" },
  ]);
  const [isInterState, setIsInterState] = useState(false);

  const [receivableAccountId, setReceivableAccountId] = useState("");
  const [revenueAccountId, setRevenueAccountId] = useState("");
  const [outputTaxAccountId, setOutputTaxAccountId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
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
      setAccounts(accs);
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
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
            lines: lines.map((l) => ({ itemCode: l.itemCode ?? null, description: l.description, quantity: l.quantity })),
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
      setError(data.error ?? "Failed to save O2C document");
      return;
    }
    await load();
  }

  async function convertQuoteToOrder(q: SalesDocRow) {
    const today = new Date().toISOString().slice(0, 10);
    await fetch("/api/sales/documents", {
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
    setTab("ORDERS");
    await load();
  }

  async function convertOrderToChallan(o: SalesDocRow) {
    const today = new Date().toISOString().slice(0, 10);
    await fetch("/api/sales/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "CHALLAN",
        customerId: o.customer.id,
        salesOrderId: o.id,
        dispatchDate: today,
        lines: (o.lines ?? []).map((l) => ({ itemCode: l.itemCode ?? null, description: l.description, quantity: l.quantity })),
      }),
    });
    setTab("CHALLANS");
    await load();
  }

  async function convertOrderToInvoice(o: SalesDocRow) {
    const today = new Date().toISOString().slice(0, 10);
    await fetch("/api/sales/documents", {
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Order-to-Cash (Quotes, Orders, Challans, Invoices, Credit Notes)</h1>
          <p className="text-xs text-muted-foreground">
            Active Regime: {activeTaxRegime} • Automatic SALES/CREDIT_NOTE/RECEIPT vouchers
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <Badge variant="outline">Quotes: {quotes.length}</Badge>
          <Badge variant="outline">Orders: {orders.length}</Badge>
          <Badge variant="outline">Challans: {challans.length}</Badge>
          <Badge variant="outline">Invoices: {invoices.length}</Badge>
          <Badge variant="outline">Credit Notes: {creditNotes.length}</Badge>
        </div>
      </div>

      {error && <div className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Create Multi-Line O2C Document</CardTitle>
            <CardDescription>Full Quote → Order → Challan → Invoice → Credit Note pipeline</CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setLines((p) => [
                ...p,
                { description: "Additional Service/Item", hsnSacCode: "998314", quantity: "1", unitPrice: "10000", taxRatePct: "18" },
              ])
            }
          >
            + Add Line
          </Button>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="space-y-3 text-xs">
            <div className="grid gap-2 md:grid-cols-4">
              <Select value={docKind} onChange={(e) => setDocKind(e.target.value as typeof docKind)}>
                <option value="QUOTE">Sales Quote</option>
                <option value="ORDER">Sales Order</option>
                <option value="CHALLAN">Delivery Challan</option>
                <option value="INVOICE">Sales Invoice (Posts SALES)</option>
                <option value="CREDIT_NOTE">Credit Note / Sales Return</option>
              </Select>
              <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
              </Select>
              {activeTaxRegime === "INDIA_GST" && (
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={isInterState} onChange={(e) => setIsInterState(e.target.checked)} />
                  Inter-State (IGST)
                </label>
              )}
              <Button type="submit">Create &amp; Post {docKind}</Button>
            </div>

            {lines.map((line, idx) => (
              <div key={idx} className="grid gap-2 md:grid-cols-6 items-center">
                <Input
                  placeholder="Description"
                  value={line.description}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx].description = e.target.value;
                    setLines(next);
                  }}
                  className="md:col-span-2"
                  required
                />
                <Input
                  placeholder="HSN/SAC"
                  value={line.hsnSacCode ?? ""}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx].hsnSacCode = e.target.value;
                    setLines(next);
                  }}
                />
                <Input
                  placeholder="Qty"
                  value={line.quantity}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx].quantity = e.target.value;
                    setLines(next);
                  }}
                  required
                />
                <Input
                  placeholder="Unit Price"
                  value={line.unitPrice}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx].unitPrice = e.target.value;
                    setLines(next);
                  }}
                  required
                />
                <div className="flex items-center gap-1">
                  <Input
                    placeholder="Tax %"
                    value={line.taxRatePct}
                    onChange={(e) => {
                      const next = [...lines];
                      next[idx].taxRatePct = e.target.value;
                      setLines(next);
                    }}
                  />
                  {lines.length > 1 && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}>
                      ×
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-1.5">
        {(["INVOICES", "QUOTES", "ORDERS", "CHALLANS", "CREDIT_NOTES", "PAYMENTS"] as const).map((t) => (
          <Button key={t} size="sm" variant={tab === t ? "default" : "outline"} onClick={() => setTab(t)}>
            {t.replace("_", " ")}
          </Button>
        ))}
      </div>

      {tab === "INVOICES" && (
        <Card>
          <CardHeader><CardTitle>Sales Invoices</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {invoices.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
                <div>
                  <div className="font-semibold">{inv.invoiceNumber} — {inv.customer.name}</div>
                  <div className="text-muted-foreground">
                    Total {inv.grandTotal} | Due {inv.balanceDue} | Voucher {inv.voucher?.voucherNumber ?? "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={inv.status === "PAID" ? "success" : "warning"}>{inv.status}</Badge>
                  {Number(inv.balanceDue) > 0 && (
                    <Button size="sm" variant="outline" onClick={() => handleCollectPayment(inv)}>
                      Receive Payment
                    </Button>
                  )}
                  <Link href={`/print/invoice/${inv.id}`}>
                    <Button size="sm" variant="ghost">Print</Button>
                  </Link>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "QUOTES" && (
        <Card>
          <CardHeader><CardTitle>Sales Quotes</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {quotes.map((q) => (
              <div key={q.id} className="flex items-center justify-between rounded border p-2.5">
                <span><strong>{q.quoteNumber}</strong> — {q.customer.name} • {q.grandTotal} ({q.status})</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => convertQuoteToOrder(q)}>Convert to Order</Button>
                  <Link href={`/print/quote/${q.id}`}><Button size="sm" variant="ghost">Print</Button></Link>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "ORDERS" && (
        <Card>
          <CardHeader><CardTitle>Sales Orders</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {orders.map((o) => (
              <div key={o.id} className="flex items-center justify-between rounded border p-2.5">
                <span><strong>{o.orderNumber}</strong> — {o.customer.name} • {o.grandTotal} ({o.status})</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => convertOrderToChallan(o)}>Create Challan</Button>
                  <Button size="sm" onClick={() => convertOrderToInvoice(o)}>Convert to Invoice</Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "CHALLANS" && (
        <Card>
          <CardHeader><CardTitle>Delivery Challans</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {challans.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded border p-2.5">
                <span><strong>{c.challanNumber}</strong> — {c.customer.name} ({c.status})</span>
                <Link href={`/print/challan/${c.id}`}><Button size="sm" variant="ghost">Print Challan</Button></Link>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "CREDIT_NOTES" && (
        <Card>
          <CardHeader><CardTitle>Credit Notes &amp; Sales Returns</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {creditNotes.map((cn) => (
              <div key={cn.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{cn.creditNoteNumber}</strong> — {cn.customer.name} • {cn.grandTotal}</span>
                <span className="font-mono">Voucher: {cn.voucher?.voucherNumber ?? "—"}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "PAYMENTS" && (
        <Card>
          <CardHeader><CardTitle>Customer Payments Received</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {payments.map((p) => (
              <div key={p.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{p.receiptNumber}</strong> — {p.customer.name} • {p.amountReceived}</span>
                <span className="font-mono">Voucher: {p.voucher?.voucherNumber ?? "—"}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Keep accounts reference active for hidden select validation */}
      {accounts.length === 0 && <div className="text-xs text-muted-foreground">Loading ledgers...</div>}
    </div>
  );
}
