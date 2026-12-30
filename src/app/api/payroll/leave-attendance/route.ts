import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, toDbDecimal } from "@/lib/decimal";

export async function GET(req: Request) {
  try {
    const session = await requireSession("payroll:operate", { readOnly: true });
    const { searchParams } = new URL(req.url);
    const periodMonth = searchParams.get("periodMonth") ?? new Date().toISOString().slice(0, 7);
    const fiscalYear = searchParams.get("fiscalYear") ?? "FY2026-27";

    const [leaveTypes, leaveBalances, leaveRequests, attendance, people] = await Promise.all([
      prisma.leaveType.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.leaveBalance.findMany({
        where: {
          person: { organizationId: session.organizationId },
          fiscalYear,
        },
        include: {
          person: { select: { id: true, employeeCode: true, fullName: true } },
          leaveType: { select: { id: true, code: true, name: true } },
        },
      }),
      prisma.leaveRequest.findMany({
        where: { person: { organizationId: session.organizationId } },
        include: {
          person: { select: { id: true, employeeCode: true, fullName: true } },
          leaveType: { select: { id: true, code: true, name: true } },
        },
        orderBy: { fromDate: "desc" },
        take: 60,
      }),
      prisma.attendanceRecord.findMany({
        where: {
          person: { organizationId: session.organizationId },
          periodMonth,
        },
        include: { person: { select: { id: true, employeeCode: true, fullName: true } } },
      }),
      prisma.person.findMany({
        where: { organizationId: session.organizationId, isActive: true },
        select: { id: true, employeeCode: true, fullName: true, workerType: true },
        orderBy: { employeeCode: "asc" },
      }),
    ]);

    return NextResponse.json({
      periodMonth,
      fiscalYear,
      leaveTypes,
      leaveBalances,
      leaveRequests,
      attendance,
      people,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load leave and attendance data", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("payroll:operate");
    const body = await req.json();

    if (body.kind === "LEAVE_TYPE") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        annualQuota: z.string().refine((v) => d(v).gte(0)),
      });
      const input = schema.parse(body);
      const leaveType = await prisma.leaveType.upsert({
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
          annualQuota: toDbDecimal(input.annualQuota, 2),
        },
        update: {
          name: input.name.trim(),
          annualQuota: toDbDecimal(input.annualQuota, 2),
        },
      });
      return NextResponse.json({ leaveType }, { status: 201 });
    }

    if (body.kind === "ALLOCATE_BALANCE") {
      const schema = z.object({
        personId: z.string().min(1),
        leaveTypeId: z.string().min(1),
        fiscalYear: z.string().default("FY2026-27"),
        available: z.string().refine((v) => d(v).gte(0)),
      });
      const input = schema.parse(body);
      const [person, leaveType] = await Promise.all([
        prisma.person.findFirst({
          where: { id: input.personId, organizationId: session.organizationId },
          select: { id: true },
        }),
        prisma.leaveType.findFirst({
          where: { id: input.leaveTypeId, organizationId: session.organizationId },
          select: { id: true },
        }),
      ]);
      if (!person || !leaveType) {
        throw new TenantOwnershipError("Employee or leave type does not belong to the active organization.");
      }
      const balance = await prisma.leaveBalance.upsert({
        where: {
          personId_leaveTypeId_fiscalYear: {
            personId: input.personId,
            leaveTypeId: input.leaveTypeId,
            fiscalYear: input.fiscalYear,
          },
        },
        create: {
          personId: input.personId,
          leaveTypeId: input.leaveTypeId,
          fiscalYear: input.fiscalYear,
          available: toDbDecimal(input.available, 2),
        },
        update: {
          available: toDbDecimal(input.available, 2),
        },
      });
      return NextResponse.json({ balance }, { status: 201 });
    }

    if (body.kind === "LEAVE_REQUEST") {
      const schema = z.object({
        personId: z.string().min(1),
        leaveTypeId: z.string().min(1),
        fromDate: z.string().min(1),
        toDate: z.string().min(1),
        days: z.string().refine((v) => d(v).gt(0)),
        reason: z.string().optional(),
        autoApprove: z.boolean().default(false),
        fiscalYear: z.string().default("FY2026-27"),
      });
      const input = schema.parse(body);

      const leaveRequest = await prisma.$transaction(async (tx) => {
        const [person, leaveType] = await Promise.all([
          tx.person.findFirst({
            where: { id: input.personId, organizationId: session.organizationId },
            select: { id: true },
          }),
          tx.leaveType.findFirst({
            where: { id: input.leaveTypeId, organizationId: session.organizationId },
            select: { id: true },
          }),
        ]);
        if (!person || !leaveType) {
          throw new TenantOwnershipError("Employee or leave type does not belong to the active organization.");
        }

        const reqRow = await tx.leaveRequest.create({
          data: {
            personId: input.personId,
            leaveTypeId: input.leaveTypeId,
            fromDate: new Date(input.fromDate),
            toDate: new Date(input.toDate),
            days: toDbDecimal(input.days, 2),
            status: input.autoApprove ? "APPROVED" : "PENDING",
            reason: input.reason ?? null,
          },
        });

        if (input.autoApprove) {
          const bal = await tx.leaveBalance.findUnique({
            where: {
              personId_leaveTypeId_fiscalYear: {
                personId: input.personId,
                leaveTypeId: input.leaveTypeId,
                fiscalYear: input.fiscalYear,
              },
            },
          });
          if (bal) {
            const nextAvail = d(bal.available.toString()).minus(input.days);
            await tx.leaveBalance.update({
              where: { id: bal.id },
              data: { available: toDbDecimal(nextAvail.lt(0) ? 0 : nextAvail, 2) },
            });
          }
        }
        return reqRow;
      });
      return NextResponse.json({ leaveRequest }, { status: 201 });
    }

    if (body.kind === "DECIDE_LEAVE") {
      const schema = z.object({
        leaveRequestId: z.string().min(1),
        status: z.enum(["APPROVED", "REJECTED"]),
        fiscalYear: z.string().default("FY2026-27"),
      });
      const input = schema.parse(body);
      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.leaveRequest.findFirst({
          where: {
            id: input.leaveRequestId,
            person: { organizationId: session.organizationId },
          },
        });
        if (!existing) {
          throw new TenantOwnershipError("Leave request does not belong to the active organization.");
        }
        const next = await tx.leaveRequest.update({
          where: { id: existing.id },
          data: { status: input.status },
        });
        if (input.status === "APPROVED" && existing.status !== "APPROVED") {
          const bal = await tx.leaveBalance.findUnique({
            where: {
              personId_leaveTypeId_fiscalYear: {
                personId: existing.personId,
                leaveTypeId: existing.leaveTypeId,
                fiscalYear: input.fiscalYear,
              },
            },
          });
          if (bal) {
            const nextAvail = d(bal.available.toString()).minus(existing.days.toString());
            await tx.leaveBalance.update({
              where: { id: bal.id },
              data: { available: toDbDecimal(nextAvail.lt(0) ? 0 : nextAvail, 2) },
            });
          }
        }
        return next;
      });
      return NextResponse.json({ leaveRequest: updated });
    }

    if (body.kind === "ATTENDANCE") {
      const schema = z.object({
        personId: z.string().min(1),
        periodMonth: z.string().regex(/^\d{4}-\d{2}$/),
        totalDays: z.coerce.number().int().min(1).max(31).default(30),
        payableDays: z.string().min(1),
        overtimeHrs: z.string().default("0"),
      });
      const input = schema.parse(body);
      const person = await prisma.person.findFirst({
        where: { id: input.personId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!person) {
        throw new TenantOwnershipError("Employee does not belong to the active organization.");
      }
      const lopDays = d(input.totalDays).minus(d(input.payableDays));
      const attendance = await prisma.attendanceRecord.upsert({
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
      return NextResponse.json({ attendance }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported Leave/Attendance operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Leave/Attendance operation failed", 400);
  }
}
