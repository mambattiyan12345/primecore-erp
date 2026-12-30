"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, FileCheck2, FileJson, Receipt, ShieldCheck, Truck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface Gstr2bRow {
  billId: string;
  billNumber: string;
  vendorInvoiceRef?: string;
  vendorName: string;
  vendorGstin: string;
  billDate: string;
  taxableAmount: string;
  itcAmount: string;
  gstr2bStatus: string;
  imsSuggestedAction: string;
  imsAction?: string | null;
}

export default function CompliancePage() {
  const { organization } = useErp();
  const currency = organization.baseCurrencyCode;

  const [returnType, setReturnType] = useState("GSTR1");
  const [periodCode, setPeriodCode] = useState(() => new Date().toISOString().slice(0, 7));
  const [filings, setFilings] = useState<
    Array<{
      id: string;
      returnType: string;
      periodCode: string;
      taxableTotal: string;
      taxTotal: string;
      payloadJson: unknown;
    }>
  >([]);
  const [eInvoices, setEInvoices] = useState<
    Array<{
      id: string;
      invoiceNumber: string;
      irnHash: string;
      ackNumber: string;
      payloadJson: unknown;
    }>
  >([]);
  const [eWayBills, setEWayBills] = useState<
    Array<{
      id: string;
      documentNumber: string;
      ewbNumber: string;
      vehicleNumber: string | null;
      distanceKm: number | null;
      payloadJson: unknown;
    }>
  >([]);
  const [gstr2bIms, setGstr2bIms] = useState<Gstr2bRow[]>([]);
  const [imsActions, setImsActions] = useState<Record<string, string>>({});
  const [savingImsId, setSavingImsId] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<Array<{ id: string; invoiceNumber: string }>>([]);
  const [salesInvoiceId, setSalesInvoiceId] = useState("");
  const [vehicleNumber, setVehicleNumber] = useState("MH12AB1234");
  const [distanceKm, setDistanceKm] = useState("50");

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [eInvOpen, setEInvOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(period = periodCode) {
    setLoading(true);
    try {
      const [cRes, sRes] = await Promise.all([
        fetch(`/api/reports/compliance?periodCode=${encodeURIComponent(period)}`),
        fetch("/api/sales/documents"),
      ]);
      if (cRes.ok) {
        const cd = await cRes.json();
        setFilings(cd.filings ?? []);
        setEInvoices(cd.eInvoices ?? []);
        setEWayBills(cd.eWayBills ?? []);
        const rows: Gstr2bRow[] = cd.gstr2bIms ?? [];
        setGstr2bIms(rows);
        const persisted: Record<string, string> = {};
        for (const r of rows) {
          if (r.imsAction) persisted[r.billId] = r.imsAction;
        }
        setImsActions(persisted);
      }
      if (sRes.ok) {
        const sd = await sRes.json();
        setInvoices(sd.invoices ?? []);
        if (!salesInvoiceId && sd.invoices?.[0]) setSalesInvoiceId(sd.invoices[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(periodCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodCode]);

  function downloadBlob(
    filename: string,
    content: string,
    type = "application/json;charset=utf-8;"
  ) {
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
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/reports/compliance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnType, periodCode }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to generate tax return");
        return;
      }
      setMessage(`Generated ${humanizeEnum(returnType)} return for ${periodCode}.`);
      setReturnOpen(false);
      await load(periodCode);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEInvoice(e: React.FormEvent) {
    e.preventDefault();
    if (!salesInvoiceId) return;
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/reports/compliance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "E_INVOICE",
          salesInvoiceId,
          vehicleNumber,
          distanceKm: Number(distanceKm) || 50,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to generate E-Invoice / E-Way Bill");
        return;
      }
      setMessage("Generated E-Invoice IRN and E-Way Bill JSON.");
      setEInvOpen(false);
      await load(periodCode);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleImsActionChange(billId: string, billNumber: string, nextAction: string) {
    const prevAction = imsActions[billId];
    setImsActions((prev) => ({ ...prev, [billId]: nextAction }));
    setSavingImsId(billId);
    setError(null);
    try {
      const res = await fetch("/api/reports/compliance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billId, imsAction: nextAction }),
      });
      const data = await res.json();
      if (!res.ok) {
        setImsActions((prev) => {
          const copy = { ...prev };
          if (prevAction) copy[billId] = prevAction;
          else delete copy[billId];
          return copy;
        });
        setError(data.error ?? `Failed to save IMS action for ${billNumber}`);
        return;
      }
      setMessage(`Saved IMS action (${humanizeEnum(nextAction)}) for ${billNumber} with MCA EditLog.`);
    } catch {
      setError("Network error while saving IMS action.");
    } finally {
      setSavingImsId(null);
    }
  }

  function handleExportImsJson() {
    const payload = {
      schema: "GSTN_IMS_ACTIONS_V1",
      organization: organization.name,
      periodCode,
      generatedAt: new Date().toISOString(),
      invoices: gstr2bIms.map((r) => ({
        billId: r.billId,
        billNumber: r.billNumber,
        supplierInvoiceRef: r.vendorInvoiceRef ?? r.billNumber,
        supplierName: r.vendorName,
        supplierGstin: r.vendorGstin,
        invoiceDate: r.billDate,
        taxableValue: r.taxableAmount,
        eligibleItc: r.itcAmount,
        gstr2bStatus: r.gstr2bStatus,
        imsAction: imsActions[r.billId] ?? r.imsAction ?? r.imsSuggestedAction,
      })),
    };
    downloadBlob(`gstn_ims_actions_${periodCode}.json`, JSON.stringify(payload, null, 2));
  }

  const totalItc = useMemo(
    () => gstr2bIms.reduce((sum, r) => sum + (Number(r.itcAmount) || 0), 0),
    [gstr2bIms]
  );

  const gstr2bColumns: ColumnDef<Gstr2bRow>[] = [
    {
      accessorKey: "billNumber",
      header: "Bill #",
      cell: ({ row }) => (
        <div>
          <div className="font-mono text-xs font-medium text-foreground">
            {row.original.billNumber}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {formatDateShort(row.original.billDate)}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "vendorName",
      header: "Vendor",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.vendorName}</span>,
    },
    {
      accessorKey: "vendorGstin",
      header: "Tax ID / GSTIN",
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.original.vendorGstin}
        </span>
      ),
    },
    {
      accessorKey: "taxableAmount",
      header: "Taxable",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.taxableAmount) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.taxableAmount, currency)}
        </span>
      ),
    },
    {
      accessorKey: "itcAmount",
      header: "ITC",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.itcAmount) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatCurrency(row.original.itcAmount, currency)}
        </span>
      ),
    },
    {
      accessorKey: "gstr2bStatus",
      header: "2B Status",
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.gstr2bStatus === "MATCHED_IN_2B"
              ? "success"
              : statusBadgeVariant(row.original.gstr2bStatus)
          }
          dot
        >
          {humanizeEnum(row.original.gstr2bStatus)}
        </Badge>
      ),
    },
    {
      id: "imsAction",
      header: "IMS Action",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => {
        const action =
          imsActions[row.original.billId] ??
          row.original.imsAction ??
          row.original.imsSuggestedAction;
        return (
          <Select
            aria-label={`IMS action for ${row.original.billNumber}`}
            value={action}
            disabled={savingImsId === row.original.billId}
            onChange={(e) =>
              handleImsActionChange(row.original.billId, row.original.billNumber, e.target.value)
            }
            className="ml-auto h-7 w-28 text-xs"
          >
            <option value="ACCEPT">Accept</option>
            <option value="PENDING">Pending</option>
            <option value="REJECT">Reject</option>
          </Select>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Statutory Compliance"
        description="GSTR-1/2B/3B/9, IMS reconciliation, E-Invoice IRN & E-Way Bills, TDS 24Q, US Sales Tax / 1099-NEC, and UK VAT MTD."
        actions={
          <>
            <Input
              aria-label="Period code"
              value={periodCode}
              onChange={(e) => setPeriodCode(e.target.value)}
              placeholder="YYYY-MM or FY2026-27"
              className="h-8 w-36 font-mono text-xs"
            />
            <Button type="button" size="sm" variant="outline" onClick={() => setEInvOpen(true)}>
              <Truck className="h-3.5 w-3.5" />
              IRN &amp; E-Way Bill
            </Button>
            <Button type="button" size="sm" onClick={() => setReturnOpen(true)}>
              <FileJson className="h-3.5 w-3.5" />
              Generate Return
            </Button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Return Snapshots</CardTitle>
              <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {filings.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Immutable filing JSONs</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Eligible ITC (2B)</CardTitle>
              <Receipt className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalItc, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {gstr2bIms.length} vendor bills in {periodCode}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">E-Invoices (IRN)</CardTitle>
              <FileCheck2 className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {eInvoices.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Signed NIC IRP v1.1 payloads</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">E-Way Bills</CardTitle>
              <Truck className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {eWayBills.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Dispatch &amp; transit manifests</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-foreground">
            GSTR-2B ITC Reconciliation &amp; IMS Actions ({periodCode})
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={gstr2bIms.length === 0}
            onClick={handleExportImsJson}
          >
            <Download className="h-3 w-3" />
            Export IMS JSON
          </Button>
        </div>
        <DataGrid
          columns={gstr2bColumns}
          data={gstr2bIms}
          loading={loading}
          searchPlaceholder="Search vendor bills by number, vendor, or GSTIN..."
          emptyTitle={`No vendor bills for ${periodCode}`}
          emptyDescription="Change the period code above or record vendor bills to reconcile input tax credits."
        />
      </div>

      {loading ? (
        <Skeleton className="h-40 w-full rounded-lg" />
      ) : (
        filings.length > 0 && (
          <div className="space-y-3">
            <div className="text-xs font-semibold text-foreground">Generated Return Snapshots</div>
            {filings.map((f) => (
              <Card key={f.id}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                  <div className="space-y-1">
                    <CardTitle>
                      {humanizeEnum(f.returnType)} — Period {f.periodCode}
                    </CardTitle>
                    <CardDescription className="flex flex-wrap gap-4 tabular-nums">
                      <span>
                        Taxable:{" "}
                        <strong className="font-mono text-foreground">
                          {formatCurrency(f.taxableTotal, currency)}
                        </strong>
                      </span>
                      <span>
                        Tax:{" "}
                        <strong className="font-mono text-foreground">
                          {formatCurrency(f.taxTotal, currency)}
                        </strong>
                      </span>
                    </CardDescription>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      downloadBlob(
                        `${f.returnType}_${f.periodCode}.json`,
                        JSON.stringify(f.payloadJson, null, 2)
                      )
                    }
                  >
                    <Download className="h-3 w-3" />
                    Download JSON
                  </Button>
                </CardHeader>
                <CardContent>
                  <pre className="erp-scroll max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] text-foreground">
                    {JSON.stringify(f.payloadJson, null, 2)}
                  </pre>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      )}

      {(eInvoices.length > 0 || eWayBills.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          {eInvoices.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Generated E-Invoices (IRN)</CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-border text-xs">
                {eInvoices.map((ei) => (
                  <div key={ei.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-foreground">
                        {ei.invoiceNumber}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Ack: <span className="font-mono">{ei.ackNumber}</span>
                      </div>
                      <div className="truncate font-mono text-[10px] text-muted-foreground">
                        IRN: {ei.irnHash.slice(0, 28)}…
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        downloadBlob(
                          `irn_${ei.invoiceNumber}.json`,
                          JSON.stringify(ei.payloadJson, null, 2)
                        )
                      }
                    >
                      <Download className="h-3 w-3" />
                      JSON
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {eWayBills.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Generated E-Way Bills</CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-border text-xs">
                {eWayBills.map((ewb) => (
                  <div key={ewb.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="font-mono font-semibold text-foreground">{ewb.ewbNumber}</div>
                      <div className="text-[11px] text-muted-foreground">
                        Doc {ewb.documentNumber} · Vehicle {ewb.vehicleNumber ?? "—"} ·{" "}
                        <span className="tabular-nums">{ewb.distanceKm ?? 0} km</span>
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        downloadBlob(
                          `ewb_${ewb.ewbNumber}.json`,
                          JSON.stringify(ewb.payloadJson, null, 2)
                        )
                      }
                    >
                      <Download className="h-3 w-3" />
                      JSON
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <SlideOver
        open={returnOpen}
        onClose={() => setReturnOpen(false)}
        title="Generate Tax Return Snapshot"
        description="Accepts YYYY-MM, FY2026-27, or ALL. Produces an immutable tax snapshot JSON."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setReturnOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="gen-return-form" size="sm" disabled={submitting}>
              {submitting ? "Generating..." : "Generate Return"}
            </Button>
          </>
        }
      >
        <form id="gen-return-form" onSubmit={handleGenerateReturn} className="space-y-4">
          <Field label="Return Type" htmlFor="ret-type" required>
            <Select id="ret-type" value={returnType} onChange={(e) => setReturnType(e.target.value)}>
              <option value="GSTR1">India GSTR-1</option>
              <option value="GSTR3B">India GSTR-3B</option>
              <option value="GSTR9">India GSTR-9 (Annual)</option>
              <option value="INDIA_TDS">India TDS (Protean FVU 24Q)</option>
              <option value="US_SALES_TAX">US Sales Tax</option>
              <option value="US_1099_NEC">US 1099-NEC Contractors</option>
              <option value="UK_VAT_MTD">UK VAT MTD (Boxes 1–9)</option>
            </Select>
          </Field>
          <Field label="Period Code" htmlFor="ret-period" required hint="e.g. 2026-12, FY2026-27, or ALL">
            <Input
              id="ret-period"
              value={periodCode}
              onChange={(e) => setPeriodCode(e.target.value)}
              className="font-mono"
              required
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={eInvOpen}
        onClose={() => setEInvOpen(false)}
        title="Generate E-Invoice IRN & E-Way Bill"
        description="NIC IRP v1.1 schema with dispatch vehicle and transit distance metadata."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setEInvOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="einv-form"
              size="sm"
              disabled={submitting || !salesInvoiceId}
            >
              {submitting ? "Generating..." : "Generate IRN + EWB"}
            </Button>
          </>
        }
      >
        <form id="einv-form" onSubmit={handleEInvoice} className="space-y-4">
          <Field label="Sales Invoice" htmlFor="einv-inv" required>
            <Select
              id="einv-inv"
              value={salesInvoiceId}
              onChange={(e) => setSalesInvoiceId(e.target.value)}
            >
              {invoices.length === 0 && <option value="">No invoices available</option>}
              {invoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoiceNumber}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Vehicle Number" htmlFor="einv-veh">
              <Input
                id="einv-veh"
                value={vehicleNumber}
                onChange={(e) => setVehicleNumber(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Distance (km)" htmlFor="einv-dist">
              <Input
                id="einv-dist"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
