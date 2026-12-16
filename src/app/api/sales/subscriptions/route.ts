import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import {
  createCustomerSubscription,
  recognizeDueDeferredRevenue,
} from "@/lib/erp/subscription-service";

export async function GET() {
  try {
    const session = await requireSession("sales:read");
    const [plans, subscriptions] = await Promise.all([
      prisma.subscriptionPlan.findMany({
        where: { organizationId: session.organizationId },
        include: {
          revenueAccount: { select: { code: true, name: true } },
          deferredAccount: { select: { code: true, name: true } },
        },
        orderBy: { code: "asc" },
      }),
      prisma.customerSubscription.findMany({
        where: { organizationId: session.organizationId },
        include: {
          customer: true,
          plan: true,
          schedules: {
            include: { recognitions: { orderBy: { recognitionDate: "asc" } } },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    return NextResponse.json({ plans, subscriptions });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch subscriptions" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();

    if (body.kind === "PLAN") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        billingInterval: z.enum(["MONTHLY", "QUARTERLY", "ANNUAL"]),
        price: z.string().refine((v) => d(v).gt(0)),
        currencyCode: z.string().default("INR"),
        revenueAccountId: z.string().min(1),
        deferredAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const plan = await prisma.subscriptionPlan.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          billingInterval: input.billingInterval,
          price: toDbDecimal(input.price),
          currencyCode: input.currencyCode,
          revenueAccountId: input.revenueAccountId,
          deferredAccountId: input.deferredAccountId,
        },
      });
      return NextResponse.json({ plan }, { status: 201 });
    }

    if (body.kind === "SUBSCRIBE") {
      const schema = z.object({
        customerId: z.string().min(1),
        planId: z.string().min(1),
        startDate: z.string().min(1),
        recognitionMonths: z.coerce.number().int().min(1).max(60),
        receivableOrBankAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const subscription = await createCustomerSubscription({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ subscription }, { status: 201 });
    }

    if (body.kind === "RECOGNIZE") {
      const schema = z.object({ asOfDate: z.string().min(1) });
      const { asOfDate } = schema.parse(body);
      const result = await recognizeDueDeferredRevenue({
        organizationId: session.organizationId,
        asOfDate,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported subscription operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Subscription operation failed" },
      { status: 400 }
    );
  }
}
