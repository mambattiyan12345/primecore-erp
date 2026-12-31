"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Calendar,
  CalendarCheck,
  Clock,
  Download,
  ExternalLink,
  Plus,
  Receipt,
  ToggleLeft,
  ToggleRight,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface BookingServiceRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  durationMinutes: number;
  feeAmount: string;
  currencyCode: string;
  taxRatePct: string;
  hsnSacCode: string;
  isActive: boolean;
  availabilityJson?: { staffName?: string; slots?: string[]; timezone?: string } | null;
  _count: { appointments: number };
}

interface BookingAppointmentRow {
  id: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  scheduledAt: string;
  status: string;
  notes: string | null;
  salesInvoiceId: string | null;
  service: {
    id: string;
    slug: string;
    title: string;
    durationMinutes: number;
    feeAmount: string;
    currencyCode: string;
    hsnSacCode: string;
  };
  salesInvoice?: { id: string; invoiceNumber: string; grandTotal: string } | null;
}

export default function SalesBookingsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [services, setServices] = useState<BookingServiceRow[]>([]);
  const [appointments, setAppointments] = useState<BookingAppointmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"APPOINTMENTS" | "SERVICES">("APPOINTMENTS");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [staffName, setStaffName] = useState("Senior Consultant");
  const [durationMinutes, setDurationMinutes] = useState("45");
  const [feeAmount, setFeeAmount] = useState("2500");
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [hsnSacCode, setHsnSacCode] = useState("998314");
  const [slotsCsv, setSlotsCsv] = useState("09:30, 11:00, 14:00, 15:30, 17:00");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/bookings");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Bookings workspace." });
        return;
      }
      setServices(data.services ?? []);
      setAppointments(data.appointments ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateService(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const availabilitySlots = slotsCsv
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/suites/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SERVICE",
          title,
          slug: slug.trim() || undefined,
          description: description.trim() || null,
          staffName,
          durationMinutes: Number(durationMinutes) || 30,
          feeAmount,
          currencyCode,
          taxRatePct,
          hsnSacCode,
          availabilitySlots,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create booking service." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setDescription("");
      setFeedback({
        type: "success",
        text: `Published booking page ${data.publicUrl} (SAC ${data.service.hsnSacCode}).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleBillConsultation = useCallback(
    async (appt: BookingAppointmentRow) => {
      setFeedback(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/bookings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "BILL_APPOINTMENT", appointmentId: appt.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to bill consultation." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Posted Consultation Invoice ${data.invoice.invoiceNumber} (SAC ${appt.service.hsnSacCode}).`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const handleToggleService = useCallback(
    async (svc: BookingServiceRow) => {
      const res = await fetch("/api/suites/bookings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SERVICE",
          serviceId: svc.id,
          isActive: !svc.isActive,
        }),
      });
      if (res.ok) {
        await load();
      } else {
        const d = await res.json().catch(() => ({}));
        setFeedback({ type: "error", text: d.error ?? "Failed to toggle service." });
      }
    },
    [load]
  );

  const kpis = useMemo(() => {
    const billed = appointments.filter((a) => Boolean(a.salesInvoiceId));
    const billedTotal = billed
      .reduce(
        (acc, a) => acc.plus(new Decimal(a.salesInvoice?.grandTotal ?? a.service.feeAmount ?? "0")),
        new Decimal(0)
      )
      .toDecimalPlaces(2)
      .toFixed(2);
    return {
      activeServices: services.filter((s) => s.isActive).length,
      upcoming: appointments.filter((a) => a.status === "CONFIRMED").length,
      billedCount: billed.length,
      billedTotal,
    };
  }, [services, appointments]);

  const apptColumns = useMemo<ColumnDef<BookingAppointmentRow, unknown>[]>(
    () => [
      {
        accessorKey: "scheduledAt",
        header: "Scheduled Slot",
        cell: ({ row }) => (
          <div>
            <div className="whitespace-nowrap font-mono text-xs tabular-nums text-foreground">
              {formatDateTimeShort(row.original.scheduledAt)}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {row.original.service.durationMinutes} mins · SAC {row.original.service.hsnSacCode}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "customerName",
        header: "Client",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.customerName}</div>
            <div className="text-[11px] text-muted-foreground">{row.original.customerEmail}</div>
          </div>
        ),
      },
      {
        id: "service",
        header: "Consultation Service",
        accessorFn: (r) => r.service.title,
        cell: ({ row }) => <span className="font-medium">{row.original.service.title}</span>,
      },
      {
        id: "fee",
        header: "Fee",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(
              row.original.service.feeAmount,
              row.original.service.currencyCode || currencyCode
            )}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.status)} dot>
            {humanizeEnum(row.original.status)}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => {
          const appt = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <a
                href={`/api/suites/bookings?format=ics&appointmentId=${encodeURIComponent(appt.id)}`}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground hover:bg-accent"
              >
                <Download className="h-3 w-3" />
                .ics
              </a>
              {appt.salesInvoice ? (
                <Badge variant="success" className="font-mono text-[10px]">
                  {appt.salesInvoice.invoiceNumber}
                </Badge>
              ) : appt.status !== "CANCELLED" &&
                new Decimal(appt.service.feeAmount || "0").gt(0) ? (
                <Button
                  size="xs"
                  disabled={submitting}
                  onClick={() => handleBillConsultation(appt)}
                >
                  <Receipt className="h-3 w-3" />
                  Bill SAC 9983
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [currencyCode, handleBillConsultation, submitting]
  );

  const serviceColumns = useMemo<ColumnDef<BookingServiceRow, unknown>[]>(
    () => [
      {
        accessorKey: "title",
        header: "Service & Staff",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.title}</div>
            <div className="text-[11px] text-muted-foreground">
              {row.original.availabilityJson?.staffName ?? "Lead Consultant"} · SAC{" "}
              {row.original.hsnSacCode}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "durationMinutes",
        header: "Duration",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">{row.original.durationMinutes} min</span>
        ),
      },
      {
        accessorKey: "feeAmount",
        header: "Consultation Fee",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.feeAmount, row.original.currencyCode || currencyCode)}
          </span>
        ),
      },
      {
        id: "bookings",
        header: "Appointments",
        meta: { align: "right" },
        accessorFn: (r) => r._count.appointments,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">{row.original._count.appointments}</span>
        ),
      },
      {
        accessorKey: "isActive",
        header: "Public Link",
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <Badge variant={row.original.isActive ? "success" : "secondary"} dot>
              {row.original.isActive ? "Active" : "Paused"}
            </Badge>
            <Link
              href={`/p/book/${row.original.slug}`}
              target="_blank"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
            >
              /p/book/{row.original.slug}
              <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => handleToggleService(row.original)}
            aria-label="Toggle service status"
          >
            {row.original.isActive ? (
              <ToggleRight className="h-4 w-4 text-emerald-600" />
            ) : (
              <ToggleLeft className="h-4 w-4 text-muted-foreground" />
            )}
          </Button>
        ),
      },
    ],
    [currencyCode, handleToggleService]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bookings — Appointments & Consultation Billing"
        description="Public /p/book scheduling pages with slot overlap protection, RFC 5545 .ics calendar invites, and 1-click SAC 9983 invoicing."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Consultation Service
          </Button>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            feedback.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Booking Pages</span>
                <Calendar className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {kpis.activeServices}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Shareable /p/book URLs</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Confirmed Bookings</span>
                <Clock className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {kpis.upcoming}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Overlap-protected slots</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Billed Consultations</span>
                <CalendarCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {kpis.billedCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Invoiced under SAC 9983</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Consultation Revenue</span>
                <Receipt className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(kpis.billedTotal, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Posted to Sales Ledger</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "APPOINTMENTS", label: "Booked Appointments", count: appointments.length },
            { id: "SERVICES", label: "Consultation Services", count: services.length },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{tab.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "APPOINTMENTS" ? (
        <DataGrid
          columns={apptColumns}
          data={appointments}
          loading={loading}
          searchPlaceholder="Filter appointments by client, email, service, or status..."
          emptyTitle="No appointments booked yet"
          emptyDescription="Create a consultation service and share its public /p/book URL to receive overlap-free bookings."
          emptyAction={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Create Service
            </Button>
          }
        />
      ) : (
        <DataGrid
          columns={serviceColumns}
          data={services}
          loading={loading}
          searchPlaceholder="Filter booking services by title, slug, or SAC code..."
          emptyTitle="No consultation services configured"
          emptyDescription="Publish a bookable consultation with duration, fee, and daily time slots."
          emptyAction={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Consultation Service
            </Button>
          }
        />
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Bookable Consultation Service"
        description="Generates a public /p/book/[slug] page with .ics calendar export and SAC 9983 billing."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="booking-service-form" size="sm" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Booking Page"}
            </Button>
          </>
        }
      >
        <form id="booking-service-form" onSubmit={handleCreateService} className="space-y-4">
          <Field label="Service Title" htmlFor="bk-title" required>
            <Input
              id="bk-title"
              required
              placeholder="e.g. GST Compliance & CFO Advisory"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Public URL Slug (Optional)" htmlFor="bk-slug">
              <Input
                id="bk-slug"
                placeholder="gst-advisory"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Consultant / Staff Name" htmlFor="bk-staff">
              <Input
                id="bk-staff"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Duration (Minutes)" htmlFor="bk-dur" required>
              <Input
                id="bk-dur"
                type="number"
                min={5}
                max={480}
                required
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Fee (${currencyCode})`} htmlFor="bk-fee" required>
              <Input
                id="bk-fee"
                required
                value={feeAmount}
                onChange={(e) => setFeeAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="SAC / Service Tax Code" htmlFor="bk-sac" required>
              <Input
                id="bk-sac"
                required
                value={hsnSacCode}
                onChange={(e) => setHsnSacCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Tax Rate (%)" htmlFor="bk-tax">
              <Input
                id="bk-tax"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field
            label="Daily Time Slots (comma-separated, 24h HH:MM)"
            htmlFor="bk-slots"
            required
          >
            <Input
              id="bk-slots"
              required
              value={slotsCsv}
              onChange={(e) => setSlotsCsv(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Description" htmlFor="bk-desc">
            <Textarea
              id="bk-desc"
              rows={3}
              placeholder="Outline what clients should prepare prior to the session..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
