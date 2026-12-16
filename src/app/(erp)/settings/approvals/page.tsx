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
}

export default function ApprovalsPage() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);

  const [name, setName] = useState("High-Value Voucher Approval");
  const [minAmount, setMinAmount] = useState("50000");
  const [step1Role, setStep1Role] = useState("ACCOUNTANT");
  const [step2Role, setStep2Role] = useState("OWNER");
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
        entityType: "Voucher",
        minAmount,
        steps: [
          { stepOrder: 1, approverRole: step1Role },
          { stepOrder: 2, approverRole: step2Role },
        ],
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
      body: JSON.stringify({ action: "DECIDE", requestId, decision }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Action failed");
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Configurable Multi-Step Approval Workflows</h1>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Create 2-Step Approval Rule</CardTitle>
          <CardDescription>Automatically intercepts vouchers above threshold</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateWorkflow} className="grid gap-3 md:grid-cols-5">
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
            <Input value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="Min Amount" required />
            <Select value={step1Role} onChange={(e) => setStep1Role(e.target.value)}>
              <option value="ACCOUNTANT">Step 1: ACCOUNTANT</option>
              <option value="ADMIN">Step 1: ADMIN</option>
            </Select>
            <Select value={step2Role} onChange={(e) => setStep2Role(e.target.value)}>
              <option value="OWNER">Step 2: OWNER</option>
              <option value="ADMIN">Step 2: ADMIN</option>
            </Select>
            <Button type="submit">Save Workflow</Button>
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
            <CardTitle>Approval Queue</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {requests.map((req) => (
              <div key={req.id} className="flex items-center justify-between rounded border p-2.5">
                <div>
                  <div className="font-semibold">
                    {req.entityType} • Amount {req.amount}
                  </div>
                  <div className="text-muted-foreground">
                    Step {req.currentStep}/{req.workflow.steps.length} •{" "}
                    <Badge variant={req.status === "APPROVED" ? "success" : "warning"}>
                      {req.status}
                    </Badge>
                  </div>
                </div>
                {req.status === "PENDING" && (
                  <div className="flex gap-1.5">
                    <Button size="sm" onClick={() => handleDecision(req.id, "APPROVED")}>
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => handleDecision(req.id, "REJECTED")}
                    >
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
