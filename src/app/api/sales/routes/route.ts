import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { toDbDecimal } from "@/lib/decimal";

export async function GET() {
  try {
    const session = await requireSession("sales:read");
    const [routes, plans] = await Promise.all([
      prisma.salesRoute.findMany({
        where: { organizationId: session.organizationId },
        include: { _count: { select: { plans: true } } },
        orderBy: { code: "asc" },
      }),
      prisma.journeyPlan.findMany({
        where: { organizationId: session.organizationId },
        include: { route: true },
        orderBy: { planDate: "desc" },
        take: 40,
      }),
    ]);
    return NextResponse.json({ routes, plans });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load sales routes" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();

    if (body.kind === "ROUTE") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        regionName: z.string().min(2),
        salespersonName: z.string().optional(),
      });
      const input = schema.parse(body);
      const route = await prisma.salesRoute.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          regionName: input.regionName.trim(),
          salespersonName: input.salespersonName ?? null,
        },
      });
      return NextResponse.json({ route }, { status: 201 });
    }

    if (body.kind === "JOURNEY_PLAN") {
      const schema = z.object({
        routeId: z.string().min(1),
        planDate: z.string().min(1),
        targetVisits: z.coerce.number().int().positive().default(10),
      });
      const input = schema.parse(body);
      const plan = await prisma.journeyPlan.create({
        data: {
          organizationId: session.organizationId,
          routeId: input.routeId,
          planDate: new Date(input.planDate),
          targetVisits: input.targetVisits,
        },
        include: { route: true },
      });
      return NextResponse.json({ plan }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported route action" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Route operation failed" }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const { planId, actualVisits, collectedAmt, status } = z
      .object({
        planId: z.string().min(1),
        actualVisits: z.coerce.number().int().min(0),
        collectedAmt: z.string().default("0"),
        status: z.enum(["PLANNED", "IN_PROGRESS", "COMPLETED"]).default("COMPLETED"),
      })
      .parse(await req.json());
    const plan = await prisma.journeyPlan.update({
      where: { id: planId, organizationId: session.organizationId },
      data: {
        actualVisits,
        collectedAmt: toDbDecimal(collectedAmt),
        status,
      },
    });
    return NextResponse.json({ plan });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to log beat check-in" }, { status: 400 });
  }
}
