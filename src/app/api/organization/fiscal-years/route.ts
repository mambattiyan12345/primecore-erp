import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { recordEditLog } from "@/lib/governance/edit-log";

const createFySchema = z.object({
  code: z.string().min(3),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
});

const patchPeriodSchema = z.object({
  periodId: z.string().optional(),
  status: z.enum(["OPEN", "SOFT_LOCKED", "CLOSED"]).optional(),
  fiscalYearId: z.string().optional(),
  isClosed: z.boolean().optional(),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const fiscalYears = await prisma.fiscalYear.findMany({
      where: { organizationId: session.organizationId },
      include: { periods: { orderBy: { periodIndex: "asc" } } },
      orderBy: { startDate: "desc" },
    });
    return NextResponse.json({ fiscalYears });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load fiscal years" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("locks:manage");
    const body = await req.json();
    const input = createFySchema.parse(body);

    const start = new Date(input.startDate);
    const end = new Date(input.endDate);
    if (end <= start) {
      return NextResponse.json({ error: "End date must be after start date" }, { status: 400 });
    }

    const fy = await prisma.$transaction(async (tx) => {
      const created = await tx.fiscalYear.create({
        data: {
          organizationId: session.organizationId,
          code: input.code,
          startDate: start,
          endDate: end,
        },
      });

      const periods = [];
      let cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
      let idx = 1;
      while (cursor <= end && idx <= 24) {
        const pStart = new Date(cursor);
        const pEnd = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0, 23, 59, 59, 999));
        periods.push({
          fiscalYearId: created.id,
          name: pStart.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }),
          periodIndex: idx++,
          startDate: pStart,
          endDate: pEnd,
        });
        cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
      }
      await tx.accountingPeriod.createMany({ data: periods });
      return tx.fiscalYear.findUniqueOrThrow({
        where: { id: created.id },
        include: { periods: { orderBy: { periodIndex: "asc" } } },
      });
    });

    return NextResponse.json({ fiscalYear: fy }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create fiscal year" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("locks:manage");
    const body = await req.json();
    const input = patchPeriodSchema.parse(body);

    if (input.periodId && input.status) {
      const existingPeriod = await prisma.accountingPeriod.findFirst({
        where: {
          id: input.periodId,
          fiscalYear: { organizationId: session.organizationId },
        },
      });
      if (!existingPeriod) {
        return NextResponse.json({ error: "Accounting period not found" }, { status: 404 });
      }

      const period = await prisma.$transaction(async (tx) => {
        const updated = await tx.accountingPeriod.update({
          where: { id: existingPeriod.id },
          data: { status: input.status },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "AccountingPeriod",
            entityId: updated.id,
            action: "UPDATE",
            previousJson: { status: existingPeriod.status },
            nextJson: { status: updated.status },
            reason: `Updated period ${updated.name} status to ${updated.status}`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ period });
    }

    if (input.fiscalYearId && input.isClosed !== undefined) {
      const existingFy = await prisma.fiscalYear.findFirst({
        where: {
          id: input.fiscalYearId,
          organizationId: session.organizationId,
        },
      });
      if (!existingFy) {
        return NextResponse.json({ error: "Fiscal year not found" }, { status: 404 });
      }

      const fy = await prisma.$transaction(async (tx) => {
        const updated = await tx.fiscalYear.update({
          where: { id: existingFy.id },
          data: { isClosed: input.isClosed },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "FiscalYear",
            entityId: updated.id,
            action: input.isClosed ? "LOCK" : "UNLOCK",
            previousJson: { isClosed: existingFy.isClosed },
            nextJson: { isClosed: updated.isClosed },
            reason: `${input.isClosed ? "Closed" : "Reopened"} fiscal year ${updated.code}`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ fiscalYear: fy });
    }

    return NextResponse.json({ error: "No update payload specified" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update fiscal period" }, { status: 400 });
  }
}
