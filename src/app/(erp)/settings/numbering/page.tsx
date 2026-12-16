"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface SeriesRow {
  id: string;
  documentType: string;
  prefix: string;
  nextNumber: number;
  padding: number;
  fiscalYear: { code: string } | null;
}

export default function NumberingSettingsPage() {
  const [series, setSeries] = useState<SeriesRow[]>([]);
  const [documentType, setDocumentType] = useState("SALES_INVOICE");
  const [prefix, setPrefix] = useState("INV-");
  const [nextNumber, setNextNumber] = useState("1");
  const [padding, setPadding] = useState("5");

  async function load() {
    const res = await fetch("/api/settings/numbering");
    if (res.ok) {
      const d = await res.json();
      setSeries(d.series ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/settings/numbering", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentType, prefix, nextNumber, padding }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Multi-Transaction Numbering Series</h1>
      <Card>
        <CardHeader>
          <CardTitle>Configure Prefix, Sequence & Zero-Padding</CardTitle>
          <CardDescription>Tally & Zoho automatic document numbering rules</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="grid gap-3 md:grid-cols-5">
            <Select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
              <option value="SALES_INVOICE">SALES_INVOICE</option>
              <option value="SALES_QUOTE">SALES_QUOTE</option>
              <option value="SALES_ORDER">SALES_ORDER</option>
              <option value="PURCHASE_ORDER">PURCHASE_ORDER</option>
              <option value="VENDOR_BILL">VENDOR_BILL</option>
              <option value="VOUCHER_SALES">VOUCHER_SALES</option>
              <option value="VOUCHER_JOURNAL">VOUCHER_JOURNAL</option>
              <option value="VOUCHER_PAYMENT">VOUCHER_PAYMENT</option>
              <option value="VOUCHER_RECEIPT">VOUCHER_RECEIPT</option>
            </Select>
            <Input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Prefix" required />
            <Input value={nextNumber} onChange={(e) => setNextNumber(e.target.value)} placeholder="Next #" required />
            <Input value={padding} onChange={(e) => setPadding(e.target.value)} placeholder="Padding" required />
            <Button type="submit">Save Series</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Active Series ({series.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {series.map((s) => (
            <div key={s.id} className="flex justify-between rounded border px-3 py-2">
              <span className="font-semibold">{s.documentType}</span>
              <span className="font-mono">
                Preview: {s.prefix}
                {String(s.nextNumber).padStart(s.padding, "0")} (pad {s.padding})
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
