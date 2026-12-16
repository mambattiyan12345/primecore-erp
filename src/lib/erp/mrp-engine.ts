import type { MrpActionType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { explodeBomRecursive, type BomDefinition } from "@/lib/erp/bom-routing-service";

export async function runMrpExplosion(params: {
  organizationId: string;
  bomId: string;
  demandQty: string;
  horizonDays?: number;
  notes?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const allBoms = await tx.billOfMaterial.findMany({
      where: { organizationId: params.organizationId, isActive: true },
      include: {
        outputItem: true,
        components: { include: { item: true } },
      },
    });

    const bomsById = new Map<string, BomDefinition>();
    for (const b of allBoms) {
      bomsById.set(b.id, {
        id: b.id,
        outputQty: b.outputQty.toString(),
        components: b.components.map((c) => ({
          itemId: c.itemId,
          sku: c.item.sku,
          name: c.item.name,
          itemType: c.item.itemType,
          qtyPerBatch: c.qtyPerBatch.toString(),
          scrapPercent: c.scrapPercent.toString(),
          childBomId: c.childBomId,
        })),
      });
    }

    const rootBom = allBoms.find((b) => b.id === params.bomId);
    if (!rootBom) throw new Error("Selected BOM not found");

    const exploded = explodeBomRecursive({
      rootBomId: params.bomId,
      targetOutputQty: params.demandQty,
      bomsById,
    });

    const stockEntries = await tx.stockLedgerEntry.findMany({
      where: { organizationId: params.organizationId },
      select: { itemId: true, qtyDelta: true },
    });

    const onHandByItem = new Map<string, ReturnType<typeof d>>();
    for (const e of stockEntries) {
      onHandByItem.set(
        e.itemId,
        (onHandByItem.get(e.itemId) ?? d(0)).plus(d(e.qtyDelta.toString()))
      );
    }

    // Aggregate gross demand per item
    const aggregated = new Map<
      string,
      { gross: ReturnType<typeof d>; level: number; actionType: MrpActionType }
    >();

    // Level 0 Finished Good demand
    aggregated.set(rootBom.outputItemId, {
      gross: d(params.demandQty),
      level: 0,
      actionType: "CREATE_PROD_ORDER",
    });

    for (const req of exploded) {
      const existing = aggregated.get(req.itemId);
      const actionType: MrpActionType = req.hasChildBom ? "CREATE_PROD_ORDER" : "CREATE_PO";
      if (existing) {
        existing.gross = existing.gross.plus(d(req.requiredQty));
      } else {
        aggregated.set(req.itemId, {
          gross: d(req.requiredQty),
          level: req.level,
          actionType,
        });
      }
    }

    const runNumber = await generateDocumentNumber(params.organizationId, "MRP_RUN", "MRP", tx);

    const recPayloads: Array<{
      itemId: string;
      actionType: MrpActionType;
      grossRequired: string;
      onHandQty: string;
      netShortageQty: string;
      level: number;
    }> = [];

    for (const [itemId, info] of aggregated.entries()) {
      const onHand = onHandByItem.get(itemId) ?? d(0);
      const shortage = info.gross.minus(onHand);
      if (shortage.gt(0)) {
        recPayloads.push({
          itemId,
          actionType: info.actionType,
          grossRequired: toDbDecimal(info.gross),
          onHandQty: toDbDecimal(onHand),
          netShortageQty: toDbDecimal(shortage),
          level: info.level,
        });
      }
    }

    const run = await tx.mrpRun.create({
      data: {
        organizationId: params.organizationId,
        runNumber,
        horizonDays: params.horizonDays ?? 30,
        notes: params.notes ?? null,
        recommendations: {
          create: recPayloads,
        },
      },
      include: {
        recommendations: {
          include: { item: { select: { sku: true, name: true } } },
          orderBy: { level: "asc" },
        },
      },
    });

    return run;
  });
}
