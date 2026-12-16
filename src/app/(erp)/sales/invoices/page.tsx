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
  isBankOrCash: boolean;
}

interface SalesInvoiceRow {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  grandTotal: string;
  balanceDue: string;
  status: string;
  taxRegime: string;
  customer: { name: string };
  voucher: { voucherNumber: string } | null;
}

export default function O2cInvoicesPage() {
  const { activeTaxRegime, organization } = useErp();
  const [customers, setCustomers] = useState<PartyOption[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [invoices, setInvoices] = useState<SalesInvoiceRow[]>([]);
  const [quotesCount, setQuotesCount] = useState(0);
  const [ordersCount, setOrdersCount] = useState(0);

  const [docKind, setDocKind] = useState<"INVOICE" | "ORDER" | "QUOTE">("INVOICE");
  const [customerId, setCustomerId] = useState("");
  const [description, setDescription] = useState("Enterprise Software License");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("50000");
  const [taxRatePct, setTaxRatePct] = useState("18");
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
      setInvoices(dd.invoices ?? []);
      setQuotesCount((dd.quotes ?? []).length);
      setOrdersCount((dd.orders ?? []).length);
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
            lines: [{ description, quantity, unitPrice, taxRatePct }],
          }
        : docKind === "ORDER"
        ? {
            kind: "ORDER",
            customerId,
            orderDate: today,
            currencyCode: organization.baseCurrencyCode,
            exchangeRate: "1",
            isInterState,
            lines: [{ description, quantity, unitPrice, taxRatePct }],
          }
        : {
            kind: "QUOTE",
            customerId,
            quoteDate: today,
            currencyCode: organization.baseCurrencyCode,
            exchangeRate: "1",
            isInterState,
            lines: [{ description, quantity, unitPrice, taxRatePct }],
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

  async function handleCollectPayment(inv: SalesInvoiceRow) {
    setError(null);
    const res = await fetch("/api/sales/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "PAYMENT",
        customerId: customers[0]?.id,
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
          <h1 className="text-xl font-bold">Order-to-Cash (Quotes, Orders, Invoices & Receipts)</h1>
          <p className="text-xs text-muted-foreground">
            Quotes: {quotesCount} • Orders: {ordersCount} • Invoices freeze {activeTaxRegime} snapshot & post SALES vouchers
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Create O2C Document</CardTitle>
          <CardDescription>Posts balanced double-entry Voucher immediately for Invoices</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-6">
            <Select value={docKind} onChange={(e) => setDocKind(e.target.value as "INVOICE" | "ORDER" | "QUOTE")}>
              <option value="INVOICE">Sales Invoice</option>
              <option value="ORDER">Sales Order</option>
              <option value="QUOTE">Sales Quote</option>
            </Select>
            <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </Select>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Item / Service" required />
            <Input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Qty" required />
            <Input value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="Unit Price" required />
            <div className="flex gap-2">
              <Input value={taxRatePct} onChange={(e) => setTaxRatePct(e.target.value)} placeholder="Tax %" />
              <Button type="submit">Create</Button>
            </div>
          </form>
          {activeTaxRegime === "INDIA_GST" && (
            <label className="mt-2 flex items-center gap-2 text-xs">
              <input type="checkbox" checked={isInterState} onChange={(e) => setIsInterState(e.target.checked)} />
              Inter-State Supply (IGST)
            </label>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Posted Sales Invoices</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/50">
                <tr>
                  <th className="p-2">Invoice #</th>
                  <th className="p-2">Customer</th>
                  <th className="p-2">Voucher #</th>
                  <th className="p-2">Regime</th>
                  <th className="p-2">Grand Total</th>
                  <th className="p-2">Balance Due</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="p-2 font-medium">{inv.invoiceNumber}</td>
                    <td className="p-2">{inv.customer.name}</td>
                    <td className="p-2 font-mono">{inv.voucher?.voucherNumber ?? "—"}</td>
                    <td className="p-2">{inv.taxRegime}</td>
                    <td className="p-2">{inv.grandTotal}</td>
                    <td className="p-2">{inv.balanceDue}</td>
                    <td className="p-2">
                      <Badge variant={inv.status === "PAID" ? "success" : "warning"}>{inv.status}</Badge>
                    </td>
                    <td className="p-2 flex gap-2">
                      {Number(inv.balanceDue) > 0 && accounts.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => handleCollectPayment(inv)}>
                          Record Receipt
                        </Button>
                      )}
                      <Link
                        href={`/print/invoice/${inv.id}`}
                        target="_blank"
                        className="inline-flex items-center text-primary hover:underline"
                      >
                        Print
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
