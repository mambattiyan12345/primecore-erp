import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  createWebBuilderAsset,
  updateWebBuilderAsset,
  WEB_BUILDER_ASSET_KIND_SET,
  WEB_BUILDER_ASSET_KINDS,
  webBlocksArraySchema,
} from "@/lib/suites/marketing-suite-service";

export async function GET(req: Request) {
  try {
    const session = await requireSession("marketing:read", { readOnly: true });
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");

    if (kind && !WEB_BUILDER_ASSET_KIND_SET.has(kind)) {
      return NextResponse.json(
        { error: `Unsupported web builder kind "${kind}". Only SITE, LANDING_PAGE, and LINKTHREAD are permitted.` },
        { status: 400 }
      );
    }

    const assets = await prisma.webPublishAsset.findMany({
      where: {
        organizationId: session.organizationId,
        kind: kind ? kind : { in: [...WEB_BUILDER_ASSET_KINDS] },
      },
      orderBy: { updatedAt: "desc" },
      take: 150,
    });

    return NextResponse.json({ assets });
  } catch (error) {
    return handleApiError(error, "Failed to load web builder assets", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    if (typeof body.kind === "string" && !WEB_BUILDER_ASSET_KIND_SET.has(body.kind)) {
      return NextResponse.json(
        { error: `Kind "${body.kind}" is not permitted on Web Builders (only SITE, LANDING_PAGE, LINKTHREAD).` },
        { status: 400 }
      );
    }

    const input = z
      .object({
        kind: z.enum(WEB_BUILDER_ASSET_KINDS),
        title: z.string().min(2).max(160),
        slug: z.string().max(80).optional(),
        seoDescription: z.string().max(320).nullable().optional(),
        utmSource: z.string().max(80).nullable().optional(),
        blocks: webBlocksArraySchema,
        isPublished: z.boolean().default(true),
      })
      .parse(body);

    const asset = await createWebBuilderAsset({
      organizationId: session.organizationId,
      kind: input.kind,
      title: input.title,
      slug: input.slug,
      seoDescription: input.seoDescription ?? null,
      utmSource: input.utmSource ?? null,
      blocks: input.blocks,
      isPublished: input.isPublished,
      actorId: session.userId,
    });

    const routePrefix =
      asset.kind === "SITE" ? "/p/site" : asset.kind === "LANDING_PAGE" ? "/p/lp" : "/p/link";

    return NextResponse.json(
      { asset, publicUrl: `${routePrefix}/${asset.slug}` },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to create web builder asset", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    const input = z
      .object({
        assetId: z.string().min(1),
        title: z.string().min(2).max(160).optional(),
        seoDescription: z.string().max(320).nullable().optional(),
        utmSource: z.string().max(80).nullable().optional(),
        blocks: webBlocksArraySchema.optional(),
        isPublished: z.boolean().optional(),
      })
      .parse(body);

    const asset = await updateWebBuilderAsset({
      organizationId: session.organizationId,
      assetId: input.assetId,
      title: input.title,
      seoDescription: input.seoDescription,
      utmSource: input.utmSource,
      blocks: input.blocks,
      isPublished: input.isPublished,
      actorId: session.userId,
    });

    return NextResponse.json({ asset });
  } catch (error) {
    return handleApiError(error, "Failed to update web builder asset", 400);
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
      const existing = await tx.webPublishAsset.findFirst({
        where: {
          id,
          organizationId: session.organizationId,
          kind: { in: [...WEB_BUILDER_ASSET_KINDS] },
        },
      });
      if (!existing) {
        throw new TenantOwnershipError(
          "Web builder asset not found or does not belong to this organization."
        );
      }
      await tx.webPublishAsset.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "WebPublishAsset",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: { kind: existing.kind, slug: existing.slug, title: existing.title },
          reason: `Deleted ${existing.kind} "${existing.title}"`,
          actorId: session.userId,
        },
        tx
      );
    });

    return NextResponse.json({ deletedId: id });
  } catch (error) {
    return handleApiError(error, "Failed to delete web builder asset", 400);
  }
}
