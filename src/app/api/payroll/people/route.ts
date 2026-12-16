import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { revisePersonSalary } from "@/lib/erp/people-service";

export async function GET() {
  try {
    const session = await requireSession("payroll:operate");
    const [people, revisions] = await Promise.all([
      prisma.person.findMany({
        where: { organizationId: session.organizationId },
        include: {
          costCentre: { select: { code: true, name: true } },
          loans: { where: { status: "ACTIVE" } },
          taxDeclarations: { orderBy: { updatedAt: "desc" }, take: 1 },
        },
        orderBy: { employeeCode: "asc" },
      }),
      prisma.salaryRevision.findMany({
        where: { person: { organizationId: session.organizationId } },
        include: { person: { select: { employeeCode: true, fullName: true } } },
        orderBy: { effectiveDate: "desc" },
        take: 25,
      }),
    ]);

    return NextResponse.json({ people, revisions });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch people" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("payroll:operate");
    const body = await req.json();

    if (body.kind === "REVISION") {
      const schema = z.object({
        personId: z.string().min(1),
        effectiveDate: z.string().min(1),
        newCtc: z.string().refine((v) => d(v).gt(0)),
        reason: z.string().optional(),
      });
      const input = schema.parse(body);
      const revision = await revisePersonSalary(input);
      return NextResponse.json({ revision }, { status: 201 });
    }

    if (body.kind === "ATTENDANCE") {
      const schema = z.object({
        personId: z.string().min(1),
        periodMonth: z.string().min(7),
        totalDays: z.coerce.number().int().min(1).max(31).default(30),
        payableDays: z.string().min(1),
        overtimeHrs: z.string().default("0"),
      });
      const input = schema.parse(body);
      const lopDays = d(input.totalDays).minus(d(input.payableDays));
      const record = await prisma.attendanceRecord.upsert({
        where: { personId_periodMonth: { personId: input.personId, periodMonth: input.periodMonth } },
        create: {
          personId: input.personId,
          periodMonth: input.periodMonth,
          totalDays: input.totalDays,
          payableDays: toDbDecimal(input.payableDays, 2),
          lopDays: toDbDecimal(lopDays.lt(0) ? 0 : lopDays, 2),
          overtimeHrs: toDbDecimal(input.overtimeHrs, 2),
        },
        update: {
          totalDays: input.totalDays,
          payableDays: toDbDecimal(input.payableDays, 2),
          lopDays: toDbDecimal(lopDays.lt(0) ? 0 : lopDays, 2),
          overtimeHrs: toDbDecimal(input.overtimeHrs, 2),
        },
      });
      return NextResponse.json({ attendance: record }, { status: 201 });
    }

    const schema = z.object({
      employeeCode: z.string().min(2),
      fullName: z.string().min(2),
      email: z.string().email().optional().or(z.literal("")),
      workerType: z.enum(["EMPLOYEE", "CONTRACTOR", "SALESPERSON", "SHOPFLOOR_WORKER"]),
      costCentreId: z.string().nullable().optional(),
      dateOfJoining: z.string().min(1),
      monthlyCtcOrFee: z.string().refine((v) => d(v).gte(0)),
      basicPercent: z.string().default("50"),
      epfApplicable: z.boolean().default(true),
      epfWageCeiling: z.string().default("25000"),
      esiApplicable: z.boolean().default(false),
      contractorTdsRatePct: z.string().default("10"),
      commissionRatePercent: z.string().default("0"),
      hourlyPieceRate: z.string().default("0"),
      pan: z.string().optional(),
    });
    const input = schema.parse(body);

    const person = await prisma.person.create({
      data: {
        organizationId: session.organizationId,
        employeeCode: input.employeeCode.trim(),
        fullName: input.fullName.trim(),
        email: input.email || null,
        workerType: input.workerType,
        costCentreId: input.costCentreId ?? null,
        dateOfJoining: new Date(input.dateOfJoining),
        monthlyCtcOrFee: toDbDecimal(input.monthlyCtcOrFee),
        basicPercent: toDbDecimal(input.basicPercent, 2),
        epfApplicable: input.workerType === "CONTRACTOR" ? false : input.epfApplicable,
        epfWageCeiling: toDbDecimal(input.epfWageCeiling),
        esiApplicable: input.esiApplicable,
        contractorTdsRatePct: toDbDecimal(input.contractorTdsRatePct, 2),
        commissionRatePercent: toDbDecimal(input.commissionRatePercent, 2),
        hourlyPieceRate: toDbDecimal(input.hourlyPieceRate),
        pan: input.pan ?? null,
      },
    });
    return NextResponse.json({ person }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "People operation failed" }, { status: 400 });
  }
}
