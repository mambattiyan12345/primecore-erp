"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, Clock, GitBranch, Plus, Trash2, XCircle } from "lucide-react";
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
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface Workflow {
  id: string;
  name: string;
  entityType: string;
  minAmount: string;
  steps: Array<{ id: string; stepOrder: number; approverRole: string }>;
}

interface ApprovalRequest {
  id: string;
  entityType: string;
  entityId: string;
  amount: string;
  status: string;
  currentStep: number;
  requestedBy: { fullName: string; email: string };
  workflow: Workflow;
  actions?: Array<{
    id: string;
    stepOrder: number;
    decision: string;
    comment: string | null;
    actedAt: string;
    actor: { fullName: string; role: string };
  }>;
}

const ROLES = [
  "OWNER",
  "ADMIN",
  "ACCOUNTANT",
  "HR_PAYROLL",
  "PRODUCTION",
  "WAREHOUSE",
  "CASHIER_POS",
  "STAFF",
  "VIEWER",
];

const ENTITY_TYPES = [
  "Voucher",
  "PurchaseOrder",
  "VendorBill",
  "SalesQuote",
  "SalesInvoice",
  "ExpenseClaim",
  "LeaveRequest",
];

export default function ApprovalsPage() {
  const { organization } = useErp();
  const currency = organization.baseCurrencyCode;

  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [name, setName] = useState("Multi-Step Document Approval");
  const [entityType, setEntityType] = useState("Voucher");
  const [minAmount, setMinAmount] = useState("50000");
  const [steps, setSteps] = useState<Array<{ approverRole: string }>>([
    { approverRole: "ACCOUNTANT" },
    { approverRole: "OWNER" },
  ]);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/governance/approvals");
      if (res.ok) {
        const data = await res.json();
        setWorkflows(data.workflows ?? []);
        setRequests(data.requests ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreateWorkflow(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/governance/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_WORKFLOW",
          name,
          entityType,
          minAmount,
          steps: steps.map((s, idx) => ({ stepOrder: idx + 1, approverRole: s.approverRole })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save workflow");
        return;
      }
      setMessage("Approval workflow rule saved.");
      setDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDecision(requestId: string, decision: "APPROVED" | "REJECTED") {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/governance/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "DECIDE",
        requestId,
        decision,
        comment: comments[requestId] || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Action failed");
      return;
    }
    setMessage(`Request ${decision === "APPROVED" ? "approved" : "rejected"}.`);
    await load();
  }

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === "PENDING").length,
    [requests]
  );

  const workflowColumns: ColumnDef<Workflow>[] = [
    {
      accessorKey: "name",
      header: "Workflow Rule",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      accessorKey: "entityType",
      header: "Document Type",
      cell: ({ row }) => <Badge variant="outline">{humanizeEnum(row.original.entityType)}</Badge>,
    },
    {
      accessorKey: "minAmount",
      header: "Threshold",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.minAmount) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.minAmount, currency)}
        </span>
      ),
    },
    {
      id: "steps",
      header: "Approval Chain",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1">
          {row.original.steps.map((s) => (
            <Badge key={s.id} variant="secondary" className="text-[10px]">
              {s.stepOrder}. {humanizeEnum(s.approverRole)}
            </Badge>
          ))}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Approval Workflows"
        description="Configure sequential multi-step approval chains across vouchers, purchase orders, bills, invoices, expenses, and leave."
        actions={
          <Button type="button" size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Workflow Rule
          </Button>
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Active Rules</CardTitle>
              <GitBranch className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {workflows.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Configured approval chains</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Pending Queue</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {pendingCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Awaiting sign-off</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Total Requests</CardTitle>
              <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {requests.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {requests.length - pendingCount} completed
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="space-y-2">
        <div className="text-xs font-semibold text-foreground">Active Workflow Rules</div>
        <DataGrid
          columns={workflowColumns}
          data={workflows}
          loading={loading}
          searchPlaceholder="Search workflows by name or entity type..."
          emptyTitle="No approval workflows configured"
          emptyDescription="Add a multi-step rule to require role-based approvals above a threshold amount."
          emptyAction={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Workflow Rule
            </Button>
          }
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Approval Queue &amp; Action History</CardTitle>
          <CardDescription>Review pending documents and record approval or rejection remarks</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : requests.length === 0 ? (
            <p className="text-xs text-muted-foreground">No approval requests in the queue.</p>
          ) : (
            requests.map((req) => (
              <div key={req.id} className="space-y-2.5 rounded-lg border border-border p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      <span>{humanizeEnum(req.entityType)}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {req.entityId.slice(0, 8)}…
                      </span>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatCurrency(req.amount, currency)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      Requested by {req.requestedBy.fullName} · Step {req.currentStep}/
                      {req.workflow.steps.length}
                    </div>
                  </div>
                  <Badge variant={statusBadgeVariant(req.status)} dot>
                    {humanizeEnum(req.status)}
                  </Badge>
                </div>

                {req.actions && req.actions.length > 0 && (
                  <div className="space-y-1 rounded-md border border-border/70 bg-muted/30 p-2.5 text-[11px]">
                    {req.actions.map((a) => (
                      <div key={a.id} className="text-muted-foreground">
                        Step {a.stepOrder}:{" "}
                        <strong className="text-foreground">{humanizeEnum(a.decision)}</strong> by{" "}
                        {a.actor.fullName} ({humanizeEnum(a.actor.role)})
                        {a.comment ? ` — "${a.comment}"` : ""}
                      </div>
                    ))}
                  </div>
                )}

                {req.status === "PENDING" && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Input
                      aria-label="Approval or rejection remark"
                      placeholder="Optional remark..."
                      value={comments[req.id] ?? ""}
                      onChange={(e) => setComments((c) => ({ ...c, [req.id]: e.target.value }))}
                      className="h-8 flex-1 min-w-[200px] text-xs"
                    />
                    <Button size="xs" onClick={() => handleDecision(req.id, "APPROVED")}>
                      <CheckCircle2 className="h-3 w-3" />
                      Approve
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      onClick={() => handleDecision(req.id, "REJECTED")}
                    >
                      <XCircle className="h-3 w-3" />
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Multi-Step Approval Rule"
        description="Define sequential approver roles triggered when a document meets the threshold."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="workflow-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Workflow"}
            </Button>
          </>
        }
      >
        <form id="workflow-form" onSubmit={handleCreateWorkflow} className="space-y-4">
          <Field label="Workflow Name" htmlFor="wf-name" required>
            <Input
              id="wf-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Document Entity" htmlFor="wf-entity">
              <Select
                id="wf-entity"
                value={entityType}
                onChange={(e) => setEntityType(e.target.value)}
              >
                {ENTITY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {humanizeEnum(t)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={`Minimum Amount (${currency})`} htmlFor="wf-min" required>
              <Input
                id="wf-min"
                value={minAmount}
                onChange={(e) => setMinAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Approval Steps ({steps.length})
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setSteps((s) => [...s, { approverRole: "ADMIN" }])}
              >
                <Plus className="h-3 w-3" />
                Add Step
              </Button>
            </div>
            <div className="space-y-2">
              {steps.map((st, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="w-6 shrink-0 font-mono text-xs text-muted-foreground">
                    #{idx + 1}
                  </span>
                  <Select
                    aria-label={`Approver role for step ${idx + 1}`}
                    value={st.approverRole}
                    onChange={(e) => {
                      const next = [...steps];
                      next[idx].approverRole = e.target.value;
                      setSteps(next);
                    }}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {humanizeEnum(r)}
                      </option>
                    ))}
                  </Select>
                  {steps.length > 1 && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove step ${idx + 1}`}
                      onClick={() => setSteps((s) => s.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
