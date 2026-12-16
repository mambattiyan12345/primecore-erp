import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import {
  createAndPostSalesInvoice,
  createCreditNote,
  createDeliveryChallan,
  createSalesOrder,
  createSalesQuote,
  recordCustomerPayment,
} from "@/lib/erp/o2c-service";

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
    const session = await requireSession("sales:read");
    const [quotes, orders, challans, invoices, creditNotes, payments] = await Promise.all([
      prisma.salesQuote.findMany({
        where: { organizationId: session.organizationId },
        include: { customer: true, lines: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.salesOrder.findMany({
        where: { organizationId: session.organizationId },
        include: { customer: true, lines: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.deliveryChallan.findMany({
        where: { organizationId: session.organizationId },
        include: { customer: true, lines: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.salesInvoice.findMany({
        where: { organizationId: session.organizationId },
        include: { customer: true, lines: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.creditNote.findMany({
        where: { organizationId: session.organizationId },
        include: { customer: true, lines: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.customerPayment.findMany({
        where: { organizationId: session.organizationId },
        include: { customer: true, allocations: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    return NextResponse.json({ quotes, orders, challans, invoices, creditNotes, payments });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch O2C documents" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();
    const kind = body.kind as string;

    if (kind === "QUOTE") {
      const schema = z.object({
        customerId: z.string().min(1),
        quoteDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        isInterState: z.boolean().optional(),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const quote = await createSalesQuote({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ quote }, { status: 201 });
    }

    if (kind === "ORDER") {
      const schema = z.object({
        customerId: z.string().min(1),
        quoteId: z.string().optional(),
        orderDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        isInterState: z.boolean().optional(),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const order = await createSalesOrder({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ order }, { status: 201 });
    }

    if (kind === "CHALLAN") {
      const schema = z.object({
        customerId: z.string().min(1),
        salesOrderId: z.string().optional(),
        dispatchDate: z.string().min(1),
        vehicleNumber: z.string().optional(),
        lines: z
          .array(
            z.object({
              itemCode: z.string().nullable().optional(),
              description: z.string().min(1),
              quantity: z.string().min(1),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const challan = await createDeliveryChallan({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ challan }, { status: 201 });
    }

    if (kind === "INVOICE") {
      const schema = z.object({
        customerId: z.string().min(1),
        salesOrderId: z.string().optional(),
        invoiceDate: z.string().min(1),
        dueDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        isInterState: z.boolean().optional(),
        isReverseCharge: z.boolean().optional(),
        costCentreId: z.string().nullable().optional(),
        receivableAccountId: z.string().min(1),
        revenueAccountId: z.string().min(1),
        outputTaxAccountId: z.string().min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const invoice = await createAndPostSalesInvoice({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ invoice }, { status: 201 });
    }

    if (kind === "CREDIT_NOTE") {
      const schema = z.object({
        customerId: z.string().min(1),
        salesInvoiceId: z.string().optional(),
        noteDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        reason: z.string().optional(),
        receivableAccountId: z.string().min(1),
        revenueAccountId: z.string().min(1),
        outputTaxAccountId: z.string().min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const creditNote = await createCreditNote({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ creditNote }, { status: 201 });
    }

    if (kind === "PAYMENT") {
      const schema = z.object({
        customerId: z.string().min(1),
        paymentDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        bankAccountId: z.string().min(1),
        receivableAccountId: z.string().min(1),
        reference: z.string().optional(),
        allocations: z
          .array(z.object({ invoiceId: z.string().min(1), allocatedAmount: z.string().min(1) }))
          .min(1),
      });
      const input = schema.parse(body);
      const payment = await recordCustomerPayment({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ payment }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported O2C document kind" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "O2C operation failed" },
      { status: 400 }
    );
  }
}
