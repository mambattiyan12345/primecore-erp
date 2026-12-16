import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { runForexRevaluation } from "@/lib/accounting/forex-engine";

const createRateSchema = z.object({
  fromCurrency: z.string().min(3).max(5),
  toCurrency: z.string().min(3).max(5),
  rate: z.string().refine((v) => d(v).gt(0)),
  effectiveDate: z.string().min(1),
});

const revalueSchema = z.object({
  action: z.literal("REVALUE"),
  revalDate: z.string().min(1),
  fxGainLossAccountId: z.string().min(1),
  autoReverseNextMonth: z.boolean().optional(),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [currencies, rates, runs] = await Promise.all([
      prisma.currency.findMany({ orderBy: { code: "asc" } }),
      prisma.exchangeRate.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { effectiveDate: "desc" },
        take: 50,
      }),
      prisma.forexRevaluationRun.findMany({
        where: { organizationId: session.organizationId },
        include: { lines: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { revalDate: "desc" },
        take: 20,
      }),
    ]);

    return NextResponse.json({ currencies, rates, runs });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch forex data" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("forex:revalue");
    const body = await req.json();

    if (body.action === "REVALUE") {
      const input = revalueSchema.parse(body);
      const result = await runForexRevaluation({
        organizationId: session.organizationId,
        revalDate: input.revalDate,
        fxGainLossAccountId: input.fxGainLossAccountId,
        autoReverseNextMonth: input.autoReverseNextMonth,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    const input = createRateSchema.parse(body);
    const rate = await prisma.exchangeRate.upsert({
      where: {
        organizationId_fromCurrency_toCurrency_effectiveDate: {
          organizationId: session.organizationId,
          fromCurrency: input.fromCurrency.toUpperCase(),
          toCurrency: input.toCurrency.toUpperCase(),
          effectiveDate: new Date(input.effectiveDate),
        },
      },
      create: {
        organizationId: session.organizationId,
        fromCurrency: input.fromCurrency.toUpperCase(),
        toCurrency: input.toCurrency.toUpperCase(),
        rate: toDbDecimal(input.rate, 8),
        effectiveDate: new Date(input.effectiveDate),
      },
      update: {
        rate: toDbDecimal(input.rate, 8),
      },
    });

    return NextResponse.json({ rate }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Forex operation failed" }, { status: 500 });
  }
}
