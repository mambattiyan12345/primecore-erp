import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import {
  bookPublicAppointment,
  generateBookingIcs,
  signBookingIcsToken,
  verifyBookingIcsToken,
} from "@/lib/suites/sales-suite-service";

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const url = new URL(req.url);
    const format = url.searchParams.get("format");
    const appointmentId = url.searchParams.get("appointmentId");

    const service = await prisma.bookingService.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, name: true, status: true, baseCurrencyCode: true } },
      },
    });
    if (!service || !service.isActive) {
      return NextResponse.json({ error: "Booking service not found or inactive." }, { status: 404 });
    }

    const avail =
      service.availabilityJson &&
      typeof service.availabilityJson === "object" &&
      !Array.isArray(service.availabilityJson)
        ? (service.availabilityJson as Record<string, unknown>)
        : {};

    if (format === "ics" && appointmentId) {
      const token = url.searchParams.get("token");
      if (!verifyBookingIcsToken(service.id, appointmentId, token)) {
        return NextResponse.json(
          { error: "Invalid or missing booking calendar download token." },
          { status: 403 }
        );
      }
      const appt = await prisma.bookingAppointment.findFirst({
        where: { id: appointmentId, serviceId: service.id },
      });
      if (!appt) {
        return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
      }
      const ics = generateBookingIcs({
        appointmentId: appt.id,
        serviceTitle: service.title,
        organizationName: service.organization.name,
        staffName: typeof avail.staffName === "string" ? avail.staffName : null,
        customerName: appt.customerName,
        customerEmail: appt.customerEmail,
        scheduledAt: appt.scheduledAt,
        durationMinutes: service.durationMinutes,
        notes: appt.notes,
      });
      return new NextResponse(ics, {
        status: 200,
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": `attachment; filename="booking-${service.slug}.ics"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // Return busy slot timestamps (without exposing customer PII) so calendar UI disables booked slots
    const lookbackStart = new Date(Date.now() - Math.max(5, service.durationMinutes) * 60_000);
    const upcomingBooked = await prisma.bookingAppointment.findMany({
      where: {
        serviceId: service.id,
        status: { notIn: ["CANCELLED", "NO_SHOW"] },
        scheduledAt: { gte: lookbackStart },
      },
      select: { scheduledAt: true },
      orderBy: { scheduledAt: "asc" },
      take: 200,
    });

    return NextResponse.json({
      service: {
        id: service.id,
        slug: service.slug,
        title: service.title,
        description: service.description,
        durationMinutes: service.durationMinutes,
        feeAmount: service.feeAmount.toString(),
        currencyCode: service.currencyCode,
        taxRatePct: service.taxRatePct.toString(),
        hsnSacCode: service.hsnSacCode,
        staffName: typeof avail.staffName === "string" ? avail.staffName : "Lead Consultant",
        timezone: typeof avail.timezone === "string" ? avail.timezone : "Asia/Kolkata",
        slots: Array.isArray(avail.slots)
          ? (avail.slots as string[])
          : ["09:30", "11:00", "14:00", "15:30", "17:00"],
        organizationName: service.organization.name,
        organizationStatus: service.organization.status,
        isLocked: service.organization.status !== "ACTIVE",
        busyTimestamps: upcomingBooked.map((b) => b.scheduledAt.toISOString()),
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public booking page", 500);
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

    const input = z
      .object({
        customerName: z.string().min(2, "Please enter your name"),
        customerEmail: z.string().email("Please enter a valid email address"),
        customerPhone: z.string().nullable().optional(),
        scheduledAt: z.string().min(1, "Please pick a date and time"),
        notes: z.string().max(1000).nullable().optional(),
      })
      .parse(body);

    const result = await bookPublicAppointment({
      slug,
      ...input,
    });

    const icsToken = signBookingIcsToken(result.service.id, result.appointment.id);

    return NextResponse.json(
      {
        appointment: {
          id: result.appointment.id,
          serviceTitle: result.service.title,
          customerName: result.appointment.customerName,
          scheduledAt: result.appointment.scheduledAt.toISOString(),
          durationMinutes: result.service.durationMinutes,
          status: result.appointment.status,
          icsDownloadUrl: `/api/public/book/${encodeURIComponent(slug)}?format=ics&appointmentId=${encodeURIComponent(result.appointment.id)}&token=${encodeURIComponent(icsToken)}`,
        },
        icsContent: result.icsContent,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to confirm booking", 400);
  }
}
