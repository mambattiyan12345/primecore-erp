import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d } from "@/lib/decimal";
import { runMrpExplosion } from "@/lib/erp/mrp-engine";

export async function GET() {
  try {
    const session = await requireSession("manufacturing:operate");
    const runs = await prisma.mrpRun.findMany({
      where: { organizationId: session.organizationId },
      include: {
        recommendations: {
          include: { item: { select: { sku: true, name: true } } },
          orderBy: { level: "asc" },
        },
      },
      orderBy: { runDate: "desc" },
      take: 20,
    });
    return NextResponse.json({ runs });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load MRP runs" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("manufacturing:operate");
    const body = await req.json();
    const schema = z.object({
      bomId: z.string().min(1),
      demandQty: z.string().refine((v) => d(v).gt(0)),
      horizonDays: z.coerce.number().int().positive().default(30),
      notes: z.string().optional(),
    });
    const input = schema.parse(body);

    const run = await runMrpExplosion({
      organizationId: session.organizationId,
      ...input,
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
      { error: error instanceof Error ? error.message : "MRP explosion failed" },
      { status: 400 }
    );
  }
}
