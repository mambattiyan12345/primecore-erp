import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import {
  registerPublicEventAttendee,
  type EventPollItem,
  type EventQaItem,
} from "@/lib/suites/marketing-suite-service";

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const url = new URL(req.url);
    const kindParam = url.searchParams.get("kind");

    const event = await prisma.eventWebinar.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
        _count: { select: { registrations: true } },
      },
    });

    if (
      !event ||
      !event.isPublished ||
      (kindParam && event.kind !== kindParam)
    ) {
      return NextResponse.json(
        { error: "Event or webinar not found or unpublished." },
        { status: 404 }
      );
    }

    const activeCount = await prisma.eventRegistration.count({
      where: {
        organizationId: event.organizationId,
        eventId: event.id,
        status: { not: "CANCELLED" },
      },
    });

    const agenda =
      event.agendaJson && typeof event.agendaJson === "object" && !Array.isArray(event.agendaJson)
        ? (event.agendaJson as Record<string, unknown>)
        : {};

    return NextResponse.json({
      event: {
        id: event.id,
        kind: event.kind,
        slug: event.slug,
        title: event.title,
        description: event.description,
        startsAt: event.startsAt.toISOString(),
        endsAt: event.endsAt ? event.endsAt.toISOString() : null,
        venueOrUrl: event.venueOrUrl,
        ticketPrice: event.ticketPrice.toString(),
        currencyCode: event.currencyCode,
        taxRatePct: event.taxRatePct.toString(),
        hsnSacCode: event.hsnSacCode,
        capacity: event.capacity,
        seatsRemaining: Math.max(0, event.capacity - activeCount),
        sessions: Array.isArray(agenda.sessions) ? agenda.sessions : [],
        ticketTiers: Array.isArray(agenda.ticketTiers) ? agenda.ticketTiers : [],
        qaItems: Array.isArray(agenda.qaItems) ? agenda.qaItems : [],
        polls: Array.isArray(agenda.polls) ? agenda.polls : [],
        replayUrl: typeof agenda.replayUrl === "string" ? agenda.replayUrl : null,
        organizationName: event.organization.name,
        organizationStatus: event.organization.status,
        isLocked: event.organization.status !== "ACTIVE",
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public event", 500);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const body = await req.json();

    // Anti-spam honeypot check
    if (
      (typeof body._hp === "string" && body._hp.trim() !== "") ||
      (typeof body.website === "string" && body.website.trim() !== "")
    ) {
      return NextResponse.json({ error: "Spam check rejected." }, { status: 400 });
    }

    if (body.action === "ASK_QA" || body.action === "VOTE_POLL") {
      const result = await prisma.$transaction(async (tx) => {
        const event = await tx.eventWebinar.findUnique({
          where: { slug },
          include: { organization: { select: { status: true } } },
        });
        if (!event || !event.isPublished) {
          throw new Error("Event or webinar not found.");
        }
        assertActiveOrganizationForMutation(event.organization.status, "Webinar live interaction");

        const agenda =
          event.agendaJson && typeof event.agendaJson === "object" && !Array.isArray(event.agendaJson)
            ? ({ ...(event.agendaJson as Record<string, unknown>) } as Record<string, unknown>)
            : {};

        if (body.action === "ASK_QA") {
          const input = z
            .object({
              author: z.string().min(2).max(100),
              question: z.string().min(3).max(500),
            })
            .parse(body);
          const qaItems = Array.isArray(agenda.qaItems)
            ? ([...(agenda.qaItems as EventQaItem[])] as EventQaItem[])
            : [];
          qaItems.unshift({
            id: `qa_${crypto.randomBytes(4).toString("hex")}`,
            author: input.author.trim(),
            question: input.question.trim(),
            createdAt: new Date().toISOString(),
          });
          agenda.qaItems = qaItems.slice(0, 100);
        } else {
          const input = z
            .object({
              pollId: z.string().min(1),
              optionIndex: z.coerce.number().int().min(0),
            })
            .parse(body);
          const polls = Array.isArray(agenda.polls)
            ? ([...(agenda.polls as EventPollItem[])] as EventPollItem[])
            : [];
          const poll = polls.find((p) => p.id === input.pollId && p.isOpen);
          if (!poll || !poll.options[input.optionIndex]) {
            throw new Error("Poll option not available.");
          }
          poll.options[input.optionIndex].votes += 1;
          agenda.polls = polls;
        }

        await tx.eventWebinar.update({
          where: { id: event.id },
          data: { agendaJson: agenda as Prisma.InputJsonValue },
        });
        return { qaItems: agenda.qaItems ?? [], polls: agenda.polls ?? [] };
      });
      return NextResponse.json(result, { status: 201 });
    }

    const input = z
      .object({
        expectedKind: z.enum(["EVENT", "WEBINAR"]).optional(),
        attendeeName: z.string().min(2).max(140),
        attendeeEmail: z.string().email(),
        attendeePhone: z.string().max(40).nullable().optional(),
        tierId: z.string().nullable().optional(),
        couponCode: z.string().max(40).nullable().optional(),
      })
      .parse(body);

    const res = await registerPublicEventAttendee({
      slug,
      expectedKind: input.expectedKind,
      attendeeName: input.attendeeName,
      attendeeEmail: input.attendeeEmail,
      attendeePhone: input.attendeePhone ?? null,
      tierId: input.tierId ?? null,
      couponCode: input.couponCode ?? null,
    });

    return NextResponse.json(
      {
        registration: {
          id: res.registration.id,
          ticketCode: res.registration.ticketCode,
          attendeeName: res.registration.attendeeName,
          couponCode: res.registration.couponCode,
          amountPaid: res.registration.amountPaid.toString(),
          status: res.registration.status,
        },
        pricing: res.pricing,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to register for event", 400);
  }
}
