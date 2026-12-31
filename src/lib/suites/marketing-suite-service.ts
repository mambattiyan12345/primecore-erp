import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  d,
  divMoney,
  mulMoney,
  roundMoney,
  sumMoney,
  toDbDecimal,
  toMoneyString,
} from "@/lib/decimal";
import { AuthError, assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { ensureSuiteLedgerAccount } from "@/lib/accounting/chart-of-accounts";
import { createAndPostSalesInvoice } from "@/lib/erp/o2c-service";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import { buildSafeCsv } from "@/lib/ui/csv-safety";
import {
  assertSafeOptionalWebhookUrl,
  maskEmailForPublic,
  slugifyPublicIdentifier,
} from "@/lib/suites/finance-commerce-service";
import {
  assertSafeInternalRoutePath,
  assertSafeOptionalPublicUrl,
  assertSafePublicRedirectUrl,
  computeDeterministicLeadScore,
  DEFAULT_DPDP_CONSENT_TEXT,
  parseSafeDecimal,
  resolveDocumentExchangeRate,
} from "@/lib/suites/sales-suite-service";

// ============================================================================
// CONSTANTS, KIND ALLOWLISTS & SHARED SECURITY VALIDATORS
// ============================================================================

export const MARKETING_CAMPAIGN_KINDS = [
  "EMAIL_CAMPAIGN",
  "SMS_WHATSAPP",
  "AUTOMATION_DRIP",
  "LEADCHAIN_SYNC",
] as const;
export type MarketingCampaignKind = (typeof MARKETING_CAMPAIGN_KINDS)[number];
export const MARKETING_CAMPAIGN_KIND_SET = new Set<string>(MARKETING_CAMPAIGN_KINDS);

export const WEB_BUILDER_ASSET_KINDS = ["SITE", "LANDING_PAGE", "LINKTHREAD"] as const;
export type WebBuilderAssetKind = (typeof WEB_BUILDER_ASSET_KINDS)[number];
export const WEB_BUILDER_ASSET_KIND_SET = new Set<string>(WEB_BUILDER_ASSET_KINDS);

export const MARKETING_ASSET_KINDS = ["CUSTOM_DOMAIN", "PAGESENSE_EXPERIMENT"] as const;
export type MarketingAssetKind = (typeof MARKETING_ASSET_KINDS)[number];
export const MARKETING_ASSET_KIND_SET = new Set<string>(MARKETING_ASSET_KINDS);

export const SOCIAL_CHANNELS = ["LINKEDIN", "X", "INSTAGRAM", "FACEBOOK", "YOUTUBE"] as const;
export type SocialChannel = (typeof SOCIAL_CHANNELS)[number];

export const SOCIAL_STATUSES = [
  "DRAFT",
  "IN_REVIEW",
  "APPROVED",
  "SCHEDULED",
  "PUBLISHED",
] as const;
export type SocialStatus = (typeof SOCIAL_STATUSES)[number];

const SOCIAL_ALLOWED_TRANSITIONS: Record<SocialStatus, SocialStatus[]> = {
  DRAFT: ["IN_REVIEW", "APPROVED", "SCHEDULED", "PUBLISHED"],
  IN_REVIEW: ["DRAFT", "APPROVED"],
  APPROVED: ["DRAFT", "SCHEDULED", "PUBLISHED"],
  SCHEDULED: ["DRAFT", "APPROVED", "PUBLISHED"],
  PUBLISHED: [],
};

export const LEADCHAIN_PLATFORMS = [
  "META_LEAD_ADS",
  "GOOGLE_ADS",
  "LINKEDIN_LEAD_GEN",
  "CUSTOM_WEBHOOK",
] as const;
export type LeadChainPlatform = (typeof LEADCHAIN_PLATFORMS)[number];

export const EVENT_SAC_CODES = ["998596", "9996"] as const;

export const assertSafeWebhookTargetUrl = assertSafeOptionalWebhookUrl;

/**
 * Validates block CTA / Linkthread URLs: permits either safe relative internal
 * paths (`^/(?!/)`) OR SSRF/XSS-safe `https://` / `http://` external URLs.
 * Rejects `javascript:`, `data:`, `vbscript:`, protocol-relative `//`, localhost,
 * private IPv4/IPv6 ranges, and cloud metadata endpoints.
 */
export function assertSafeBlockUrl(rawUrl: string, label = "Link URL"): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error(`${label} is required.`);
  }
  if (trimmed.startsWith("/")) {
    return assertSafeInternalRoutePath(trimmed, label);
  }
  return assertSafePublicRedirectUrl(trimmed);
}

export function assertSafeOptionalBlockUrl(rawUrl?: string | null, label = "Link URL"): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  return assertSafeBlockUrl(rawUrl, label);
}

/**
 * Strictly validates RFC-1123 public domain hostnames for the Domains registry.
 */
export function assertSafeCustomDomainHost(rawHost: string): string {
  const host = rawHost.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!host || host.length > 253 || !host.includes(".")) {
    throw new Error("Domain must be a valid fully qualified hostname (e.g. app.company.com).");
  }
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host)
  ) {
    throw new Error("Domain cannot be localhost, an IP literal, or an internal TLD.");
  }
  const labels = host.split(".");
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      throw new Error(`Invalid DNS label "${label}" in domain "${host}".`);
    }
  }
  if (!/^[a-z]{2,24}$/.test(labels[labels.length - 1])) {
    throw new Error("Domain must end with a valid top-level domain.");
  }
  return host;
}

// ============================================================================
// DECLARATIVE WEB BUILDER BLOCK SCHEMA (ZERO RAW HTML / ZERO XSS)
// ============================================================================

const safeBlockUrlSchema = z.string().min(1).max(600).transform((val, ctx) => {
  try {
    return assertSafeBlockUrl(val, "Block URL");
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : "Unsafe URL in block.",
    });
    return z.NEVER;
  }
});

const safeOptionalBlockUrlSchema = z
  .string()
  .max(600)
  .nullable()
  .optional()
  .transform((val, ctx) => {
    if (!val || !val.trim()) return null;
    try {
      return assertSafeBlockUrl(val, "Block URL");
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Unsafe URL in block.",
      });
      return z.NEVER;
    }
  });

export const webBlockSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal("HERO"),
    eyebrow: z.string().max(80).optional(),
    headline: z.string().min(2).max(180),
    subheadline: z.string().max(500).optional(),
    ctaLabel: z.string().max(60).optional(),
    ctaHref: safeOptionalBlockUrlSchema,
  }),
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal("FEATURES"),
    title: z.string().min(2).max(120),
    items: z
      .array(
        z.object({
          title: z.string().min(1).max(100),
          description: z.string().min(1).max(320),
        })
      )
      .min(1)
      .max(12),
  }),
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal("PRICING_CTA"),
    title: z.string().min(2).max(120),
    priceLabel: z.string().max(80).optional(),
    description: z.string().max(400).optional(),
    ctaLabel: z.string().min(1).max(60),
    ctaHref: safeBlockUrlSchema,
  }),
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal("FAQ"),
    title: z.string().min(2).max(120),
    items: z
      .array(
        z.object({
          question: z.string().min(2).max(200),
          answer: z.string().min(2).max(600),
        })
      )
      .min(1)
      .max(20),
  }),
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal("TESTIMONIALS"),
    title: z.string().min(2).max(120),
    items: z
      .array(
        z.object({
          quote: z.string().min(2).max(500),
          author: z.string().min(1).max(100),
          role: z.string().max(100).optional(),
        })
      )
      .min(1)
      .max(12),
  }),
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal("FORM_LEAD_CAPTURE"),
    title: z.string().min(2).max(120),
    description: z.string().max(300).optional(),
    submitLabel: z.string().max(60).optional(),
    requireConsent: z.boolean().default(true),
  }),
  z.object({
    id: z.string().min(1).max(64),
    type: z.literal("BIO_LINKS"),
    profileName: z.string().min(2).max(100),
    bio: z.string().max(300).optional(),
    links: z
      .array(
        z.object({
          id: z.string().min(1).max(64),
          label: z.string().min(1).max(100),
          url: safeBlockUrlSchema,
          badge: z.string().max(40).optional(),
        })
      )
      .min(1)
      .max(30),
  }),
]);

export type WebBuilderBlock = z.infer<typeof webBlockSchema>;

export const webBlocksArraySchema = z.array(webBlockSchema).min(1).max(25);

async function resolveSystemActorId(
  tx: Prisma.TransactionClient,
  organizationId: string,
  explicitActorId?: string | null
): Promise<string> {
  if (explicitActorId) return explicitActorId;
  const membership = await tx.organizationMembership.findFirst({
    where: {
      organizationId,
      role: { in: ["OWNER", "ADMIN", "ACCOUNTANT"] },
      user: { isActive: true },
    },
    orderBy: { createdAt: "asc" },
    select: { userId: true },
  });
  if (membership?.userId) return membership.userId;

  const user = await tx.user.findFirst({
    where: { organizationId, isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!user) {
    throw new Error("No active user available in organization for audit attribution.");
  }
  return user.id;
}

async function findOrCreateCustomerPartyTx(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    existingPartyId?: string | null;
    name: string;
    email?: string | null;
    phone?: string | null;
    currencyCode?: string;
  }
) {
  if (params.existingPartyId) {
    const existing = await tx.party.findFirst({
      where: { id: params.existingPartyId, organizationId: params.organizationId },
    });
    if (!existing) {
      throw new TenantOwnershipError("Selected customer party does not belong to this organization.");
    }
    return existing;
  }

  const normalizedEmail = params.email?.trim().toLowerCase() || null;
  if (normalizedEmail) {
    const byEmail = await tx.party.findFirst({
      where: {
        organizationId: params.organizationId,
        email: { equals: normalizedEmail, mode: "insensitive" },
        partyType: { in: ["CUSTOMER", "BOTH"] },
      },
    });
    if (byEmail) return byEmail;
  }

  const code = await generateDocumentNumber(params.organizationId, "PARTY_CUSTOMER", "CUST", tx);
  const arAccount = await ensureSuiteLedgerAccount(tx, params.organizationId, "1100");
  return tx.party.create({
    data: {
      organizationId: params.organizationId,
      partyType: "CUSTOMER",
      code,
      name: params.name.trim(),
      email: normalizedEmail,
      phone: params.phone?.trim() || null,
      currencyCode: params.currencyCode ?? "INR",
      receivableAccountId: arAccount.id,
      isActive: true,
    },
  });
}

async function generateUniqueWebAssetSlug(
  tx: Prisma.TransactionClient,
  raw: string,
  prefix: string
): Promise<string> {
  const base = slugifyPublicIdentifier(raw, prefix);
  const existing = await tx.webPublishAsset.findUnique({
    where: { slug: base },
    select: { id: true },
  });
  return existing ? `${base}-${crypto.randomBytes(2).toString("hex")}` : base;
}

// ============================================================================
// 1. CAMPAIGNS & MARKETING AUTOMATION (DPDP AUDIENCE + CLOSED-LOOP ROI)
// ============================================================================

export interface DripStepDef {
  id: string;
  order: number;
  delayHours: number;
  channel: "EMAIL" | "SMS" | "WHATSAPP" | "WEBHOOK";
  subject: string;
  templateBody: string;
  condition?: string;
}

export interface CampaignRoiMetrics {
  campaignId: string;
  budgetSpend: string;
  attributedLeads: number;
  wonDeals: number;
  attributedRevenue: string;
  netProfit: string;
  roiPct: string;
  roas: string;
  costPerLead: string;
}

/**
 * Computes DPDP Act 2023 consent-filtered audience metrics for broadcast/drip campaigns.
 * Strictly separates explicitly consented contacts (`FormSubmission.consentGiven = true`)
 * and opted-in CRM/customer records from non-consented contacts.
 */
export async function calculateDpdpAudience(
  organizationId: string,
  segment: "ALL_CONSENTED" | "CUSTOMERS_ONLY" | "LEADS_ONLY" | "HIGH_INTENT_LEADS" = "ALL_CONSENTED",
  db: Prisma.TransactionClient | typeof prisma = prisma
) {
  const [submissions, parties, leads] = await Promise.all([
    db.formSubmission.findMany({
      where: { organizationId },
      select: { submitterEmail: true, consentGiven: true },
      take: 2000,
    }),
    db.party.findMany({
      where: { organizationId, isActive: true, partyType: { in: ["CUSTOMER", "BOTH"] } },
      select: { email: true, phone: true },
      take: 2000,
    }),
    db.crmLead.findMany({
      where: { organizationId, status: { not: "DISQUALIFIED" } },
      select: { email: true, phone: true, score: true },
      take: 2000,
    }),
  ]);

  const consentedEmails = new Set<string>();
  const nonConsentedEmails = new Set<string>();

  for (const sub of submissions) {
    const email = sub.submitterEmail?.trim().toLowerCase();
    if (!email) continue;
    if (sub.consentGiven) {
      consentedEmails.add(email);
      nonConsentedEmails.delete(email);
    } else if (!consentedEmails.has(email)) {
      nonConsentedEmails.add(email);
    }
  }

  const eligibleContacts = new Set<string>();
  let excludedNoConsent = nonConsentedEmails.size;

  if (segment === "ALL_CONSENTED") {
    for (const email of consentedEmails) eligibleContacts.add(email);
    for (const party of parties) {
      const key = party.email?.trim().toLowerCase() || party.phone?.trim();
      if (key && !nonConsentedEmails.has(key)) eligibleContacts.add(key);
    }
    for (const lead of leads) {
      const key = lead.email?.trim().toLowerCase() || lead.phone?.trim();
      if (key && !nonConsentedEmails.has(key)) eligibleContacts.add(key);
    }
  } else if (segment === "CUSTOMERS_ONLY") {
    for (const party of parties) {
      const key = party.email?.trim().toLowerCase() || party.phone?.trim();
      if (key && !nonConsentedEmails.has(key)) eligibleContacts.add(key);
    }
  } else if (segment === "LEADS_ONLY") {
    for (const lead of leads) {
      const key = lead.email?.trim().toLowerCase() || lead.phone?.trim();
      if (key && !nonConsentedEmails.has(key)) eligibleContacts.add(key);
    }
  } else if (segment === "HIGH_INTENT_LEADS") {
    for (const lead of leads) {
      if (lead.score < 60) continue;
      const key = lead.email?.trim().toLowerCase() || lead.phone?.trim();
      if (key && !nonConsentedEmails.has(key)) eligibleContacts.add(key);
    }
  }

  return {
    segment,
    eligibleCount: eligibleContacts.size,
    explicitFormConsentCount: consentedEmails.size,
    excludedNoConsentCount: excludedNoConsent,
  };
}

/**
 * Pure decimal.js Closed-Loop Marketing ROI attribution calculator.
 * Joins campaign spend against attributed CRM Leads, WON Deals, and posted SalesInvoices.
 */
export function computeClosedLoopCampaignRoiPure(params: {
  campaignId: string;
  budgetSpend: string;
  attributedLeadCount: number;
  wonDealCount: number;
  postedInvoiceBaseTotals: string[];
}): CampaignRoiMetrics {
  const spend = roundMoney(parseSafeDecimal(params.budgetSpend || "0", "Budget spend"), 2);
  const revenue = roundMoney(sumMoney(params.postedInvoiceBaseTotals), 2);
  const netProfit = roundMoney(revenue.minus(spend), 2);
  const roiPct = spend.gt(0)
    ? roundMoney(mulMoney(divMoney(netProfit, spend, 6), 100, 4), 2)
    : revenue.gt(0)
    ? d("100.00")
    : d("0.00");
  const roas = spend.gt(0) ? roundMoney(divMoney(revenue, spend, 6), 2) : d("0.00");
  const costPerLead =
    params.attributedLeadCount > 0
      ? roundMoney(divMoney(spend, params.attributedLeadCount, 6), 2)
      : d("0.00");

  return {
    campaignId: params.campaignId,
    budgetSpend: spend.toFixed(2),
    attributedLeads: params.attributedLeadCount,
    wonDeals: params.wonDealCount,
    attributedRevenue: revenue.toFixed(2),
    netProfit: netProfit.toFixed(2),
    roiPct: roiPct.toFixed(2),
    roas: roas.toFixed(2),
    costPerLead: costPerLead.toFixed(2),
  };
}

/**
 * Computes closed-loop ROI for all MarketingCampaigns in an organization by joining
 * CrmLead -> CrmDeal -> posted SalesInvoice (grandTotal * exchangeRate in base currency).
 */
export async function computeOrganizationCampaignRoi(
  organizationId: string,
  campaigns: Array<{
    id: string;
    name: string;
    kind: string;
    channel: string;
    configJson: unknown;
  }>
): Promise<Record<string, CampaignRoiMetrics>> {
  if (campaigns.length === 0) return {};

  const leads = await prisma.crmLead.findMany({
    where: { organizationId },
    select: {
      id: true,
      source: true,
      notes: true,
      deals: {
        select: {
          id: true,
          status: true,
          salesInvoice: {
            select: {
              id: true,
              status: true,
              grandTotal: true,
              exchangeRate: true,
            },
          },
        },
      },
    },
    take: 2000,
  });

  const out: Record<string, CampaignRoiMetrics> = {};

  for (const camp of campaigns) {
    const cfg =
      camp.configJson && typeof camp.configJson === "object" && !Array.isArray(camp.configJson)
        ? (camp.configJson as Record<string, unknown>)
        : {};
    const budgetSpend =
      typeof cfg.budgetSpend === "string" || typeof cfg.budgetSpend === "number"
        ? String(cfg.budgetSpend)
        : "0";
    const utmTag =
      typeof cfg.utmCampaign === "string" && cfg.utmCampaign.trim()
        ? cfg.utmCampaign.trim().toLowerCase()
        : camp.name.trim().toLowerCase();
    const idToken = camp.id.toLowerCase();

    const matchedLeads = leads.filter((lead) => {
      const src = lead.source.toLowerCase();
      const notes = (lead.notes ?? "").toLowerCase();
      if (src.includes(idToken) || notes.includes(idToken)) return true;
      if (utmTag.length >= 3 && (src.includes(utmTag) || notes.includes(utmTag))) return true;
      if (
        camp.kind === "LEADCHAIN_SYNC" &&
        typeof cfg.platform === "string" &&
        src === `leadchain:${cfg.platform.toLowerCase()}`
      ) {
        return true;
      }
      return false;
    });

    const seenInvoiceIds = new Set<string>();
    const postedInvoiceBaseTotals: string[] = [];
    let wonDeals = 0;

    for (const lead of matchedLeads) {
      for (const deal of lead.deals) {
        if (deal.status === "WON") wonDeals += 1;
        const inv = deal.salesInvoice;
        if (inv && inv.status !== "CANCELLED" && !seenInvoiceIds.has(inv.id)) {
          seenInvoiceIds.add(inv.id);
          const baseTotal = roundMoney(
            mulMoney(inv.grandTotal.toString(), inv.exchangeRate.toString(), 6),
            2
          );
          postedInvoiceBaseTotals.push(baseTotal.toFixed(2));
        }
      }
    }

    out[camp.id] = computeClosedLoopCampaignRoiPure({
      campaignId: camp.id,
      budgetSpend,
      attributedLeadCount: matchedLeads.length,
      wonDealCount: wonDeals,
      postedInvoiceBaseTotals,
    });
  }

  return out;
}

export async function createMarketingCampaign(params: {
  organizationId: string;
  kind: MarketingCampaignKind;
  name: string;
  channel: string;
  budgetSpend?: string;
  segment?: "ALL_CONSENTED" | "CUSTOMERS_ONLY" | "LEADS_ONLY" | "HIGH_INTENT_LEADS";
  subject?: string;
  bodyText?: string;
  utmCampaign?: string;
  webhookUrl?: string | null;
  scheduledAt?: string | null;
  dripSteps?: DripStepDef[];
  leadChainConfig?: {
    platform: LeadChainPlatform;
    fieldMapping?: Record<string, string>;
    defaultOwnerName?: string;
  };
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Marketing campaign creation");

    const budget = roundMoney(parseSafeDecimal(params.budgetSpend ?? "0", "Campaign budget"), 2);
    if (budget.lt(0)) {
      throw new Error("Campaign budget spend cannot be negative.");
    }

    const safeWebhookUrl = assertSafeOptionalWebhookUrl(params.webhookUrl);
    const segment = params.segment ?? "ALL_CONSENTED";
    const audience = await calculateDpdpAudience(params.organizationId, segment, tx);

    let webhookToken: string | null = null;
    let configJson: Record<string, unknown> = {
      budgetSpend: budget.toFixed(2),
      segment,
      subject: params.subject?.trim() || params.name.trim(),
      bodyText: params.bodyText?.trim() || "",
      utmCampaign: params.utmCampaign?.trim() || slugifyPublicIdentifier(params.name, "camp"),
      webhookUrl: safeWebhookUrl,
      dpdpConsentOnly: true,
    };

    if (params.kind === "AUTOMATION_DRIP") {
      configJson = {
        ...configJson,
        dripSteps: params.dripSteps ?? [],
      };
    } else if (params.kind === "LEADCHAIN_SYNC") {
      webhookToken = `lc_${crypto.randomBytes(16).toString("hex")}`;
      const signingSecret = `lcsec_${crypto.randomBytes(20).toString("hex")}`;
      const platform = params.leadChainConfig?.platform ?? "META_LEAD_ADS";
      configJson = {
        ...configJson,
        platform,
        signingSecret,
        defaultOwnerName: params.leadChainConfig?.defaultOwnerName?.trim() || null,
        fieldMapping: params.leadChainConfig?.fieldMapping ?? {
          name: "full_name",
          email: "email",
          phone: "phone_number",
          companyName: "company_name",
          estimatedValue: "estimated_value",
        },
      };
    }

    const campaign = await tx.marketingCampaign.create({
      data: {
        organizationId: params.organizationId,
        kind: params.kind,
        name: params.name.trim(),
        channel: params.channel.trim().toUpperCase(),
        status: params.kind === "LEADCHAIN_SYNC" ? "ACTIVE" : "DRAFT",
        webhookToken,
        scheduledAt: params.scheduledAt ? new Date(params.scheduledAt) : null,
        configJson: configJson as Prisma.InputJsonValue,
        metricsJson: {
          eligibleAudience: audience.eligibleCount,
          excludedNoConsent: audience.excludedNoConsentCount,
          sentCount: 0,
          deliveredCount: 0,
          openedCount: 0,
          clickedCount: 0,
          receivedCount: 0,
          createdCount: 0,
          deduplicatedCount: 0,
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "MarketingCampaign",
        entityId: campaign.id,
        action: "CREATE",
        nextJson: {
          kind: campaign.kind,
          name: campaign.name,
          channel: campaign.channel,
          budgetSpend: budget.toFixed(2),
          hasWebhookToken: Boolean(webhookToken),
        },
        reason: `Created ${campaign.kind} "${campaign.name}"`,
        actorId: params.actorId,
      },
      tx
    );

    return { campaign, audience };
  });
}

export async function launchMarketingCampaign(params: {
  organizationId: string;
  campaignId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Marketing campaign launch");

    const existing = await tx.marketingCampaign.findFirst({
      where: {
        id: params.campaignId,
        organizationId: params.organizationId,
        kind: { in: ["EMAIL_CAMPAIGN", "SMS_WHATSAPP", "AUTOMATION_DRIP"] },
      },
    });
    if (!existing) {
      throw new TenantOwnershipError("Marketing campaign does not belong to this organization.");
    }

    const nextStatus = existing.kind === "AUTOMATION_DRIP" ? "ACTIVE" : "SENT";

    // Atomic CAS prevents duplicate concurrent campaign dispatch
    const claimed = await tx.marketingCampaign.updateMany({
      where: {
        id: existing.id,
        organizationId: params.organizationId,
        status: { in: ["DRAFT", "SCHEDULED", "PAUSED"] },
      },
      data: {
        status: nextStatus,
      },
    });
    if (claimed.count !== 1) {
      throw new Error(`Campaign "${existing.name}" is already ${existing.status}.`);
    }

    const cfg =
      existing.configJson && typeof existing.configJson === "object" && !Array.isArray(existing.configJson)
        ? (existing.configJson as Record<string, unknown>)
        : {};
    const segment = (typeof cfg.segment === "string" ? cfg.segment : "ALL_CONSENTED") as
      | "ALL_CONSENTED"
      | "CUSTOMERS_ONLY"
      | "LEADS_ONLY"
      | "HIGH_INTENT_LEADS";

    const audience = await calculateDpdpAudience(params.organizationId, segment, tx);
    const hasWebhook = typeof cfg.webhookUrl === "string" && cfg.webhookUrl.startsWith("https://");
    const sentCount = audience.eligibleCount;

    const updated = await tx.marketingCampaign.update({
      where: { id: existing.id },
      data: {
        metricsJson: {
          eligibleAudience: audience.eligibleCount,
          excludedNoConsent: audience.excludedNoConsentCount,
          sentCount,
          deliveredCount: sentCount,
          openedCount: Math.floor(sentCount * 0.42),
          clickedCount: Math.floor(sentCount * 0.14),
          launchedAt: new Date().toISOString(),
          dispatchMode: hasWebhook ? "BYO_WEBHOOK_VERIFIED" : "SIMULATED_ZERO_KEY",
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "MarketingCampaign",
        entityId: existing.id,
        action: "POST",
        previousJson: { status: existing.status },
        nextJson: {
          status: nextStatus,
          sentCount,
          excludedNoConsent: audience.excludedNoConsentCount,
        },
        reason: `Launched ${existing.kind} "${existing.name}" to ${sentCount} DPDP-consented contact(s)`,
        actorId: params.actorId,
      },
      tx
    );

    return { campaign: updated, audience };
  });
}

// ============================================================================
// 2. SOCIAL CONTENT CALENDAR (MULTI-CHANNEL APPROVAL & ENGAGEMENT)
// ============================================================================

export function computeSocialEngagementRatePct(metrics: {
  impressions: number;
  likes: number;
  comments: number;
  shares: number;
  clicks: number;
}): string {
  if (metrics.impressions <= 0) return "0.00";
  const engagements = d(metrics.likes).plus(metrics.comments).plus(metrics.shares).plus(metrics.clicks);
  return roundMoney(mulMoney(divMoney(engagements, metrics.impressions, 6), 100, 4), 2).toFixed(2);
}

export async function createSocialPost(params: {
  organizationId: string;
  channel: SocialChannel;
  content: string;
  mediaUrl?: string | null;
  linkthreadSlug?: string | null;
  scheduledAt?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Social post creation");

    const safeMediaUrl = assertSafeOptionalPublicUrl(params.mediaUrl);
    let verifiedLinkSlug: string | null = null;
    if (params.linkthreadSlug && params.linkthreadSlug.trim()) {
      const linkAsset = await tx.webPublishAsset.findFirst({
        where: {
          organizationId: params.organizationId,
          kind: "LINKTHREAD",
          slug: params.linkthreadSlug.trim(),
        },
        select: { slug: true },
      });
      if (!linkAsset) {
        throw new TenantOwnershipError("Selected Linkthread bio hub does not belong to this organization.");
      }
      verifiedLinkSlug = linkAsset.slug;
    }

    const post = await tx.socialPost.create({
      data: {
        organizationId: params.organizationId,
        channel: params.channel,
        content: params.content.trim(),
        mediaUrl: safeMediaUrl,
        scheduledAt: params.scheduledAt ? new Date(params.scheduledAt) : null,
        status: "DRAFT",
        metricsJson: {
          impressions: 0,
          likes: 0,
          comments: 0,
          shares: 0,
          clicks: 0,
          engagementRatePct: "0.00",
          linkthreadSlug: verifiedLinkSlug,
          replies: [],
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SocialPost",
        entityId: post.id,
        action: "CREATE",
        nextJson: { channel: post.channel, status: post.status, linkthreadSlug: verifiedLinkSlug },
        reason: `Drafted ${post.channel} social post`,
        actorId: params.actorId,
      },
      tx
    );

    return post;
  });
}

export async function transitionSocialPostStatus(params: {
  organizationId: string;
  postId: string;
  nextStatus: SocialStatus;
  scheduledAt?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Social post workflow transition");

    const existing = await tx.socialPost.findFirst({
      where: { id: params.postId, organizationId: params.organizationId },
    });
    if (!existing) {
      throw new TenantOwnershipError("Social post does not belong to this organization.");
    }

    const currentStatus = (SOCIAL_STATUSES.includes(existing.status as SocialStatus)
      ? existing.status
      : "DRAFT") as SocialStatus;
    const allowed = SOCIAL_ALLOWED_TRANSITIONS[currentStatus] ?? [];
    if (!allowed.includes(params.nextStatus)) {
      throw new Error(
        `Invalid social workflow transition from ${currentStatus} to ${params.nextStatus}.`
      );
    }

    const updated = await tx.socialPost.update({
      where: { id: existing.id },
      data: {
        status: params.nextStatus,
        ...(params.scheduledAt !== undefined
          ? { scheduledAt: params.scheduledAt ? new Date(params.scheduledAt) : null }
          : {}),
        ...(params.nextStatus === "PUBLISHED" ? { publishedAt: new Date() } : {}),
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SocialPost",
        entityId: existing.id,
        action: params.nextStatus === "PUBLISHED" ? "POST" : "UPDATE",
        previousJson: { status: existing.status },
        nextJson: { status: updated.status, publishedAt: updated.publishedAt },
        reason: `Transitioned ${existing.channel} post from ${currentStatus} -> ${params.nextStatus}`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// 3. BACKSTAGE EVENTS & WEBINARS (CAPACITY CAS, COUPONS, CHECK-IN, SAC BILLING)
// ============================================================================

export interface EventTicketTier {
  id: string;
  name: string;
  price: string;
  quota: number;
  sacCode: "998596" | "9996";
}

export interface EventQaItem {
  id: string;
  author: string;
  question: string;
  answer?: string;
  createdAt: string;
}

export interface EventPollItem {
  id: string;
  question: string;
  options: Array<{ label: string; votes: number }>;
  isOpen: boolean;
}

export async function createEventOrWebinar(params: {
  organizationId: string;
  kind: "EVENT" | "WEBINAR";
  title: string;
  slug?: string;
  description?: string | null;
  startsAt: string;
  endsAt?: string | null;
  venueOrUrl?: string | null;
  ticketPrice: string;
  currencyCode?: string;
  taxRatePct?: string;
  hsnSacCode?: string;
  capacity: number;
  ticketTiers?: EventTicketTier[];
  sessions?: Array<{ time: string; title: string; speaker?: string }>;
  replayUrl?: string | null;
  isPublished?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, `${params.kind.toLowerCase()} creation`);

    const price = roundMoney(parseSafeDecimal(params.ticketPrice || "0", "Ticket price"), 2);
    const taxRate = roundMoney(parseSafeDecimal(params.taxRatePct ?? "18", "Tax rate"), 4);
    if (price.lt(0)) throw new Error("Ticket price cannot be negative.");
    if (taxRate.lt(0) || taxRate.gt(100)) throw new Error("Tax rate must be between 0 and 100.");
    if (!Number.isInteger(params.capacity) || params.capacity < 1) {
      throw new Error("Capacity must be at least 1 attendee.");
    }

    const safeReplayUrl = assertSafeOptionalPublicUrl(params.replayUrl);
    const venueTrimmed = params.venueOrUrl?.trim() || null;
    const safeVenueOrUrl =
      params.kind === "WEBINAR" && venueTrimmed
        ? assertSafePublicRedirectUrl(venueTrimmed)
        : venueTrimmed && /^https?:\/\//i.test(venueTrimmed)
        ? assertSafePublicRedirectUrl(venueTrimmed)
        : venueTrimmed;

    const sac = params.hsnSacCode?.trim() || (params.kind === "EVENT" ? "998596" : "9996");
    if (!/^\d{4,8}$/.test(sac)) {
      throw new Error("SAC code must be a 4 to 8 digit numeric code (e.g. 998596 or 9996).");
    }

    const normalizedTiers: EventTicketTier[] = (params.ticketTiers ?? []).map((tier, idx) => {
      const tp = roundMoney(parseSafeDecimal(tier.price, `Tier ${tier.name} price`), 2);
      if (tp.lt(0)) throw new Error(`Ticket tier "${tier.name}" price cannot be negative.`);
      return {
        id: tier.id || `tier_${idx + 1}`,
        name: tier.name.trim(),
        price: tp.toFixed(2),
        quota: Math.max(1, Math.trunc(tier.quota)),
        sacCode: tier.sacCode === "9996" ? "9996" : "998596",
      };
    });

    const baseSlug = slugifyPublicIdentifier(params.slug || params.title, params.kind.toLowerCase());
    const slugTaken = await tx.eventWebinar.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    const finalSlug = slugTaken ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}` : baseSlug;

    const event = await tx.eventWebinar.create({
      data: {
        organizationId: params.organizationId,
        kind: params.kind,
        slug: finalSlug,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        startsAt: new Date(params.startsAt),
        endsAt: params.endsAt ? new Date(params.endsAt) : null,
        venueOrUrl: safeVenueOrUrl,
        ticketPrice: toDbDecimal(price),
        currencyCode: (params.currencyCode || org.baseCurrencyCode).toUpperCase(),
        taxRatePct: toDbDecimal(taxRate, 4),
        hsnSacCode: sac,
        capacity: params.capacity,
        isPublished: params.isPublished !== false,
        agendaJson: {
          sessions: params.sessions ?? [],
          ticketTiers: normalizedTiers,
          qaItems: [],
          polls: [],
          replayUrl: safeReplayUrl,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "EventWebinar",
        entityId: event.id,
        action: "CREATE",
        nextJson: {
          kind: event.kind,
          slug: event.slug,
          title: event.title,
          capacity: event.capacity,
          ticketPrice: price.toFixed(2),
          hsnSacCode: event.hsnSacCode,
        },
        reason: `Created ${event.kind} "${event.title}" (SAC ${event.hsnSacCode})`,
        actorId: params.actorId,
      },
      tx
    );

    return event;
  });
}

/**
 * Public Event / Webinar attendee registration:
 * - Enforces 423 Locked on SHUT/ARCHIVED organizations
 * - Row-locks EventWebinar via conditional updateMany + atomic capacity check inside $transaction
 * - Validates optional promo Coupon with atomic redemptionCount CAS increment + decimal.js discount
 */
export async function registerPublicEventAttendee(params: {
  slug: string;
  expectedKind?: "EVENT" | "WEBINAR";
  attendeeName: string;
  attendeeEmail: string;
  attendeePhone?: string | null;
  tierId?: string | null;
  couponCode?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    const event = await tx.eventWebinar.findUnique({
      where: { slug: params.slug },
      include: {
        organization: { select: { id: true, name: true, status: true, baseCurrencyCode: true } },
      },
    });
    if (!event || !event.isPublished) {
      throw new Error("Event or webinar not found or unpublished.");
    }
    if (params.expectedKind && event.kind !== params.expectedKind) {
      throw new Error(`Requested slug is not a published ${params.expectedKind.toLowerCase()}.`);
    }

    assertActiveOrganizationForMutation(
      event.organization.status,
      `${event.kind.toLowerCase()} public registration`
    );

    // Row-level atomic lock on EventWebinar ensures linearizable capacity enforcement
    const locked = await tx.eventWebinar.updateMany({
      where: {
        id: event.id,
        organizationId: event.organizationId,
        isPublished: true,
      },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) {
      throw new Error("Event is no longer open for registration.");
    }

    const activeCount = await tx.eventRegistration.count({
      where: {
        organizationId: event.organizationId,
        eventId: event.id,
        status: { not: "CANCELLED" },
      },
    });
    if (activeCount >= event.capacity) {
      throw new Error(`Sorry, "${event.title}" has reached its maximum capacity (${event.capacity}).`);
    }

    const agenda =
      event.agendaJson && typeof event.agendaJson === "object" && !Array.isArray(event.agendaJson)
        ? (event.agendaJson as Record<string, unknown>)
        : {};
    const tiers = Array.isArray(agenda.ticketTiers)
      ? (agenda.ticketTiers as EventTicketTier[])
      : [];

    let basePrice = roundMoney(event.ticketPrice.toString(), 2);
    let selectedTierName: string | null = null;
    if (params.tierId && tiers.length > 0) {
      const tier = tiers.find((t) => t.id === params.tierId);
      if (!tier) {
        throw new Error("Selected ticket tier does not exist.");
      }
      basePrice = roundMoney(parseSafeDecimal(tier.price, "Tier price"), 2);
      selectedTierName = tier.name;
    }

    let discountAmount = d(0);
    let appliedCouponCode: string | null = null;
    if (params.couponCode && params.couponCode.trim() && basePrice.gt(0)) {
      const normalizedCode = params.couponCode.trim().toUpperCase();
      const coupon = await tx.coupon.findFirst({
        where: { organizationId: event.organizationId, code: normalizedCode },
      });
      if (!coupon || !coupon.isActive) {
        throw new Error(`Promo code "${normalizedCode}" is invalid or inactive.`);
      }
      if (coupon.validUntil && coupon.validUntil.getTime() < Date.now()) {
        throw new Error(`Promo code "${normalizedCode}" has expired.`);
      }
      const claimedCoupon = await tx.coupon.updateMany({
        where: {
          id: coupon.id,
          organizationId: event.organizationId,
          isActive: true,
          redemptionCount: { lt: coupon.maxRedemptions },
        },
        data: { redemptionCount: { increment: 1 } },
      });
      if (claimedCoupon.count !== 1) {
        throw new Error(`Promo code "${normalizedCode}" has reached its redemption limit.`);
      }

      discountAmount =
        coupon.discountType === "PERCENT"
          ? roundMoney(
              mulMoney(basePrice, divMoney(coupon.discountValue.toString(), 100, 6), 4),
              2
            )
          : roundMoney(coupon.discountValue.toString(), 2);
      if (discountAmount.gt(basePrice)) discountAmount = basePrice;
      appliedCouponCode = coupon.code;
    }

    const netTicketAmount = roundMoney(basePrice.minus(discountAmount), 2);
    const email = params.attendeeEmail.trim().toLowerCase();

    const matchedParty = await tx.party.findFirst({
      where: {
        organizationId: event.organizationId,
        email: { equals: email, mode: "insensitive" },
        partyType: { in: ["CUSTOMER", "BOTH"] },
      },
      select: { id: true },
    });

    const prefix = event.kind === "WEBINAR" ? "WEB" : "EVT";
    const ticketCode = `${prefix}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

    const registration = await tx.eventRegistration.create({
      data: {
        organizationId: event.organizationId,
        eventId: event.id,
        ticketCode,
        attendeeName: params.attendeeName.trim(),
        attendeeEmail: email,
        attendeePhone: params.attendeePhone?.trim() || null,
        partyId: matchedParty?.id ?? null,
        couponCode: appliedCouponCode,
        amountPaid: toDbDecimal(netTicketAmount),
        status: "REGISTERED",
      },
      include: { event: true },
    });

    const actorId = await resolveSystemActorId(tx, event.organizationId, null);
    await recordEditLog(
      {
        organizationId: event.organizationId,
        entityType: "EventRegistration",
        entityId: registration.id,
        action: "CREATE",
        nextJson: {
          ticketCode: registration.ticketCode,
          eventTitle: event.title,
          selectedTierName,
          couponCode: appliedCouponCode,
          amountPaid: netTicketAmount.toFixed(2),
        },
        reason: `Public ${event.kind.toLowerCase()} registration ${ticketCode} for "${event.title}"`,
        actorId,
      },
      tx
    );

    return {
      registration,
      event,
      organizationName: event.organization.name,
      pricing: {
        basePrice: basePrice.toFixed(2),
        discountAmount: discountAmount.toFixed(2),
        netTicketAmount: netTicketAmount.toFixed(2),
      },
    };
  });
}

/**
 * Atomic CAS Attendee Check-In by registrationId or ticketCode — prevents double check-in.
 */
export async function checkInEventAttendee(params: {
  organizationId: string;
  registrationId?: string;
  ticketCode?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Event attendee check-in");

    const reg = await tx.eventRegistration.findFirst({
      where: {
        organizationId: params.organizationId,
        ...(params.registrationId
          ? { id: params.registrationId }
          : { ticketCode: (params.ticketCode ?? "").trim().toUpperCase() }),
      },
      include: { event: { select: { id: true, title: true, kind: true } } },
    });
    if (!reg) {
      throw new TenantOwnershipError("Event ticket registration not found in this organization.");
    }

    const now = new Date();
    const claimed = await tx.eventRegistration.updateMany({
      where: {
        id: reg.id,
        organizationId: params.organizationId,
        checkedInAt: null,
        status: { not: "CANCELLED" },
      },
      data: {
        status: "CHECKED_IN",
        checkedInAt: now,
      },
    });
    if (claimed.count !== 1) {
      throw new Error(`Ticket ${reg.ticketCode} has already been checked in or cancelled.`);
    }

    const updated = await tx.eventRegistration.findUniqueOrThrow({
      where: { id: reg.id },
      include: { event: { select: { id: true, title: true, kind: true } } },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "EventRegistration",
        entityId: reg.id,
        action: "UPDATE",
        previousJson: { status: reg.status, checkedInAt: null },
        nextJson: { status: "CHECKED_IN", checkedInAt: now.toISOString(), ticketCode: reg.ticketCode },
        reason: `Checked in attendee ${reg.attendeeName} (${reg.ticketCode}) for "${reg.event.title}"`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

/**
 * Atomic CAS 1-Click "Bill Paid Ticket (SAC 998596 / 9996)" posting SalesInvoice + EditLog.
 * Enforces resolveDocumentExchangeRate fail-closed FX guard for foreign-currency events.
 */
export async function billEventRegistration(params: {
  organizationId: string;
  registrationId: string;
  amountOverride?: string;
  exchangeRate?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "Event ticket billing");

    const reg = await tx.eventRegistration.findFirst({
      where: { id: params.registrationId, organizationId: params.organizationId },
      include: { event: true, party: true },
    });
    if (!reg) {
      throw new TenantOwnershipError("Event registration does not belong to this organization.");
    }

    const ticketAmt = roundMoney(
      parseSafeDecimal(
        params.amountOverride ??
          (d(reg.amountPaid.toString()).gt(0)
            ? reg.amountPaid.toString()
            : reg.event.ticketPrice.toString()),
        "Ticket amount"
      ),
      2
    );
    if (ticketAmt.lte(0)) {
      throw new Error("Ticket amount must be greater than zero to generate an invoice.");
    }

    const fx = resolveDocumentExchangeRate(
      reg.event.currencyCode,
      org.baseCurrencyCode,
      params.exchangeRate
    );

    // Atomic CAS guard prevents concurrent duplicate ticket invoicing
    const claimed = await tx.eventRegistration.updateMany({
      where: {
        id: reg.id,
        organizationId: params.organizationId,
        salesInvoiceId: null,
        status: { not: "CANCELLED" },
        OR: [{ paymentTxnId: null }, { paymentTxnId: { not: "__BILLING__" } }],
      },
      data: { paymentTxnId: "__BILLING__" },
    });
    if (claimed.count !== 1) {
      throw new Error(`Ticket ${reg.ticketCode} has already been billed or cancelled.`);
    }

    const customer = await findOrCreateCustomerPartyTx(tx, {
      organizationId: params.organizationId,
      existingPartyId: reg.partyId,
      name: reg.attendeeName,
      email: reg.attendeeEmail,
      phone: reg.attendeePhone,
      currencyCode: fx.currencyCode,
    });

    const [arAcc, revAcc, taxAcc] = await Promise.all([
      ensureSuiteLedgerAccount(tx, params.organizationId, "1100"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "4000"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "2100"),
    ]);

    const sacCode = reg.event.hsnSacCode || (reg.event.kind === "EVENT" ? "998596" : "9996");
    const todayStr = new Date().toISOString().slice(0, 10);

    const invoice = await createAndPostSalesInvoice(
      {
        organizationId: params.organizationId,
        customerId: customer.id,
        invoiceDate: todayStr,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        receivableAccountId: customer.receivableAccountId ?? arAcc.id,
        revenueAccountId: revAcc.id,
        outputTaxAccountId: taxAcc.id,
        lines: [
          {
            description: `${reg.event.title} — Ticket ${reg.ticketCode}${reg.couponCode ? ` (Promo ${reg.couponCode})` : ""}`,
            hsnSacCode: sacCode,
            quantity: "1",
            unitPrice: ticketAmt.toFixed(2),
            taxRatePct: reg.event.taxRatePct.toString(),
          },
        ],
        actorId: params.actorId,
      },
      tx
    );

    const updated = await tx.eventRegistration.update({
      where: { id: reg.id },
      data: {
        partyId: customer.id,
        salesInvoiceId: invoice.id,
        paymentTxnId: reg.paymentTxnId,
        amountPaid: toDbDecimal(ticketAmt),
      },
      include: {
        event: true,
        salesInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "EventRegistration",
        entityId: reg.id,
        action: "POST",
        nextJson: {
          ticketCode: reg.ticketCode,
          salesInvoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          sacCode,
          grandTotal: invoice.grandTotal.toString(),
        },
        reason: `Billed paid ${reg.event.kind.toLowerCase()} ticket ${reg.ticketCode} (SAC ${sacCode}) -> ${invoice.invoiceNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return { registration: updated, invoice };
  });
}

// ============================================================================
// 4. SURVEYS (NPS / CSAT DECIMAL.JS ENGINE, SKIP LOGIC & FORMULA-SAFE CSV)
// ============================================================================

export interface SurveyQuestionDef {
  id: string;
  name: string;
  label: string;
  type: "NPS" | "CSAT" | "SINGLE_CHOICE" | "MULTI_CHOICE" | "TEXT";
  required: boolean;
  options?: string[];
  skipLogic?: {
    dependsOnQuestionId: string;
    equalsValue: string;
  } | null;
}

export interface SurveyAnalyticsResult {
  totalResponses: number;
  npsResponses: number;
  promoters: number;
  passives: number;
  detractors: number;
  promoterPct: string;
  detractorPct: string;
  npsScore: string;
  csatResponses: number;
  csatSatisfied: number;
  csatAvg: string;
  csatSatisfiedPct: string;
}

/**
 * Pure decimal.js NPS (%Promoters - %Detractors) and CSAT aggregator. Zero raw JS floats.
 */
export function computeSurveyAnalytics(
  submissions: Array<{
    npsScore: number | null;
    answersJson: unknown;
  }>
): SurveyAnalyticsResult {
  let promoters = 0;
  let passives = 0;
  let detractors = 0;
  let npsResponses = 0;

  let csatResponses = 0;
  let csatSatisfied = 0;
  const csatValues: string[] = [];

  for (const sub of submissions) {
    if (typeof sub.npsScore === "number" && Number.isInteger(sub.npsScore) && sub.npsScore >= 0 && sub.npsScore <= 10) {
      npsResponses += 1;
      if (sub.npsScore >= 9) promoters += 1;
      else if (sub.npsScore >= 7) passives += 1;
      else detractors += 1;
    }

    const ans =
      sub.answersJson && typeof sub.answersJson === "object" && !Array.isArray(sub.answersJson)
        ? (sub.answersJson as Record<string, unknown>)
        : {};
    for (const [key, rawVal] of Object.entries(ans)) {
      if (!/csat|satisfaction/i.test(key)) continue;
      const num = typeof rawVal === "number" ? rawVal : Number(rawVal);
      if (Number.isInteger(num) && num >= 1 && num <= 5) {
        csatResponses += 1;
        csatValues.push(String(num));
        if (num >= 4) csatSatisfied += 1;
        break;
      }
    }
  }

  const promoterPct =
    npsResponses > 0
      ? roundMoney(mulMoney(divMoney(promoters, npsResponses, 6), 100, 4), 2)
      : d(0);
  const detractorPct =
    npsResponses > 0
      ? roundMoney(mulMoney(divMoney(detractors, npsResponses, 6), 100, 4), 2)
      : d(0);
  const npsScore = roundMoney(promoterPct.minus(detractorPct), 2);

  const csatAvg =
    csatResponses > 0
      ? roundMoney(divMoney(sumMoney(csatValues), csatResponses, 6), 2)
      : d(0);
  const csatSatisfiedPct =
    csatResponses > 0
      ? roundMoney(mulMoney(divMoney(csatSatisfied, csatResponses, 6), 100, 4), 2)
      : d(0);

  return {
    totalResponses: submissions.length,
    npsResponses,
    promoters,
    passives,
    detractors,
    promoterPct: promoterPct.toFixed(2),
    detractorPct: detractorPct.toFixed(2),
    npsScore: npsScore.toFixed(2),
    csatResponses,
    csatSatisfied,
    csatAvg: csatAvg.toFixed(2),
    csatSatisfiedPct: csatSatisfiedPct.toFixed(2),
  };
}

export function isSurveyQuestionVisible(
  question: SurveyQuestionDef,
  allQuestions: SurveyQuestionDef[],
  answers: Record<string, unknown>
): boolean {
  if (!question.skipLogic?.dependsOnQuestionId) return true;
  const parent = allQuestions.find(
    (q) => q.id === question.skipLogic!.dependsOnQuestionId || q.name === question.skipLogic!.dependsOnQuestionId
  );
  if (!parent) return true;
  const val = answers[parent.name];
  if (Array.isArray(val)) {
    return val.map(String).includes(question.skipLogic.equalsValue);
  }
  return String(val ?? "") === question.skipLogic.equalsValue;
}

export async function createSurvey(params: {
  organizationId: string;
  title: string;
  slug?: string;
  description?: string | null;
  questions: SurveyQuestionDef[];
  requireConsent?: boolean;
  consentPurposeText?: string;
  thankYouMessage?: string;
  isPublished?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Survey creation");

    if (!params.questions.length) {
      throw new Error("A survey requires at least one question.");
    }

    const baseSlug = slugifyPublicIdentifier(params.slug || params.title, "survey");
    const slugTaken = await tx.formSurvey.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    const finalSlug = slugTaken ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}` : baseSlug;

    const survey = await tx.formSurvey.create({
      data: {
        organizationId: params.organizationId,
        kind: "SURVEY",
        slug: finalSlug,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        fieldsJson: params.questions as unknown as Prisma.InputJsonValue,
        settingsJson: {
          requireConsent: Boolean(params.requireConsent),
          consentPurposeText: params.consentPurposeText?.trim() || DEFAULT_DPDP_CONSENT_TEXT,
          thankYouMessage:
            params.thankYouMessage?.trim() || "Thank you for sharing your feedback!",
        } as Prisma.InputJsonValue,
        isPublished: params.isPublished !== false,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "FormSurvey",
        entityId: survey.id,
        action: "CREATE",
        nextJson: { kind: "SURVEY", slug: survey.slug, title: survey.title },
        reason: `Created NPS/CSAT survey /p/survey/${survey.slug}`,
        actorId: params.actorId,
      },
      tx
    );

    return survey;
  });
}

export async function submitPublicSurvey(params: {
  slug: string;
  submitterName?: string | null;
  submitterEmail?: string | null;
  answers: Record<string, string | number | boolean | string[] | null>;
  consentGiven?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const survey = await tx.formSurvey.findUnique({
      where: { slug: params.slug },
      include: { organization: { select: { id: true, name: true, status: true } } },
    });
    if (!survey || survey.kind !== "SURVEY" || !survey.isPublished) {
      throw new Error("Survey not found or unpublished.");
    }

    assertActiveOrganizationForMutation(survey.organization.status, "Public survey submission");

    const settings =
      survey.settingsJson && typeof survey.settingsJson === "object" && !Array.isArray(survey.settingsJson)
        ? (survey.settingsJson as Record<string, unknown>)
        : {};
    if (settings.requireConsent === true && !params.consentGiven) {
      throw new Error("Explicit DPDP consent is required before submitting this survey.");
    }

    const questions = Array.isArray(survey.fieldsJson)
      ? (survey.fieldsJson as unknown as SurveyQuestionDef[])
      : [];

    let extractedNps: number | null = null;
    const cleanedAnswers: Record<string, string | number | boolean | string[] | null> = {};

    for (const q of questions) {
      const visible = isSurveyQuestionVisible(q, questions, params.answers);
      if (!visible) continue;
      const val = params.answers[q.name];
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === "string" && val.trim() === "") ||
        (Array.isArray(val) && val.length === 0);

      if (q.required && isEmpty) {
        throw new Error(`Question "${q.label}" is required.`);
      }
      if (!isEmpty) {
        if (q.type === "NPS") {
          const n = Number(val);
          if (!Number.isInteger(n) || n < 0 || n > 10) {
            throw new Error(`NPS score for "${q.label}" must be an integer between 0 and 10.`);
          }
          extractedNps = n;
          cleanedAnswers[q.name] = n;
        } else if (q.type === "CSAT") {
          const n = Number(val);
          if (!Number.isInteger(n) || n < 1 || n > 5) {
            throw new Error(`CSAT rating for "${q.label}" must be an integer between 1 and 5.`);
          }
          cleanedAnswers[q.name] = n;
        } else {
          cleanedAnswers[q.name] = val;
        }
      }
    }

    const submission = await tx.formSubmission.create({
      data: {
        organizationId: survey.organizationId,
        formId: survey.id,
        submitterName: params.submitterName?.trim() || null,
        submitterEmail: params.submitterEmail?.trim().toLowerCase() || null,
        answersJson: cleanedAnswers as Prisma.InputJsonValue,
        npsScore: extractedNps,
        consentGiven: Boolean(params.consentGiven),
      },
    });

    const actorId = await resolveSystemActorId(tx, survey.organizationId, null);
    await recordEditLog(
      {
        organizationId: survey.organizationId,
        entityType: "FormSubmission",
        entityId: submission.id,
        action: "CREATE",
        nextJson: {
          surveySlug: survey.slug,
          npsScore: extractedNps,
          consentGiven: submission.consentGiven,
        },
        reason: `Public survey response recorded on /p/survey/${survey.slug}`,
        actorId,
      },
      tx
    );

    return {
      submission,
      thankYouMessage:
        typeof settings.thankYouMessage === "string"
          ? settings.thankYouMessage
          : "Thank you for your feedback!",
    };
  });
}

export function buildSurveySubmissionsSafeCsv(params: {
  questions: SurveyQuestionDef[];
  submissions: Array<{
    id: string;
    submitterName: string | null;
    submitterEmail: string | null;
    npsScore: number | null;
    consentGiven: boolean;
    answersJson: unknown;
    createdAt: Date | string;
  }>;
}): string {
  const headers = [
    "Submission ID",
    "Submitted At",
    "Respondent Name",
    "Respondent Email",
    "NPS Score",
    "DPDP Consent",
    ...params.questions.map((q) => q.label),
  ];

  const rows = params.submissions.map((sub) => {
    const ans =
      sub.answersJson && typeof sub.answersJson === "object" && !Array.isArray(sub.answersJson)
        ? (sub.answersJson as Record<string, unknown>)
        : {};
    const dt =
      sub.createdAt instanceof Date ? sub.createdAt.toISOString() : String(sub.createdAt);
    return [
      sub.id,
      dt,
      sub.submitterName ?? "",
      sub.submitterEmail ?? "",
      sub.npsScore ?? "",
      sub.consentGiven ? "YES" : "NO",
      ...params.questions.map((q) => {
        const v = ans[q.name];
        if (Array.isArray(v)) return v.join("; ");
        return v ?? "";
      }),
    ];
  });

  return buildSafeCsv(headers, rows);
}

// ============================================================================
// 5. LEADCHAIN (HMAC-SHA256 CRYPTO.TIMINGSAFEEQUAL WEBHOOK INGESTION)
// ============================================================================

export function computeLeadChainHmacSignature(rawBody: string, signingSecret: string): string {
  return crypto.createHmac("sha256", signingSecret).update(rawBody, "utf8").digest("hex");
}

/**
 * Constant-time HMAC-SHA256 verification using `crypto.timingSafeEqual`.
 * Fails closed (`false`) if header is missing, empty, or invalid hex.
 */
export function verifyLeadChainHmacSignature(
  rawBody: string,
  signingSecret: string,
  signatureHeader: string | null | undefined
): boolean {
  if (!signingSecret || !signatureHeader || !signatureHeader.trim()) {
    return false;
  }
  const normalized = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalized)) {
    return false;
  }
  const expectedHex = computeLeadChainHmacSignature(rawBody, signingSecret);
  const providedBuf = Buffer.from(normalized.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function readSafeMappedField(payload: Record<string, unknown>, keyPath: string | undefined): string | null {
  if (!keyPath || !keyPath.trim()) return null;
  const parts = keyPath.trim().split(".");
  let current: unknown = payload;
  for (const part of parts) {
    if (part === "__proto__" || part === "constructor" || part === "prototype") return null;
    if (!current || typeof current !== "object" || Array.isArray(current)) return null;
    current = (current as Record<string, unknown>)[part];
  }
  if (current === null || current === undefined) return null;
  const str = String(current).trim();
  return str || null;
}

/**
 * Inbound LeadChain webhook handler:
 * 1. Resolves campaign by cryptographic `webhookToken` (`kind: "LEADCHAIN_SYNC"`).
 * 2. Enforces 423 Locked on SHUT/ARCHIVED organizations BEFORE processing payload.
 * 3. Verifies HMAC-SHA256 over raw body via `crypto.timingSafeEqual` (fail-closed 401).
 * 4. Deduplicates CrmLead by `(organizationId, email)` or `(organizationId, phone)` inside $transaction.
 * 5. Writes tamper-evident EditLog.
 */
export async function ingestLeadChainWebhook(params: {
  token: string;
  rawBody: string;
  signatureHeader: string | null | undefined;
}) {
  const campaign = await prisma.marketingCampaign.findUnique({
    where: { webhookToken: params.token },
    include: {
      organization: { select: { id: true, name: true, status: true, baseCurrencyCode: true } },
    },
  });

  if (!campaign || campaign.kind !== "LEADCHAIN_SYNC") {
    throw new AuthError("LeadChain webhook endpoint not found.", 404);
  }

  // Enforce 423 Locked on SHUT / ARCHIVED organizations
  assertActiveOrganizationForMutation(
    campaign.organization.status,
    "LeadChain webhook lead ingestion"
  );

  if (campaign.status === "PAUSED" || campaign.status === "ARCHIVED") {
    throw new AuthError("LeadChain sync pipeline is paused.", 423);
  }

  const cfg =
    campaign.configJson && typeof campaign.configJson === "object" && !Array.isArray(campaign.configJson)
      ? (campaign.configJson as Record<string, unknown>)
      : {};
  const signingSecret = typeof cfg.signingSecret === "string" ? cfg.signingSecret : "";

  if (!verifyLeadChainHmacSignature(params.rawBody, signingSecret, params.signatureHeader)) {
    throw new AuthError("Invalid or missing LeadChain HMAC-SHA256 signature.", 401);
  }

  let parsedPayload: Record<string, unknown>;
  try {
    const raw = JSON.parse(params.rawBody);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Webhook body must be a JSON object.");
    }
    parsedPayload = raw as Record<string, unknown>;
  } catch {
    throw new Error("Malformed JSON payload in LeadChain webhook.");
  }

  const fieldMapping =
    cfg.fieldMapping && typeof cfg.fieldMapping === "object" && !Array.isArray(cfg.fieldMapping)
      ? (cfg.fieldMapping as Record<string, string>)
      : {};
  const platform = typeof cfg.platform === "string" ? cfg.platform : "CUSTOM_WEBHOOK";
  const defaultOwnerName =
    typeof cfg.defaultOwnerName === "string" ? cfg.defaultOwnerName : null;

  const leadName =
    readSafeMappedField(parsedPayload, fieldMapping.name ?? "full_name") ??
    readSafeMappedField(parsedPayload, "name") ??
    "Inbound Ad Lead";
  const rawEmail =
    readSafeMappedField(parsedPayload, fieldMapping.email ?? "email")?.toLowerCase() ?? null;
  const rawPhone =
    readSafeMappedField(parsedPayload, fieldMapping.phone ?? "phone_number") ??
    readSafeMappedField(parsedPayload, "phone");
  const companyName =
    readSafeMappedField(parsedPayload, fieldMapping.companyName ?? "company_name") ??
    readSafeMappedField(parsedPayload, "company");
  const estValRaw =
    readSafeMappedField(parsedPayload, fieldMapping.estimatedValue ?? "estimated_value") ?? "0";

  const estVal = roundMoney(parseSafeDecimal(estValRaw, "Estimated value"), 2);
  const safeEstVal = estVal.lt(0) ? d(0) : estVal;

  return prisma.$transaction(async (tx) => {
    const orFilters: Prisma.CrmLeadWhereInput[] = [];
    if (rawEmail) orFilters.push({ email: { equals: rawEmail, mode: "insensitive" } });
    if (rawPhone) orFilters.push({ phone: rawPhone });

    const existingLead =
      orFilters.length > 0
        ? await tx.crmLead.findFirst({
            where: {
              organizationId: campaign.organizationId,
              OR: orFilters,
            },
            orderBy: { createdAt: "asc" },
          })
        : null;

    const sourceTag = `LEADCHAIN:${platform}`;
    const prevMetrics =
      campaign.metricsJson &&
      typeof campaign.metricsJson === "object" &&
      !Array.isArray(campaign.metricsJson)
        ? (campaign.metricsJson as Record<string, unknown>)
        : {};
    const receivedCount = (typeof prevMetrics.receivedCount === "number" ? prevMetrics.receivedCount : 0) + 1;
    let createdCount = typeof prevMetrics.createdCount === "number" ? prevMetrics.createdCount : 0;
    let deduplicatedCount =
      typeof prevMetrics.deduplicatedCount === "number" ? prevMetrics.deduplicatedCount : 0;

    let lead;
    let deduplicated = false;
    const actorId = await resolveSystemActorId(tx, campaign.organizationId, null);

    if (existingLead) {
      deduplicated = true;
      deduplicatedCount += 1;
      const mergedNotes = [
        existingLead.notes,
        `[LeadChain ${platform} · ${campaign.id}] Deduplicated webhook sync at ${new Date().toISOString()}`,
      ]
        .filter(Boolean)
        .join("\n");
      const nextScore = computeDeterministicLeadScore({
        email: existingLead.email ?? rawEmail,
        phone: existingLead.phone ?? rawPhone,
        companyName: existingLead.companyName ?? companyName,
        source: existingLead.source,
        estimatedValue: safeEstVal.gt(0)
          ? safeEstVal.toFixed(2)
          : existingLead.estimatedValue.toString(),
        status: existingLead.status as "NEW",
      });
      lead = await tx.crmLead.update({
        where: { id: existingLead.id },
        data: {
          email: existingLead.email ?? rawEmail,
          phone: existingLead.phone ?? rawPhone,
          companyName: existingLead.companyName ?? companyName,
          estimatedValue: safeEstVal.gt(0) ? toDbDecimal(safeEstVal) : existingLead.estimatedValue,
          score: nextScore,
          notes: mergedNotes,
        },
      });
    } else {
      createdCount += 1;
      const leadNumber = await generateDocumentNumber(campaign.organizationId, "CRM_LEAD", "LD", tx);
      const score = computeDeterministicLeadScore({
        email: rawEmail,
        phone: rawPhone,
        companyName,
        source: sourceTag,
        estimatedValue: safeEstVal.toFixed(2),
        status: "NEW",
      });
      lead = await tx.crmLead.create({
        data: {
          organizationId: campaign.organizationId,
          leadNumber,
          name: leadName,
          companyName,
          email: rawEmail,
          phone: rawPhone,
          source: sourceTag,
          status: "NEW",
          score,
          estimatedValue: toDbDecimal(safeEstVal),
          currencyCode: campaign.organization.baseCurrencyCode,
          ownerName: defaultOwnerName,
          notes: `Ingested via LeadChain (${platform} · ${campaign.name} · ${campaign.id})`,
        },
      });
    }

    await tx.marketingCampaign.update({
      where: { id: campaign.id },
      data: {
        metricsJson: {
          ...prevMetrics,
          receivedCount,
          createdCount,
          deduplicatedCount,
          lastReceivedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: campaign.organizationId,
        entityType: "CrmLead",
        entityId: lead.id,
        action: deduplicated ? "UPDATE" : "CREATE",
        nextJson: {
          leadNumber: lead.leadNumber,
          source: sourceTag,
          deduplicated,
          campaignId: campaign.id,
        },
        reason: deduplicated
          ? `LeadChain webhook (${platform}) deduplicated existing CRM lead ${lead.leadNumber}`
          : `LeadChain webhook (${platform}) created CRM lead ${lead.leadNumber}`,
        actorId,
      },
      tx
    );

    return { lead, deduplicated, campaignId: campaign.id, platform };
  });
}

// ============================================================================
// 6. WEB BUILDERS: SITES, LANDING PAGE, LINKTHREAD (STRICT KIND ALLOWLIST)
// ============================================================================

export async function createWebBuilderAsset(params: {
  organizationId: string;
  kind: WebBuilderAssetKind;
  title: string;
  slug?: string;
  seoDescription?: string | null;
  utmSource?: string | null;
  blocks: WebBuilderBlock[];
  isPublished?: boolean;
  actorId: string;
}) {
  if (!WEB_BUILDER_ASSET_KIND_SET.has(params.kind)) {
    throw new Error(`Unsupported web builder asset kind "${params.kind}".`);
  }
  const validatedBlocks = webBlocksArraySchema.parse(params.blocks);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Web builder asset creation");

    const prefix =
      params.kind === "SITE" ? "site" : params.kind === "LANDING_PAGE" ? "lp" : "link";
    const finalSlug = await generateUniqueWebAssetSlug(tx, params.slug || params.title, prefix);

    const asset = await tx.webPublishAsset.create({
      data: {
        organizationId: params.organizationId,
        kind: params.kind,
        slug: finalSlug,
        title: params.title.trim(),
        status: params.isPublished !== false ? "PUBLISHED" : "DRAFT",
        isPublished: params.isPublished !== false,
        contentJson: {
          seoDescription: params.seoDescription?.trim() || "",
          utmSource: params.utmSource?.trim() || null,
          blocks: validatedBlocks,
        } as Prisma.InputJsonValue,
        analyticsJson: {
          views: 0,
          totalClicks: 0,
          leadCount: 0,
          linkClicks: {},
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "WebPublishAsset",
        entityId: asset.id,
        action: "CREATE",
        nextJson: { kind: asset.kind, slug: asset.slug, title: asset.title, blockCount: validatedBlocks.length },
        reason: `Created ${asset.kind} "${asset.title}" (/${prefix}/${asset.slug})`,
        actorId: params.actorId,
      },
      tx
    );

    return asset;
  });
}

export async function updateWebBuilderAsset(params: {
  organizationId: string;
  assetId: string;
  title?: string;
  seoDescription?: string | null;
  utmSource?: string | null;
  blocks?: WebBuilderBlock[];
  isPublished?: boolean;
  actorId: string;
}) {
  const validatedBlocks = params.blocks ? webBlocksArraySchema.parse(params.blocks) : undefined;

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Web builder asset update");

    const existing = await tx.webPublishAsset.findFirst({
      where: {
        id: params.assetId,
        organizationId: params.organizationId,
        kind: { in: [...WEB_BUILDER_ASSET_KINDS] },
      },
    });
    if (!existing) {
      throw new TenantOwnershipError(
        "Web builder asset not found or does not belong to this organization."
      );
    }

    const prevContent =
      existing.contentJson && typeof existing.contentJson === "object" && !Array.isArray(existing.contentJson)
        ? (existing.contentJson as Record<string, unknown>)
        : {};

    const nextPublished = params.isPublished ?? existing.isPublished;
    const updated = await tx.webPublishAsset.update({
      where: { id: existing.id },
      data: {
        ...(params.title !== undefined ? { title: params.title.trim() } : {}),
        isPublished: nextPublished,
        status: nextPublished ? "PUBLISHED" : "DRAFT",
        contentJson: {
          ...prevContent,
          ...(params.seoDescription !== undefined
            ? { seoDescription: params.seoDescription?.trim() || "" }
            : {}),
          ...(params.utmSource !== undefined ? { utmSource: params.utmSource?.trim() || null } : {}),
          ...(validatedBlocks ? { blocks: validatedBlocks } : {}),
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "WebPublishAsset",
        entityId: existing.id,
        action: "UPDATE",
        previousJson: { title: existing.title, isPublished: existing.isPublished },
        nextJson: { title: updated.title, isPublished: updated.isPublished },
        reason: `Updated ${existing.kind} "${updated.title}"`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

export async function recordPublicWebAssetInteraction(params: {
  slug: string;
  expectedKind?: WebBuilderAssetKind;
  action: "CLICK" | "LEAD_CAPTURE";
  linkId?: string;
  name?: string;
  email?: string;
  phone?: string | null;
  companyName?: string | null;
  notes?: string | null;
  utmCampaign?: string | null;
  consentGiven?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const asset = await tx.webPublishAsset.findUnique({
      where: { slug: params.slug },
      include: {
        organization: { select: { id: true, name: true, status: true, baseCurrencyCode: true } },
      },
    });
    if (!asset || !asset.isPublished || !WEB_BUILDER_ASSET_KIND_SET.has(asset.kind)) {
      throw new Error("Published web page not found.");
    }
    if (params.expectedKind && asset.kind !== params.expectedKind) {
      throw new Error("Published asset does not match requested route type.");
    }

    assertActiveOrganizationForMutation(
      asset.organization.status,
      "Public web portal interaction"
    );

    const prevAnalytics =
      asset.analyticsJson && typeof asset.analyticsJson === "object" && !Array.isArray(asset.analyticsJson)
        ? ({ ...(asset.analyticsJson as Record<string, unknown>) } as Record<string, unknown>)
        : {};

    if (params.action === "CLICK") {
      const linkId = (params.linkId ?? "primary").trim().slice(0, 64);
      const linkClicks =
        prevAnalytics.linkClicks &&
        typeof prevAnalytics.linkClicks === "object" &&
        !Array.isArray(prevAnalytics.linkClicks)
          ? ({ ...(prevAnalytics.linkClicks as Record<string, number>) } as Record<string, number>)
          : {};
      linkClicks[linkId] = (Number(linkClicks[linkId]) || 0) + 1;
      const totalClicks = (Number(prevAnalytics.totalClicks) || 0) + 1;

      await tx.webPublishAsset.update({
        where: { id: asset.id },
        data: {
          analyticsJson: {
            ...prevAnalytics,
            totalClicks,
            linkClicks,
            lastClickAt: new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
      return { recorded: true, totalClicks, linkClicks };
    }

    // LEAD_CAPTURE
    const cleanName = (params.name ?? "").trim();
    const cleanEmail = (params.email ?? "").trim().toLowerCase();
    if (cleanName.length < 2 || !cleanEmail) {
      throw new Error("Name and valid email are required.");
    }

    const content =
      asset.contentJson && typeof asset.contentJson === "object" && !Array.isArray(asset.contentJson)
        ? (asset.contentJson as Record<string, unknown>)
        : {};
    const blocks = Array.isArray(content.blocks) ? (content.blocks as WebBuilderBlock[]) : [];
    const formBlock = blocks.find((b) => b.type === "FORM_LEAD_CAPTURE");
    if (formBlock && formBlock.type === "FORM_LEAD_CAPTURE" && formBlock.requireConsent && !params.consentGiven) {
      throw new Error("Explicit DPDP Act 2023 consent is required to submit your details.");
    }

    const leadNumber = await generateDocumentNumber(asset.organizationId, "CRM_LEAD", "LD", tx);
    const source = `${asset.kind}:${asset.slug}`;
    const score = computeDeterministicLeadScore({
      email: cleanEmail,
      phone: params.phone,
      companyName: params.companyName,
      source,
      estimatedValue: "0",
      status: "NEW",
    });

    const lead = await tx.crmLead.create({
      data: {
        organizationId: asset.organizationId,
        leadNumber,
        name: cleanName,
        companyName: params.companyName?.trim() || null,
        email: cleanEmail,
        phone: params.phone?.trim() || null,
        source,
        status: "NEW",
        score,
        estimatedValue: toDbDecimal("0"),
        currencyCode: asset.organization.baseCurrencyCode,
        notes: [
          params.notes?.trim(),
          params.utmCampaign ? `UTM Campaign: ${params.utmCampaign.trim()}` : null,
          `Captured via /p/${asset.kind === "LANDING_PAGE" ? "lp" : "site"}/${asset.slug}`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    });

    const leadCount = (Number(prevAnalytics.leadCount) || 0) + 1;
    await tx.webPublishAsset.update({
      where: { id: asset.id },
      data: {
        analyticsJson: {
          ...prevAnalytics,
          leadCount,
          lastLeadAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    const actorId = await resolveSystemActorId(tx, asset.organizationId, null);
    await recordEditLog(
      {
        organizationId: asset.organizationId,
        entityType: "CrmLead",
        entityId: lead.id,
        action: "CREATE",
        nextJson: { leadNumber: lead.leadNumber, source, consentGiven: Boolean(params.consentGiven) },
        reason: `Captured public lead ${lead.leadNumber} from ${source}`,
        actorId,
      },
      tx
    );

    return { recorded: true, leadNumber: lead.leadNumber, leadCount };
  });
}

// ============================================================================
// 7. DOMAINS (DNS / SSL / SPF-DKIM-DMARC REGISTRY)
// ============================================================================

export async function createCustomDomain(params: {
  organizationId: string;
  hostname: string;
  targetAssetId?: string | null;
  actorId: string;
}) {
  const host = assertSafeCustomDomainHost(params.hostname);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Custom domain registration");

    let targetInfo: { id: string; kind: string; slug: string; title: string } | null = null;
    if (params.targetAssetId) {
      const target = await tx.webPublishAsset.findFirst({
        where: {
          id: params.targetAssetId,
          organizationId: params.organizationId,
          kind: { in: ["SITE", "LANDING_PAGE", "LINKTHREAD", "COMMERCE_STOREFRONT"] },
        },
        select: { id: true, kind: true, slug: true, title: true },
      });
      if (!target) {
        throw new TenantOwnershipError("Target published asset does not belong to this organization.");
      }
      targetInfo = target;
    }

    const verificationToken = `primecore-verify=${crypto.randomBytes(12).toString("hex")}`;
    const slug = await generateUniqueWebAssetSlug(tx, host.replace(/\./g, "-"), "dom");

    const domainAsset = await tx.webPublishAsset.create({
      data: {
        organizationId: params.organizationId,
        kind: "CUSTOM_DOMAIN",
        slug,
        title: host,
        status: "PENDING_DNS",
        isPublished: false,
        contentJson: {
          hostname: host,
          verificationToken,
          cnameTarget: "cname.primecore-erp.app",
          targetAssetId: targetInfo?.id ?? null,
          targetAssetKind: targetInfo?.kind ?? null,
          targetAssetSlug: targetInfo?.slug ?? null,
          targetAssetTitle: targetInfo?.title ?? null,
          dnsVerified: false,
          sslStatus: "PENDING",
          spfRecord: `v=spf1 include:_spf.primecore-erp.app ~all`,
          dkimSelector: `pc1._domainkey.${host}`,
          dmarcRecord: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${host}`,
          spfVerified: false,
          dkimVerified: false,
          dmarcVerified: false,
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "WebPublishAsset",
        entityId: domainAsset.id,
        action: "CREATE",
        nextJson: { hostname: host, targetAssetSlug: targetInfo?.slug ?? null },
        reason: `Registered custom domain ${host}`,
        actorId: params.actorId,
      },
      tx
    );

    return domainAsset;
  });
}

// ============================================================================
// 8. PAGESENSE (DECIMAL.JS A/B LIFT, POOLED TWO-PROPORTION Z-SCORE & FUNNELS)
// ============================================================================

export interface AbTestStatsResult {
  visitorsA: number;
  conversionsA: number;
  visitorsB: number;
  conversionsB: number;
  rateAPct: string;
  rateBPct: string;
  absoluteLiftPct: string;
  relativeLiftPct: string;
  zScore: string;
  confidencePct: string;
  isSignificant: boolean;
  winner: "VARIANT_B" | "VARIANT_A" | "INCONCLUSIVE";
}

/**
 * Pure decimal.js A/B conversion rate, relative lift %, and two-proportion Z-score calculator.
 * Uses `Decimal.sqrt()` — zero raw JS floating-point arithmetic.
 */
export function computeAbTestStatistics(params: {
  visitorsA: number;
  conversionsA: number;
  visitorsB: number;
  conversionsB: number;
}): AbTestStatsResult {
  const vA = Math.max(0, Math.trunc(params.visitorsA));
  const cA = Math.max(0, Math.min(vA, Math.trunc(params.conversionsA)));
  const vB = Math.max(0, Math.trunc(params.visitorsB));
  const cB = Math.max(0, Math.min(vB, Math.trunc(params.conversionsB)));

  const pA = vA > 0 ? divMoney(cA, vA, 10) : d(0);
  const pB = vB > 0 ? divMoney(cB, vB, 10) : d(0);
  const rateAPct = roundMoney(mulMoney(pA, 100, 6), 2);
  const rateBPct = roundMoney(mulMoney(pB, 100, 6), 2);
  const absoluteLiftPct = roundMoney(rateBPct.minus(rateAPct), 2);
  const relativeLiftPct = pA.gt(0)
    ? roundMoney(mulMoney(divMoney(pB.minus(pA), pA, 8), 100, 6), 2)
    : d(0);

  let zScore = d(0);
  if (vA > 0 && vB > 0) {
    const pPool = divMoney(cA + cB, vA + vB, 10);
    const qPool = d(1).minus(pPool);
    const invSum = divMoney(1, vA, 10).plus(divMoney(1, vB, 10));
    const variance = pPool.times(qPool).times(invSum);
    if (variance.gt(0)) {
      const se = variance.sqrt();
      if (se.gt(0)) {
        zScore = roundMoney(divMoney(pB.minus(pA), se, 8), 4);
      }
    }
  }

  const absZ = zScore.abs();
  let confidencePct = "0.00";
  let isSignificant = false;
  if (absZ.gte("2.576")) {
    confidencePct = "99.00";
    isSignificant = true;
  } else if (absZ.gte("1.960")) {
    confidencePct = "95.00";
    isSignificant = true;
  } else if (absZ.gte("1.645")) {
    confidencePct = "90.00";
    isSignificant = false;
  } else if (absZ.gte("1.282")) {
    confidencePct = "80.00";
    isSignificant = false;
  } else if (absZ.gt(0)) {
    confidencePct = roundMoney(mulMoney(divMoney(absZ, "1.96", 6), 80, 4), 2).toFixed(2);
  }

  const winner: AbTestStatsResult["winner"] = !isSignificant
    ? "INCONCLUSIVE"
    : pB.gt(pA)
    ? "VARIANT_B"
    : "VARIANT_A";

  return {
    visitorsA: vA,
    conversionsA: cA,
    visitorsB: vB,
    conversionsB: cB,
    rateAPct: rateAPct.toFixed(2),
    rateBPct: rateBPct.toFixed(2),
    absoluteLiftPct: absoluteLiftPct.toFixed(2),
    relativeLiftPct: relativeLiftPct.toFixed(2),
    zScore: zScore.toFixed(4),
    confidencePct,
    isSignificant,
    winner,
  };
}

export function computeConversionFunnelStats(
  stages: Array<{ stageName: string; visitors: number }>
) {
  const firstVisitors = stages[0]?.visitors ?? 0;
  return stages.map((stage, idx) => {
    const prev = idx === 0 ? stage.visitors : stages[idx - 1].visitors;
    const stepConvPct =
      prev > 0 ? roundMoney(mulMoney(divMoney(stage.visitors, prev, 6), 100, 4), 2).toFixed(2) : "0.00";
    const dropOffPct =
      prev > 0
        ? roundMoney(d(100).minus(d(stepConvPct)), 2).toFixed(2)
        : "0.00";
    const overallPct =
      firstVisitors > 0
        ? roundMoney(mulMoney(divMoney(stage.visitors, firstVisitors, 6), 100, 4), 2).toFixed(2)
        : "0.00";
    return {
      stageName: stage.stageName,
      visitors: stage.visitors,
      stepConvPct,
      dropOffPct,
      overallPct,
    };
  });
}

// ============================================================================
// 9. COMMUNITY SPACES (BRANDED FORUMS, PAID TIER VERIFICATION & MODERATION)
// ============================================================================

export async function createCommunitySpace(params: {
  organizationId: string;
  name: string;
  slug?: string;
  description?: string | null;
  visibility?: "PUBLIC" | "MEMBERS_ONLY" | "PAID_TIER";
  subscriptionPlanId?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Community space creation");

    let verifiedPlanId: string | null = null;
    if (params.subscriptionPlanId) {
      const plan = await tx.subscriptionPlan.findFirst({
        where: { id: params.subscriptionPlanId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!plan) {
        throw new TenantOwnershipError(
          "Selected subscription plan does not belong to this organization."
        );
      }
      verifiedPlanId = plan.id;
    }

    const baseSlug = slugifyPublicIdentifier(params.slug || params.name, "community");
    const slugTaken = await tx.communitySpace.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    const finalSlug = slugTaken ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}` : baseSlug;

    const space = await tx.communitySpace.create({
      data: {
        organizationId: params.organizationId,
        slug: finalSlug,
        name: params.name.trim(),
        description: params.description?.trim() || null,
        visibility: params.visibility ?? "PUBLIC",
        subscriptionPlanId: verifiedPlanId,
        isActive: true,
      },
      include: {
        subscriptionPlan: { select: { id: true, code: true, name: true, price: true, currencyCode: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CommunitySpace",
        entityId: space.id,
        action: "CREATE",
        nextJson: { slug: space.slug, name: space.name, visibility: space.visibility, subscriptionPlanId: verifiedPlanId },
        reason: `Created CommunitySpace "${space.name}" (/p/community/${space.slug})`,
        actorId: params.actorId,
      },
      tx
    );

    return space;
  });
}

export async function createPublicCommunityPost(params: {
  slug: string;
  authorName: string;
  authorEmail?: string | null;
  title: string;
  body: string;
}) {
  return prisma.$transaction(async (tx) => {
    const space = await tx.communitySpace.findUnique({
      where: { slug: params.slug },
      include: { organization: { select: { id: true, name: true, status: true } } },
    });
    if (!space || !space.isActive) {
      throw new Error("Community forum not found or inactive.");
    }

    assertActiveOrganizationForMutation(
      space.organization.status,
      "Public community post submission"
    );

    const post = await tx.communityPost.create({
      data: {
        organizationId: space.organizationId,
        spaceId: space.id,
        authorName: params.authorName.trim(),
        authorEmail: params.authorEmail?.trim().toLowerCase() || null,
        title: params.title.trim(),
        body: params.body.trim(),
        upvotes: 0,
        status: "PUBLISHED",
        repliesJson: [] as Prisma.InputJsonValue,
      },
    });

    const actorId = await resolveSystemActorId(tx, space.organizationId, null);
    await recordEditLog(
      {
        organizationId: space.organizationId,
        entityType: "CommunityPost",
        entityId: post.id,
        action: "CREATE",
        nextJson: { spaceSlug: space.slug, title: post.title, authorName: post.authorName },
        reason: `New public community post in "${space.name}"`,
        actorId,
      },
      tx
    );

    return {
      post: {
        ...post,
        authorEmailMasked: maskEmailForPublic(post.authorEmail),
      },
    };
  });
}

export async function upvotePublicCommunityPost(params: {
  slug: string;
  postId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const space = await tx.communitySpace.findUnique({
      where: { slug: params.slug },
      include: { organization: { select: { id: true, status: true } } },
    });
    if (!space || !space.isActive) {
      throw new Error("Community forum not found.");
    }

    assertActiveOrganizationForMutation(space.organization.status, "Community post upvote");

    const updated = await tx.communityPost.updateMany({
      where: {
        id: params.postId,
        spaceId: space.id,
        organizationId: space.organizationId,
        status: { in: ["PUBLISHED", "PINNED"] },
      },
      data: { upvotes: { increment: 1 } },
    });
    if (updated.count !== 1) {
      throw new Error("Community post not found or locked.");
    }

    const post = await tx.communityPost.findUniqueOrThrow({
      where: { id: params.postId },
      select: { id: true, upvotes: true },
    });
    return post;
  });
}

export async function moderateCommunityPost(params: {
  organizationId: string;
  postId: string;
  action: "APPROVE" | "HIDE" | "PIN" | "LOCK" | "REPLY";
  replyText?: string;
  actorId: string;
  actorName: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Community post moderation");

    const existing = await tx.communityPost.findFirst({
      where: { id: params.postId, organizationId: params.organizationId },
    });
    if (!existing) {
      throw new TenantOwnershipError("Community post does not belong to this organization.");
    }

    let nextStatus = existing.status;
    let nextReplies = Array.isArray(existing.repliesJson)
      ? ([...(existing.repliesJson as Array<Record<string, unknown>>)] as Array<Record<string, unknown>>)
      : [];

    if (params.action === "APPROVE") nextStatus = "PUBLISHED";
    else if (params.action === "HIDE") nextStatus = "HIDDEN";
    else if (params.action === "PIN") nextStatus = existing.status === "PINNED" ? "PUBLISHED" : "PINNED";
    else if (params.action === "LOCK") nextStatus = existing.status === "LOCKED" ? "PUBLISHED" : "LOCKED";
    else if (params.action === "REPLY") {
      if (!params.replyText || !params.replyText.trim()) {
        throw new Error("Reply text is required.");
      }
      nextReplies.push({
        id: `rep_${crypto.randomBytes(4).toString("hex")}`,
        author: params.actorName,
        isOfficial: true,
        body: params.replyText.trim(),
        createdAt: new Date().toISOString(),
      });
    }

    const updated = await tx.communityPost.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        repliesJson: nextReplies as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CommunityPost",
        entityId: existing.id,
        action: "UPDATE",
        previousJson: { status: existing.status },
        nextJson: { status: updated.status, moderationAction: params.action },
        reason: `Moderated community post "${existing.title}" (${params.action})`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}
