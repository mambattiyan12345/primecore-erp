import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import {
  disbursePayrollRun,
  executePayrollRun,
  loadRegimePayHeadPresets,
} from "@/lib/erp/payroll-engine";

export async function GET() {
  try {
    const session = await requireSession("payroll:operate");
    const runs = await prisma.payrollRun.findMany({
      where: { organizationId: session.organizationId },
      include: {
        voucher: { select: { voucherNumber: true } },
        payslips: {
          include: {
            person: { select: { employeeCode: true, fullName: true, workerType: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return NextResponse.json({ runs });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch payroll runs" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("payroll:operate");
    const body = await req.json();

    if (body.kind === "LOAD_PRESETS") {
      const org = await prisma.organization.findUniqueOrThrow({
        where: { id: session.organizationId },
        select: { activeTaxRegime: true },
      });
      const presets = await loadRegimePayHeadPresets(session.organizationId, org.activeTaxRegime);
      return NextResponse.json({ presets, regime: org.activeTaxRegime }, { status: 201 });
    }

    if (body.kind === "DISBURSE") {
      const schema = z.object({
        payrollRunId: z.string().min(1),
        paymentDate: z.string().min(1),
        salaryPayableAccountId: z.string().min(1),
        bankAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const voucher = await disbursePayrollRun({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ voucher }, { status: 201 });
    }

    const schema = z.object({
      periodMonth: z.string().regex(/^\d{4}-\d{2}$/),
      payDate: z.string().min(1),
      salaryExpenseAccountId: z.string().min(1),
      statutoryPayableAccountId: z.string().min(1),
      salaryPayableOrBankAccountId: z.string().min(1),
    });
    const input = schema.parse(body);

    const run = await executePayrollRun({
      organizationId: session.organizationId,
      ...input,
      actorId: session.userId,
    });
    return NextResponse.json({ run }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Payroll run failed" },
      { status: 400 }
    );
  }
}
