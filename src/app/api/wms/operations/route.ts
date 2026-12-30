import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import {
  createPickPackAndShip,
  createPutawayTask,
  executeStockTransfer,
  reconcileStockCount,
} from "@/lib/erp/wms-service";

export async function GET() {
  try {
    const session = await requireSession("wms:operate", { readOnly: true });
    const [putaways, picklists, shipments, transfers, stockCounts, batches, serials, entries] =
      await Promise.all([
        prisma.putawayTask.findMany({
          where: { organizationId: session.organizationId },
          include: { godown: true, lines: { include: { item: true, targetBin: true } } },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
        prisma.picklist.findMany({
          where: { organizationId: session.organizationId },
          include: { godown: true, lines: { include: { item: true, sourceBin: true } } },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
        prisma.shipment.findMany({
          where: { organizationId: session.organizationId },
          include: { pkg: true },
          orderBy: { shippedDate: "desc" },
          take: 25,
        }),
        prisma.stockTransfer.findMany({
          where: { organizationId: session.organizationId },
          include: { fromGodown: true, toGodown: true, lines: { include: { item: true } } },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
        prisma.stockCount.findMany({
          where: { organizationId: session.organizationId },
          include: {
            godown: true,
            voucher: { select: { voucherNumber: true } },
            lines: { include: { item: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
        prisma.batchLot.findMany({
          where: { organizationId: session.organizationId },
          include: { item: true, bin: true },
          orderBy: { createdAt: "desc" },
          take: 30,
        }),
        prisma.serialNumber.findMany({
          where: { organizationId: session.organizationId },
          include: { item: true, bin: true },
          orderBy: { createdAt: "desc" },
          take: 30,
        }),
        prisma.stockLedgerEntry.findMany({
          where: { organizationId: session.organizationId },
          include: { item: true, godown: true, bin: true },
          orderBy: { createdAt: "desc" },
          take: 40,
        }),
      ]);

    return NextResponse.json({
      putaways,
      picklists,
      shipments,
      transfers,
      stockCounts,
      batches,
      serials,
      entries,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load WMS operations" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("wms:operate");
    const body = await req.json();

    if (body.kind === "PUTAWAY") {
      const schema = z.object({
        godownId: z.string().min(1),
        grnRef: z.string().optional(),
        lines: z
          .array(
            z.object({
              itemId: z.string().min(1),
              targetBinId: z.string().min(1),
              quantity: z.string().min(1),
              unitCost: z.string().min(1),
              batchNumber: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const task = await createPutawayTask({
        organizationId: session.organizationId,
        ...input,
        completeImmediately: true,
        actorId: session.userId,
      });
      return NextResponse.json({ task }, { status: 201 });
    }

    if (body.kind === "PICK_SHIP") {
      const schema = z.object({
        godownId: z.string().min(1),
        salesOrderRef: z.string().optional(),
        carrierName: z.string().min(1),
        trackingNumber: z.string().optional(),
        lines: z
          .array(
            z.object({
              itemId: z.string().min(1),
              sourceBinId: z.string().min(1),
              quantity: z.string().min(1),
              batchNumber: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const result = await createPickPackAndShip({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "TRANSFER") {
      const schema = z.object({
        fromGodownId: z.string().min(1),
        toGodownId: z.string().min(1),
        transferDate: z.string().min(1),
        lines: z.array(z.object({ itemId: z.string().min(1), quantity: z.string().min(1) })).min(1),
      });
      const input = schema.parse(body);
      const transfer = await executeStockTransfer({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ transfer }, { status: 201 });
    }

    if (body.kind === "STOCK_COUNT") {
      const schema = z.object({
        godownId: z.string().min(1),
        countDate: z.string().min(1),
        inventoryAccountId: z.string().min(1),
        adjustmentAccountId: z.string().min(1),
        lines: z
          .array(
            z.object({
              itemId: z.string().min(1),
              binId: z.string().nullable().optional(),
              countedQty: z.string().min(1),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const stockCount = await reconcileStockCount({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ stockCount }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported WMS operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "WMS operation failed" },
      { status: 400 }
    );
  }
}
