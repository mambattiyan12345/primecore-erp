"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface PayrollRunRow {
  id: string;
  runNumber: string;
  periodMonth: string;
  status: string;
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
    employerEpf: string;
    employeeEsi: string;
    employerEsi: string;
    tdsWithheld: string;
    loanEmiDeducted: string;
    netPayable: string;
    person: {
      employeeCode: string;
      fullName: string;
      workerType: string;
      pan: string | null;
      uanNumber: string | null;
      esiNumber: string | null;
      bankAccountNumber: string | null;
      ifscCode: string | null;
    };
  }>;
}

export default function PayrollRunsPage() {
  const [runs, setRuns] = useState<PayrollRunRow[]>([]);
  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [components, setComponents] = useState<Array<{ id: string; code: string; name: string; kind: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [periodMonth, setPeriodMonth] = useState(new Date().toISOString().slice(0, 7));
  const [runType, setRunType] = useState<"REGULAR" | "OFF_CYCLE" | "BONUS" | "FULL_AND_FINAL">("REGULAR");
  const [targetPersonId, setTargetPersonId] = useState("");
  const [bonusAmount, setBonusAmount] = useState("");

  const [compCode, setCompCode] = useState("");
  const [compName, setCompName] = useState("");
  const [compKind, setCompKind] = useState<"EARNING" | "DEDUCTION" | "EMPLOYER_CONTRIBUTION">("EARNING");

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
      setComponents(rd.salaryComponents ?? []);
      setPeople(rd.people ?? []);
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
    setInfoMsg(null);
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
        runType,
        ...(targetPersonId ? { personId: targetPersonId } : {}),
        ...(bonusAmount ? { bonusAmount } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Payroll run failed");
    else setInfoMsg(`Executed ${runType} payroll run ${data.run?.runNumber ?? ""}`);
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
      await load();
    } else {
      setError(data.error ?? "Failed to load presets");
    }
  }

  async function handleCreateComponent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/payroll/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "SALARY_COMPONENT",
        code: compCode,
        name: compName,
        componentKind: compKind,
      }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? "Failed to save pay head");
    else {
      setCompCode("");
      setCompName("");
      setInfoMsg("Custom Pay Head saved.");
      await load();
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

  async function handleReverse(runId: string) {
    setError(null);
    const res = await fetch("/api/payroll/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "REVERSE",
        payrollRunId: runId,
        reversalDate: new Date().toISOString().slice(0, 10),
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setInfoMsg(`Payroll run reversed via ${data.reversalVoucher?.voucherNumber ?? "Draft"}.`);
      await load();
    } else {
      setError(data.error ?? "Reversal failed");
    }
  }

  function downloadFile(filename: string, content: string, mime = "text/csv;charset=utf-8;") {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDownloadBankCsv(run: PayrollRunRow) {
    const rows = [
      "EmployeeCode,FullName,WorkerType,BankAccount,IFSC,NetPayable",
      ...run.payslips.map(
        (ps) =>
          `${ps.person.employeeCode},"${ps.person.fullName}",${ps.person.workerType},${ps.person.bankAccountNumber ?? ""},${ps.person.ifscCode ?? ""},${ps.netPayable}`
      ),
    ];
    downloadFile(`bank_salary_advice_${run.runNumber}.csv`, rows.join("\n"));
  }

  function handleDownloadEpfEcr(run: PayrollRunRow) {
    const lines = run.payslips.map((ps) => {
      const uan = ps.person.uanNumber ?? ps.person.employeeCode;
      return [
        uan,
        ps.person.fullName.toUpperCase(),
        ps.grossEarnings,
        ps.epfWageBasis,
        ps.epfWageBasis,
        ps.epfWageBasis,
        ps.employeeEpf,
        ps.employerEpf,
        "0",
        "0",
        "0",
      ].join("#~#");
    });
    downloadFile(`epf_ecr_${run.runNumber}.txt`, lines.join("\n"), "text/plain;charset=utf-8;");
  }

  function handleDownloadEsicCsv(run: PayrollRunRow) {
    const rows = [
      "EmployeeCode,ESINumber,FullName,GrossWages,EmployeeESI,EmployerESI",
      ...run.payslips.map(
        (ps) =>
          `${ps.person.employeeCode},${ps.person.esiNumber ?? ""},"${ps.person.fullName}",${ps.grossEarnings},${ps.employeeEsi},${ps.employerEsi}`
      ),
    ];
    downloadFile(`esic_challan_${run.runNumber}.csv`, rows.join("\n"));
  }

  function handleDownload24QCsv(run: PayrollRunRow) {
    const rows = [
      "EmployeeCode,PAN,FullName,Section,GrossPaid,TaxDeducted",
      ...run.payslips.map(
        (ps) =>
          `${ps.person.employeeCode},${ps.person.pan ?? "PANNOTAVBL"},"${ps.person.fullName}",${ps.person.workerType === "CONTRACTOR" ? "194C/J" : "192"},${ps.grossEarnings},${ps.tdsWithheld}`
      ),
    ];
    downloadFile(`form24q_tds_${run.runNumber}.csv`, rows.join("\n"));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Unified Payroll Runs (India ₹25,000 EPF Ceiling)</h1>
          <p className="text-xs text-muted-foreground">
            Regular, Off-Cycle, Bonus & F&F Payroll • Posts balanced PAYROLL vouchers & exports Bank / EPF ECR / ESIC / Form 24Q
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={handleLoadPresets}>
            Load Regime Pay Head Presets ({components.length})
          </Button>
          <Link href="/payroll/attendance" className="rounded border px-3 py-1.5 text-xs hover:bg-muted">
            Leave & LOP
          </Link>
          <Link href="/payroll/ess" className="rounded border px-3 py-1.5 text-xs hover:bg-muted">
            ESS Portal
          </Link>
        </div>
      </div>

      {infoMsg && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300">
          {infoMsg}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Execute Payroll Run (Regular / Off-Cycle / Bonus / F&F)</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRunPayroll} className="grid gap-2 md:grid-cols-3">
              <Input value={periodMonth} onChange={(e) => setPeriodMonth(e.target.value)} placeholder="YYYY-MM" required />
              <Select value={runType} onChange={(e) => setRunType(e.target.value as typeof runType)}>
                <option value="REGULAR">Regular Monthly Run</option>
                <option value="OFF_CYCLE">Off-Cycle Run</option>
                <option value="BONUS">Bonus Run</option>
                <option value="FULL_AND_FINAL">Full & Final Settlement</option>
              </Select>
              <Select value={targetPersonId} onChange={(e) => setTargetPersonId(e.target.value)}>
                <option value="">All Active People</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>{p.employeeCode} — {p.fullName}</option>
                ))}
              </Select>
              <Input value={bonusAmount} onChange={(e) => setBonusAmount(e.target.value)} placeholder="Bonus / F&F Add-on (opt.)" />
              <Button type="submit" className="md:col-span-2">Execute Payroll Run</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Custom Pay Head / Salary Component</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateComponent} className="grid gap-2 md:grid-cols-4">
              <Input required placeholder="MED_ALW" value={compCode} onChange={(e) => setCompCode(e.target.value)} />
              <Input required placeholder="Medical Allowance" value={compName} onChange={(e) => setCompName(e.target.value)} />
              <Select value={compKind} onChange={(e) => setCompKind(e.target.value as typeof compKind)}>
                <option value="EARNING">Earning</option>
                <option value="DEDUCTION">Deduction</option>
                <option value="EMPLOYER_CONTRIBUTION">Employer Contrib</option>
              </Select>
              <Button type="submit">Add Pay Head</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        {runs.map((run) => (
          <Card key={run.id}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between text-sm">
                <span>
                  {run.runNumber} • Period {run.periodMonth} ({run.voucher?.voucherNumber ?? "—"}) •{" "}
                  <Badge variant={run.status === "POSTED" ? "success" : "warning"}>{run.status}</Badge>
                </span>
                <Badge variant="success">Net Pay: {run.totalNetPay}</Badge>
              </CardTitle>
              <CardDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Gross: {run.totalGross} | Deductions: {run.totalDeductions} | Employer Contrib: {run.totalEmployerContrib}
                </span>
                <span className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => handleDownloadBankCsv(run)}>
                    Bank Advice CSV
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handleDownloadEpfEcr(run)}>
                    EPF ECR
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handleDownloadEsicCsv(run)}>
                    ESIC CSV
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => handleDownload24QCsv(run)}>
                    Form 24Q CSV
                  </Button>
                  <Link
                    href={`/print/payroll-register/${run.id}`}
                    target="_blank"
                    className="rounded border px-2.5 py-1 text-xs hover:bg-muted"
                  >
                    Print Register
                  </Link>
                  <Button size="sm" onClick={() => handleDisburse(run.id)}>
                    Disburse (PAYMENT)
                  </Button>
                  {run.status === "POSTED" && (
                    <Button size="sm" variant="outline" onClick={() => handleReverse(run.id)}>
                      Reverse
                    </Button>
                  )}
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
                        <Link href={`/print/payslip/${ps.id}`} target="_blank" className="text-primary hover:underline">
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
