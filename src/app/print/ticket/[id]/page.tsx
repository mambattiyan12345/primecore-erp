import React from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { PrintShell } from "@/components/shared/PrintShell";
import { QrMatrixSvg } from "@/components/suites/QrMatrixSvg";
import { formatCurrency, formatDateTimeShort, humanizeEnum } from "@/lib/ui/formatters";

export const dynamic = "force-dynamic";

interface TemplatePrefs {
  headerNote?: string;
  footerNote?: string;
}

function AccessDenied({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-6 text-zinc-950">
      <div className="w-full max-w-md rounded-lg border border-zinc-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto mb-2 inline-flex rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700">
          403 Forbidden
        </div>
        <h1 className="text-base font-semibold text-zinc-950">Access Denied</h1>
        <p className="mt-1.5 text-xs text-zinc-600">{message}</p>
        <Link
          href="/marketing/events"
          className="mt-4 inline-flex h-8 items-center rounded-md border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50"
        >
          Back to Events
        </Link>
      </div>
    </div>
  );
}

export default async function PrintEventTicketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSessionUser();
  if (!session) redirect("/login");
  if (!hasPermission(session.role, "marketing:read")) {
    return (
      <AccessDenied message="Your role does not have permission to view or print event tickets." />
    );
  }

  const { id } = await params;
  const registration = await prisma.eventRegistration.findFirst({
    where: { id, organizationId: session.organizationId },
    include: {
      organization: true,
      event: true,
      salesInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true } },
    },
  });

  if (!registration) notFound();

  const prefs = (registration.organization.templatePrefsJson ?? {}) as TemplatePrefs;
  const qrPayload = `PRIMECORE-TICKET|${registration.ticketCode}|${registration.event.slug}`;
  const isWebinar = registration.event.kind === "WEBINAR";

  return (
    <PrintShell
      companyName={registration.organization.legalName ?? registration.organization.name}
      companySubtitle={
        <>
          {registration.organization.gstin && (
            <div>GSTIN / Tax ID: {registration.organization.gstin}</div>
          )}
          <div>{isWebinar ? "Official Webinar Access Pass" : "Official Event Admission Ticket"}</div>
        </>
      }
      headerNote={prefs.headerNote ?? null}
      footerNote={prefs.footerNote ?? null}
      documentTitle={isWebinar ? "WEBINAR PASS" : "EVENT TICKET"}
      documentNumber={registration.ticketCode}
      documentMeta={
        <>
          <div>Status: {humanizeEnum(registration.status)}</div>
          <div>SAC Code: {registration.event.hsnSacCode}</div>
          <div>Issued: {formatDateTimeShort(registration.createdAt)}</div>
        </>
      }
      watermark={
        registration.status === "CANCELLED"
          ? "CANCELLED"
          : registration.status === "CHECKED_IN"
          ? "CHECKED IN"
          : null
      }
      backHref={isWebinar ? "/marketing/webinars" : "/marketing/events"}
      backLabel={isWebinar ? "Back to Webinars" : "Back to Events"}
      printLabel="Print / Save Ticket PDF"
      statutoryFooter={
        <div className="text-[10px] leading-relaxed text-zinc-600">
          Present the ISO/IEC 18004 QR code at the registration desk for 1-scan check-in.
          {registration.salesInvoice && (
            <>
              {" "}
              Billed under Tax Invoice <strong>{registration.salesInvoice.invoiceNumber}</strong>{" "}
              (SAC {registration.event.hsnSacCode}).
            </>
          )}
        </div>
      }
    >
      <section className="flex flex-col items-start justify-between gap-6 rounded-lg border border-zinc-300 bg-zinc-50 p-5 sm:flex-row sm:items-center">
        <div className="space-y-2.5 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            {isWebinar ? "Live Webinar Session" : "Backstage Event"}
          </div>
          <h2 className="text-lg font-bold text-zinc-950">{registration.event.title}</h2>
          {registration.event.description && (
            <p className="text-xs text-zinc-700">{registration.event.description}</p>
          )}
          <div className="grid grid-cols-1 gap-2 pt-2 text-xs sm:grid-cols-2">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Starts At</div>
              <div className="font-semibold tabular-nums text-zinc-950">
                {formatDateTimeShort(registration.event.startsAt)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                {isWebinar ? "Session Link" : "Venue"}
              </div>
              <div className="font-medium break-all text-zinc-900">
                {registration.event.venueOrUrl ?? "Confirmed upon check-in"}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 rounded-md border border-zinc-300 bg-white p-3">
          <QrMatrixSvg
            value={qrPayload}
            label={`Scannable check-in QR for ticket ${registration.ticketCode}`}
            className="h-32 w-32 border-0"
          />
          <div className="font-mono text-[11px] font-bold tracking-wider text-zinc-950">
            {registration.ticketCode}
          </div>
        </div>
      </section>

      <section className="overflow-x-auto rounded-md border border-zinc-300">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-zinc-300 bg-zinc-100 text-[10px] uppercase tracking-wider text-zinc-700">
            <tr>
              <th className="px-3 py-2">Attendee</th>
              <th className="px-3 py-2">Contact</th>
              <th className="px-3 py-2">Promo Code</th>
              <th className="px-3 py-2">Check-In</th>
              <th className="px-3 py-2 text-right">Ticket Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="px-3 py-2.5 font-semibold text-zinc-950">
                {registration.attendeeName}
              </td>
              <td className="px-3 py-2.5 text-zinc-700">
                <div>{registration.attendeeEmail}</div>
                {registration.attendeePhone && (
                  <div className="font-mono text-[10px]">{registration.attendeePhone}</div>
                )}
              </td>
              <td className="px-3 py-2.5 font-mono text-zinc-800">
                {registration.couponCode ?? "—"}
              </td>
              <td className="px-3 py-2.5 tabular-nums text-zinc-700">
                {registration.checkedInAt
                  ? formatDateTimeShort(registration.checkedInAt)
                  : "Pending Arrival"}
              </td>
              <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-zinc-950">
                {formatCurrency(
                  registration.amountPaid.toString(),
                  registration.event.currencyCode
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </PrintShell>
  );
}
