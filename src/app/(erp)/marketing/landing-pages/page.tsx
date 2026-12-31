"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Megaphone, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
import type { WebBuilderBlock } from "@/lib/suites/marketing-suite-service";

interface LandingPageRow {
  id: string;
  slug: string;
  title: string;
  status: string;
  isPublished: boolean;
  contentJson?: {
    utmSource?: string | null;
    blocks?: WebBuilderBlock[];
  } | null;
  analyticsJson?: {
    totalClicks?: number;
    leadCount?: number;
  } | null;
}

export default function MarketingLandingPagesPage() {
  const [pages, setPages] = useState<LandingPageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [utmSource, setUtmSource] = useState("google-ads");
  const [headline, setHeadline] = useState("Book Your Free Finance & ERP Assessment");
  const [offerSummary, setOfferSummary] = useState(
    "Get a personalized migration blueprint and GST compliance review within 48 hours."
  );
  const [priceLabel, setPriceLabel] = useState("100% Free Audit");
  const [ctaLabel, setCtaLabel] = useState("Claim Offer");
  const [ctaHref, setCtaHref] = useState("/p/book/consultation");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/web-builders?kind=LANDING_PAGE");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Landing Pages." });
        return;
      }
      setPages(data.assets ?? []);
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
      const blocks: WebBuilderBlock[] = [
        {
          id: "lp_hero",
          type: "HERO",
          eyebrow: "Limited Campaign Offer",
          headline: headline.trim(),
          subheadline: offerSummary.trim() || undefined,
          ctaLabel: ctaLabel.trim(),
          ctaHref: ctaHref.trim() || null,
        },
        {
          id: "lp_pricing",
          type: "PRICING_CTA",
          title: title.trim(),
          priceLabel: priceLabel.trim() || undefined,
          description: offerSummary.trim() || undefined,
          ctaLabel: ctaLabel.trim(),
          ctaHref: ctaHref.trim() || "/p/book/consultation",
        },
        {
          id: "lp_form",
          type: "FORM_LEAD_CAPTURE",
          title: "Reserve Your Spot Now",
          description: "Leads sync directly into CRM with UTM campaign attribution.",
          submitLabel: "Submit Request",
          requireConsent: true,
        },
      ];

      const res = await fetch("/api/suites/web-builders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "LANDING_PAGE",
          title,
          slug: slug.trim() || undefined,
          utmSource: utmSource.trim() || null,
          blocks,
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to publish landing page." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setFeedback({ type: "success", text: `Published landing page at ${data.publicUrl}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/suites/web-builders?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) await load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="LandingPage"
        description="High-converting campaign funnels (/p/lp) with UTM tracking, pricing CTAs, and DPDP-compliant CRM lead capture."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Landing Page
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
                Active Funnels
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{pages.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                CTA Clicks
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {pages.reduce((acc, p) => acc + (p.analyticsJson?.totalClicks ?? 0), 0)}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                CRM Leads Captured
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {pages.reduce((acc, p) => acc + (p.analyticsJson?.leadCount ?? 0), 0)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-44 w-full" />
      ) : pages.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No landing pages published yet. Create one to launch a campaign funnel with UTM
            attribution.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {pages.map((lp) => (
            <Card key={lp.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 border-b border-border pb-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Megaphone className="h-4 w-4 text-primary" />
                    {lp.title}
                  </CardTitle>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    UTM Source:{" "}
                    <span className="font-mono">{lp.contentJson?.utmSource ?? "direct"}</span> ·{" "}
                    {lp.analyticsJson?.leadCount ?? 0} leads · {lp.analyticsJson?.totalClicks ?? 0}{" "}
                    clicks
                  </div>
                </div>
                <Badge variant={statusBadgeVariant(lp.status)} dot>
                  {humanizeEnum(lp.status)}
                </Badge>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2 p-4 text-xs">
                <Link
                  href={`/p/lp/${lp.slug}`}
                  target="_blank"
                  className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
                >
                  /p/lp/{lp.slug}
                  <ExternalLink className="h-3 w-3" />
                </Link>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={submitting}
                  onClick={() => handleDelete(lp.id)}
                  aria-label={`Delete ${lp.title}`}
                >
                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Publish Campaign Landing Page"
        description="Creates a conversion funnel at /p/lp/[slug] with embedded DPDP lead capture."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Funnel Title" htmlFor="lp-title" required>
            <Input
              id="lp-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="FY27 GST Automation Offer"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Public Slug (Optional)" htmlFor="lp-slug">
              <Input id="lp-slug" value={slug} onChange={(e) => setSlug(e.target.value)} />
            </Field>
            <Field label="UTM Source" htmlFor="lp-utm">
              <Input
                id="lp-utm"
                value={utmSource}
                onChange={(e) => setUtmSource(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Hero Headline" htmlFor="lp-head" required>
            <Input
              id="lp-head"
              required
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
            />
          </Field>
          <Field label="Offer Summary" htmlFor="lp-summary">
            <Textarea
              id="lp-summary"
              rows={2}
              value={offerSummary}
              onChange={(e) => setOfferSummary(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Pricing Highlight Label" htmlFor="lp-price">
              <Input
                id="lp-price"
                value={priceLabel}
                onChange={(e) => setPriceLabel(e.target.value)}
              />
            </Field>
            <Field label="CTA Button Label" htmlFor="lp-cta-l">
              <Input
                id="lp-cta-l"
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
              />
            </Field>
          </div>
          <Field label="CTA Safe Target URL (https:// or /path)" htmlFor="lp-cta-h" required>
            <Input
              id="lp-cta-h"
              required
              value={ctaHref}
              onChange={(e) => setCtaHref(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Landing Page"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
