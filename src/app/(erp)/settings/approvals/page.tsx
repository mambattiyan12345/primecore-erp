"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);

  const [name, setName] = useState("Multi-Step Document Approval");
  const [entityType, setEntityType] = useState("Voucher");
  const [minAmount, setMinAmount] = useState("50000");
  const [steps, setSteps] = useState<Array<{ approverRole: string }>>([
    { approverRole: "ACCOUNTANT" },
    { approverRole: "OWNER" },
  ]);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/governance/approvals");
    if (res.ok) {
      const data = await res.json();
      setWorkflows(data.workflows ?? []);
      setRequests(data.requests ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreateWorkflow(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
    if (!res.ok) setError(data.error ?? "Failed");
    await load();
  }

  async function handleDecision(requestId: string, decision: "APPROVED" | "REJECTED") {
    setError(null);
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
    if (!res.ok) setError(data.error ?? "Action failed");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Configurable N-Step Approval Workflows</h1>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Create Multi-Step Approval Rule</CardTitle>
          <CardDescription>Configure unlimited sequential approval steps across any ERP document</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateWorkflow} className="space-y-3">
            <div className="grid gap-3 md:grid-cols-3">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Workflow Name" required />
              <Select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
                {ENTITY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    Entity: {t}
                  </option>
                ))}
              </Select>
              <Input value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="Min Amount" required />
            </div>

            <div className="space-y-2 rounded border p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Approval Steps ({steps.length})</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSteps((s) => [...s, { approverRole: "ADMIN" }])}
                >
                  + Add Step
                </Button>
              </div>
              <div className="grid gap-2 md:grid-cols-4">
                {steps.map((st, idx) => (
                  <div key={idx} className="flex items-center gap-1">
                    <span className="shrink-0 font-mono text-muted-foreground">#{idx + 1}</span>
                    <Select
                      value={st.approverRole}
                      onChange={(e) => {
                        const next = [...steps];
                        next[idx].approverRole = e.target.value;
                        setSteps(next);
                      }}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </Select>
                    {steps.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSteps((s) => s.filter((_, i) => i !== idx))}
                      >
                        ×
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <Button type="submit">Save N-Step Workflow</Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Active Workflows</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {workflows.map((wf) => (
              <div key={wf.id} className="rounded border p-2.5">
                <div className="font-semibold">{wf.name}</div>
                <div className="text-muted-foreground">
                  {wf.entityType} &ge; {wf.minAmount} | Steps:{" "}
                  {wf.steps.map((s) => `${s.stepOrder}.${s.approverRole}`).join(" → ")}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Approval Queue & Action History</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {requests.map((req) => (
              <div key={req.id} className="space-y-2 rounded border p-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold">
                      {req.entityType} ({req.entityId.slice(0, 8)}…) • Amount {req.amount}
                    </div>
                    <div className="text-muted-foreground">
                      Requested by {req.requestedBy.fullName} • Step {req.currentStep}/{req.workflow.steps.length} •{" "}
                      <Badge variant={req.status === "APPROVED" ? "success" : "warning"}>
                        {req.status}
                      </Badge>
                    </div>
                  </div>
                </div>

                {req.actions && req.actions.length > 0 && (
                  <div className="space-y-1 rounded bg-muted/40 p-2 text-[11px]">
                    {req.actions.map((a) => (
                      <div key={a.id}>
                        Step {a.stepOrder}: <strong>{a.decision}</strong> by {a.actor.fullName} ({a.actor.role})
                        {a.comment ? ` — "${a.comment}"` : ""}
                      </div>
                    ))}
                  </div>
                )}

                {req.status === "PENDING" && (
                  <div className="flex items-center gap-2">
                    <Input
                      placeholder="Optional approval/rejection remark..."
                      value={comments[req.id] ?? ""}
                      onChange={(e) => setComments((c) => ({ ...c, [req.id]: e.target.value }))}
                      className="h-7 text-xs"
                    />
                    <Button size="sm" onClick={() => handleDecision(req.id, "APPROVED")}>
                      Approve
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => handleDecision(req.id, "REJECTED")}>
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
