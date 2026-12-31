"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { Calendar, CheckCircle2, ExternalLink, Lock, PlayCircle, Send, Video } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency, formatDateTimeShort, humanizeEnum } from "@/lib/ui/formatters";
import type { EventPollItem, EventQaItem } from "@/lib/suites/marketing-suite-service";

interface PublicWebinarData {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  startsAt: string;
  venueOrUrl: string | null;
  ticketPrice: string;
  currencyCode: string;
  capacity: number;
  seatsRemaining: number;
  qaItems: EventQaItem[];
  polls: EventPollItem[];
  replayUrl: string | null;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

export default function PublicWebinarPortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [webinar, setWebinar] = useState<PublicWebinarData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [attendeeName, setAttendeeName] = useState("");
  const [attendeeEmail, setAttendeeEmail] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [qaAuthor, setQaAuthor] = useState("");
  const [qaQuestion, setQaQuestion] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passCode, setPassCode] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/event/${encodeURIComponent(slug)}?kind=WEBINAR`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Webinar not available.");
        return;
      }
      setWebinar(data.event);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/event/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedKind: "WEBINAR",
          attendeeName,
          attendeeEmail,
          couponCode: couponCode.trim() || null,
          _hp: honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Registration failed.");
        return;
      }
      setPassCode(data.registration.ticketCode);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAskQa(e: React.FormEvent) {
    e.preventDefault();
    if (!qaAuthor.trim() || !qaQuestion.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/event/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ASK_QA",
          author: qaAuthor,
          question: qaQuestion,
          _hp: honeypot,
        }),
      });
      if (res.ok) {
        setQaQuestion("");
        await load();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVotePoll(pollId: string, optionIndex: number) {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/event/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "VOTE_POLL", pollId, optionIndex }),
      });
      if (res.ok) await load();
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-2xl">
          <CardContent className="space-y-3 p-6">
            <Skeleton className="h-6 w-52" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !webinar) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="py-10 space-y-2">
            <div className="text-base font-semibold">Webinar Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Webinar not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-12">
      <div className="mx-auto max-w-2xl space-y-5">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Live Webinar · {webinar.organizationName}
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{webinar.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Calendar className="h-3.5 w-3.5 text-primary" />
              {formatDateTimeShort(webinar.startsAt)}
            </span>
            <Badge variant="outline" className="tabular-nums">
              {Number(webinar.ticketPrice) > 0
                ? formatCurrency(webinar.ticketPrice, webinar.currencyCode)
                : "Free Session"}
            </Badge>
            <Badge variant={webinar.seatsRemaining > 0 ? "success" : "destructive"}>
              {webinar.seatsRemaining} seats remaining
            </Badge>
          </div>
        </div>

        {webinar.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {webinar.organizationName} is currently{" "}
              {humanizeEnum(webinar.organizationStatus)}.
            </div>
          </div>
        )}

        {webinar.replayUrl && /^https?:\/\//i.test(webinar.replayUrl) && (
          <Card>
            <CardContent className="flex items-center justify-between gap-3 p-4 text-xs">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <PlayCircle className="h-4 w-4 text-primary" />
                On-Demand Session Replay Available
              </div>
              <a
                href={webinar.replayUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                Watch Replay
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </CardContent>
          </Card>
        )}

        {passCode ? (
          <Card>
            <CardContent className="space-y-3 py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-semibold">Seat Reserved</h2>
              <div className="font-mono text-sm font-semibold">{passCode}</div>
              {webinar.venueOrUrl && /^https?:\/\//i.test(webinar.venueOrUrl) && (
                <a
                  href={webinar.venueOrUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <Video className="h-3.5 w-3.5" />
                  Join Live Room
                </a>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            {webinar.description && (
              <CardHeader className="border-b border-border pb-3">
                <CardDescription className="text-xs">{webinar.description}</CardDescription>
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
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Full Name" htmlFor="pw-name" required>
                    <Input
                      id="pw-name"
                      required
                      value={attendeeName}
                      onChange={(e) => setAttendeeName(e.target.value)}
                    />
                  </Field>
                  <Field label="Work Email" htmlFor="pw-email" required>
                    <Input
                      id="pw-email"
                      type="email"
                      required
                      value={attendeeEmail}
                      onChange={(e) => setAttendeeEmail(e.target.value)}
                    />
                  </Field>
                </div>
                {Number(webinar.ticketPrice) > 0 && (
                  <Field label="Promo Code (Optional)" htmlFor="pw-coupon">
                    <Input
                      id="pw-coupon"
                      value={couponCode}
                      onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                      className="font-mono"
                    />
                  </Field>
                )}
                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || webinar.isLocked || webinar.seatsRemaining <= 0}
                >
                  <Video className="h-4 w-4" />
                  {submitting ? "Registering..." : "Register for Webinar"}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Live Polls */}
        {webinar.polls.length > 0 && (
          <Card>
            <CardHeader className="border-b border-border pb-3">
              <CardTitle className="text-sm">Live Audience Polls</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 p-4 text-xs">
              {webinar.polls.map((poll) => (
                <div key={poll.id} className="space-y-2">
                  <div className="font-semibold text-foreground">{poll.question}</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {poll.options.map((opt, idx) => (
                      <Button
                        key={idx}
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={submitting || webinar.isLocked}
                        onClick={() => handleVotePoll(poll.id, idx)}
                        className="justify-between"
                      >
                        <span>{opt.label}</span>
                        <span className="tabular-nums text-muted-foreground">{opt.votes}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Live Q&A */}
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="text-sm">Live Q&amp;A</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 p-4 text-xs">
            <form onSubmit={handleAskQa} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                value={qaAuthor}
                onChange={(e) => setQaAuthor(e.target.value)}
                placeholder="Your name"
                aria-label="Your name"
                disabled={webinar.isLocked}
              />
              <Input
                value={qaQuestion}
                onChange={(e) => setQaQuestion(e.target.value)}
                placeholder="Ask the speakers a question..."
                aria-label="Ask a question"
                disabled={webinar.isLocked}
              />
              <Button type="submit" disabled={submitting || webinar.isLocked}>
                <Send className="h-3.5 w-3.5" />
                Submit Question
              </Button>
            </form>
            {webinar.qaItems.map((qa) => (
              <div key={qa.id} className="rounded-md border border-border bg-muted/30 p-3 space-y-1">
                <div>
                  <strong className="text-foreground">{qa.author}:</strong> {qa.question}
                </div>
                {qa.answer && (
                  <div className="text-emerald-700 dark:text-emerald-400">
                    Host Reply: {qa.answer}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
