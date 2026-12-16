import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { checkoutPosSale, closePosShift, openPosShift } from "@/lib/erp/pos-service";

export async function GET() {
  try {
    const session = await requireSession("pos:operate");
    const [terminals, shifts, invoices] = await Promise.all([
      prisma.posTerminal.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.posShift.findMany({
        where: { organizationId: session.organizationId },
        include: { terminal: true, cashier: { select: { fullName: true } } },
        orderBy: { openedAt: "desc" },
        take: 25,
      }),
      prisma.posInvoice.findMany({
        where: { organizationId: session.organizationId },
        include: {
          terminal: true,
          lines: true,
          payments: true,
          voucher: { select: { voucherNumber: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    return NextResponse.json({ terminals, shifts, invoices });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load POS data" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("pos:operate");
    const body = await req.json();

    if (body.kind === "TERMINAL") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        location: z.string().optional(),
        cashAccountId: z.string().min(1),
        bankAccountId: z.string().min(1),
        salesAccountId: z.string().min(1),
        taxAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const terminal = await prisma.posTerminal.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          location: input.location ?? null,
          cashAccountId: input.cashAccountId,
          bankAccountId: input.bankAccountId,
          salesAccountId: input.salesAccountId,
          taxAccountId: input.taxAccountId,
        },
      });
      return NextResponse.json({ terminal }, { status: 201 });
    }

    if (body.kind === "OPEN_SHIFT") {
      const schema = z.object({
        terminalId: z.string().min(1),
        openingFloat: z.string().min(1),
      });
      const input = schema.parse(body);
      const shift = await openPosShift({
        organizationId: session.organizationId,
        terminalId: input.terminalId,
        cashierId: session.userId,
        openingFloat: input.openingFloat,
      });
      return NextResponse.json({ shift }, { status: 201 });
    }

    if (body.kind === "CLOSE_SHIFT") {
      const schema = z.object({
        shiftId: z.string().min(1),
        closingFloat: z.string().min(1),
      });
      const input = schema.parse(body);
      const shift = await closePosShift({
        organizationId: session.organizationId,
        shiftId: input.shiftId,
        closingFloat: input.closingFloat,
      });
      return NextResponse.json({ shift });
    }

    if (body.kind === "CHECKOUT") {
      const schema = z.object({
        terminalId: z.string().min(1),
        shiftId: z.string().min(1),
        customerId: z.string().nullable().optional(),
        lines: z
          .array(
            z.object({
              itemCode: z.string().nullable().optional(),
              description: z.string().min(1),
              quantity: z.string().min(1),
              unitPrice: z.string().min(1),
              taxRatePct: z.string().default("18"),
            })
          )
          .min(1),
        payments: z
          .array(
            z.object({
              method: z.enum(["CASH", "CARD", "UPI", "WALLET", "BANK_TRANSFER"]),
              amount: z.string().min(1),
              reference: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const invoice = await checkoutPosSale({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ invoice }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported POS action" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "POS operation failed" },
      { status: 400 }
    );
  }
}
