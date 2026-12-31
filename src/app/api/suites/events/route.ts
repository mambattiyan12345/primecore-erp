import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import { assertSafeOptionalPublicUrl } from "@/lib/suites/sales-suite-service";
import {
  billEventRegistration,
  checkInEventAttendee,
  createEventOrWebinar,
  type EventPollItem,
  type EventQaItem,
} from "@/lib/suites/marketing-suite-service";

export async function GET(req: Request) {
  try {
    const session = await requireSession("marketing:read", { readOnly: true });
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");

    if (kind && kind !== "EVENT" && kind !== "WEBINAR") {
      return NextResponse.json({ error: `Unsupported event kind "${kind}".` }, { status: 400 });
    }

    const [events, registrations, coupons, org] = await Promise.all([
      prisma.eventWebinar.findMany({
        where: {
          organizationId: session.organizationId,
          ...(kind ? { kind } : {}),
        },
        include: { _count: { select: { registrations: true } } },
        orderBy: { startsAt: "desc" },
        take: 100,
      }),
      prisma.eventRegistration.findMany({
        where: {
          organizationId: session.organizationId,
          ...(kind ? { event: { kind } } : {}),
        },
        include: {
          event: { select: { id: true, slug: true, title: true, kind: true, currencyCode: true, hsnSacCode: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 250,
      }),
      prisma.coupon.findMany({
        where: { organizationId: session.organizationId, isActive: true },
        select: { id: true, code: true, discountType: true, discountValue: true, maxRedemptions: true, redemptionCount: true },
        orderBy: { code: "asc" },
        take: 50,
      }),
      prisma.organization.findUniqueOrThrow({
        where: { id: session.organizationId },
        select: { baseCurrencyCode: true },
      }),
    ]);

    return NextResponse.json({
      currencyCode: org.baseCurrencyCode,
      events,
      registrations,
      coupons,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load Events & Webinars workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    if (body.kind === "BILL_TICKET") {
      // Billing posts a real SalesInvoice -> enforce sales:write RBAC
      const session = await requireSession("sales:write");
      const input = z
        .object({
          registrationId: z.string().min(1),
          amountOverride: z.string().optional(),
          exchangeRate: z.string().nullable().optional(),
        })
        .parse(body);

      const res = await billEventRegistration({
        organizationId: session.organizationId,
        registrationId: input.registrationId,
        amountOverride: input.amountOverride,
        exchangeRate: input.exchangeRate ?? null,
        actorId: session.userId,
      });
      return NextResponse.json(res, { status: 201 });
    }

    const session = await requireSession("marketing:write");

    if (body.kind === "CHECK_IN") {
      const input = z
        .object({
          registrationId: z.string().optional(),
          ticketCode: z.string().optional(),
        })
        .refine((v) => Boolean(v.registrationId || v.ticketCode), {
          message: "Provide either registrationId or ticketCode to check in.",
        })
        .parse(body);

      const registration = await checkInEventAttendee({
        organizationId: session.organizationId,
        registrationId: input.registrationId,
        ticketCode: input.ticketCode,
        actorId: session.userId,
      });
      return NextResponse.json({ registration });
    }

    if (body.kind === "EVENT" || body.kind === "WEBINAR") {
      const input = z
        .object({
          kind: z.enum(["EVENT", "WEBINAR"]),
          title: z.string().min(2).max(160),
          slug: z.string().max(80).optional(),
          description: z.string().max(2000).nullable().optional(),
          startsAt: z.string().min(8),
          endsAt: z.string().nullable().optional(),
          venueOrUrl: z.string().max(500).nullable().optional(),
          ticketPrice: z.string().default("0"),
          currencyCode: z.string().length(3).optional(),
          taxRatePct: z.string().default("18"),
          hsnSacCode: z.string().default("998596"),
          capacity: z.coerce.number().int().min(1).max(100000).default(100),
          replayUrl: z.string().max(500).nullable().optional(),
          isPublished: z.boolean().default(true),
          ticketTiers: z
            .array(
              z.object({
                id: z.string().min(1),
                name: z.string().min(1).max(80),
                price: z.string(),
                quota: z.coerce.number().int().min(1),
                sacCode: z.enum(["998596", "9996"]).default("998596"),
              })
            )
            .optional(),
          sessions: z
            .array(
              z.object({
                time: z.string().min(1).max(40),
                title: z.string().min(1).max(140),
                speaker: z.string().max(100).optional(),
              })
            )
            .optional(),
        })
        .parse(body);

      const event = await createEventOrWebinar({
        organizationId: session.organizationId,
        kind: input.kind,
        title: input.title,
        slug: input.slug,
        description: input.description ?? null,
        startsAt: input.startsAt,
        endsAt: input.endsAt ?? null,
        venueOrUrl: input.venueOrUrl ?? null,
        ticketPrice: input.ticketPrice,
        currencyCode: input.currencyCode,
        taxRatePct: input.taxRatePct,
        hsnSacCode: input.hsnSacCode,
        capacity: input.capacity,
        ticketTiers: input.ticketTiers,
        sessions: input.sessions,
        replayUrl: input.replayUrl ?? null,
        isPublished: input.isPublished,
        actorId: session.userId,
      });

      const publicUrl =
        event.kind === "WEBINAR" ? `/p/webinar/${event.slug}` : `/p/event/${event.slug}`;
      return NextResponse.json({ event, publicUrl }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported event action kind." }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Failed to process event operation", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    const input = z
      .object({
        eventId: z.string().min(1),
        replayUrl: z.string().max(500).nullable().optional(),
        isPublished: z.boolean().optional(),
        addPoll: z
          .object({
            question: z.string().min(3).max(240),
            options: z.array(z.string().min(1).max(120)).min(2).max(8),
          })
          .optional(),
        answerQa: z
          .object({
            qaId: z.string().min(1),
            answer: z.string().min(1).max(1500),
          })
          .optional(),
      })
      .parse(body);

    const safeReplayUrl =
      input.replayUrl !== undefined ? assertSafeOptionalPublicUrl(input.replayUrl) : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.eventWebinar.findFirst({
        where: { id: input.eventId, organizationId: session.organizationId },
      });
      if (!existing) {
        throw new TenantOwnershipError("Event or webinar does not belong to this organization.");
      }

      const agenda =
        existing.agendaJson && typeof existing.agendaJson === "object" && !Array.isArray(existing.agendaJson)
          ? ({ ...(existing.agendaJson as Record<string, unknown>) } as Record<string, unknown>)
          : {};

      if (safeReplayUrl !== undefined) {
        agenda.replayUrl = safeReplayUrl;
      }

      if (input.addPoll) {
        const polls = Array.isArray(agenda.polls) ? ([...(agenda.polls as EventPollItem[])] as EventPollItem[]) : [];
        polls.push({
          id: `poll_${crypto.randomBytes(4).toString("hex")}`,
          question: input.addPoll.question.trim(),
          options: input.addPoll.options.map((label) => ({ label: label.trim(), votes: 0 })),
          isOpen: true,
        });
        agenda.polls = polls;
      }

      if (input.answerQa) {
        const qaItems = Array.isArray(agenda.qaItems) ? ([...(agenda.qaItems as EventQaItem[])] as EventQaItem[]) : [];
        const idx = qaItems.findIndex((q) => q.id === input.answerQa!.qaId);
        if (idx === -1) {
          throw new Error("Q&A item not found on this event.");
        }
        qaItems[idx] = { ...qaItems[idx], answer: input.answerQa.answer.trim() };
        agenda.qaItems = qaItems;
      }

      const saved = await tx.eventWebinar.update({
        where: { id: existing.id },
        data: {
          ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
          agendaJson: agenda as Prisma.InputJsonValue,
        },
      });

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "EventWebinar",
          entityId: existing.id,
          action: "UPDATE",
          nextJson: {
            isPublished: saved.isPublished,
            hasReplayUrl: Boolean(agenda.replayUrl),
          },
          reason: `Updated ${existing.kind} "${existing.title}"`,
          actorId: session.userId,
        },
        tx
      );
      return saved;
    });

    return NextResponse.json({ event: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update event or webinar", 400);
  }
}
