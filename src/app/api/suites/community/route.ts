import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  createCommunitySpace,
  moderateCommunityPost,
} from "@/lib/suites/marketing-suite-service";

export async function GET() {
  try {
    const session = await requireSession("marketing:read", { readOnly: true });

    const [spaces, posts, subscriptionPlans, org] = await Promise.all([
      prisma.communitySpace.findMany({
        where: { organizationId: session.organizationId },
        include: {
          subscriptionPlan: {
            select: { id: true, code: true, name: true, price: true, currencyCode: true },
          },
          _count: { select: { posts: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
      prisma.communityPost.findMany({
        where: { organizationId: session.organizationId },
        include: {
          space: { select: { id: true, slug: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
      prisma.subscriptionPlan.findMany({
        where: { organizationId: session.organizationId },
        select: { id: true, code: true, name: true, price: true, currencyCode: true },
        orderBy: { name: "asc" },
        take: 50,
      }),
      prisma.organization.findUniqueOrThrow({
        where: { id: session.organizationId },
        select: { baseCurrencyCode: true },
      }),
    ]);

    return NextResponse.json({
      currencyCode: org.baseCurrencyCode,
      spaces,
      posts,
      subscriptionPlans,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load CommunitySpaces workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    if (body.kind === "MODERATE_POST") {
      const input = z
        .object({
          postId: z.string().min(1),
          action: z.enum(["APPROVE", "HIDE", "PIN", "LOCK", "REPLY"]),
          replyText: z.string().max(2000).optional(),
        })
        .parse(body);

      const post = await moderateCommunityPost({
        organizationId: session.organizationId,
        postId: input.postId,
        action: input.action,
        replyText: input.replyText,
        actorId: session.userId,
        actorName: session.fullName,
      });
      return NextResponse.json({ post });
    }

    const input = z
      .object({
        name: z.string().min(2).max(140),
        slug: z.string().max(80).optional(),
        description: z.string().max(1000).nullable().optional(),
        visibility: z.enum(["PUBLIC", "MEMBERS_ONLY", "PAID_TIER"]).default("PUBLIC"),
        subscriptionPlanId: z.string().nullable().optional(),
      })
      .parse(body);

    const space = await createCommunitySpace({
      organizationId: session.organizationId,
      name: input.name,
      slug: input.slug,
      description: input.description ?? null,
      visibility: input.visibility,
      subscriptionPlanId: input.subscriptionPlanId ?? null,
      actorId: session.userId,
    });

    return NextResponse.json(
      { space, publicUrl: `/p/community/${space.slug}` },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to process CommunitySpaces request", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    const input = z
      .object({
        spaceId: z.string().min(1),
        isActive: z.boolean().optional(),
        visibility: z.enum(["PUBLIC", "MEMBERS_ONLY", "PAID_TIER"]).optional(),
        subscriptionPlanId: z.string().nullable().optional(),
      })
      .parse(body);

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.communitySpace.findFirst({
        where: { id: input.spaceId, organizationId: session.organizationId },
      });
      if (!existing) {
        throw new TenantOwnershipError("Community space does not belong to this organization.");
      }

      if (input.subscriptionPlanId) {
        const plan = await tx.subscriptionPlan.findFirst({
          where: { id: input.subscriptionPlanId, organizationId: session.organizationId },
          select: { id: true },
        });
        if (!plan) {
          throw new TenantOwnershipError("Subscription plan does not belong to this organization.");
        }
      }

      const saved = await tx.communitySpace.update({
        where: { id: existing.id },
        data: {
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
          ...(input.subscriptionPlanId !== undefined
            ? { subscriptionPlanId: input.subscriptionPlanId }
            : {}),
        },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "CommunitySpace",
          entityId: existing.id,
          action: "UPDATE",
          previousJson: { isActive: existing.isActive, visibility: existing.visibility },
          nextJson: { isActive: saved.isActive, visibility: saved.visibility },
          reason: `Updated CommunitySpace "${existing.name}"`,
          actorId: session.userId,
        },
        tx
      );
      return saved;
    });

    return NextResponse.json({ space: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update community space", 400);
  }
}
