"use client";

import React, { useEffect, useState } from "react";
import Decimal from "decimal.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";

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
  terminal: Terminal;
}

interface PosInvoiceRow {
  id: string;
  receiptNumber: string;
  grandTotal: string;
  taxRegime: string;
  voucher: { voucherNumber: string } | null;
  payments: Array<{ method: string; amount: string }>;
}

export default function PosRegisterPage() {
  const { activeTaxRegime } = useErp();
  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [invoices, setInvoices] = useState<PosInvoiceRow[]>([]);

  const [terminalId, setTerminalId] = useState("");
  const [openingFloat, setOpeningFloat] = useState("5000");
  const [itemDesc, setItemDesc] = useState("POS Retail Item");
  const [qty, setQty] = useState("1");
  const [unitPrice, setUnitPrice] = useState("1000");
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [cashTender, setCashTender] = useState("680");
  const [upiTender, setUpiTender] = useState("500");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/pos");
    if (res.ok) {
      const data = await res.json();
      setTerminals(data.terminals ?? []);
      setShifts(data.shifts ?? []);
      setInvoices(data.invoices ?? []);
      if (!terminalId && data.terminals?.[0]) setTerminalId(data.terminals[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeShift = shifts.find((s) => s.status === "OPEN");
  const computedTotal = new Decimal(qty || "0")
    .times(unitPrice || "0")
    .times(new Decimal(1).plus(new Decimal(taxRatePct || "0").dividedBy(100)))
    .toDecimalPlaces(2)
    .toFixed(2);

  async function handleOpenShift() {
    setError(null);
    const res = await fetch("/api/pos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "OPEN_SHIFT", terminalId, openingFloat }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Failed to open shift");
    await load();
  }

  async function handleCloseShift() {
    if (!activeShift) return;
    const res = await fetch("/api/pos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "CLOSE_SHIFT", shiftId: activeShift.id, closingFloat: openingFloat }),
    });
    if (res.ok) await load();
  }

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!activeShift) return;
    setError(null);

    const payments = [];
    if (Number(cashTender) > 0) payments.push({ method: "CASH", amount: cashTender });
    if (Number(upiTender) > 0) payments.push({ method: "UPI", amount: upiTender });

    const res = await fetch("/api/pos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "CHECKOUT",
        terminalId: activeShift.terminalId,
        shiftId: activeShift.id,
        lines: [{ description: itemDesc, quantity: qty, unitPrice, taxRatePct }],
        payments,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Checkout failed");
      return;
    }
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Retail POS Register & Split-Tender Checkout</h1>
          <p className="text-xs text-muted-foreground">
            Active Regime: {activeTaxRegime} • Posts instant POS double-entry vouchers
          </p>
        </div>
        {!activeShift ? (
          <div className="flex items-center gap-2">
            <Select className="w-48" value={terminalId} onChange={(e) => setTerminalId(e.target.value)}>
              {terminals.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </Select>
            <Input className="w-28" value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} />
            <Button onClick={handleOpenShift}>Open POS Shift</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Badge variant="success">Shift Open: {activeShift.terminal.name}</Badge>
            <Button variant="outline" size="sm" onClick={handleCloseShift}>
              Close Shift
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      {activeShift && (
        <Card>
          <CardHeader>
            <CardTitle>Fast Checkout (Expected Grand Total: {computedTotal})</CardTitle>
            <CardDescription>Split tenders must equal Grand Total to post</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCheckout} className="grid gap-3 md:grid-cols-7">
              <Input value={itemDesc} onChange={(e) => setItemDesc(e.target.value)} placeholder="Item" required className="md:col-span-2" />
              <Input value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Qty" required />
              <Input value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="Price" required />
              <Input value={taxRatePct} onChange={(e) => setTaxRatePct(e.target.value)} placeholder="Tax %" required />
              <div className="flex gap-1">
                <Input value={cashTender} onChange={(e) => setCashTender(e.target.value)} placeholder="Cash" />
                <Input value={upiTender} onChange={(e) => setUpiTender(e.target.value)} placeholder="UPI" />
              </div>
              <Button type="submit">Complete Sale</Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent POS Receipts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {invoices.map((inv) => (
            <div key={inv.id} className="flex items-center justify-between rounded border p-2.5">
              <span>
                <strong>{inv.receiptNumber}</strong> • {inv.voucher?.voucherNumber ?? "—"} ({inv.taxRegime})
              </span>
              <span className="font-mono">
                Total: {inv.grandTotal} |{" "}
                {inv.payments.map((p) => `${p.method}:${p.amount}`).join(" + ")}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
