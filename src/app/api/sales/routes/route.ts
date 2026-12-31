import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, toDbDecimal } from "@/lib/decimal";
import {
  mergeRouteStopsPreservingReceipts,
  optimizeRouteStops,
  postRouteFieldReceipt,
  type RouteStopItem,
} from "@/lib/suites/sales-suite-service";

const nonNegDecimalString = z.string().refine(
  (v) => {
    try {
      const parsed = d(v);
      return parsed.isFinite() && parsed.gte(0);
    } catch {
      return false;
    }
  },
  "Amount must be a valid non-negative decimal number"
);

const routeStopSchema = z.object({
  sequence: z.coerce.number().int().min(1).optional(),
  partyId: z.string().nullable().optional(),
  customerName: z.string().min(1),
  address: z.string().optional(),
  postalCode: z.string().optional(),
  priority: z.coerce.number().int().min(0).max(10).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  targetCollection: nonNegDecimalString.optional(),
  collectedAmt: nonNegDecimalString.optional(),
  status: z.enum(["PENDING", "VISITED", "SKIPPED"]).default("PENDING"),
  notes: z.string().optional(),
  paymentId: z.string().nullable().optional(),
  receiptNumber: z.string().nullable().optional(),
});

async function assertStopsPartyOwnership(
  organizationId: string,
  stops?: RouteStopItem[]
): Promise<void> {
  if (!stops || stops.length === 0) return;
  const partyIds = Array.from(
    new Set(stops.map((s) => s.partyId).filter((id): id is string => Boolean(id && id.trim())))
  );
  if (partyIds.length === 0) return;

  const owned = await prisma.party.findMany({
    where: { organizationId, id: { in: partyIds } },
    select: { id: true },
  });
  if (owned.length !== partyIds.length) {
    throw new TenantOwnershipError(
      "One or more route stop customers do not belong to the active organization."
    );
  }
}

export async function GET() {
  try {
    const session = await requireSession("sales:read");
    const [routes, plans, customers] = await Promise.all([
      prisma.salesRoute.findMany({
        where: { organizationId: session.organizationId },
        include: { _count: { select: { plans: true } } },
        orderBy: { code: "asc" },
      }),
      prisma.journeyPlan.findMany({
        where: { organizationId: session.organizationId },
        include: { route: true },
        orderBy: { planDate: "desc" },
        take: 40,
      }),
      prisma.party.findMany({
        where: {
          organizationId: session.organizationId,
          partyType: { in: ["CUSTOMER", "BOTH"] },
          isActive: true,
        },
        select: {
          id: true,
          code: true,
          name: true,
          phone: true,
          addresses: { take: 1, select: { addressLine1: true, city: true, postalCode: true } },
        },
        orderBy: { name: "asc" },
        take: 150,
      }),
    ]);
    return NextResponse.json({ routes, plans, customers });
  } catch (error) {
    return handleApiError(error, "Failed to load sales routes", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();

    if (body.kind === "ROUTE") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        regionName: z.string().min(2),
        salespersonName: z.string().optional(),
      });
      const input = schema.parse(body);
      const route = await prisma.salesRoute.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          regionName: input.regionName.trim(),
          salespersonName: input.salespersonName ?? null,
        },
      });
      return NextResponse.json({ route }, { status: 201 });
    }

    if (body.kind === "JOURNEY_PLAN") {
      const schema = z.object({
        routeId: z.string().min(1),
        planDate: z.string().min(1),
        targetVisits: z.coerce.number().int().positive().default(10),
        stopsJson: z.array(routeStopSchema).optional(),
        autoOptimize: z.boolean().optional(),
        notes: z.string().nullable().optional(),
      });
      const input = schema.parse(body);
      const parsedPlanDate = new Date(input.planDate);
      if (Number.isNaN(parsedPlanDate.getTime())) {
        return NextResponse.json({ error: "Invalid planDate supplied." }, { status: 400 });
      }
      const ownedRoute = await prisma.salesRoute.findFirst({
        where: { id: input.routeId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!ownedRoute) {
        throw new TenantOwnershipError(
          "Sales route does not belong to the active organization."
        );
      }
      await assertStopsPartyOwnership(session.organizationId, input.stopsJson);

      const finalStops =
        input.stopsJson && input.autoOptimize
          ? optimizeRouteStops(input.stopsJson).stops
          : input.stopsJson;

      const plan = await prisma.journeyPlan.create({
        data: {
          organizationId: session.organizationId,
          routeId: ownedRoute.id,
          planDate: parsedPlanDate,
          targetVisits:
            finalStops && finalStops.length > 0 ? finalStops.length : input.targetVisits,
          ...(finalStops !== undefined
            ? { stopsJson: finalStops as unknown as Prisma.InputJsonValue }
            : {}),
          notes: input.notes?.trim() || null,
        },
        include: { route: true },
      });
      return NextResponse.json({ plan }, { status: 201 });
    }

    if (body.kind === "OPTIMIZE_STOPS") {
      const schema = z.object({
        planId: z.string().optional(),
        stops: z.array(routeStopSchema).optional(),
        origin: z
          .object({
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
          })
          .nullable()
          .optional(),
      });
      const input = schema.parse(body);

      if (input.planId) {
        const existing = await prisma.journeyPlan.findFirst({
          where: { id: input.planId, organizationId: session.organizationId },
          include: { route: true },
        });
        if (!existing) {
          throw new TenantOwnershipError(
            "Journey plan does not belong to the active organization."
          );
        }
        const sourceStops: RouteStopItem[] = input.stops
          ? input.stops
          : Array.isArray(existing.stopsJson)
          ? (existing.stopsJson as unknown as RouteStopItem[])
          : [];
        await assertStopsPartyOwnership(session.organizationId, sourceStops);
        const optimized = optimizeRouteStops(sourceStops, input.origin ?? null);
        const updated = await prisma.journeyPlan.update({
          where: { id: existing.id },
          data: {
            stopsJson: optimized.stops as unknown as Prisma.InputJsonValue,
          },
          include: { route: true },
        });
        return NextResponse.json({
          plan: updated,
          optimization: optimized,
        });
      }

      if (!input.stops || input.stops.length === 0) {
        return NextResponse.json(
          { error: "Provide at least one stop or a planId to optimize." },
          { status: 400 }
        );
      }
      await assertStopsPartyOwnership(session.organizationId, input.stops);
      const optimized = optimizeRouteStops(input.stops, input.origin ?? null);
      return NextResponse.json({ optimization: optimized });
    }

    return NextResponse.json({ error: "Unsupported route action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Route operation failed", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const input = z
      .object({
        planId: z.string().min(1),
        actualVisits: z.coerce.number().int().min(0).optional(),
        collectedAmt: nonNegDecimalString.optional(),
        status: z.enum(["PLANNED", "IN_PROGRESS", "COMPLETED"]).optional(),
        stopsJson: z.array(routeStopSchema).optional(),
        notes: z.string().nullable().optional(),
        postReceipt: z
          .object({
            partyId: z.string().min(1),
            amount: nonNegDecimalString,
            paymentMode: z.enum(["CASH", "BANK"]).default("CASH"),
            reference: z.string().nullable().optional(),
            stopSequence: z.coerce.number().int().min(1).optional(),
          })
          .optional(),
      })
      .parse(await req.json());

    await assertStopsPartyOwnership(session.organizationId, input.stopsJson);

    if (input.postReceipt) {
      const result = await postRouteFieldReceipt({
        organizationId: session.organizationId,
        planId: input.planId,
        partyId: input.postReceipt.partyId,
        amount: input.postReceipt.amount,
        paymentMode: input.postReceipt.paymentMode,
        reference: input.postReceipt.reference,
        stopSequence: input.postReceipt.stopSequence,
        actualVisits: input.actualVisits,
        collectedAmt: input.collectedAmt,
        status: input.status,
        stopsJson: input.stopsJson,
        notes: input.notes,
        actorId: session.userId,
      });
      return NextResponse.json({
        plan: result.plan,
        payment: result.payment,
        voucherNumber: result.voucher.voucherNumber,
      });
    }

    const existing = await prisma.journeyPlan.findFirst({
      where: { id: input.planId, organizationId: session.organizationId },
      select: { id: true, actualVisits: true, collectedAmt: true, status: true, stopsJson: true },
    });
    if (!existing) {
      throw new TenantOwnershipError("Journey plan does not belong to the active organization.");
    }

    const dbStops: RouteStopItem[] = Array.isArray(existing.stopsJson)
      ? (existing.stopsJson as unknown as RouteStopItem[])
      : [];
    const safeMergedStops =
      input.stopsJson !== undefined
        ? mergeRouteStopsPreservingReceipts(dbStops, input.stopsJson)
        : undefined;

    const plan = await prisma.journeyPlan.update({
      where: { id: existing.id },
      data: {
        actualVisits: input.actualVisits ?? existing.actualVisits,
        collectedAmt: toDbDecimal(input.collectedAmt ?? existing.collectedAmt.toString()),
        status: input.status ?? "COMPLETED",
        ...(safeMergedStops !== undefined
          ? { stopsJson: safeMergedStops as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
      },
      include: { route: true },
    });
    return NextResponse.json({ plan });
  } catch (error) {
    return handleApiError(error, "Failed to log beat check-in", 400);
  }
}
