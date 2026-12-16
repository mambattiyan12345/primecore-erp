"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function LoansPoiPage() {
  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [loans, setLoans] = useState<Array<{ id: string; loanNumber: string; principalAmount: string; monthlyEmi: string; remainingBalance: string; status: string; person: { fullName: string } }>>([]);
  const [declarations, setDeclarations] = useState<Array<{ id: string; fiscalYearCode: string; taxRegimeChoice: string; section80C: string; section80D: string; hraExemption: string; person: { fullName: string } }>>([]);

  const [personId, setPersonId] = useState("");
  const [principalAmount, setPrincipalAmount] = useState("30000");
  const [monthlyEmi, setMonthlyEmi] = useState("5000");
  const [taxRegimeChoice, setTaxRegimeChoice] = useState("OLD");
  const [section80C, setSection80C] = useState("150000");
  const [hraExemption, setHraExemption] = useState("120000");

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
        section80D: "25000",
        hraExemption,
      }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Salary Loans & Proof of Investment (POI) Declarations</h1>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Disburse Salary Advance / Loan</CardTitle>
            <CardDescription>Auto-deducted via monthly EMI during Payroll Run</CardDescription>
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
              <Button type="submit">Issue Loan</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Submit POI Tax Declaration</CardTitle>
            <CardDescription>Old vs New Regime with 80C/80D/HRA exemptions</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePoi} className="grid gap-2">
              <Select value={taxRegimeChoice} onChange={(e) => setTaxRegimeChoice(e.target.value)}>
                <option value="NEW">New Tax Regime</option>
                <option value="OLD">Old Tax Regime</option>
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <Input value={section80C} onChange={(e) => setSection80C(e.target.value)} placeholder="Sec 80C" />
                <Input value={hraExemption} onChange={(e) => setHraExemption(e.target.value)} placeholder="HRA" />
              </div>
              <Button type="submit">Save POI</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Active Loans</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {loans.map((l) => (
              <div key={l.id} className="flex justify-between rounded border p-2">
                <span><strong>{l.loanNumber}</strong> • {l.person.fullName} (EMI {l.monthlyEmi})</span>
                <Badge variant={l.status === "ACTIVE" ? "warning" : "success"}>Bal: {l.remainingBalance}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>POI Declarations</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {declarations.map((d) => (
              <div key={d.id} className="flex justify-between rounded border p-2">
                <span>{d.person.fullName} ({d.fiscalYearCode})</span>
                <span>{d.taxRegimeChoice} • 80C: {d.section80C} | HRA: {d.hraExemption}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
