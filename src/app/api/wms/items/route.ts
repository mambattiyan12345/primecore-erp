import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";

const createItemSchema = z.object({
  sku: z.string().min(2),
  name: z.string().min(2),
  itemType: z.enum(["FINISHED_GOOD", "RAW_MATERIAL", "SUB_ASSEMBLY", "CONSUMABLE", "SERVICE"]),
  uomId: z.string().min(1),
  hsnSacCode: z.string().optional(),
  valuationMethod: z.enum(["FIFO", "WEIGHTED_AVG"]).default("WEIGHTED_AVG"),
  standardCost: z.string().refine((v) => d(v).gte(0)).default("0"),
  sellingPrice: z.string().refine((v) => d(v).gte(0)).default("0"),
  reorderPoint: z.string().refine((v) => d(v).gte(0)).default("0"),
  trackBatch: z.boolean().default(false),
  trackSerial: z.boolean().default(false),
});

export async function GET() {
  try {
    const session = await requireSession("wms:operate");
    const [items, uoms, entries] = await Promise.all([
      prisma.item.findMany({
        where: { organizationId: session.organizationId },
        include: { uom: true, category: true },
        orderBy: { sku: "asc" },
      }),
      prisma.unitOfMeasure.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.stockLedgerEntry.findMany({
        where: { organizationId: session.organizationId },
        select: { itemId: true, qtyDelta: true, totalValue: true },
      }),
    ]);

    const stockByItem = new Map<string, { qty: ReturnType<typeof d>; value: ReturnType<typeof d> }>();
    for (const e of entries) {
      const cur = stockByItem.get(e.itemId) ?? { qty: d(0), value: d(0) };
      cur.qty = cur.qty.plus(d(e.qtyDelta.toString()));
      cur.value = cur.value.plus(d(e.totalValue.toString()));
      stockByItem.set(e.itemId, cur);
    }

    const enriched = items.map((item) => {
      const s = stockByItem.get(item.id) ?? { qty: d(0), value: d(0) };
      return {
        ...item,
        onHandQty: toDbDecimal(s.qty, 2),
        inventoryValue: toDbDecimal(s.value, 2),
      };
    });

    return NextResponse.json({ items: enriched, uoms });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch items" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("wms:operate");
    const body = await req.json();

    if (body.kind === "UOM") {
      const schema = z.object({ code: z.string().min(1), name: z.string().min(1) });
      const { code, name } = schema.parse(body);
      const uom = await prisma.unitOfMeasure.create({
        data: { organizationId: session.organizationId, code: code.trim(), name: name.trim() },
      });
      return NextResponse.json({ uom }, { status: 201 });
    }

    const input = createItemSchema.parse(body);
    const item = await prisma.item.create({
      data: {
        organizationId: session.organizationId,
        sku: input.sku.trim(),
        name: input.name.trim(),
        itemType: input.itemType,
        uomId: input.uomId,
        hsnSacCode: input.hsnSacCode ?? null,
        valuationMethod: input.valuationMethod,
        standardCost: toDbDecimal(input.standardCost),
        sellingPrice: toDbDecimal(input.sellingPrice),
        reorderPoint: toDbDecimal(input.reorderPoint),
        trackBatch: input.trackBatch,
        trackSerial: input.trackSerial,
      },
      include: { uom: true },
    });
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create item" }, { status: 400 });
  }
}
