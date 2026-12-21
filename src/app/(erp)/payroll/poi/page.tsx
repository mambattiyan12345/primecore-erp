"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Banknote, CheckCircle2, FileText, Landmark, Plus } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface LoanRow {
  id: string;
  loanNumber: string;
  principalAmount: string;
  monthlyEmi: string;
  remainingBalance: string;
  status: string;
  person: { fullName: string };
  repayments?: Array<{ id: string; dueDate: string; emiAmount: string; isDeducted: boolean }>;
}

interface DeclarationRow {
  id: string;
  fiscalYearCode: string;
  taxRegimeChoice: string;
  section80C: string;
  section80D: string;
  hraExemption: string;
  proofVerified: boolean;
  person: { fullName: string };
}

export default function LoansPoiPage() {
  const { organization } = useErp();
  const currency = organization.baseCurrencyCode;

  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [declarations, setDeclarations] = useState<DeclarationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [loanOpen, setLoanOpen] = useState(false);
  const [poiOpen, setPoiOpen] = useState(false);

  const [personId, setPersonId] = useState("");
  const [principalAmount, setPrincipalAmount] = useState("30000");
  const [monthlyEmi, setMonthlyEmi] = useState("5000");
  const [taxRegimeChoice, setTaxRegimeChoice] = useState("OLD");
  const [section80C, setSection80C] = useState("150000");
  const [section80D, setSection80D] = useState("25000");
  const [hraExemption, setHraExemption] = useState("120000");
  const [proofVerified, setProofVerified] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [pRes, lpRes] = await Promise.all([
        fetch("/api/payroll/people"),
        fetch("/api/payroll/loans-poi"),
      ]);
      if (pRes.ok) {
        const pd = await pRes.json();
        setPeople(pd.people ?? []);
        if (!personId && pd.people?.[0]) setPersonId(pd.people[0].id);
      }
      if (lpRes.ok) {
        const ld = await lpRes.json();
        setLoans(ld.loans ?? []);
        setDeclarations(ld.declarations ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLoan(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/payroll/loans-poi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "LOAN",
          personId,
          principalAmount,
          monthlyEmi,
          disbursedDate: new Date().toISOString().slice(0, 10),
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to issue loan");
        return;
      }
      setMessage("Salary loan issued and EMI schedule generated.");
      setLoanOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePoi(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/payroll/loans-poi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "POI",
          personId,
          fiscalYearCode: "FY2026-27",
          taxRegimeChoice,
          section80C,
          section80D,
          hraExemption,
          proofVerified,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to save POI declaration");
        return;
      }
      setMessage("POI tax declaration saved.");
      setPoiOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const outstandingBalance = useMemo(
    () => loans.reduce((sum, l) => sum + (Number(l.remainingBalance) || 0), 0),
    [loans]
  );
  const monthlyEmiTotal = useMemo(
    () =>
      loans
        .filter((l) => l.status === "ACTIVE")
        .reduce((sum, l) => sum + (Number(l.monthlyEmi) || 0), 0),
    [loans]
  );
  const verifiedPoiCount = useMemo(
    () => declarations.filter((d) => d.proofVerified).length,
    [declarations]
  );

  const declarationColumns: ColumnDef<DeclarationRow>[] = [
    {
      id: "employee",
      header: "Employee",
      accessorFn: (row) => row.person.fullName,
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.person.fullName}</div>
          <div className="font-mono text-[11px] text-muted-foreground">
            {row.original.fiscalYearCode}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "taxRegimeChoice",
      header: "Tax Regime",
      cell: ({ row }) => (
        <Badge variant="outline">{humanizeEnum(row.original.taxRegimeChoice)} Regime</Badge>
      ),
    },
    {
      accessorKey: "section80C",
      header: "Sec 80C",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.section80C) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.section80C, currency)}
        </span>
      ),
    },
    {
      accessorKey: "section80D",
      header: "Sec 80D",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.section80D) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.section80D, currency)}
        </span>
      ),
    },
    {
      accessorKey: "hraExemption",
      header: "HRA Exemption",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.hraExemption) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.hraExemption, currency)}
        </span>
      ),
    },
    {
      accessorKey: "proofVerified",
      header: "Status",
      cell: ({ row }) => (
        <Badge variant={row.original.proofVerified ? "success" : "warning"} dot>
          {row.original.proofVerified ? "Verified" : "Unverified"}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Loans, EMI Schedules & POI Declarations"
        description="Manage employee salary advances with automated payroll EMI recovery and tax-saving investment proofs."
        actions={
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => setPoiOpen(true)}>
              <FileText className="h-3.5 w-3.5" />
              Add POI Declaration
            </Button>
            <Button type="button" size="sm" onClick={() => setLoanOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Issue Salary Loan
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
              <CardTitle className="text-xs font-medium text-muted-foreground">Outstanding Balance</CardTitle>
              <Landmark className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(outstandingBalance, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{loans.length} total loans</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Monthly EMI Recovery</CardTitle>
              <Banknote className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(monthlyEmiTotal, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Auto-deducted in payroll runs</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">POI Declarations</CardTitle>
              <FileText className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {declarations.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Submitted for FY2026-27</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Verified Proofs</CardTitle>
              <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {verifiedPoiCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {declarations.length - verifiedPoiCount} pending review
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Active Loans &amp; Repayment Schedules</CardTitle>
          <CardDescription>Upcoming installment chips indicate payroll deduction status</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : loans.length === 0 ? (
            <p className="text-xs text-muted-foreground">No salary loans issued yet.</p>
          ) : (
            loans.map((l) => (
              <div key={l.id} className="rounded-lg border border-border p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-foreground">{l.loanNumber}</span>
                      <span className="text-foreground">{l.person.fullName}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      Principal {formatCurrency(l.principalAmount, currency)} · EMI{" "}
                      {formatCurrency(l.monthlyEmi, currency)} / month
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold tabular-nums text-foreground">
                      Bal: {formatCurrency(l.remainingBalance, currency)}
                    </span>
                    <Badge variant={statusBadgeVariant(l.status)} dot>
                      {humanizeEnum(l.status)}
                    </Badge>
                  </div>
                </div>
                {l.repayments && l.repayments.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/60 pt-2.5">
                    {l.repayments.slice(0, 6).map((rp) => (
                      <Badge
                        key={rp.id}
                        variant={rp.isDeducted ? "success" : "outline"}
                        className="font-mono tabular-nums"
                      >
                        {rp.dueDate.slice(0, 7)}: {formatCurrency(rp.emiAmount, currency)}
                        {rp.isDeducted ? " ✓" : ""}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <DataGrid
        columns={declarationColumns}
        data={declarations}
        loading={loading}
        searchPlaceholder="Search POI declarations by employee or regime..."
        emptyTitle="No POI declarations submitted"
        emptyDescription="Capture investment declarations (80C, 80D, HRA) and mark proofs verified for accurate TDS."
        emptyAction={
          <Button size="sm" variant="outline" onClick={() => setPoiOpen(true)}>
            <FileText className="h-3.5 w-3.5" />
            Add POI Declaration
          </Button>
        }
      />

      <SlideOver
        open={loanOpen}
        onClose={() => setLoanOpen(false)}
        title="Disburse Salary Advance / Loan"
        description="Auto-builds a repayment schedule and deducts monthly EMI during payroll runs."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setLoanOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="issue-loan-form" size="sm" disabled={submitting || !personId}>
              {submitting ? "Issuing..." : "Issue Loan & Schedule"}
            </Button>
          </>
        }
      >
        <form id="issue-loan-form" onSubmit={handleLoan} className="space-y-4">
          <Field label="Employee" htmlFor="loan-person" required>
            <Select id="loan-person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.employeeCode} — {p.fullName}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Principal Amount (${currency})`} htmlFor="loan-principal" required>
              <Input
                id="loan-principal"
                value={principalAmount}
                onChange={(e) => setPrincipalAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Monthly EMI (${currency})`} htmlFor="loan-emi" required>
              <Input
                id="loan-emi"
                value={monthlyEmi}
                onChange={(e) => setMonthlyEmi(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      <SlideOver
        open={poiOpen}
        onClose={() => setPoiOpen(false)}
        title="Submit POI Tax Declaration"
        description="Capture tax regime selection, exemptions, and payroll admin proof verification."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setPoiOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="poi-form" size="sm" disabled={submitting || !personId}>
              {submitting ? "Saving..." : "Save POI"}
            </Button>
          </>
        }
      >
        <form id="poi-form" onSubmit={handlePoi} className="space-y-4">
          <Field label="Employee" htmlFor="poi-person" required>
            <Select id="poi-person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.employeeCode} — {p.fullName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Tax Regime Choice" htmlFor="poi-regime">
            <Select
              id="poi-regime"
              value={taxRegimeChoice}
              onChange={(e) => setTaxRegimeChoice(e.target.value)}
            >
              <option value="NEW">New Tax Regime</option>
              <option value="OLD">Old Tax Regime</option>
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Section 80C (${currency})`} htmlFor="poi-80c">
              <Input
                id="poi-80c"
                value={section80C}
                onChange={(e) => setSection80C(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Section 80D (${currency})`} htmlFor="poi-80d">
              <Input
                id="poi-80d"
                value={section80D}
                onChange={(e) => setSection80D(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field label={`HRA Exemption (${currency})`} htmlFor="poi-hra">
            <Input
              id="poi-hra"
              value={hraExemption}
              onChange={(e) => setHraExemption(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs text-foreground">
            <input
              type="checkbox"
              checked={proofVerified}
              onChange={(e) => setProofVerified(e.target.checked)}
              className="rounded border-input accent-primary"
            />
            Proofs Verified by Payroll Admin
          </label>
        </form>
      </SlideOver>
    </div>
  );
}
