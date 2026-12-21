"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowDownLeft, ArrowUpRight, FileSpreadsheet, PackageCheck, Receipt } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface JobWorkRow {
  id: string;
  jobWorkNumber: string;
  expectedQty: string;
  receivedQty: string;
  conversionFee: string;
  status: string;
  subcontractor: { name: string };
  outputItem: { sku: string };
  voucher: { voucherNumber: string } | null;
  challans?: Array<{ id: string; challanNumber: string; direction: string; itc04Ref: string | null }>;
}

export default function JobWorkPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [vendors, setVendors] = useState<Array<{ id: string; name: string }>>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<Array<{ id: string; sku: string; name: string }>>([]);
  const [godowns, setGodowns] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [orders, setOrders] = useState<JobWorkRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [issueDrawerOpen, setIssueDrawerOpen] = useState(false);
  const [serviceDrawerOpen, setServiceDrawerOpen] = useState(false);

  const [subcontractorId, setSubcontractorId] = useState("");
  const [outputItemId, setOutputItemId] = useState("");
  const [materialItemId, setMaterialItemId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [expectedQty, setExpectedQty] = useState("10");
  const [issuedQty, setIssuedQty] = useState("10");
  const [conversionFee, setConversionFee] = useState("3500");

  // Job Work In (service income for customer)
  const [customerId, setCustomerId] = useState("");
  const [serviceDescription, setServiceDescription] = useState(
    "Precision CNC Heat Treatment & Grinding Service"
  );
  const [serviceFee, setServiceFee] = useState("12500");

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [pRes, cRes, iRes, gRes, aRes, jRes] = await Promise.all([
        fetch("/api/sales/parties?type=VENDOR"),
        fetch("/api/sales/parties?type=CUSTOMER"),
        fetch("/api/wms/items"),
        fetch("/api/wms/godowns"),
        fetch("/api/accounting/accounts"),
        fetch("/api/manufacturing/job-work"),
      ]);
      if (pRes.ok) {
        const pd = await pRes.json();
        setVendors(pd.parties ?? []);
        if (!subcontractorId && pd.parties?.[0]) setSubcontractorId(pd.parties[0].id);
      }
      if (cRes.ok) {
        const cd = await cRes.json();
        setCustomers(cd.parties ?? []);
        if (!customerId && cd.parties?.[0]) setCustomerId(cd.parties[0].id);
      }
      if (iRes.ok) {
        const id = await iRes.json();
        setItems(id.items ?? []);
        if (!materialItemId && id.items?.[0]) setMaterialItemId(id.items[0].id);
        if (!outputItemId && id.items?.[1]) setOutputItemId(id.items[1].id);
      }
      if (gRes.ok) {
        const gd = await gRes.json();
        setGodowns(gd.godowns ?? []);
        if (!godownId && gd.godowns?.[0]) setGodownId(gd.godowns[0].id);
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        setAccounts(ad.accounts ?? []);
      }
      if (jRes.ok) {
        const jd = await jRes.json();
        setOrders(jd.orders ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/manufacturing/job-work", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ISSUE",
          subcontractorId,
          outputItemId,
          godownId,
          expectedQty,
          conversionFee,
          issueDate: new Date().toISOString().slice(0, 10),
          materials: [{ itemId: materialItemId, issuedQty }],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Job Work issue failed");
        return;
      }
      setIssueDrawerOpen(false);
      setMessage("Job Work Out Challan issued.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleJobWorkIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const arAcc = accounts.find((a) => a.code === "1100")?.id ?? accounts[0]?.id;
      const revAcc = accounts.find((a) => a.code === "4000")?.id ?? accounts[0]?.id;
      const res = await fetch("/api/manufacturing/job-work", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "JOB_WORK_IN",
          customerId,
          serviceDescription,
          conversionFee: serviceFee,
          billingDate: new Date().toISOString().slice(0, 10),
          receivableAccountId: arAcc,
          serviceRevenueAccountId: revAcc,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Job Work In billing failed");
        return;
      }
      setServiceDrawerOpen(false);
      setMessage(`Job Work In service voucher ${data.voucher?.voucherNumber ?? ""} posted.`);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReceive(order: JobWorkRow) {
    setError(null);
    setMessage(null);
    const invAcc = accounts.find((a) => a.code === "1300")?.id ?? accounts[0]?.id;
    const apAcc = accounts.find((a) => a.code === "2000")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/manufacturing/job-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "RECEIVE",
        jobWorkOrderId: order.id,
        receivedQty: order.expectedQty,
        receiptDate: new Date().toISOString().slice(0, 10),
        inventoryAccountId: invAcc,
        payableAccountId: apAcc,
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Receive failed");
    else setMessage(`Finished goods received for ${order.jobWorkNumber}.`);
    await load();
  }

  async function handlePreclose(orderId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/manufacturing/job-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "PRECLOSE", jobWorkOrderId: orderId }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Pre-close failed");
    else setMessage("Job Work order pre-closed.");
    await load();
  }

  const openOrders = useMemo(
    () => orders.filter((o) => o.status !== "COMPLETED" && o.status !== "CLOSED").length,
    [orders]
  );
  const totalConversionFees = useMemo(
    () => orders.reduce((sum, o) => sum + Number(o.conversionFee || 0), 0),
    [orders]
  );
  const totalChallans = useMemo(
    () => orders.reduce((sum, o) => sum + (o.challans?.length ?? 0), 0),
    [orders]
  );

  const columns: ColumnDef<JobWorkRow>[] = [
    {
      accessorKey: "jobWorkNumber",
      header: "Job Work #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.jobWorkNumber}
        </span>
      ),
    },
    {
      id: "subcontractor",
      header: "Subcontractor",
      accessorFn: (row) => row.subcontractor.name,
      cell: ({ row }) => (
        <span className="text-xs font-medium text-foreground">
          {row.original.subcontractor.name}
        </span>
      ),
    },
    {
      id: "outputSku",
      header: "Output SKU",
      accessorFn: (row) => row.outputItem.sku,
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">
          {row.original.outputItem.sku}
        </span>
      ),
    },
    {
      id: "qtyProgress",
      header: "Received / Expected",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.receivedQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.receivedQty)} / {formatQuantity(row.original.expectedQty)}
        </span>
      ),
    },
    {
      accessorKey: "conversionFee",
      header: "Conv. Fee",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.conversionFee || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.conversionFee, currencyCode)}
        </span>
      ),
    },
    {
      id: "challans",
      header: "ITC-04 Challans",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.challans && row.original.challans.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {row.original.challans.map((c) => (
              <Badge key={c.id} variant="secondary" className="font-mono text-[10px]">
                {c.challanNumber} · {humanizeEnum(c.direction)}
                {c.itc04Ref ? ` (${c.itc04Ref})` : ""}
              </Badge>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <Badge variant={statusBadgeVariant(row.original.status)} dot>
          {humanizeEnum(row.original.status)}
        </Badge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) =>
        row.original.status !== "COMPLETED" && row.original.status !== "CLOSED" ? (
          <div className="flex justify-end gap-1.5">
            <Button size="xs" onClick={() => handleReceive(row.original)}>
              Receive
            </Button>
            <Button size="xs" variant="outline" onClick={() => handlePreclose(row.original.id)}>
              Pre-close
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">Closed</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Job Work & Subcontracting"
        description="Manage outbound raw-material challans (ITC-04), finished goods receipt with capitalized conversion fees, and inbound customer job-work billing."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {orders.length} {orders.length === 1 ? "order" : "orders"}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setServiceDrawerOpen(true);
              }}
            >
              <ArrowDownLeft className="h-3.5 w-3.5" />
              Bill Job Work In
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setIssueDrawerOpen(true);
              }}
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              Issue Job Work Out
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
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Job Work Orders</span>
                <FileSpreadsheet className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(orders.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Subcontracting register</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Open Orders</span>
                <PackageCheck className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(openOrders, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Awaiting receipt or close</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Conversion Fees</span>
                <Receipt className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalConversionFees, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Capitalized on receipt</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>ITC-04 Challans</span>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(totalChallans, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Dispatch &amp; return slips</p>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={orders}
        loading={loading}
        searchPlaceholder="Search job work orders by number, vendor, or SKU..."
        emptyTitle="No job work orders yet"
        emptyDescription="Issue raw materials to a subcontractor via ITC-04 challan or bill a customer for job-work services."
        emptyAction={
          <Button size="sm" onClick={() => setIssueDrawerOpen(true)}>
            <ArrowUpRight className="h-3.5 w-3.5" />
            Issue Job Work Out
          </Button>
        }
      />

      <SlideOver
        open={issueDrawerOpen}
        onClose={() => setIssueDrawerOpen(false)}
        title="Issue Material for Job Work Out"
        description="Tracks outbound raw materials via ITC-04 challan and capitalizes conversion fees on receipt."
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIssueDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="jw-issue-form" size="sm" disabled={submitting}>
              {submitting ? "Issuing..." : "Issue Job Work"}
            </Button>
          </>
        }
      >
        <form id="jw-issue-form" onSubmit={handleIssue} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Subcontractor" htmlFor="jw-vendor" required>
              <Select
                id="jw-vendor"
                value={subcontractorId}
                onChange={(e) => setSubcontractorId(e.target.value)}
              >
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Godown" htmlFor="jw-godown" required>
              <Select
                id="jw-godown"
                value={godownId}
                onChange={(e) => setGodownId(e.target.value)}
              >
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Raw Material Issued" htmlFor="jw-rm" required>
              <Select
                id="jw-rm"
                value={materialItemId}
                onChange={(e) => setMaterialItemId(e.target.value)}
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} — {i.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Finished Output Item" htmlFor="jw-fg" required>
              <Select
                id="jw-fg"
                value={outputItemId}
                onChange={(e) => setOutputItemId(e.target.value)}
              >
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} — {i.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Issued Qty" htmlFor="jw-issued-qty" required>
              <Input
                id="jw-issued-qty"
                value={issuedQty}
                onChange={(e) => setIssuedQty(e.target.value)}
                placeholder="10"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Expected Output Qty" htmlFor="jw-expected-qty" required>
              <Input
                id="jw-expected-qty"
                value={expectedQty}
                onChange={(e) => setExpectedQty(e.target.value)}
                placeholder="10"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
          <Field label={`Conversion Fee (${currencyCode})`} htmlFor="jw-fee" required>
            <Input
              id="jw-fee"
              value={conversionFee}
              onChange={(e) => setConversionFee(e.target.value)}
              placeholder="3500"
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={serviceDrawerOpen}
        onClose={() => setServiceDrawerOpen(false)}
        title="Bill Customer for Job Work In"
        description="Bills conversion or machining services on customer-supplied goods without inflating inventory."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setServiceDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="jw-in-form" size="sm" disabled={submitting}>
              {submitting ? "Posting..." : "Post Service Voucher"}
            </Button>
          </>
        }
      >
        <form id="jw-in-form" onSubmit={handleJobWorkIn} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Customer" htmlFor="jwi-customer" required>
            <Select
              id="jwi-customer"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Service Description" htmlFor="jwi-desc" required>
            <Input
              id="jwi-desc"
              value={serviceDescription}
              onChange={(e) => setServiceDescription(e.target.value)}
              placeholder="Precision CNC Heat Treatment & Grinding Service"
              required
            />
          </Field>
          <Field label={`Service Fee (${currencyCode})`} htmlFor="jwi-fee" required>
            <Input
              id="jwi-fee"
              value={serviceFee}
              onChange={(e) => setServiceFee(e.target.value)}
              placeholder="12500"
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
