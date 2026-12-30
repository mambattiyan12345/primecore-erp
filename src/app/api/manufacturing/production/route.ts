import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d } from "@/lib/decimal";
import {
  createProductionOrder,
  logJobCardTime,
  postProductionJournal,
} from "@/lib/erp/production-service";

export async function GET() {
  try {
    const session = await requireSession("manufacturing:operate", { readOnly: true });
    const [orders, jobCards, journals] = await Promise.all([
      prisma.productionOrder.findMany({
        where: { organizationId: session.organizationId },
        include: { item: true, bom: true, godown: true },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.jobCard.findMany({
        where: { organizationId: session.organizationId },
        include: {
          productionOrder: { select: { orderNumber: true } },
          workCenter: { select: { code: true, name: true } },
          timeLogs: { orderBy: { loggedAt: "desc" } },
        },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.productionJournal.findMany({
        where: { organizationId: session.organizationId },
        include: {
          productionOrder: { select: { orderNumber: true } },
          voucher: { select: { voucherNumber: true } },
          lines: { include: { item: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({ orders, jobCards, journals });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load production data" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("manufacturing:operate");
    const body = await req.json();

    if (body.kind === "ORDER") {
      const schema = z.object({
        bomId: z.string().min(1),
        godownId: z.string().min(1),
        targetQty: z.string().refine((v) => d(v).gt(0)),
        plannedDate: z.string().min(1),
      });
      const input = schema.parse(body);
      const order = await createProductionOrder({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ order }, { status: 201 });
    }

    if (body.kind === "JOB_CARD_LOG") {
      const schema = z.object({
        jobCardId: z.string().min(1),
        workerName: z.string().min(1),
        minutesSpent: z.string().refine((v) => d(v).gt(0)),
        goodQty: z.string().refine((v) => d(v).gte(0)),
        scrapQty: z.string().optional(),
      });
      const input = schema.parse(body);
      const log = await logJobCardTime({
        organizationId: session.organizationId,
        ...input,
      });
      return NextResponse.json({ log }, { status: 201 });
    }

    if (body.kind === "JOURNAL") {
      const schema = z.object({
        productionOrderId: z.string().min(1),
        producedQty: z.string().refine((v) => d(v).gt(0)),
        postingDate: z.string().min(1),
        inventoryAccountId: z.string().min(1),
        overheadAbsorptionAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const journal = await postProductionJournal({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ journal }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported production operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Production operation failed" },
      { status: 400 }
    );
  }
}
