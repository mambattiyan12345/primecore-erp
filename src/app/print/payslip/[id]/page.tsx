import React from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { PrintButton } from "@/components/shared/PrintButton";

export const dynamic = "force-dynamic";

export default async function PrintPayslipPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) notFound();
  const { id } = await params;

  const payslip = await prisma.payslip.findFirst({
    where: { id, payrollRun: { organizationId: session.organizationId } },
    include: {
      person: true,
      payrollRun: { include: { organization: true } },
      lines: true,
    },
  });
  if (!payslip) notFound();

  return (
    <div className="mx-auto max-w-2xl bg-white p-8 text-black">
      <div className="mb-6 flex items-start justify-between border-b pb-4">
        <div>
          <h1 className="text-xl font-bold">{payslip.payrollRun.organization.name}</h1>
          <p className="text-xs text-gray-600">
            Payslip for Period {payslip.payrollRun.periodMonth} • Run {payslip.payrollRun.runNumber}
          </p>
        </div>
        <PrintButton />
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 rounded border p-3 text-xs">
        <div><strong>Name:</strong> {payslip.person.fullName}</div>
        <div><strong>Employee Code:</strong> {payslip.person.employeeCode}</div>
        <div><strong>Category:</strong> {payslip.person.workerType}</div>
        <div><strong>EPF Wage Basis:</strong> {payslip.epfWageBasis.toString()}</div>
      </div>

      <table className="mb-6 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b bg-gray-100 text-left">
            <th className="p-2">Component</th>
            <th className="p-2">Type</th>
            <th className="p-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {payslip.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="p-2">{l.label}</td>
              <td className="p-2">{l.kind}</td>
              <td className="p-2 text-right font-mono">{l.amount.toString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex justify-between rounded border bg-gray-50 p-3 text-sm font-bold">
        <span>Net Payable ({payslip.payrollRun.organization.baseCurrencyCode}):</span>
        <span className="font-mono">{payslip.netPayable.toString()}</span>
      </div>
    </div>
  );
}
