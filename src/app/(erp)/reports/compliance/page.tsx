"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function CompliancePage() {
  const [returnType, setReturnType] = useState("GSTR1");
  const [periodCode, setPeriodCode] = useState("2026-12");
  const [filings, setFilings] = useState<Array<{ id: string; returnType: string; periodCode: string; taxableTotal: string; taxTotal: string; payloadJson: unknown }>>([]);
  const [eInvoices, setEInvoices] = useState<Array<{ id: string; invoiceNumber: string; irnHash: string; ackNumber: string }>>([]);
  const [invoices, setInvoices] = useState<Array<{ id: string; invoiceNumber: string }>>([]);
  const [salesInvoiceId, setSalesInvoiceId] = useState("");

  async function load() {
    const [cRes, sRes] = await Promise.all([
      fetch("/api/reports/compliance"),
      fetch("/api/sales/documents"),
    ]);
    if (cRes.ok) {
      const cd = await cRes.json();
      setFilings(cd.filings ?? []);
      setEInvoices(cd.eInvoices ?? []);
    }
    if (sRes.ok) {
      const sd = await sRes.json();
      setInvoices(sd.invoices ?? []);
      if (!salesInvoiceId && sd.invoices?.[0]) setSalesInvoiceId(sd.invoices[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleGenerateReturn(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/reports/compliance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnType, periodCode }),
    });
    await load();
  }

  async function handleEInvoice() {
    if (!salesInvoiceId) return;
    await fetch("/api/reports/compliance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "E_INVOICE", salesInvoiceId }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Statutory Compliance (GSTR-1/3B/9, E-Invoice/E-Way, US & UK VAT)</h1>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Generate Tax Return JSON</CardTitle>
            <CardDescription>Aggregates immutable taxSnapshotJson from posted documents</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleGenerateReturn} className="grid gap-2 md:grid-cols-3">
              <Select value={returnType} onChange={(e) => setReturnType(e.target.value)}>
                <option value="GSTR1">India GSTR-1</option>
                <option value="GSTR3B">India GSTR-3B</option>
                <option value="GSTR9">India GSTR-9 (Annual)</option>
                <option value="INDIA_TDS">India TDS Summary (192/194C/194J)</option>
                <option value="US_SALES_TAX">US Sales Tax</option>
                <option value="US_1099_NEC">US 1099-NEC Contractors</option>
                <option value="UK_VAT_MTD">UK VAT MTD (Boxes 1–9)</option>
              </Select>
              <Input value={periodCode} onChange={(e) => setPeriodCode(e.target.value)} required />
              <Button type="submit">Generate Return</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Generate E-Invoice IRN & E-Way Bill JSON</CardTitle>
            <CardDescription>NIC IRP v1.1 schema payload</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Select value={salesInvoiceId} onChange={(e) => setSalesInvoiceId(e.target.value)}>
              {invoices.map((i) => (
                <option key={i.id} value={i.id}>{i.invoiceNumber}</option>
              ))}
            </Select>
            <Button onClick={handleEInvoice} disabled={!salesInvoiceId}>Generate IRN + EWB</Button>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-3">
        {filings.map((f) => (
          <Card key={f.id}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-sm">
                <span>{f.returnType} — Period {f.periodCode}</span>
                <Badge variant="success">Taxable {f.taxableTotal} | Tax {f.taxTotal}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <pre className="max-h-40 overflow-auto rounded bg-muted p-2 text-[11px]">
                {JSON.stringify(f.payloadJson, null, 2)}
              </pre>
            </CardContent>
          </Card>
        ))}

        {eInvoices.length > 0 && (
          <Card>
            <CardHeader><CardTitle className="text-sm">Generated E-Invoices</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-xs">
              {eInvoices.map((ei) => (
                <div key={ei.id} className="flex justify-between border-b pb-1">
                  <span>{ei.invoiceNumber} (Ack: {ei.ackNumber})</span>
                  <span className="font-mono text-[10px]">IRN: {ei.irnHash.slice(0, 24)}…</span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
