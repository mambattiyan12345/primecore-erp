import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import { maskEmailForPublic } from "@/lib/suites/finance-commerce-service";
import {
  createPublicCommunityPost,
  upvotePublicCommunityPost,
} from "@/lib/suites/marketing-suite-service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const space = await prisma.communitySpace.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
        subscriptionPlan: {
          select: { id: true, name: true, price: true, currencyCode: true, billingInterval: true },
        },
        posts: {
          where: { status: { in: ["PUBLISHED", "PINNED", "LOCKED"] } },
          orderBy: [{ createdAt: "desc" }],
          take: 100,
        },
      },
    });

    if (!space || !space.isActive) {
      return NextResponse.json({ error: "Community space not found or inactive." }, { status: 404 });
    }

    // Sort pinned posts first
    const sortedPosts = [...space.posts].sort((a, b) => {
      if (a.status === "PINNED" && b.status !== "PINNED") return -1;
      if (b.status === "PINNED" && a.status !== "PINNED") return 1;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    return NextResponse.json({
      space: {
        id: space.id,
        slug: space.slug,
        name: space.name,
        description: space.description,
        visibility: space.visibility,
        subscriptionPlan: space.subscriptionPlan
          ? {
              name: space.subscriptionPlan.name,
              price: space.subscriptionPlan.price.toString(),
              currencyCode: space.subscriptionPlan.currencyCode,
              billingInterval: space.subscriptionPlan.billingInterval,
            }
          : null,
        organizationName: space.organization.name,
        organizationStatus: space.organization.status,
        isLocked: space.organization.status !== "ACTIVE",
      },
      posts: sortedPosts.map((p) => ({
        id: p.id,
        authorName: p.authorName,
        authorEmailMasked: maskEmailForPublic(p.authorEmail),
        title: p.title,
        body: p.body,
        upvotes: p.upvotes,
        status: p.status,
        replies: Array.isArray(p.repliesJson) ? p.repliesJson : [],
        createdAt: p.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public community forum", 500);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const body = await req.json();

    // Anti-spam honeypot
    if (
      (typeof body._hp === "string" && body._hp.trim() !== "") ||
      (typeof body.website === "string" && body.website.trim() !== "")
    ) {
      return NextResponse.json({ error: "Spam check rejected." }, { status: 400 });
    }

    if (body.action === "UPVOTE") {
      const input = z.object({ postId: z.string().min(1) }).parse(body);
      const post = await upvotePublicCommunityPost({ slug, postId: input.postId });
      return NextResponse.json({ post });
    }

    const input = z
      .object({
        authorName: z.string().min(2).max(100),
        authorEmail: z.string().email().or(z.literal("")).nullable().optional(),
        title: z.string().min(3).max(180),
        body: z.string().min(5).max(5000),
      })
      .parse(body);

    const res = await createPublicCommunityPost({
      slug,
      authorName: input.authorName,
      authorEmail: input.authorEmail || null,
      title: input.title,
      body: input.body,
    });

    return NextResponse.json(
      {
        post: {
          id: res.post.id,
          authorName: res.post.authorName,
          authorEmailMasked: res.post.authorEmailMasked,
          title: res.post.title,
          body: res.post.body,
          upvotes: res.post.upvotes,
          status: res.post.status,
          replies: [],
          createdAt: res.post.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to post to community forum", 400);
  }
}
