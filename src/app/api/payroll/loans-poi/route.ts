import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { disburseEmployeeLoan } from "@/lib/erp/people-service";

export async function GET() {
  try {
    const session = await requireSession("payroll:operate");
    const [loans, declarations] = await Promise.all([
      prisma.loanAdvance.findMany({
        where: { organizationId: session.organizationId },
        include: {
          person: { select: { employeeCode: true, fullName: true } },
          repayments: { orderBy: { dueDate: "asc" } },
        },
        orderBy: { disbursedDate: "desc" },
      }),
      prisma.taxDeclarationPOI.findMany({
        where: { person: { organizationId: session.organizationId } },
        include: { person: { select: { employeeCode: true, fullName: true } } },
        orderBy: { updatedAt: "desc" },
      }),
    ]);
    return NextResponse.json({ loans, declarations });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load loans and POI" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("payroll:operate");
    const body = await req.json();

    if (body.kind === "LOAN") {
      const schema = z.object({
        personId: z.string().min(1),
        principalAmount: z.string().refine((v) => d(v).gt(0)),
        monthlyEmi: z.string().refine((v) => d(v).gt(0)),
        disbursedDate: z.string().min(1),
      });
      const input = schema.parse(body);
      const loan = await disburseEmployeeLoan({
        organizationId: session.organizationId,
        ...input,
      });
      return NextResponse.json({ loan }, { status: 201 });
    }

    if (body.kind === "POI") {
      const schema = z.object({
        personId: z.string().min(1),
        fiscalYearCode: z.string().default("FY2026-27"),
        taxRegimeChoice: z.enum(["NEW", "OLD"]),
        section80C: z.string().default("0"),
        section80D: z.string().default("0"),
        hraExemption: z.string().default("0"),
        proofVerified: z.boolean().default(true),
      });
      const input = schema.parse(body);
      const poi = await prisma.taxDeclarationPOI.upsert({
        where: {
          personId_fiscalYearCode: {
            personId: input.personId,
            fiscalYearCode: input.fiscalYearCode,
          },
        },
        create: {
          personId: input.personId,
          fiscalYearCode: input.fiscalYearCode,
          taxRegimeChoice: input.taxRegimeChoice,
          section80C: toDbDecimal(input.section80C),
          section80D: toDbDecimal(input.section80D),
          hraExemption: toDbDecimal(input.hraExemption),
          proofVerified: input.proofVerified,
        },
        update: {
          taxRegimeChoice: input.taxRegimeChoice,
          section80C: toDbDecimal(input.section80C),
          section80D: toDbDecimal(input.section80D),
          hraExemption: toDbDecimal(input.hraExemption),
          proofVerified: input.proofVerified,
        },
      });
      return NextResponse.json({ poi }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported Loans/POI operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Loans/POI operation failed" }, { status: 400 });
  }
}
