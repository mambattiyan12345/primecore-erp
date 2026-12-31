import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import { slugifyPublicIdentifier } from "@/lib/suites/finance-commerce-service";
import {
  assertSafeInternalRoutePath,
  assertSafeOptionalPublicUrl,
  assertSafePublicRedirectUrl,
  computeLocalListingNapScore,
  convertChatSessionToCrmLead,
  createCrmActivity,
} from "@/lib/suites/sales-suite-service";

const SALES_OPS_ASSET_KINDS = [
  "VOICE_PBX_CONFIG",
  "SALESIQ_WIDGET",
  "LOCAL_LISTING",
  "TOUCHPOINT_CARD",
  "TOUCHPOINT_QR",
  "DAP_TOUR",
] as const;

const SALES_OPS_ASSET_KIND_SET = new Set<string>(SALES_OPS_ASSET_KINDS);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");
    const activeOnly = url.searchParams.get("activeOnly") === "true";

    // Allow ANY authenticated ERP user to fetch active published DAP walkthrough tours for the shell overlay
    if (kind === "DAP_TOUR" && activeOnly) {
      const session = await requireSession(undefined, { readOnly: true });
      const tours = await prisma.webPublishAsset.findMany({
        where: {
          organizationId: session.organizationId,
          kind: "DAP_TOUR",
          isPublished: true,
        },
        orderBy: { createdAt: "asc" },
        take: 25,
      });
      return NextResponse.json({ tours });
    }

    const session = await requireSession("crm:read", { readOnly: true });

    if (kind && kind !== "JOURNEY_FLOW" && !SALES_OPS_ASSET_KIND_SET.has(kind)) {
      return NextResponse.json(
        { error: `Unsupported Sales Ops asset kind "${kind}".` },
        { status: 400 }
      );
    }

    const [assets, activities, journeyFlows, leads, deals, parties] = await Promise.all([
      kind === "JOURNEY_FLOW"
        ? Promise.resolve([])
        : prisma.webPublishAsset.findMany({
            where: {
              organizationId: session.organizationId,
              kind: kind ? kind : { in: [...SALES_OPS_ASSET_KINDS] },
            },
            orderBy: { updatedAt: "desc" },
            take: 150,
          }),
      kind === "VOICE_PBX_CONFIG" || kind === "SALESIQ_WIDGET" || !kind
        ? prisma.crmActivity.findMany({
            where: {
              organizationId: session.organizationId,
              activityType:
                kind === "VOICE_PBX_CONFIG"
                  ? "CALL_CDR"
                  : kind === "SALESIQ_WIDGET"
                  ? "CHAT_SESSION"
                  : { in: ["CALL_CDR", "CHAT_SESSION"] },
            },
            include: {
              lead: { select: { id: true, leadNumber: true, name: true } },
              deal: { select: { id: true, dealNumber: true, title: true } },
              party: { select: { id: true, code: true, name: true } },
            },
            orderBy: { createdAt: "desc" },
            take: 150,
          })
        : Promise.resolve([]),
      kind === "JOURNEY_FLOW" || !kind
        ? prisma.marketingCampaign.findMany({
            where: { organizationId: session.organizationId, kind: "JOURNEY_FLOW" },
            orderBy: { updatedAt: "desc" },
            take: 100,
          })
        : Promise.resolve([]),
      kind === "VOICE_PBX_CONFIG"
        ? prisma.crmLead.findMany({
            where: { organizationId: session.organizationId },
            select: { id: true, leadNumber: true, name: true },
            orderBy: { createdAt: "desc" },
            take: 80,
          })
        : Promise.resolve([]),
      kind === "VOICE_PBX_CONFIG"
        ? prisma.crmDeal.findMany({
            where: { organizationId: session.organizationId },
            select: { id: true, dealNumber: true, title: true },
            orderBy: { createdAt: "desc" },
            take: 80,
          })
        : Promise.resolve([]),
      kind === "VOICE_PBX_CONFIG"
        ? prisma.party.findMany({
            where: { organizationId: session.organizationId, isActive: true },
            select: { id: true, code: true, name: true },
            orderBy: { name: "asc" },
            take: 80,
          })
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      assets,
      activities,
      journeyFlows,
      leads,
      deals,
      parties,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load Sales Ops data", 500);
  }
}

async function generateUniqueAssetSlug(tx: Prisma.TransactionClient, raw: string, prefix: string) {
  const base = slugifyPublicIdentifier(raw, prefix);
  const existing = await tx.webPublishAsset.findUnique({
    where: { slug: base },
    select: { id: true },
  });
  return existing ? `${base}-${crypto.randomBytes(2).toString("hex")}` : base;
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    // Lightweight DAP tour telemetry from any authenticated user
    if (body.kind === "DAP_TELEMETRY") {
      const session = await requireSession(undefined, { readOnly: true });
      if (session.organizationStatus && session.organizationStatus !== "ACTIVE") {
        return NextResponse.json({ skipped: true });
      }
      const input = z
        .object({
          tourId: z.string().min(1),
          event: z.enum(["START", "COMPLETE", "DISMISS"]),
        })
        .parse(body);

      const tour = await prisma.webPublishAsset.findFirst({
        where: {
          id: input.tourId,
          organizationId: session.organizationId,
          kind: "DAP_TOUR",
          isPublished: true,
        },
      });
      if (!tour) {
        throw new TenantOwnershipError("DAP tour does not belong to this organization.");
      }
      const prev =
        tour.analyticsJson &&
        typeof tour.analyticsJson === "object" &&
        !Array.isArray(tour.analyticsJson)
          ? (tour.analyticsJson as Record<string, unknown>)
          : {};
      const starts = typeof prev.starts === "number" ? prev.starts : 0;
      const completions = typeof prev.completions === "number" ? prev.completions : 0;
      const dismissals = typeof prev.dismissals === "number" ? prev.dismissals : 0;

      const updated = await prisma.webPublishAsset.update({
        where: { id: tour.id },
        data: {
          analyticsJson: {
            ...prev,
            starts: input.event === "START" ? starts + 1 : starts,
            completions: input.event === "COMPLETE" ? completions + 1 : completions,
            dismissals: input.event === "DISMISS" ? dismissals + 1 : dismissals,
            lastEventAt: new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
      return NextResponse.json({ tour: updated });
    }

    const session = await requireSession("crm:write");

    if (body.kind === "VOICE_PBX_CONFIG") {
      const input = z
        .object({
          title: z.string().min(2),
          businessPhone: z.string().min(5),
          recordingDisclosure: z.string().max(400).optional(),
          ivrs: z
            .array(
              z.object({
                key: z.string().min(1).max(4),
                label: z.string().min(1),
                queueName: z.string().min(1),
              })
            )
            .default([]),
          queues: z
            .array(
              z.object({
                name: z.string().min(1),
                agents: z.string().min(1),
                ringStrategy: z.enum(["ROUND_ROBIN", "SIMULTANEOUS", "SEQUENTIAL"]).default("ROUND_ROBIN"),
                workingHours: z.string().default("09:00-18:00 IST"),
              })
            )
            .default([]),
        })
        .parse(body);

      const asset = await prisma.$transaction(async (tx) => {
        const slug = await generateUniqueAssetSlug(tx, input.title, "pbx");
        const created = await tx.webPublishAsset.create({
          data: {
            organizationId: session.organizationId,
            kind: "VOICE_PBX_CONFIG",
            slug,
            title: input.title.trim(),
            status: "PUBLISHED",
            isPublished: true,
            contentJson: {
              businessPhone: input.businessPhone.trim(),
              recordingDisclosure:
                input.recordingDisclosure?.trim() ||
                "This call may be recorded for quality and compliance training.",
              ivrs: input.ivrs,
              queues: input.queues,
            } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: created.id,
            action: "CREATE",
            nextJson: { kind: created.kind, title: created.title },
            reason: `Configured Voice PBX & IVR "${created.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ asset }, { status: 201 });
    }

    if (body.kind === "CALL_CDR") {
      const input = z
        .object({
          subject: z.string().min(2),
          direction: z.enum(["INBOUND", "OUTBOUND"]).default("OUTBOUND"),
          callerNumber: z.string().min(3),
          calleeNumber: z.string().min(3),
          durationSeconds: z.coerce.number().int().min(0).default(0),
          disposition: z.enum(["ANSWERED", "MISSED", "VOICEMAIL", "BUSY"]).default("ANSWERED"),
          queueName: z.string().optional(),
          agentName: z.string().optional(),
          notes: z.string().nullable().optional(),
          leadId: z.string().nullable().optional(),
          dealId: z.string().nullable().optional(),
          partyId: z.string().nullable().optional(),
        })
        .parse(body);

      const activity = await createCrmActivity({
        organizationId: session.organizationId,
        activityType: "CALL_CDR",
        subject: input.subject,
        notes: input.notes ?? null,
        status: "COMPLETED",
        leadId: input.leadId ?? null,
        dealId: input.dealId ?? null,
        partyId: input.partyId ?? null,
        metadataJson: {
          direction: input.direction,
          callerNumber: input.callerNumber.trim(),
          calleeNumber: input.calleeNumber.trim(),
          durationSeconds: input.durationSeconds,
          disposition: input.disposition,
          queueName: input.queueName?.trim() || "General Sales",
          agentName: input.agentName?.trim() || session.fullName,
        },
        actorId: session.userId,
      });
      return NextResponse.json({ activity }, { status: 201 });
    }

    if (body.kind === "SALESIQ_WIDGET") {
      const input = z
        .object({
          title: z.string().min(2),
          brandName: z.string().min(2),
          greetingMessage: z.string().min(2).max(300),
          routingQueue: z.string().default("Sales Desk"),
          offlineEmail: z.string().email().or(z.literal("")).optional(),
          autoTriggerSeconds: z.coerce.number().int().min(0).max(120).default(10),
        })
        .parse(body);

      const asset = await prisma.$transaction(async (tx) => {
        const slug = await generateUniqueAssetSlug(tx, input.title, "chat");
        const created = await tx.webPublishAsset.create({
          data: {
            organizationId: session.organizationId,
            kind: "SALESIQ_WIDGET",
            slug,
            title: input.title.trim(),
            status: "PUBLISHED",
            isPublished: true,
            contentJson: {
              brandName: input.brandName.trim(),
              greetingMessage: input.greetingMessage.trim(),
              routingQueue: input.routingQueue.trim(),
              offlineEmail: input.offlineEmail || null,
              autoTriggerSeconds: input.autoTriggerSeconds,
            } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: created.id,
            action: "CREATE",
            nextJson: { kind: created.kind, title: created.title },
            reason: `Created SalesIQ chat widget "${created.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ asset }, { status: 201 });
    }

    if (body.kind === "CHAT_SESSION") {
      const input = z
        .object({
          visitorName: z.string().min(2),
          visitorEmail: z.string().email().or(z.literal("")).optional(),
          visitorPhone: z.string().optional(),
          companyName: z.string().optional(),
          pageUrl: z.string().default("/pricing"),
          intentScore: z.coerce.number().int().min(0).max(100).default(65),
          estimatedValue: z.string().default("0"),
          transcript: z.string().min(2),
        })
        .parse(body);

      const activity = await createCrmActivity({
        organizationId: session.organizationId,
        activityType: "CHAT_SESSION",
        subject: `Live Chat: ${input.visitorName.trim()}`,
        notes: input.transcript.trim(),
        status: "OPEN",
        metadataJson: {
          visitorName: input.visitorName.trim(),
          visitorEmail: input.visitorEmail || null,
          visitorPhone: input.visitorPhone?.trim() || null,
          companyName: input.companyName?.trim() || null,
          pageUrl: input.pageUrl.trim(),
          intentScore: input.intentScore,
          estimatedValue: input.estimatedValue,
        },
        actorId: session.userId,
      });
      return NextResponse.json({ activity }, { status: 201 });
    }

    if (body.kind === "CONVERT_CHAT_TO_LEAD") {
      const input = z.object({ activityId: z.string().min(1) }).parse(body);
      const result = await convertChatSessionToCrmLead({
        organizationId: session.organizationId,
        activityId: input.activityId,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "LOCAL_LISTING") {
      const input = z
        .object({
          branchName: z.string().min(2),
          addressLine: z.string().min(3),
          city: z.string().min(2),
          state: z.string().min(2),
          postalCode: z.string().min(3),
          phone: z.string().min(5),
          websiteUrl: z.string().nullable().optional(),
          hours: z.string().default("Mon-Sat 09:30-19:00"),
          categories: z.string().default("Business Services"),
          directories: z
            .array(
              z.object({
                name: z.string().min(1),
                synced: z.boolean().default(false),
                napMatch: z.boolean().default(false),
              })
            )
            .optional(),
          reviews: z
            .array(
              z.object({
                id: z.string().min(1),
                author: z.string().min(1),
                rating: z.coerce.number().int().min(1).max(5),
                comment: z.string().min(1),
                source: z.string().default("Google"),
                reply: z.string().optional(),
                repliedAt: z.string().optional(),
              })
            )
            .optional(),
        })
        .parse(body);

      const safeWebsite = assertSafeOptionalPublicUrl(input.websiteUrl);
      const directories =
        input.directories && input.directories.length > 0
          ? input.directories
          : [
              { name: "Google Business Profile", synced: true, napMatch: true },
              { name: "Apple Business Connect", synced: true, napMatch: true },
              { name: "Bing Places", synced: false, napMatch: false },
              { name: "Justdial / IndiaMART", synced: true, napMatch: false },
            ];
      const napScore = computeLocalListingNapScore({
        branchName: input.branchName,
        addressLine: input.addressLine,
        city: input.city,
        phone: input.phone,
        directories,
      });

      const asset = await prisma.$transaction(async (tx) => {
        const slug = await generateUniqueAssetSlug(tx, input.branchName, "branch");
        const created = await tx.webPublishAsset.create({
          data: {
            organizationId: session.organizationId,
            kind: "LOCAL_LISTING",
            slug,
            title: input.branchName.trim(),
            status: "PUBLISHED",
            isPublished: true,
            contentJson: {
              branchName: input.branchName.trim(),
              addressLine: input.addressLine.trim(),
              city: input.city.trim(),
              state: input.state.trim(),
              postalCode: input.postalCode.trim(),
              phone: input.phone.trim(),
              websiteUrl: safeWebsite,
              hours: input.hours.trim(),
              categories: input.categories.trim(),
              directories,
              reviews: input.reviews ?? [],
            } as Prisma.InputJsonValue,
            analyticsJson: { napScore } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: created.id,
            action: "CREATE",
            nextJson: { branchName: created.title, napScore },
            reason: `Created Publish local branch listing "${created.title}" (NAP ${napScore}%)`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ asset }, { status: 201 });
    }

    if (body.kind === "LOCAL_REVIEW_ADD" || body.kind === "LOCAL_REVIEW_REPLY") {
      const input = z
        .object({
          assetId: z.string().min(1),
          reviewId: z.string().optional(),
          author: z.string().optional(),
          rating: z.coerce.number().int().min(1).max(5).optional(),
          comment: z.string().optional(),
          source: z.string().optional(),
          reply: z.string().optional(),
        })
        .parse(body);

      const existing = await prisma.webPublishAsset.findFirst({
        where: {
          id: input.assetId,
          organizationId: session.organizationId,
          kind: "LOCAL_LISTING",
        },
      });
      if (!existing) {
        throw new TenantOwnershipError("Local listing does not belong to this organization.");
      }
      const content =
        existing.contentJson &&
        typeof existing.contentJson === "object" &&
        !Array.isArray(existing.contentJson)
          ? ({ ...(existing.contentJson as Record<string, unknown>) } as Record<string, unknown>)
          : {};
      const reviews = Array.isArray(content.reviews)
        ? ([...(content.reviews as Array<Record<string, unknown>>)] as Array<Record<string, unknown>>)
        : [];

      if (body.kind === "LOCAL_REVIEW_ADD") {
        reviews.unshift({
          id: `rev_${crypto.randomBytes(4).toString("hex")}`,
          author: input.author?.trim() || "Verified Customer",
          rating: input.rating ?? 5,
          comment: input.comment?.trim() || "Great service!",
          source: input.source?.trim() || "Google Business Profile",
        });
      } else {
        const idx = reviews.findIndex((r) => r.id === input.reviewId);
        if (idx === -1) {
          return NextResponse.json({ error: "Review not found on listing." }, { status: 404 });
        }
        reviews[idx] = {
          ...reviews[idx],
          reply: input.reply?.trim() || "",
          repliedAt: new Date().toISOString(),
          repliedBy: session.fullName,
        };
      }

      const updated = await prisma.$transaction(async (tx) => {
        const saved = await tx.webPublishAsset.update({
          where: { id: existing.id },
          data: { contentJson: { ...content, reviews } as Prisma.InputJsonValue },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: existing.id,
            action: "UPDATE",
            nextJson: { action: body.kind, reviewCount: reviews.length },
            reason:
              body.kind === "LOCAL_REVIEW_ADD"
                ? `Logged customer review on local listing "${existing.title}"`
                : `Published owner reply on local listing "${existing.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return saved;
      });
      return NextResponse.json({ asset: updated });
    }

    if (body.kind === "TOUCHPOINT_CARD") {
      const input = z
        .object({
          fullName: z.string().min(2),
          slug: z.string().optional(),
          jobTitle: z.string().optional(),
          companyName: z.string().optional(),
          email: z.string().email().or(z.literal("")).optional(),
          phone: z.string().optional(),
          websiteUrl: z.string().nullable().optional(),
          address: z.string().optional(),
          bio: z.string().max(600).optional(),
          socialLinks: z
            .array(z.object({ label: z.string().min(1), url: z.string().min(1) }))
            .optional(),
        })
        .parse(body);

      const safeWebsite = assertSafeOptionalPublicUrl(input.websiteUrl);
      const safeSocialLinks = (input.socialLinks ?? []).map((link) => ({
        label: link.label.trim(),
        url: assertSafePublicRedirectUrl(link.url),
      }));

      const asset = await prisma.$transaction(async (tx) => {
        const slug = await generateUniqueAssetSlug(tx, input.slug || input.fullName, "card");
        const created = await tx.webPublishAsset.create({
          data: {
            organizationId: session.organizationId,
            kind: "TOUCHPOINT_CARD",
            slug,
            title: input.fullName.trim(),
            status: "PUBLISHED",
            isPublished: true,
            contentJson: {
              fullName: input.fullName.trim(),
              jobTitle: input.jobTitle?.trim() || null,
              companyName: input.companyName?.trim() || null,
              email: input.email || null,
              phone: input.phone?.trim() || null,
              websiteUrl: safeWebsite,
              address: input.address?.trim() || null,
              bio: input.bio?.trim() || null,
              socialLinks: safeSocialLinks,
            } as Prisma.InputJsonValue,
            analyticsJson: { views: 0 } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: created.id,
            action: "CREATE",
            nextJson: { kind: created.kind, slug: created.slug, title: created.title },
            reason: `Published TouchPoint digital business card /p/card/${created.slug}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json(
        { asset, publicUrl: `/p/card/${asset.slug}` },
        { status: 201 }
      );
    }

    if (body.kind === "TOUCHPOINT_QR") {
      const input = z
        .object({
          title: z.string().min(2),
          slug: z.string().optional(),
          targetUrl: z.string().min(1),
          campaignTag: z.string().optional(),
          description: z.string().optional(),
        })
        .parse(body);

      const safeTargetUrl = assertSafePublicRedirectUrl(input.targetUrl);

      const asset = await prisma.$transaction(async (tx) => {
        const slug = await generateUniqueAssetSlug(tx, input.slug || input.title, "qr");
        const created = await tx.webPublishAsset.create({
          data: {
            organizationId: session.organizationId,
            kind: "TOUCHPOINT_QR",
            slug,
            title: input.title.trim(),
            status: "PUBLISHED",
            isPublished: true,
            contentJson: {
              targetUrl: safeTargetUrl,
              campaignTag: input.campaignTag?.trim() || null,
              description: input.description?.trim() || null,
            } as Prisma.InputJsonValue,
            analyticsJson: { scanCount: 0 } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: created.id,
            action: "CREATE",
            nextJson: { kind: created.kind, slug: created.slug, targetUrl: safeTargetUrl },
            reason: `Created TouchPoint Dynamic QR /p/qr/${created.slug}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json(
        { asset, publicUrl: `/p/qr/${asset.slug}` },
        { status: 201 }
      );
    }

    if (body.kind === "DAP_TOUR") {
      const input = z
        .object({
          title: z.string().min(2),
          targetRoute: z.string().startsWith("/"),
          description: z.string().optional(),
          audienceRole: z.string().default("ALL"),
          isPublished: z.boolean().default(true),
          steps: z
            .array(
              z.object({
                id: z.string().min(1),
                title: z.string().min(2),
                body: z.string().min(2),
                routeHref: z.string().startsWith("/"),
                targetHint: z.string().optional(),
              })
            )
            .min(1),
        })
        .parse(body);

      const safeTargetRoute = assertSafeInternalRoutePath(input.targetRoute, "Target route");
      const safeSteps = input.steps.map((step) => ({
        ...step,
        routeHref: assertSafeInternalRoutePath(step.routeHref, `Step "${step.title}" route`),
      }));

      const asset = await prisma.$transaction(async (tx) => {
        const slug = await generateUniqueAssetSlug(tx, input.title, "tour");
        const created = await tx.webPublishAsset.create({
          data: {
            organizationId: session.organizationId,
            kind: "DAP_TOUR",
            slug,
            title: input.title.trim(),
            status: input.isPublished ? "PUBLISHED" : "DRAFT",
            isPublished: input.isPublished,
            contentJson: {
              targetRoute: safeTargetRoute,
              description: input.description?.trim() || "",
              audienceRole: input.audienceRole,
              steps: safeSteps,
            } as Prisma.InputJsonValue,
            analyticsJson: { starts: 0, completions: 0, dismissals: 0 } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: created.id,
            action: "CREATE",
            nextJson: { title: created.title, stepCount: input.steps.length, isPublished: created.isPublished },
            reason: `Created DAP interactive product tour "${created.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ asset }, { status: 201 });
    }

    if (body.kind === "JOURNEY_FLOW") {
      const input = z
        .object({
          name: z.string().min(2),
          channel: z.string().default("OMNICHANNEL"),
          status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).default("DRAFT"),
          trigger: z.object({
            type: z.enum([
              "LEAD_CREATED",
              "DEAL_WON",
              "INVOICE_OVERDUE",
              "BOOKING_CONFIRMED",
              "FORM_SUBMITTED",
              "LOYALTY_TIER_UPGRADE",
            ]),
            label: z.string().min(2),
          }),
          nodes: z
            .array(
              z.object({
                id: z.string().min(1),
                nodeType: z.enum(["TRIGGER", "CONDITION_BRANCH", "ACTION", "DELAY"]),
                title: z.string().min(2),
                channel: z
                  .enum(["EMAIL", "SMS", "WHATSAPP", "CRM_TASK", "WEBHOOK"])
                  .optional(),
                configSummary: z.string().min(1),
                branchTrueLabel: z.string().optional(),
                branchFalseLabel: z.string().optional(),
              })
            )
            .min(1),
        })
        .parse(body);

      const flow = await prisma.$transaction(async (tx) => {
        const created = await tx.marketingCampaign.create({
          data: {
            organizationId: session.organizationId,
            kind: "JOURNEY_FLOW",
            name: input.name.trim(),
            channel: input.channel.trim().toUpperCase(),
            status: input.status,
            configJson: {
              trigger: input.trigger,
              nodes: input.nodes,
            } as Prisma.InputJsonValue,
            metricsJson: {
              totalRuns: 0,
              completedRuns: 0,
              activeContacts: 0,
              executions: [],
            } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "MarketingCampaign",
            entityId: created.id,
            action: "CREATE",
            nextJson: { name: created.name, status: created.status, nodeCount: input.nodes.length },
            reason: `Created CommandCenter journey flow "${created.name}"`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ journeyFlow: flow }, { status: 201 });
    }

    if (body.kind === "RUN_JOURNEY_FLOW") {
      const input = z
        .object({
          flowId: z.string().min(1),
          triggerSubject: z.string().min(2).default("Sample Customer Contact"),
        })
        .parse(body);

      const flow = await prisma.marketingCampaign.findFirst({
        where: {
          id: input.flowId,
          organizationId: session.organizationId,
          kind: "JOURNEY_FLOW",
        },
      });
      if (!flow) {
        throw new TenantOwnershipError("Journey flow does not belong to this organization.");
      }

      const cfg =
        flow.configJson && typeof flow.configJson === "object" && !Array.isArray(flow.configJson)
          ? (flow.configJson as Record<string, unknown>)
          : {};
      const nodes = Array.isArray(cfg.nodes) ? cfg.nodes : [];
      const prevMetrics =
        flow.metricsJson &&
        typeof flow.metricsJson === "object" &&
        !Array.isArray(flow.metricsJson)
          ? (flow.metricsJson as Record<string, unknown>)
          : {};
      const prevRuns = typeof prevMetrics.totalRuns === "number" ? prevMetrics.totalRuns : 0;
      const prevCompleted =
        typeof prevMetrics.completedRuns === "number" ? prevMetrics.completedRuns : 0;
      const prevExecs = Array.isArray(prevMetrics.executions)
        ? (prevMetrics.executions as Array<Record<string, unknown>>)
        : [];

      const execRecord = {
        id: `run_${crypto.randomBytes(4).toString("hex")}`,
        executedAt: new Date().toISOString(),
        actorName: session.fullName,
        triggerSubject: input.triggerSubject.trim(),
        status: flow.status === "ACTIVE" ? "COMPLETED" : "SIMULATED",
        stepsExecuted: nodes.length,
        summary: `Executed ${nodes.length} journey nodes for ${input.triggerSubject.trim()}`,
      };

      const updated = await prisma.$transaction(async (tx) => {
        const saved = await tx.marketingCampaign.update({
          where: { id: flow.id },
          data: {
            metricsJson: {
              ...prevMetrics,
              totalRuns: prevRuns + 1,
              completedRuns: prevCompleted + 1,
              activeContacts: prevRuns + 1,
              executions: [execRecord, ...prevExecs].slice(0, 30),
            } as Prisma.InputJsonValue,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "MarketingCampaign",
            entityId: flow.id,
            action: "POST",
            nextJson: execRecord,
            reason: `Executed CommandCenter journey "${flow.name}" (${execRecord.status})`,
            actorId: session.userId,
          },
          tx
        );
        return saved;
      });
      return NextResponse.json({ journeyFlow: updated, execution: execRecord });
    }

    return NextResponse.json({ error: "Unsupported Sales Ops action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Sales Ops operation failed", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "JOURNEY_FLOW") {
      const input = z
        .object({
          flowId: z.string().min(1),
          status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).optional(),
          name: z.string().min(2).optional(),
        })
        .parse(body);

      const existing = await prisma.marketingCampaign.findFirst({
        where: {
          id: input.flowId,
          organizationId: session.organizationId,
          kind: "JOURNEY_FLOW",
        },
      });
      if (!existing) {
        throw new TenantOwnershipError("Journey flow does not belong to this organization.");
      }

      const updated = await prisma.$transaction(async (tx) => {
        const saved = await tx.marketingCampaign.update({
          where: { id: existing.id },
          data: {
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "MarketingCampaign",
            entityId: saved.id,
            action: "UPDATE",
            previousJson: { status: existing.status },
            nextJson: { status: saved.status },
            reason: `Updated journey flow "${saved.name}" -> ${saved.status}`,
            actorId: session.userId,
          },
          tx
        );
        return saved;
      });
      return NextResponse.json({ journeyFlow: updated });
    }

    if (body.kind === "WEB_ASSET") {
      const input = z
        .object({
          assetId: z.string().min(1),
          title: z.string().min(2).optional(),
          isPublished: z.boolean().optional(),
          contentJson: z.record(z.string(), z.unknown()).optional(),
        })
        .parse(body);

      const existing = await prisma.webPublishAsset.findFirst({
        where: {
          id: input.assetId,
          organizationId: session.organizationId,
          kind: { in: [...SALES_OPS_ASSET_KINDS] },
        },
      });
      if (!existing) {
        throw new TenantOwnershipError("Sales Ops asset does not belong to this organization.");
      }

      const prevContent =
        existing.contentJson &&
        typeof existing.contentJson === "object" &&
        !Array.isArray(existing.contentJson)
          ? (existing.contentJson as Record<string, unknown>)
          : {};

      let sanitizedContent: Record<string, unknown> | undefined = input.contentJson
        ? { ...prevContent, ...input.contentJson }
        : undefined;
      let nextAnalytics: Record<string, unknown> | undefined;

      if (sanitizedContent) {
        if (existing.kind === "TOUCHPOINT_QR") {
          const targetUrl = assertSafePublicRedirectUrl(
            typeof sanitizedContent.targetUrl === "string" ? sanitizedContent.targetUrl : ""
          );
          sanitizedContent = { ...sanitizedContent, targetUrl };
        }
        if (existing.kind === "TOUCHPOINT_CARD" || existing.kind === "LOCAL_LISTING") {
          if (sanitizedContent.websiteUrl !== undefined && sanitizedContent.websiteUrl !== null) {
            if (typeof sanitizedContent.websiteUrl !== "string") {
              throw new Error("Website URL must be a valid http:// or https:// string.");
            }
            sanitizedContent = {
              ...sanitizedContent,
              websiteUrl: assertSafeOptionalPublicUrl(sanitizedContent.websiteUrl),
            };
          }
          if (existing.kind === "TOUCHPOINT_CARD" && sanitizedContent.socialLinks !== undefined) {
            if (!Array.isArray(sanitizedContent.socialLinks)) {
              throw new Error("Social links must be an array.");
            }
            sanitizedContent = {
              ...sanitizedContent,
              socialLinks: (
                sanitizedContent.socialLinks as Array<{ label?: unknown; url?: unknown }>
              ).map((link) => ({
                label: String(link?.label ?? "").trim(),
                url: assertSafePublicRedirectUrl(
                  typeof link?.url === "string" ? link.url : ""
                ),
              })),
            };
          }
        }
        if (existing.kind === "DAP_TOUR") {
          if (sanitizedContent.targetRoute !== undefined) {
            if (typeof sanitizedContent.targetRoute !== "string") {
              throw new Error("DAP targetRoute must be a valid internal path string.");
            }
            sanitizedContent = {
              ...sanitizedContent,
              targetRoute: assertSafeInternalRoutePath(sanitizedContent.targetRoute, "Target route"),
            };
          }
          if (sanitizedContent.steps !== undefined) {
            if (!Array.isArray(sanitizedContent.steps) || sanitizedContent.steps.length === 0) {
              throw new Error("DAP tour steps must be a non-empty array.");
            }
            sanitizedContent = {
              ...sanitizedContent,
              steps: (sanitizedContent.steps as Array<Record<string, unknown>>).map((step, idx) => ({
                ...step,
                routeHref: assertSafeInternalRoutePath(
                  typeof step?.routeHref === "string" ? step.routeHref : "",
                  `Step #${idx + 1} route`
                ),
              })),
            };
          }
        }
        if (existing.kind === "LOCAL_LISTING") {
          const napScore = computeLocalListingNapScore(sanitizedContent as never);
          const prevAn =
            existing.analyticsJson &&
            typeof existing.analyticsJson === "object" &&
            !Array.isArray(existing.analyticsJson)
              ? (existing.analyticsJson as Record<string, unknown>)
              : {};
          nextAnalytics = { ...prevAn, napScore };
        }
      }

      const updated = await prisma.$transaction(async (tx) => {
        const saved = await tx.webPublishAsset.update({
          where: { id: existing.id },
          data: {
            ...(input.title !== undefined ? { title: input.title.trim() } : {}),
            ...(input.isPublished !== undefined
              ? {
                  isPublished: input.isPublished,
                  status: input.isPublished ? "PUBLISHED" : "DRAFT",
                }
              : {}),
            ...(sanitizedContent !== undefined
              ? { contentJson: sanitizedContent as Prisma.InputJsonValue }
              : {}),
            ...(nextAnalytics !== undefined
              ? { analyticsJson: nextAnalytics as Prisma.InputJsonValue }
              : {}),
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "WebPublishAsset",
            entityId: existing.id,
            action: "UPDATE",
            previousJson: { title: existing.title, isPublished: existing.isPublished, kind: existing.kind },
            nextJson: { title: saved.title, isPublished: saved.isPublished, kind: saved.kind },
            reason: `Updated Sales Ops ${existing.kind} asset "${saved.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return saved;
      });
      return NextResponse.json({ asset: updated });
    }

    return NextResponse.json({ error: "Unsupported Sales Ops update kind" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Sales Ops update failed", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const url = new URL(req.url);
    const target = url.searchParams.get("target") ?? "ASSET";
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id query parameter is required." }, { status: 400 });
    }

    if (target === "JOURNEY_FLOW") {
      const existing = await prisma.marketingCampaign.findFirst({
        where: { id, organizationId: session.organizationId, kind: "JOURNEY_FLOW" },
        select: { id: true, name: true },
      });
      if (!existing) {
        throw new TenantOwnershipError("Journey flow does not belong to this organization.");
      }
      await prisma.$transaction(async (tx) => {
        await tx.marketingCampaign.delete({ where: { id: existing.id } });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "MarketingCampaign",
            entityId: existing.id,
            action: "CANCEL",
            previousJson: existing,
            reason: `Deleted CommandCenter journey flow "${existing.name}"`,
            actorId: session.userId,
          },
          tx
        );
      });
      return NextResponse.json({ deleted: true });
    }

    const existing = await prisma.webPublishAsset.findFirst({
      where: {
        id,
        organizationId: session.organizationId,
        kind: { in: [...SALES_OPS_ASSET_KINDS] },
      },
      select: { id: true, kind: true, slug: true, title: true },
    });
    if (!existing) {
      throw new TenantOwnershipError("Sales Ops asset does not belong to this organization.");
    }
    await prisma.$transaction(async (tx) => {
      await tx.webPublishAsset.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "WebPublishAsset",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: existing,
          reason: `Deleted Sales Ops ${existing.kind} asset "${existing.title}"`,
          actorId: session.userId,
        },
        tx
      );
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete Sales Ops asset", 400);
  }
}
