"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Globe, MapPin, MessageSquareReply, Plus, Star } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { cn } from "@/lib/utils";

interface DirectoryItem {
  name: string;
  synced: boolean;
  napMatch: boolean;
}

interface ReviewItem {
  id: string;
  author: string;
  rating: number;
  comment: string;
  source: string;
  reply?: string;
  repliedAt?: string;
}

interface ListingAsset {
  id: string;
  slug: string;
  title: string;
  contentJson?: {
    branchName?: string;
    addressLine?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    phone?: string;
    websiteUrl?: string | null;
    hours?: string;
    categories?: string;
    directories?: DirectoryItem[];
    reviews?: ReviewItem[];
  } | null;
  analyticsJson?: { napScore?: string } | null;
}

export default function SalesPublishPage() {
  const [listings, setListings] = useState<ListingAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Branch listing form
  const [branchName, setBranchName] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [city, setCity] = useState("Chennai");
  const [state, setState] = useState("Tamil Nadu");
  const [postalCode, setPostalCode] = useState("600001");
  const [phone, setPhone] = useState("+91 44 4000 1200");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [hours, setHours] = useState("Mon-Sat 09:30-19:00");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/sales-ops?kind=LOCAL_LISTING");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Publish local listings." });
        return;
      }
      setListings(data.assets ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateListing(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "LOCAL_LISTING",
          branchName,
          addressLine,
          city,
          state,
          postalCode,
          phone,
          websiteUrl: websiteUrl.trim() || null,
          hours,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create local branch listing." });
        return;
      }
      setDrawerOpen(false);
      setBranchName("");
      setAddressLine("");
      setFeedback({ type: "success", text: `Published local branch listing "${data.asset.title}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleDirectory(asset: ListingAsset, dirIdx: number) {
    const content = asset.contentJson ?? {};
    const dirs = [...(content.directories ?? [])];
    if (!dirs[dirIdx]) return;
    const nextSynced = !dirs[dirIdx].synced;
    dirs[dirIdx] = { ...dirs[dirIdx], synced: nextSynced, napMatch: nextSynced };

    const res = await fetch("/api/suites/sales-ops", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "WEB_ASSET",
        assetId: asset.id,
        contentJson: { ...content, directories: dirs },
      }),
    });
    if (res.ok) {
      await load();
    } else {
      const d = await res.json().catch(() => ({}));
      setFeedback({ type: "error", text: d.error ?? "Failed to update directory sync status." });
    }
  }

  async function handleAddSampleReview(asset: ListingAsset) {
    setFeedback(null);
    const res = await fetch("/api/suites/sales-ops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "LOCAL_REVIEW_ADD",
        assetId: asset.id,
        author: "Rajeshwari Sundaram",
        rating: 5,
        comment: "Prompt billing, transparent GST documentation, and courteous branch team.",
        source: "Google Business Profile",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ type: "error", text: data.error ?? "Failed to log incoming customer review." });
      return;
    }
    setFeedback({ type: "success", text: "Logged incoming customer review." });
    await load();
  }

  async function handleReplyReview(assetId: string, reviewId: string) {
    const reply = (replyDrafts[reviewId] ?? "").trim();
    if (!reply) return;
    setFeedback(null);
    const res = await fetch("/api/suites/sales-ops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "LOCAL_REVIEW_REPLY",
        assetId,
        reviewId,
        reply,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback({ type: "error", text: data.error ?? "Failed to publish review response." });
      return;
    }
    setReplyDrafts((prev) => ({ ...prev, [reviewId]: "" }));
    setFeedback({ type: "success", text: "Published review response." });
    await load();
  }

  const avgNap = useMemo(() => {
    if (listings.length === 0) return 0;
    const sum = listings.reduce((acc, l) => acc + (Number(l.analyticsJson?.napScore) || 0), 0);
    return Math.round(sum / listings.length);
  }, [listings]);

  const totalReviews = useMemo(
    () => listings.reduce((acc, l) => acc + (l.contentJson?.reviews?.length ?? 0), 0),
    [listings]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Publish — Local Listings, NAP Consistency & Reviews"
        description="Synchronize Name, Address, Phone (NAP) across local directories per branch and manage customer review replies."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add Branch Listing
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Managed Branches</span>
                <MapPin className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {listings.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Average NAP Score</span>
                <Globe className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {avgNap}%
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Tracked Customer Reviews</span>
                <Star className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {totalReviews}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-56 w-full" />
      ) : listings.length === 0 ? (
        <Card>
          <CardContent className="space-y-2 py-10 text-center">
            <div className="text-sm font-semibold">No local branch listings configured</div>
            <p className="text-xs text-muted-foreground">
              Add your business offices or retail branches to track NAP directory consistency and respond to reviews.
            </p>
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Add Branch Listing
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {listings.map((asset) => {
            const c = asset.contentJson ?? {};
            const nap = Number(asset.analyticsJson?.napScore ?? 0);
            const dirs = c.directories ?? [];
            const reviews = c.reviews ?? [];
            return (
              <Card key={asset.id}>
                <CardContent className="space-y-4 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">{asset.title}</span>
                        <Badge variant={nap >= 80 ? "success" : "warning"} className="font-mono tabular-nums">
                          NAP {nap}%
                        </Badge>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {c.addressLine}, {c.city}, {c.state} {c.postalCode} · {c.phone} · {c.hours}
                      </div>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => handleAddSampleReview(asset)}
                    >
                      <Star className="h-3 w-3" />
                      Log Review
                    </Button>
                  </div>

                  {/* Directory Sync Checklist */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {dirs.map((dir, idx) => (
                      <button
                        key={dir.name}
                        type="button"
                        onClick={() => handleToggleDirectory(asset, idx)}
                        className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2 text-left text-xs transition-colors hover:bg-accent"
                      >
                        <span className="font-medium text-foreground">{dir.name}</span>
                        <Badge variant={dir.synced && dir.napMatch ? "success" : "warning"} dot>
                          {dir.synced && dir.napMatch ? "Synced" : "Pending"}
                        </Badge>
                      </button>
                    ))}
                  </div>

                  {/* Reviews & Reply Tracker */}
                  {reviews.length > 0 && (
                    <div className="space-y-2 border-t border-border pt-3">
                      <div className="text-xs font-semibold text-foreground">
                        Customer Reviews ({reviews.length})
                      </div>
                      {reviews.map((rev) => (
                        <div
                          key={rev.id}
                          className="space-y-2 rounded-md border border-border bg-background p-3 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-foreground">
                              {rev.author} · {rev.source}
                            </span>
                            <Badge variant="outline" className="font-mono tabular-nums">
                              {rev.rating} / 5 ★
                            </Badge>
                          </div>
                          <p className="text-muted-foreground">{rev.comment}</p>
                          {rev.reply ? (
                            <div className="flex items-start gap-1.5 rounded bg-emerald-500/10 px-2.5 py-1.5 text-emerald-800 dark:text-emerald-300">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                <strong>Owner Reply:</strong> {rev.reply}
                              </span>
                            </div>
                          ) : (
                            <div className="flex gap-2">
                              <Input
                                aria-label={`Reply to ${rev.author}`}
                                placeholder="Write a polite branch response..."
                                value={replyDrafts[rev.id] ?? ""}
                                onChange={(e) =>
                                  setReplyDrafts((prev) => ({ ...prev, [rev.id]: e.target.value }))
                                }
                              />
                              <Button
                                size="xs"
                                onClick={() => handleReplyReview(asset.id, rev.id)}
                              >
                                <MessageSquareReply className="h-3 w-3" />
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

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Add Local Branch Listing"
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="publish-branch-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Branch"}
            </Button>
          </>
        }
      >
        <form id="publish-branch-form" onSubmit={handleCreateListing} className="space-y-4">
          <Field label="Branch / Outlet Name" htmlFor="pb-name" required>
            <Input
              id="pb-name"
              required
              placeholder="e.g. PrimeCore Chennai Flagship"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
            />
          </Field>
          <Field label="Street Address" htmlFor="pb-addr" required>
            <Textarea
              id="pb-addr"
              rows={2}
              required
              value={addressLine}
              onChange={(e) => setAddressLine(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="City" htmlFor="pb-city" required>
              <Input id="pb-city" required value={city} onChange={(e) => setCity(e.target.value)} />
            </Field>
            <Field label="State" htmlFor="pb-state" required>
              <Input id="pb-state" required value={state} onChange={(e) => setState(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Postal / PIN Code" htmlFor="pb-pin" required>
              <Input id="pb-pin" required value={postalCode} onChange={(e) => setPostalCode(e.target.value)} className="font-mono" />
            </Field>
            <Field label="Branch Phone" htmlFor="pb-phone" required>
              <Input id="pb-phone" required value={phone} onChange={(e) => setPhone(e.target.value)} className="font-mono" />
            </Field>
          </div>
          <Field label="Website URL (Optional)" htmlFor="pb-web">
            <Input id="pb-web" placeholder="https://example.com" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} />
          </Field>
          <Field label="Business Hours" htmlFor="pb-hours">
            <Input id="pb-hours" value={hours} onChange={(e) => setHours(e.target.value)} />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
