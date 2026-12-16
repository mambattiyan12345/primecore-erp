"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface ProjectRow {
  id: string;
  code: string;
  name: string;
  status: string;
  budgetAmount: string;
  hourlyRate: string;
  customerId: string | null;
  tasks: Array<{ id: string; name: string; isBillable: boolean }>;
  _count: { timesheets: number };
}

interface TimesheetRow {
  id: string;
  personName: string;
  taskName: string;
  workDate: string;
  hours: string;
  billableRate: string;
  isBillable: boolean;
  status: string;
  project: { id: string; code: string; name: string };
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [timesheets, setTimesheets] = useState<TimesheetRow[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [costCentres, setCostCentres] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [costCentreId, setCostCentreId] = useState("");
  const [budgetAmount, setBudgetAmount] = useState("250000");
  const [hourlyRate, setHourlyRate] = useState("2500");

  const [tsProjectId, setTsProjectId] = useState("");
  const [personName, setPersonName] = useState("Consultant 1");
  const [taskName, setTaskName] = useState("Implementation Consulting");
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [hours, setHours] = useState("8");
  const [billableRate, setBillableRate] = useState("2500");

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [pRes, cRes, ccRes, aRes] = await Promise.all([
      fetch("/api/projects"),
      fetch("/api/sales/parties?type=CUSTOMER"),
      fetch("/api/accounting/cost-centres"),
      fetch("/api/accounting/accounts"),
    ]);
    if (pRes.ok) {
      const pd = await pRes.json();
      setProjects(pd.projects ?? []);
      setTimesheets(pd.timesheets ?? []);
      if (!tsProjectId && pd.projects?.[0]) setTsProjectId(pd.projects[0].id);
    }
    if (cRes.ok) {
      const cd = await cRes.json();
      setCustomers(cd.parties ?? []);
      if (!customerId && cd.parties?.[0]) setCustomerId(cd.parties[0].id);
    }
    if (ccRes.ok) {
      const ccd = await ccRes.json();
      setCostCentres(ccd.costCentres ?? []);
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      setAccounts(ad.accounts ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "PROJECT",
        code,
        name,
        customerId: customerId || null,
        costCentreId: costCentreId || null,
        budgetAmount,
        hourlyRate,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to create project");
      return;
    }
    setCode("");
    setName("");
    setMessage("Project created.");
    await load();
  }

  async function handleLogTimesheet(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "TIMESHEET",
        projectId: tsProjectId,
        personName,
        taskName,
        workDate,
        hours,
        billableRate,
        isBillable: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to log timesheet");
      return;
    }
    setMessage("Timesheet logged.");
    await load();
  }

  async function handleApproveTimesheet(entryId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "APPROVE_TIMESHEET", entryId }),
    });
    if (!res.ok) {
      const data = await res.json();
      setError(data.error ?? "Failed to approve timesheet");
      return;
    }
    setMessage("Timesheet approved.");
    await load();
  }

  async function handleInvoiceTimesheets(projectId: string) {
    setError(null);
    setMessage(null);
    const receivableAccountId = accounts.find((a) => a.code === "1100")?.id ?? accounts[0]?.id;
    const revenueAccountId = accounts.find((a) => a.code === "4000")?.id ?? accounts[0]?.id;
    const outputTaxAccountId = accounts.find((a) => a.code === "2100")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "INVOICE_TIMESHEETS",
        projectId,
        receivableAccountId,
        revenueAccountId,
        outputTaxAccountId,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to invoice project timesheets");
      return;
    }
    setMessage(`Sales Invoice ${data.invoice?.invoiceNumber ?? ""} posted for approved timesheets.`);
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Projects, Tasks & Billable Timesheets</h1>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Create Project</CardTitle>
            <CardDescription>Link Customer, Cost Centre & Billable Rate for job costing</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateProject} className="grid gap-2 md:grid-cols-3">
              <Input required placeholder="PRJ-001" value={code} onChange={(e) => setCode(e.target.value)} />
              <Input required placeholder="Project Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Internal / No Customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
              <Select value={costCentreId} onChange={(e) => setCostCentreId(e.target.value)}>
                <option value="">No Cost Centre</option>
                {costCentres.map((cc) => (
                  <option key={cc.id} value={cc.id}>{cc.code} — {cc.name}</option>
                ))}
              </Select>
              <Input value={budgetAmount} onChange={(e) => setBudgetAmount(e.target.value)} placeholder="Budget" />
              <div className="flex gap-2">
                <Input value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} placeholder="Rate/hr" />
                <Button type="submit">Create</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Log Billable Timesheet</CardTitle>
            <CardDescription>Track hours by consultant & task; approve and invoice in 1 click</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLogTimesheet} className="grid gap-2 md:grid-cols-3">
              <Select value={tsProjectId} onChange={(e) => setTsProjectId(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </Select>
              <Input required value={personName} onChange={(e) => setPersonName(e.target.value)} placeholder="Consultant" />
              <Input required value={taskName} onChange={(e) => setTaskName(e.target.value)} placeholder="Task" />
              <Input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
              <Input required value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Hours" />
              <div className="flex gap-2">
                <Input required value={billableRate} onChange={(e) => setBillableRate(e.target.value)} placeholder="Rate" />
                <Button type="submit">Log</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Active Projects</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {projects.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3">
                <div>
                  <div className="font-semibold">{p.code} — {p.name}</div>
                  <div className="text-muted-foreground">
                    Budget: {p.budgetAmount} | Rate: {p.hourlyRate}/hr | Logs: {p._count.timesheets}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{p.status}</Badge>
                  <Button size="sm" onClick={() => handleInvoiceTimesheets(p.id)}>
                    Invoice Approved Hours
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Timesheet Entries</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {timesheets.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
                <div>
                  <div className="font-semibold">{t.project.code} • {t.personName} — {t.taskName}</div>
                  <div className="text-muted-foreground">
                    {t.workDate.slice(0, 10)} | {t.hours} hrs @ {t.billableRate}/hr
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={t.status === "INVOICED" ? "success" : t.status === "APPROVED" ? "default" : "warning"}>
                    {t.status}
                  </Badge>
                  {t.status === "DRAFT" && (
                    <Button size="sm" variant="outline" onClick={() => handleApproveTimesheet(t.id)}>
                      Approve
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
