import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import {
  createAndPostVendorBill,
  createDebitNote,
  createGoodsReceiptNote,
  createPurchaseOrder,
  createPurchaseRequisition,
  recordVendorPayment,
} from "@/lib/erp/p2p-service";

const lineSchema = z.object({
  itemCode: z.string().nullable().optional(),
  description: z.string().min(1),
  hsnSacCode: z.string().nullable().optional(),
  quantity: z.string().min(1),
  unitPrice: z.string().min(1),
  taxRatePct: z.string().default("18"),
});

export async function GET() {
  try {
    const session = await requireSession("purchases:read");
    const [
      requisitions,
      rfqs,
      purchaseOrders,
      goodsReceipts,
      vendorBills,
      debitNotes,
      vendorPayments,
      landedCosts,
    ] = await Promise.all([
      prisma.purchaseRequisition.findMany({
        where: { organizationId: session.organizationId },
        include: { lines: true },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.requestForQuote.findMany({
        where: { organizationId: session.organizationId },
        include: { invites: true, quoteLines: true },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.purchaseOrder.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, lines: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.goodsReceiptNote.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, purchaseOrder: true, lines: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.vendorBill.findMany({
        where: { organizationId: session.organizationId },
        include: {
          vendor: true,
          purchaseOrder: { select: { poNumber: true } },
          grn: { select: { grnNumber: true } },
          voucher: { select: { voucherNumber: true } },
          lines: true,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.debitNote.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, lines: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.vendorPayment.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, allocations: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.landedCostAllocation.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({
      requisitions,
      rfqs,
      purchaseOrders,
      goodsReceipts,
      vendorBills,
      debitNotes,
      vendorPayments,
      landedCosts,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch P2P documents" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("purchases:write");
    const body = await req.json();
    const kind = body.kind as string;

    if (kind === "REQUISITION") {
      const schema = z.object({
        requestDate: z.string().optional(),
        department: z.string().optional(),
        notes: z.string().optional(),
        lines: z
          .array(
            z.object({
              itemCode: z.string().nullable().optional(),
              description: z.string().min(1),
              quantity: z.string().min(1),
              estimatedCost: z.string().optional(),
              estimatedRate: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const requisition = await createPurchaseRequisition({
        organizationId: session.organizationId,
        department: input.department ?? session.email,
        requestDate: input.requestDate,
        notes: input.notes,
        lines: input.lines.map((l) => ({
          itemCode: l.itemCode ?? null,
          description: l.description,
          quantity: l.quantity,
          estimatedRate: l.estimatedRate ?? l.estimatedCost ?? "0",
        })),
        actorId: session.userId,
      });
      return NextResponse.json({ requisition }, { status: 201 });
    }

    if (kind === "RFQ") {
      const schema = z.object({
        title: z.string().min(2),
        requiredByDate: z.string().min(1),
        vendorIds: z.array(z.string().min(1)).min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const rfqNumber = await prisma.$transaction((tx) =>
        generateDocumentNumber(session.organizationId, "RFQ", "RFQ", tx)
      );
      const rfq = await prisma.requestForQuote.create({
        data: {
          organizationId: session.organizationId,
          rfqNumber,
          title: input.title,
          requiredByDate: new Date(input.requiredByDate),
          invites: {
            create: input.vendorIds.map((vendorId) => ({ vendorId })),
          },
          quoteLines: {
            create: input.lines.map((l) => ({
              vendorId: input.vendorIds[0],
              itemCode: l.itemCode ?? null,
              description: l.description,
              quantity: toDbDecimal(l.quantity),
              unitPrice: toDbDecimal(l.unitPrice),
              taxRatePct: toDbDecimal(l.taxRatePct, 4),
            })),
          },
        },
        include: { invites: true, quoteLines: true },
      });
      return NextResponse.json({ rfq }, { status: 201 });
    }

    if (kind === "RFQ_BID") {
      const schema = z.object({
        rfqId: z.string().min(1),
        vendorId: z.string().min(1),
        quotedTotal: z.string().refine((v) => d(v).gt(0)),
        score: z.string().default("90"),
        leadTimeDays: z.coerce.number().int().positive().default(7),
      });
      const input = schema.parse(body);
      await prisma.rfqVendorInvite.updateMany({
        where: { rfqId: input.rfqId, vendorId: input.vendorId },
        data: {
          quotedTotal: toDbDecimal(input.quotedTotal),
          score: toDbDecimal(input.score, 2),
          leadTimeDays: input.leadTimeDays,
          status: "QUOTED",
        },
      });
      return NextResponse.json({ updated: true });
    }

    if (kind === "RFQ_AWARD") {
      const schema = z.object({ rfqId: z.string().min(1), vendorId: z.string().min(1) });
      const input = schema.parse(body);
      const rfq = await prisma.requestForQuote.findFirstOrThrow({
        where: { id: input.rfqId, organizationId: session.organizationId },
        include: { quoteLines: true },
      });
      const po = await createPurchaseOrder({
        organizationId: session.organizationId,
        vendorId: input.vendorId,
        orderDate: new Date().toISOString().slice(0, 10),
        currencyCode: "INR",
        exchangeRate: "1",
        lines: rfq.quoteLines.map((l) => ({
          itemCode: l.itemCode,
          description: l.description,
          quantity: l.quantity.toString(),
          unitPrice: l.unitPrice.toString(),
          taxRatePct: l.taxRatePct.toString(),
        })),
        actorId: session.userId,
      });
      await prisma.requestForQuote.update({
        where: { id: rfq.id },
        data: { status: "AWARDED", awardedPoId: po.id },
      });
      return NextResponse.json({ po }, { status: 201 });
    }

    if (kind === "LANDED_COST") {
      const schema = z.object({
        grnId: z.string().min(1),
        costLabel: z.string().min(2),
        amount: z.string().refine((v) => d(v).gt(0)),
        allocationMode: z.enum(["VALUE", "QUANTITY"]).default("VALUE"),
      });
      const input = schema.parse(body);
      const landed = await prisma.landedCostAllocation.create({
        data: {
          organizationId: session.organizationId,
          grnId: input.grnId,
          costLabel: input.costLabel,
          amount: toDbDecimal(input.amount),
          allocationMode: input.allocationMode,
        },
      });
      return NextResponse.json({ landedCost: landed }, { status: 201 });
    }

    if (kind === "PO") {
      const schema = z.object({
        vendorId: z.string().min(1),
        orderDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const po = await createPurchaseOrder({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ po }, { status: 201 });
    }

    if (kind === "GRN") {
      const schema = z.object({
        purchaseOrderId: z.string().optional(),
        vendorId: z.string().min(1),
        receiptDate: z.string().min(1),
        notes: z.string().optional(),
        lines: z
          .array(
            z.object({
              itemCode: z.string().nullable().optional(),
              description: z.string().min(1),
              acceptedQty: z.string().min(1),
              rejectedQty: z.string().optional(),
              unitCost: z.string().min(1),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const grn = await createGoodsReceiptNote({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ grn }, { status: 201 });
    }

    if (kind === "BILL") {
      const schema = z.object({
        vendorId: z.string().min(1),
        vendorInvoiceRef: z.string().optional(),
        purchaseOrderId: z.string().nullable().optional(),
        grnId: z.string().nullable().optional(),
        billDate: z.string().min(1),
        dueDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        isInterState: z.boolean().optional(),
        overrideVariance: z.boolean().optional(),
        costCentreId: z.string().nullable().optional(),
        expenseAccountId: z.string().min(1),
        inputTaxAccountId: z.string().min(1),
        payableAccountId: z.string().min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const bill = await createAndPostVendorBill({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ bill }, { status: 201 });
    }

    if (kind === "DEBIT_NOTE") {
      const schema = z.object({
        vendorId: z.string().min(1),
        vendorBillId: z.string().optional(),
        noteDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        reason: z.string().optional(),
        expenseAccountId: z.string().min(1),
        inputTaxAccountId: z.string().min(1),
        payableAccountId: z.string().min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const debitNote = await createDebitNote({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ debitNote }, { status: 201 });
    }

    if (kind === "PAYMENT") {
      const schema = z.object({
        vendorId: z.string().min(1),
        paymentDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        bankAccountId: z.string().min(1),
        payableAccountId: z.string().min(1),
        reference: z.string().optional(),
        allocations: z
          .array(z.object({ billId: z.string().min(1), allocatedAmount: z.string().min(1) }))
          .min(1),
      });
      const input = schema.parse(body);
      const payment = await recordVendorPayment({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ payment }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported P2P document kind" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "P2P operation failed" },
      { status: 400 }
    );
  }
}
