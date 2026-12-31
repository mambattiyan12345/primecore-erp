import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import {
  recordPublicWebAssetInteraction,
  WEB_BUILDER_ASSET_KIND_SET,
  WEB_BUILDER_ASSET_KINDS,
} from "@/lib/suites/marketing-suite-service";

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const url = new URL(req.url);
    const kindParam = url.searchParams.get("kind");

    if (kindParam && !WEB_BUILDER_ASSET_KIND_SET.has(kindParam)) {
      return NextResponse.json({ error: "Unsupported public web asset kind." }, { status: 400 });
    }

    const asset = await prisma.webPublishAsset.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
      },
    });

    if (
      !asset ||
      !asset.isPublished ||
      !WEB_BUILDER_ASSET_KIND_SET.has(asset.kind) ||
      (kindParam && asset.kind !== kindParam)
    ) {
      return NextResponse.json({ error: "Published page not found." }, { status: 404 });
    }

    const content =
      asset.contentJson && typeof asset.contentJson === "object" && !Array.isArray(asset.contentJson)
        ? (asset.contentJson as Record<string, unknown>)
        : {};
    const analytics =
      asset.analyticsJson && typeof asset.analyticsJson === "object" && !Array.isArray(asset.analyticsJson)
        ? (asset.analyticsJson as Record<string, unknown>)
        : {};

    return NextResponse.json({
      asset: {
        id: asset.id,
        kind: asset.kind,
        slug: asset.slug,
        title: asset.title,
        seoDescription: typeof content.seoDescription === "string" ? content.seoDescription : "",
        utmSource: typeof content.utmSource === "string" ? content.utmSource : null,
        blocks: Array.isArray(content.blocks) ? content.blocks : [],
        totalClicks: Number(analytics.totalClicks) || 0,
        linkClicks:
          analytics.linkClicks && typeof analytics.linkClicks === "object"
            ? analytics.linkClicks
            : {},
        organizationName: asset.organization.name,
        organizationStatus: asset.organization.status,
        isLocked: asset.organization.status !== "ACTIVE",
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public web page", 500);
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

    const input = z
      .object({
        expectedKind: z.enum(WEB_BUILDER_ASSET_KINDS).optional(),
        action: z.enum(["CLICK", "LEAD_CAPTURE"]),
        linkId: z.string().max(64).optional(),
        name: z.string().max(140).optional(),
        email: z.string().email().or(z.literal("")).optional(),
        phone: z.string().max(40).nullable().optional(),
        companyName: z.string().max(140).nullable().optional(),
        notes: z.string().max(1000).nullable().optional(),
        utmCampaign: z.string().max(100).nullable().optional(),
        consentGiven: z.boolean().default(false),
      })
      .parse(body);

    const res = await recordPublicWebAssetInteraction({
      slug,
      expectedKind: input.expectedKind,
      action: input.action,
      linkId: input.linkId,
      name: input.name,
      email: input.email || undefined,
      phone: input.phone ?? null,
      companyName: input.companyName ?? null,
      notes: input.notes ?? null,
      utmCampaign: input.utmCampaign ?? null,
      consentGiven: input.consentGiven,
    });

    return NextResponse.json(res, { status: input.action === "LEAD_CAPTURE" ? 201 : 200 });
  } catch (error) {
    return handleApiError(error, "Failed to record web page interaction", 400);
  }
}
