"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Eye, Globe, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { WebBlockRenderer } from "@/components/suites/WebBlockRenderer";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
import type { WebBuilderBlock } from "@/lib/suites/marketing-suite-service";

interface WebAssetRow {
  id: string;
  kind: string;
  slug: string;
  title: string;
  status: string;
  isPublished: boolean;
  contentJson?: {
    seoDescription?: string;
    blocks?: WebBuilderBlock[];
  } | null;
  analyticsJson?: {
    totalClicks?: number;
    leadCount?: number;
  } | null;
}

export default function MarketingSitesPage() {
  const [sites, setSites] = useState<WebAssetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [previewSite, setPreviewSite] = useState<WebAssetRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Builder state (declarative JSON blocks — zero raw HTML)
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [seoDescription, setSeoDescription] = useState("");
  const [heroHeadline, setHeroHeadline] = useState("Modern Operations Powered by PrimeCore");
  const [heroSubheadline, setHeroSubheadline] = useState(
    "Unified accounting, commerce, CRM, and customer portals in one workspace."
  );
  const [ctaLabel, setCtaLabel] = useState("Explore Storefront");
  const [ctaHref, setCtaHref] = useState("/p/store/demo");
  const [includeFaq, setIncludeFaq] = useState(true);
  const [includeLeadForm, setIncludeLeadForm] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/web-builders?kind=SITE");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Sites." });
        return;
      }
      setSites(data.assets ?? []);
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
          id: "blk_hero",
          type: "HERO",
          eyebrow: title.trim(),
          headline: heroHeadline.trim(),
          subheadline: heroSubheadline.trim() || undefined,
          ctaLabel: ctaLabel.trim() || undefined,
          ctaHref: ctaHref.trim() || null,
        },
        {
          id: "blk_features",
          type: "FEATURES",
          title: "Why Customers Choose Us",
          items: [
            { title: "Fast Onboarding", description: "Launch in minutes with zero configuration friction." },
            { title: "Compliance Ready", description: "Audit-ready invoicing and DPDP Act 2023 privacy." },
            { title: "24/7 Self-Service", description: "Live order tracking, billing, and direct support." },
          ],
        },
        {
          id: "blk_testimonials",
          type: "TESTIMONIALS",
          title: "Customer Stories",
          items: [
            {
              quote: "Consolidated our billing, storefront, and customer engagement in one week.",
              author: "Ananya Verma",
              role: "Operations Director",
            },
          ],
        },
      ];

      if (includeFaq) {
        blocks.push({
          id: "blk_faq",
          type: "FAQ",
          title: "Frequently Asked Questions",
          items: [
            {
              question: "How quickly can we get started?",
              answer: "Submit an inquiry below and our onboarding team will respond within 1 business day.",
            },
          ],
        });
      }

      if (includeLeadForm) {
        blocks.push({
          id: "blk_form",
          type: "FORM_LEAD_CAPTURE",
          title: "Request a Personalized Walkthrough",
          description: "Leave your details and our team will connect directly inside CRM.",
          submitLabel: "Send Inquiry",
          requireConsent: true,
        });
      }

      const res = await fetch("/api/suites/web-builders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SITE",
          title,
          slug: slug.trim() || undefined,
          seoDescription: seoDescription.trim() || null,
          blocks,
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to publish website." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setSeoDescription("");
      setFeedback({ type: "success", text: `Published XSS-safe site at ${data.publicUrl}.` });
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
      if (res.ok) {
        if (previewSite?.id === id) setPreviewSite(null);
        await load();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sites"
        description="Declarative XSS-safe JSON block website builder with live /p/site publishing and CRM lead capture."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Website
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
                Published Sites
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {sites.filter((s) => s.isPublished).length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                CTA Clicks
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {sites.reduce((acc, s) => acc + (s.analyticsJson?.totalClicks ?? 0), 0)}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Leads Captured
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {sites.reduce((acc, s) => acc + (s.analyticsJson?.leadCount ?? 0), 0)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-44 w-full" />
      ) : sites.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No websites published yet. Click &ldquo;New Website&rdquo; to compose declarative Hero,
            Features, FAQ, and Lead Capture blocks.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {sites.map((site) => (
            <Card key={site.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 border-b border-border pb-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Globe className="h-4 w-4 text-primary" />
                    {site.title}
                  </CardTitle>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {(site.contentJson?.blocks ?? []).length} declarative blocks ·{" "}
                    {site.analyticsJson?.leadCount ?? 0} leads ·{" "}
                    {site.analyticsJson?.totalClicks ?? 0} clicks
                  </div>
                </div>
                <Badge variant={statusBadgeVariant(site.status)} dot>
                  {humanizeEnum(site.status)}
                </Badge>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4 text-xs">
                <Link
                  href={`/p/site/${site.slug}`}
                  target="_blank"
                  className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
                >
                  /p/site/{site.slug}
                  <ExternalLink className="h-3 w-3" />
                </Link>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setPreviewSite(site)}>
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => handleDelete(site.id)}
                    aria-label={`Delete ${site.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {previewSite && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between border-b border-border pb-3">
            <CardTitle className="text-sm">Live Block Preview: {previewSite.title}</CardTitle>
            <Button size="sm" variant="outline" onClick={() => setPreviewSite(null)}>
              Close Preview
            </Button>
          </CardHeader>
          <CardContent className="p-6">
            <WebBlockRenderer
              blocks={previewSite.contentJson?.blocks ?? []}
              organizationName={previewSite.title}
              previewMode
            />
          </CardContent>
        </Card>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Build & Publish Website"
        description="Strictly validated declarative blocks (Hero, Features, Testimonials, FAQ, Lead Capture) — zero raw HTML."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Site Title" htmlFor="site-title" required>
            <Input
              id="site-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Acme Corporate Website"
            />
          </Field>
          <Field label="Public Slug (Optional)" htmlFor="site-slug">
            <Input
              id="site-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="acme-home"
            />
          </Field>
          <Field label="Hero Headline" htmlFor="site-headline" required>
            <Input
              id="site-headline"
              required
              value={heroHeadline}
              onChange={(e) => setHeroHeadline(e.target.value)}
            />
          </Field>
          <Field label="Hero Subheadline" htmlFor="site-sub">
            <Textarea
              id="site-sub"
              rows={2}
              value={heroSubheadline}
              onChange={(e) => setHeroSubheadline(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="CTA Button Label" htmlFor="site-cta-lbl">
              <Input
                id="site-cta-lbl"
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
              />
            </Field>
            <Field label="CTA Safe URL (https:// or /path)" htmlFor="site-cta-href">
              <Input
                id="site-cta-href"
                value={ctaHref}
                onChange={(e) => setCtaHref(e.target.value)}
              />
            </Field>
          </div>
          <Field label="SEO Meta Description" htmlFor="site-seo">
            <Input
              id="site-seo"
              value={seoDescription}
              onChange={(e) => setSeoDescription(e.target.value)}
            />
          </Field>
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeFaq}
                onChange={(e) => setIncludeFaq(e.target.checked)}
              />
              Include FAQ block
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeLeadForm}
                onChange={(e) => setIncludeLeadForm(e.target.checked)}
              />
              Include DPDP-compliant Lead Capture Form block
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Website"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
