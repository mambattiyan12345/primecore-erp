import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import {
  createAndPostVendorBill,
  createGoodsReceiptNote,
  createPurchaseOrder,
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
    const [purchaseOrders, goodsReceipts, vendorBills, vendorPayments] = await Promise.all([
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
      prisma.vendorPayment.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, allocations: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    return NextResponse.json({ purchaseOrders, goodsReceipts, vendorBills, vendorPayments });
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
