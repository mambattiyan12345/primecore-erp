"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface PayrollRunRow {
  id: string;
  runNumber: string;
  periodMonth: string;
  totalGross: string;
  totalDeductions: string;
  totalEmployerContrib: string;
  totalNetPay: string;
  voucher: { voucherNumber: string } | null;
  payslips: Array<{
    id: string;
    grossEarnings: string;
    epfWageBasis: string;
    employeeEpf: string;
    tdsWithheld: string;
    loanEmiDeducted: string;
    netPayable: string;
    person: { employeeCode: string; fullName: string; workerType: string };
  }>;
}

export default function PayrollRunsPage() {
  const [runs, setRuns] = useState<PayrollRunRow[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [periodMonth, setPeriodMonth] = useState(new Date().toISOString().slice(0, 7));
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  async function load() {
    const [rRes, aRes] = await Promise.all([
      fetch("/api/payroll/runs"),
      fetch("/api/accounting/accounts"),
    ]);
    if (rRes.ok) {
      const rd = await rRes.json();
      setRuns(rd.runs ?? []);
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      setAccounts(ad.accounts ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleRunPayroll(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const salExp = accounts.find((a) => a.code === "6000")?.id ?? accounts[0]?.id;
    const statPay = accounts.find((a) => a.code === "2100")?.id ?? accounts[0]?.id;
    const bankAcc = accounts.find((a) => a.code === "1010")?.id ?? accounts[0]?.id;

    const res = await fetch("/api/payroll/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        periodMonth,
        payDate: new Date().toISOString().slice(0, 10),
        salaryExpenseAccountId: salExp,
        statutoryPayableAccountId: statPay,
        salaryPayableOrBankAccountId: bankAcc,
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Payroll run failed");
    await load();
  }

  async function handleLoadPresets() {
    setError(null);
    const res = await fetch("/api/payroll/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "LOAD_PRESETS" }),
    });
    const data = await res.json();
    if (res.ok) {
      setInfoMsg(`Loaded ${data.presets?.length ?? 0} statutory Pay Heads for ${data.regime}`);
    } else {
      setError(data.error ?? "Failed to load presets");
    }
  }

  async function handleDisburse(runId: string) {
    setError(null);
    const payableAcc = accounts.find((a) => a.code === "2300")?.id ?? accounts[0]?.id;
    const bankAcc = accounts.find((a) => a.code === "1010")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/payroll/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "DISBURSE",
        payrollRunId: runId,
        paymentDate: new Date().toISOString().slice(0, 10),
        salaryPayableAccountId: payableAcc,
        bankAccountId: bankAcc,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setInfoMsg(`Disbursed salaries via Voucher ${data.voucher.voucherNumber}`);
    } else {
      setError(data.error ?? "Disbursement failed");
    }
  }

  function handleDownloadBankCsv(run: PayrollRunRow) {
    const rows = [
      "EmployeeCode,FullName,WorkerType,NetPayable",
      ...run.payslips.map(
        (ps) => `${ps.person.employeeCode},"${ps.person.fullName}",${ps.person.workerType},${ps.netPayable}`
      ),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bank_salary_advice_${run.runNumber}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Unified Payroll Runs (India ₹25,000 EPF Ceiling)</h1>
          <p className="text-xs text-muted-foreground">
            Processes Employees, Contractors, Salespersons & Workers and posts balanced PAYROLL vouchers
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={handleLoadPresets}>
            Load Regime Pay Head Presets
          </Button>
          <form onSubmit={handleRunPayroll} className="flex items-center gap-2">
            <Input
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
              placeholder="YYYY-MM"
              className="w-32"
              required
            />
            <Button type="submit">Execute Payroll Run</Button>
          </form>
        </div>
      </div>

      {infoMsg && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800">
          {infoMsg}
        </div>
      )}

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="space-y-4">
        {runs.map((run) => (
          <Card key={run.id}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-sm">
                <span>
                  {run.runNumber} • Period {run.periodMonth} ({run.voucher?.voucherNumber ?? "—"})
                </span>
                <Badge variant="success">Net Pay: {run.totalNetPay}</Badge>
              </CardTitle>
              <CardDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Gross: {run.totalGross} | Deductions: {run.totalDeductions} | Employer Contrib: {run.totalEmployerContrib}
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => handleDownloadBankCsv(run)}>
                    Bank Advice CSV
                  </Button>
                  <Button size="sm" onClick={() => handleDisburse(run.id)}>
                    Disburse Salaries (PAYMENT)
                  </Button>
                </span>
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-muted/50">
                  <tr>
                    <th className="p-2">Person</th>
                    <th className="p-2">Type</th>
                    <th className="p-2">Gross</th>
                    <th className="p-2">EPF Basis</th>
                    <th className="p-2">EE EPF</th>
                    <th className="p-2">TDS</th>
                    <th className="p-2">Loan EMI</th>
                    <th className="p-2">Net Pay</th>
                    <th className="p-2">Payslip</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {run.payslips.map((ps) => (
                    <tr key={ps.id}>
                      <td className="p-2 font-medium">{ps.person.employeeCode} — {ps.person.fullName}</td>
                      <td className="p-2">{ps.person.workerType}</td>
                      <td className="p-2">{ps.grossEarnings}</td>
                      <td className="p-2">{ps.epfWageBasis}</td>
                      <td className="p-2">{ps.employeeEpf}</td>
                      <td className="p-2">{ps.tdsWithheld}</td>
                      <td className="p-2">{ps.loanEmiDeducted}</td>
                      <td className="p-2 font-semibold">{ps.netPayable}</td>
                      <td className="p-2">
                        <Link
                          href={`/print/payslip/${ps.id}`}
                          target="_blank"
                          className="text-primary hover:underline"
                        >
                          Print
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
