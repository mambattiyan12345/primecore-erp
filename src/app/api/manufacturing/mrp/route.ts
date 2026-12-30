import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d } from "@/lib/decimal";
import { runMrpExplosion } from "@/lib/erp/mrp-engine";
import { createPurchaseOrder } from "@/lib/erp/p2p-service";
import { createProductionOrder } from "@/lib/erp/production-service";

export async function GET() {
  try {
    const session = await requireSession("manufacturing:operate", { readOnly: true });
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
    return handleApiError(error, "Failed to load MRP runs", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("manufacturing:operate");
    const body = await req.json();

    if (body.action === "EXECUTE") {
      const schema = z.object({ recommendationId: z.string().min(1) });
      const { recommendationId } = schema.parse(body);

      const rec = await prisma.mrpRecommendation.findUnique({
        where: { id: recommendationId },
        include: { item: true, mrpRun: true },
      });
      if (!rec || rec.mrpRun.organizationId !== session.organizationId) {
        throw new TenantOwnershipError("MRP recommendation does not belong to the active organization.");
      }

      // Atomic compare-and-swap claim to prevent concurrent double execution
      const claim = await prisma.mrpRecommendation.updateMany({
        where: { id: rec.id, isExecuted: false },
        data: { isExecuted: true },
      });
      if (claim.count === 0) {
        return NextResponse.json({ error: "Recommendation already executed" }, { status: 400 });
      }

      try {
        if (rec.actionType === "CREATE_PO") {
          const [org, vendor] = await Promise.all([
            prisma.organization.findUniqueOrThrow({
              where: { id: session.organizationId },
              select: { baseCurrencyCode: true },
            }),
            prisma.party.findFirst({
              where: { organizationId: session.organizationId, partyType: { in: ["VENDOR", "BOTH"] } },
            }),
          ]);
          if (!vendor) {
            await prisma.mrpRecommendation.update({ where: { id: rec.id }, data: { isExecuted: false } });
            return NextResponse.json(
              { error: "Create at least one vendor before executing PO" },
              { status: 400 }
            );
          }
          const po = await createPurchaseOrder({
            organizationId: session.organizationId,
            vendorId: vendor.id,
            orderDate: new Date().toISOString().slice(0, 10),
            currencyCode: org.baseCurrencyCode,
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
          await prisma.mrpRecommendation.update({ where: { id: rec.id }, data: { isExecuted: false } });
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
        return NextResponse.json({ createdType: "PRODUCTION_ORDER", prodOrder }, { status: 201 });
      } catch (execErr) {
        // Compensate: release claim on failure so operator can retry
        await prisma.mrpRecommendation.update({
          where: { id: rec.id },
          data: { isExecuted: false },
        });
        throw execErr;
      }
    }

    const schema = z.object({
      bomId: z.string().min(1),
      demandQty: z.string().refine((v) => d(v).gt(0)),
      horizonDays: z.coerce.number().int().positive().default(30),
      notes: z.string().optional(),
    });
    const input = schema.parse(body);

    const bom = await prisma.billOfMaterial.findFirst({
      where: { id: input.bomId, organizationId: session.organizationId },
      select: { id: true },
    });
    if (!bom) {
      throw new TenantOwnershipError("Bill of Material does not belong to the active organization.");
    }

    const run = await runMrpExplosion({
      organizationId: session.organizationId,
      ...input,
    });
    return NextResponse.json({ run }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "MRP explosion failed", 400);
  }
}
