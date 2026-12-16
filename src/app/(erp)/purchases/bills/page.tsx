"use client";

import React, { useEffect, useState } from "react";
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
  vendor: { name: string };
}

interface GrnRow {
  id: string;
  grnNumber: string;
  purchaseOrderId: string | null;
  vendor: { name: string };
}

interface BillRow {
  id: string;
  billNumber: string;
  grandTotal: string;
  balanceDue: string;
  matchStatus: string;
  status: string;
  vendor: { name: string };
  purchaseOrder: { poNumber: string } | null;
  grn: { grnNumber: string } | null;
  voucher: { voucherNumber: string } | null;
}

export default function P2pBillsPage() {
  const { organization } = useErp();
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [pos, setPos] = useState<PoRow[]>([]);
  const [grns, setGrns] = useState<GrnRow[]>([]);
  const [bills, setBills] = useState<BillRow[]>([]);

  const [vendorId, setVendorId] = useState("");
  const [selectedPoId, setSelectedPoId] = useState("");
  const [selectedGrnId, setSelectedGrnId] = useState("");
  const [description, setDescription] = useState("Raw Steel Sheet 2mm");
  const [quantity, setQuantity] = useState("10");
  const [unitPrice, setUnitPrice] = useState("1500");
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [overrideVariance, setOverrideVariance] = useState(false);

  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [inputTaxAccountId, setInputTaxAccountId] = useState("");
  const [payableAccountId, setPayableAccountId] = useState("");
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
    }
    if (dRes.ok) {
      const dd = await dRes.json();
      setPos(dd.purchaseOrders ?? []);
      setGrns(dd.goodsReceipts ?? []);
      setBills(dd.vendorBills ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createStep(kind: "PO" | "GRN" | "BILL") {
    setError(null);
    const today = new Date().toISOString().slice(0, 10);
    let payload: Record<string, unknown> = {};

    if (kind === "PO") {
      payload = {
        kind: "PO",
        vendorId,
        orderDate: today,
        currencyCode: organization.baseCurrencyCode,
        exchangeRate: "1",
        lines: [{ description, quantity, unitPrice, taxRatePct }],
      };
    } else if (kind === "GRN") {
      payload = {
        kind: "GRN",
        purchaseOrderId: selectedPoId || undefined,
        vendorId,
        receiptDate: today,
        lines: [{ description, acceptedQty: quantity, unitCost: unitPrice }],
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
        lines: [{ description, quantity, unitPrice, taxRatePct }],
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Procure-to-Pay & 3-Way Match (PO ↔ GRN ↔ Vendor Bill)</h1>
        <p className="text-xs text-muted-foreground">
          Blocks quantity or price variances between Purchase Order, Goods Receipt Note, and Vendor Bill
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>3-Way Match Procurement Builder</CardTitle>
          <CardDescription>Create PO → Post GRN → Post Vendor Bill with automated match verification</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-6">
            <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.code} — {v.name}
                </option>
              ))}
            </Select>
            <Select value={selectedPoId} onChange={(e) => setSelectedPoId(e.target.value)}>
              <option value="">No PO Linked</option>
              {pos.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.poNumber} ({po.vendor.name})
                </option>
              ))}
            </Select>
            <Select value={selectedGrnId} onChange={(e) => setSelectedGrnId(e.target.value)}>
              <option value="">No GRN Linked</option>
              {grns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.grnNumber} ({g.vendor.name})
                </option>
              ))}
            </Select>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Item" />
            <Input value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="Qty" />
            <Input value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="Unit Price" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={overrideVariance}
                onChange={(e) => setOverrideVariance(e.target.checked)}
              />
              Allow Supervisor Override on 3-Way Match Variance
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => createStep("PO")}>
                1. Create PO
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => createStep("GRN")}>
                2. Receive GRN
              </Button>
              <Button type="button" size="sm" onClick={() => createStep("BILL")}>
                3. Post Vendor Bill (3-Way Match)
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Posted Vendor Bills & Match Audit</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/50">
                <tr>
                  <th className="p-2">Bill #</th>
                  <th className="p-2">Vendor</th>
                  <th className="p-2">PO / GRN</th>
                  <th className="p-2">3-Way Match</th>
                  <th className="p-2">Voucher #</th>
                  <th className="p-2">Grand Total</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {bills.map((b) => (
                  <tr key={b.id}>
                    <td className="p-2 font-medium">{b.billNumber}</td>
                    <td className="p-2">{b.vendor.name}</td>
                    <td className="p-2">
                      {b.purchaseOrder?.poNumber ?? "—"} / {b.grn?.grnNumber ?? "—"}
                    </td>
                    <td className="p-2">
                      <Badge variant={b.matchStatus === "MATCHED" ? "success" : "warning"}>
                        {b.matchStatus}
                      </Badge>
                    </td>
                    <td className="p-2 font-mono">{b.voucher?.voucherNumber ?? "—"}</td>
                    <td className="p-2">{b.grandTotal}</td>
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
