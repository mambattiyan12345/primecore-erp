"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import Decimal from "decimal.js";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  ShieldCheck,
  User,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency, formatDateTimeShort, humanizeEnum } from "@/lib/ui/formatters";
import { zonedWallTimeToUtcIso } from "@/lib/ui/timezone";
import { cn } from "@/lib/utils";

interface PublicBookingService {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  durationMinutes: number;
  feeAmount: string;
  currencyCode: string;
  hsnSacCode: string;
  staffName: string;
  timezone: string;
  slots: string[];
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
  busyTimestamps: string[];
}

interface ConfirmedBooking {
  id: string;
  serviceTitle: string;
  customerName: string;
  scheduledAt: string;
  durationMinutes: number;
  icsDownloadUrl: string;
}

export default function PublicBookingPortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [service, setService] = useState<PublicBookingService | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [selectedDate, setSelectedDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [selectedSlot, setSelectedSlot] = useState("11:00");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<ConfirmedBooking | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/book/${encodeURIComponent(slug)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Booking page unavailable.");
        return;
      }
      setService(data.service);
      if (Array.isArray(data.service?.slots) && data.service.slots.length > 0) {
        setSelectedSlot(data.service.slots[0]);
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  function isSlotBusy(dateStr: string, slotTime: string): boolean {
    if (!service) return false;
    const candidateIso = zonedWallTimeToUtcIso(dateStr, slotTime, service.timezone);
    if (!candidateIso) return false;
    const candidateMs = new Date(candidateIso).getTime();
    if (Number.isNaN(candidateMs)) return false;
    const durMs = Math.max(5, service.durationMinutes) * 60_000;
    return service.busyTimestamps.some((iso) => {
      const bStart = new Date(iso).getTime();
      const bEnd = bStart + durMs;
      return candidateMs < bEnd && bStart < candidateMs + durMs;
    });
  }

  async function handleBook(e: React.FormEvent) {
    e.preventDefault();
    if (!service) return;
    setError(null);
    const scheduledIso = zonedWallTimeToUtcIso(selectedDate, selectedSlot, service.timezone);
    if (!scheduledIso) {
      setError("Please select a valid date and time slot.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/book/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          customerEmail,
          customerPhone: customerPhone.trim() || null,
          scheduledAt: scheduledIso,
          notes: notes.trim() || null,
          _hp: honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not confirm appointment.");
        return;
      }
      setConfirmed(data.appointment);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-xl">
          <CardHeader className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-7 w-64" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !service) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">Booking Page Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Service not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-12">
      <div className="mx-auto max-w-xl space-y-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Appointment Scheduling · {service.organizationName}
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{service.title}</h1>
        </div>

        {service.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {service.organizationName} is currently{" "}
              {humanizeEnum(service.organizationStatus)} and cannot accept new bookings.
            </div>
          </div>
        )}

        {confirmed ? (
          <Card>
            <CardContent className="space-y-4 py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-foreground">Appointment Confirmed</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {confirmed.serviceTitle} for {confirmed.customerName}
                </p>
              </div>
              <div className="mx-auto max-w-sm space-y-1.5 rounded-lg border border-border bg-muted/40 p-4 text-left text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Scheduled Time</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatDateTimeShort(confirmed.scheduledAt)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Duration</span>
                  <span className="font-mono tabular-nums">{confirmed.durationMinutes} mins</span>
                </div>
              </div>
              <a
                href={confirmed.icsDownloadUrl}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                <Download className="h-3.5 w-3.5" />
                Download Calendar Invite (.ics)
              </a>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    <Clock className="mr-1 h-3 w-3" />
                    {service.durationMinutes} mins
                  </Badge>
                  <Badge variant="secondary">
                    <User className="mr-1 h-3 w-3" />
                    {service.staffName}
                  </Badge>
                  <Badge variant="outline" className="font-mono">
                    SAC {service.hsnSacCode}
                  </Badge>
                </div>
                <div className="font-mono text-lg font-bold tabular-nums text-foreground">
                  {new Decimal(service.feeAmount || "0").gt(0)
                    ? formatCurrency(service.feeAmount, service.currencyCode)
                    : "Complimentary"}
                </div>
              </div>
              {service.description && (
                <CardDescription className="pt-2 text-xs">{service.description}</CardDescription>
              )}
            </CardHeader>

            <CardContent className="pt-5">
              {error && (
                <div
                  role="alert"
                  className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleBook} className="space-y-4">
                <input
                  type="text"
                  name="website"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="hidden"
                />

                <Field label="Select Date" htmlFor="bk-pub-date" required>
                  <Input
                    id="bk-pub-date"
                    type="date"
                    required
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                  />
                </Field>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-foreground">
                    Select Time Slot ({service.timezone})
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {service.slots.map((slot) => {
                      const busy = isSlotBusy(selectedDate, slot);
                      const active = selectedSlot === slot && !busy;
                      return (
                        <button
                          key={slot}
                          type="button"
                          disabled={busy}
                          onClick={() => setSelectedSlot(slot)}
                          className={cn(
                            "rounded-md border px-3 py-2 font-mono text-xs tabular-nums transition-colors",
                            busy
                              ? "cursor-not-allowed border-border bg-muted text-muted-foreground line-through opacity-60"
                              : active
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-foreground hover:bg-accent"
                          )}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Your Full Name" htmlFor="bk-pub-name" required>
                    <Input
                      id="bk-pub-name"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                  </Field>
                  <Field label="Email Address" htmlFor="bk-pub-email" required>
                    <Input
                      id="bk-pub-email"
                      type="email"
                      required
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                    />
                  </Field>
                </div>

                <Field label="Phone Number (Optional)" htmlFor="bk-pub-phone">
                  <Input
                    id="bk-pub-phone"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                  />
                </Field>

                <Field label="Agenda / Discussion Notes" htmlFor="bk-pub-notes">
                  <Textarea
                    id="bk-pub-notes"
                    rows={3}
                    placeholder="Share topics you would like to cover..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </Field>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || service.isLocked || isSlotBusy(selectedDate, selectedSlot)}
                >
                  <Calendar className="h-4 w-4" />
                  {submitting ? "Confirming Slot..." : "Confirm Appointment"}
                </Button>

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Instant RFC 5545 .ics calendar confirmation · Overlap protected</span>
                </div>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
