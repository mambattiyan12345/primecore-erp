"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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

export default function LoansPoiPage() {
  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [declarations, setDeclarations] = useState<Array<{ id: string; fiscalYearCode: string; taxRegimeChoice: string; section80C: string; section80D: string; hraExemption: string; proofVerified: boolean; person: { fullName: string } }>>([]);

  const [personId, setPersonId] = useState("");
  const [principalAmount, setPrincipalAmount] = useState("30000");
  const [monthlyEmi, setMonthlyEmi] = useState("5000");
  const [taxRegimeChoice, setTaxRegimeChoice] = useState("OLD");
  const [section80C, setSection80C] = useState("150000");
  const [section80D, setSection80D] = useState("25000");
  const [hraExemption, setHraExemption] = useState("120000");
  const [proofVerified, setProofVerified] = useState(true);

  async function load() {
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
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLoan(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/payroll/loans-poi", {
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
    await load();
  }

  async function handlePoi(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/payroll/loans-poi", {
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
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Salary Loans, EMI Schedules & Proof of Investment (POI)</h1>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Disburse Salary Advance / Loan</CardTitle>
            <CardDescription>Auto-builds Loan Repayment Schedule & deducts monthly EMI during Payroll Run</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLoan} className="grid gap-2">
              <Select value={personId} onChange={(e) => setPersonId(e.target.value)}>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>{p.employeeCode} — {p.fullName}</option>
                ))}
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <Input value={principalAmount} onChange={(e) => setPrincipalAmount(e.target.value)} placeholder="Principal" />
                <Input value={monthlyEmi} onChange={(e) => setMonthlyEmi(e.target.value)} placeholder="Monthly EMI" />
              </div>
              <Button type="submit">Issue Loan & Generate Schedule</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Submit POI Tax Declaration</CardTitle>
            <CardDescription>Old vs New Regime with 80C / 80D / HRA exemptions & proof verification</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePoi} className="grid gap-2">
              <Select value={taxRegimeChoice} onChange={(e) => setTaxRegimeChoice(e.target.value)}>
                <option value="NEW">New Tax Regime</option>
                <option value="OLD">Old Tax Regime</option>
              </Select>
              <div className="grid grid-cols-3 gap-2">
                <Input value={section80C} onChange={(e) => setSection80C(e.target.value)} placeholder="Sec 80C" />
                <Input value={section80D} onChange={(e) => setSection80D(e.target.value)} placeholder="Sec 80D" />
                <Input value={hraExemption} onChange={(e) => setHraExemption(e.target.value)} placeholder="HRA" />
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={proofVerified} onChange={(e) => setProofVerified(e.target.checked)} />
                Proofs Verified by Payroll Admin
              </label>
              <Button type="submit">Save POI</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Active Loans & Repayment Schedules</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            {loans.map((l) => (
              <div key={l.id} className="rounded border p-2.5">
                <div className="flex justify-between">
                  <span><strong>{l.loanNumber}</strong> • {l.person.fullName} (EMI {l.monthlyEmi})</span>
                  <Badge variant={l.status === "ACTIVE" ? "warning" : "success"}>Bal: {l.remainingBalance}</Badge>
                </div>
                {l.repayments && l.repayments.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {l.repayments.slice(0, 6).map((rp) => (
                      <Badge key={rp.id} variant={rp.isDeducted ? "success" : "outline"}>
                        {rp.dueDate.slice(0, 7)}: {rp.emiAmount} {rp.isDeducted ? "✓" : ""}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>POI Declarations</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {declarations.map((d) => (
              <div key={d.id} className="flex items-center justify-between rounded border p-2.5">
                <span>{d.person.fullName} ({d.fiscalYearCode})</span>
                <span className="flex items-center gap-2">
                  <span>{d.taxRegimeChoice} • 80C: {d.section80C} | 80D: {d.section80D} | HRA: {d.hraExemption}</span>
                  <Badge variant={d.proofVerified ? "success" : "warning"}>
                    {d.proofVerified ? "Verified" : "Unverified"}
                  </Badge>
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
