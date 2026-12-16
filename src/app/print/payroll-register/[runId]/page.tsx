import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintPayrollRegisterPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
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

  return (
    <div className="mx-auto max-w-4xl bg-white p-8 text-black">
      <div className="mb-6 flex items-start justify-between border-b pb-4">
        <div>
          <h1 className="text-xl font-bold">{run.organization.legalName ?? run.organization.name}</h1>
          <p className="text-xs text-gray-600">
            Payroll Register • Run {run.runNumber} • Period {run.periodMonth} • Voucher {run.voucher?.voucherNumber ?? "—"}
          </p>
        </div>
        <PrintButton />
      </div>

      <table className="mb-6 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b bg-gray-100 text-left">
            <th className="p-2">Code</th>
            <th className="p-2">Name</th>
            <th className="p-2">Category</th>
            <th className="p-2 text-right">Gross</th>
            <th className="p-2 text-right">EE EPF</th>
            <th className="p-2 text-right">ER EPF</th>
            <th className="p-2 text-right">TDS</th>
            <th className="p-2 text-right">Loan EMI</th>
            <th className="p-2 text-right">Net Pay</th>
          </tr>
        </thead>
        <tbody>
          {run.payslips.map((ps) => (
            <tr key={ps.id} className="border-b">
              <td className="p-2 font-mono">{ps.person.employeeCode}</td>
              <td className="p-2">{ps.person.fullName}</td>
              <td className="p-2">{ps.person.workerType}</td>
              <td className="p-2 text-right font-mono">{ps.grossEarnings.toString()}</td>
              <td className="p-2 text-right font-mono">{ps.employeeEpf.toString()}</td>
              <td className="p-2 text-right font-mono">{ps.employerEpf.toString()}</td>
              <td className="p-2 text-right font-mono">{ps.tdsWithheld.toString()}</td>
              <td className="p-2 text-right font-mono">{ps.loanEmiDeducted.toString()}</td>
              <td className="p-2 text-right font-mono font-bold">{ps.netPayable.toString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="grid grid-cols-4 gap-3 rounded border bg-gray-50 p-3 text-xs font-semibold">
        <div>Total Gross: {run.totalGross.toString()}</div>
        <div>Total Deductions: {run.totalDeductions.toString()}</div>
        <div>Employer Contrib: {run.totalEmployerContrib.toString()}</div>
        <div>Total Net Pay: {run.totalNetPay.toString()}</div>
      </div>
    </div>
  );
}
