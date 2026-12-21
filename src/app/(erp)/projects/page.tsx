"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Briefcase, Clock, DollarSign, FileCheck2, Plus } from "lucide-react";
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
  formatDateShort,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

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

type ActiveTab = "PROJECTS" | "TIMESHEETS";

export default function ProjectsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [timesheets, setTimesheets] = useState<TimesheetRow[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [costCentres, setCostCentres] = useState<
    Array<{ id: string; code: string; name: string }>
  >([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("PROJECTS");

  const [projectDrawerOpen, setProjectDrawerOpen] = useState(false);
  const [timesheetDrawerOpen, setTimesheetDrawerOpen] = useState(false);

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
    setLoading(true);
    try {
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
    } finally {
      setLoading(false);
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
    setSubmitting(true);
    try {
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
      setProjectDrawerOpen(false);
      setMessage("Project created.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogTimesheet(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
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
      setTimesheetDrawerOpen(false);
      setMessage("Timesheet logged.");
      await load();
    } finally {
      setSubmitting(false);
    }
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

  const totalBudget = useMemo(
    () => projects.reduce((sum, p) => sum + Number(p.budgetAmount || 0), 0),
    [projects]
  );
  const totalHours = useMemo(
    () => timesheets.reduce((sum, t) => sum + Number(t.hours || 0), 0),
    [timesheets]
  );
  const totalBillableValue = useMemo(
    () =>
      timesheets.reduce(
        (sum, t) => sum + Number(t.hours || 0) * Number(t.billableRate || 0),
        0
      ),
    [timesheets]
  );
  const approvedEntries = useMemo(
    () => timesheets.filter((t) => t.status === "APPROVED").length,
    [timesheets]
  );

  const projectColumns: ColumnDef<ProjectRow>[] = [
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.code}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "Project Name",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      accessorKey: "budgetAmount",
      header: "Budget",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.budgetAmount || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.budgetAmount, currencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "hourlyRate",
      header: "Rate / hr",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.hourlyRate || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatCurrency(row.original.hourlyRate, currencyCode)}
        </span>
      ),
    },
    {
      id: "timesheets",
      header: "Logs",
      meta: { align: "right" },
      accessorFn: (row) => row._count.timesheets,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original._count.timesheets, 0)}
        </span>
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
      header: "Billing",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => (
        <Button size="xs" onClick={() => handleInvoiceTimesheets(row.original.id)}>
          Invoice Approved Hours
        </Button>
      ),
    },
  ];

  const timesheetColumns: ColumnDef<TimesheetRow>[] = [
    {
      id: "project",
      header: "Project",
      accessorFn: (row) => `${row.project.code} ${row.project.name}`,
      cell: ({ row }) => (
        <div>
          <div className="font-mono text-xs font-medium text-foreground">
            {row.original.project.code}
          </div>
          <div className="text-[11px] text-muted-foreground">{row.original.project.name}</div>
        </div>
      ),
    },
    {
      id: "consultant",
      header: "Consultant / Task",
      accessorFn: (row) => `${row.personName} ${row.taskName}`,
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.personName}</div>
          <div className="text-[11px] text-muted-foreground">{row.original.taskName}</div>
        </div>
      ),
    },
    {
      accessorKey: "workDate",
      header: "Work Date",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {formatDateShort(row.original.workDate.slice(0, 10))}
        </span>
      ),
    },
    {
      accessorKey: "hours",
      header: "Hours",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.hours || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.hours)}
        </span>
      ),
    },
    {
      accessorKey: "billableRate",
      header: "Rate / hr",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.billableRate || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatCurrency(row.original.billableRate, currencyCode)}
        </span>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.hours || 0) * Number(row.billableRate || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatCurrency(
            Number(row.original.hours || 0) * Number(row.original.billableRate || 0),
            currencyCode
          )}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.status === "INVOICED"
              ? "success"
              : row.original.status === "APPROVED"
              ? "default"
              : "warning"
          }
          dot
        >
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
        row.original.status === "DRAFT" ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => handleApproveTimesheet(row.original.id)}
          >
            Approve
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Projects & Timesheets"
        description="Track client projects linked to cost centres, log consultant billable hours, approve entries, and invoice approved timesheets in one click."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {projects.length} {projects.length === 1 ? "project" : "projects"}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={projects.length === 0}
              onClick={() => {
                setError(null);
                setTimesheetDrawerOpen(true);
              }}
            >
              <Clock className="h-3.5 w-3.5" />
              Log Timesheet
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setProjectDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Project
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
                <span>Projects</span>
                <Briefcase className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(projects.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Active &amp; internal jobs</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Budget</span>
                <DollarSign className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalBudget, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Across all projects</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Logged Hours</span>
                <Clock className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(totalHours)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {timesheets.length} entries recorded
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Billable Value</span>
                <FileCheck2 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalBillableValue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {approvedEntries} approved ready to bill
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTab("PROJECTS")}
          className={
            activeTab === "PROJECTS"
              ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
              : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          }
        >
          <span>Projects</span>
          <span
            className={
              activeTab === "PROJECTS"
                ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
            }
          >
            {projects.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("TIMESHEETS")}
          className={
            activeTab === "TIMESHEETS"
              ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
              : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          }
        >
          <span>Timesheet Entries</span>
          <span
            className={
              activeTab === "TIMESHEETS"
                ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
            }
          >
            {timesheets.length}
          </span>
        </button>
      </div>

      {activeTab === "PROJECTS" ? (
        <DataGrid
          columns={projectColumns}
          data={projects}
          loading={loading}
          searchPlaceholder="Search projects by code or name..."
          emptyTitle="No projects created yet"
          emptyDescription="Create a project linked to a customer and cost centre to start tracking billable hours."
          emptyAction={
            <Button size="sm" onClick={() => setProjectDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Project
            </Button>
          }
        />
      ) : (
        <DataGrid
          columns={timesheetColumns}
          data={timesheets}
          loading={loading}
          searchPlaceholder="Search timesheets by project, consultant, or task..."
          emptyTitle="No timesheet entries logged"
          emptyDescription="Log consultant hours on a project to approve and invoice them."
          emptyAction={
            projects.length > 0 ? (
              <Button size="sm" variant="outline" onClick={() => setTimesheetDrawerOpen(true)}>
                <Clock className="h-3.5 w-3.5" />
                Log Timesheet
              </Button>
            ) : undefined
          }
        />
      )}

      <SlideOver
        open={projectDrawerOpen}
        onClose={() => setProjectDrawerOpen(false)}
        title="Create Project"
        description="Link a customer, cost centre, budget, and billable rate for job costing."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setProjectDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-project-form" size="sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create Project"}
            </Button>
          </>
        }
      >
        <form id="create-project-form" onSubmit={handleCreateProject} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Project Code" htmlFor="prj-code" required>
              <Input
                id="prj-code"
                required
                placeholder="e.g. PRJ-001"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Project Name" htmlFor="prj-name" required>
              <Input
                id="prj-name"
                required
                placeholder="e.g. ERP Implementation"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Customer" htmlFor="prj-customer">
            <Select
              id="prj-customer"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <option value="">Internal / No Customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Cost Centre" htmlFor="prj-cc">
            <Select
              id="prj-cc"
              value={costCentreId}
              onChange={(e) => setCostCentreId(e.target.value)}
            >
              <option value="">No Cost Centre</option>
              {costCentres.map((cc) => (
                <option key={cc.id} value={cc.id}>
                  {cc.code} — {cc.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Budget (${currencyCode})`} htmlFor="prj-budget">
              <Input
                id="prj-budget"
                value={budgetAmount}
                onChange={(e) => setBudgetAmount(e.target.value)}
                placeholder="250000"
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Hourly Rate (${currencyCode})`} htmlFor="prj-rate">
              <Input
                id="prj-rate"
                value={hourlyRate}
                onChange={(e) => setHourlyRate(e.target.value)}
                placeholder="2500"
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      <SlideOver
        open={timesheetDrawerOpen}
        onClose={() => setTimesheetDrawerOpen(false)}
        title="Log Billable Timesheet"
        description="Track hours by consultant and task; approve entries and invoice them in one click."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTimesheetDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="log-timesheet-form"
              size="sm"
              disabled={submitting || !tsProjectId}
            >
              {submitting ? "Logging..." : "Log Hours"}
            </Button>
          </>
        }
      >
        <form id="log-timesheet-form" onSubmit={handleLogTimesheet} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Project" htmlFor="ts-project" required>
            <Select
              id="ts-project"
              value={tsProjectId}
              onChange={(e) => setTsProjectId(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Consultant" htmlFor="ts-person" required>
              <Input
                id="ts-person"
                required
                value={personName}
                onChange={(e) => setPersonName(e.target.value)}
                placeholder="Consultant 1"
              />
            </Field>
            <Field label="Work Date" htmlFor="ts-date" required>
              <Input
                id="ts-date"
                type="date"
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                required
              />
            </Field>
          </div>
          <Field label="Task" htmlFor="ts-task" required>
            <Input
              id="ts-task"
              required
              value={taskName}
              onChange={(e) => setTaskName(e.target.value)}
              placeholder="Implementation Consulting"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Hours" htmlFor="ts-hours" required>
              <Input
                id="ts-hours"
                required
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                placeholder="8"
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Billable Rate / hr (${currencyCode})`} htmlFor="ts-rate" required>
              <Input
                id="ts-rate"
                required
                value={billableRate}
                onChange={(e) => setBillableRate(e.target.value)}
                placeholder="2500"
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
