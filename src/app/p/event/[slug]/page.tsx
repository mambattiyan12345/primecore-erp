"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { Calendar, CheckCircle2, Lock, MapPin, Ticket } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { QrMatrixSvg } from "@/components/suites/QrMatrixSvg";
import { formatCurrency, formatDateTimeShort, humanizeEnum } from "@/lib/ui/formatters";
import type { EventTicketTier } from "@/lib/suites/marketing-suite-service";

interface PublicEventData {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  startsAt: string;
  venueOrUrl: string | null;
  ticketPrice: string;
  currencyCode: string;
  taxRatePct: string;
  hsnSacCode: string;
  capacity: number;
  seatsRemaining: number;
  ticketTiers: EventTicketTier[];
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

export default function PublicEventPortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [event, setEvent] = useState<PublicEventData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [attendeeName, setAttendeeName] = useState("");
  const [attendeeEmail, setAttendeeEmail] = useState("");
  const [attendeePhone, setAttendeePhone] = useState("");
  const [tierId, setTierId] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{
    ticketCode: string;
    amountPaid: string;
    couponCode: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/event/${encodeURIComponent(slug)}?kind=EVENT`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Event not available.");
        return;
      }
      setEvent(data.event);
      if (data.event?.ticketTiers?.length > 0) {
        setTierId(data.event.ticketTiers[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (!event) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/event/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedKind: "EVENT",
          attendeeName,
          attendeeEmail,
          attendeePhone: attendeePhone || null,
          tierId: tierId || null,
          couponCode: couponCode.trim() || null,
          _hp: honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Registration failed.");
        return;
      }
      setConfirmed({
        ticketCode: data.registration.ticketCode,
        amountPaid: data.registration.amountPaid,
        couponCode: data.registration.couponCode,
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-xl">
          <CardContent className="space-y-3 p-6">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !event) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="py-10 space-y-2">
            <div className="text-base font-semibold text-foreground">Event Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Event not found."}</p>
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
            Event Registration · {event.organizationName}
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{event.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Calendar className="h-3.5 w-3.5 text-primary" />
              {formatDateTimeShort(event.startsAt)}
            </span>
            {event.venueOrUrl && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-primary" />
                {event.venueOrUrl}
              </span>
            )}
            <Badge variant={event.seatsRemaining > 0 ? "success" : "destructive"}>
              {event.seatsRemaining} / {event.capacity} seats left
            </Badge>
          </div>
        </div>

        {event.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {event.organizationName} is currently{" "}
              {humanizeEnum(event.organizationStatus)} and cannot accept new registrations.
            </div>
          </div>
        )}

        {confirmed ? (
          <Card>
            <CardContent className="flex flex-col items-center space-y-4 py-8 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-foreground">Registration Confirmed</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Save your ISO/IEC 18004 QR pass below for instant venue check-in.
                </p>
              </div>
              <QrMatrixSvg
                value={`PRIMECORE-TICKET|${confirmed.ticketCode}|${event.slug}`}
                label={`Event ticket QR ${confirmed.ticketCode}`}
              />
              <div className="font-mono text-sm font-semibold">{confirmed.ticketCode}</div>
              <div className="text-xs text-muted-foreground tabular-nums">
                Ticket Amount: {formatCurrency(confirmed.amountPaid, event.currencyCode)}
                {confirmed.couponCode ? ` (Promo ${confirmed.couponCode} applied)` : ""}
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card>
            {event.description && (
              <CardHeader className="border-b border-border pb-4">
                <CardDescription className="text-xs">{event.description}</CardDescription>
              </CardHeader>
            )}
            <CardContent className="pt-5">
              {error && (
                <div
                  role="alert"
                  className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleRegister} className="space-y-4">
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

                {event.ticketTiers.length > 0 && (
                  <Field label="Ticket Tier" htmlFor="pe-tier">
                    <Select
                      id="pe-tier"
                      value={tierId}
                      onChange={(e) => setTierId(e.target.value)}
                    >
                      {event.ticketTiers.map((tier) => (
                        <option key={tier.id} value={tier.id}>
                          {tier.name} — {formatCurrency(tier.price, event.currencyCode)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}

                <Field label="Full Name" htmlFor="pe-name" required>
                  <Input
                    id="pe-name"
                    required
                    value={attendeeName}
                    onChange={(e) => setAttendeeName(e.target.value)}
                    placeholder="Your full name"
                  />
                </Field>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Email Address" htmlFor="pe-email" required>
                    <Input
                      id="pe-email"
                      type="email"
                      required
                      value={attendeeEmail}
                      onChange={(e) => setAttendeeEmail(e.target.value)}
                      placeholder="you@company.com"
                    />
                  </Field>
                  <Field label="Phone (Optional)" htmlFor="pe-phone">
                    <Input
                      id="pe-phone"
                      value={attendeePhone}
                      onChange={(e) => setAttendeePhone(e.target.value)}
                      placeholder="+91 ..."
                    />
                  </Field>
                </div>

                <Field label="Promo / Coupon Code (Optional)" htmlFor="pe-coupon">
                  <Input
                    id="pe-coupon"
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    placeholder="SAVE10"
                    className="font-mono"
                  />
                </Field>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || event.isLocked || event.seatsRemaining <= 0}
                >
                  <Ticket className="h-4 w-4" />
                  {event.seatsRemaining <= 0
                    ? "Sold Out"
                    : submitting
                    ? "Booking Seat..."
                    : "Confirm Event Registration"}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
