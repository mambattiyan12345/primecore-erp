import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d } from "@/lib/decimal";
import { runMrpExplosion } from "@/lib/erp/mrp-engine";
import { createPurchaseOrder } from "@/lib/erp/p2p-service";
import { createProductionOrder } from "@/lib/erp/production-service";

export async function GET() {
  try {
    const session = await requireSession("manufacturing:operate");
    const runs = await prisma.mrpRun.findMany({
      where: { organizationId: session.organizationId },
      include: {
        recommendations: {
          include: { item: { select: { id: true, sku: true, name: true, standardCost: true } } },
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

    if (body.action === "EXECUTE") {
      const schema = z.object({ recommendationId: z.string().min(1) });
      const { recommendationId } = schema.parse(body);
      const rec = await prisma.mrpRecommendation.findUniqueOrThrow({
        where: { id: recommendationId },
        include: { item: true, mrpRun: true },
      });
      if (rec.mrpRun.organizationId !== session.organizationId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (rec.isExecuted) {
        return NextResponse.json({ error: "Recommendation already executed" }, { status: 400 });
      }

      if (rec.actionType === "CREATE_PO") {
        const vendor = await prisma.party.findFirst({
          where: { organizationId: session.organizationId, partyType: { in: ["VENDOR", "BOTH"] } },
        });
        if (!vendor) {
          return NextResponse.json({ error: "Create at least one vendor before executing PO" }, { status: 400 });
        }
        const po = await createPurchaseOrder({
          organizationId: session.organizationId,
          vendorId: vendor.id,
          orderDate: new Date().toISOString().slice(0, 10),
          currencyCode: "INR",
          exchangeRate: "1",
          lines: [
            {
              itemCode: rec.item.sku,
              description: rec.item.name,
              quantity: rec.netShortageQty.toString(),
              unitPrice: rec.item.standardCost.toString(),
              taxRatePct: "18",
            },
          ],
          actorId: session.userId,
        });
        await prisma.mrpRecommendation.update({ where: { id: rec.id }, data: { isExecuted: true } });
        return NextResponse.json({ createdType: "PO", po }, { status: 201 });
      }

      const [bom, godown] = await Promise.all([
        prisma.billOfMaterial.findFirst({
          where: { organizationId: session.organizationId, outputItemId: rec.itemId },
        }),
        prisma.godown.findFirst({
          where: { organizationId: session.organizationId },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        }),
      ]);
      if (!bom || !godown) {
        return NextResponse.json(
          { error: "Requires a matching BOM and Godown to release a Production Order" },
          { status: 400 }
        );
      }
      const prodOrder = await createProductionOrder({
        organizationId: session.organizationId,
        bomId: bom.id,
        godownId: godown.id,
        targetQty: rec.netShortageQty.toString(),
        plannedDate: new Date().toISOString().slice(0, 10),
        actorId: session.userId,
      });
      await prisma.mrpRecommendation.update({ where: { id: rec.id }, data: { isExecuted: true } });
      return NextResponse.json({ createdType: "PRODUCTION_ORDER", prodOrder }, { status: 201 });
    }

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
