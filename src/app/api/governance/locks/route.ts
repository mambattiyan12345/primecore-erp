import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { createRecordLock, releaseRecordLock } from "@/lib/governance/record-lock";

const createLockSchema = z.object({
  scopeType: z.enum(["PERIOD", "DOCUMENT", "MODULE"]),
  periodId: z.string().optional(),
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  moduleKey: z.string().optional(),
  reason: z.string().min(3),
});

const releaseSchema = z.object({
  lockId: z.string().min(1),
  reason: z.string().min(3),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [locks, periods] = await Promise.all([
      prisma.recordLock.findMany({
        where: { organizationId: session.organizationId },
        include: {
          period: true,
          lockedBy: { select: { fullName: true, email: true } },
        },
        orderBy: { lockedAt: "desc" },
      }),
      prisma.accountingPeriod.findMany({
        where: { fiscalYear: { organizationId: session.organizationId } },
        orderBy: { startDate: "asc" },
      }),
    ]);

    return NextResponse.json({ locks, periods });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load record locks" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("locks:manage");
    const body = await req.json();
    const input = createLockSchema.parse(body);

    const lock = await createRecordLock({
      organizationId: session.organizationId,
      scopeType: input.scopeType,
      periodId: input.periodId,
      entityType: input.entityType,
      entityId: input.entityId,
      moduleKey: input.moduleKey,
      reason: input.reason,
      lockedById: session.userId,
    });

    return NextResponse.json({ lock }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create lock" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("locks:manage");
    const body = await req.json();
    const input = releaseSchema.parse(body);

    const updated = await releaseRecordLock({
      organizationId: session.organizationId,
      lockId: input.lockId,
      actorId: session.userId,
      reason: input.reason,
    });

    return NextResponse.json({ lock: updated });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to release lock" }, { status: 400 });
  }
}
