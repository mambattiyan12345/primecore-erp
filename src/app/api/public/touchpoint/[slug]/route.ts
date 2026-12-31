import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import {
  assertSafePublicRedirectUrl,
  generateTouchpointVcard,
  recordTouchpointQrScan,
} from "@/lib/suites/sales-suite-service";

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const url = new URL(req.url);
    const format = url.searchParams.get("format");

    const asset = await prisma.webPublishAsset.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
      },
    });

    if (
      !asset ||
      !asset.isPublished ||
      (asset.kind !== "TOUCHPOINT_CARD" && asset.kind !== "TOUCHPOINT_QR")
    ) {
      return NextResponse.json({ error: "TouchPoint asset not found or inactive." }, { status: 404 });
    }

    const content =
      asset.contentJson && typeof asset.contentJson === "object" && !Array.isArray(asset.contentJson)
        ? (asset.contentJson as Record<string, unknown>)
        : {};
    const analytics =
      asset.analyticsJson &&
      typeof asset.analyticsJson === "object" &&
      !Array.isArray(asset.analyticsJson)
        ? (asset.analyticsJson as Record<string, unknown>)
        : {};

    if (asset.kind === "TOUCHPOINT_CARD") {
      if (format === "vcf") {
        const vcf = generateTouchpointVcard({
          fullName: typeof content.fullName === "string" ? content.fullName : asset.title,
          jobTitle: typeof content.jobTitle === "string" ? content.jobTitle : null,
          companyName:
            typeof content.companyName === "string"
              ? content.companyName
              : asset.organization.name,
          email: typeof content.email === "string" ? content.email : null,
          phone: typeof content.phone === "string" ? content.phone : null,
          websiteUrl: typeof content.websiteUrl === "string" ? content.websiteUrl : null,
          address: typeof content.address === "string" ? content.address : null,
          bio: typeof content.bio === "string" ? content.bio : null,
        });
        return new NextResponse(vcf, {
          status: 200,
          headers: {
            "Content-Type": "text/vcard; charset=utf-8",
            "Content-Disposition": `attachment; filename="${asset.slug}.vcf"`,
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      const rawSocial = Array.isArray(content.socialLinks)
        ? (content.socialLinks as Array<{ label?: string; url?: string }>)
        : [];
      const safeSocialLinks = rawSocial
        .map((s) => {
          try {
            return s.label && s.url
              ? { label: s.label, url: assertSafePublicRedirectUrl(s.url) }
              : null;
          } catch {
            return null;
          }
        })
        .filter((s): s is { label: string; url: string } => Boolean(s));

      let safeWebsite: string | null = null;
      if (typeof content.websiteUrl === "string" && content.websiteUrl.trim()) {
        try {
          safeWebsite = assertSafePublicRedirectUrl(content.websiteUrl);
        } catch {
          safeWebsite = null;
        }
      }

      return NextResponse.json({
        kind: "TOUCHPOINT_CARD",
        card: {
          slug: asset.slug,
          fullName: typeof content.fullName === "string" ? content.fullName : asset.title,
          jobTitle: typeof content.jobTitle === "string" ? content.jobTitle : null,
          companyName:
            typeof content.companyName === "string"
              ? content.companyName
              : asset.organization.name,
          email: typeof content.email === "string" ? content.email : null,
          phone: typeof content.phone === "string" ? content.phone : null,
          websiteUrl: safeWebsite,
          address: typeof content.address === "string" ? content.address : null,
          bio: typeof content.bio === "string" ? content.bio : null,
          socialLinks: safeSocialLinks,
          vcardDownloadUrl: `/api/public/touchpoint/${encodeURIComponent(asset.slug)}?format=vcf`,
          organizationName: asset.organization.name,
          isLocked: asset.organization.status !== "ACTIVE",
        },
      });
    }

    // TOUCHPOINT_QR
    const safeTargetUrl = assertSafePublicRedirectUrl(
      typeof content.targetUrl === "string" ? content.targetUrl : ""
    );

    return NextResponse.json({
      kind: "TOUCHPOINT_QR",
      qr: {
        slug: asset.slug,
        title: asset.title,
        targetUrl: safeTargetUrl,
        campaignTag: typeof content.campaignTag === "string" ? content.campaignTag : null,
        description: typeof content.description === "string" ? content.description : null,
        scanCount: typeof analytics.scanCount === "number" ? analytics.scanCount : 0,
        organizationName: asset.organization.name,
        organizationStatus: asset.organization.status,
        isLocked: asset.organization.status !== "ACTIVE",
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load TouchPoint public page", 400);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const body = await req.json().catch(() => ({}));

    // Anti-spam honeypot check
    if (
      (typeof body._hp === "string" && body._hp.trim() !== "") ||
      (typeof body.website === "string" && body.website.trim() !== "")
    ) {
      return NextResponse.json({ error: "Spam check rejected." }, { status: 400 });
    }

    const result = await recordTouchpointQrScan(slug);
    return NextResponse.json({ qr: result });
  } catch (error) {
    return handleApiError(error, "Failed to record QR scan", 400);
  }
}
