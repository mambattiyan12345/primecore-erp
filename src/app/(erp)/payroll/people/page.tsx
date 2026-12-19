"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";

interface PersonRow {
  id: string;
  employeeCode: string;
  fullName: string;
  workerType: string;
  monthlyCtcOrFee: string;
  epfApplicable: boolean;
  epfWageCeiling: string;
  contractorTdsRatePct: string;
  pan: string | null;
  uanNumber: string | null;
  bankAccountNumber: string | null;
  ifscCode: string | null;
  department: { code: string; name: string } | null;
  designation: { code: string; name: string } | null;
  salaryStructure: { code: string; name: string } | null;
}

export default function PeoplePage() {
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [designations, setDesignations] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [salaryStructures, setSalaryStructures] = useState<Array<{ id: string; code: string; name: string; lines: Array<{ percentOfCtc: string; fixedAmount: string; component: { code: string } }> }>>([]);
  const [costCentres, setCostCentres] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [components, setComponents] = useState<Array<{ id: string; code: string; name: string; kind: string }>>([]);
  const [revisions, setRevisions] = useState<Array<{ id: string; effectiveDate: string; previousCtc: string; newCtc: string; reason: string | null; person: { employeeCode: string; fullName: string } }>>([]);

  // Onboarding
  const [employeeCode, setEmployeeCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [workerType, setWorkerType] = useState("EMPLOYEE");
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [costCentreId, setCostCentreId] = useState("");
  const [salaryStructureId, setSalaryStructureId] = useState("");
  const [monthlyCtcOrFee, setMonthlyCtcOrFee] = useState("60000");
  const [epfWageCeiling, setEpfWageCeiling] = useState("25000");
  const [epfApplicable, setEpfApplicable] = useState(true);
  const [esiApplicable, setEsiApplicable] = useState(false);
  const [ptApplicable, setPtApplicable] = useState(true);
  const [pan, setPan] = useState("");
  const [uanNumber, setUanNumber] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [ifscCode, setIfscCode] = useState("");

  // Org Structure + Salary Structure + Revision
  const [deptCode, setDeptCode] = useState("");
  const [deptName, setDeptName] = useState("");
  const [desigCode, setDesigCode] = useState("");
  const [desigName, setDesigName] = useState("");
  const [structCode, setStructCode] = useState("");
  const [structName, setStructName] = useState("");
  const [structCompId, setStructCompId] = useState("");
  const [structPct, setStructPct] = useState("50");
  const [revPersonId, setRevPersonId] = useState("");
  const [revCtc, setRevCtc] = useState("75000");
  const [revReason, setRevReason] = useState("Annual Appraisal");

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [pRes, rRes] = await Promise.all([
        fetch("/api/payroll/people"),
        fetch("/api/payroll/runs"),
      ]);
      if (pRes.ok) {
        const data = await pRes.json();
        setPeople(data.people ?? []);
        setDepartments(data.departments ?? []);
        setDesignations(data.designations ?? []);
        setSalaryStructures(data.salaryStructures ?? []);
        setCostCentres(data.costCentres ?? []);
        setRevisions(data.revisions ?? []);
        if (!revPersonId && data.people?.[0]) setRevPersonId(data.people[0].id);
      }
      if (rRes.ok) {
        const rd = await rRes.json();
        setComponents(rd.salaryComponents ?? []);
        if (!structCompId && rd.salaryComponents?.[0]) setStructCompId(rd.salaryComponents[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function postPeople(payload: Record<string, unknown>, successText: string) {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/payroll/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "People operation failed");
      return false;
    }
    setMessage(successText);
    await load();
    return true;
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const ok = await postPeople(
      {
        employeeCode,
        fullName,
        email,
        workerType,
        departmentId: departmentId || null,
        designationId: designationId || null,
        costCentreId: costCentreId || null,
        salaryStructureId: salaryStructureId || null,
        dateOfJoining: new Date().toISOString().slice(0, 10),
        monthlyCtcOrFee,
        epfApplicable,
        epfWageCeiling,
        esiApplicable,
        ptApplicable,
        pan: pan || undefined,
        uanNumber: uanNumber || undefined,
        bankAccountNumber: bankAccountNumber || undefined,
        ifscCode: ifscCode || undefined,
      },
      "Person onboarded."
    );
    if (ok) {
      setEmployeeCode("");
      setFullName("");
      setEmail("");
      setPan("");
      setUanNumber("");
      setBankAccountNumber("");
      setIfscCode("");
    }
  }

  const columns: ColumnDef<PersonRow>[] = [
    { accessorKey: "employeeCode", header: "Code" },
    { accessorKey: "fullName", header: "Name" },
    { accessorKey: "workerType", header: "Category", cell: ({ row }) => <Badge variant="outline">{row.original.workerType}</Badge> },
    {
      id: "orgRole",
      header: "Dept / Role",
      cell: ({ row }) => `${row.original.department?.name ?? "—"} / ${row.original.designation?.name ?? "—"}`,
    },
    { accessorKey: "monthlyCtcOrFee", header: "Monthly CTC / Fee" },
    { accessorKey: "epfWageCeiling", header: "EPF Ceiling" },
    {
      id: "statutory",
      header: "PAN / UAN / Bank",
      cell: ({ row }) => (
        <span className="font-mono text-[11px]">
          {[row.original.pan, row.original.uanNumber, row.original.bankAccountNumber].filter(Boolean).join(" | ") || "—"}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Unified Workforce, Org Masters & Salary Structures</h1>
        <p className="text-xs text-muted-foreground">Employees, Contractors, Salespersons & Shopfloor Workers • Default India EPF ceiling ₹25,000</p>
      </div>

      {error && <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}
      {message && <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">Create Department</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await postPeople({ kind: "DEPARTMENT", code: deptCode, name: deptName }, "Department saved.")) {
                  setDeptCode("");
                  setDeptName("");
                }
              }}
              className="flex gap-2"
            >
              <Input required placeholder="ENG" value={deptCode} onChange={(e) => setDeptCode(e.target.value)} className="w-24" />
              <Input required placeholder="Engineering" value={deptName} onChange={(e) => setDeptName(e.target.value)} />
              <Button type="submit" size="sm">Add</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Create Designation</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await postPeople({ kind: "DESIGNATION", code: desigCode, name: desigName }, "Designation saved.")) {
                  setDesigCode("");
                  setDesigName("");
                }
              }}
              className="flex gap-2"
            >
              <Input required placeholder="SR_ENG" value={desigCode} onChange={(e) => setDesigCode(e.target.value)} className="w-28" />
              <Input required placeholder="Senior Engineer" value={desigName} onChange={(e) => setDesigName(e.target.value)} />
              <Button type="submit" size="sm">Add</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Create Salary Structure</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!structCompId) {
                  setError("Load Regime Pay Head Presets on Payroll Runs first.");
                  return;
                }
                if (
                  await postPeople(
                    {
                      kind: "SALARY_STRUCTURE",
                      code: structCode,
                      name: structName,
                      lines: [{ componentId: structCompId, percentOfCtc: structPct, fixedAmount: "0" }],
                    },
                    "Salary Structure saved."
                  )
                ) {
                  setStructCode("");
                  setStructName("");
                }
              }}
              className="grid grid-cols-2 gap-2"
            >
              <Input required placeholder="STD-IND" value={structCode} onChange={(e) => setStructCode(e.target.value)} />
              <Input required placeholder="Structure Name" value={structName} onChange={(e) => setStructName(e.target.value)} />
              <Select value={structCompId} onChange={(e) => setStructCompId(e.target.value)}>
                {components.map((c) => (
                  <option key={c.id} value={c.id}>{c.code}</option>
                ))}
              </Select>
              <div className="flex gap-1">
                <Input value={structPct} onChange={(e) => setStructPct(e.target.value)} placeholder="% CTC" />
                <Button type="submit" size="sm">Save</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Onboard Person (Full Statutory & Bank Profile)</CardTitle>
          <CardDescription>Assign Department, Designation, Salary Structure, PAN, UAN, Bank & Statutory Toggles</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="grid gap-2 md:grid-cols-5">
              <Input required placeholder="Code (EMP-002)" value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} />
              <Input required placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              <Input type="email" placeholder="Email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Select value={workerType} onChange={(e) => setWorkerType(e.target.value)}>
                <option value="EMPLOYEE">Employee</option>
                <option value="CONTRACTOR">Contractor</option>
                <option value="SALESPERSON">Salesperson</option>
                <option value="SHOPFLOOR_WORKER">Shopfloor Worker</option>
              </Select>
              <Input required placeholder="Monthly CTC / Fee" value={monthlyCtcOrFee} onChange={(e) => setMonthlyCtcOrFee(e.target.value)} />
            </div>

            <div className="grid gap-2 md:grid-cols-4">
              <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">Select Department...</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <Select value={designationId} onChange={(e) => setDesignationId(e.target.value)}>
                <option value="">Select Designation...</option>
                {designations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <Select value={costCentreId} onChange={(e) => setCostCentreId(e.target.value)}>
                <option value="">Cost Centre...</option>
                {costCentres.map((cc) => <option key={cc.id} value={cc.id}>{cc.code} — {cc.name}</option>)}
              </Select>
              <Select value={salaryStructureId} onChange={(e) => setSalaryStructureId(e.target.value)}>
                <option value="">Salary Structure...</option>
                {salaryStructures.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
              </Select>
            </div>

            <div className="grid gap-2 md:grid-cols-6">
              <Input placeholder="PAN / Tax ID" value={pan} onChange={(e) => setPan(e.target.value)} />
              <Input placeholder="UAN / SSN" value={uanNumber} onChange={(e) => setUanNumber(e.target.value)} />
              <Input placeholder="Bank Acct #" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} />
              <Input placeholder="IFSC / Routing" value={ifscCode} onChange={(e) => setIfscCode(e.target.value)} />
              <Input placeholder="EPF Ceiling (25000)" value={epfWageCeiling} onChange={(e) => setEpfWageCeiling(e.target.value)} />
              <Button type="submit">Add Person</Button>
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={epfApplicable} onChange={(e) => setEpfApplicable(e.target.checked)} />
                EPF Applicable
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={esiApplicable} onChange={(e) => setEsiApplicable(e.target.checked)} />
                ESI Applicable
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={ptApplicable} onChange={(e) => setPtApplicable(e.target.checked)} />
                Professional Tax Applicable
              </label>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <DataGrid columns={columns} data={people} loading={loading} searchPlaceholder="Search workforce..." />
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Revise Compensation</CardTitle>
            <CardDescription>Logs effective-dated Salary Revision history</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await postPeople(
                  {
                    kind: "REVISION",
                    personId: revPersonId,
                    effectiveDate: new Date().toISOString().slice(0, 10),
                    newCtc: revCtc,
                    reason: revReason,
                  },
                  "Salary Revision posted."
                );
              }}
              className="space-y-2"
            >
              <Select value={revPersonId} onChange={(e) => setRevPersonId(e.target.value)}>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>{p.employeeCode} — {p.fullName} ({p.monthlyCtcOrFee})</option>
                ))}
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <Input required value={revCtc} onChange={(e) => setRevCtc(e.target.value)} placeholder="New CTC" />
                <Input value={revReason} onChange={(e) => setRevReason(e.target.value)} placeholder="Reason" />
              </div>
              <Button type="submit" size="sm" className="w-full">Apply Revision</Button>
            </form>

            <div className="space-y-1.5 text-xs">
              <div className="font-semibold">Recent Revisions</div>
              {revisions.slice(0, 5).map((r) => (
                <div key={r.id} className="rounded border p-2">
                  <div className="font-medium">{r.person.employeeCode} — {r.person.fullName}</div>
                  <div className="text-muted-foreground">
                    {r.previousCtc} → <strong>{r.newCtc}</strong> ({r.effectiveDate.slice(0, 10)}) {r.reason ? `• ${r.reason}` : ""}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
