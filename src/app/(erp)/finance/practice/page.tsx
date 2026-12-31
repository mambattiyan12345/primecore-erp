"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Briefcase,
  Building2,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  Receipt,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface ClientOrgRow {
  id: string;
  name: string;
  gstin: string | null;
  activeTaxRegime: string;
  baseCurrencyCode: string;
  status: string;
  memberRole: string;
}

interface PracticeTaskRow {
  id: string;
  clientOrganizationId: string;
  filingType: string;
  periodCode: string;
  dueDate: string;
  status: string;
  notes: string | null;
  billedInvoiceId: string | null;
  clientOrganization: {
    id: string;
    name: string;
    gstin: string | null;
    activeTaxRegime: string;
    status: string;
  };
  billedInvoice?: {
    id: string;
    invoiceNumber: string;
    grandTotal: string;
    status: string;
  } | null;
}

const FILING_OPTIONS = [
  { value: "GSTR_1", label: "GSTR-1 (Outward Supplies)" },
  { value: "GSTR_3B", label: "GSTR-3B (Monthly Summary)" },
  { value: "TDS_24Q", label: "Form 24Q (Salary TDS)" },
  { value: "TDS_26Q", label: "Form 26Q (Vendor/Non-Salary TDS)" },
  { value: "ROC_AOC4", label: "ROC Form AOC-4 (Financials)" },
  { value: "ROC_MGT7", label: "ROC Form MGT-7 (Annual Return)" },
  { value: "ITR", label: "Income Tax Return (ITR)" },
  { value: "US_1099", label: "US Form 1099-NEC" },
  { value: "UK_MTD_VAT", label: "UK HMRC MTD VAT" },
  { value: "CUSTOM", label: "Custom Statutory Engagement" },
] as const;

export default function FinancePracticePage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [clients, setClients] = useState<ClientOrgRow[]>([]);
  const [tasks, setTasks] = useState<PracticeTaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [clientFilter, setClientFilter] = useState("ALL");

  const [createOpen, setCreateOpen] = useState(false);
  const [billTarget, setBillTarget] = useState<PracticeTaskRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Create form
  const [clientOrgId, setClientOrgId] = useState("");
  const [filingType, setFilingType] = useState<(typeof FILING_OPTIONS)[number]["value"]>("GSTR_3B");
  const [periodCode, setPeriodCode] = useState("2026-04");
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");

  // Bill modal
  const [feeAmount, setFeeAmount] = useState("5000");
  const [sacCode, setSacCode] = useState<"998221" | "998222">("998222");
  const [taxRatePct, setTaxRatePct] = useState("18");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/practice");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load CA Practice hub." });
        return;
      }
      const orgs: ClientOrgRow[] = data.clientOrganizations ?? [];
      setClients(orgs);
      setTasks(data.tasks ?? []);
      setClientOrgId((prev) => prev || orgs[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CREATE_TASK",
          clientOrganizationId: clientOrgId,
          filingType,
          periodCode,
          dueDate,
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create compliance task." });
        return;
      }
      setCreateOpen(false);
      setNotes("");
      setFeedback({ type: "success", text: `Added ${humanizeEnum(filingType)} task (${periodCode}).` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleStatusChange = useCallback(
    async (taskId: string, status: "PENDING" | "IN_PROGRESS" | "UNDER_REVIEW" | "FILED") => {
      setFeedback(null);
      const res = await fetch("/api/suites/practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "UPDATE_TASK", taskId, status }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setFeedback({ type: "error", text: d.error ?? "Failed to update task status." });
        return;
      }
      await load();
    },
    [load]
  );

  async function handleBillTask(e: React.FormEvent) {
    e.preventDefault();
    if (!billTarget) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "BILL_TASK",
          taskId: billTarget.id,
          feeAmount,
          sacCode,
          taxRatePct,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to generate fee invoice." });
        return;
      }
      setBillTarget(null);
      setFeedback({
        type: "success",
        text: `Generated client fee invoice ${data.invoice.invoiceNumber} (SAC ${sacCode}) in ${organization.name} books.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const visibleTasks = useMemo(() => {
    if (clientFilter === "ALL") return tasks;
    return tasks.filter((t) => t.clientOrganizationId === clientFilter);
  }, [tasks, clientFilter]);

  const kpis = useMemo(() => {
    const now = Date.now();
    const pending = tasks.filter((t) => t.status !== "FILED" && t.status !== "BILLED").length;
    const overdue = tasks.filter(
      (t) =>
        t.status !== "FILED" &&
        t.status !== "BILLED" &&
        new Date(t.dueDate).getTime() < now
    ).length;
    const billed = tasks.filter((t) => Boolean(t.billedInvoiceId)).length;
    return { pending, overdue, billed };
  }, [tasks]);

  const columns = useMemo<ColumnDef<PracticeTaskRow, unknown>[]>(
    () => [
      {
        id: "client",
        header: "Client Entity",
        accessorFn: (r) => r.clientOrganization.name,
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.clientOrganization.name}</div>
            <div className="font-mono text-[10px] text-muted-foreground">
              {row.original.clientOrganization.gstin ??
                humanizeEnum(row.original.clientOrganization.activeTaxRegime)}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "filingType",
        header: "Statutory Filing",
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            <Badge variant="outline">{humanizeEnum(row.original.filingType)}</Badge>
            <span className="font-mono text-xs text-muted-foreground">
              {row.original.periodCode}
            </span>
          </div>
        ),
      },
      {
        accessorKey: "dueDate",
        header: "Due Date",
        cell: ({ row }) => {
          const isOverdue =
            row.original.status !== "FILED" &&
            row.original.status !== "BILLED" &&
            new Date(row.original.dueDate).getTime() < Date.now();
          return (
            <span
              className={cn(
                "whitespace-nowrap tabular-nums",
                isOverdue ? "font-semibold text-destructive" : "text-muted-foreground"
              )}
            >
              {formatDateShort(row.original.dueDate)}
            </span>
          );
        },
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
        id: "invoice",
        header: "Firm Fee Invoice",
        cell: ({ row }) =>
          row.original.billedInvoice ? (
            <Link
              href={`/print/invoice/${row.original.billedInvoice.id}`}
              className="font-mono text-xs text-primary hover:underline"
            >
              {row.original.billedInvoice.invoiceNumber} (
              {formatCurrency(row.original.billedInvoice.grandTotal, currencyCode)})
            </Link>
          ) : (
            <span className="text-xs text-muted-foreground">Unbilled</span>
          ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => {
          const task = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {task.status === "PENDING" && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => handleStatusChange(task.id, "IN_PROGRESS")}
                >
                  Start
                </Button>
              )}
              {(task.status === "IN_PROGRESS" || task.status === "UNDER_REVIEW") && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => handleStatusChange(task.id, "FILED")}
                >
                  Mark Filed
                </Button>
              )}
              {!task.billedInvoiceId && (
                <Button size="xs" onClick={() => setBillTarget(task)}>
                  <Receipt className="h-3 w-3" />
                  Bill Client
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [currencyCode, handleStatusChange]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Practice — CA Firm Multi-Client Hub"
        description="Manage GSTR-1/3B, TDS 24Q/26Q, ROC AOC-4/MGT-7, ITR, 1099, and MTD VAT filings across your authorized client entities with 1-click SAC 998221/998222 fee billing."
        badge={
          <Badge variant="default" dot>
            {clients.length} Authorized Entities
          </Badge>
        }
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)} disabled={clients.length === 0}>
            <Plus className="h-3.5 w-3.5" />
            New Compliance Task
          </Button>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            feedback.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Client Organizations</span>
                <Building2 className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {clients.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Verified via OrganizationMembership
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Open Filings</span>
                <CalendarClock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {kpis.pending}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-destructive">
                {kpis.overdue} past due date
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Compliance Tasks</span>
                <FileSpreadsheet className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {tasks.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Active firm engagement calendar</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Billed Engagements</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {kpis.billed}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Posted to firm Sales Invoices</p>
            </CardContent>
          </Card>
        </div>
      )}

      {clients.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-primary" />
              Client Portfolio Filter
            </CardTitle>
            <CardDescription>
              Scoped strictly to organizations where your account holds an active membership
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant={clientFilter === "ALL" ? "default" : "outline"}
              onClick={() => setClientFilter("ALL")}
            >
              All Clients ({tasks.length})
            </Button>
            {clients.map((c) => (
              <Button
                key={c.id}
                size="xs"
                variant={clientFilter === c.id ? "default" : "outline"}
                onClick={() => setClientFilter(c.id)}
              >
                {c.name}
                <Badge variant="secondary" className="ml-1 text-[10px]">
                  {humanizeEnum(c.memberRole)}
                </Badge>
              </Button>
            ))}
          </CardContent>
        </Card>
      )}

      <DataGrid
        columns={columns}
        data={visibleTasks}
        loading={loading}
        searchPlaceholder="Search compliance tasks by client, filing type, period, or status..."
        emptyTitle="No statutory compliance tasks scheduled"
        emptyDescription="Add GSTR-1/3B, TDS 24Q/26Q, ROC, or ITR engagements and bill professional fees with 1 click."
        emptyAction={
          <Button size="sm" onClick={() => setCreateOpen(true)} disabled={clients.length === 0}>
            <Plus className="h-3.5 w-3.5" />
            New Compliance Task
          </Button>
        }
      />

      {/* Create Compliance Task Drawer */}
      <SlideOver
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Schedule Client Compliance Filing"
        description="Creates a tracked statutory task scoped strictly to an authorized client organization."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-practice-task-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Schedule Task"}
            </Button>
          </>
        }
      >
        <form id="create-practice-task-form" onSubmit={handleCreateTask} className="space-y-4">
          <Field label="Client Organization" htmlFor="pr-client" required>
            <Select
              id="pr-client"
              value={clientOrgId}
              onChange={(e) => setClientOrgId(e.target.value)}
              required
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({humanizeEnum(c.activeTaxRegime)})
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Filing Type" htmlFor="pr-filing" required>
              <Select
                id="pr-filing"
                value={filingType}
                onChange={(e) => setFilingType(e.target.value as typeof filingType)}
              >
                {FILING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Return Period Code" htmlFor="pr-period" required>
              <Input
                id="pr-period"
                value={periodCode}
                onChange={(e) => setPeriodCode(e.target.value)}
                placeholder="e.g. 2026-04 or Q1-FY27"
                className="font-mono"
                required
              />
            </Field>
          </div>

          <Field label="Statutory Due Date" htmlFor="pr-due" required>
            <Input
              id="pr-due"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              required
            />
          </Field>

          <Field label="Workpaper / Engagement Notes" htmlFor="pr-notes">
            <Textarea
              id="pr-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="GSTR-2B reconciliation status, challan ref, director sign-off notes..."
            />
          </Field>
        </form>
      </SlideOver>

      {/* 1-Click Generate Client Fee Invoice Modal */}
      <Modal
        open={Boolean(billTarget)}
        onClose={() => setBillTarget(null)}
        title="Generate Client Fee Invoice"
        description={
          billTarget
            ? `Posts a live Sales Invoice in ${organization.name} books for ${billTarget.clientOrganization.name} (${humanizeEnum(billTarget.filingType)} ${billTarget.periodCode}).`
            : ""
        }
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setBillTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" form="bill-practice-task-form" size="sm" disabled={submitting}>
              {submitting ? "Posting Invoice..." : "Post Fee Invoice"}
            </Button>
          </>
        }
      >
        <form id="bill-practice-task-form" onSubmit={handleBillTask} className="space-y-4">
          <Field label="SAC Service Classification" htmlFor="bill-sac" required>
            <Select
              id="bill-sac"
              value={sacCode}
              onChange={(e) => setSacCode(e.target.value as "998221" | "998222")}
            >
              <option value="998222">SAC 998222 — Tax Consultancy &amp; Compliance Filing</option>
              <option value="998221">SAC 998221 — Accounting, Auditing &amp; Bookkeeping</option>
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={`Professional Fee (${currencyCode})`} htmlFor="bill-fee" required>
              <Input
                id="bill-fee"
                value={feeAmount}
                onChange={(e) => setFeeAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="GST / Tax Rate %" htmlFor="bill-tax" required>
              <Input
                id="bill-tax"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
        </form>
      </Modal>
    </div>
  );
}
