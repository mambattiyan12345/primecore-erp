import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  computeSocialEngagementRatePct,
  createSocialPost,
  SOCIAL_CHANNELS,
  SOCIAL_STATUSES,
  transitionSocialPostStatus,
} from "@/lib/suites/marketing-suite-service";

export async function GET() {
  try {
    const session = await requireSession("marketing:read", { readOnly: true });

    const [posts, linkthreads] = await Promise.all([
      prisma.socialPost.findMany({
        where: { organizationId: session.organizationId },
        orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }],
        take: 150,
      }),
      prisma.webPublishAsset.findMany({
        where: { organizationId: session.organizationId, kind: "LINKTHREAD" },
        select: { id: true, slug: true, title: true, isPublished: true },
        orderBy: { updatedAt: "desc" },
        take: 50,
      }),
    ]);

    return NextResponse.json({ posts, linkthreads });
  } catch (error) {
    return handleApiError(error, "Failed to load Social content calendar", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    const input = z
      .object({
        channel: z.enum(SOCIAL_CHANNELS),
        content: z.string().min(2).max(4000),
        mediaUrl: z.string().nullable().optional(),
        linkthreadSlug: z.string().nullable().optional(),
        scheduledAt: z.string().nullable().optional(),
      })
      .parse(body);

    const post = await createSocialPost({
      organizationId: session.organizationId,
      channel: input.channel,
      content: input.content,
      mediaUrl: input.mediaUrl ?? null,
      linkthreadSlug: input.linkthreadSlug ?? null,
      scheduledAt: input.scheduledAt ?? null,
      actorId: session.userId,
    });

    return NextResponse.json({ post }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "Failed to create social post", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    if (body.kind === "TRANSITION") {
      const input = z
        .object({
          postId: z.string().min(1),
          nextStatus: z.enum(SOCIAL_STATUSES),
          scheduledAt: z.string().nullable().optional(),
        })
        .parse(body);

      const post = await transitionSocialPostStatus({
        organizationId: session.organizationId,
        postId: input.postId,
        nextStatus: input.nextStatus,
        scheduledAt: input.scheduledAt,
        actorId: session.userId,
      });
      return NextResponse.json({ post });
    }

    if (body.kind === "METRICS_OR_REPLY") {
      const input = z
        .object({
          postId: z.string().min(1),
          impressions: z.coerce.number().int().min(0).optional(),
          likes: z.coerce.number().int().min(0).optional(),
          comments: z.coerce.number().int().min(0).optional(),
          shares: z.coerce.number().int().min(0).optional(),
          clicks: z.coerce.number().int().min(0).optional(),
          replyMessage: z.string().max(1000).optional(),
        })
        .parse(body);

      const post = await prisma.$transaction(async (tx) => {
        const existing = await tx.socialPost.findFirst({
          where: { id: input.postId, organizationId: session.organizationId },
        });
        if (!existing) {
          throw new TenantOwnershipError("Social post does not belong to this organization.");
        }
        const prev =
          existing.metricsJson &&
          typeof existing.metricsJson === "object" &&
          !Array.isArray(existing.metricsJson)
            ? ({ ...(existing.metricsJson as Record<string, unknown>) } as Record<string, unknown>)
            : {};

        const impressions = input.impressions ?? (Number(prev.impressions) || 0);
        const likes = input.likes ?? (Number(prev.likes) || 0);
        const comments = input.comments ?? (Number(prev.comments) || 0);
        const shares = input.shares ?? (Number(prev.shares) || 0);
        const clicks = input.clicks ?? (Number(prev.clicks) || 0);
        const engagementRatePct = computeSocialEngagementRatePct({
          impressions,
          likes,
          comments,
          shares,
          clicks,
        });

        const replies = Array.isArray(prev.replies)
          ? ([...(prev.replies as Array<Record<string, unknown>>)] as Array<Record<string, unknown>>)
          : [];
        if (input.replyMessage && input.replyMessage.trim()) {
          replies.unshift({
            id: `srep_${crypto.randomBytes(4).toString("hex")}`,
            author: session.fullName,
            message: input.replyMessage.trim(),
            repliedAt: new Date().toISOString(),
          });
        }

        const updated = await tx.socialPost.update({
          where: { id: existing.id },
          data: {
            metricsJson: {
              ...prev,
              impressions,
              likes,
              comments,
              shares,
              clicks,
              engagementRatePct,
              replies,
            } as Prisma.InputJsonValue,
          },
        });

        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "SocialPost",
            entityId: existing.id,
            action: "UPDATE",
            nextJson: { impressions, likes, comments, shares, clicks, engagementRatePct },
            reason: `Updated engagement metrics / reply log on ${existing.channel} post`,
            actorId: session.userId,
          },
          tx
        );

        return updated;
      });
      return NextResponse.json({ post });
    }

    return NextResponse.json({ error: "Unsupported social update kind." }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Failed to update social post", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Missing id query parameter." }, { status: 400 });
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.socialPost.findFirst({
        where: { id, organizationId: session.organizationId },
      });
      if (!existing) {
        throw new TenantOwnershipError("Social post does not belong to this organization.");
      }
      await tx.socialPost.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "SocialPost",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: { channel: existing.channel, status: existing.status },
          reason: `Deleted ${existing.channel} social post`,
          actorId: session.userId,
        },
        tx
      );
    });

    return NextResponse.json({ deletedId: id });
  } catch (error) {
    return handleApiError(error, "Failed to delete social post", 400);
  }
}
