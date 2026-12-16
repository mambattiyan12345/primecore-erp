import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { submitExpenseClaim } from "@/lib/erp/spend-service";
import { generateDocumentNumber } from "@/lib/erp/numbering";

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [categories, claims, cards, trips] = await Promise.all([
      prisma.expenseCategory.findMany({
        where: { organizationId: session.organizationId },
        include: { account: { select: { code: true, name: true } } },
        orderBy: { code: "asc" },
      }),
      prisma.expenseClaim.findMany({
        where: { organizationId: session.organizationId },
        include: {
          claimant: { select: { fullName: true } },
          lines: { include: { category: true } },
          voucher: { select: { voucherNumber: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.corporateCard.findMany({
        where: { organizationId: session.organizationId },
        include: { transactions: { orderBy: { txnDate: "desc" }, take: 20 } },
      }),
      prisma.travelTrip.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { startDate: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({ categories, claims, cards, trips });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch spend data" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "CATEGORY") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        accountId: z.string().min(1),
        policyLimit: z.string().optional(),
      });
      const input = schema.parse(body);
      const category = await prisma.expenseCategory.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          accountId: input.accountId,
          policyLimit: input.policyLimit ? toDbDecimal(input.policyLimit) : null,
        },
      });
      return NextResponse.json({ category }, { status: 201 });
    }

    if (body.kind === "CLAIM") {
      const schema = z.object({
        claimDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        costCentreId: z.string().nullable().optional(),
        settlementAccountId: z.string().min(1),
        notes: z.string().optional(),
        lines: z
          .array(
            z.object({
              categoryId: z.string().min(1),
              expenseDate: z.string().min(1),
              merchant: z.string().min(1),
              description: z.string().optional(),
              amount: z.string().refine((v) => d(v).gt(0)),
              taxAmount: z.string().optional(),
              receiptRef: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const claim = await submitExpenseClaim({
        organizationId: session.organizationId,
        claimantId: session.userId,
        ...input,
      });
      return NextResponse.json({ claim }, { status: 201 });
    }

    if (body.kind === "CARD") {
      const schema = z.object({
        cardLabel: z.string().min(2),
        last4: z.string().length(4),
        holderName: z.string().min(2),
        monthlyLimit: z.string().refine((v) => d(v).gt(0)),
      });
      const input = schema.parse(body);
      const card = await prisma.corporateCard.create({
        data: {
          organizationId: session.organizationId,
          cardLabel: input.cardLabel,
          last4: input.last4,
          holderName: input.holderName,
          monthlyLimit: toDbDecimal(input.monthlyLimit),
        },
      });
      return NextResponse.json({ card }, { status: 201 });
    }

    if (body.kind === "CARD_TXN") {
      const schema = z.object({
        cardId: z.string().min(1),
        txnDate: z.string().min(1),
        merchant: z.string().min(1),
        amount: z.string().refine((v) => d(v).gt(0)),
        currencyCode: z.string().default("INR"),
      });
      const input = schema.parse(body);
      const txn = await prisma.corporateCardTransaction.create({
        data: {
          cardId: input.cardId,
          txnDate: new Date(input.txnDate),
          merchant: input.merchant,
          amount: toDbDecimal(input.amount),
          currencyCode: input.currencyCode,
        },
      });
      return NextResponse.json({ transaction: txn }, { status: 201 });
    }

    if (body.kind === "TRIP") {
      const schema = z.object({
        employeeName: z.string().min(2),
        destination: z.string().min(2),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        estimatedBudget: z.string().refine((v) => d(v).gte(0)),
      });
      const input = schema.parse(body);
      const tripNumber = await prisma.$transaction((tx) =>
        generateDocumentNumber(session.organizationId, "TRAVEL_TRIP", "TRP", tx)
      );
      const trip = await prisma.travelTrip.create({
        data: {
          organizationId: session.organizationId,
          tripNumber,
          employeeName: input.employeeName,
          destination: input.destination,
          startDate: new Date(input.startDate),
          endDate: new Date(input.endDate),
          estimatedBudget: toDbDecimal(input.estimatedBudget),
        },
      });
      return NextResponse.json({ trip }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported spend operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Spend operation failed" },
      { status: 400 }
    );
  }
}
