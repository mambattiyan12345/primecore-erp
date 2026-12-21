"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, CalendarPlus, FileText, User } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency, formatQuantity, humanizeEnum } from "@/lib/ui/formatters";

interface PayslipRow {
  id: string;
  runNumber: string;
  periodMonth: string;
  grossEarnings: string;
  tdsWithheld: string;
  netPayable: string;
}

export default function EssPortalPage() {
  const { organization } = useErp();
  const currency = organization.baseCurrencyCode;

  const [people, setPeople] = useState<
    Array<{
      id: string;
      employeeCode: string;
      fullName: string;
      workerType: string;
      monthlyCtcOrFee: string;
      pan: string | null;
      uanNumber: string | null;
    }>
  >([]);
  const [selectedPersonId, setSelectedPersonId] = useState("");
  const [leaveTypes, setLeaveTypes] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [leaveBalances, setLeaveBalances] = useState<
    Array<{
      id: string;
      available: string;
      person: { employeeCode: string };
      leaveType: { code: string; name: string };
    }>
  >([]);
  const [runs, setRuns] = useState<
    Array<{
      id: string;
      runNumber: string;
      periodMonth: string;
      payslips: Array<{
        id: string;
        grossEarnings: string;
        netPayable: string;
        tdsWithheld: string;
        person: { employeeCode: string; fullName: string };
      }>;
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);

  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [fromDate, setFromDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [days, setDays] = useState("1");
  const [reason, setReason] = useState("Self-service leave request");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [pRes, laRes, rRes] = await Promise.all([
        fetch("/api/payroll/people"),
        fetch("/api/payroll/leave-attendance"),
        fetch("/api/payroll/runs"),
      ]);
      if (pRes.ok) {
        const pd = await pRes.json();
        setPeople(pd.people ?? []);
        if (!selectedPersonId && pd.people?.[0]) setSelectedPersonId(pd.people[0].id);
      }
      if (laRes.ok) {
        const lad = await laRes.json();
        setLeaveTypes(lad.leaveTypes ?? []);
        setLeaveBalances(lad.leaveBalances ?? []);
        if (!leaveTypeId && lad.leaveTypes?.[0]) setLeaveTypeId(lad.leaveTypes[0].id);
      }
      if (rRes.ok) {
        const rd = await rRes.json();
        setRuns(rd.runs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const person = people.find((p) => p.id === selectedPersonId);
  const myBalances = useMemo(
    () => leaveBalances.filter((lb) => lb.person.employeeCode === person?.employeeCode),
    [leaveBalances, person?.employeeCode]
  );
  const myPayslips = useMemo<PayslipRow[]>(
    () =>
      runs.flatMap((r) =>
        r.payslips
          .filter((ps) => ps.person.employeeCode === person?.employeeCode)
          .map((ps) => ({
            id: ps.id,
            runNumber: r.runNumber,
            periodMonth: r.periodMonth,
            grossEarnings: ps.grossEarnings,
            tdsWithheld: ps.tdsWithheld,
            netPayable: ps.netPayable,
          }))
      ),
    [runs, person?.employeeCode]
  );

  async function handleApplyLeave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/payroll/leave-attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "LEAVE_REQUEST",
          personId: selectedPersonId,
          leaveTypeId,
          fromDate,
          toDate,
          days,
          reason,
        }),
      });
      if (res.ok) {
        setMessage("Leave request sent for manager approval.");
        setLeaveOpen(false);
        await load();
      } else {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to submit leave request");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const payslipColumns: ColumnDef<PayslipRow>[] = [
    {
      accessorKey: "periodMonth",
      header: "Period",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.periodMonth}
        </span>
      ),
    },
    {
      accessorKey: "runNumber",
      header: "Payroll Run",
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">{row.original.runNumber}</span>
      ),
    },
    {
      accessorKey: "grossEarnings",
      header: "Gross Earnings",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.grossEarnings) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.grossEarnings, currency)}
        </span>
      ),
    },
    {
      accessorKey: "tdsWithheld",
      header: "Tax Withheld",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.tdsWithheld) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatCurrency(row.original.tdsWithheld, currency)}
        </span>
      ),
    },
    {
      accessorKey: "netPayable",
      header: "Net Payable",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.netPayable) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
          {formatCurrency(row.original.netPayable, currency)}
        </span>
      ),
    },
    {
      id: "action",
      header: "Payslip",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => (
        <Link
          href={`/print/payslip/${row.original.id}`}
          target="_blank"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <FileText className="h-3 w-3" />
          Download / Print
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Employee Self-Service Portal"
        description="View payslips, tax identifiers, leave balances, and submit quick leave applications."
        actions={
          <>
            <Select
              aria-label="Select employee"
              value={selectedPersonId}
              onChange={(e) => setSelectedPersonId(e.target.value)}
              className="h-8 w-64 text-xs"
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.employeeCode} — {p.fullName}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              size="sm"
              disabled={!selectedPersonId || leaveTypes.length === 0}
              onClick={() => setLeaveOpen(true)}
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              Request Leave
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
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-44 w-full rounded-lg" />
          <Skeleton className="h-44 w-full rounded-lg" />
        </div>
      ) : person ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-2">
              <div className="space-y-1">
                <CardTitle>{person.fullName}</CardTitle>
                <CardDescription className="font-mono">{person.employeeCode}</CardDescription>
              </div>
              <Badge variant="outline" dot>
                {humanizeEnum(person.workerType)}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="rounded-md border border-border bg-muted/30 p-2.5">
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Monthly CTC / Fee
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {formatCurrency(person.monthlyCtcOrFee, currency)}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-muted/30 p-2.5">
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Tax Identifiers
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-foreground">
                    PAN: {person.pan ?? "Not updated"}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    UAN: {person.uanNumber ?? "—"}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-4 pt-1">
                <Link
                  href="/payroll/poi"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  Update POI Declaration
                  <ArrowRight className="h-3 w-3" />
                </Link>
                <Link
                  href="/spend/expenses"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  Submit Expense Claim
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Leave Balances</CardTitle>
              <CardDescription>Remaining allocated quota for the current fiscal year</CardDescription>
            </CardHeader>
            <CardContent>
              {myBalances.length === 0 ? (
                <p className="text-xs text-muted-foreground">No leave quota allocated yet.</p>
              ) : (
                <div className="divide-y divide-border rounded-md border border-border text-xs">
                  {myBalances.map((b) => (
                    <div key={b.id} className="flex items-center justify-between px-3 py-2.5">
                      <div>
                        <span className="font-medium text-foreground">{b.leaveType.name}</span>{" "}
                        <span className="font-mono text-[11px] text-muted-foreground">
                          ({b.leaveType.code})
                        </span>
                      </div>
                      <span className="font-mono font-semibold tabular-nums text-foreground">
                        {formatQuantity(b.available)} days
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <User className="h-5 w-5 text-muted-foreground" />
            <div className="text-sm font-medium text-foreground">No workforce profiles found</div>
            <p className="text-xs text-muted-foreground">
              Onboard employees first to access the self-service portal.
            </p>
          </CardContent>
        </Card>
      )}

      <DataGrid
        columns={payslipColumns}
        data={myPayslips}
        loading={loading}
        searchPlaceholder="Search payslips by period or payroll run..."
        emptyTitle="No payslips generated yet"
        emptyDescription="Payslips will appear here once payroll runs are executed for this employee."
      />

      <SlideOver
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        title="Quick Leave Request"
        description="Routes directly to Payroll / HR approvals."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setLeaveOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="ess-leave-form"
              size="sm"
              disabled={submitting || !selectedPersonId || !leaveTypeId}
            >
              {submitting ? "Submitting..." : "Apply Leave"}
            </Button>
          </>
        }
      >
        <form id="ess-leave-form" onSubmit={handleApplyLeave} className="space-y-4">
          <Field label="Leave Type" htmlFor="ess-lt" required>
            <Select id="ess-lt" value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
              {leaveTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {lt.code} — {lt.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="From Date" htmlFor="ess-from" required>
              <Input
                id="ess-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </Field>
            <Field label="To Date" htmlFor="ess-to" required>
              <Input
                id="ess-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Days" htmlFor="ess-days" required>
              <Input
                id="ess-days"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Reason" htmlFor="ess-reason">
              <Input
                id="ess-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
