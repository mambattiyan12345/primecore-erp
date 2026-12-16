"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function LeaveAttendancePage() {
  const [periodMonth, setPeriodMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [leaveTypes, setLeaveTypes] = useState<Array<{ id: string; code: string; name: string; annualQuota: string }>>([]);
  const [leaveBalances, setLeaveBalances] = useState<Array<{ id: string; available: string; fiscalYear: string; person: { employeeCode: string; fullName: string }; leaveType: { code: string; name: string } }>>([]);
  const [leaveRequests, setLeaveRequests] = useState<Array<{ id: string; fromDate: string; toDate: string; days: string; status: string; reason: string | null; person: { employeeCode: string; fullName: string }; leaveType: { code: string } }>>([]);
  const [attendance, setAttendance] = useState<Array<{ id: string; periodMonth: string; totalDays: number; payableDays: string; lopDays: string; overtimeHrs: string; person: { employeeCode: string; fullName: string } }>>([]);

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
  }

  useEffect(() => {
    load(periodMonth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodMonth]);

  async function postAction(payload: Record<string, unknown>, msg: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/payroll/leave-attendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Operation failed");
      return;
    }
    setMessage(msg);
    await load(periodMonth);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Leave Management, Attendance & LOP Proration</h1>
          <p className="text-xs text-muted-foreground">Approved Attendance & LOP automatically prorates monthly Payslips</p>
        </div>
        <Input
          type="month"
          value={periodMonth}
          onChange={(e) => setPeriodMonth(e.target.value)}
          className="w-40"
        />
      </div>

      {error && <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}
      {message && <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">Define Leave Type & Quota</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postAction({ kind: "LEAVE_TYPE", code: ltCode, name: ltName, annualQuota: ltQuota }, "Leave type saved.");
              }}
              className="grid gap-2"
            >
              <div className="grid grid-cols-3 gap-2">
                <Input required value={ltCode} onChange={(e) => setLtCode(e.target.value)} placeholder="CL" />
                <Input required value={ltName} onChange={(e) => setLtName(e.target.value)} placeholder="Casual Leave" className="col-span-2" />
              </div>
              <div className="flex gap-2">
                <Input required value={ltQuota} onChange={(e) => setLtQuota(e.target.value)} placeholder="Annual Days" />
                <Button type="submit">Save Type</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Allocate Leave Balance</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postAction(
                  { kind: "ALLOCATE_BALANCE", personId, leaveTypeId, fiscalYear: "FY2026-27", available: allocBalance },
                  "Leave balance updated."
                );
              }}
              className="grid gap-2"
            >
              <Select value={personId} onChange={(e) => setPersonId(e.target.value)}>
                {people.map((p) => <option key={p.id} value={p.id}>{p.employeeCode} — {p.fullName}</option>)}
              </Select>
              <div className="flex gap-2">
                <Select value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
                  {leaveTypes.map((lt) => <option key={lt.id} value={lt.id}>{lt.code} — {lt.name}</option>)}
                </Select>
                <Input required value={allocBalance} onChange={(e) => setAllocBalance(e.target.value)} placeholder="Days" className="w-24" />
                <Button type="submit">Allocate</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Submit Leave Request</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postAction(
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
              }}
              className="grid gap-2"
            >
              <div className="grid grid-cols-2 gap-2">
                <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </div>
              <div className="flex gap-2">
                <Input value={leaveDays} onChange={(e) => setLeaveDays(e.target.value)} placeholder="Days" className="w-20" />
                <Input value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} placeholder="Reason" />
                <Button type="submit">Apply</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Record Monthly Attendance & LOP ({periodMonth})</CardTitle>
          <CardDescription>Sets payable days & overtime hours for Payroll Engine proration</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              postAction(
                { kind: "ATTENDANCE", personId: attPersonId, periodMonth, totalDays, payableDays, overtimeHrs },
                "Attendance saved for payroll proration."
              );
            }}
            className="grid gap-3 md:grid-cols-5"
          >
            <Select value={attPersonId} onChange={(e) => setAttPersonId(e.target.value)}>
              {people.map((p) => <option key={p.id} value={p.id}>{p.employeeCode} — {p.fullName}</option>)}
            </Select>
            <Input value={totalDays} onChange={(e) => setTotalDays(e.target.value)} placeholder="Month Days (30)" />
            <Input value={payableDays} onChange={(e) => setPayableDays(e.target.value)} placeholder="Payable Days" />
            <Input value={overtimeHrs} onChange={(e) => setOvertimeHrs(e.target.value)} placeholder="Overtime Hrs" />
            <Button type="submit">Save Attendance</Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">Leave Requests & Approvals</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {leaveRequests.map((lr) => (
              <div key={lr.id} className="flex items-center justify-between rounded border p-2">
                <div>
                  <div className="font-semibold">{lr.person.employeeCode} • {lr.leaveType.code} ({lr.days}d)</div>
                  <div className="text-muted-foreground">{lr.fromDate.slice(0, 10)} → {lr.toDate.slice(0, 10)}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant={lr.status === "APPROVED" ? "success" : lr.status === "REJECTED" ? "destructive" : "warning"}>
                    {lr.status}
                  </Badge>
                  {lr.status === "PENDING" && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => postAction({ kind: "DECIDE_LEAVE", leaveRequestId: lr.id, status: "APPROVED" }, "Leave approved.")}>Approve</Button>
                      <Button size="sm" variant="outline" onClick={() => postAction({ kind: "DECIDE_LEAVE", leaveRequestId: lr.id, status: "REJECTED" }, "Leave rejected.")}>Reject</Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Leave Balances (FY2026-27)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {leaveBalances.map((lb) => (
              <div key={lb.id} className="flex justify-between rounded border p-2">
                <span>{lb.person.employeeCode} — {lb.person.fullName}</span>
                <span><strong>{lb.leaveType.code}</strong>: {lb.available} days</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Attendance Sheet ({periodMonth})</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {attendance.map((a) => (
              <div key={a.id} className="flex justify-between rounded border p-2">
                <span>{a.person.employeeCode} — {a.person.fullName}</span>
                <span className="font-mono">Paid {a.payableDays}/{a.totalDays} | LOP {a.lopDays} | OT {a.overtimeHrs}h</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
