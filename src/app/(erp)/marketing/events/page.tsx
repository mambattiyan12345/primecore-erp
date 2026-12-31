"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import {
  CheckCircle2,
  ExternalLink,
  Plus,
  Printer,
  Receipt,
  ScanLine,
  Ticket,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { sumMoney, toMoneyString } from "@/lib/decimal";
import {
  formatCurrency,
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface EventRow {
  id: string;
  kind: string;
  slug: string;
  title: string;
  startsAt: string;
  venueOrUrl: string | null;
  ticketPrice: string;
  currencyCode: string;
  taxRatePct: string;
  hsnSacCode: string;
  capacity: number;
  isPublished: boolean;
  _count: { registrations: number };
}

interface RegistrationRow {
  id: string;
  ticketCode: string;
  attendeeName: string;
  attendeeEmail: string;
  couponCode: string | null;
  amountPaid: string;
  status: string;
  checkedInAt: string | null;
  salesInvoiceId: string | null;
  event: {
    id: string;
    slug: string;
    title: string;
    currencyCode: string;
    hsnSacCode: string;
  };
  salesInvoice?: { id: string; invoiceNumber: string; grandTotal: string } | null;
}

export default function MarketingEventsPage() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [registrations, setRegistrations] = useState<RegistrationRow[]>([]);
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"REGISTRATIONS" | "EVENTS">("REGISTRATIONS");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scanCode, setScanCode] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Create form
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  const [venueOrUrl, setVenueOrUrl] = useState("");
  const [ticketPrice, setTicketPrice] = useState("1500");
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [hsnSacCode, setHsnSacCode] = useState("998596");
  const [capacity, setCapacity] = useState("150");
  const [vipPrice, setVipPrice] = useState("3500");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/events?kind=EVENT");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Backstage Events." });
        return;
      }
      setEvents(data.events ?? []);
      setRegistrations(data.registrations ?? []);
      setCurrencyCode(data.currencyCode ?? "INR");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const sac = hsnSacCode === "9996" ? "9996" : "998596";
      const res = await fetch("/api/suites/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "EVENT",
          title,
          slug: slug.trim() || undefined,
          description: description.trim() || null,
          startsAt: new Date(startsAt).toISOString(),
          venueOrUrl: venueOrUrl.trim() || null,
          ticketPrice,
          currencyCode,
          taxRatePct,
          hsnSacCode: sac,
          capacity: Number(capacity) || 100,
          ticketTiers: [
            { id: "tier_std", name: "Standard Pass", price: ticketPrice, quota: Math.max(1, Number(capacity) - 20), sacCode: sac },
            { id: "tier_vip", name: "VIP Pass", price: vipPrice || ticketPrice, quota: 20, sacCode: sac },
          ],
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to publish event." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setDescription("");
      setVenueOrUrl("");
      setFeedback({ type: "success", text: `Published event microsite at ${data.publicUrl}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleCheckIn = useCallback(
    async (opts: { registrationId?: string; ticketCode?: string }) => {
      setSubmitting(true);
      setFeedback(null);
      try {
        const res = await fetch("/api/suites/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "CHECK_IN", ...opts }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Check-in failed." });
          return;
        }
        setScanCode("");
        setFeedback({
          type: "success",
          text: `Checked in ${data.registration.attendeeName} (${data.registration.ticketCode}).`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const handleBillTicket = useCallback(
    async (reg: RegistrationRow) => {
      setSubmitting(true);
      setFeedback(null);
      try {
        const res = await fetch("/api/suites/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "BILL_TICKET", registrationId: reg.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Ticket billing failed." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Posted Tax Invoice ${data.invoice.invoiceNumber} (SAC ${reg.event.hsnSacCode}) for ticket ${reg.ticketCode}.`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const totalTicketSales = useMemo(
    () => toMoneyString(sumMoney(registrations.map((r) => r.amountPaid))),
    [registrations]
  );

  const regColumns = useMemo<ColumnDef<RegistrationRow, unknown>[]>(
    () => [
      {
        accessorKey: "ticketCode",
        header: "Ticket",
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-xs font-semibold text-foreground">
              {row.original.ticketCode}
            </div>
            <div className="text-[11px] text-muted-foreground">{row.original.event.title}</div>
          </div>
        ),
      },
      {
        id: "attendee",
        header: "Attendee",
        accessorFn: (r) => `${r.attendeeName} ${r.attendeeEmail}`,
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.attendeeName}</div>
            <div className="text-[11px] text-muted-foreground">{row.original.attendeeEmail}</div>
          </div>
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
        accessorKey: "amountPaid",
        header: "Ticket Value",
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="text-right tabular-nums">
            <div className="font-medium">
              {formatCurrency(row.original.amountPaid, row.original.event.currencyCode)}
            </div>
            {row.original.couponCode && (
              <div className="font-mono text-[10px] text-primary">
                Promo: {row.original.couponCode}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {!row.original.checkedInAt && (
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => handleCheckIn({ registrationId: row.original.id })}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Check In
              </Button>
            )}
            {row.original.salesInvoice ? (
              <Badge variant="success">{row.original.salesInvoice.invoiceNumber}</Badge>
            ) : Number(row.original.amountPaid) > 0 ? (
              <Button
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => handleBillTicket(row.original)}
              >
                <Receipt className="h-3.5 w-3.5" />
                Bill SAC {row.original.event.hsnSacCode}
              </Button>
            ) : null}
            <Link
              href={`/print/ticket/${row.original.id}`}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <Printer className="h-3.5 w-3.5" />
              QR Ticket
            </Link>
          </div>
        ),
      },
    ],
    [handleBillTicket, handleCheckIn, submitting]
  );

  const eventColumns = useMemo<ColumnDef<EventRow, unknown>[]>(
    () => [
      {
        accessorKey: "title",
        header: "Event",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.title}</div>
            <div className="text-[11px] text-muted-foreground">
              {row.original.venueOrUrl ?? "Venue TBA"} · SAC {row.original.hsnSacCode}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "startsAt",
        header: "Starts At",
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">
            {formatDateTimeShort(row.original.startsAt)}
          </span>
        ),
      },
      {
        accessorKey: "ticketPrice",
        header: "Base Price",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatCurrency(row.original.ticketPrice, row.original.currencyCode)}
          </span>
        ),
      },
      {
        id: "seats",
        header: "Booked / Cap",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original._count.registrations} / {row.original.capacity}
          </span>
        ),
      },
      {
        id: "portal",
        header: "Public Microsite",
        meta: { align: "right" },
        cell: ({ row }) => (
          <Link
            href={`/p/event/${row.original.slug}`}
            target="_blank"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            /p/event/{row.original.slug}
            <ExternalLink className="h-3 w-3" />
          </Link>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Backstage Events"
        description="Event ticketing, coupon codes, ISO/IEC 18004 QR check-in passes, and 1-click SAC 998596 / 9996 tax invoicing."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Event
          </Button>
        }
      />

      {feedback && (
        <div
          role="alert"
          className={
            feedback.type === "success"
              ? "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              : "rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
          }
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Published Events
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{events.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Registrations
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{registrations.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Checked-In Attendees
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {registrations.filter((r) => Boolean(r.checkedInAt)).length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Gross Ticket Sales
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {formatCurrency(totalTicketSales, currencyCode)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* HID / Barcode Ticket Check-In Scanner Bar */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field label="HID / QR Ticket Check-In Code" htmlFor="evt-scan-code">
              <Input
                id="evt-scan-code"
                value={scanCode}
                onChange={(e) => setScanCode(e.target.value)}
                placeholder="Scan QR or enter EVT-XXXXXXXX ticket code..."
                className="font-mono"
              />
            </Field>
          </div>
          <Button
            disabled={submitting || !scanCode.trim()}
            onClick={() => handleCheckIn({ ticketCode: scanCode })}
          >
            <ScanLine className="h-4 w-4" />
            Verify &amp; Check In
          </Button>
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant={activeTab === "REGISTRATIONS" ? "default" : "outline"}
          onClick={() => setActiveTab("REGISTRATIONS")}
        >
          Registrations ({registrations.length})
        </Button>
        <Button
          size="sm"
          variant={activeTab === "EVENTS" ? "default" : "outline"}
          onClick={() => setActiveTab("EVENTS")}
        >
          Events ({events.length})
        </Button>
      </div>

      {activeTab === "REGISTRATIONS" ? (
        <DataGrid
          columns={regColumns}
          data={registrations}
          loading={loading}
          searchPlaceholder="Search ticket code or attendee..."
          emptyDescription="No event registrations yet."
        />
      ) : (
        <DataGrid
          columns={eventColumns}
          data={events}
          loading={loading}
          searchPlaceholder="Search events..."
          emptyDescription="No events published yet."
        />
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Publish Backstage Event"
        description="Generates a public /p/event registration microsite with atomic capacity enforcement and SAC billing."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Event Title" htmlFor="evt-title" required>
            <Input
              id="evt-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="PrimeCore Annual CFO Summit 2026"
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Public Slug (Optional)" htmlFor="evt-slug">
              <Input
                id="evt-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="cfo-summit-2026"
              />
            </Field>
            <Field label="Starts At" htmlFor="evt-start" required>
              <Input
                id="evt-start"
                type="datetime-local"
                required
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Venue / Address" htmlFor="evt-venue">
            <Input
              id="evt-venue"
              value={venueOrUrl}
              onChange={(e) => setVenueOrUrl(e.target.value)}
              placeholder="Grand Convention Hall, Bengaluru"
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Standard Price (${currencyCode})`} htmlFor="evt-price" required>
              <Input
                id="evt-price"
                type="number"
                step="0.01"
                min="0"
                className="text-right tabular-nums"
                value={ticketPrice}
                onChange={(e) => setTicketPrice(e.target.value)}
              />
            </Field>
            <Field label={`VIP Tier Price (${currencyCode})`} htmlFor="evt-vip">
              <Input
                id="evt-vip"
                type="number"
                step="0.01"
                min="0"
                className="text-right tabular-nums"
                value={vipPrice}
                onChange={(e) => setVipPrice(e.target.value)}
              />
            </Field>
            <Field label="Tax Rate (%)" htmlFor="evt-tax">
              <Input
                id="evt-tax"
                type="number"
                step="0.01"
                min="0"
                max="100"
                className="text-right tabular-nums"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
              />
            </Field>
            <Field label="SAC Code" htmlFor="evt-sac">
              <Select
                id="evt-sac"
                value={hsnSacCode}
                onChange={(e) => setHsnSacCode(e.target.value)}
              >
                <option value="998596">998596 — Event Organization Services</option>
                <option value="9996">9996 — Admission &amp; Recreational Services</option>
              </Select>
            </Field>
          </div>

          <Field label="Max Seat Capacity" htmlFor="evt-cap" required>
            <Input
              id="evt-cap"
              type="number"
              min="1"
              className="text-right tabular-nums"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </Field>

          <Field label="Description" htmlFor="evt-desc">
            <Textarea
              id="evt-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              <Ticket className="h-4 w-4" />
              {submitting ? "Publishing..." : "Publish Event"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
