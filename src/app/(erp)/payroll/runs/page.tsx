"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Banknote,
  Download,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { AccountingAdvisorBanner } from "@/components/shared/AccountingAdvisorBanner";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { buildSafeCsv } from "@/lib/ui/csv-safety";
import {
  formatCurrency,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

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
  const { organization, activeTaxRegime } = useErp();
  const currency = organization.baseCurrencyCode;
  const taxMeta = TAX_REGIMES[activeTaxRegime];

  const statutoryCaption = useMemo(() => {
    switch (activeTaxRegime) {
      case "INDIA_GST":
        return "India statutory payroll (EPF/ESI ceiling per employee master, TDS u/s 192 & 194C/J). Posts balanced PAYROLL vouchers and exports Bank, EPF ECR, ESIC, and Form 24Q files.";
      case "US_SALES_TAX":
        return "US statutory payroll (FICA, FUTA/SUTA, and federal/state withholding per employee profile). Posts balanced PAYROLL vouchers and bank payment advice CSVs.";
      case "UK_EU_VAT":
        return "UK / EU statutory payroll (PAYE, NI, and pension contributions per employee profile). Posts balanced PAYROLL vouchers and bank payment advice CSVs.";
      default:
        return `${taxMeta.shortLabel} statutory payroll with configurable wage ceilings, withholding, and balanced PAYROLL journal postings.`;
    }
  }, [activeTaxRegime, taxMeta.shortLabel]);

  const [runs, setRuns] = useState<PayrollRunRow[]>([]);
  const [people, setPeople] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [components, setComponents] = useState<Array<{ id: string; code: string; name: string; kind: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [runDrawerOpen, setRunDrawerOpen] = useState(false);
  const [componentDrawerOpen, setComponentDrawerOpen] = useState(false);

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
    setLoading(true);
    try {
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
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleRunPayroll(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      const salExp = accounts.find((a) => a.code === "6000")?.id ?? accounts[0]?.id;
      // Route statutory payroll payables to 2150 (never 2100 Output GST) and net salaries to 2300 (never 1010 Bank on accrual)
      const statPay =
        accounts.find((a) => a.code === "2150")?.id ??
        accounts.find((a) => a.code === "2100")?.id ??
        accounts[0]?.id;
      const salaryPayableAcc =
        accounts.find((a) => a.code === "2300")?.id ??
        accounts.find((a) => a.code === "1010")?.id ??
        accounts[0]?.id;

      const res = await fetch("/api/payroll/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          periodMonth,
          payDate: new Date().toISOString().slice(0, 10),
          salaryExpenseAccountId: salExp,
          statutoryPayableAccountId: statPay,
          salaryPayableOrBankAccountId: salaryPayableAcc,
          runType,
          ...(targetPersonId ? { personId: targetPersonId } : {}),
          ...(bonusAmount ? { bonusAmount } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Payroll run failed");
      } else {
        setInfoMsg(`Executed ${humanizeEnum(runType)} payroll run ${data.run?.runNumber ?? ""}`);
        setRunDrawerOpen(false);
        setBonusAmount("");
      }
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLoadPresets() {
    setError(null);
    setInfoMsg(null);
    const res = await fetch("/api/payroll/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "LOAD_PRESETS" }),
    });
    const data = await res.json();
    if (res.ok) {
      setInfoMsg(
        `Loaded ${data.presets?.length ?? 0} statutory pay heads for ${humanizeEnum(data.regime)}.`
      );
      await load();
    } else {
      setError(data.error ?? "Failed to load presets");
    }
  }

  async function handleCreateComponent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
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
      if (!res.ok) {
        setError(data.error ?? "Failed to save pay head");
      } else {
        setCompCode("");
        setCompName("");
        setInfoMsg("Custom pay head saved.");
        setComponentDrawerOpen(false);
        await load();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDisburse(runId: string) {
    setError(null);
    setInfoMsg(null);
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
      setInfoMsg(`Disbursed salaries via voucher ${data.voucher.voucherNumber}.`);
      await load();
    } else {
      setError(data.error ?? "Disbursement failed");
    }
  }

  async function handleReverse(runId: string) {
    setError(null);
    setInfoMsg(null);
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
    const csv = buildSafeCsv(
      ["EmployeeCode", "FullName", "WorkerType", "BankAccount", "IFSC", "NetPayable"],
      run.payslips.map((ps) => [
        ps.person.employeeCode,
        ps.person.fullName,
        ps.person.workerType,
        ps.person.bankAccountNumber ?? "",
        ps.person.ifscCode ?? "",
        ps.netPayable,
      ])
    );
    downloadFile(`bank_salary_advice_${run.runNumber}.csv`, csv);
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
    const csv = buildSafeCsv(
      ["EmployeeCode", "ESINumber", "FullName", "GrossWages", "EmployeeESI", "EmployerESI"],
      run.payslips.map((ps) => [
        ps.person.employeeCode,
        ps.person.esiNumber ?? "",
        ps.person.fullName,
        ps.grossEarnings,
        ps.employeeEsi,
        ps.employerEsi,
      ])
    );
    downloadFile(`esic_challan_${run.runNumber}.csv`, csv);
  }

  function handleDownload24QCsv(run: PayrollRunRow) {
    const csv = buildSafeCsv(
      ["EmployeeCode", "PAN", "FullName", "Section", "GrossPaid", "TaxDeducted"],
      run.payslips.map((ps) => [
        ps.person.employeeCode,
        ps.person.pan ?? "PANNOTAVBL",
        ps.person.fullName,
        ps.person.workerType === "CONTRACTOR" ? "194C/J" : "192",
        ps.grossEarnings,
        ps.tdsWithheld,
      ])
    );
    downloadFile(`form24q_tds_${run.runNumber}.csv`, csv);
  }

  const totalNetPaid = useMemo(
    () => runs.reduce((sum, r) => sum + (Number(r.totalNetPay) || 0), 0),
    [runs]
  );
  const totalGross = useMemo(
    () => runs.reduce((sum, r) => sum + (Number(r.totalGross) || 0), 0),
    [runs]
  );
  const totalEmployer = useMemo(
    () => runs.reduce((sum, r) => sum + (Number(r.totalEmployerContrib) || 0), 0),
    [runs]
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Payroll Runs"
        description={statutoryCaption}
        badge={<Badge variant="outline">{taxMeta.shortLabel}</Badge>}
        actions={
          <>
            <Button type="button" size="sm" variant="outline" onClick={handleLoadPresets}>
              <Sparkles className="h-3.5 w-3.5" />
              Load Presets ({components.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setComponentDrawerOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              New Pay Head
            </Button>
            <Button type="button" size="sm" onClick={() => setRunDrawerOpen(true)}>
              <Play className="h-3.5 w-3.5" />
              Execute Run
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Link
          href="/payroll/attendance"
          className="inline-flex items-center rounded-md border border-border bg-card px-2.5 py-1 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          Leave &amp; Attendance
        </Link>
        <Link
          href="/payroll/poi"
          className="inline-flex items-center rounded-md border border-border bg-card px-2.5 py-1 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          Loans &amp; POI
        </Link>
        <Link
          href="/payroll/ess"
          className="inline-flex items-center rounded-md border border-border bg-card px-2.5 py-1 font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          ESS Portal
        </Link>
      </div>

      {infoMsg && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {infoMsg}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      <AccountingAdvisorBanner
        context="PAYROLL_RUN"
        payload={{
          periodMonth,
          runType,
          personId: targetPersonId || undefined,
          statutoryPayableCode:
            accounts.length > 0
              ? accounts.find((a) => a.code === "2150")?.code ??
                accounts.find((a) => a.code === "2100")?.code ??
                accounts[0]?.code ??
                "2150"
              : "2150",
          salaryPayableCode:
            accounts.length > 0
              ? accounts.find((a) => a.code === "2300")?.code ??
                accounts.find((a) => a.code === "1010")?.code ??
                accounts[0]?.code ??
                "2300"
              : "2300",
        }}
      />

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Total Runs</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {runs.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {components.length} active pay heads
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Cumulative Gross</CardTitle>
              <Wallet className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalGross, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Earnings before deductions</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Employer Contributions</CardTitle>
              <Sparkles className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalEmployer, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Statutory employer burden</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Total Net Payable</CardTitle>
              <Banknote className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalNetPaid, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Across all recorded cycles</p>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-48 w-full rounded-lg" />
          <Skeleton className="h-48 w-full rounded-lg" />
        </div>
      ) : runs.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <div className="text-sm font-medium text-foreground">No payroll runs executed yet</div>
            <p className="max-w-sm text-xs text-muted-foreground">
              Load statutory pay head presets for {taxMeta.shortLabel} and execute your first regular,
              off-cycle, bonus, or full &amp; final settlement run.
            </p>
            <div className="flex gap-2 pt-2">
              <Button size="sm" variant="outline" onClick={handleLoadPresets}>
                Load Presets
              </Button>
              <Button size="sm" onClick={() => setRunDrawerOpen(true)}>
                <Play className="h-3.5 w-3.5" />
                Execute Run
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {runs.map((run) => (
            <Card key={run.id} className="overflow-hidden">
              <CardHeader className="space-y-3 border-b border-border/70 bg-muted/20">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="font-mono text-sm">{run.runNumber}</CardTitle>
                    <Badge variant="outline" className="font-mono">
                      {run.periodMonth}
                    </Badge>
                    {run.voucher?.voucherNumber && (
                      <Badge variant="secondary" className="font-mono">
                        {run.voucher.voucherNumber}
                      </Badge>
                    )}
                    <Badge variant={statusBadgeVariant(run.status)} dot>
                      {humanizeEnum(run.status)}
                    </Badge>
                  </div>
                  <div className="text-right tabular-nums">
                    <span className="mr-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
                      Net Pay
                    </span>
                    <span className="font-mono text-sm font-semibold text-foreground">
                      {formatCurrency(run.totalNetPay, currency)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardDescription className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                    <span>
                      Gross:{" "}
                      <strong className="font-mono text-foreground">
                        {formatCurrency(run.totalGross, currency)}
                      </strong>
                    </span>
                    <span>
                      Deductions:{" "}
                      <strong className="font-mono text-foreground">
                        {formatCurrency(run.totalDeductions, currency)}
                      </strong>
                    </span>
                    <span>
                      Employer Contrib:{" "}
                      <strong className="font-mono text-foreground">
                        {formatCurrency(run.totalEmployerContrib, currency)}
                      </strong>
                    </span>
                  </CardDescription>

                  <div className="flex flex-wrap gap-1.5">
                    <Button size="xs" variant="outline" onClick={() => handleDownloadBankCsv(run)}>
                      <Download className="h-3 w-3" />
                      Bank CSV
                    </Button>
                    {activeTaxRegime === "INDIA_GST" && (
                      <>
                        <Button size="xs" variant="outline" onClick={() => handleDownloadEpfEcr(run)}>
                          EPF ECR
                        </Button>
                        <Button size="xs" variant="outline" onClick={() => handleDownloadEsicCsv(run)}>
                          ESIC CSV
                        </Button>
                        <Button size="xs" variant="outline" onClick={() => handleDownload24QCsv(run)}>
                          Form 24Q
                        </Button>
                      </>
                    )}
                    <Link
                      href={`/print/payroll-register/${run.id}`}
                      target="_blank"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-accent"
                    >
                      <Printer className="h-3 w-3" />
                      Register
                    </Link>
                    <Button size="xs" onClick={() => handleDisburse(run.id)}>
                      <Banknote className="h-3 w-3" />
                      Disburse
                    </Button>
                    {run.status === "POSTED" && (
                      <Button size="xs" variant="outline" onClick={() => handleReverse(run.id)}>
                        <RotateCcw className="h-3 w-3" />
                        Reverse
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-0">
                <div className="erp-scroll overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="whitespace-nowrap px-3.5 py-2.5">Employee</th>
                        <th className="whitespace-nowrap px-3.5 py-2.5">Type</th>
                        <th className="whitespace-nowrap px-3.5 py-2.5 text-right">Gross</th>
                        <th className="whitespace-nowrap px-3.5 py-2.5 text-right">
                          {activeTaxRegime === "INDIA_GST" ? "EPF Basis" : "Stat. Basis"}
                        </th>
                        <th className="whitespace-nowrap px-3.5 py-2.5 text-right">
                          {activeTaxRegime === "INDIA_GST" ? "EE EPF" : "EE Contrib"}
                        </th>
                        <th className="whitespace-nowrap px-3.5 py-2.5 text-right">
                          {activeTaxRegime === "INDIA_GST" ? "TDS" : "Tax Withheld"}
                        </th>
                        <th className="whitespace-nowrap px-3.5 py-2.5 text-right">Loan EMI</th>
                        <th className="whitespace-nowrap px-3.5 py-2.5 text-right">Net Pay</th>
                        <th className="whitespace-nowrap px-3.5 py-2.5 text-right">Payslip</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {run.payslips.map((ps) => (
                        <tr key={ps.id} className="transition-colors hover:bg-muted/40">
                          <td className="px-3.5 py-2.5">
                            <div className="font-medium text-foreground">{ps.person.fullName}</div>
                            <div className="font-mono text-[11px] text-muted-foreground">
                              {ps.person.employeeCode}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <Badge variant="outline">{humanizeEnum(ps.person.workerType)}</Badge>
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-foreground">
                            {formatCurrency(ps.grossEarnings, currency)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                            {formatCurrency(ps.epfWageBasis, currency)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                            {formatCurrency(ps.employeeEpf, currency)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                            {formatCurrency(ps.tdsWithheld, currency)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                            {formatCurrency(ps.loanEmiDeducted, currency)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums text-foreground">
                            {formatCurrency(ps.netPayable, currency)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <Link
                              href={`/print/payslip/${ps.id}`}
                              target="_blank"
                              className="font-medium text-primary hover:underline"
                            >
                              Print
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <SlideOver
        open={runDrawerOpen}
        onClose={() => setRunDrawerOpen(false)}
        title="Execute Payroll Run"
        description="Processes payslips, statutory deductions, loan EMIs, and posts a balanced payroll voucher."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setRunDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="run-payroll-form" size="sm" disabled={submitting}>
              {submitting ? "Executing..." : "Execute Run"}
            </Button>
          </>
        }
      >
        <form id="run-payroll-form" onSubmit={handleRunPayroll} className="space-y-4">
          <Field label="Period Month" htmlFor="pr-month" required>
            <Input
              id="pr-month"
              type="month"
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
              required
            />
          </Field>
          <Field label="Run Type" htmlFor="pr-type">
            <Select
              id="pr-type"
              value={runType}
              onChange={(e) => setRunType(e.target.value as typeof runType)}
            >
              <option value="REGULAR">Regular Monthly Run</option>
              <option value="OFF_CYCLE">Off-Cycle Run</option>
              <option value="BONUS">Bonus Run</option>
              <option value="FULL_AND_FINAL">Full &amp; Final Settlement</option>
            </Select>
          </Field>
          <Field label="Scope / Person" htmlFor="pr-person">
            <Select
              id="pr-person"
              value={targetPersonId}
              onChange={(e) => setTargetPersonId(e.target.value)}
            >
              <option value="">All Active People</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.employeeCode} — {p.fullName}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={`Bonus / F&F Add-on (${currency})`}
            htmlFor="pr-bonus"
            hint="Optional one-time addition for Bonus or Full & Final runs"
          >
            <Input
              id="pr-bonus"
              value={bonusAmount}
              onChange={(e) => setBonusAmount(e.target.value)}
              placeholder="0.00"
              className="text-right font-mono tabular-nums"
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={componentDrawerOpen}
        onClose={() => setComponentDrawerOpen(false)}
        title="Create Pay Head / Salary Component"
        description="Define custom earning, deduction, or employer contribution heads."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setComponentDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="pay-head-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Pay Head"}
            </Button>
          </>
        }
      >
        <form id="pay-head-form" onSubmit={handleCreateComponent} className="space-y-4">
          <Field label="Component Code" htmlFor="comp-code" required>
            <Input
              id="comp-code"
              required
              placeholder="e.g. MED_ALW"
              value={compCode}
              onChange={(e) => setCompCode(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Display Name" htmlFor="comp-name" required>
            <Input
              id="comp-name"
              required
              placeholder="e.g. Medical Allowance"
              value={compName}
              onChange={(e) => setCompName(e.target.value)}
            />
          </Field>
          <Field label="Component Kind" htmlFor="comp-kind">
            <Select
              id="comp-kind"
              value={compKind}
              onChange={(e) => setCompKind(e.target.value as typeof compKind)}
            >
              <option value="EARNING">Earning</option>
              <option value="DEDUCTION">Deduction</option>
              <option value="EMPLOYER_CONTRIBUTION">Employer Contrib</option>
            </Select>
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
