"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  Video,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import {
  formatCurrency,
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import type { EventPollItem, EventQaItem } from "@/lib/suites/marketing-suite-service";

interface WebinarRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  startsAt: string;
  venueOrUrl: string | null;
  ticketPrice: string;
  currencyCode: string;
  hsnSacCode: string;
  capacity: number;
  agendaJson?: {
    replayUrl?: string | null;
    qaItems?: EventQaItem[];
    polls?: EventPollItem[];
  } | null;
  _count: { registrations: number };
}

interface WebinarRegRow {
  id: string;
  ticketCode: string;
  attendeeName: string;
  attendeeEmail: string;
  amountPaid: string;
  status: string;
  checkedInAt: string | null;
  event: { id: string; title: string; currencyCode: string; hsnSacCode: string };
  salesInvoice?: { id: string; invoiceNumber: string } | null;
}

export default function MarketingWebinarsPage() {
  const [webinars, setWebinars] = useState<WebinarRow[]>([]);
  const [registrations, setRegistrations] = useState<WebinarRegRow[]>([]);
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [replayDrafts, setReplayDrafts] = useState<Record<string, string>>({});
  const [pollDrafts, setPollDrafts] = useState<Record<string, string>>({});
  const [qaReplyDrafts, setQaReplyDrafts] = useState<Record<string, string>>({});

  // Create form
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [startsAt, setStartsAt] = useState(() => new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16));
  const [joinUrl, setJoinUrl] = useState("https://meet.example.com/primecore-live");
  const [ticketPrice, setTicketPrice] = useState("0");
  const [hsnSacCode, setHsnSacCode] = useState("9996");
  const [capacity, setCapacity] = useState("250");
  const [description, setDescription] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/events?kind=WEBINAR");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Webinars." });
        return;
      }
      setWebinars(data.events ?? []);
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
      const res = await fetch("/api/suites/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "WEBINAR",
          title,
          slug: slug.trim() || undefined,
          description: description.trim() || null,
          startsAt: new Date(startsAt).toISOString(),
          venueOrUrl: joinUrl.trim() || null,
          ticketPrice,
          currencyCode,
          hsnSacCode,
          capacity: Number(capacity) || 200,
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create webinar." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setDescription("");
      setFeedback({ type: "success", text: `Published webinar portal at ${data.publicUrl}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveReplay(webinarId: string) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: webinarId,
          replayUrl: replayDrafts[webinarId]?.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to save replay URL." });
        return;
      }
      setFeedback({ type: "success", text: "Updated webinar replay URL." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddPoll(webinarId: string) {
    const question = (pollDrafts[webinarId] ?? "").trim();
    if (!question) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: webinarId,
          addPoll: {
            question,
            options: ["Yes — High Priority", "Evaluating Soon", "Not Right Now"],
          },
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setFeedback({ type: "error", text: data.error ?? "Failed to create poll." });
        return;
      }
      setPollDrafts((p) => ({ ...p, [webinarId]: "" }));
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAnswerQa(webinarId: string, qaId: string) {
    const answer = (qaReplyDrafts[qaId] ?? "").trim();
    if (!answer) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: webinarId, answerQa: { qaId, answer } }),
      });
      if (res.ok) {
        setQaReplyDrafts((prev) => ({ ...prev, [qaId]: "" }));
        await load();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCheckIn(regId: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "CHECK_IN", registrationId: regId }),
      });
      if (res.ok) await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBill(reg: WebinarRegRow) {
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
        setFeedback({ type: "error", text: data.error ?? "Billing failed." });
        return;
      }
      setFeedback({ type: "success", text: `Posted Invoice ${data.invoice.invoiceNumber}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webinar"
        description="Live webinar sessions with public /p/webinar registration, interactive Q&A, audience polls, replay links, and attendance tracking."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            Schedule Webinar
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Webinars Scheduled
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{webinars.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Registrants
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{registrations.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Attended Live
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {registrations.filter((r) => Boolean(r.checkedInAt)).length}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-48 w-full" />
      ) : webinars.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No webinars scheduled yet. Click &ldquo;Schedule Webinar&rdquo; to publish a live
            session.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {webinars.map((w) => {
            const qaItems = w.agendaJson?.qaItems ?? [];
            const polls = w.agendaJson?.polls ?? [];
            return (
              <Card key={w.id}>
                <CardHeader className="border-b border-border pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <Video className="h-4 w-4 text-primary" />
                        {w.title}
                      </CardTitle>
                      <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                        {formatDateTimeShort(w.startsAt)} · {w._count.registrations} / {w.capacity}{" "}
                        seats ·{" "}
                        {Number(w.ticketPrice) > 0
                          ? formatCurrency(w.ticketPrice, w.currencyCode)
                          : "Free"}
                      </div>
                    </div>
                    <Link
                      href={`/p/webinar/${w.slug}`}
                      target="_blank"
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      Public Link
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                </CardHeader>
                <CardContent className="p-4 space-y-4 text-xs">
                  {/* Replay URL */}
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1 font-medium text-foreground">
                      <PlayCircle className="h-3.5 w-3.5 text-primary" />
                      On-Demand Replay URL (HTTPS)
                    </div>
                    <div className="flex gap-2">
                      <Input
                        type="url"
                        value={replayDrafts[w.id] ?? w.agendaJson?.replayUrl ?? ""}
                        onChange={(e) =>
                          setReplayDrafts((p) => ({ ...p, [w.id]: e.target.value }))
                        }
                        placeholder="https://videos.example.com/replay"
                        aria-label="Replay URL"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={submitting}
                        onClick={() => handleSaveReplay(w.id)}
                      >
                        Save
                      </Button>
                    </div>
                  </div>

                  {/* Live Polls */}
                  <div className="space-y-2 border-t border-border pt-3">
                    <div className="font-medium text-foreground">Live Polls ({polls.length})</div>
                    <div className="flex gap-2">
                      <Input
                        value={pollDrafts[w.id] ?? ""}
                        onChange={(e) => setPollDrafts((p) => ({ ...p, [w.id]: e.target.value }))}
                        placeholder="Launch new audience poll question..."
                        aria-label="New poll question"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={submitting || !(pollDrafts[w.id] ?? "").trim()}
                        onClick={() => handleAddPoll(w.id)}
                      >
                        Add Poll
                      </Button>
                    </div>
                    {polls.map((poll) => (
                      <div key={poll.id} className="rounded-md border border-border bg-muted/40 p-2.5">
                        <div className="font-medium text-foreground">{poll.question}</div>
                        <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                          {poll.options.map((opt, idx) => (
                            <span key={idx} className="tabular-nums">
                              {opt.label}: <strong>{opt.votes}</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Q&A Feed */}
                  {qaItems.length > 0 && (
                    <div className="space-y-2 border-t border-border pt-3">
                      <div className="flex items-center gap-1 font-medium text-foreground">
                        <HelpCircle className="h-3.5 w-3.5 text-primary" />
                        Attendee Q&amp;A ({qaItems.length})
                      </div>
                      {qaItems.slice(0, 3).map((qa) => (
                        <div key={qa.id} className="rounded-md border border-border p-2.5 space-y-1.5">
                          <div>
                            <strong className="text-foreground">{qa.author}:</strong> {qa.question}
                          </div>
                          {qa.answer ? (
                            <div className="text-emerald-700 dark:text-emerald-400">
                              Answer: {qa.answer}
                            </div>
                          ) : (
                            <div className="flex gap-2">
                              <Input
                                value={qaReplyDrafts[qa.id] ?? ""}
                                onChange={(e) =>
                                  setQaReplyDrafts((p) => ({ ...p, [qa.id]: e.target.value }))
                                }
                                placeholder="Write host answer..."
                                aria-label="Host answer"
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleAnswerQa(w.id, qa.id)}
                              >
                                Reply
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Registrant roster */}
      {registrations.length > 0 && (
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="text-sm">Webinar Registrants ({registrations.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Pass Code</th>
                    <th className="px-4 py-2.5">Attendee</th>
                    <th className="px-4 py-2.5">Webinar</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {registrations.map((reg) => (
                    <tr key={reg.id}>
                      <td className="px-4 py-2.5 font-mono">{reg.ticketCode}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-foreground">{reg.attendeeName}</div>
                        <div className="text-[11px] text-muted-foreground">{reg.attendeeEmail}</div>
                      </td>
                      <td className="px-4 py-2.5">{reg.event.title}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={statusBadgeVariant(reg.status)} dot>
                          {humanizeEnum(reg.status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {formatCurrency(reg.amountPaid, reg.event.currencyCode)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {!reg.checkedInAt && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleCheckIn(reg.id)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Mark Attended
                            </Button>
                          )}
                          {!reg.salesInvoice && Number(reg.amountPaid) > 0 && (
                            <Button size="sm" variant="outline" onClick={() => handleBill(reg)}>
                              <Receipt className="h-3.5 w-3.5" />
                              Bill
                            </Button>
                          )}
                          <Link
                            href={`/print/ticket/${reg.id}`}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-muted"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            Pass
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Schedule Live Webinar"
        description="Creates a public /p/webinar registration page with Q&A, live polls, and replay link."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Webinar Title" htmlFor="web-title" required>
            <Input
              id="web-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="FY 2026-27 GST & Ind AS Masterclass"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Public Slug (Optional)" htmlFor="web-slug">
              <Input id="web-slug" value={slug} onChange={(e) => setSlug(e.target.value)} />
            </Field>
            <Field label="Starts At" htmlFor="web-start" required>
              <Input
                id="web-start"
                type="datetime-local"
                required
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Live Stream / Join URL (HTTPS)" htmlFor="web-url" required>
            <Input
              id="web-url"
              type="url"
              required
              value={joinUrl}
              onChange={(e) => setJoinUrl(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={`Fee (${currencyCode}, 0 = Free)`} htmlFor="web-fee">
              <Input
                id="web-fee"
                type="number"
                step="0.01"
                min="0"
                className="text-right tabular-nums"
                value={ticketPrice}
                onChange={(e) => setTicketPrice(e.target.value)}
              />
            </Field>
            <Field label="Max Attendees" htmlFor="web-cap" required>
              <Input
                id="web-cap"
                type="number"
                min="1"
                className="text-right tabular-nums"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            </Field>
          </div>
          <Field label="SAC Code" htmlFor="web-sac">
            <Select id="web-sac" value={hsnSacCode} onChange={(e) => setHsnSacCode(e.target.value)}>
              <option value="9996">9996 — Live Session / Webinar</option>
              <option value="998596">998596 — Event Organization</option>
            </Select>
          </Field>
          <Field label="Session Overview" htmlFor="web-desc">
            <Textarea
              id="web-desc"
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
              {submitting ? "Publishing..." : "Publish Webinar"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
