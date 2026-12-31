import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  calculateDpdpAudience,
  computeAbTestStatistics,
  computeConversionFunnelStats,
  computeOrganizationCampaignRoi,
  createCustomDomain,
  createMarketingCampaign,
  launchMarketingCampaign,
  LEADCHAIN_PLATFORMS,
  MARKETING_ASSET_KIND_SET,
  MARKETING_ASSET_KINDS,
  MARKETING_CAMPAIGN_KIND_SET,
  MARKETING_CAMPAIGN_KINDS,
  assertSafeWebhookTargetUrl,
} from "@/lib/suites/marketing-suite-service";
import { slugifyPublicIdentifier } from "@/lib/suites/finance-commerce-service";
import { parseSafeDecimal } from "@/lib/suites/sales-suite-service";
import { roundMoney } from "@/lib/decimal";

const ALLOWED_GET_KINDS = new Set<string>([
  ...MARKETING_CAMPAIGN_KINDS,
  ...MARKETING_ASSET_KINDS,
]);

export async function GET(req: Request) {
  try {
    const session = await requireSession("marketing:read", { readOnly: true });
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");

    if (kind && !ALLOWED_GET_KINDS.has(kind)) {
      return NextResponse.json(
        { error: `Unsupported marketing kind "${kind}".` },
        { status: 400 }
      );
    }

    const fetchCampaigns = !kind || MARKETING_CAMPAIGN_KIND_SET.has(kind);
    const fetchAssets = !kind || MARKETING_ASSET_KIND_SET.has(kind);

    const [campaigns, assets, audience, publishableTargets, org] = await Promise.all([
      fetchCampaigns
        ? prisma.marketingCampaign.findMany({
            where: {
              organizationId: session.organizationId,
              kind: kind ? kind : { in: [...MARKETING_CAMPAIGN_KINDS] },
            },
            orderBy: { updatedAt: "desc" },
            take: 150,
          })
        : Promise.resolve([]),
      fetchAssets
        ? prisma.webPublishAsset.findMany({
            where: {
              organizationId: session.organizationId,
              kind: kind ? kind : { in: [...MARKETING_ASSET_KINDS] },
            },
            orderBy: { updatedAt: "desc" },
            take: 150,
          })
        : Promise.resolve([]),
      fetchCampaigns
        ? calculateDpdpAudience(session.organizationId, "ALL_CONSENTED")
        : Promise.resolve(null),
      kind === "CUSTOM_DOMAIN" || !kind
        ? prisma.webPublishAsset.findMany({
            where: {
              organizationId: session.organizationId,
              kind: { in: ["SITE", "LANDING_PAGE", "LINKTHREAD", "COMMERCE_STOREFRONT"] },
            },
            select: { id: true, kind: true, slug: true, title: true, isPublished: true },
            orderBy: { updatedAt: "desc" },
            take: 100,
          })
        : Promise.resolve([]),
      prisma.organization.findUniqueOrThrow({
        where: { id: session.organizationId },
        select: { baseCurrencyCode: true },
      }),
    ]);

    const roiByCampaign = fetchCampaigns
      ? await computeOrganizationCampaignRoi(session.organizationId, campaigns)
      : {};

    const enrichedAssets = assets.map((asset) => {
      if (asset.kind === "PAGESENSE_EXPERIMENT") {
        const content =
          asset.contentJson && typeof asset.contentJson === "object" && !Array.isArray(asset.contentJson)
            ? (asset.contentJson as Record<string, unknown>)
            : {};
        const abStats = computeAbTestStatistics({
          visitorsA: Number(content.visitorsA) || 0,
          conversionsA: Number(content.conversionsA) || 0,
          visitorsB: Number(content.visitorsB) || 0,
          conversionsB: Number(content.conversionsB) || 0,
        });
        const funnelStages = Array.isArray(content.funnelStages)
          ? computeConversionFunnelStats(
              content.funnelStages as Array<{ stageName: string; visitors: number }>
            )
          : [];
        return { ...asset, abStats, funnelStages };
      }
      return asset;
    });

    return NextResponse.json({
      currencyCode: org.baseCurrencyCode,
      campaigns,
      roiByCampaign,
      audience,
      assets: enrichedAssets,
      publishableTargets,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load Marketing workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    if (body.kind === "LAUNCH_CAMPAIGN") {
      const input = z.object({ campaignId: z.string().min(1) }).parse(body);
      const res = await launchMarketingCampaign({
        organizationId: session.organizationId,
        campaignId: input.campaignId,
        actorId: session.userId,
      });
      return NextResponse.json(res);
    }

    if (
      body.kind === "EMAIL_CAMPAIGN" ||
      body.kind === "SMS_WHATSAPP" ||
      body.kind === "AUTOMATION_DRIP" ||
      body.kind === "LEADCHAIN_SYNC"
    ) {
      const input = z
        .object({
          kind: z.enum(MARKETING_CAMPAIGN_KINDS),
          name: z.string().min(2).max(160),
          channel: z.string().min(2).max(40).default("EMAIL"),
          budgetSpend: z.string().default("0"),
          segment: z
            .enum(["ALL_CONSENTED", "CUSTOMERS_ONLY", "LEADS_ONLY", "HIGH_INTENT_LEADS"])
            .default("ALL_CONSENTED"),
          subject: z.string().max(200).optional(),
          bodyText: z.string().max(8000).optional(),
          utmCampaign: z.string().max(80).optional(),
          webhookUrl: z.string().nullable().optional(),
          scheduledAt: z.string().nullable().optional(),
          dripSteps: z
            .array(
              z.object({
                id: z.string().min(1),
                order: z.coerce.number().int().min(1),
                delayHours: z.coerce.number().int().min(0).max(8760),
                channel: z.enum(["EMAIL", "SMS", "WHATSAPP", "WEBHOOK"]),
                subject: z.string().min(1).max(160),
                templateBody: z.string().min(1).max(4000),
                condition: z.string().max(160).optional(),
              })
            )
            .optional(),
          leadChainConfig: z
            .object({
              platform: z.enum(LEADCHAIN_PLATFORMS),
              fieldMapping: z.record(z.string(), z.string()).optional(),
              defaultOwnerName: z.string().max(100).optional(),
            })
            .optional(),
        })
        .parse(body);

      const res = await createMarketingCampaign({
        organizationId: session.organizationId,
        kind: input.kind,
        name: input.name,
        channel: input.channel,
        budgetSpend: input.budgetSpend,
        segment: input.segment,
        subject: input.subject,
        bodyText: input.bodyText,
        utmCampaign: input.utmCampaign,
        webhookUrl: input.webhookUrl ?? null,
        scheduledAt: input.scheduledAt ?? null,
        dripSteps: input.dripSteps,
        leadChainConfig: input.leadChainConfig,
        actorId: session.userId,
      });
      return NextResponse.json(res, { status: 201 });
    }

    if (body.kind === "CUSTOM_DOMAIN") {
      const input = z
        .object({
          hostname: z.string().min(3).max(253),
          targetAssetId: z.string().nullable().optional(),
        })
        .parse(body);

      const asset = await createCustomDomain({
        organizationId: session.organizationId,
        hostname: input.hostname,
        targetAssetId: input.targetAssetId ?? null,
        actorId: session.userId,
      });
      return NextResponse.json({ asset }, { status: 201 });
    }

    if (body.kind === "PAGESENSE_EXPERIMENT") {
      const input = z
        .object({
          title: z.string().min(2).max(160),
          targetPageSlug: z.string().max(120).optional(),
          hypothesis: z.string().max(400).optional(),
          variantALabel: z.string().default("Control (A)"),
          variantBLabel: z.string().default("Challenger (B)"),
          visitorsA: z.coerce.number().int().min(0).default(0),
          conversionsA: z.coerce.number().int().min(0).default(0),
          visitorsB: z.coerce.number().int().min(0).default(0),
          conversionsB: z.coerce.number().int().min(0).default(0),
          funnelStages: z
            .array(
              z.object({
                stageName: z.string().min(1).max(100),
                visitors: z.coerce.number().int().min(0),
              })
            )
            .default([]),
        })
        .parse(body);

      if (input.conversionsA > input.visitorsA || input.conversionsB > input.visitorsB) {
        return NextResponse.json(
          { error: "Conversions cannot exceed total visitors for a variant." },
          { status: 400 }
        );
      }

      const abStats = computeAbTestStatistics({
        visitorsA: input.visitorsA,
        conversionsA: input.conversionsA,
        visitorsB: input.visitorsB,
        conversionsB: input.conversionsB,
      });
      const funnelStages = computeConversionFunnelStats(input.funnelStages);

      const asset = await prisma.$transaction(async (tx) => {
        const base = slugifyPublicIdentifier(input.title, "exp");
        const exists = await tx.webPublishAsset.findUnique({ where: { slug: base }, select: { id: true } });
        const slug = exists ? `${base}-${Date.now().toString(36)}` : base;
        const created = await tx.webPublishAsset.create({
          data: {
            organizationId: session.organizationId,
            kind: "PAGESENSE_EXPERIMENT",
            slug,
            title: input.title.trim(),
            status: "RUNNING",
            isPublished: true,
            contentJson: {
              targetPageSlug: input.targetPageSlug?.trim() || null,
              hypothesis: input.hypothesis?.trim() || "",
              variantALabel: input.variantALabel.trim(),
              variantBLabel: input.variantBLabel.trim(),
              visitorsA: input.visitorsA,
              conversionsA: input.conversionsA,
              visitorsB: input.visitorsB,
              conversionsB: input.conversionsB,
              funnelStages: input.funnelStages,
            } as Prisma.InputJsonValue,
            analyticsJson: abStats as unknown as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: created.id,
            action: "CREATE",
            nextJson: { kind: "PAGESENSE_EXPERIMENT", title: created.title, winner: abStats.winner },
            reason: `Created PageSense A/B experiment "${created.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });

      return NextResponse.json({ asset: { ...asset, abStats, funnelStages } }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported marketing action kind." }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Failed to save Marketing resource", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    if (body.kind === "VERIFY_DOMAIN") {
      const input = z
        .object({
          assetId: z.string().min(1),
          dnsVerified: z.boolean().optional(),
          spfVerified: z.boolean().optional(),
          dkimVerified: z.boolean().optional(),
          dmarcVerified: z.boolean().optional(),
          targetAssetId: z.string().nullable().optional(),
        })
        .parse(body);

      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.webPublishAsset.findFirst({
          where: {
            id: input.assetId,
            organizationId: session.organizationId,
            kind: "CUSTOM_DOMAIN",
          },
        });
        if (!existing) {
          throw new TenantOwnershipError("Custom domain does not belong to this organization.");
        }
        const prev =
          existing.contentJson && typeof existing.contentJson === "object" && !Array.isArray(existing.contentJson)
            ? ({ ...(existing.contentJson as Record<string, unknown>) } as Record<string, unknown>)
            : {};

        if (input.targetAssetId !== undefined) {
          if (input.targetAssetId) {
            const target = await tx.webPublishAsset.findFirst({
              where: {
                id: input.targetAssetId,
                organizationId: session.organizationId,
                kind: { in: ["SITE", "LANDING_PAGE", "LINKTHREAD", "COMMERCE_STOREFRONT"] },
              },
              select: { id: true, kind: true, slug: true, title: true },
            });
            if (!target) {
              throw new TenantOwnershipError("Target published asset does not belong to this organization.");
            }
            prev.targetAssetId = target.id;
            prev.targetAssetKind = target.kind;
            prev.targetAssetSlug = target.slug;
            prev.targetAssetTitle = target.title;
          } else {
            prev.targetAssetId = null;
            prev.targetAssetKind = null;
            prev.targetAssetSlug = null;
            prev.targetAssetTitle = null;
          }
        }

        const dnsVerified = input.dnsVerified ?? Boolean(prev.dnsVerified);
        const spfVerified = input.spfVerified ?? Boolean(prev.spfVerified);
        const dkimVerified = input.dkimVerified ?? Boolean(prev.dkimVerified);
        const dmarcVerified = input.dmarcVerified ?? Boolean(prev.dmarcVerified);
        const sslStatus = dnsVerified ? "PROVISIONED" : "PENDING";

        const saved = await tx.webPublishAsset.update({
          where: { id: existing.id },
          data: {
            status: dnsVerified ? "VERIFIED" : "PENDING_DNS",
            isPublished: dnsVerified,
            contentJson: {
              ...prev,
              dnsVerified,
              spfVerified,
              dkimVerified,
              dmarcVerified,
              sslStatus,
              lastCheckedAt: new Date().toISOString(),
            } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: existing.id,
            action: "UPDATE",
            nextJson: { dnsVerified, sslStatus, spfVerified, dkimVerified, dmarcVerified },
            reason: `Updated DNS/SSL/SPF-DKIM-DMARC verification for domain ${existing.title}`,
            actorId: session.userId,
          },
          tx
        );
        return saved;
      });
      return NextResponse.json({ asset: updated });
    }

    if (body.kind === "UPDATE_EXPERIMENT") {
      const input = z
        .object({
          assetId: z.string().min(1),
          status: z.enum(["DRAFT", "RUNNING", "PAUSED", "CONCLUDED"]).optional(),
          visitorsA: z.coerce.number().int().min(0).optional(),
          conversionsA: z.coerce.number().int().min(0).optional(),
          visitorsB: z.coerce.number().int().min(0).optional(),
          conversionsB: z.coerce.number().int().min(0).optional(),
          funnelStages: z
            .array(z.object({ stageName: z.string().min(1), visitors: z.coerce.number().int().min(0) }))
            .optional(),
        })
        .parse(body);

      const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.webPublishAsset.findFirst({
          where: {
            id: input.assetId,
            organizationId: session.organizationId,
            kind: "PAGESENSE_EXPERIMENT",
          },
        });
        if (!existing) {
          throw new TenantOwnershipError("PageSense experiment does not belong to this organization.");
        }
        const prev =
          existing.contentJson && typeof existing.contentJson === "object" && !Array.isArray(existing.contentJson)
            ? ({ ...(existing.contentJson as Record<string, unknown>) } as Record<string, unknown>)
            : {};

        const vA = input.visitorsA ?? (Number(prev.visitorsA) || 0);
        const cA = input.conversionsA ?? (Number(prev.conversionsA) || 0);
        const vB = input.visitorsB ?? (Number(prev.visitorsB) || 0);
        const cB = input.conversionsB ?? (Number(prev.conversionsB) || 0);
        if (cA > vA || cB > vB) {
          throw new Error("Conversions cannot exceed total visitors.");
        }

        const abStats = computeAbTestStatistics({
          visitorsA: vA,
          conversionsA: cA,
          visitorsB: vB,
          conversionsB: cB,
        });
        const nextStages = input.funnelStages ?? (Array.isArray(prev.funnelStages) ? prev.funnelStages : []);
        const funnelStages = computeConversionFunnelStats(
          nextStages as Array<{ stageName: string; visitors: number }>
        );

        const saved = await tx.webPublishAsset.update({
          where: { id: existing.id },
          data: {
            ...(input.status ? { status: input.status } : {}),
            contentJson: {
              ...prev,
              visitorsA: vA,
              conversionsA: cA,
              visitorsB: vB,
              conversionsB: cB,
              funnelStages: nextStages,
            } as Prisma.InputJsonValue,
            analyticsJson: abStats as unknown as Prisma.InputJsonValue,
          },
        });
        return { ...saved, abStats, funnelStages };
      });

      return NextResponse.json({ asset: result });
    }

    if (body.kind === "UPDATE_CAMPAIGN") {
      const input = z
        .object({
          campaignId: z.string().min(1),
          status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "SCHEDULED", "SENT", "ARCHIVED"]).optional(),
          budgetSpend: z.string().optional(),
          webhookUrl: z.string().nullable().optional(),
          dripSteps: z.array(z.record(z.string(), z.unknown())).optional(),
        })
        .parse(body);

      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.marketingCampaign.findFirst({
          where: {
            id: input.campaignId,
            organizationId: session.organizationId,
            kind: { in: [...MARKETING_CAMPAIGN_KINDS] },
          },
        });
        if (!existing) {
          throw new TenantOwnershipError("Marketing campaign does not belong to this organization.");
        }
        const prevCfg =
          existing.configJson && typeof existing.configJson === "object" && !Array.isArray(existing.configJson)
            ? ({ ...(existing.configJson as Record<string, unknown>) } as Record<string, unknown>)
            : {};

        if (input.budgetSpend !== undefined) {
          const b = roundMoney(parseSafeDecimal(input.budgetSpend, "Budget spend"), 2);
          if (b.lt(0)) throw new Error("Budget spend cannot be negative.");
          prevCfg.budgetSpend = b.toFixed(2);
        }
        if (input.webhookUrl !== undefined) {
          prevCfg.webhookUrl = assertSafeWebhookTargetUrl(input.webhookUrl);
        }
        if (input.dripSteps !== undefined) {
          prevCfg.dripSteps = input.dripSteps;
        }

        const saved = await tx.marketingCampaign.update({
          where: { id: existing.id },
          data: {
            ...(input.status ? { status: input.status } : {}),
            configJson: prevCfg as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "MarketingCampaign",
            entityId: existing.id,
            action: "UPDATE",
            previousJson: { status: existing.status },
            nextJson: { status: saved.status },
            reason: `Updated ${existing.kind} "${existing.name}"`,
            actorId: session.userId,
          },
          tx
        );
        return saved;
      });
      return NextResponse.json({ campaign: updated });
    }

    return NextResponse.json({ error: "Unsupported marketing update action." }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Failed to update Marketing resource", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    const type = url.searchParams.get("type") ?? "CAMPAIGN";
    if (!id) {
      return NextResponse.json({ error: "Missing id query parameter." }, { status: 400 });
    }

    if (type === "ASSET") {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.webPublishAsset.findFirst({
          where: {
            id,
            organizationId: session.organizationId,
            kind: { in: [...MARKETING_ASSET_KINDS] },
          },
        });
        if (!existing) {
          throw new TenantOwnershipError("Marketing asset does not belong to this organization.");
        }
        await tx.webPublishAsset.delete({ where: { id: existing.id } });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: existing.id,
            action: "CANCEL",
            previousJson: { kind: existing.kind, title: existing.title },
            reason: `Deleted ${existing.kind} "${existing.title}"`,
            actorId: session.userId,
          },
          tx
        );
      });
      return NextResponse.json({ deletedId: id });
    }

    await prisma.$transaction(async (tx) => {
      const existing = await tx.marketingCampaign.findFirst({
        where: {
          id,
          organizationId: session.organizationId,
          kind: { in: [...MARKETING_CAMPAIGN_KINDS] },
        },
      });
      if (!existing) {
        throw new TenantOwnershipError("Marketing campaign does not belong to this organization.");
      }
      await tx.marketingCampaign.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "MarketingCampaign",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: { kind: existing.kind, name: existing.name },
          reason: `Deleted ${existing.kind} "${existing.name}"`,
          actorId: session.userId,
        },
        tx
      );
    });
    return NextResponse.json({ deletedId: id });
  } catch (error) {
    return handleApiError(error, "Failed to delete Marketing resource", 400);
  }
}
