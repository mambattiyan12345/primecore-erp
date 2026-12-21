import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { d, formatCurrency, roundMoney, sumMoney } from "@/lib/decimal";
import { formatDateShort, humanizeEnum } from "@/lib/ui/formatters";

export const dynamic = "force-dynamic";

interface TemplatePrefs {
  headerNote?: string;
  footerNote?: string;
  watermark?: string;
  showWatermark?: boolean;
}

function sanitizeLineLabel(label: string): string {
  // Never surface hardcoded legacy "₹25k" / "₹25,000" wage ceiling strings stored in older runs
  return label
    .replace(/\s*\(\s*12%\s*cap\s*₹?\s*25[,.]?0*k?\s*\)/gi, "")
    .replace(/\s*\(\s*12%\s*₹?\s*25[,.]?0*k?\s*cap\s*\)/gi, "")
    .replace(/\bcap\s*₹?\s*25[,.]?000\b/gi, "statutory/configured ceiling")
    .trim();
}

function maskAccountNumber(acct: string | null | undefined): string {
  if (!acct) return "—";
  const clean = acct.trim();
  if (clean.length <= 4) return clean;
  return `${"•".repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

function integerToWordsIndian(num: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const belowHundred = (n: number) => (n < 20 ? ones[n] ?? "" : `${tens[Math.floor(n / 10)] ?? ""}${n % 10 ? ` ${ones[n % 10]}` : ""}`);
  const belowThousand = (n: number) => `${Math.floor(n / 100) ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? " " : ""}` : ""}${n % 100 ? belowHundred(n % 100) : ""}`;
  if (num === 0) return "Zero";
  let rem = Math.floor(Math.abs(num));
  const parts: string[] = [];
  if (Math.floor(rem / 10000000) > 0) {
    parts.push(`${integerToWordsIndian(Math.floor(rem / 10000000))} Crore`);
    rem %= 10000000;
  }
  if (Math.floor(rem / 100000) > 0) {
    parts.push(`${belowHundred(Math.floor(rem / 100000))} Lakh`);
    rem %= 100000;
  }
  if (Math.floor(rem / 1000) > 0) {
    parts.push(`${belowHundred(Math.floor(rem / 1000))} Thousand`);
    rem %= 1000;
  }
  if (rem > 0) parts.push(belowThousand(rem));
  return parts.join(" ");
}

function integerToWordsIntl(num: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const belowThousand = (n: number) => {
    const h = Math.floor(n / 100);
    const r = n % 100;
    const tail = r < 20 ? ones[r] ?? "" : `${tens[Math.floor(r / 10)] ?? ""}${r % 10 ? ` ${ones[r % 10]}` : ""}`;
    return `${h ? `${ones[h]} Hundred${r ? " " : ""}` : ""}${tail}`;
  };
  if (num === 0) return "Zero";
  let rem = Math.floor(Math.abs(num));
  const scales = ["", "Thousand", "Million", "Billion", "Trillion"];
  const chunks: string[] = [];
  let idx = 0;
  while (rem > 0 && idx < scales.length) {
    const chunk = rem % 1000;
    if (chunk > 0) chunks.unshift(`${belowThousand(chunk)}${scales[idx] ? ` ${scales[idx]}` : ""}`);
    rem = Math.floor(rem / 1000);
    idx += 1;
  }
  return chunks.join(" ");
}

function amountToWords(value: string, currencyCode: string): string {
  const rounded = roundMoney(value, 2);
  const [intStr, decStr] = rounded.abs().toFixed(2).split(".");
  const intPart = Number(intStr);
  const decPart = Number(decStr);
  const unitMap: Record<string, { major: string; minor: string; indian: boolean }> = {
    INR: { major: "Rupees", minor: "Paise", indian: true },
    USD: { major: "Dollars", minor: "Cents", indian: false },
    GBP: { major: "Pounds", minor: "Pence", indian: false },
    EUR: { major: "Euros", minor: "Cents", indian: false },
  };
  const cfg = unitMap[currencyCode] ?? { major: currencyCode, minor: "Subunits", indian: false };
  const whole = cfg.indian ? integerToWordsIndian(intPart) : integerToWordsIntl(intPart);
  const dec = decPart > 0 ? ` and ${cfg.indian ? integerToWordsIndian(decPart) : integerToWordsIntl(decPart)} ${cfg.minor}` : "";
  return `${rounded.isNegative() ? "Minus " : ""}${cfg.major} ${whole}${dec} Only`;
}

function AccessDenied({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-6 text-zinc-950">
      <div className="w-full max-w-md rounded-lg border border-zinc-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-2 inline-flex rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700">
          403 Forbidden
        </div>
        <h1 className="text-base font-semibold text-zinc-950">Access Denied</h1>
        <p className="mt-1.5 text-xs text-zinc-600">{message}</p>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex h-8 items-center rounded-md border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
        >
          Back to ERP
        </Link>
      </div>
    </div>
  );
}

export default async function PrintPayslipPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "payroll:operate")) {
    return (
      <AccessDenied message="Your role does not have permission (payroll:operate) to view or print confidential employee payslips." />
    );
  }

  const { id } = await params;

  const payslip = await prisma.payslip.findFirst({
    where: { id, payrollRun: { organizationId: session.organizationId } },
    include: {
      person: {
        include: {
          department: true,
          designation: true,
        },
      },
      payrollRun: {
        include: {
          organization: true,
          voucher: true,
        },
      },
      lines: true,
    },
  });
  if (!payslip) notFound();

  const org = payslip.payrollRun.organization;
  const regime = org.activeTaxRegime;
  const regimeMeta = TAX_REGIMES[regime] ?? TAX_REGIMES.GLOBAL_CUSTOM;
  const isIndiaGst = regime === "INDIA_GST";
  const currency = org.baseCurrencyCode;
  const prefs = (org.templatePrefsJson as TemplatePrefs | null) ?? {};

  const watermark =
    prefs.watermark?.trim() ||
    (prefs.showWatermark !== false &&
    ["DRAFT", "REVERSED"].includes(payslip.payrollRun.status)
      ? humanizeEnum(payslip.payrollRun.status).toUpperCase()
      : null);

  const earnings = payslip.lines.filter((l) => l.kind === "EARNING");
  const deductions = payslip.lines.filter((l) => l.kind === "DEDUCTION");
  const employerContribs = payslip.lines.filter(
    (l) => l.kind === "EMPLOYER_CONTRIBUTION"
  );

  // Fallback rows if summary columns have non-zero values not itemized in lines
  const earningsTotal =
    earnings.length > 0
      ? sumMoney(earnings.map((l) => l.amount))
      : d(payslip.grossEarnings);
  const deductionsTotal =
    deductions.length > 0
      ? sumMoney(deductions.map((l) => l.amount))
      : d(payslip.totalDeductions);
  const employerContribTotal =
    employerContribs.length > 0
      ? sumMoney(employerContribs.map((l) => l.amount))
      : d(payslip.employerEpf).plus(d(payslip.employerEsi));

  const maxRows = Math.max(earnings.length, deductions.length, 1);

  return (
    <PrintShell
      size="lg"
      companyName={org.legalName ?? org.name}
      companySubtitle={
        <p className="flex flex-wrap gap-x-3 gap-y-0.5">
          <span>{regimeMeta.shortLabel}</span>
          <span>
            {regimeMeta.taxIdLabel}:{" "}
            <span className="font-mono font-medium text-zinc-900">
              {(isIndiaGst
                ? org.gstin
                : regime === "US_SALES_TAX"
                  ? org.ein
                  : org.vatNumber) ?? "Unregistered"}
            </span>
          </span>
          <span>Confidential Employee Payslip</span>
        </p>
      }
      headerNote={prefs.headerNote}
      footerNote={prefs.footerNote}
      watermark={watermark}
      documentTitle="PAYSLIP"
      documentNumber={payslip.payrollRun.runNumber}
      documentMeta={
        <>
          <div>Period: {payslip.payrollRun.periodMonth}</div>
          <div>Pay Date: {formatDateShort(payslip.payrollRun.payDate)}</div>
          <div className="pt-0.5">
            <span className="inline-flex rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-800">
              {humanizeEnum(payslip.payrollRun.status)}
            </span>
          </div>
        </>
      }
      backHref="/payroll/runs"
      backLabel="Back to Payroll Runs"
      statutoryFooter={
        <div className="space-y-2 text-[10px] text-zinc-500">
          <p>
            This is a confidential, computer-generated payslip issued for{" "}
            {payslip.payrollRun.periodMonth}. Employer contributions are part of total Cost
            to Company (CTC) and are not deducted from Net Payable.
          </p>
          <div className="grid grid-cols-2 items-end gap-8 pt-3 text-[11px] text-zinc-700">
            <div className="mt-4 border-t border-zinc-400 pt-1 font-medium">
              Employee Acknowledgement
            </div>
            <div className="text-right">
              <div className="mt-4 border-t border-zinc-400 pt-1 font-medium">
                Authorised HR / Payroll Signatory
              </div>
            </div>
          </div>
        </div>
      }
    >
      {/* Employee & Statutory Profile Grid */}
      <div className="grid grid-cols-1 gap-3 rounded-md border border-zinc-200 bg-zinc-50/50 p-3 text-xs sm:grid-cols-2">
        <dl className="grid grid-cols-2 gap-x-2 gap-y-1">
          <dt className="text-zinc-500">Employee Name</dt>
          <dd className="font-semibold text-zinc-950">{payslip.person.fullName}</dd>
          <dt className="text-zinc-500">Employee Code</dt>
          <dd className="font-mono font-medium text-zinc-950">
            {payslip.person.employeeCode}
          </dd>
          <dt className="text-zinc-500">Category</dt>
          <dd className="text-zinc-900">{humanizeEnum(payslip.person.workerType)}</dd>
          <dt className="text-zinc-500">Department</dt>
          <dd className="text-zinc-900">{payslip.person.department?.name ?? "—"}</dd>
          <dt className="text-zinc-500">Designation</dt>
          <dd className="text-zinc-900">{payslip.person.designation?.name ?? "—"}</dd>
        </dl>

        <dl className="grid grid-cols-2 gap-x-2 gap-y-1">
          <dt className="text-zinc-500">Date of Joining</dt>
          <dd className="text-zinc-900">
            {formatDateShort(payslip.person.dateOfJoining)}
          </dd>
          <dt className="text-zinc-500">Bank Account</dt>
          <dd className="font-mono text-zinc-900">
            {maskAccountNumber(payslip.person.bankAccountNumber)}
          </dd>
          {isIndiaGst && (
            <>
              <dt className="text-zinc-500">PAN</dt>
              <dd className="font-mono text-zinc-900">{payslip.person.pan ?? "—"}</dd>
              <dt className="text-zinc-500">UAN (EPFO)</dt>
              <dd className="font-mono text-zinc-900">
                {payslip.person.uanNumber ?? "—"}
              </dd>
              <dt className="text-zinc-500">EPF Wage Basis</dt>
              <dd className="tabular-nums text-zinc-900">
                {formatCurrency(payslip.epfWageBasis, currency)}
              </dd>
            </>
          )}
          {!isIndiaGst && (
            <>
              <dt className="text-zinc-500">Voucher Ref</dt>
              <dd className="font-mono text-zinc-900">
                {payslip.payrollRun.voucher?.voucherNumber ?? "—"}
              </dd>
            </>
          )}
        </dl>
      </div>

      {/* Side-by-Side Earnings vs Deductions Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse border border-zinc-200 text-xs">
          <thead>
            <tr className="border-b border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
              <th className="w-[33%] border-r border-zinc-200 p-2 text-left">Earnings</th>
              <th className="w-[17%] border-r border-zinc-300 p-2 text-right">Amount</th>
              <th className="w-[33%] border-r border-zinc-200 p-2 text-left">Deductions</th>
              <th className="w-[17%] p-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: maxRows }).map((_, idx) => {
              const earn = earnings[idx];
              const ded = deductions[idx];
              return (
                <tr key={idx} className="border-b border-zinc-200">
                  <td className="border-r border-zinc-200 p-2 text-zinc-950">
                    {earn ? sanitizeLineLabel(earn.label) : ""}
                  </td>
                  <td className="border-r border-zinc-300 p-2 text-right tabular-nums text-zinc-950">
                    {earn ? formatCurrency(earn.amount, currency) : ""}
                  </td>
                  <td className="border-r border-zinc-200 p-2 text-zinc-950">
                    {ded ? sanitizeLineLabel(ded.label) : ""}
                  </td>
                  <td className="p-2 text-right tabular-nums text-zinc-950">
                    {ded ? formatCurrency(ded.amount, currency) : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-semibold text-zinc-950">
              <td className="border-r border-zinc-200 p-2">Total Gross Earnings</td>
              <td className="border-r border-zinc-300 p-2 text-right tabular-nums">
                {formatCurrency(earningsTotal, currency)}
              </td>
              <td className="border-r border-zinc-200 p-2">Total Deductions</td>
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(deductionsTotal, currency)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Employer Contributions Table (separate from Net Pay deductions) */}
      {(employerContribs.length > 0 || employerContribTotal.gt(0)) && (
        <section className="print-avoid-break space-y-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
            Employer Contributions (Part of CTC — Not Deducted from Net Pay)
          </h2>
          <table className="w-full border-collapse border border-zinc-200 text-xs">
            <thead>
              <tr className="border-b border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
                <th className="p-2 text-left">Component</th>
                <th className="p-2 text-left">Code</th>
                <th className="p-2 text-right">Employer Contribution</th>
              </tr>
            </thead>
            <tbody>
              {employerContribs.length > 0 ? (
                employerContribs.map((l) => (
                  <tr key={l.id} className="border-b border-zinc-200">
                    <td className="p-2 text-zinc-950">{sanitizeLineLabel(l.label)}</td>
                    <td className="p-2 font-mono text-[11px] text-zinc-600">{l.code}</td>
                    <td className="p-2 text-right tabular-nums text-zinc-950">
                      {formatCurrency(l.amount, currency)}
                    </td>
                  </tr>
                ))
              ) : (
                <>
                  {d(payslip.employerEpf).gt(0) && (
                    <tr className="border-b border-zinc-200">
                      <td className="p-2 text-zinc-950">
                        {isIndiaGst ? "Employer EPF / EPS" : "Employer Retirement / NI"}
                      </td>
                      <td className="p-2 font-mono text-[11px] text-zinc-600">ER_EPF</td>
                      <td className="p-2 text-right tabular-nums">
                        {formatCurrency(payslip.employerEpf, currency)}
                      </td>
                    </tr>
                  )}
                  {d(payslip.employerEsi).gt(0) && (
                    <tr className="border-b border-zinc-200">
                      <td className="p-2 text-zinc-950">Employer ESI</td>
                      <td className="p-2 font-mono text-[11px] text-zinc-600">ER_ESI</td>
                      <td className="p-2 text-right tabular-nums">
                        {formatCurrency(payslip.employerEsi, currency)}
                      </td>
                    </tr>
                  )}
                </>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-zinc-300 bg-zinc-50 font-semibold text-zinc-950">
                <td className="p-2" colSpan={2}>
                  Total Employer Contributions
                </td>
                <td className="p-2 text-right tabular-nums">
                  {formatCurrency(employerContribTotal, currency)}
                </td>
              </tr>
            </tfoot>
          </table>
        </section>
      )}

      {/* Net Payable & Amount in Words */}
      <div className="print-avoid-break rounded-md border-2 border-zinc-900 bg-zinc-50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-700">
            Net Payable ({currency})
          </span>
          <span className="text-lg font-bold tabular-nums text-zinc-950">
            {formatCurrency(payslip.netPayable, currency)}
          </span>
        </div>
        <div className="mt-1 border-t border-zinc-200 pt-1 text-[11px] text-zinc-700">
          <strong>In Words:</strong>{" "}
          {amountToWords(payslip.netPayable.toString(), currency)}
        </div>
      </div>
    </PrintShell>
  );
}
