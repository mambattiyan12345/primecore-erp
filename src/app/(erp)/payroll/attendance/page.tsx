"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarCheck2, Clock, Plus, Settings2, UserMinus } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import {
  formatDateShort,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface LeaveRequestRow {
  id: string;
  fromDate: string;
  toDate: string;
  days: string;
  status: string;
  reason: string | null;
  person: { employeeCode: string; fullName: string };
  leaveType: { code: string };
}

interface AttendanceRow {
  id: string;
  periodMonth: string;
  totalDays: number;
  payableDays: string;
  lopDays: string;
  overtimeHrs: string;
  person: { employeeCode: string; fullName: string };
}

export default function LeaveAttendancePage() {
  const [periodMonth, setPeriodMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [leaveTypes, setLeaveTypes] = useState<Array<{ id: string; code: string; name: string; annualQuota: string }>>([]);
  const [leaveBalances, setLeaveBalances] = useState<
    Array<{
      id: string;
      available: string;
      fiscalYear: string;
      person: { employeeCode: string; fullName: string };
      leaveType: { code: string; name: string };
    }>
  >([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestRow[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [leaveRequestOpen, setLeaveRequestOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);

  // Forms
  const [ltCode, setLtCode] = useState("CL");
  const [ltName, setLtName] = useState("Casual Leave");
  const [ltQuota, setLtQuota] = useState("12");

  const [personId, setPersonId] = useState("");
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [allocBalance, setAllocBalance] = useState("12");

  const [fromDate, setFromDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveDays, setLeaveDays] = useState("1");
  const [leaveReason, setLeaveReason] = useState("Personal leave");

  const [attPersonId, setAttPersonId] = useState("");
  const [totalDays, setTotalDays] = useState("30");
  const [payableDays, setPayableDays] = useState("29");
  const [overtimeHrs, setOvertimeHrs] = useState("4");

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(month = periodMonth) {
    setLoading(true);
    try {
      const res = await fetch(`/api/payroll/leave-attendance?periodMonth=${encodeURIComponent(month)}`);
      if (res.ok) {
        const data = await res.json();
        setPeople(data.people ?? []);
        setLeaveTypes(data.leaveTypes ?? []);
        setLeaveBalances(data.leaveBalances ?? []);
        setLeaveRequests(data.leaveRequests ?? []);
        setAttendance(data.attendance ?? []);
        if (!personId && data.people?.[0]) setPersonId(data.people[0].id);
        if (!attPersonId && data.people?.[0]) setAttPersonId(data.people[0].id);
        if (!leaveTypeId && data.leaveTypes?.[0]) setLeaveTypeId(data.leaveTypes[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(periodMonth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodMonth]);

  async function postAction(payload: Record<string, unknown>, msg: string) {
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/payroll/leave-attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Operation failed");
        return false;
      }
      setMessage(msg);
      await load(periodMonth);
      return true;
    } finally {
      setSubmitting(false);
    }
  }

  const pendingLeaves = useMemo(
    () => leaveRequests.filter((lr) => lr.status === "PENDING").length,
    [leaveRequests]
  );
  const totalLopDays = useMemo(
    () => attendance.reduce((sum, a) => sum + (Number(a.lopDays) || 0), 0),
    [attendance]
  );
  const totalOtHrs = useMemo(
    () => attendance.reduce((sum, a) => sum + (Number(a.overtimeHrs) || 0), 0),
    [attendance]
  );

  const attendanceColumns: ColumnDef<AttendanceRow>[] = [
    {
      id: "employee",
      header: "Employee",
      accessorFn: (row) => `${row.person.employeeCode} ${row.person.fullName}`,
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.person.fullName}</div>
          <div className="font-mono text-[11px] text-muted-foreground">
            {row.original.person.employeeCode}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "periodMonth",
      header: "Period",
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">{row.original.periodMonth}</span>
      ),
    },
    {
      accessorKey: "totalDays",
      header: "Month Days",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {formatQuantity(row.original.totalDays)}
        </span>
      ),
    },
    {
      accessorKey: "payableDays",
      header: "Payable Days",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.payableDays) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatQuantity(row.original.payableDays)}
        </span>
      ),
    },
    {
      accessorKey: "lopDays",
      header: "LOP Days",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.lopDays) || 0,
      cell: ({ row }) => (
        <span
          className={
            Number(row.original.lopDays) > 0
              ? "font-mono text-xs font-medium tabular-nums text-destructive"
              : "font-mono text-xs tabular-nums text-muted-foreground"
          }
        >
          {formatQuantity(row.original.lopDays)}
        </span>
      ),
    },
    {
      accessorKey: "overtimeHrs",
      header: "Overtime (hrs)",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.overtimeHrs) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.overtimeHrs)}h
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leave Management & Attendance"
        description="Approved attendance, loss-of-pay (LOP), and overtime hours automatically prorate monthly payslips."
        actions={
          <>
            <Input
              type="month"
              aria-label="Period month"
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
              className="h-8 w-36 text-xs"
            />
            <Button type="button" size="sm" variant="outline" onClick={() => setConfigOpen(true)}>
              <Settings2 className="h-3.5 w-3.5" />
              Leave Quotas
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setLeaveRequestOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Request Leave
            </Button>
            <Button type="button" size="sm" onClick={() => setAttendanceOpen(true)}>
              <CalendarCheck2 className="h-3.5 w-3.5" />
              Record Attendance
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
              <CardTitle className="text-xs font-medium text-muted-foreground">Attendance Logged</CardTitle>
              <CalendarCheck2 className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {attendance.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Entries for {periodMonth}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Pending Approvals</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {pendingLeaves}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Leave requests awaiting review</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Total LOP Days</CardTitle>
              <UserMinus className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(totalLopDays)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Deducted from payable days</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Overtime Logged</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(totalOtHrs)} hrs
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{leaveTypes.length} leave types active</p>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={attendanceColumns}
        data={attendance}
        loading={loading}
        searchPlaceholder="Search attendance sheet by employee code or name..."
        emptyTitle="No attendance recorded for this month"
        emptyDescription={`Record payable days, LOP, and overtime for ${periodMonth} to prorate payroll runs.`}
        emptyAction={
          <Button size="sm" onClick={() => setAttendanceOpen(true)}>
            <CalendarCheck2 className="h-3.5 w-3.5" />
            Record Attendance
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Leave Requests &amp; Approvals</CardTitle>
            <CardDescription>Approve or reject pending employee leave applications</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : leaveRequests.length === 0 ? (
              <p className="text-xs text-muted-foreground">No leave requests submitted.</p>
            ) : (
              leaveRequests.map((lr) => (
                <div
                  key={lr.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="font-medium text-foreground">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {lr.person.employeeCode}
                      </span>{" "}
                      {lr.person.fullName}
                      <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                        {lr.leaveType.code} ({formatQuantity(lr.days)}d)
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {formatDateShort(lr.fromDate)} → {formatDateShort(lr.toDate)}
                      {lr.reason ? ` · ${lr.reason}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={statusBadgeVariant(lr.status)} dot>
                      {humanizeEnum(lr.status)}
                    </Badge>
                    {lr.status === "PENDING" && (
                      <>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            postAction(
                              { kind: "DECIDE_LEAVE", leaveRequestId: lr.id, status: "APPROVED" },
                              "Leave approved."
                            )
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            postAction(
                              { kind: "DECIDE_LEAVE", leaveRequestId: lr.id, status: "REJECTED" },
                              "Leave rejected."
                            )
                          }
                        >
                          Reject
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Leave Balances (FY2026-27)</CardTitle>
            <CardDescription>Available days allocated per employee and leave category</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : leaveBalances.length === 0 ? (
              <p className="text-xs text-muted-foreground">No leave balances allocated yet.</p>
            ) : (
              <div className="divide-y divide-border rounded-md border border-border text-xs">
                {leaveBalances.map((lb) => (
                  <div key={lb.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <div>
                      <div className="font-medium text-foreground">{lb.person.fullName}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {lb.person.employeeCode} · {lb.leaveType.name}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <Badge variant="outline" className="mr-2 font-mono">
                        {lb.leaveType.code}
                      </Badge>
                      <span className="font-semibold text-foreground">
                        {formatQuantity(lb.available)} days
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <SlideOver
        open={attendanceOpen}
        onClose={() => setAttendanceOpen(false)}
        title={`Record Attendance (${periodMonth})`}
        description="Set payable days and overtime hours for payroll engine proration."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setAttendanceOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="attendance-form" size="sm" disabled={submitting || !attPersonId}>
              {submitting ? "Saving..." : "Save Attendance"}
            </Button>
          </>
        }
      >
        <form
          id="attendance-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await postAction(
              { kind: "ATTENDANCE", personId: attPersonId, periodMonth, totalDays, payableDays, overtimeHrs },
              "Attendance saved for payroll proration."
            );
            if (ok) setAttendanceOpen(false);
          }}
          className="space-y-4"
        >
          <Field label="Employee" htmlFor="att-person" required>
            <Select id="att-person" value={attPersonId} onChange={(e) => setAttPersonId(e.target.value)}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.employeeCode} — {p.fullName}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Total Month Days" htmlFor="att-total" required>
              <Input
                id="att-total"
                value={totalDays}
                onChange={(e) => setTotalDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Payable Days" htmlFor="att-payable" required>
              <Input
                id="att-payable"
                value={payableDays}
                onChange={(e) => setPayableDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field label="Overtime Hours" htmlFor="att-ot">
            <Input
              id="att-ot"
              value={overtimeHrs}
              onChange={(e) => setOvertimeHrs(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={leaveRequestOpen}
        onClose={() => setLeaveRequestOpen(false)}
        title="Submit Leave Request"
        description="Creates a pending leave application for approval."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setLeaveRequestOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="leave-request-form"
              size="sm"
              disabled={submitting || !personId || !leaveTypeId}
            >
              {submitting ? "Submitting..." : "Apply Leave"}
            </Button>
          </>
        }
      >
        <form
          id="leave-request-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await postAction(
              {
                kind: "LEAVE_REQUEST",
                personId,
                leaveTypeId,
                fromDate,
                toDate,
                days: leaveDays,
                reason: leaveReason,
              },
              "Leave request submitted."
            );
            if (ok) setLeaveRequestOpen(false);
          }}
          className="space-y-4"
        >
          <Field label="Employee" htmlFor="lr-person" required>
            <Select id="lr-person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.employeeCode} — {p.fullName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Leave Type" htmlFor="lr-type" required>
            <Select id="lr-type" value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
              {leaveTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {lt.code} — {lt.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="From Date" htmlFor="lr-from" required>
              <Input id="lr-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </Field>
            <Field label="To Date" htmlFor="lr-to" required>
              <Input id="lr-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Days" htmlFor="lr-days" required>
              <Input
                id="lr-days"
                value={leaveDays}
                onChange={(e) => setLeaveDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Reason" htmlFor="lr-reason">
              <Input id="lr-reason" value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} />
            </Field>
          </div>
        </form>
      </SlideOver>

      <Modal
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        title="Leave Types & Balance Allocation"
        description="Define annual quotas and allocate fiscal year leave balances to employees."
        size="lg"
      >
        <div className="space-y-5">
          <div className="rounded-lg border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold text-foreground">Define Leave Type &amp; Quota</div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postAction(
                  { kind: "LEAVE_TYPE", code: ltCode, name: ltName, annualQuota: ltQuota },
                  "Leave type saved."
                );
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Code" htmlFor="lt-code" required>
                  <Input
                    id="lt-code"
                    required
                    value={ltCode}
                    onChange={(e) => setLtCode(e.target.value)}
                    placeholder="CL"
                    className="font-mono"
                  />
                </Field>
                <Field label="Leave Name" htmlFor="lt-name" required>
                  <Input
                    id="lt-name"
                    required
                    value={ltName}
                    onChange={(e) => setLtName(e.target.value)}
                    placeholder="Casual Leave"
                  />
                </Field>
              </div>
              <Field label="Annual Quota (Days)" htmlFor="lt-quota" required>
                <div className="flex gap-2">
                  <Input
                    id="lt-quota"
                    required
                    value={ltQuota}
                    onChange={(e) => setLtQuota(e.target.value)}
                    className="text-right font-mono tabular-nums"
                  />
                  <Button type="submit" size="sm" disabled={submitting}>
                    Save Type
                  </Button>
                </div>
              </Field>
            </form>
          </div>

          <div className="rounded-lg border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold text-foreground">Allocate Leave Balance</div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postAction(
                  {
                    kind: "ALLOCATE_BALANCE",
                    personId,
                    leaveTypeId,
                    fiscalYear: "FY2026-27",
                    available: allocBalance,
                  },
                  "Leave balance updated."
                );
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Employee" htmlFor="ab-person" required>
                  <Select id="ab-person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.employeeCode} — {p.fullName}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Leave Type" htmlFor="ab-type" required>
                  <Select id="ab-type" value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
                    {leaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.code} — {lt.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Available Days (FY2026-27)" htmlFor="ab-days" required>
                <div className="flex gap-2">
                  <Input
                    id="ab-days"
                    required
                    value={allocBalance}
                    onChange={(e) => setAllocBalance(e.target.value)}
                    className="text-right font-mono tabular-nums"
                  />
                  <Button type="submit" size="sm" disabled={submitting || !personId || !leaveTypeId}>
                    Allocate
                  </Button>
                </div>
              </Field>
            </form>
          </div>
        </div>
      </Modal>
    </div>
  );
}
