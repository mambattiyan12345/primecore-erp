import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { d, formatCurrency, sumMoney } from "@/lib/decimal";
import { formatDateShort, humanizeEnum } from "@/lib/ui/formatters";

export const dynamic = "force-dynamic";

interface TemplatePrefs {
  headerNote?: string;
  footerNote?: string;
  watermark?: string;
  showWatermark?: boolean;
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

export default async function PrintPayrollRegisterPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "payroll:operate")) {
    return (
      <AccessDenied message="Your role does not have permission (payroll:operate) to view or print confidential payroll registers." />
    );
  }

  const { runId } = await params;

  const run = await prisma.payrollRun.findFirst({
    where: { id: runId, organizationId: session.organizationId },
    include: {
      organization: true,
      voucher: true,
      payslips: {
        include: { person: true },
        orderBy: { person: { employeeCode: "asc" } },
      },
    },
  });
  if (!run) notFound();

  const regime = run.organization.activeTaxRegime;
  const regimeMeta = TAX_REGIMES[regime] ?? TAX_REGIMES.GLOBAL_CUSTOM;
  const isIndiaGst = regime === "INDIA_GST";
  const currency = run.organization.baseCurrencyCode;
  const prefs = (run.organization.templatePrefsJson as TemplatePrefs | null) ?? {};

  const orgTaxId =
    regime === "INDIA_GST"
      ? run.organization.gstin
      : regime === "US_SALES_TAX"
        ? run.organization.ein
        : regime === "UK_EU_VAT"
          ? run.organization.vatNumber
          : run.organization.gstin ?? run.organization.vatNumber ?? run.organization.ein;

  const watermark =
    prefs.watermark?.trim() ||
    (prefs.showWatermark !== false &&
    ["DRAFT", "REVERSED"].includes(run.status)
      ? humanizeEnum(run.status).toUpperCase()
      : null);

  const totals = {
    gross: sumMoney(run.payslips.map((p) => p.grossEarnings)),
    eeEpf: sumMoney(run.payslips.map((p) => p.employeeEpf)),
    eeEsi: sumMoney(run.payslips.map((p) => p.employeeEsi)),
    pt: sumMoney(run.payslips.map((p) => p.professionalTax)),
    tds: sumMoney(run.payslips.map((p) => p.tdsWithheld)),
    loanEmi: sumMoney(run.payslips.map((p) => p.loanEmiDeducted)),
    totalDeductions: sumMoney(run.payslips.map((p) => p.totalDeductions)),
    erContrib: sumMoney(
      run.payslips.map((p) => d(p.employerEpf).plus(d(p.employerEsi)))
    ),
    netPay: sumMoney(run.payslips.map((p) => p.netPayable)),
  };

  return (
    <PrintShell
      landscape={true}
      size="wide"
      companyName={run.organization.legalName ?? run.organization.name}
      companySubtitle={
        <p className="flex flex-wrap gap-x-3 gap-y-0.5">
          <span>{regimeMeta.shortLabel}</span>
          <span>
            {regimeMeta.taxIdLabel}:{" "}
            <span className="font-mono font-medium text-zinc-900">
              {orgTaxId ?? "Unregistered"}
            </span>
          </span>
          <span>Confidential Payroll Record</span>
        </p>
      }
      headerNote={prefs.headerNote}
      footerNote={prefs.footerNote}
      watermark={watermark}
      documentTitle="PAYROLL REGISTER"
      documentNumber={run.runNumber}
      documentMeta={
        <>
          <div>Period: {run.periodMonth}</div>
          <div>Pay Date: {formatDateShort(run.payDate)}</div>
          <div>
            Voucher:{" "}
            <span className="font-mono text-zinc-900">
              {run.voucher?.voucherNumber ?? "—"}
            </span>
          </div>
          <div className="pt-0.5">
            <span className="inline-flex rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-800">
              {humanizeEnum(run.status)}
            </span>
          </div>
        </>
      }
      backHref="/payroll/runs"
      backLabel="Back to Payroll Runs"
      statutoryFooter={
        <div className="space-y-3">
          <p className="text-[10px] text-zinc-500">
            Strictly Confidential — Authorized HR / Payroll &amp; Finance personnel only.
            Retain with statutory books of account.
          </p>
          <div className="grid grid-cols-3 items-end gap-8 pt-2 text-[11px] text-zinc-700">
            <div className="mt-6 border-t border-zinc-400 pt-1.5 font-medium">
              Prepared By (HR / Payroll)
            </div>
            <div className="mt-6 border-t border-zinc-400 pt-1.5 text-center font-medium">
              Verified By (Finance / Accounts)
            </div>
            <div className="mt-6 border-t border-zinc-400 pt-1.5 text-right font-medium">
              Approved By (Authorised Signatory)
            </div>
          </div>
        </div>
      }
    >
      {/* Run Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-md border border-zinc-200 bg-zinc-50/70 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Total Gross
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-zinc-950">
            {formatCurrency(run.totalGross, currency)}
          </div>
        </div>
        <div className="rounded-md border border-zinc-200 bg-zinc-50/70 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Total Deductions
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-zinc-950">
            {formatCurrency(run.totalDeductions, currency)}
          </div>
        </div>
        <div className="rounded-md border border-zinc-200 bg-zinc-50/70 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Employer Contrib.
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-zinc-950">
            {formatCurrency(run.totalEmployerContrib, currency)}
          </div>
        </div>
        <div className="rounded-md border border-zinc-900 bg-zinc-50 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
            Total Net Pay ({run.payslips.length} staff)
          </div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-zinc-950">
            {formatCurrency(run.totalNetPay, currency)}
          </div>
        </div>
      </div>

      {/* Landscape Payroll Register Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="border-y border-zinc-300 bg-zinc-100 text-[10px] font-semibold uppercase tracking-wider text-zinc-700">
              <th className="p-2 text-left">Code</th>
              <th className="p-2 text-left">Employee Name</th>
              <th className="p-2 text-left">Category</th>
              <th className="p-2 text-right">Gross</th>
              <th className="p-2 text-right">{isIndiaGst ? "EE EPF" : "EE Ret./NI"}</th>
              {isIndiaGst && <th className="p-2 text-right">EE ESI</th>}
              {isIndiaGst && <th className="p-2 text-right">PT</th>}
              <th className="p-2 text-right">{isIndiaGst ? "TDS" : "Tax W/H"}</th>
              <th className="p-2 text-right">Loan EMI</th>
              <th className="p-2 text-right">Total Ded.</th>
              <th className="p-2 text-right">{isIndiaGst ? "ER EPF+ESI" : "ER Contrib."}</th>
              <th className="p-2 text-right">Net Pay</th>
            </tr>
          </thead>
          <tbody>
            {run.payslips.map((ps) => {
              const erContrib = d(ps.employerEpf).plus(d(ps.employerEsi));
              return (
                <tr key={ps.id} className="border-b border-zinc-200">
                  <td className="p-2 font-mono text-zinc-800">{ps.person.employeeCode}</td>
                  <td className="p-2 font-medium text-zinc-950">{ps.person.fullName}</td>
                  <td className="p-2 text-zinc-700">
                    {humanizeEnum(ps.person.workerType)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatCurrency(ps.grossEarnings, currency)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatCurrency(ps.employeeEpf, currency)}
                  </td>
                  {isIndiaGst && (
                    <td className="p-2 text-right tabular-nums">
                      {formatCurrency(ps.employeeEsi, currency)}
                    </td>
                  )}
                  {isIndiaGst && (
                    <td className="p-2 text-right tabular-nums">
                      {formatCurrency(ps.professionalTax, currency)}
                    </td>
                  )}
                  <td className="p-2 text-right tabular-nums">
                    {formatCurrency(ps.tdsWithheld, currency)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatCurrency(ps.loanEmiDeducted, currency)}
                  </td>
                  <td className="p-2 text-right tabular-nums text-zinc-700">
                    {formatCurrency(ps.totalDeductions, currency)}
                  </td>
                  <td className="p-2 text-right tabular-nums text-zinc-700">
                    {formatCurrency(erContrib, currency)}
                  </td>
                  <td className="p-2 text-right font-bold tabular-nums text-zinc-950">
                    {formatCurrency(ps.netPayable, currency)}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-y-2 border-zinc-400 bg-zinc-50 font-bold text-zinc-950">
              <td className="p-2" colSpan={3}>
                Register Totals ({run.payslips.length} record
                {run.payslips.length === 1 ? "" : "s"})
              </td>
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(totals.gross, currency)}
              </td>
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(totals.eeEpf, currency)}
              </td>
              {isIndiaGst && (
                <td className="p-2 text-right tabular-nums">
                  {formatCurrency(totals.eeEsi, currency)}
                </td>
              )}
              {isIndiaGst && (
                <td className="p-2 text-right tabular-nums">
                  {formatCurrency(totals.pt, currency)}
                </td>
              )}
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(totals.tds, currency)}
              </td>
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(totals.loanEmi, currency)}
              </td>
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(totals.totalDeductions, currency)}
              </td>
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(totals.erContrib, currency)}
              </td>
              <td className="p-2 text-right tabular-nums">
                {formatCurrency(totals.netPay, currency)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </PrintShell>
  );
}
