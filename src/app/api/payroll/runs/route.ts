import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d } from "@/lib/decimal";
import {
  disbursePayrollRun,
  executePayrollRun,
  loadRegimePayHeadPresets,
  reversePayrollRun,
} from "@/lib/erp/payroll-engine";

export async function GET() {
  try {
    const session = await requireSession("payroll:operate", { readOnly: true });
    const [runs, salaryComponents, people] = await Promise.all([
      prisma.payrollRun.findMany({
        where: { organizationId: session.organizationId },
        include: {
          voucher: { select: { voucherNumber: true } },
          payslips: {
            include: {
              person: {
                select: {
                  employeeCode: true,
                  fullName: true,
                  workerType: true,
                  pan: true,
                  uanNumber: true,
                  esiNumber: true,
                  bankAccountNumber: true,
                  ifscCode: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
      prisma.salaryComponent.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.person.findMany({
        where: { organizationId: session.organizationId, isActive: true },
        select: { id: true, employeeCode: true, fullName: true, workerType: true },
        orderBy: { employeeCode: "asc" },
      }),
    ]);
    return NextResponse.json({ runs, salaryComponents, people });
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

    if (body.kind === "SALARY_COMPONENT") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        componentKind: z.enum(["EARNING", "DEDUCTION", "EMPLOYER_CONTRIBUTION"]),
        isTaxable: z.boolean().default(true),
      });
      const input = schema.parse(body);
      const component = await prisma.salaryComponent.upsert({
        where: {
          organizationId_code: {
            organizationId: session.organizationId,
            code: input.code.trim().toUpperCase(),
          },
        },
        create: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          kind: input.componentKind,
          isTaxable: input.isTaxable,
        },
        update: {
          name: input.name.trim(),
          kind: input.componentKind,
          isTaxable: input.isTaxable,
        },
      });
      return NextResponse.json({ component }, { status: 201 });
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

    if (body.kind === "REVERSE") {
      const schema = z.object({
        payrollRunId: z.string().min(1),
        reversalDate: z.string().min(1),
      });
      const input = schema.parse(body);
      const res = await reversePayrollRun({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(res);
    }

    const schema = z.object({
      periodMonth: z.string().regex(/^\d{4}-\d{2}$/),
      payDate: z.string().min(1),
      salaryExpenseAccountId: z.string().min(1),
      statutoryPayableAccountId: z.string().min(1),
      salaryPayableOrBankAccountId: z.string().min(1),
      runType: z.enum(["REGULAR", "OFF_CYCLE", "BONUS", "FULL_AND_FINAL"]).default("REGULAR"),
      personId: z.string().optional(),
      bonusAmount: z.string().refine((v) => !v || d(v).gte(0)).optional(),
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
