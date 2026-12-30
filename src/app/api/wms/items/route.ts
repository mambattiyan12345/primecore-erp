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
  categoryId: z.string().nullable().optional(),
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
    const session = await requireSession("wms:operate", { readOnly: true });
    const [items, uoms, categories, conversions, priceLists, entries] = await Promise.all([
      prisma.item.findMany({
        where: { organizationId: session.organizationId },
        include: { uom: true, category: true },
        orderBy: { sku: "asc" },
      }),
      prisma.unitOfMeasure.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.itemCategory.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { name: "asc" },
      }),
      prisma.uomConversion.findMany({
        where: { fromUom: { organizationId: session.organizationId } },
        include: { fromUom: true, toUom: true },
      }),
      prisma.itemPriceList.findMany({
        where: { organizationId: session.organizationId },
        include: { prices: { include: { item: { select: { sku: true, name: true } } } } },
        orderBy: { name: "asc" },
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

    return NextResponse.json({ items: enriched, uoms, categories, conversions, priceLists });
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

    if (body.kind === "CATEGORY") {
      const schema = z.object({ code: z.string().optional(), name: z.string().min(2) });
      const { code, name } = schema.parse(body);
      const genCode = (code?.trim() || name.trim().replace(/[^a-zA-Z0-9]/g, "").slice(0, 8)).toUpperCase();
      const category = await prisma.itemCategory.create({
        data: { organizationId: session.organizationId, code: genCode, name: name.trim() },
      });
      return NextResponse.json({ category }, { status: 201 });
    }

    if (body.kind === "UOM_CONVERSION") {
      const schema = z.object({
        fromUomId: z.string().min(1),
        toUomId: z.string().min(1),
        factor: z.string().refine((v) => d(v).gt(0)),
      });
      const input = schema.parse(body);
      const conversion = await prisma.uomConversion.upsert({
        where: { fromUomId_toUomId: { fromUomId: input.fromUomId, toUomId: input.toUomId } },
        create: {
          fromUomId: input.fromUomId,
          toUomId: input.toUomId,
          factor: toDbDecimal(input.factor, 6),
        },
        update: { factor: toDbDecimal(input.factor, 6) },
      });
      return NextResponse.json({ conversion }, { status: 201 });
    }

    if (body.kind === "PRICE_LIST") {
      const schema = z.object({
        name: z.string().min(2),
        currencyCode: z.string().default("INR"),
        isDefault: z.boolean().default(false),
      });
      const input = schema.parse(body);
      const priceList = await prisma.itemPriceList.create({
        data: {
          organizationId: session.organizationId,
          name: input.name.trim(),
          currencyCode: input.currencyCode.toUpperCase(),
          isDefault: input.isDefault,
        },
      });
      return NextResponse.json({ priceList }, { status: 201 });
    }

    if (body.kind === "ITEM_PRICE") {
      const schema = z.object({
        priceListId: z.string().min(1),
        itemId: z.string().min(1),
        unitPrice: z.string().refine((v) => d(v).gte(0)),
      });
      const input = schema.parse(body);
      const itemPrice = await prisma.itemPrice.upsert({
        where: { priceListId_itemId: { priceListId: input.priceListId, itemId: input.itemId } },
        create: {
          priceListId: input.priceListId,
          itemId: input.itemId,
          unitPrice: toDbDecimal(input.unitPrice),
        },
        update: { unitPrice: toDbDecimal(input.unitPrice) },
      });
      return NextResponse.json({ itemPrice }, { status: 201 });
    }

    const input = createItemSchema.parse(body);
    const item = await prisma.item.create({
      data: {
        organizationId: session.organizationId,
        sku: input.sku.trim(),
        name: input.name.trim(),
        itemType: input.itemType,
        uomId: input.uomId,
        categoryId: input.categoryId ?? null,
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
    return NextResponse.json({ error: "Failed to save item/WMS master" }, { status: 400 });
  }
}
