"use client";

import React, { useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  MessageSquareQuote,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { WebBuilderBlock } from "@/lib/suites/marketing-suite-service";

function sanitizeRenderHref(href?: string | null): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (/^\/(?!\/)/.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

interface WebBlockRendererProps {
  blocks: WebBuilderBlock[];
  organizationName: string;
  isLocked?: boolean;
  linkClicks?: Record<string, number>;
  onLinkClick?: (linkId: string, href: string) => void;
  onLeadSubmit?: (payload: {
    name: string;
    email: string;
    phone?: string;
    companyName?: string;
    notes?: string;
    consentGiven: boolean;
    honeypot: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  previewMode?: boolean;
}

/**
 * Pure declarative React JSON-block renderer for Sites, LandingPage, and Linkthread.
 * Zero raw HTML injection, strict URL allowlist on every anchor.
 */
export function WebBlockRenderer({
  blocks,
  organizationName,
  isLocked = false,
  linkClicks = {},
  onLinkClick,
  onLeadSubmit,
  previewMode = false,
}: WebBlockRendererProps) {
  const [leadName, setLeadName] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [leadCompany, setLeadCompany] = useState("");
  const [leadNotes, setLeadNotes] = useState("");
  const [leadConsent, setLeadConsent] = useState(false);
  const [leadHoneypot, setLeadHoneypot] = useState("");
  const [leadSubmitting, setLeadSubmitting] = useState(false);
  const [leadFeedback, setLeadFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  async function handleFormSubmit(e: React.FormEvent, requireConsent: boolean) {
    e.preventDefault();
    if (previewMode || !onLeadSubmit) return;
    if (requireConsent && !leadConsent) {
      setLeadFeedback({ type: "error", text: "Please confirm DPDP Act 2023 consent before submitting." });
      return;
    }
    setLeadSubmitting(true);
    setLeadFeedback(null);
    try {
      const res = await onLeadSubmit({
        name: leadName,
        email: leadEmail,
        phone: leadPhone || undefined,
        companyName: leadCompany || undefined,
        notes: leadNotes || undefined,
        consentGiven: leadConsent,
        honeypot: leadHoneypot,
      });
      if (!res.ok) {
        setLeadFeedback({ type: "error", text: res.error ?? "Submission failed." });
        return;
      }
      setLeadFeedback({
        type: "success",
        text: res.message ?? "Thank you! Your inquiry has been received.",
      });
      setLeadName("");
      setLeadEmail("");
      setLeadPhone("");
      setLeadCompany("");
      setLeadNotes("");
    } finally {
      setLeadSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {blocks.map((block) => {
        if (block.type === "HERO") {
          const safeHref = sanitizeRenderHref(block.ctaHref);
          return (
            <section
              key={block.id}
              className="rounded-lg border border-border bg-card p-6 sm:p-10 text-center space-y-4"
            >
              {block.eyebrow && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 py-1 text-[11px] font-medium text-muted-foreground">
                  <Sparkles className="h-3 w-3 text-primary" />
                  {block.eyebrow}
                </div>
              )}
              <h2 className="mx-auto max-w-2xl text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                {block.headline}
              </h2>
              {block.subheadline && (
                <p className="mx-auto max-w-xl text-sm text-muted-foreground">
                  {block.subheadline}
                </p>
              )}
              {block.ctaLabel && safeHref && (
                <div className="pt-2">
                  <a
                    href={safeHref}
                    target={safeHref.startsWith("http") ? "_blank" : undefined}
                    rel={safeHref.startsWith("http") ? "noopener noreferrer" : undefined}
                    onClick={() => onLinkClick?.(block.id, safeHref)}
                    className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    {block.ctaLabel}
                    <ArrowUpRight className="h-4 w-4" />
                  </a>
                </div>
              )}
            </section>
          );
        }

        if (block.type === "FEATURES") {
          return (
            <section key={block.id} className="space-y-3">
              <h3 className="text-base font-semibold tracking-tight text-foreground">
                {block.title}
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {block.items.map((item, idx) => (
                  <Card key={`${block.id}-${idx}`}>
                    <CardContent className="p-4 space-y-1.5">
                      <div className="text-sm font-semibold text-foreground">{item.title}</div>
                      <p className="text-xs leading-5 text-muted-foreground">{item.description}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          );
        }

        if (block.type === "PRICING_CTA") {
          const safeHref = sanitizeRenderHref(block.ctaHref);
          return (
            <Card key={block.id}>
              <CardContent className="flex flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:items-center">
                <div className="space-y-1">
                  <div className="text-base font-semibold text-foreground">{block.title}</div>
                  {block.priceLabel && (
                    <div className="text-xl font-semibold tracking-tight text-primary tabular-nums">
                      {block.priceLabel}
                    </div>
                  )}
                  {block.description && (
                    <p className="text-xs text-muted-foreground">{block.description}</p>
                  )}
                </div>
                {safeHref && (
                  <a
                    href={safeHref}
                    target={safeHref.startsWith("http") ? "_blank" : undefined}
                    rel={safeHref.startsWith("http") ? "noopener noreferrer" : undefined}
                    onClick={() => onLinkClick?.(block.id, safeHref)}
                    className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    {block.ctaLabel}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </CardContent>
            </Card>
          );
        }

        if (block.type === "FAQ") {
          return (
            <section key={block.id} className="space-y-3">
              <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight text-foreground">
                <HelpCircle className="h-4 w-4 text-primary" />
                {block.title}
              </h3>
              <div className="space-y-2">
                {block.items.map((faq, idx) => (
                  <Card key={`${block.id}-${idx}`}>
                    <CardContent className="p-4 space-y-1">
                      <div className="text-sm font-medium text-foreground">{faq.question}</div>
                      <p className="text-xs leading-5 text-muted-foreground">{faq.answer}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          );
        }

        if (block.type === "TESTIMONIALS") {
          return (
            <section key={block.id} className="space-y-3">
              <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight text-foreground">
                <MessageSquareQuote className="h-4 w-4 text-primary" />
                {block.title}
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {block.items.map((t, idx) => (
                  <Card key={`${block.id}-${idx}`}>
                    <CardContent className="p-4 space-y-2">
                      <p className="text-xs italic leading-5 text-foreground">
                        &ldquo;{t.quote}&rdquo;
                      </p>
                      <div className="text-[11px] font-medium text-muted-foreground">
                        — {t.author}
                        {t.role ? `, ${t.role}` : ""}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          );
        }

        if (block.type === "BIO_LINKS") {
          return (
            <Card key={block.id} className="mx-auto max-w-md">
              <CardContent className="p-6 space-y-4 text-center">
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-foreground">{block.profileName}</h2>
                  {block.bio && <p className="text-xs text-muted-foreground">{block.bio}</p>}
                </div>
                <div className="space-y-2.5 text-left">
                  {block.links.map((lnk) => {
                    const safeHref = sanitizeRenderHref(lnk.url);
                    if (!safeHref) return null;
                    const clickCount = linkClicks[lnk.id] ?? 0;
                    return (
                      <a
                        key={lnk.id}
                        href={safeHref}
                        target={safeHref.startsWith("http") ? "_blank" : undefined}
                        rel={safeHref.startsWith("http") ? "noopener noreferrer" : undefined}
                        onClick={() => onLinkClick?.(lnk.id, safeHref)}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-4 py-3 text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-muted/50"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="truncate">{lnk.label}</span>
                          {lnk.badge && <Badge variant="secondary">{lnk.badge}</Badge>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-xs text-muted-foreground">
                          {previewMode && (
                            <span className="tabular-nums">{clickCount} clicks</span>
                          )}
                          <ArrowUpRight className="h-4 w-4 text-primary" />
                        </div>
                      </a>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          );
        }

        if (block.type === "FORM_LEAD_CAPTURE") {
          return (
            <Card key={block.id}>
              <CardContent className="p-6 space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-foreground">{block.title}</h3>
                  {block.description && (
                    <p className="mt-1 text-xs text-muted-foreground">{block.description}</p>
                  )}
                </div>

                {leadFeedback && (
                  <div
                    role="alert"
                    className={
                      leadFeedback.type === "success"
                        ? "flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
                        : "rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                    }
                  >
                    {leadFeedback.type === "success" && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                    {leadFeedback.text}
                  </div>
                )}

                <form
                  onSubmit={(e) => handleFormSubmit(e, block.requireConsent)}
                  className="space-y-3"
                >
                  <input
                    type="text"
                    name="website"
                    value={leadHoneypot}
                    onChange={(e) => setLeadHoneypot(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    className="hidden"
                  />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Full Name" htmlFor={`lead-name-${block.id}`} required>
                      <Input
                        id={`lead-name-${block.id}`}
                        required
                        value={leadName}
                        onChange={(e) => setLeadName(e.target.value)}
                        placeholder="Your name"
                        disabled={previewMode || isLocked}
                      />
                    </Field>
                    <Field label="Work Email" htmlFor={`lead-email-${block.id}`} required>
                      <Input
                        id={`lead-email-${block.id}`}
                        type="email"
                        required
                        value={leadEmail}
                        onChange={(e) => setLeadEmail(e.target.value)}
                        placeholder="you@company.com"
                        disabled={previewMode || isLocked}
                      />
                    </Field>
                    <Field label="Phone" htmlFor={`lead-phone-${block.id}`}>
                      <Input
                        id={`lead-phone-${block.id}`}
                        value={leadPhone}
                        onChange={(e) => setLeadPhone(e.target.value)}
                        placeholder="+91 ..."
                        disabled={previewMode || isLocked}
                      />
                    </Field>
                    <Field label="Company" htmlFor={`lead-company-${block.id}`}>
                      <Input
                        id={`lead-company-${block.id}`}
                        value={leadCompany}
                        onChange={(e) => setLeadCompany(e.target.value)}
                        placeholder="Company name"
                        disabled={previewMode || isLocked}
                      />
                    </Field>
                  </div>
                  <Field label="Message" htmlFor={`lead-notes-${block.id}`}>
                    <Textarea
                      id={`lead-notes-${block.id}`}
                      rows={2}
                      value={leadNotes}
                      onChange={(e) => setLeadNotes(e.target.value)}
                      placeholder="How can we help?"
                      disabled={previewMode || isLocked}
                    />
                  </Field>
                  {block.requireConsent && (
                    <label className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={leadConsent}
                        onChange={(e) => setLeadConsent(e.target.checked)}
                        required={!previewMode}
                        disabled={previewMode || isLocked}
                        className="mt-0.5"
                      />
                      <span>
                        <ShieldCheck className="mr-1 inline h-3.5 w-3.5 text-primary" />
                        I provide explicit consent under DPDP Act 2023 for {organizationName} to
                        contact me regarding this inquiry.
                      </span>
                    </label>
                  )}
                  <Button
                    type="submit"
                    disabled={previewMode || isLocked || leadSubmitting}
                    className="w-full sm:w-auto"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {leadSubmitting
                      ? "Submitting..."
                      : block.submitLabel || "Submit Inquiry"}
                  </Button>
                </form>
              </CardContent>
            </Card>
          );
        }

        return null;
      })}
    </div>
  );
}
