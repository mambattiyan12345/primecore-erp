import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";

export async function GET() {
  try {
    const session = await requireSession("manufacturing:operate", { readOnly: true });
    const [workCenters, routings, boms] = await Promise.all([
      prisma.workCenter.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.routing.findMany({
        where: { organizationId: session.organizationId },
        include: {
          operations: {
            include: { workCenter: true },
            orderBy: { sequence: "asc" },
          },
        },
        orderBy: { code: "asc" },
      }),
      prisma.billOfMaterial.findMany({
        where: { organizationId: session.organizationId },
        include: {
          outputItem: true,
          routing: true,
          components: { include: { item: true }, orderBy: { lineOrder: "asc" } },
          byProducts: { include: { item: true } },
        },
        orderBy: { bomCode: "asc" },
      }),
    ]);

    return NextResponse.json({ workCenters, routings, boms });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load BOM & routing data" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("manufacturing:operate");
    const body = await req.json();

    if (body.kind === "WORK_CENTER") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        hourlyLaborRate: z.string().refine((v) => d(v).gte(0)),
        hourlyOverheadRate: z.string().refine((v) => d(v).gte(0)),
      });
      const input = schema.parse(body);
      const wc = await prisma.workCenter.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          hourlyLaborRate: toDbDecimal(input.hourlyLaborRate),
          hourlyOverheadRate: toDbDecimal(input.hourlyOverheadRate),
        },
      });
      return NextResponse.json({ workCenter: wc }, { status: 201 });
    }

    if (body.kind === "ROUTING") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        operations: z
          .array(
            z.object({
              sequence: z.coerce.number().int().positive(),
              workCenterId: z.string().min(1),
              operationName: z.string().min(1),
              setupMinutes: z.string().default("15"),
              runMinutesPerUnit: z.string().default("10"),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const routing = await prisma.routing.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          operations: {
            create: input.operations.map((o) => ({
              sequence: o.sequence,
              workCenterId: o.workCenterId,
              operationName: o.operationName,
              setupMinutes: toDbDecimal(o.setupMinutes, 2),
              runMinutesPerUnit: toDbDecimal(o.runMinutesPerUnit, 2),
            })),
          },
        },
        include: { operations: true },
      });
      return NextResponse.json({ routing }, { status: 201 });
    }

    if (body.kind === "BOM") {
      const schema = z.object({
        bomCode: z.string().min(2),
        name: z.string().min(2),
        outputItemId: z.string().min(1),
        outputQty: z.string().refine((v) => d(v).gt(0)).default("1"),
        routingId: z.string().nullable().optional(),
        components: z
          .array(
            z.object({
              itemId: z.string().min(1),
              childBomId: z.string().nullable().optional(),
              qtyPerBatch: z.string().refine((v) => d(v).gt(0)),
              scrapPercent: z.string().default("0"),
            })
          )
          .min(1),
        byProducts: z
          .array(
            z.object({
              itemId: z.string().min(1),
              qtyPerBatch: z.string().refine((v) => d(v).gt(0)),
              recoveryValue: z.string().default("0"),
            })
          )
          .optional(),
      });
      const input = schema.parse(body);
      const bom = await prisma.billOfMaterial.create({
        data: {
          organizationId: session.organizationId,
          bomCode: input.bomCode.trim(),
          name: input.name.trim(),
          outputItemId: input.outputItemId,
          outputQty: toDbDecimal(input.outputQty),
          routingId: input.routingId ?? null,
          components: {
            create: input.components.map((c, idx) => ({
              lineOrder: idx + 1,
              itemId: c.itemId,
              childBomId: c.childBomId ?? null,
              qtyPerBatch: toDbDecimal(c.qtyPerBatch),
              scrapPercent: toDbDecimal(c.scrapPercent, 2),
            })),
          },
          ...(input.byProducts && input.byProducts.length > 0
            ? {
                byProducts: {
                  create: input.byProducts.map((bp) => ({
                    itemId: bp.itemId,
                    qtyPerBatch: toDbDecimal(bp.qtyPerBatch),
                    recoveryValue: toDbDecimal(bp.recoveryValue),
                  })),
                },
              }
            : {}),
        },
        include: { outputItem: true, components: { include: { item: true } }, byProducts: { include: { item: true } } },
      });
      return NextResponse.json({ bom }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported BOM/Routing operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "BOM/Routing operation failed" }, { status: 400 });
  }
}
