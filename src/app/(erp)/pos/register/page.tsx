"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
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
  closingFloat: string | null;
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

interface PosCartLine {
  itemCode?: string;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
}

export default function PosRegisterPage() {
  const { activeTaxRegime } = useErp();
  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [invoices, setInvoices] = useState<PosInvoiceRow[]>([]);
  const [catalogItems, setCatalogItems] = useState<Array<{ id: string; sku: string; name: string; sellingPrice: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);

  const [terminalId, setTerminalId] = useState("");
  const [openingFloat, setOpeningFloat] = useState("5000");
  const [closingFloatInput, setClosingFloatInput] = useState("5000");

  const [newTermCode, setNewTermCode] = useState("");
  const [newTermName, setNewTermName] = useState("");

  const [cart, setCart] = useState<PosCartLine[]>([
    { description: "POS Retail Item", quantity: "1", unitPrice: "1000", taxRatePct: "18" },
  ]);
  const [cashTender, setCashTender] = useState("680");
  const [cardTender, setCardTender] = useState("0");
  const [upiTender, setUpiTender] = useState("500");
  const [walletTender, setWalletTender] = useState("0");
  const [bankTender, setBankTender] = useState("0");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [posRes, itemRes, accRes] = await Promise.all([
      fetch("/api/pos"),
      fetch("/api/wms/items"),
      fetch("/api/accounting/accounts"),
    ]);
    if (posRes.ok) {
      const data = await posRes.json();
      setTerminals(data.terminals ?? []);
      setShifts(data.shifts ?? []);
      setInvoices(data.invoices ?? []);
      if (!terminalId && data.terminals?.[0]) setTerminalId(data.terminals[0].id);
    }
    if (itemRes.ok) {
      const idata = await itemRes.json();
      setCatalogItems(idata.items ?? []);
    }
    if (accRes.ok) {
      const adata = await accRes.json();
      setAccounts(adata.accounts ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeShift = shifts.find((s) => s.status === "OPEN");
  const computedTotal = cart
    .reduce((acc, l) => {
      const lineSub = new Decimal(l.quantity || "0").times(l.unitPrice || "0");
      const lineTot = lineSub.times(new Decimal(1).plus(new Decimal(l.taxRatePct || "0").dividedBy(100)));
      return acc.plus(lineTot);
    }, new Decimal(0))
    .toDecimalPlaces(2)
    .toFixed(2);

  async function handleCreateTerminal(e: React.FormEvent) {
    e.preventDefault();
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
    if (res.ok) {
      setNewTermCode("");
      setNewTermName("");
      await load();
    }
  }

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
      body: JSON.stringify({ kind: "CLOSE_SHIFT", shiftId: activeShift.id, closingFloat: closingFloatInput }),
    });
    if (res.ok) await load();
  }

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!activeShift) return;
    setError(null);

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
        lines: cart,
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
          <h1 className="text-xl font-bold">Retail POS Register &amp; 5-Tender Checkout</h1>
          <p className="text-xs text-muted-foreground">
            Active Regime: {activeTaxRegime} • Posts instant POS double-entry vouchers
          </p>
        </div>
        {!activeShift ? (
          <div className="flex items-center gap-2">
            <Select className="w-48" value={terminalId} onChange={(e) => setTerminalId(e.target.value)}>
              {terminals.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
            <Input className="w-28" value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} />
            <Button onClick={handleOpenShift} disabled={!terminalId}>Open POS Shift</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Badge variant="success">Shift Open: {activeShift.terminal.name} (Float {activeShift.openingFloat})</Badge>
            <Input className="w-28 h-8 text-xs" value={closingFloatInput} onChange={(e) => setClosingFloatInput(e.target.value)} placeholder="Closing Cash" />
            <Button variant="outline" size="sm" onClick={handleCloseShift}>Close Shift</Button>
          </div>
        )}
      </div>

      {error && <div className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}

      <Card>
        <CardHeader><CardTitle>Add POS Terminal</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleCreateTerminal} className="grid gap-2 md:grid-cols-3 text-xs">
            <Input required placeholder="Terminal Code (POS-02)" value={newTermCode} onChange={(e) => setNewTermCode(e.target.value)} />
            <Input required placeholder="Terminal Name (Main Counter)" value={newTermName} onChange={(e) => setNewTermName(e.target.value)} />
            <Button type="submit" variant="outline">Create Terminal</Button>
          </form>
        </CardContent>
      </Card>

      {activeShift && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Quick SKU / Item Tiles</CardTitle>
              <CardDescription>Click any item to add to cart</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2 grid-cols-2 text-xs">
              {catalogItems.slice(0, 12).map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() =>
                    setCart((p) => [
                      ...p,
                      { itemCode: it.sku, description: it.name, quantity: "1", unitPrice: it.sellingPrice, taxRatePct: "18" },
                    ])
                  }
                  className="rounded border p-2 text-left hover:bg-accent"
                >
                  <div className="font-semibold truncate">{it.name}</div>
                  <div className="text-[11px] text-muted-foreground">{it.sku} • {it.sellingPrice}</div>
                </button>
              ))}
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Multi-Line Checkout (Grand Total: {computedTotal})</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={handleCheckout} className="space-y-3 text-xs">
                {cart.map((line, idx) => (
                  <div key={idx} className="grid gap-2 grid-cols-5 items-center">
                    <Input
                      value={line.description}
                      onChange={(e) => {
                        const n = [...cart];
                        n[idx].description = e.target.value;
                        setCart(n);
                      }}
                      className="col-span-2"
                      required
                    />
                    <Input
                      value={line.quantity}
                      onChange={(e) => {
                        const n = [...cart];
                        n[idx].quantity = e.target.value;
                        setCart(n);
                      }}
                    />
                    <Input
                      value={line.unitPrice}
                      onChange={(e) => {
                        const n = [...cart];
                        n[idx].unitPrice = e.target.value;
                        setCart(n);
                      }}
                    />
                    <Button type="button" size="sm" variant="ghost" disabled={cart.length <= 1} onClick={() => setCart((p) => p.filter((_, i) => i !== idx))}>
                      Remove
                    </Button>
                  </div>
                ))}

                <div className="grid gap-2 grid-cols-5 border-t pt-2">
                  <div><label>Cash</label><Input value={cashTender} onChange={(e) => setCashTender(e.target.value)} /></div>
                  <div><label>Card</label><Input value={cardTender} onChange={(e) => setCardTender(e.target.value)} /></div>
                  <div><label>UPI</label><Input value={upiTender} onChange={(e) => setUpiTender(e.target.value)} /></div>
                  <div><label>Wallet</label><Input value={walletTender} onChange={(e) => setWalletTender(e.target.value)} /></div>
                  <div><label>Bank Xfer</label><Input value={bankTender} onChange={(e) => setBankTender(e.target.value)} /></div>
                </div>
                <Button type="submit">Complete POS Sale &amp; Post Voucher</Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader><CardTitle>Recent POS Receipts</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {invoices.map((inv) => (
            <div key={inv.id} className="flex items-center justify-between rounded border p-2.5">
              <span>
                <strong>{inv.receiptNumber}</strong> • Total {inv.grandTotal} •{" "}
                {inv.payments.map((p) => `${p.method}:${p.amount}`).join(" + ")}
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-muted-foreground">Voucher: {inv.voucher?.voucherNumber ?? "—"}</span>
                <Link href={`/print/pos/${inv.id}`}><Button size="sm" variant="outline">Print Receipt</Button></Link>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
