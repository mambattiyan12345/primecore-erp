import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, divMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import {
  createCustomerSubscription,
  recognizeDueDeferredRevenue,
} from "@/lib/erp/subscription-service";

export async function GET() {
  try {
    const session = await requireSession("sales:read");
    const [plans, subscriptions, addons, coupons, dunningRules] = await Promise.all([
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
      prisma.subscriptionAddon.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.coupon.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.dunningRule.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { daysAfterDue: "asc" },
      }),
    ]);

    const activeSubs = subscriptions.filter((s) => s.status === "ACTIVE");
    const mrr = activeSubs.reduce((acc, s) => {
      const price = d(s.plan.price.toString());
      const monthly =
        s.plan.billingInterval === "ANNUAL"
          ? divMoney(price, 12, 4)
          : s.plan.billingInterval === "QUARTERLY"
          ? divMoney(price, 3, 4)
          : price;
      return acc.plus(monthly);
    }, d(0));
    const arr = mrr.times(12);
    const churnCount = subscriptions.filter((s) => s.status === "CANCELLED").length;

    return NextResponse.json({
      plans,
      subscriptions,
      addons,
      coupons,
      dunningRules,
      metrics: {
        activeCount: activeSubs.length,
        churnCount,
        mrr: toMoneyString(mrr),
        arr: toMoneyString(arr),
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch subscriptions", 500);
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
        taxRatePct: z.string().optional(),
        revenueAccountId: z.string().min(1),
        deferredAccountId: z.string().min(1),
      });
      const input = schema.parse(body);

      const requiredLedgerIds = Array.from(
        new Set([input.revenueAccountId, input.deferredAccountId])
      );
      const ownedLedgers = await prisma.ledgerAccount.findMany({
        where: {
          organizationId: session.organizationId,
          id: { in: requiredLedgerIds },
        },
        select: { id: true },
      });
      if (ownedLedgers.length !== requiredLedgerIds.length) {
        throw new TenantOwnershipError(
          "Revenue and deferred ledger accounts must belong to the active organization."
        );
      }

      const plan = await prisma.subscriptionPlan.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          billingInterval: input.billingInterval,
          price: toDbDecimal(input.price),
          currencyCode: input.currencyCode,
          ...(input.taxRatePct ? { taxRatePct: toDbDecimal(input.taxRatePct) } : {}),
          revenueAccountId: input.revenueAccountId,
          deferredAccountId: input.deferredAccountId,
        },
      });
      return NextResponse.json({ plan }, { status: 201 });
    }

    if (body.kind === "ADDON") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        unitPrice: z.string().refine((v) => d(v).gt(0)),
        isRecurring: z.boolean().default(true),
      });
      const input = schema.parse(body);
      const addon = await prisma.subscriptionAddon.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          unitPrice: toDbDecimal(input.unitPrice),
          isRecurring: input.isRecurring,
        },
      });
      return NextResponse.json({ addon }, { status: 201 });
    }

    if (body.kind === "COUPON") {
      const schema = z.object({
        code: z.string().min(2),
        discountType: z.enum(["PERCENT", "FIXED"]).default("PERCENT"),
        discountValue: z.string().refine((v) => d(v).gt(0)),
        maxRedemptions: z.coerce.number().int().positive().default(100),
      });
      const input = schema.parse(body);
      const coupon = await prisma.coupon.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          discountType: input.discountType,
          discountValue: toDbDecimal(input.discountValue),
          maxRedemptions: input.maxRedemptions,
        },
      });
      return NextResponse.json({ coupon }, { status: 201 });
    }

    if (body.kind === "DUNNING_RULE") {
      const schema = z.object({
        name: z.string().min(2),
        daysAfterDue: z.coerce.number().int().positive(),
        actionType: z.string().default("EMAIL_REMINDER"),
        retryPayment: z.boolean().default(true),
      });
      const input = schema.parse(body);
      const dunningRule = await prisma.dunningRule.create({
        data: {
          organizationId: session.organizationId,
          name: input.name,
          daysAfterDue: input.daysAfterDue,
          actionType: input.actionType,
          retryPayment: input.retryPayment,
        },
      });
      return NextResponse.json({ dunningRule }, { status: 201 });
    }

    if (body.kind === "STATUS") {
      const schema = z.object({
        subscriptionId: z.string().min(1),
        status: z.enum(["ACTIVE", "PAUSED", "CANCELLED", "EXPIRED"]),
      });
      const input = schema.parse(body);
      const existing = await prisma.customerSubscription.findFirst({
        where: { id: input.subscriptionId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!existing) {
        throw new TenantOwnershipError("Subscription does not belong to the active organization.");
      }
      const updated = await prisma.customerSubscription.update({
        where: { id: existing.id },
        data: { status: input.status },
      });
      return NextResponse.json({ subscription: updated });
    }

    if (body.kind === "SUBSCRIBE") {
      const schema = z.object({
        customerId: z.string().min(1),
        planId: z.string().min(1),
        startDate: z.string().min(1),
        recognitionMonths: z.coerce.number().int().min(1).max(60),
        receivableOrBankAccountId: z.string().min(1),
        exchangeRate: z.string().optional(),
        taxRatePct: z.string().optional(),
        outputTaxAccountId: z.string().nullable().optional(),
        addonIds: z.array(z.string().min(1)).optional(),
        addons: z
          .array(
            z.object({
              addonId: z.string().min(1),
              quantity: z.coerce.number().int().positive().default(1),
            })
          )
          .optional(),
        couponCode: z.string().nullable().optional(),
        prorationDays: z.coerce.number().int().min(1).max(366).nullable().optional(),
        cycleDays: z.coerce.number().int().min(1).max(366).nullable().optional(),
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
    return handleApiError(error, "Subscription operation failed", 400);
  }
}
