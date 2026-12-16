"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";

export default function DocParserPage() {
  const { organization } = useErp();
  const [rawText, setRawText] = useState(
    "Bharat Industrial Components\nGSTIN: 29AAACB2222C1Z8\nInvoice No: BILL-9012\nDate: 2026-12-16\nTax: 1800.00\nGrand Total: 11800.00"
  );
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [vendors, setVendors] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);

  const [vendorId, setVendorId] = useState("");
  const [docRef, setDocRef] = useState("BILL-9012");
  const [docDate, setDocDate] = useState(new Date().toISOString().slice(0, 10));
  const [subtotal, setSubtotal] = useState("10000.00");
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [modeBadge, setModeBadge] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/sales/parties?type=VENDOR").then((r) => r.json()),
      fetch("/api/accounting/accounts").then((r) => r.json()),
    ]).then(([vd, ad]) => {
      setVendors(vd.parties ?? []);
      if (vd.parties?.[0]) setVendorId(vd.parties[0].id);
      setAccounts(ad.accounts ?? []);
    });
  }, []);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    if (file.type.startsWith("image/") || file.type === "application/pdf") {
      setPreviewUrl(URL.createObjectURL(file));
    } else {
      setPreviewUrl(null);
      setRawText(await file.text());
    }
  }

  async function handleExtract() {
    setStatusMsg(null);
    const res = await fetch("/api/intelligence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "DOC_PARSE", rawText }),
    });
    if (res.ok) {
      const data = await res.json();
      const p = data.parsed;
      setModeBadge(p.mode);
      if (p.documentNumber) setDocRef(p.documentNumber);
      if (p.documentDate) setDocDate(p.documentDate);
      if (p.subtotal) setSubtotal(p.subtotal);
      setStatusMsg(`Extracted via ${p.mode} (100% free fallback when GEMINI_API_KEY is unset).`);
    }
  }

  async function handlePostBill(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    const expAcc = accounts.find((a) => a.code === "5000")?.id ?? accounts[0]?.id;
    const inTaxAcc = accounts.find((a) => a.code === "1200")?.id ?? accounts[0]?.id;
    const apAcc = accounts.find((a) => a.code === "2000")?.id ?? accounts[0]?.id;

    const res = await fetch("/api/purchases/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "BILL",
        vendorId,
        vendorInvoiceRef: docRef,
        billDate: docDate,
        dueDate: docDate,
        currencyCode: organization.baseCurrencyCode,
        exchangeRate: "1",
        expenseAccountId: expAcc,
        inputTaxAccountId: inTaxAcc,
        payableAccountId: apAcc,
        lines: [{ description: `Scanned Bill ${docRef}`, quantity: "1", unitPrice: subtotal, taxRatePct }],
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMsg(`Posted Vendor Bill ${data.bill.billNumber} (${data.bill.voucher?.voucherNumber ?? ""})`);
    } else {
      setStatusMsg(data.error ?? "Failed to save Vendor Bill");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Smart Docs — Split-Screen Scanner & Manual Entry</h1>
          <p className="text-xs text-muted-foreground">
            Optional BYOK GEMINI_API_KEY scanner with 100% free deterministic regex + side-by-side manual fallback
          </p>
        </div>
        {modeBadge && <Badge variant="success">Parser Mode: {modeBadge}</Badge>}
      </div>

      {statusMsg && <div className="rounded-md border bg-card p-3 text-xs">{statusMsg}</div>}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Document Preview / Raw OCR Text</CardTitle>
            <CardDescription>Runs strictly in memory (Vercel serverless-safe)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" onChange={handleFileChange} className="text-xs" />
            {fileName && <div className="text-xs text-muted-foreground">Loaded: {fileName}</div>}
            {previewUrl && (
              <iframe src={previewUrl} title="Document Preview" className="h-56 w-full rounded border" />
            )}
            <textarea
              rows={6}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              className="w-full rounded-md border bg-background p-2 font-mono text-xs"
            />
            <Button type="button" variant="outline" onClick={handleExtract}>
              Extract Fields (BYOK AI / Free Fallback)
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Side-by-Side Vendor Bill Entry</CardTitle>
            <CardDescription>Verify extracted fields and post balanced PURCHASE voucher</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePostBill} className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Vendor</label>
                <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Vendor Invoice #</label>
                <Input value={docRef} onChange={(e) => setDocRef(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Bill Date</label>
                <Input type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} required />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Taxable Subtotal</label>
                  <Input value={subtotal} onChange={(e) => setSubtotal(e.target.value)} required />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Tax Rate %</label>
                  <Input value={taxRatePct} onChange={(e) => setTaxRatePct(e.target.value)} required />
                </div>
              </div>
              <Button type="submit" className="w-full">
                Create & Post Vendor Bill
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
