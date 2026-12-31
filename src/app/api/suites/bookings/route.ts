import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";
import { isValidIanaTimeZone, isValidSlotTime } from "@/lib/ui/timezone";
import {
  billBookingAppointment,
  createBookingService,
  generateBookingIcs,
  parseSafeDecimal,
} from "@/lib/suites/sales-suite-service";

export async function GET(req: Request) {
  try {
    const session = await requireSession("crm:read", { readOnly: true });
    const url = new URL(req.url);
    const format = url.searchParams.get("format");
    const appointmentId = url.searchParams.get("appointmentId");

    if (format === "ics" && appointmentId) {
      const appt = await prisma.bookingAppointment.findFirst({
        where: { id: appointmentId, organizationId: session.organizationId },
        include: {
          service: true,
          organization: { select: { name: true } },
        },
      });
      if (!appt) {
        throw new TenantOwnershipError("Appointment does not belong to this organization.");
      }
      const avail =
        appt.service.availabilityJson &&
        typeof appt.service.availabilityJson === "object" &&
        !Array.isArray(appt.service.availabilityJson)
          ? (appt.service.availabilityJson as Record<string, unknown>)
          : {};
      const ics = generateBookingIcs({
        appointmentId: appt.id,
        serviceTitle: appt.service.title,
        organizationName: appt.organization.name,
        staffName: typeof avail.staffName === "string" ? avail.staffName : null,
        customerName: appt.customerName,
        customerEmail: appt.customerEmail,
        scheduledAt: appt.scheduledAt,
        durationMinutes: appt.service.durationMinutes,
        notes: appt.notes,
      });
      return new NextResponse(ics, {
        status: 200,
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": `attachment; filename="booking-${appt.id.slice(-8)}.ics"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const [services, appointments] = await Promise.all([
      prisma.bookingService.findMany({
        where: { organizationId: session.organizationId },
        include: { _count: { select: { appointments: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.bookingAppointment.findMany({
        where: { organizationId: session.organizationId },
        include: {
          service: {
            select: {
              id: true,
              slug: true,
              title: true,
              durationMinutes: true,
              feeAmount: true,
              currencyCode: true,
              hsnSacCode: true,
            },
          },
          party: { select: { id: true, code: true, name: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true } },
        },
        orderBy: { scheduledAt: "desc" },
        take: 150,
      }),
    ]);

    return NextResponse.json({ services, appointments });
  } catch (error) {
    return handleApiError(error, "Failed to load Bookings workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "SERVICE") {
      const input = z
        .object({
          title: z.string().min(2),
          slug: z.string().optional(),
          description: z.string().nullable().optional(),
          durationMinutes: z.coerce.number().int().min(5).max(480).default(30),
          feeAmount: z.string().default("0"),
          currencyCode: z.string().optional(),
          taxRatePct: z.string().default("18"),
          hsnSacCode: z.string().default("998314"),
          staffName: z.string().optional(),
          availabilitySlots: z.array(z.string()).optional(),
          timezone: z.string().optional(),
        })
        .parse(body);

      const service = await createBookingService({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(
        { service, publicUrl: `/p/book/${service.slug}` },
        { status: 201 }
      );
    }

    if (body.kind === "BILL_APPOINTMENT") {
      const input = z
        .object({
          appointmentId: z.string().min(1),
          feeOverride: z.string().optional(),
          exchangeRate: z.string().nullable().optional(),
        })
        .parse(body);
      const result = await billBookingAppointment({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported Bookings action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Bookings operation failed", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "SERVICE") {
      const input = z
        .object({
          serviceId: z.string().min(1),
          title: z.string().min(2).optional(),
          description: z.string().nullable().optional(),
          durationMinutes: z.coerce.number().int().min(5).max(480).optional(),
          feeAmount: z.string().optional(),
          taxRatePct: z.string().optional(),
          hsnSacCode: z.string().optional(),
          staffName: z.string().optional(),
          availabilitySlots: z.array(z.string()).optional(),
          timezone: z.string().optional(),
          isActive: z.boolean().optional(),
        })
        .parse(body);

      const existing = await prisma.bookingService.findFirst({
        where: { id: input.serviceId, organizationId: session.organizationId },
      });
      if (!existing) {
        throw new TenantOwnershipError("Booking service does not belong to this organization.");
      }

      let validatedFee: string | undefined;
      if (input.feeAmount !== undefined) {
        const feeDec = parseSafeDecimal(input.feeAmount, "Fee");
        if (feeDec.lt(0)) {
          return NextResponse.json({ error: "Consultation fee cannot be negative." }, { status: 400 });
        }
        validatedFee = toDbDecimal(feeDec);
      }

      let validatedTax: string | undefined;
      if (input.taxRatePct !== undefined) {
        const taxDec = parseSafeDecimal(input.taxRatePct, "Tax rate");
        if (taxDec.lt(0) || taxDec.gt(100)) {
          return NextResponse.json({ error: "Tax rate must be between 0 and 100." }, { status: 400 });
        }
        validatedTax = toDbDecimal(taxDec, 4);
      }

      if (input.timezone !== undefined && !isValidIanaTimeZone(input.timezone)) {
        return NextResponse.json({ error: `Invalid IANA timezone "${input.timezone}".` }, { status: 400 });
      }
      let normalizedSlots: string[] | undefined;
      if (input.availabilitySlots !== undefined) {
        const cleaned = input.availabilitySlots.map((s) => s.trim()).filter(Boolean);
        const badSlot = cleaned.find((s) => !isValidSlotTime(s));
        if (cleaned.length === 0 || badSlot) {
          return NextResponse.json(
            { error: "Availability slots must be non-empty 24-hour HH:MM values." },
            { status: 400 }
          );
        }
        normalizedSlots = Array.from(new Set(cleaned));
      }

      const prevAvail =
        existing.availabilityJson &&
        typeof existing.availabilityJson === "object" &&
        !Array.isArray(existing.availabilityJson)
          ? (existing.availabilityJson as Record<string, unknown>)
          : {};

      const nextAvail = {
        ...prevAvail,
        ...(input.staffName !== undefined ? { staffName: input.staffName.trim() } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone.trim() } : {}),
        ...(normalizedSlots !== undefined ? { slots: normalizedSlots } : {}),
      };

      const service = await prisma.$transaction(async (tx) => {
        const updated = await tx.bookingService.update({
          where: { id: existing.id },
          data: {
            ...(input.title !== undefined ? { title: input.title.trim() } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.durationMinutes !== undefined ? { durationMinutes: input.durationMinutes } : {}),
            ...(validatedFee !== undefined ? { feeAmount: validatedFee } : {}),
            ...(validatedTax !== undefined ? { taxRatePct: validatedTax } : {}),
            ...(input.hsnSacCode !== undefined ? { hsnSacCode: input.hsnSacCode.trim() } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            availabilityJson: nextAvail as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "BookingService",
            entityId: existing.id,
            action: "UPDATE",
            previousJson: { title: existing.title, feeAmount: existing.feeAmount.toString(), isActive: existing.isActive },
            nextJson: { title: updated.title, feeAmount: updated.feeAmount.toString(), isActive: updated.isActive },
            reason: `Updated booking service "${updated.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ service });
    }

    if (body.kind === "APPOINTMENT_STATUS") {
      const input = z
        .object({
          appointmentId: z.string().min(1),
          status: z.enum(["CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"]),
        })
        .parse(body);
      const existing = await prisma.bookingAppointment.findFirst({
        where: { id: input.appointmentId, organizationId: session.organizationId },
        select: { id: true, status: true, salesInvoiceId: true },
      });
      if (!existing) {
        throw new TenantOwnershipError("Appointment does not belong to this organization.");
      }
      if (existing.salesInvoiceId && input.status === "CANCELLED") {
        return NextResponse.json(
          { error: "Billed appointments cannot be cancelled directly; issue a Credit Note instead." },
          { status: 409 }
        );
      }
      const appointment = await prisma.$transaction(async (tx) => {
        const updated = await tx.bookingAppointment.update({
          where: { id: existing.id },
          data: { status: input.status },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "BookingAppointment",
            entityId: existing.id,
            action: "UPDATE",
            previousJson: { status: existing.status },
            nextJson: { status: updated.status },
            reason: `Updated appointment status -> ${updated.status}`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ appointment });
    }

    return NextResponse.json({ error: "Unsupported Bookings update kind" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Bookings update failed", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const id = new URL(req.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id query parameter is required." }, { status: 400 });
    }
    const existing = await prisma.bookingService.findFirst({
      where: { id, organizationId: session.organizationId },
      include: { _count: { select: { appointments: true } } },
    });
    if (!existing) {
      throw new TenantOwnershipError("Booking service does not belong to this organization.");
    }
    if (existing._count.appointments > 0) {
      return NextResponse.json(
        { error: "Cannot delete a service with booked appointments; deactivate it instead." },
        { status: 409 }
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.bookingService.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "BookingService",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: { slug: existing.slug, title: existing.title },
          reason: `Deleted booking service "${existing.title}"`,
          actorId: session.userId,
        },
        tx
      );
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete booking service", 400);
  }
}
