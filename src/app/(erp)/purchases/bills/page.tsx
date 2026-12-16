"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";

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
  invites: Array<{ id: string; vendorId: string; quotedTotal: string | null; score: string; status: string }>;
}

interface ReqRow {
  id: string;
  requisitionNumber: string;
  department: string | null;
  status: string;
  lines: Array<{ itemCode?: string | null; description: string; quantity: string; estimatedRate: string }>;
}

export default function P2pBillsPage() {
  const { organization } = useErp();
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [requisitions, setRequisitions] = useState<ReqRow[]>([]);
  const [rfqs, setRfqs] = useState<RfqRow[]>([]);
  const [pos, setPos] = useState<PoRow[]>([]);
  const [grns, setGrns] = useState<GrnRow[]>([]);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [debitNotes, setDebitNotes] = useState<Array<{ id: string; debitNoteNumber: string; grandTotal: string; vendor: { name: string } }>>([]);
  const [payments, setPayments] = useState<Array<{ id: string; paymentNumber: string; amountPaid: string; vendor: { name: string } }>>([]);

  const [tab, setTab] = useState<"BILLS" | "REQS" | "RFQS" | "POS" | "GRNS" | "DEBIT_NOTES" | "PAYMENTS">("BILLS");
  const [vendorId, setVendorId] = useState("");
  const [selectedPoId, setSelectedPoId] = useState("");
  const [selectedGrnId, setSelectedGrnId] = useState("");
  const [lines, setLines] = useState([
    { itemCode: "", description: "Raw Steel Sheet 2mm", quantity: "10", unitPrice: "1500", taxRatePct: "18" },
  ]);
  const [overrideVariance, setOverrideVariance] = useState(false);

  const [rfqTitle, setRfqTitle] = useState("Q1 Raw Material Sourcing RFQ");
  const [landedLabel, setLandedLabel] = useState("Inbound Freight & Customs");
  const [landedAmt, setLandedAmt] = useState("2500");

  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [inputTaxAccountId, setInputTaxAccountId] = useState("");
  const [payableAccountId, setPayableAccountId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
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
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createStep(kind: "REQUISITION" | "RFQ" | "PO" | "GRN" | "BILL" | "DEBIT_NOTE") {
    setError(null);
    const today = new Date().toISOString().slice(0, 10);
    let payload: Record<string, unknown> = {};

    if (kind === "REQUISITION") {
      payload = {
        kind: "REQUISITION",
        requiredDate: today,
        lines: lines.map((l) => ({
          itemCode: l.itemCode || null,
          description: l.description,
          quantity: l.quantity,
          estimatedCost: l.unitPrice,
        })),
      };
    } else if (kind === "RFQ") {
      payload = {
        kind: "RFQ",
        title: rfqTitle,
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
          description: l.description,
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
      setError(data.error ?? "P2P operation failed");
      return;
    }
    if (kind === "PO" && data.po) setSelectedPoId(data.po.id);
    if (kind === "GRN" && data.grn) setSelectedGrnId(data.grn.id);
    await load();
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
      body: JSON.stringify({ kind: "LANDED_COST", grnId, costLabel: landedLabel, amount: landedAmt }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Procure-to-Pay, Sourcing RFQ &amp; 3-Way Match</h1>
        <p className="text-xs text-muted-foreground">
          Requisitions → RFQs → Purchase Orders → GRNs (auto-stock IN + Landed Cost) → 3-Way Match Bills → Debit Notes → Vendor Payments
        </p>
      </div>

      {error && <div className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Create Multi-Line Procurement Document</CardTitle>
            <CardDescription>Select vendor, PO/GRN link, and lines</CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setLines((p) => [
                ...p,
                { itemCode: "", description: "Additional Material", quantity: "5", unitPrice: "1000", taxRatePct: "18" },
              ])
            }
          >
            + Add Line
          </Button>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="grid gap-2 md:grid-cols-4">
            <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}
            </Select>
            <Select value={selectedPoId} onChange={(e) => setSelectedPoId(e.target.value)}>
              <option value="">No Linked PO</option>
              {pos.map((po) => <option key={po.id} value={po.id}>{po.poNumber} ({po.grandTotal})</option>)}
            </Select>
            <Select value={selectedGrnId} onChange={(e) => setSelectedGrnId(e.target.value)}>
              <option value="">No Linked GRN</option>
              {grns.map((g) => <option key={g.id} value={g.id}>{g.grnNumber}</option>)}
            </Select>
            <Input value={rfqTitle} onChange={(e) => setRfqTitle(e.target.value)} placeholder="RFQ Title (if RFQ)" />
          </div>

          {lines.map((line, idx) => (
            <div key={idx} className="grid gap-2 md:grid-cols-6 items-center">
              <Input
                placeholder="SKU (optional)"
                value={line.itemCode}
                onChange={(e) => {
                  const n = [...lines];
                  n[idx].itemCode = e.target.value;
                  setLines(n);
                }}
              />
              <Input
                placeholder="Description"
                value={line.description}
                onChange={(e) => {
                  const n = [...lines];
                  n[idx].description = e.target.value;
                  setLines(n);
                }}
                className="md:col-span-2"
              />
              <Input
                placeholder="Qty"
                value={line.quantity}
                onChange={(e) => {
                  const n = [...lines];
                  n[idx].quantity = e.target.value;
                  setLines(n);
                }}
              />
              <Input
                placeholder="Unit Cost"
                value={line.unitPrice}
                onChange={(e) => {
                  const n = [...lines];
                  n[idx].unitPrice = e.target.value;
                  setLines(n);
                }}
              />
              <Button type="button" size="sm" variant="ghost" disabled={lines.length <= 1} onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}>
                Remove
              </Button>
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={overrideVariance} onChange={(e) => setOverrideVariance(e.target.checked)} />
              Override 3-Way Variance
            </label>
            <Button size="sm" variant="outline" onClick={() => createStep("REQUISITION")}>+ Requisition</Button>
            <Button size="sm" variant="outline" onClick={() => createStep("RFQ")}>+ Send RFQ</Button>
            <Button size="sm" variant="outline" onClick={() => createStep("PO")}>1. Create PO</Button>
            <Button size="sm" variant="outline" onClick={() => createStep("GRN")}>2. Record GRN</Button>
            <Button size="sm" onClick={() => createStep("BILL")}>3. Post Bill (3-Way)</Button>
            <Button size="sm" variant="destructive" onClick={() => createStep("DEBIT_NOTE")}>+ Debit Note</Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-1.5">
        {(["BILLS", "REQS", "RFQS", "POS", "GRNS", "DEBIT_NOTES", "PAYMENTS"] as const).map((t) => (
          <Button key={t} size="sm" variant={tab === t ? "default" : "outline"} onClick={() => setTab(t)}>
            {t.replace("_", " ")}
          </Button>
        ))}
      </div>

      {tab === "BILLS" && (
        <Card>
          <CardHeader><CardTitle>Vendor Bills &amp; 3-Way Match</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {bills.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
                <div>
                  <div className="font-semibold">{b.billNumber} — {b.vendor.name}</div>
                  <div className="text-muted-foreground">
                    Total {b.grandTotal} | Due {b.balanceDue} | PO {b.purchaseOrder?.poNumber ?? "—"} | GRN {b.grn?.grnNumber ?? "—"} | Voucher {b.voucher?.voucherNumber ?? "—"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={b.matchStatus === "MATCHED" ? "success" : "warning"}>{b.matchStatus}</Badge>
                  <Badge variant={b.status === "PAID" ? "success" : "outline"}>{b.status}</Badge>
                  {Number(b.balanceDue) > 0 && (
                    <Button size="sm" variant="outline" onClick={() => handlePayVendor(b)}>Pay Vendor</Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "REQS" && (
        <Card>
          <CardHeader><CardTitle>Purchase Requisitions ({requisitions.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {requisitions.map((r) => (
              <div key={r.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{r.requisitionNumber}</strong> ({r.department ?? "General"}) • {r.lines.length} lines</span>
                <Badge variant="outline">{r.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "RFQS" && (
        <Card>
          <CardHeader><CardTitle>Sourcing RFQs &amp; Vendor Bidding ({rfqs.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            {rfqs.map((r) => (
              <div key={r.id} className="rounded border p-3 space-y-2">
                <div className="flex justify-between font-semibold">
                  <span>{r.rfqNumber} — {r.title}</span>
                  <Badge variant="outline">{r.status}</Badge>
                </div>
                {r.invites.map((inv) => {
                  const vName = vendors.find((v) => v.id === inv.vendorId)?.name ?? inv.vendorId;
                  return (
                    <div key={inv.id} className="flex items-center justify-between rounded bg-muted/40 px-2 py-1">
                      <span>{vName} • Quote: {inv.quotedTotal ?? "Awaiting"} • Status: {inv.status}</span>
                      {r.status !== "AWARDED" && (
                        <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => handleAwardRfq(r.id, inv.vendorId)}>
                          Award PO
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "POS" && (
        <Card>
          <CardHeader><CardTitle>Purchase Orders ({pos.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {pos.map((po) => (
              <div key={po.id} className="flex items-center justify-between rounded border p-2.5">
                <span><strong>{po.poNumber}</strong> — {po.vendor.name} • {po.grandTotal} ({po.status})</span>
                <Link href={`/print/po/${po.id}`}><Button size="sm" variant="ghost">Print PO</Button></Link>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "GRNS" && (
        <Card>
          <CardHeader><CardTitle>Goods Receipt Notes &amp; Landed Costs ({grns.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="flex gap-2 pb-2">
              <Input value={landedLabel} onChange={(e) => setLandedLabel(e.target.value)} placeholder="Freight / Customs" className="w-52" />
              <Input value={landedAmt} onChange={(e) => setLandedAmt(e.target.value)} placeholder="Landed Cost" className="w-32" />
            </div>
            {grns.map((g) => (
              <div key={g.id} className="flex items-center justify-between rounded border p-2.5">
                <span><strong>{g.grnNumber}</strong> — {g.vendor.name} ({g.receiptDate.slice(0, 10)})</span>
                <Button size="sm" variant="outline" onClick={() => handleAddLandedCost(g.id)}>Allocate Landed Cost</Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "DEBIT_NOTES" && (
        <Card>
          <CardHeader><CardTitle>Debit Notes ({debitNotes.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {debitNotes.map((dn) => (
              <div key={dn.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{dn.debitNoteNumber}</strong> — {dn.vendor.name}</span>
                <span>{dn.grandTotal}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "PAYMENTS" && (
        <Card>
          <CardHeader><CardTitle>Vendor Payments ({payments.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {payments.map((p) => (
              <div key={p.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{p.paymentNumber}</strong> — {p.vendor.name}</span>
                <span>{p.amountPaid}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
