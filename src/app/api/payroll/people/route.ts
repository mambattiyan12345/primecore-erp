import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { revisePersonSalary } from "@/lib/erp/people-service";

export async function GET() {
  try {
    const session = await requireSession("payroll:operate");
    const [people, revisions, departments, designations, salaryStructures, costCentres] = await Promise.all([
      prisma.person.findMany({
        where: { organizationId: session.organizationId },
        include: {
          department: { select: { id: true, code: true, name: true } },
          designation: { select: { id: true, code: true, name: true } },
          costCentre: { select: { id: true, code: true, name: true } },
          salaryStructure: { select: { id: true, code: true, name: true } },
          loans: { where: { status: "ACTIVE" } },
          taxDeclarations: { orderBy: { updatedAt: "desc" }, take: 1 },
        },
        orderBy: { employeeCode: "asc" },
      }),
      prisma.salaryRevision.findMany({
        where: { person: { organizationId: session.organizationId } },
        include: { person: { select: { employeeCode: true, fullName: true } } },
        orderBy: { effectiveDate: "desc" },
        take: 30,
      }),
      prisma.department.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.designation.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.salaryStructure.findMany({
        where: { organizationId: session.organizationId },
        include: { lines: { include: { component: true } } },
        orderBy: { code: "asc" },
      }),
      prisma.costCentre.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
    ]);

    return NextResponse.json({
      people,
      revisions,
      departments,
      designations,
      salaryStructures,
      costCentres,
    });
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

    if (body.kind === "DEPARTMENT") {
      const schema = z.object({ code: z.string().min(2), name: z.string().min(2) });
      const input = schema.parse(body);
      const department = await prisma.department.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
        },
      });
      return NextResponse.json({ department }, { status: 201 });
    }

    if (body.kind === "DESIGNATION") {
      const schema = z.object({ code: z.string().min(2), name: z.string().min(2) });
      const input = schema.parse(body);
      const designation = await prisma.designation.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
        },
      });
      return NextResponse.json({ designation }, { status: 201 });
    }

    if (body.kind === "SALARY_STRUCTURE") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        lines: z
          .array(
            z.object({
              componentId: z.string().min(1),
              percentOfCtc: z.string().default("0"),
              fixedAmount: z.string().default("0"),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const structure = await prisma.salaryStructure.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          lines: {
            create: input.lines.map((l) => ({
              componentId: l.componentId,
              percentOfCtc: toDbDecimal(l.percentOfCtc, 2),
              fixedAmount: toDbDecimal(l.fixedAmount),
            })),
          },
        },
        include: { lines: { include: { component: true } } },
      });
      return NextResponse.json({ structure }, { status: 201 });
    }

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
      departmentId: z.string().nullable().optional(),
      designationId: z.string().nullable().optional(),
      costCentreId: z.string().nullable().optional(),
      salaryStructureId: z.string().nullable().optional(),
      dateOfJoining: z.string().min(1),
      monthlyCtcOrFee: z.string().refine((v) => d(v).gte(0)),
      basicPercent: z.string().default("50"),
      epfApplicable: z.boolean().default(true),
      epfWageCeiling: z.string().default("25000"),
      esiApplicable: z.boolean().default(false),
      ptApplicable: z.boolean().default(true),
      contractorTdsRatePct: z.string().default("10"),
      commissionRatePercent: z.string().default("0"),
      hourlyPieceRate: z.string().default("0"),
      pan: z.string().optional(),
      uanNumber: z.string().optional(),
      esiNumber: z.string().optional(),
      bankAccountNumber: z.string().optional(),
      ifscCode: z.string().optional(),
    });
    const input = schema.parse(body);

    const person = await prisma.person.create({
      data: {
        organizationId: session.organizationId,
        employeeCode: input.employeeCode.trim(),
        fullName: input.fullName.trim(),
        email: input.email || null,
        workerType: input.workerType,
        departmentId: input.departmentId ?? null,
        designationId: input.designationId ?? null,
        costCentreId: input.costCentreId ?? null,
        salaryStructureId: input.salaryStructureId ?? null,
        dateOfJoining: new Date(input.dateOfJoining),
        monthlyCtcOrFee: toDbDecimal(input.monthlyCtcOrFee),
        basicPercent: toDbDecimal(input.basicPercent, 2),
        epfApplicable: input.workerType === "CONTRACTOR" ? false : input.epfApplicable,
        epfWageCeiling: toDbDecimal(input.epfWageCeiling),
        esiApplicable: input.esiApplicable,
        ptApplicable: input.ptApplicable,
        contractorTdsRatePct: toDbDecimal(input.contractorTdsRatePct, 2),
        commissionRatePercent: toDbDecimal(input.commissionRatePercent, 2),
        hourlyPieceRate: toDbDecimal(input.hourlyPieceRate),
        pan: input.pan ?? null,
        uanNumber: input.uanNumber ?? null,
        esiNumber: input.esiNumber ?? null,
        bankAccountNumber: input.bankAccountNumber ?? null,
        ifscCode: input.ifscCode ?? null,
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

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("payroll:operate");
    const schema = z.object({
      id: z.string().min(1),
      departmentId: z.string().nullable().optional(),
      designationId: z.string().nullable().optional(),
      costCentreId: z.string().nullable().optional(),
      salaryStructureId: z.string().nullable().optional(),
      epfApplicable: z.boolean().optional(),
      epfWageCeiling: z.string().optional(),
      esiApplicable: z.boolean().optional(),
      ptApplicable: z.boolean().optional(),
      pan: z.string().nullable().optional(),
      uanNumber: z.string().nullable().optional(),
      esiNumber: z.string().nullable().optional(),
      bankAccountNumber: z.string().nullable().optional(),
      ifscCode: z.string().nullable().optional(),
      isActive: z.boolean().optional(),
    });
    const input = schema.parse(await req.json());
    const person = await prisma.person.update({
      where: { id: input.id, organizationId: session.organizationId },
      data: {
        ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
        ...(input.designationId !== undefined ? { designationId: input.designationId } : {}),
        ...(input.costCentreId !== undefined ? { costCentreId: input.costCentreId } : {}),
        ...(input.salaryStructureId !== undefined ? { salaryStructureId: input.salaryStructureId } : {}),
        ...(input.epfApplicable !== undefined ? { epfApplicable: input.epfApplicable } : {}),
        ...(input.epfWageCeiling !== undefined ? { epfWageCeiling: toDbDecimal(input.epfWageCeiling) } : {}),
        ...(input.esiApplicable !== undefined ? { esiApplicable: input.esiApplicable } : {}),
        ...(input.ptApplicable !== undefined ? { ptApplicable: input.ptApplicable } : {}),
        ...(input.pan !== undefined ? { pan: input.pan } : {}),
        ...(input.uanNumber !== undefined ? { uanNumber: input.uanNumber } : {}),
        ...(input.esiNumber !== undefined ? { esiNumber: input.esiNumber } : {}),
        ...(input.bankAccountNumber !== undefined ? { bankAccountNumber: input.bankAccountNumber } : {}),
        ...(input.ifscCode !== undefined ? { ifscCode: input.ifscCode } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    return NextResponse.json({ person });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update person" }, { status: 400 });
  }
}
