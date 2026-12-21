"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Building2, Briefcase, Layers, Plus, TrendingUp, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { Skeleton, KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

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

const WORKER_FILTERS = ["ALL", "EMPLOYEE", "CONTRACTOR", "SALESPERSON", "SHOPFLOOR_WORKER"] as const;

export default function PeoplePage() {
  const { organization, activeTaxRegime } = useErp();
  const currency = organization.baseCurrencyCode;
  const taxMeta = TAX_REGIMES[activeTaxRegime];
  const isIndia = activeTaxRegime === "INDIA_GST";

  const [people, setPeople] = useState<PersonRow[]>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [designations, setDesignations] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [salaryStructures, setSalaryStructures] = useState<
    Array<{
      id: string;
      code: string;
      name: string;
      lines: Array<{ percentOfCtc: string; fixedAmount: string; component: { code: string } }>;
    }>
  >([]);
  const [costCentres, setCostCentres] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [components, setComponents] = useState<Array<{ id: string; code: string; name: string; kind: string }>>([]);
  const [revisions, setRevisions] = useState<
    Array<{
      id: string;
      effectiveDate: string;
      previousCtc: string;
      newCtc: string;
      reason: string | null;
      person: { employeeCode: string; fullName: string };
    }>
  >([]);

  const [workerFilter, setWorkerFilter] = useState<(typeof WORKER_FILTERS)[number]>("ALL");
  const [onboardOpen, setOnboardOpen] = useState(false);
  const [orgModalOpen, setOrgModalOpen] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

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
    setSubmitting(true);
    try {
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
    } finally {
      setSubmitting(false);
    }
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
      "Person onboarded successfully."
    );
    if (ok) {
      setEmployeeCode("");
      setFullName("");
      setEmail("");
      setPan("");
      setUanNumber("");
      setBankAccountNumber("");
      setIfscCode("");
      setOnboardOpen(false);
    }
  }

  const filteredPeople = useMemo(() => {
    if (workerFilter === "ALL") return people;
    return people.filter((p) => p.workerType === workerFilter);
  }, [people, workerFilter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: people.length };
    for (const p of people) {
      map[p.workerType] = (map[p.workerType] ?? 0) + 1;
    }
    return map;
  }, [people]);

  const totalMonthlyPayroll = useMemo(
    () => people.reduce((sum, p) => sum + (Number(p.monthlyCtcOrFee) || 0), 0),
    [people]
  );

  const columns: ColumnDef<PersonRow>[] = [
    {
      accessorKey: "employeeCode",
      header: "Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.employeeCode}
        </span>
      ),
    },
    {
      accessorKey: "fullName",
      header: "Name & Role",
      cell: ({ row }) => (
        <div className="min-w-0">
          <div className="font-medium text-foreground">{row.original.fullName}</div>
          <div className="text-[11px] text-muted-foreground">
            {[row.original.department?.name, row.original.designation?.name]
              .filter(Boolean)
              .join(" · ") || "Unassigned"}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "workerType",
      header: "Category",
      cell: ({ row }) => (
        <Badge variant={statusBadgeVariant(row.original.workerType === "EMPLOYEE" ? "ACTIVE" : "PENDING")} dot>
          {humanizeEnum(row.original.workerType)}
        </Badge>
      ),
    },
    {
      id: "structure",
      header: "Salary Structure",
      cell: ({ row }) =>
        row.original.salaryStructure ? (
          <span className="text-xs text-foreground">{row.original.salaryStructure.name}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      accessorKey: "monthlyCtcOrFee",
      header: "Monthly CTC / Fee",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.monthlyCtcOrFee) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {formatCurrency(row.original.monthlyCtcOrFee, currency)}
        </span>
      ),
    },
    {
      accessorKey: "epfWageCeiling",
      header: isIndia ? "EPF Ceiling" : "Wage Ceiling",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.epfWageCeiling) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {row.original.epfApplicable
            ? formatCurrency(row.original.epfWageCeiling, currency)
            : "Exempt"}
        </span>
      ),
    },
    {
      id: "statutory",
      header: isIndia ? "PAN & UAN" : "Tax ID & Account",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="font-mono text-[11px] leading-4 text-muted-foreground">
          <div>{row.original.pan ?? "—"}</div>
          <div>{row.original.uanNumber ?? row.original.bankAccountNumber ?? "—"}</div>
        </div>
      ),
    },
  ];

  const statutoryCaption = isIndia
    ? `Employees, contractors, salespersons, and shopfloor staff with ${taxMeta.shortLabel} statutory wage ceilings.`
    : `Unified workforce directory for ${taxMeta.shortLabel} payroll, org masters, and compensation structures.`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workforce Directory & Org Masters"
        description={statutoryCaption}
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {people.length} {people.length === 1 ? "person" : "people"}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setOrgModalOpen(true);
              }}
            >
              <Layers className="h-3.5 w-3.5" />
              Org &amp; Structures
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={people.length === 0}
              onClick={() => {
                setError(null);
                setRevisionOpen(true);
              }}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              Revise CTC
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setOnboardOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Onboard Person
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
              <CardTitle className="text-xs font-medium text-muted-foreground">Total Workforce</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {people.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {counts.EMPLOYEE ?? 0} employees · {counts.CONTRACTOR ?? 0} contractors
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Monthly Commitment</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalMonthlyPayroll, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Aggregate gross CTC &amp; retainer fees
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Departments</CardTitle>
              <Building2 className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {departments.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {designations.length} designations configured
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Salary Structures</CardTitle>
              <Briefcase className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {salaryStructures.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {revisions.length} effective-dated revisions
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {WORKER_FILTERS.map((wt) => {
          const active = workerFilter === wt;
          const count = counts[wt] ?? 0;
          return (
            <button
              key={wt}
              type="button"
              onClick={() => setWorkerFilter(wt)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{wt === "ALL" ? "All Workforce" : humanizeEnum(wt)}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                    : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <DataGrid
        columns={columns}
        data={filteredPeople}
        loading={loading}
        searchPlaceholder="Search workforce by code, name, department, or tax ID..."
        emptyTitle="No people in this view"
        emptyDescription="Onboard an employee, contractor, salesperson, or shopfloor worker to begin running payroll."
        emptyAction={
          <Button size="sm" onClick={() => setOnboardOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Onboard Person
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Recent Compensation Revisions</CardTitle>
          <CardDescription>Effective-dated CTC and retainer fee adjustment history</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : revisions.length === 0 ? (
            <p className="text-xs text-muted-foreground">No compensation revisions recorded yet.</p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {revisions.slice(0, 8).map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {r.person.employeeCode}
                    </span>{" "}
                    <span className="font-medium text-foreground">{r.person.fullName}</span>
                    {r.reason && (
                      <span className="ml-2 text-muted-foreground">{r.reason}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="text-muted-foreground">
                      {formatCurrency(r.previousCtc, currency)}
                    </span>
                    <span className="text-muted-foreground">→</span>
                    <span className="font-mono font-semibold text-foreground">
                      {formatCurrency(r.newCtc, currency)}
                    </span>
                    <Badge variant="outline">{formatDateShort(r.effectiveDate)}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <SlideOver
        open={onboardOpen}
        onClose={() => setOnboardOpen(false)}
        title="Onboard Workforce Member"
        description="Assign org hierarchy, salary structure, statutory coverage, and banking identifiers."
        size="lg"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setOnboardOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="onboard-person-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Person"}
            </Button>
          </>
        }
      >
        <form id="onboard-person-form" onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Employee / Worker Code" htmlFor="emp-code" required>
              <Input
                id="emp-code"
                required
                placeholder="e.g. EMP-002"
                value={employeeCode}
                onChange={(e) => setEmployeeCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Full Name" htmlFor="emp-name" required>
              <Input
                id="emp-name"
                required
                placeholder="e.g. Asha Kulkarni"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Work Email" htmlFor="emp-email">
              <Input
                id="emp-email"
                type="email"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Worker Category" htmlFor="emp-type">
              <Select
                id="emp-type"
                value={workerType}
                onChange={(e) => setWorkerType(e.target.value)}
              >
                <option value="EMPLOYEE">Employee</option>
                <option value="CONTRACTOR">Contractor</option>
                <option value="SALESPERSON">Salesperson</option>
                <option value="SHOPFLOOR_WORKER">Shopfloor Worker</option>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Department" htmlFor="emp-dept">
              <Select
                id="emp-dept"
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
              >
                <option value="">Select department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Designation" htmlFor="emp-desig">
              <Select
                id="emp-desig"
                value={designationId}
                onChange={(e) => setDesignationId(e.target.value)}
              >
                <option value="">Select designation...</option>
                {designations.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Cost Centre" htmlFor="emp-cc">
              <Select
                id="emp-cc"
                value={costCentreId}
                onChange={(e) => setCostCentreId(e.target.value)}
              >
                <option value="">Select cost centre...</option>
                {costCentres.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} — {cc.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Salary Structure" htmlFor="emp-struct">
              <Select
                id="emp-struct"
                value={salaryStructureId}
                onChange={(e) => setSalaryStructureId(e.target.value)}
              >
                <option value="">Select structure...</option>
                {salaryStructures.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Monthly CTC / Fee (${currency})`} htmlFor="emp-ctc" required>
              <Input
                id="emp-ctc"
                required
                value={monthlyCtcOrFee}
                onChange={(e) => setMonthlyCtcOrFee(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field
              label={isIndia ? `EPF Wage Ceiling (${currency})` : `Statutory Wage Ceiling (${currency})`}
              htmlFor="emp-epf"
            >
              <Input
                id="emp-epf"
                value={epfWageCeiling}
                onChange={(e) => setEpfWageCeiling(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={isIndia ? "PAN / Tax ID" : "Tax ID"} htmlFor="emp-pan">
              <Input
                id="emp-pan"
                value={pan}
                onChange={(e) => setPan(e.target.value)}
                placeholder="Statutory identifier"
                className="font-mono"
              />
            </Field>
            <Field label={isIndia ? "UAN / Social Security" : "Social Security / NI No."} htmlFor="emp-uan">
              <Input
                id="emp-uan"
                value={uanNumber}
                onChange={(e) => setUanNumber(e.target.value)}
                placeholder="Optional"
                className="font-mono"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Bank Account Number" htmlFor="emp-bank">
              <Input
                id="emp-bank"
                value={bankAccountNumber}
                onChange={(e) => setBankAccountNumber(e.target.value)}
                placeholder="Account number"
                className="font-mono"
              />
            </Field>
            <Field label="IFSC / Routing Code" htmlFor="emp-ifsc">
              <Input
                id="emp-ifsc"
                value={ifscCode}
                onChange={(e) => setIfscCode(e.target.value)}
                placeholder="Bank routing code"
                className="font-mono"
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-4 rounded-md border border-border bg-muted/30 p-3 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                checked={epfApplicable}
                onChange={(e) => setEpfApplicable(e.target.checked)}
                className="rounded border-input accent-primary"
              />
              {isIndia ? "EPF Applicable" : "Provident / Pension Applicable"}
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                checked={esiApplicable}
                onChange={(e) => setEsiApplicable(e.target.checked)}
                className="rounded border-input accent-primary"
              />
              {isIndia ? "ESI Applicable" : "Health Insurance Applicable"}
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                checked={ptApplicable}
                onChange={(e) => setPtApplicable(e.target.checked)}
                className="rounded border-input accent-primary"
              />
              Professional Tax Applicable
            </label>
          </div>
        </form>
      </SlideOver>

      <Modal
        open={orgModalOpen}
        onClose={() => setOrgModalOpen(false)}
        title="Departments, Designations & Salary Structures"
        description="Configure reusable org hierarchy masters and pay head allocation templates."
        size="xl"
      >
        <div className="space-y-5">
          <div className="rounded-lg border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold text-foreground">Create Department</div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await postPeople(
                    { kind: "DEPARTMENT", code: deptCode, name: deptName },
                    "Department saved."
                  )
                ) {
                  setDeptCode("");
                  setDeptName("");
                }
              }}
              className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            >
              <Field label="Code" htmlFor="dept-code" required>
                <Input
                  id="dept-code"
                  required
                  placeholder="ENG"
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field label="Department Name" htmlFor="dept-name" required>
                <div className="flex gap-2">
                  <Input
                    id="dept-name"
                    required
                    placeholder="Engineering"
                    value={deptName}
                    onChange={(e) => setDeptName(e.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={submitting}>
                    Add
                  </Button>
                </div>
              </Field>
            </form>
          </div>

          <div className="rounded-lg border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold text-foreground">Create Designation</div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await postPeople(
                    { kind: "DESIGNATION", code: desigCode, name: desigName },
                    "Designation saved."
                  )
                ) {
                  setDesigCode("");
                  setDesigName("");
                }
              }}
              className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            >
              <Field label="Code" htmlFor="desig-code" required>
                <Input
                  id="desig-code"
                  required
                  placeholder="SR_ENG"
                  value={desigCode}
                  onChange={(e) => setDesigCode(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field label="Designation Name" htmlFor="desig-name" required>
                <div className="flex gap-2">
                  <Input
                    id="desig-name"
                    required
                    placeholder="Senior Engineer"
                    value={desigName}
                    onChange={(e) => setDesigName(e.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={submitting}>
                    Add
                  </Button>
                </div>
              </Field>
            </form>
          </div>

          <div className="rounded-lg border border-border bg-card p-4 space-y-3">
            <div className="text-xs font-semibold text-foreground">Create Salary Structure</div>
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
                    "Salary structure saved."
                  )
                ) {
                  setStructCode("");
                  setStructName("");
                }
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Structure Code" htmlFor="struct-code" required>
                  <Input
                    id="struct-code"
                    required
                    placeholder="STD-SAL"
                    value={structCode}
                    onChange={(e) => setStructCode(e.target.value)}
                    className="font-mono"
                  />
                </Field>
                <Field label="Structure Name" htmlFor="struct-name" required>
                  <Input
                    id="struct-name"
                    required
                    placeholder="Standard Salaried"
                    value={structName}
                    onChange={(e) => setStructName(e.target.value)}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Pay Head Component" htmlFor="struct-comp">
                  <Select
                    id="struct-comp"
                    value={structCompId}
                    onChange={(e) => setStructCompId(e.target.value)}
                  >
                    {components.length === 0 && <option value="">No pay heads loaded</option>}
                    {components.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="% of CTC" htmlFor="struct-pct">
                  <div className="flex gap-2">
                    <Input
                      id="struct-pct"
                      value={structPct}
                      onChange={(e) => setStructPct(e.target.value)}
                      className="text-right font-mono tabular-nums"
                    />
                    <Button type="submit" size="sm" disabled={submitting}>
                      Save
                    </Button>
                  </div>
                </Field>
              </div>
            </form>
          </div>
        </div>
      </Modal>

      <SlideOver
        open={revisionOpen}
        onClose={() => setRevisionOpen(false)}
        title="Revise Compensation"
        description="Records an effective-dated salary or retainer revision."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setRevisionOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="revise-ctc-form"
              size="sm"
              disabled={submitting || !revPersonId}
            >
              {submitting ? "Applying..." : "Apply Revision"}
            </Button>
          </>
        }
      >
        <form
          id="revise-ctc-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await postPeople(
              {
                kind: "REVISION",
                personId: revPersonId,
                effectiveDate: new Date().toISOString().slice(0, 10),
                newCtc: revCtc,
                reason: revReason,
              },
              "Salary revision posted."
            );
            if (ok) setRevisionOpen(false);
          }}
          className="space-y-4"
        >
          <Field label="Person" htmlFor="rev-person" required>
            <Select
              id="rev-person"
              value={revPersonId}
              onChange={(e) => setRevPersonId(e.target.value)}
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.employeeCode} — {p.fullName} ({formatCurrency(p.monthlyCtcOrFee, currency)})
                </option>
              ))}
            </Select>
          </Field>

          <Field label={`New Monthly CTC (${currency})`} htmlFor="rev-ctc" required>
            <Input
              id="rev-ctc"
              required
              value={revCtc}
              onChange={(e) => setRevCtc(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>

          <Field label="Reason" htmlFor="rev-reason">
            <Input
              id="rev-reason"
              value={revReason}
              onChange={(e) => setRevReason(e.target.value)}
              placeholder="Annual Appraisal"
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
