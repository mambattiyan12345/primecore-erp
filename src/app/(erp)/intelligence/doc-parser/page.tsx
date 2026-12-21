"use client";

import React, { useEffect, useState } from "react";
import { FileScan, Sparkles, Upload } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import { humanizeEnum } from "@/lib/ui/formatters";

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
  const [isError, setIsError] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [posting, setPosting] = useState(false);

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
    setIsError(false);
    setExtracting(true);
    try {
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
        setStatusMsg(
          `Extracted fields via ${humanizeEnum(p.mode)} (deterministic regex fallback when no AI key is configured).`
        );
      } else {
        setIsError(true);
        setStatusMsg("Failed to parse document text.");
      }
    } finally {
      setExtracting(false);
    }
  }

  async function handlePostBill(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setIsError(false);
    setPosting(true);
    try {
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
          lines: [
            { description: `Scanned Bill ${docRef}`, quantity: "1", unitPrice: subtotal, taxRatePct },
          ],
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setStatusMsg(
          `Posted vendor bill ${data.bill.billNumber} (${data.bill.voucher?.voucherNumber ?? ""}).`
        );
      } else {
        setIsError(true);
        setStatusMsg(data.error ?? "Failed to save Vendor Bill");
      }
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Smart Document Parser"
        description="Split-screen invoice scanner with optional BYOK AI extraction and free deterministic regex fallback."
        badge={
          modeBadge ? (
            <Badge variant="success" dot>
              Mode: {humanizeEnum(modeBadge)}
            </Badge>
          ) : null
        }
        actions={
          <Button type="button" size="sm" variant="outline" onClick={handleExtract} disabled={extracting}>
            <Sparkles className="h-3.5 w-3.5" />
            {extracting ? "Extracting..." : "Extract Fields"}
          </Button>
        }
      />

      {statusMsg && (
        <div
          role={isError ? "alert" : "status"}
          className={
            isError
              ? "rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              : "rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileScan className="h-4 w-4 text-muted-foreground" />
              Document Preview &amp; OCR Text
            </CardTitle>
            <CardDescription>Processes files strictly in memory (serverless-safe)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label="Upload PDF, Image, or Text File" htmlFor="parser-file">
              <label
                htmlFor="parser-file"
                className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{fileName ?? "Choose .pdf, .png, .jpg, or .txt"}</span>
                <input
                  id="parser-file"
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.txt"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            </Field>

            {previewUrl && (
              <iframe
                src={previewUrl}
                title="Document Preview"
                className="h-56 w-full rounded-md border border-border"
              />
            )}

            <Field label="Raw OCR / Invoice Text" htmlFor="parser-raw">
              <Textarea
                id="parser-raw"
                rows={7}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                className="font-mono text-xs"
              />
            </Field>

            <Button type="button" variant="outline" size="sm" onClick={handleExtract} disabled={extracting}>
              <Sparkles className="h-3.5 w-3.5" />
              {extracting ? "Extracting..." : "Extract Fields (AI / Free Fallback)"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Side-by-Side Vendor Bill Entry</CardTitle>
            <CardDescription>Verify extracted fields and post a balanced PURCHASE voucher</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePostBill} className="space-y-4">
              <Field label="Vendor" htmlFor="bill-vendor" required>
                <Select
                  id="bill-vendor"
                  value={vendorId}
                  onChange={(e) => setVendorId(e.target.value)}
                >
                  {vendors.length === 0 && <option value="">No vendors found</option>}
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="Vendor Invoice #" htmlFor="bill-ref" required>
                <Input
                  id="bill-ref"
                  value={docRef}
                  onChange={(e) => setDocRef(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>

              <Field label="Bill Date" htmlFor="bill-date" required>
                <Input
                  id="bill-date"
                  type="date"
                  value={docDate}
                  onChange={(e) => setDocDate(e.target.value)}
                  required
                />
              </Field>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label={`Taxable Subtotal (${organization.baseCurrencyCode})`}
                  htmlFor="bill-subtotal"
                  required
                >
                  <Input
                    id="bill-subtotal"
                    value={subtotal}
                    onChange={(e) => setSubtotal(e.target.value)}
                    className="text-right font-mono tabular-nums"
                    required
                  />
                </Field>
                <Field label="Tax Rate (%)" htmlFor="bill-tax" required>
                  <Input
                    id="bill-tax"
                    value={taxRatePct}
                    onChange={(e) => setTaxRatePct(e.target.value)}
                    className="text-right font-mono tabular-nums"
                    required
                  />
                </Field>
              </div>

              <Button type="submit" className="w-full" disabled={posting || !vendorId}>
                {posting ? "Posting Bill..." : "Create & Post Vendor Bill"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
