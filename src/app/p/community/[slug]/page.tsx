"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { Lock, MessageSquare, Pin, Send, ThumbsUp, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatCurrency,
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface PublicSpace {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  visibility: string;
  subscriptionPlan?: {
    name: string;
    price: string;
    currencyCode: string;
    billingInterval: string;
  } | null;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

interface PublicPost {
  id: string;
  authorName: string;
  authorEmailMasked: string;
  title: string;
  body: string;
  upvotes: number;
  status: string;
  replies: Array<{ id: string; author: string; isOfficial?: boolean; body: string; createdAt: string }>;
  createdAt: string;
}

export default function PublicCommunityPortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [space, setSpace] = useState<PublicSpace | null>(null);
  const [posts, setPosts] = useState<PublicPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [authorName, setAuthorName] = useState("");
  const [authorEmail, setAuthorEmail] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/community/${encodeURIComponent(slug)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Community forum not available.");
        return;
      }
      setSpace(data.space);
      setPosts(data.posts ?? []);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmitPost(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/public/community/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorName,
          authorEmail: authorEmail.trim() || null,
          title,
          body,
          _hp: honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Could not submit post." });
        return;
      }
      setTitle("");
      setBody("");
      setFeedback({ type: "success", text: "Discussion thread published." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpvote(postId: string) {
    if (space?.isLocked) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/community/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "UPVOTE", postId }),
      });
      if (res.ok) await load();
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      </div>
    );
  }

  if (notFoundErr || !space) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="py-10 space-y-2">
            <div className="text-base font-semibold">Community Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-2 border-b border-border pb-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5 text-primary" />
            <span>{space.organizationName}</span>
            <Badge variant="outline">{humanizeEnum(space.visibility)}</Badge>
            {space.subscriptionPlan && (
              <Badge variant="secondary">
                Member Tier: {space.subscriptionPlan.name} (
                {formatCurrency(space.subscriptionPlan.price, space.subscriptionPlan.currencyCode)})
              </Badge>
            )}
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{space.name}</h1>
          {space.description && (
            <p className="text-xs text-muted-foreground">{space.description}</p>
          )}
        </header>

        {space.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {space.organizationName} is currently{" "}
              {humanizeEnum(space.organizationStatus)}. Posting and upvotes are disabled.
            </div>
          </div>
        )}

        {/* New Discussion Composer */}
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <MessageSquare className="h-4 w-4 text-primary" />
              Start a New Discussion
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            {feedback && (
              <div
                role="alert"
                className={
                  feedback.type === "success"
                    ? "mb-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
                    : "mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                }
              >
                {feedback.text}
              </div>
            )}

            <form onSubmit={handleSubmitPost} className="space-y-3">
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
                <Field label="Your Name" htmlFor="cp-author" required>
                  <Input
                    id="cp-author"
                    required
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                    disabled={space.isLocked}
                  />
                </Field>
                <Field label="Email (Optional — masked publicly)" htmlFor="cp-email">
                  <Input
                    id="cp-email"
                    type="email"
                    value={authorEmail}
                    onChange={(e) => setAuthorEmail(e.target.value)}
                    disabled={space.isLocked}
                  />
                </Field>
              </div>
              <Field label="Topic Title" htmlFor="cp-title" required>
                <Input
                  id="cp-title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={space.isLocked}
                />
              </Field>
              <Field label="Message" htmlFor="cp-body" required>
                <Textarea
                  id="cp-body"
                  rows={3}
                  required
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={space.isLocked}
                />
              </Field>
              <Button type="submit" disabled={submitting || space.isLocked}>
                <Send className="h-3.5 w-3.5" />
                {submitting ? "Posting..." : "Publish Post"}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Forum Feed */}
        <div className="space-y-3">
          {posts.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-xs text-muted-foreground">
                No discussions yet. Be the first to start a conversation!
              </CardContent>
            </Card>
          ) : (
            posts.map((post) => (
              <Card key={post.id}>
                <CardContent className="space-y-3 p-4 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        {post.status === "PINNED" && <Pin className="h-3.5 w-3.5 text-primary" />}
                        <h2 className="text-sm font-semibold text-foreground">{post.title}</h2>
                        {post.status !== "PUBLISHED" && (
                          <Badge variant={statusBadgeVariant(post.status)}>
                            {humanizeEnum(post.status)}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {post.authorName}
                        {post.authorEmailMasked ? ` (${post.authorEmailMasked})` : ""} ·{" "}
                        {formatDateTimeShort(post.createdAt)}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={submitting || space.isLocked || post.status === "LOCKED"}
                      onClick={() => handleUpvote(post.id)}
                      className="tabular-nums"
                    >
                      <ThumbsUp className="h-3.5 w-3.5" />
                      {post.upvotes}
                    </Button>
                  </div>
                  <p className="whitespace-pre-wrap leading-5 text-foreground">{post.body}</p>
                  {post.replies.length > 0 && (
                    <div className="space-y-2 border-t border-border pt-2.5">
                      {post.replies.map((rep) => (
                        <div
                          key={rep.id}
                          className="rounded-md border border-border bg-muted/40 p-2.5"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                            <span>{rep.author}</span>
                            {rep.isOfficial && <Badge variant="success">Official</Badge>}
                          </div>
                          <p className="mt-1 text-muted-foreground">{rep.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
