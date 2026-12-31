"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MessageSquare, Plus, Send, Share2, Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import {
  formatDateTimeShort,
  formatPercent,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import type { SocialChannel, SocialStatus } from "@/lib/suites/marketing-suite-service";

interface SocialPostRow {
  id: string;
  channel: SocialChannel;
  content: string;
  mediaUrl: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  status: SocialStatus;
  metricsJson?: {
    impressions?: number;
    likes?: number;
    comments?: number;
    shares?: number;
    clicks?: number;
    engagementRatePct?: string;
    linkthreadSlug?: string | null;
    replies?: Array<{ id: string; author: string; message: string; repliedAt: string }>;
  } | null;
}

interface LinkthreadOption {
  id: string;
  slug: string;
  title: string;
}

const NEXT_STATUS_ACTION: Partial<Record<SocialStatus, { next: SocialStatus; label: string }>> = {
  DRAFT: { next: "IN_REVIEW", label: "Submit for Review" },
  IN_REVIEW: { next: "APPROVED", label: "Approve Post" },
  APPROVED: { next: "SCHEDULED", label: "Schedule" },
  SCHEDULED: { next: "PUBLISHED", label: "Publish Now" },
};

export default function MarketingSocialPage() {
  const [posts, setPosts] = useState<SocialPostRow[]>([]);
  const [linkthreads, setLinkthreads] = useState<LinkthreadOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [channelFilter, setChannelFilter] = useState<string>("ALL");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Create form
  const [channel, setChannel] = useState<SocialChannel>("LINKEDIN");
  const [content, setContent] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [linkthreadSlug, setLinkthreadSlug] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/social");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Social calendar." });
        return;
      }
      setPosts(data.posts ?? []);
      setLinkthreads(data.linkthreads ?? []);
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
      const res = await fetch("/api/suites/social", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          content,
          mediaUrl: mediaUrl.trim() || null,
          linkthreadSlug: linkthreadSlug || null,
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create social post." });
        return;
      }
      setDrawerOpen(false);
      setContent("");
      setMediaUrl("");
      setLinkthreadSlug("");
      setScheduledAt("");
      setFeedback({ type: "success", text: `Drafted ${channel} post in content calendar.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTransition(postId: string, nextStatus: SocialStatus) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/social", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "TRANSITION", postId, nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Workflow transition failed." });
        return;
      }
      setFeedback({ type: "success", text: `Post moved to ${humanizeEnum(nextStatus)}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogReplyOrMetric(post: SocialPostRow, bumpMetrics = false) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const prev = post.metricsJson ?? {};
      const payload = bumpMetrics
        ? {
            kind: "METRICS_OR_REPLY",
            postId: post.id,
            impressions: (prev.impressions ?? 0) + 250,
            likes: (prev.likes ?? 0) + 18,
            comments: (prev.comments ?? 0) + 3,
            shares: (prev.shares ?? 0) + 5,
            clicks: (prev.clicks ?? 0) + 12,
          }
        : {
            kind: "METRICS_OR_REPLY",
            postId: post.id,
            replyMessage: replyDrafts[post.id] ?? "",
          };
      const res = await fetch("/api/suites/social", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to update post." });
        return;
      }
      if (!bumpMetrics) {
        setReplyDrafts((dPrev) => ({ ...dPrev, [post.id]: "" }));
      }
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(postId: string) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/suites/social?id=${encodeURIComponent(postId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setFeedback({ type: "error", text: data.error ?? "Failed to delete post." });
        return;
      }
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const filtered =
    channelFilter === "ALL" ? posts : posts.filter((p) => p.channel === channelFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Social"
        description="Multi-channel content calendar with review/approval workflow, engagement metrics, reply logs, and Linkthread CTA links."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            Compose Post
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
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Posts
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{posts.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                In Review / Approved
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {posts.filter((p) => p.status === "IN_REVIEW" || p.status === "APPROVED").length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Scheduled
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {posts.filter((p) => p.status === "SCHEDULED").length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Published
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {posts.filter((p) => p.status === "PUBLISHED").length}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {["ALL", "LINKEDIN", "X", "INSTAGRAM", "FACEBOOK", "YOUTUBE"].map((ch) => (
          <Button
            key={ch}
            size="sm"
            variant={channelFilter === ch ? "default" : "outline"}
            onClick={() => setChannelFilter(ch)}
          >
            {ch === "ALL" ? `All (${posts.length})` : humanizeEnum(ch)}
          </Button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No social posts found for this channel filter. Compose a post to start your calendar.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((post) => {
            const nextAction = NEXT_STATUS_ACTION[post.status];
            const m = post.metricsJson ?? {};
            return (
              <Card key={post.id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">{humanizeEnum(post.channel)}</Badge>
                      <Badge variant={statusBadgeVariant(post.status)} dot>
                        {humanizeEnum(post.status)}
                      </Badge>
                    </div>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {post.publishedAt
                        ? `Published ${formatDateTimeShort(post.publishedAt)}`
                        : post.scheduledAt
                        ? `Scheduled ${formatDateTimeShort(post.scheduledAt)}`
                        : "Unscheduled"}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap text-xs leading-5 text-foreground">
                    {post.content}
                  </p>

                  {m.linkthreadSlug && (
                    <div className="text-[11px] text-primary">
                      Linkthread CTA: <span className="font-mono">/p/link/{m.linkthreadSlug}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-[11px] sm:grid-cols-5">
                    <div>
                      <div className="text-muted-foreground">Impr.</div>
                      <div className="font-semibold tabular-nums">{m.impressions ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Likes</div>
                      <div className="font-semibold tabular-nums">{m.likes ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Shares</div>
                      <div className="font-semibold tabular-nums">{m.shares ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Clicks</div>
                      <div className="font-semibold tabular-nums">{m.clicks ?? 0}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Eng. Rate</div>
                      <div className="font-semibold tabular-nums">
                        {formatPercent(m.engagementRatePct ?? "0")}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {nextAction && (
                        <Button
                          size="sm"
                          variant="default"
                          disabled={submitting}
                          onClick={() => handleTransition(post.id, nextAction.next)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {nextAction.label}
                        </Button>
                      )}
                      {post.status === "APPROVED" && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={submitting}
                          onClick={() => handleTransition(post.id, "PUBLISHED")}
                        >
                          <Send className="h-3.5 w-3.5" />
                          Publish Now
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={submitting}
                        onClick={() => handleLogReplyOrMetric(post, true)}
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        Sync Metrics
                      </Button>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={submitting}
                      onClick={() => handleDelete(post.id)}
                      aria-label="Delete post"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>

                  {/* Reply Log */}
                  <div className="border-t border-border pt-2.5 space-y-2">
                    <div className="flex gap-2">
                      <Input
                        value={replyDrafts[post.id] ?? ""}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                        }
                        placeholder="Log comment reply..."
                        aria-label="Log comment reply"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={submitting || !(replyDrafts[post.id] ?? "").trim()}
                        onClick={() => handleLogReplyOrMetric(post, false)}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Log Reply
                      </Button>
                    </div>
                    {(m.replies ?? []).slice(0, 2).map((rep) => (
                      <div key={rep.id} className="text-[11px] text-muted-foreground">
                        <strong className="text-foreground">{rep.author}:</strong> {rep.message}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Compose Social Post"
        description="Draft multi-channel posts with approval workflow and Linkthread CTA handoff."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Channel" htmlFor="soc-channel" required>
              <Select
                id="soc-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as SocialChannel)}
              >
                <option value="LINKEDIN">LinkedIn</option>
                <option value="X">X (Twitter)</option>
                <option value="INSTAGRAM">Instagram</option>
                <option value="FACEBOOK">Facebook</option>
                <option value="YOUTUBE">YouTube</option>
              </Select>
            </Field>
            <Field label="Schedule Time (Optional)" htmlFor="soc-sched">
              <Input
                id="soc-sched"
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Post Copy" htmlFor="soc-content" required>
            <Textarea
              id="soc-content"
              rows={5}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Share product launches, customer wins, or event invites..."
            />
          </Field>

          <Field label="Linkthread Bio Hub CTA (Optional)" htmlFor="soc-linkthread">
            <Select
              id="soc-linkthread"
              value={linkthreadSlug}
              onChange={(e) => setLinkthreadSlug(e.target.value)}
            >
              <option value="">None</option>
              {linkthreads.map((lt) => (
                <option key={lt.id} value={lt.slug}>
                  {lt.title} (/p/link/{lt.slug})
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Media URL (Optional HTTPS)" htmlFor="soc-media">
            <Input
              id="soc-media"
              type="url"
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder="https://cdn.example.com/banner.png"
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Saving..." : "Save Draft"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
