"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function EssPortalPage() {
  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string; workerType: string; monthlyCtcOrFee: string; pan: string | null; uanNumber: string | null }>>([]);
  const [selectedPersonId, setSelectedPersonId] = useState("");
  const [leaveTypes, setLeaveTypes] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [leaveBalances, setLeaveBalances] = useState<Array<{ id: string; available: string; person: { employeeCode: string }; leaveType: { code: string; name: string } }>>([]);
  const [runs, setRuns] = useState<Array<{ id: string; runNumber: string; periodMonth: string; payslips: Array<{ id: string; grossEarnings: string; netPayable: string; tdsWithheld: string; person: { employeeCode: string; fullName: string } }> }>>([]);

  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [fromDate, setFromDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [days, setDays] = useState("1");
  const [reason, setReason] = useState("Self-service leave request");
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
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
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const person = people.find((p) => p.id === selectedPersonId);
  const myBalances = leaveBalances.filter((lb) => lb.person.employeeCode === person?.employeeCode);
  const myPayslips = runs.flatMap((r) =>
    r.payslips
      .filter((ps) => ps.person.employeeCode === person?.employeeCode)
      .map((ps) => ({ ...ps, runNumber: r.runNumber, periodMonth: r.periodMonth }))
  );

  async function handleApplyLeave(e: React.FormEvent) {
    e.preventDefault();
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
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Employee Self-Service (ESS) Portal</h1>
          <p className="text-xs text-muted-foreground">View Payslips, Form-16/POI declarations, Leave Balances & submit Expense Claims</p>
        </div>
        <Select value={selectedPersonId} onChange={(e) => setSelectedPersonId(e.target.value)} className="w-64">
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.employeeCode} — {p.fullName}</option>
          ))}
        </Select>
      </div>

      {message && (
        <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      )}

      {person && (
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader><CardTitle className="text-sm">My Profile & Tax Identifiers</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 text-xs">
              <div><strong>Name:</strong> {person.fullName} ({person.employeeCode})</div>
              <div><strong>Category:</strong> <Badge variant="outline">{person.workerType}</Badge></div>
              <div><strong>Monthly CTC / Fee:</strong> {person.monthlyCtcOrFee}</div>
              <div><strong>PAN:</strong> {person.pan ?? "Not updated"} | <strong>UAN:</strong> {person.uanNumber ?? "—"}</div>
              <div className="flex gap-2 pt-2">
                <Link href="/payroll/poi" className="text-primary hover:underline">Update POI Declaration →</Link>
                <Link href="/spend/expenses" className="text-primary hover:underline">Submit Expense Claim →</Link>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">My Leave Balances</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {myBalances.length === 0 ? (
                <div className="text-muted-foreground">No leave quota allocated yet.</div>
              ) : (
                myBalances.map((b) => (
                  <div key={b.id} className="flex justify-between rounded border p-2">
                    <span>{b.leaveType.name} ({b.leaveType.code})</span>
                    <strong>{b.available} days</strong>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Quick Leave Request</CardTitle>
              <CardDescription>Routes to Payroll/HR Approval</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleApplyLeave} className="grid gap-2">
                <Select value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
                  {leaveTypes.map((lt) => <option key={lt.id} value={lt.id}>{lt.code} — {lt.name}</option>)}
                </Select>
                <div className="grid grid-cols-2 gap-2">
                  <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                  <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                </div>
                <div className="flex gap-2">
                  <Input value={days} onChange={(e) => setDays(e.target.value)} placeholder="Days" className="w-20" />
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" />
                  <Button type="submit" size="sm">Apply</Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader><CardTitle className="text-sm">My Payslips & Tax Summary</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {myPayslips.length === 0 ? (
            <div className="text-muted-foreground">No payslips generated yet for this person.</div>
          ) : (
            myPayslips.map((ps) => (
              <div key={ps.id} className="flex items-center justify-between rounded border p-2.5">
                <span>
                  <strong>{ps.periodMonth}</strong> ({ps.runNumber}) — Gross: {ps.grossEarnings} | TDS: {ps.tdsWithheld} | Net: <strong>{ps.netPayable}</strong>
                </span>
                <Link href={`/print/payslip/${ps.id}`} target="_blank" className="text-primary hover:underline">
                  Download / Print Payslip
                </Link>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
