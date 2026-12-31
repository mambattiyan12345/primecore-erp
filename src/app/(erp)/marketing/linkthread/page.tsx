"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Link2, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
import type { WebBuilderBlock } from "@/lib/suites/marketing-suite-service";

interface LinkthreadRow {
  id: string;
  slug: string;
  title: string;
  status: string;
  contentJson?: {
    blocks?: WebBuilderBlock[];
  } | null;
  analyticsJson?: {
    totalClicks?: number;
    linkClicks?: Record<string, number>;
  } | null;
}

interface BioLinkDraft {
  id: string;
  label: string;
  url: string;
  badge?: string;
}

export default function MarketingLinkthreadPage() {
  const [hubs, setHubs] = useState<LinkthreadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [bio, setBio] = useState("Official links for storefront, checkout, bookings & events.");
  const [links, setLinks] = useState<BioLinkDraft[]>([
    { id: "lnk_store", label: "Shop Online Storefront", url: "/p/store/demo", badge: "Store" },
    { id: "lnk_book", label: "Book a Consultation", url: "/p/book/consultation", badge: "Calendar" },
  ]);
  const [newLabel, setNewLabel] = useState("");
  const [newUrl, setNewUrl] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/web-builders?kind=LINKTHREAD");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Linkthread hubs." });
        return;
      }
      setHubs(data.assets ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function addLink() {
    if (!newLabel.trim() || !newUrl.trim()) return;
    setLinks((prev) => [
      ...prev,
      { id: `lnk_${Date.now()}`, label: newLabel.trim(), url: newUrl.trim() },
    ]);
    setNewLabel("");
    setNewUrl("");
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const blocks: WebBuilderBlock[] = [
        {
          id: "bio_main",
          type: "BIO_LINKS",
          profileName: title.trim(),
          bio: bio.trim() || undefined,
          links,
        },
      ];
      const res = await fetch("/api/suites/web-builders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "LINKTHREAD",
          title,
          slug: slug.trim() || undefined,
          blocks,
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create Linkthread hub." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setFeedback({ type: "success", text: `Published Linkthread bio hub at ${data.publicUrl}.` });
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
        title="Linkthread"
        description="Mobile-first /p/link social bio hubs with per-link click counters and storefront/checkout shortcuts."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Bio Hub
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
        <KpiSkeletonGrid count={2} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Published Bio Hubs
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{hubs.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Tracked Bio Clicks
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {hubs.reduce((acc, h) => acc + (h.analyticsJson?.totalClicks ?? 0), 0)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-40 w-full" />
      ) : hubs.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No Linkthread bio hubs created yet. Build a mobile-first link hub to connect with your
            Social posts.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {hubs.map((hub) => {
            const bioBlock = hub.contentJson?.blocks?.find((b) => b.type === "BIO_LINKS");
            const bioLinks = bioBlock && bioBlock.type === "BIO_LINKS" ? bioBlock.links : [];
            const clickMap = hub.analyticsJson?.linkClicks ?? {};
            return (
              <Card key={hub.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Link2 className="h-4 w-4 text-primary" />
                      {hub.title}
                    </CardTitle>
                    <Link
                      href={`/p/link/${hub.slug}`}
                      target="_blank"
                      className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
                    >
                      /p/link/{hub.slug}
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={statusBadgeVariant(hub.status)} dot>
                      {humanizeEnum(hub.status)}
                    </Badge>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={submitting}
                      onClick={() => handleDelete(hub.id)}
                      aria-label={`Delete ${hub.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-4 space-y-2 text-xs">
                  {bioLinks.map((lnk) => (
                    <div
                      key={lnk.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{lnk.label}</div>
                        <div className="truncate font-mono text-[10px] text-muted-foreground">
                          {lnk.url}
                        </div>
                      </div>
                      <Badge variant="outline" className="tabular-nums shrink-0">
                        {clickMap[lnk.id] ?? 0} clicks
                      </Badge>
                    </div>
                  ))}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Linkthread Bio Hub"
        description="Safe internal (/p/...) or HTTPS external URLs only — zero raw HTML."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Profile / Brand Name" htmlFor="lt-title" required>
            <Input
              id="lt-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="@PrimeCoreOfficial"
            />
          </Field>
          <Field label="Public Slug (Optional)" htmlFor="lt-slug">
            <Input id="lt-slug" value={slug} onChange={(e) => setSlug(e.target.value)} />
          </Field>
          <Field label="Bio Tagline" htmlFor="lt-bio">
            <Textarea id="lt-bio" rows={2} value={bio} onChange={(e) => setBio(e.target.value)} />
          </Field>

          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="text-xs font-semibold text-foreground">
              Destination Links ({links.length})
            </div>
            {links.map((l) => (
              <div
                key={l.id}
                className="flex items-center justify-between gap-2 rounded border border-border bg-muted/30 px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{l.label}</div>
                  <div className="truncate font-mono text-[10px] text-muted-foreground">{l.url}</div>
                </div>
                {links.length > 1 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setLinks((p) => p.filter((x) => x.id !== l.id))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ))}
            <div className="space-y-2 pt-2">
              <Input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Link button label..."
                aria-label="Link label"
              />
              <div className="flex gap-2">
                <Input
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://... or /p/pay/..."
                  aria-label="Link destination URL"
                />
                <Button type="button" size="sm" variant="outline" onClick={addLink}>
                  Add
                </Button>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Linkthread"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
