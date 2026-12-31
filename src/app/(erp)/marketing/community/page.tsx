"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  EyeOff,
  Lock,
  MessageSquare,
  Pin,
  Plus,
  Users,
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

interface SubscriptionPlanOption {
  id: string;
  code: string;
  name: string;
  price: string;
  currencyCode: string;
}

interface CommunitySpaceRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  visibility: string;
  isActive: boolean;
  subscriptionPlan?: SubscriptionPlanOption | null;
  _count: { posts: number };
}

interface CommunityPostRow {
  id: string;
  authorName: string;
  authorEmail: string | null;
  title: string;
  body: string;
  upvotes: number;
  status: string;
  createdAt: string;
  space: { id: string; slug: string; name: string };
  repliesJson?: Array<{ id: string; author: string; body: string; createdAt: string }>;
}

export default function MarketingCommunityPage() {
  const [spaces, setSpaces] = useState<CommunitySpaceRow[]>([]);
  const [posts, setPosts] = useState<CommunityPostRow[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlanOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Create form
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"PUBLIC" | "MEMBERS_ONLY" | "PAID_TIER">("PUBLIC");
  const [subscriptionPlanId, setSubscriptionPlanId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/community");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load CommunitySpaces." });
        return;
      }
      setSpaces(data.spaces ?? []);
      setPosts(data.posts ?? []);
      setPlans(data.subscriptionPlans ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateSpace(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/community", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          slug: slug.trim() || undefined,
          description: description.trim() || null,
          visibility,
          subscriptionPlanId: subscriptionPlanId || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create community space." });
        return;
      }
      setDrawerOpen(false);
      setName("");
      setSlug("");
      setDescription("");
      setSubscriptionPlanId("");
      setFeedback({ type: "success", text: `Published CommunitySpace at ${data.publicUrl}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleModerate(
    postId: string,
    action: "APPROVE" | "HIDE" | "PIN" | "LOCK" | "REPLY"
  ) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/community", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "MODERATE_POST",
          postId,
          action,
          ...(action === "REPLY" ? { replyText: replyDrafts[postId] ?? "" } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Moderation action failed." });
        return;
      }
      if (action === "REPLY") {
        setReplyDrafts((p) => ({ ...p, [postId]: "" }));
      }
      setFeedback({ type: "success", text: `Applied moderation action (${humanizeEnum(action)}).` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="CommunitySpaces"
        description="Branded /p/community customer forums with pin/lock/hide moderation, staff replies, and optional paid SubscriptionPlan tiers."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Community Space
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
                Active Spaces
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{spaces.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Forum Discussions
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{posts.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Upvotes
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {posts.reduce((acc, p) => acc + p.upvotes, 0)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {spaces.map((sp) => (
            <Card key={sp.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 border-b border-border pb-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Users className="h-4 w-4 text-primary" />
                    {sp.name}
                  </CardTitle>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {humanizeEnum(sp.visibility)} · {sp._count.posts} post(s)
                    {sp.subscriptionPlan
                      ? ` · Paid Tier: ${sp.subscriptionPlan.name} (${formatCurrency(
                          sp.subscriptionPlan.price,
                          sp.subscriptionPlan.currencyCode
                        )})`
                      : ""}
                  </div>
                </div>
                <Link
                  href={`/p/community/${sp.slug}`}
                  target="_blank"
                  className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
                >
                  /p/community/{sp.slug}
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </CardHeader>
              {sp.description && (
                <CardContent className="p-4 text-xs text-muted-foreground">
                  {sp.description}
                </CardContent>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* Moderation Queue */}
      <Card>
        <CardHeader className="border-b border-border pb-3">
          <CardTitle className="text-sm">Forum Moderation &amp; Official Replies</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {posts.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No community posts yet. Share your public /p/community link with members.
            </div>
          ) : (
            posts.map((post) => (
              <div key={post.id} className="space-y-2.5 p-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-foreground">{post.title}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {post.space.name} · By {post.authorName} ·{" "}
                      {formatDateTimeShort(post.createdAt)} ·{" "}
                      <span className="tabular-nums">{post.upvotes} upvotes</span>
                    </div>
                  </div>
                  <Badge variant={statusBadgeVariant(post.status)} dot>
                    {humanizeEnum(post.status)}
                  </Badge>
                </div>
                <p className="whitespace-pre-wrap text-muted-foreground">{post.body}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => handleModerate(post.id, "PIN")}
                  >
                    <Pin className="h-3.5 w-3.5" />
                    {post.status === "PINNED" ? "Unpin" : "Pin"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => handleModerate(post.id, "LOCK")}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {post.status === "LOCKED" ? "Unlock" : "Lock"}
                  </Button>
                  {post.status === "HIDDEN" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={submitting}
                      onClick={() => handleModerate(post.id, "APPROVE")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Restore
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={submitting}
                      onClick={() => handleModerate(post.id, "HIDE")}
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                      Hide
                    </Button>
                  )}
                </div>
                <div className="flex gap-2 pt-1">
                  <Input
                    value={replyDrafts[post.id] ?? ""}
                    onChange={(e) =>
                      setReplyDrafts((p) => ({ ...p, [post.id]: e.target.value }))
                    }
                    placeholder="Post official staff reply..."
                    aria-label="Official staff reply"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting || !(replyDrafts[post.id] ?? "").trim()}
                    onClick={() => handleModerate(post.id, "REPLY")}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Reply
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Community Space"
        description="Launch a branded public or paid-tier customer forum linked to your subscription plans."
      >
        <form onSubmit={handleCreateSpace} className="space-y-4">
          <Field label="Community Name" htmlFor="comm-name" required>
            <Input
              id="comm-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="PrimeCore Customer Guild"
            />
          </Field>
          <Field label="Public Slug (Optional)" htmlFor="comm-slug">
            <Input id="comm-slug" value={slug} onChange={(e) => setSlug(e.target.value)} />
          </Field>
          <Field label="Visibility" htmlFor="comm-vis">
            <Select
              id="comm-vis"
              value={visibility}
              onChange={(e) =>
                setVisibility(e.target.value as "PUBLIC" | "MEMBERS_ONLY" | "PAID_TIER")
              }
            >
              <option value="PUBLIC">Public Forum</option>
              <option value="MEMBERS_ONLY">Members Only</option>
              <option value="PAID_TIER">Paid Subscription Tier</option>
            </Select>
          </Field>
          <Field label="Optional Linked Subscription Plan" htmlFor="comm-plan">
            <Select
              id="comm-plan"
              value={subscriptionPlanId}
              onChange={(e) => setSubscriptionPlanId(e.target.value)}
            >
              <option value="">Free / No plan gate</option>
              {plans.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.name} ({formatCurrency(pl.price, pl.currencyCode)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Description" htmlFor="comm-desc">
            <Textarea
              id="comm-desc"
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
              {submitting ? "Creating..." : "Create Space"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
