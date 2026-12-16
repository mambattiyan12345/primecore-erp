"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function CompliancePage() {
  const [returnType, setReturnType] = useState("GSTR1");
  const [periodCode, setPeriodCode] = useState(() => new Date().toISOString().slice(0, 7));
  const [filings, setFilings] = useState<Array<{ id: string; returnType: string; periodCode: string; taxableTotal: string; taxTotal: string; payloadJson: unknown }>>([]);
  const [eInvoices, setEInvoices] = useState<Array<{ id: string; invoiceNumber: string; irnHash: string; ackNumber: string; payloadJson: unknown }>>([]);
  const [eWayBills, setEWayBills] = useState<Array<{ id: string; documentNumber: string; ewbNumber: string; vehicleNumber: string | null; distanceKm: number | null; payloadJson: unknown }>>([]);
  const [gstr2bIms, setGstr2bIms] = useState<Array<{ billId: string; billNumber: string; vendorName: string; vendorGstin: string; billDate: string; taxableAmount: string; itcAmount: string; gstr2bStatus: string; imsSuggestedAction: string }>>([]);
  const [imsActions, setImsActions] = useState<Record<string, string>>({});
  const [invoices, setInvoices] = useState<Array<{ id: string; invoiceNumber: string }>>([]);
  const [salesInvoiceId, setSalesInvoiceId] = useState("");
  const [vehicleNumber, setVehicleNumber] = useState("MH12AB1234");
  const [distanceKm, setDistanceKm] = useState("50");

  async function load(period = periodCode) {
    const [cRes, sRes] = await Promise.all([
      fetch(`/api/reports/compliance?periodCode=${encodeURIComponent(period)}`),
      fetch("/api/sales/documents"),
    ]);
    if (cRes.ok) {
      const cd = await cRes.json();
      setFilings(cd.filings ?? []);
      setEInvoices(cd.eInvoices ?? []);
      setEWayBills(cd.eWayBills ?? []);
      setGstr2bIms(cd.gstr2bIms ?? []);
    }
    if (sRes.ok) {
      const sd = await sRes.json();
      setInvoices(sd.invoices ?? []);
      if (!salesInvoiceId && sd.invoices?.[0]) setSalesInvoiceId(sd.invoices[0].id);
    }
  }

  useEffect(() => {
    load(periodCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodCode]);

  function downloadBlob(filename: string, content: string, type = "application/json;charset=utf-8;") {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleGenerateReturn(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/reports/compliance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnType, periodCode }),
    });
    await load(periodCode);
  }

  async function handleEInvoice(e: React.FormEvent) {
    e.preventDefault();
    if (!salesInvoiceId) return;
    await fetch("/api/reports/compliance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "E_INVOICE",
        salesInvoiceId,
        vehicleNumber,
        distanceKm: Number(distanceKm) || 50,
      }),
    });
    await load(periodCode);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Statutory Compliance (GSTR-1/2B/3B/9, IMS, E-Invoice/E-Way, FVU TDS, US & UK VAT)</h1>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Generate Period-Filtered Tax Return JSON / CSV</CardTitle>
            <CardDescription>Accepts YYYY-MM (e.g. 2026-12), FY2026-27, or ALL • Immutable taxSnapshotJson</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleGenerateReturn} className="grid gap-2 md:grid-cols-3">
              <Select value={returnType} onChange={(e) => setReturnType(e.target.value)}>
                <option value="GSTR1">India GSTR-1</option>
                <option value="GSTR3B">India GSTR-3B</option>
                <option value="GSTR9">India GSTR-9 (Annual)</option>
                <option value="INDIA_TDS">India TDS (Protean FVU 24Q)</option>
                <option value="US_SALES_TAX">US Sales Tax</option>
                <option value="US_1099_NEC">US 1099-NEC Contractors</option>
                <option value="UK_VAT_MTD">UK VAT MTD (Boxes 1–9)</option>
              </Select>
              <Input value={periodCode} onChange={(e) => setPeriodCode(e.target.value)} placeholder="2026-12 or FY2026-27" required />
              <Button type="submit">Generate Return</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Generate E-Invoice IRN & E-Way Bill JSON</CardTitle>
            <CardDescription>NIC IRP v1.1 schema + E-Way Vehicle & Distance dispatch</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleEInvoice} className="grid gap-2 md:grid-cols-4">
              <Select value={salesInvoiceId} onChange={(e) => setSalesInvoiceId(e.target.value)}>
                {invoices.map((i) => (
                  <option key={i.id} value={i.id}>{i.invoiceNumber}</option>
                ))}
              </Select>
              <Input value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="Vehicle #" />
              <Input value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} placeholder="Dist km" />
              <Button type="submit" disabled={!salesInvoiceId}>Generate IRN + EWB</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">GSTR-2B ITC Reconciliation & GSTN IMS Actions ({periodCode})</CardTitle>
          <CardDescription>Reconcile Purchase Bills against supplier GSTINs & mark IMS Accept / Pending / Reject</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto text-xs">
          {gstr2bIms.length === 0 ? (
            <p className="text-muted-foreground">No vendor bills recorded for {periodCode}.</p>
          ) : (
            <table className="w-full text-left">
              <thead className="border-b bg-muted/50">
                <tr>
                  <th className="p-2">Bill #</th>
                  <th className="p-2">Vendor</th>
                  <th className="p-2">GSTIN</th>
                  <th className="p-2">Taxable</th>
                  <th className="p-2">ITC</th>
                  <th className="p-2">2B Status</th>
                  <th className="p-2">IMS Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {gstr2bIms.map((row) => {
                  const action = imsActions[row.billId] ?? row.imsSuggestedAction;
                  return (
                    <tr key={row.billId}>
                      <td className="p-2 font-medium">{row.billNumber}</td>
                      <td className="p-2">{row.vendorName}</td>
                      <td className="p-2 font-mono">{row.vendorGstin}</td>
                      <td className="p-2">{row.taxableAmount}</td>
                      <td className="p-2">{row.itcAmount}</td>
                      <td className="p-2">
                        <Badge variant={row.gstr2bStatus === "MATCHED_IN_2B" ? "success" : "warning"}>
                          {row.gstr2bStatus}
                        </Badge>
                      </td>
                      <td className="p-2">
                        <Select
                          value={action}
                          onChange={(e) => setImsActions((prev) => ({ ...prev, [row.billId]: e.target.value }))}
                          className="h-7 w-28 text-xs"
                        >
                          <option value="ACCEPT">Accept</option>
                          <option value="PENDING">Pending</option>
                          <option value="REJECT">Reject</option>
                        </Select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <div className="space-y-3">
        {filings.map((f) => (
          <Card key={f.id}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{f.returnType} — Period {f.periodCode}</span>
                <div className="flex items-center gap-2">
                  <Badge variant="success">Taxable {f.taxableTotal} | Tax {f.taxTotal}</Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      downloadBlob(`${f.returnType}_${f.periodCode}.json`, JSON.stringify(f.payloadJson, null, 2))
                    }
                  >
                    Download JSON
                  </Button>
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <pre className="max-h-40 overflow-auto rounded bg-muted p-2 text-[11px]">
                {JSON.stringify(f.payloadJson, null, 2)}
              </pre>
            </CardContent>
          </Card>
        ))}

        <div className="grid gap-4 md:grid-cols-2">
          {eInvoices.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-sm">Generated E-Invoices (IRN)</CardTitle></CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                {eInvoices.map((ei) => (
                  <div key={ei.id} className="flex items-center justify-between border-b pb-1.5">
                    <span>
                      <strong>{ei.invoiceNumber}</strong> (Ack: {ei.ackNumber})<br />
                      <span className="font-mono text-[10px] text-muted-foreground">IRN: {ei.irnHash.slice(0, 28)}…</span>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => downloadBlob(`irn_${ei.invoiceNumber}.json`, JSON.stringify(ei.payloadJson, null, 2))}
                    >
                      JSON
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {eWayBills.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-sm">Generated E-Way Bills</CardTitle></CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                {eWayBills.map((ewb) => (
                  <div key={ewb.id} className="flex items-center justify-between border-b pb-1.5">
                    <span>
                      <strong>{ewb.ewbNumber}</strong> ({ewb.documentNumber})<br />
                      <span className="text-[11px] text-muted-foreground">
                        Vehicle: {ewb.vehicleNumber ?? "—"} | {ewb.distanceKm ?? 0} km
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => downloadBlob(`ewb_${ewb.ewbNumber}.json`, JSON.stringify(ewb.payloadJson, null, 2))}
                    >
                      JSON
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
