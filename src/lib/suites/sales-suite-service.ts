import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import {
  d,
  divMoney,
  mulMoney,
  roundMoney,
  sumMoney,
  toDbDecimal,
  toMoneyString,
} from "@/lib/decimal";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { ensureSuiteLedgerAccount } from "@/lib/accounting/chart-of-accounts";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { createAndPostSalesInvoice, createSalesQuote } from "@/lib/erp/o2c-service";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import { buildSafeCsv } from "@/lib/ui/csv-safety";
import { isValidIanaTimeZone, isValidSlotTime } from "@/lib/ui/timezone";
import { slugifyPublicIdentifier } from "@/lib/suites/finance-commerce-service";

// ============================================================================
// SHARED SECURITY, VALIDATION & HELPER UTILITIES
// ============================================================================

function isBlockedIpv4Host(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function isBlockedIpv6Host(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host.includes(":")) return false;
  const normalized = host.split("%")[0];
  if (
    normalized === "::" ||
    normalized === "::1" ||
    /^0*:0*:0*:0*:0*:0*:0*:0*[01]$/.test(normalized)
  ) {
    return true;
  }
  if (/^f[cd][0-9a-f]{2}:/.test(normalized) || /^f[cd][0-9a-f]{0,2}$/.test(normalized)) {
    return true;
  }
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true;
  if (/^ff[0-9a-f]{2}:/.test(normalized)) return true;
  if (/^64:ff9b:/.test(normalized)) return true;
  if (/^100::/.test(normalized) || /^2001:db8:/.test(normalized)) return true;
  const mappedDotted = normalized.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mappedDotted) return isBlockedIpv4Host(mappedDotted[1]);
  const mappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isBlockedIpv4Host(
      `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
    );
  }
  return false;
}

/**
 * Strict URL guard for TouchPoint Dynamic QR redirects, digital business card links,
 * and local listing websites. Allows ONLY http: and https:, blocks credentials,
 * javascript:/data:/vbscript:/file: schemes, localhost, internal TLDs, cloud metadata,
 * and private/loopback/reserved IPv4 & IPv6 ranges.
 */
export function assertSafePublicRedirectUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Target URL is required.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Target URL is not a valid URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http:// and https:// URLs are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Target URL must not contain embedded credentials.");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const unbracketed = host.replace(/^\[|\]$/g, "");
  if (
    !unbracketed ||
    unbracketed === "localhost" ||
    unbracketed.endsWith(".localhost") ||
    unbracketed.endsWith(".local") ||
    unbracketed.endsWith(".internal") ||
    unbracketed.endsWith(".home.arpa") ||
    unbracketed === "metadata" ||
    unbracketed === "metadata.google.internal" ||
    unbracketed === "instance-data" ||
    isBlockedIpv4Host(unbracketed) ||
    isBlockedIpv6Host(host) ||
    /^\d+$/.test(unbracketed) ||
    /^0x[0-9a-f]+$/i.test(unbracketed)
  ) {
    throw new Error(
      "Target URL cannot reference localhost, private IPs, internal networks, or cloud metadata hosts."
    );
  }
  return parsed.toString();
}

export function assertSafeOptionalPublicUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  return assertSafePublicRedirectUrl(rawUrl);
}

/**
 * Ensures DAP walkthrough routes are strictly relative internal ERP paths
 * (must begin with a single `/`, never protocol-relative `//` or script/external schemes).
 */
export function assertSafeInternalRoutePath(rawRoute: string, label = "Route path"): string {
  const trimmed = rawRoute.trim();
  if (!trimmed || !/^\/(?!\/)/.test(trimmed) || /[\r\n\0\\]/.test(trimmed)) {
    throw new Error(`${label} must be a safe internal ERP route starting with a single '/'.`);
  }
  return trimmed;
}

/**
 * Enforces explicit positive FX exchange rates whenever a commercial document
 * (CRM Deal, Consultation Booking, Academy Course) is billed in a foreign currency
 * different from the organization's baseCurrencyCode.
 */
export function resolveDocumentExchangeRate(
  docCurrency: string | null | undefined,
  baseCurrency: string,
  explicitExchangeRate?: string | null
): { currencyCode: string; exchangeRate: string } {
  const currencyCode = (docCurrency || baseCurrency).trim().toUpperCase();
  const base = baseCurrency.trim().toUpperCase();
  if (currencyCode === base) {
    return { currencyCode, exchangeRate: "1" };
  }
  if (!explicitExchangeRate || !explicitExchangeRate.trim()) {
    throw new Error(
      `Explicit exchangeRate is required when billing ${currencyCode} against base currency ${base}.`
    );
  }
  const parsed = parseSafeDecimal(explicitExchangeRate, "Exchange rate");
  if (parsed.lte(0)) {
    throw new Error("Exchange rate must be greater than zero.");
  }
  return { currencyCode, exchangeRate: parsed.toFixed(8) };
}

/**
 * Signs and verifies public booking `.ics` download tokens using HMAC-SHA256
 * so unauthenticated callers cannot scrape appointment PII by guessing IDs.
 */
export function signBookingIcsToken(serviceId: string, appointmentId: string): string {
  return crypto
    .createHmac("sha256", env.JWT_SECRET)
    .update(`booking-ics:${serviceId}:${appointmentId}`)
    .digest("base64url");
}

export function verifyBookingIcsToken(
  serviceId: string,
  appointmentId: string,
  token: string | null | undefined
): boolean {
  if (!token) return false;
  const expected = signBookingIcsToken(serviceId, appointmentId);
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseSafeDecimal(raw: string | number | null | undefined, label = "Amount"): ReturnType<typeof d> {
  try {
    const val = d(raw ?? "0");
    if (!val.isFinite()) {
      throw new Error(`${label} must be a finite number.`);
    }
    return val;
  } catch {
    throw new Error(`${label} must be a valid decimal number.`);
  }
}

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

  const trimmedEmail = params.email?.trim().toLowerCase();
  if (trimmedEmail) {
    const byEmail = await tx.party.findFirst({
      where: {
        organizationId: params.organizationId,
        email: { equals: trimmedEmail, mode: "insensitive" },
        partyType: { in: ["CUSTOMER", "BOTH"] },
      },
    });
    if (byEmail) return byEmail;
  }

  const arAcc = await ensureSuiteLedgerAccount(tx, params.organizationId, "1100");
  const partyCode = await generateDocumentNumber(params.organizationId, "PARTY_CUSTOMER", "CUST", tx);
  return tx.party.create({
    data: {
      organizationId: params.organizationId,
      code: partyCode,
      name: params.name.trim().slice(0, 140),
      partyType: "CUSTOMER",
      currencyCode: params.currencyCode ?? "INR",
      email: trimmedEmail || null,
      phone: params.phone?.trim() || null,
      receivableAccountId: arAcc.id,
      paymentTermsDays: 15,
    },
  });
}

// ============================================================================
// 1. CRM & BIGIN (PIPELINES, LEADS, DEALS, ACTIVITIES & ATOMIC CONVERSIONS)
// ============================================================================

export const DEFAULT_CRM_PIPELINES: Array<{
  name: string;
  teamType: "SALES" | "ONBOARDING" | "RENEWALS" | "SUPPORT";
  stages: string[];
  isDefault: boolean;
}> = [
  {
    name: "Sales Pipeline",
    teamType: "SALES",
    stages: ["QUALIFICATION", "DISCOVERY", "PROPOSAL", "NEGOTIATION", "CLOSED_WON", "CLOSED_LOST"],
    isDefault: true,
  },
  {
    name: "Customer Onboarding",
    teamType: "ONBOARDING",
    stages: ["KICKOFF", "DATA_MIGRATION", "TRAINING", "GO_LIVE"],
    isDefault: false,
  },
  {
    name: "Renewals & Expansion",
    teamType: "RENEWALS",
    stages: ["UPCOMING", "HEALTH_CHECK", "PROPOSAL_SENT", "RENEWED", "CHURNED"],
    isDefault: false,
  },
  {
    name: "Customer Support",
    teamType: "SUPPORT",
    stages: ["TRIAGE", "INVESTIGATING", "WAITING_CUSTOMER", "RESOLVED"],
    isDefault: false,
  },
];

export const CRM_LEAD_STATUSES = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "CONVERTED",
  "DISQUALIFIED",
] as const;

export type CrmLeadStatus = (typeof CRM_LEAD_STATUSES)[number];

export const CRM_ACTIVITY_TYPES = [
  "NOTE",
  "TASK",
  "EMAIL",
  "MEETING",
  "CALL_CDR",
  "CHAT_SESSION",
] as const;

export type CrmActivityType = (typeof CRM_ACTIVITY_TYPES)[number];

/**
 * Deterministic Lead Scoring Engine (0–100) using decimal.js for estimated value tiers.
 */
export function computeDeterministicLeadScore(params: {
  email?: string | null;
  phone?: string | null;
  companyName?: string | null;
  source?: string | null;
  estimatedValue?: string | number | null;
  status?: string | null;
}): number {
  const status = (params.status ?? "NEW").toUpperCase();
  if (status === "DISQUALIFIED") return 0;

  let score = 0;
  if (params.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(params.email.trim())) {
    score += 20;
  }
  if (params.phone && params.phone.replace(/\D/g, "").length >= 7) {
    score += 15;
  }
  if (params.companyName && params.companyName.trim().length >= 2) {
    score += 15;
  }

  const src = (params.source ?? "DIRECT").toUpperCase();
  if (src === "REFERRAL" || src === "PARTNER") {
    score += 20;
  } else if (
    src === "FORM" ||
    src === "INBOUND" ||
    src === "BOOKING" ||
    src === "SALESIQ" ||
    src === "ACADEMY"
  ) {
    score += 15;
  } else if (src === "EVENT" || src === "WEBINAR" || src === "AD" || src === "VOICE") {
    score += 10;
  } else {
    score += 5;
  }

  const estVal = parseSafeDecimal(params.estimatedValue ?? "0", "Estimated value");
  if (estVal.gte(100000)) {
    score += 20;
  } else if (estVal.gte(25000)) {
    score += 15;
  } else if (estVal.gte(5000)) {
    score += 10;
  } else if (estVal.gt(0)) {
    score += 5;
  }

  if (status === "QUALIFIED" || status === "CONVERTED") {
    score += 10;
  } else if (status === "CONTACTED") {
    score += 5;
  }

  return Math.max(0, Math.min(100, score));
}

/**
 * Computes weighted deal forecast strictly via decimal.js (zero floating-point drift).
 */
export function computeWeightedDealForecast(
  deals: Array<{
    amount: string | { toString(): string };
    probabilityPct: string | { toString(): string };
    status: string;
  }>
) {
  let openPipelineTotal = d(0);
  let openWeightedForecast = d(0);
  let wonTotal = d(0);
  let lostTotal = d(0);

  for (const deal of deals) {
    const amt = roundMoney(deal.amount.toString(), 2);
    const prob = d(deal.probabilityPct.toString());
    if (deal.status === "WON") {
      wonTotal = wonTotal.plus(amt);
    } else if (deal.status === "LOST") {
      lostTotal = lostTotal.plus(amt);
    } else {
      openPipelineTotal = openPipelineTotal.plus(amt);
      const weighted = roundMoney(mulMoney(amt, divMoney(prob, 100, 6), 4), 2);
      openWeightedForecast = openWeightedForecast.plus(weighted);
    }
  }

  return {
    openPipelineTotal: toMoneyString(openPipelineTotal),
    openWeightedForecast: toMoneyString(openWeightedForecast),
    wonTotal: toMoneyString(wonTotal),
    lostTotal: toMoneyString(lostTotal),
  };
}

export async function ensureDefaultCrmPipelines(organizationId: string) {
  const existing = await prisma.crmPipeline.findMany({
    where: { organizationId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });
  if (existing.length > 0) return existing;

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { status: true },
  });
  if (!org || org.status !== "ACTIVE") {
    // Do not auto-mutate locked/archived orgs during read
    return [];
  }

  await prisma.crmPipeline.createMany({
    data: DEFAULT_CRM_PIPELINES.map((tpl) => ({
      organizationId,
      name: tpl.name,
      teamType: tpl.teamType,
      stagesJson: tpl.stages as unknown as Prisma.InputJsonValue,
      isDefault: tpl.isDefault,
    })),
    skipDuplicates: true,
  });

  return prisma.crmPipeline.findMany({
    where: { organizationId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });
}

export async function createCrmPipeline(params: {
  organizationId: string;
  name: string;
  teamType: "SALES" | "ONBOARDING" | "RENEWALS" | "SUPPORT";
  stages: string[];
  isDefault?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "CRM pipeline creation");

    const normalizedStages = params.stages
      .map((s) => s.trim().toUpperCase().replace(/\s+/g, "_"))
      .filter(Boolean);
    if (normalizedStages.length < 2) {
      throw new Error("A pipeline requires at least 2 stages.");
    }

    if (params.isDefault) {
      await tx.crmPipeline.updateMany({
        where: { organizationId: params.organizationId, isDefault: true },
        data: { isDefault: false },
      });
    }

    const pipeline = await tx.crmPipeline.create({
      data: {
        organizationId: params.organizationId,
        name: params.name.trim(),
        teamType: params.teamType,
        stagesJson: normalizedStages as unknown as Prisma.InputJsonValue,
        isDefault: Boolean(params.isDefault),
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmPipeline",
        entityId: pipeline.id,
        action: "CREATE",
        nextJson: pipeline,
        reason: `Created ${params.teamType} CRM pipeline "${pipeline.name}"`,
        actorId: params.actorId,
      },
      tx
    );
    return pipeline;
  });
}

export async function createCrmLead(
  params: {
    organizationId: string;
    name: string;
    companyName?: string | null;
    email?: string | null;
    phone?: string | null;
    source?: string;
    status?: CrmLeadStatus;
    estimatedValue?: string;
    currencyCode?: string;
    ownerName?: string | null;
    notes?: string | null;
    actorId: string;
  },
  externalTx?: Prisma.TransactionClient
) {
  const run = async (tx: Prisma.TransactionClient) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "CRM lead creation");

    const estVal = roundMoney(parseSafeDecimal(params.estimatedValue ?? "0", "Estimated value"), 2);
    if (estVal.lt(0)) {
      throw new Error("Estimated value cannot be negative.");
    }

    const status: CrmLeadStatus = params.status ?? "NEW";
    const score = computeDeterministicLeadScore({
      email: params.email,
      phone: params.phone,
      companyName: params.companyName,
      source: params.source ?? "DIRECT",
      estimatedValue: estVal.toFixed(2),
      status,
    });

    const leadNumber = await generateDocumentNumber(params.organizationId, "CRM_LEAD", "LD", tx);
    const lead = await tx.crmLead.create({
      data: {
        organizationId: params.organizationId,
        leadNumber,
        name: params.name.trim(),
        companyName: params.companyName?.trim() || null,
        email: params.email?.trim().toLowerCase() || null,
        phone: params.phone?.trim() || null,
        source: (params.source ?? "DIRECT").trim().toUpperCase(),
        status,
        score,
        estimatedValue: toDbDecimal(estVal),
        currencyCode: params.currencyCode ?? org.baseCurrencyCode,
        ownerName: params.ownerName?.trim() || null,
        notes: params.notes?.trim() || null,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmLead",
        entityId: lead.id,
        action: "CREATE",
        nextJson: lead,
        reason: `Created CRM Lead ${leadNumber} (${lead.name}, score ${score})`,
        actorId: params.actorId,
      },
      tx
    );

    return lead;
  };

  return externalTx ? run(externalTx) : prisma.$transaction(run);
}

export async function updateCrmLead(params: {
  organizationId: string;
  leadId: string;
  name?: string;
  companyName?: string | null;
  email?: string | null;
  phone?: string | null;
  source?: string;
  status?: CrmLeadStatus;
  estimatedValue?: string;
  ownerName?: string | null;
  notes?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "CRM lead update");

    const existing = await tx.crmLead.findFirst({
      where: { id: params.leadId, organizationId: params.organizationId },
    });
    if (!existing) {
      throw new TenantOwnershipError("CRM lead does not belong to the active organization.");
    }
    if (existing.status === "CONVERTED" && params.status && params.status !== "CONVERTED") {
      throw new Error("Converted leads cannot be reverted to an open lead status.");
    }

    const nextEmail = params.email !== undefined ? params.email?.trim().toLowerCase() || null : existing.email;
    const nextPhone = params.phone !== undefined ? params.phone?.trim() || null : existing.phone;
    const nextCompany =
      params.companyName !== undefined ? params.companyName?.trim() || null : existing.companyName;
    const nextSource =
      params.source !== undefined ? params.source.trim().toUpperCase() : existing.source;
    const nextStatus = (params.status ?? existing.status) as CrmLeadStatus;
    const nextEst =
      params.estimatedValue !== undefined
        ? roundMoney(parseSafeDecimal(params.estimatedValue, "Estimated value"), 2)
        : roundMoney(existing.estimatedValue.toString(), 2);

    if (nextEst.lt(0)) {
      throw new Error("Estimated value cannot be negative.");
    }

    const score = computeDeterministicLeadScore({
      email: nextEmail,
      phone: nextPhone,
      companyName: nextCompany,
      source: nextSource,
      estimatedValue: nextEst.toFixed(2),
      status: nextStatus,
    });

    const updated = await tx.crmLead.update({
      where: { id: existing.id },
      data: {
        ...(params.name !== undefined ? { name: params.name.trim() } : {}),
        companyName: nextCompany,
        email: nextEmail,
        phone: nextPhone,
        source: nextSource,
        status: nextStatus,
        score,
        estimatedValue: toDbDecimal(nextEst),
        ...(params.ownerName !== undefined ? { ownerName: params.ownerName?.trim() || null } : {}),
        ...(params.notes !== undefined ? { notes: params.notes?.trim() || null } : {}),
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmLead",
        entityId: updated.id,
        action: "UPDATE",
        previousJson: { status: existing.status, score: existing.score },
        nextJson: { status: updated.status, score: updated.score },
        reason: `Updated CRM Lead ${existing.leadNumber} -> ${updated.status} (score ${updated.score})`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

/**
 * Atomic CAS 1-Click Conversion: CrmLead -> Customer Party (+ optional CrmDeal).
 * Prevents concurrent double-conversion via conditional updateMany on convertedPartyId: null.
 */
export async function convertCrmLeadToParty(params: {
  organizationId: string;
  leadId: string;
  existingPartyId?: string | null;
  createDeal?: boolean;
  pipelineId?: string | null;
  dealTitle?: string | null;
  dealAmount?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "CRM lead conversion");

    const lead = await tx.crmLead.findFirst({
      where: { id: params.leadId, organizationId: params.organizationId },
    });
    if (!lead) {
      throw new TenantOwnershipError("CRM lead does not belong to the active organization.");
    }
    if (lead.status === "DISQUALIFIED") {
      throw new Error("Disqualified leads cannot be converted.");
    }

    // Atomic CAS guard prevents concurrent double-conversion
    const claimed = await tx.crmLead.updateMany({
      where: {
        id: lead.id,
        organizationId: params.organizationId,
        convertedPartyId: null,
        status: { not: "CONVERTED" },
      },
      data: {
        status: "CONVERTED",
        convertedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new Error(`Lead ${lead.leadNumber} has already been converted.`);
    }

    const party = await findOrCreateCustomerPartyTx(tx, {
      organizationId: params.organizationId,
      existingPartyId: params.existingPartyId,
      name: lead.companyName || lead.name,
      email: lead.email,
      phone: lead.phone,
      currencyCode: lead.currencyCode || org.baseCurrencyCode,
    });

    const convertedScore = computeDeterministicLeadScore({
      email: lead.email,
      phone: lead.phone,
      companyName: lead.companyName,
      source: lead.source,
      estimatedValue: lead.estimatedValue.toString(),
      status: "CONVERTED",
    });

    const updatedLead = await tx.crmLead.update({
      where: { id: lead.id },
      data: {
        convertedPartyId: party.id,
        score: convertedScore,
      },
    });

    let createdDeal = null;
    if (params.createDeal) {
      let pipeline = params.pipelineId
        ? await tx.crmPipeline.findFirst({
            where: { id: params.pipelineId, organizationId: params.organizationId },
          })
        : await tx.crmPipeline.findFirst({
            where: { organizationId: params.organizationId },
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          });

      if (params.pipelineId && !pipeline) {
        throw new TenantOwnershipError("Selected CRM pipeline does not belong to this organization.");
      }

      if (!pipeline) {
        const tpl = DEFAULT_CRM_PIPELINES[0];
        pipeline = await tx.crmPipeline.create({
          data: {
            organizationId: params.organizationId,
            name: tpl.name,
            teamType: tpl.teamType,
            stagesJson: tpl.stages as unknown as Prisma.InputJsonValue,
            isDefault: true,
          },
        });
      }

      const stages = Array.isArray(pipeline.stagesJson)
        ? (pipeline.stagesJson as string[])
        : ["QUALIFICATION"];
      const dealAmt = roundMoney(
        parseSafeDecimal(params.dealAmount ?? lead.estimatedValue.toString(), "Deal amount"),
        2
      );
      const dealNumber = await generateDocumentNumber(params.organizationId, "CRM_DEAL", "DL", tx);
      createdDeal = await tx.crmDeal.create({
        data: {
          organizationId: params.organizationId,
          dealNumber,
          pipelineId: pipeline.id,
          title: params.dealTitle?.trim() || `${party.name} — Opportunity`,
          stage: stages[0] ?? "QUALIFICATION",
          amount: toDbDecimal(dealAmt.lt(0) ? 0 : dealAmt),
          currencyCode: lead.currencyCode || org.baseCurrencyCode,
          probabilityPct: toDbDecimal("25", 2),
          status: "OPEN",
          ownerName: lead.ownerName,
          partyId: party.id,
          leadId: lead.id,
          notes: `Converted from Lead ${lead.leadNumber}`,
        },
      });
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmLead",
        entityId: lead.id,
        action: "UPDATE",
        previousJson: { status: lead.status, convertedPartyId: null },
        nextJson: {
          status: "CONVERTED",
          convertedPartyId: party.id,
          partyCode: party.code,
          dealId: createdDeal?.id ?? null,
        },
        reason: `Converted CRM Lead ${lead.leadNumber} to Customer ${party.code}${createdDeal ? ` & Deal ${createdDeal.dealNumber}` : ""}`,
        actorId: params.actorId,
      },
      tx
    );

    return { lead: updatedLead, party, deal: createdDeal };
  });
}

export async function createCrmDeal(params: {
  organizationId: string;
  pipelineId: string;
  title: string;
  stage?: string;
  amount: string;
  currencyCode?: string;
  probabilityPct?: string;
  expectedCloseDate?: string | null;
  ownerName?: string | null;
  partyId?: string | null;
  leadId?: string | null;
  notes?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "CRM deal creation");

    const pipeline = await tx.crmPipeline.findFirst({
      where: { id: params.pipelineId, organizationId: params.organizationId },
    });
    if (!pipeline) {
      throw new TenantOwnershipError("CRM pipeline does not belong to the active organization.");
    }

    if (params.partyId) {
      const party = await tx.party.findFirst({
        where: { id: params.partyId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!party) {
        throw new TenantOwnershipError("Customer party does not belong to the active organization.");
      }
    }

    if (params.leadId) {
      const lead = await tx.crmLead.findFirst({
        where: { id: params.leadId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!lead) {
        throw new TenantOwnershipError("CRM lead does not belong to the active organization.");
      }
    }

    const amount = roundMoney(parseSafeDecimal(params.amount, "Deal amount"), 2);
    if (amount.lt(0)) throw new Error("Deal amount cannot be negative.");

    const prob = roundMoney(parseSafeDecimal(params.probabilityPct ?? "25", "Probability"), 2);
    if (prob.lt(0) || prob.gt(100)) {
      throw new Error("Probability percentage must be between 0 and 100.");
    }

    const stages = Array.isArray(pipeline.stagesJson)
      ? (pipeline.stagesJson as string[])
      : ["QUALIFICATION"];
    const resolvedStage = params.stage?.trim().toUpperCase() || stages[0] || "QUALIFICATION";
    const dealNumber = await generateDocumentNumber(params.organizationId, "CRM_DEAL", "DL", tx);

    const deal = await tx.crmDeal.create({
      data: {
        organizationId: params.organizationId,
        dealNumber,
        pipelineId: pipeline.id,
        title: params.title.trim(),
        stage: resolvedStage,
        amount: toDbDecimal(amount),
        currencyCode: params.currencyCode ?? org.baseCurrencyCode,
        probabilityPct: toDbDecimal(prob, 2),
        expectedCloseDate: params.expectedCloseDate ? new Date(params.expectedCloseDate) : null,
        status:
          resolvedStage === "CLOSED_WON" || resolvedStage === "RENEWED"
            ? "WON"
            : resolvedStage === "CLOSED_LOST" || resolvedStage === "CHURNED"
            ? "LOST"
            : "OPEN",
        ownerName: params.ownerName?.trim() || null,
        partyId: params.partyId ?? null,
        leadId: params.leadId ?? null,
        notes: params.notes?.trim() || null,
      },
      include: { pipeline: true, party: { select: { id: true, name: true, code: true } } },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmDeal",
        entityId: deal.id,
        action: "CREATE",
        nextJson: deal,
        reason: `Created CRM Deal ${dealNumber} (${deal.title})`,
        actorId: params.actorId,
      },
      tx
    );

    return deal;
  });
}

export async function updateCrmDeal(params: {
  organizationId: string;
  dealId: string;
  pipelineId?: string;
  title?: string;
  stage?: string;
  amount?: string;
  probabilityPct?: string;
  expectedCloseDate?: string | null;
  status?: "OPEN" | "WON" | "LOST";
  ownerName?: string | null;
  partyId?: string | null;
  notes?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "CRM deal update");

    const existing = await tx.crmDeal.findFirst({
      where: { id: params.dealId, organizationId: params.organizationId },
    });
    if (!existing) {
      throw new TenantOwnershipError("CRM deal does not belong to the active organization.");
    }

    if (params.pipelineId) {
      const pipeline = await tx.crmPipeline.findFirst({
        where: { id: params.pipelineId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!pipeline) {
        throw new TenantOwnershipError("Target CRM pipeline does not belong to this organization.");
      }
    }

    if (params.partyId) {
      const party = await tx.party.findFirst({
        where: { id: params.partyId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!party) {
        throw new TenantOwnershipError("Customer party does not belong to this organization.");
      }
    }

    const nextAmount =
      params.amount !== undefined
        ? roundMoney(parseSafeDecimal(params.amount, "Deal amount"), 2)
        : undefined;
    if (nextAmount && nextAmount.lt(0)) {
      throw new Error("Deal amount cannot be negative.");
    }

    const nextProb =
      params.probabilityPct !== undefined
        ? roundMoney(parseSafeDecimal(params.probabilityPct, "Probability"), 2)
        : undefined;
    if (nextProb && (nextProb.lt(0) || nextProb.gt(100))) {
      throw new Error("Probability percentage must be between 0 and 100.");
    }

    const nextStage = params.stage?.trim().toUpperCase();
    const derivedStatus =
      params.status ??
      (nextStage === "CLOSED_WON" || nextStage === "RENEWED"
        ? "WON"
        : nextStage === "CLOSED_LOST" || nextStage === "CHURNED"
        ? "LOST"
        : undefined);

    const updated = await tx.crmDeal.update({
      where: { id: existing.id },
      data: {
        ...(params.pipelineId !== undefined ? { pipelineId: params.pipelineId } : {}),
        ...(params.title !== undefined ? { title: params.title.trim() } : {}),
        ...(nextStage !== undefined ? { stage: nextStage } : {}),
        ...(nextAmount !== undefined ? { amount: toDbDecimal(nextAmount) } : {}),
        ...(nextProb !== undefined ? { probabilityPct: toDbDecimal(nextProb, 2) } : {}),
        ...(params.expectedCloseDate !== undefined
          ? { expectedCloseDate: params.expectedCloseDate ? new Date(params.expectedCloseDate) : null }
          : {}),
        ...(derivedStatus !== undefined ? { status: derivedStatus } : {}),
        ...(params.ownerName !== undefined ? { ownerName: params.ownerName?.trim() || null } : {}),
        ...(params.partyId !== undefined ? { partyId: params.partyId } : {}),
        ...(params.notes !== undefined ? { notes: params.notes?.trim() || null } : {}),
      },
      include: { pipeline: true, party: { select: { id: true, name: true, code: true } } },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmDeal",
        entityId: updated.id,
        action: "UPDATE",
        previousJson: { stage: existing.stage, status: existing.status, amount: existing.amount.toString() },
        nextJson: { stage: updated.stage, status: updated.status, amount: updated.amount.toString() },
        reason: `Updated CRM Deal ${existing.dealNumber} (${updated.stage} / ${updated.status})`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

/**
 * Atomic CAS 1-Click Conversion: CrmDeal -> SalesQuote OR posted SalesInvoice (via createAndPostSalesInvoice).
 */
export async function convertCrmDealToDocument(params: {
  organizationId: string;
  dealId: string;
  targetType: "QUOTE" | "INVOICE";
  taxRatePct?: string;
  hsnSacCode?: string | null;
  customerId?: string | null;
  exchangeRate?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true, activeTaxRegime: true, gstin: true },
    });
    assertActiveOrganizationForMutation(org.status, `CRM deal ${params.targetType.toLowerCase()} conversion`);

    const deal = await tx.crmDeal.findFirst({
      where: { id: params.dealId, organizationId: params.organizationId },
      include: { party: true, lead: true },
    });
    if (!deal) {
      throw new TenantOwnershipError("CRM deal does not belong to the active organization.");
    }

    const dealAmt = roundMoney(deal.amount.toString(), 2);
    if (dealAmt.lte(0)) {
      throw new Error("Deal amount must be greater than zero before converting to a commercial document.");
    }

    const taxRate = roundMoney(parseSafeDecimal(params.taxRatePct ?? "18", "Tax rate"), 4);
    if (taxRate.lt(0) || taxRate.gt(100)) {
      throw new Error("Tax rate must be between 0 and 100.");
    }

    const fx = resolveDocumentExchangeRate(
      deal.currencyCode,
      org.baseCurrencyCode,
      params.exchangeRate
    );
    const todayStr = new Date().toISOString().slice(0, 10);

    if (params.targetType === "QUOTE") {
      // Atomic CAS claim prevents concurrent duplicate SalesQuote generation
      const claimed = await tx.crmDeal.updateMany({
        where: {
          id: deal.id,
          organizationId: params.organizationId,
          salesQuoteId: null,
          status: { notIn: ["LOST", "QUOTING", "INVOICING"] },
        },
        data: { status: "QUOTING" },
      });
      if (claimed.count !== 1) {
        throw new Error(`Deal ${deal.dealNumber} already has a linked Sales Quote or is closed lost.`);
      }

      const customer = await findOrCreateCustomerPartyTx(tx, {
        organizationId: params.organizationId,
        existingPartyId: params.customerId ?? deal.partyId,
        name: deal.party?.name ?? deal.lead?.companyName ?? deal.lead?.name ?? deal.title,
        email: deal.party?.email ?? deal.lead?.email,
        phone: deal.party?.phone ?? deal.lead?.phone,
        currencyCode: fx.currencyCode,
      });

      const quoteNumber = await generateDocumentNumber(params.organizationId, "SALES_QUOTE", "SQ", tx);
      const snapshot = buildTaxSnapshot({
        regime: org.activeTaxRegime,
        taxableAmount: dealAmt.toFixed(2),
        taxRatePercent: taxRate.toFixed(4),
        sellerGstin: org.gstin,
        buyerGstin: customer.taxId,
        placeOfSupply: customer.placeOfSupply ?? undefined,
        lines: [
          {
            description: deal.title,
            hsnSacCode: params.hsnSacCode?.trim() || "998314",
            quantity: "1",
            taxableAmount: dealAmt.toFixed(2),
            taxRatePercent: taxRate.toFixed(4),
          },
        ],
      });
      const taxAmt = roundMoney(d(snapshot.totalTaxAmount), 2);
      const grandTotal = roundMoney(d(snapshot.grandTotal), 2);
      const validUntil = new Date();
      validUntil.setUTCDate(validUntil.getUTCDate() + 30);

      const quote = await tx.salesQuote.create({
        data: {
          organizationId: params.organizationId,
          quoteNumber,
          customerId: customer.id,
          quoteDate: new Date(todayStr),
          validUntil,
          currencyCode: fx.currencyCode,
          exchangeRate: toDbDecimal(fx.exchangeRate, 8),
          subtotal: toDbDecimal(dealAmt),
          taxTotal: toDbDecimal(taxAmt),
          grandTotal: toDbDecimal(grandTotal),
          status: "SENT",
          taxSnapshotJson: snapshot as unknown as Prisma.InputJsonValue,
          notes: `Generated from CRM Deal ${deal.dealNumber} (${deal.title})`,
          lines: {
            create: [
              {
                lineOrder: 1,
                description: deal.title,
                hsnSacCode: params.hsnSacCode?.trim() || "998314",
                quantity: toDbDecimal("1"),
                unitPrice: toDbDecimal(dealAmt),
                taxRatePct: toDbDecimal(taxRate, 4),
                lineTotal: toDbDecimal(grandTotal),
              },
            ],
          },
        },
        include: { lines: true, customer: true },
      });

      const updatedDeal = await tx.crmDeal.update({
        where: { id: deal.id },
        data: {
          status: deal.status === "WON" ? "WON" : "OPEN",
          stage: deal.stage === "QUALIFICATION" ? "PROPOSAL" : deal.stage,
          salesQuoteId: quote.id,
          partyId: customer.id,
        },
      });

      await recordEditLog(
        {
          organizationId: params.organizationId,
          entityType: "CrmDeal",
          entityId: deal.id,
          action: "UPDATE",
          nextJson: {
            dealNumber: deal.dealNumber,
            salesQuoteId: quote.id,
            quoteNumber: quote.quoteNumber,
            grandTotal: grandTotal.toFixed(2),
          },
          reason: `Converted CRM Deal ${deal.dealNumber} to Sales Quote ${quote.quoteNumber}`,
          actorId: params.actorId,
        },
        tx
      );

      return { targetType: "QUOTE" as const, deal: updatedDeal, quote, invoice: null };
    }

    // TARGET: INVOICE — Atomic CAS claim prevents concurrent duplicate posting
    const claimed = await tx.crmDeal.updateMany({
      where: {
        id: deal.id,
        organizationId: params.organizationId,
        salesInvoiceId: null,
        status: { notIn: ["LOST", "INVOICING", "QUOTING"] },
      },
      data: { status: "INVOICING" },
    });
    if (claimed.count !== 1) {
      throw new Error(`Deal ${deal.dealNumber} has already been invoiced or is closed lost.`);
    }

    const customer = await findOrCreateCustomerPartyTx(tx, {
      organizationId: params.organizationId,
      existingPartyId: params.customerId ?? deal.partyId,
      name: deal.party?.name ?? deal.lead?.companyName ?? deal.lead?.name ?? deal.title,
      email: deal.party?.email ?? deal.lead?.email,
      phone: deal.party?.phone ?? deal.lead?.phone,
      currencyCode: fx.currencyCode,
    });

    const [arAcc, revAcc, taxAcc] = await Promise.all([
      ensureSuiteLedgerAccount(tx, params.organizationId, "1100"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "4000"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "2100"),
    ]);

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
            description: `${deal.title} (${deal.dealNumber})`,
            hsnSacCode: params.hsnSacCode?.trim() || "998314",
            quantity: "1",
            unitPrice: dealAmt.toFixed(2),
            taxRatePct: taxRate.toFixed(2),
          },
        ],
        actorId: params.actorId,
      },
      tx
    );

    const updatedDeal = await tx.crmDeal.update({
      where: { id: deal.id },
      data: {
        status: "WON",
        stage: "CLOSED_WON",
        probabilityPct: toDbDecimal("100", 2),
        salesInvoiceId: invoice.id,
        partyId: customer.id,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmDeal",
        entityId: deal.id,
        action: "POST",
        nextJson: {
          dealNumber: deal.dealNumber,
          status: "WON",
          salesInvoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          grandTotal: invoice.grandTotal.toString(),
        },
        reason: `Converted CRM Deal ${deal.dealNumber} to Sales Invoice ${invoice.invoiceNumber} (Marked WON)`,
        actorId: params.actorId,
      },
      tx
    );

    return { targetType: "INVOICE" as const, deal: updatedDeal, quote: null, invoice };
  });
}

export async function createCrmActivity(params: {
  organizationId: string;
  activityType: CrmActivityType;
  subject: string;
  notes?: string | null;
  status?: string;
  dueAt?: string | null;
  leadId?: string | null;
  dealId?: string | null;
  partyId?: string | null;
  metadataJson?: Record<string, unknown> | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "CRM activity logging");

    if (params.leadId) {
      const lead = await tx.crmLead.findFirst({
        where: { id: params.leadId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!lead) throw new TenantOwnershipError("CRM lead does not belong to this organization.");
    }
    if (params.dealId) {
      const deal = await tx.crmDeal.findFirst({
        where: { id: params.dealId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!deal) throw new TenantOwnershipError("CRM deal does not belong to this organization.");
    }
    if (params.partyId) {
      const party = await tx.party.findFirst({
        where: { id: params.partyId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!party) throw new TenantOwnershipError("Party does not belong to this organization.");
    }

    const status = params.status?.trim().toUpperCase() || "OPEN";
    const activity = await tx.crmActivity.create({
      data: {
        organizationId: params.organizationId,
        activityType: params.activityType,
        subject: params.subject.trim(),
        notes: params.notes?.trim() || null,
        status,
        dueAt: params.dueAt ? new Date(params.dueAt) : null,
        completedAt: status === "COMPLETED" ? new Date() : null,
        leadId: params.leadId ?? null,
        dealId: params.dealId ?? null,
        partyId: params.partyId ?? null,
        ...(params.metadataJson
          ? { metadataJson: params.metadataJson as Prisma.InputJsonValue }
          : {}),
      },
      include: {
        lead: { select: { id: true, leadNumber: true, name: true } },
        deal: { select: { id: true, dealNumber: true, title: true } },
        party: { select: { id: true, name: true, code: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmActivity",
        entityId: activity.id,
        action: "CREATE",
        nextJson: {
          activityType: activity.activityType,
          subject: activity.subject,
          status: activity.status,
        },
        reason: `Logged ${activity.activityType} activity: ${activity.subject}`,
        actorId: params.actorId,
      },
      tx
    );

    return activity;
  });
}

// Re-export createSalesQuote reference so callers can optionally use it directly if needed
export { createSalesQuote };

// ============================================================================
// 2. THRIVE LOYALTY & REFERRALS (Ind AS 115 + CGST Sec 15(3) GL ENGINE)
// ============================================================================

export interface LoyaltyTierRule {
  name: string;
  minLifetimePoints: number;
  earnMultiplier: string;
  perk?: string;
}

export interface LoyaltyTiersConfig {
  expiryDays: number;
  referralBonusPoints: number;
  tiers: LoyaltyTierRule[];
}

export const DEFAULT_LOYALTY_TIERS_CONFIG: LoyaltyTiersConfig = {
  expiryDays: 365,
  referralBonusPoints: 100,
  tiers: [
    { name: "BRONZE", minLifetimePoints: 0, earnMultiplier: "1.0", perk: "Standard points earning" },
    { name: "SILVER", minLifetimePoints: 500, earnMultiplier: "1.25", perk: "Priority support + 1.25x earn" },
    { name: "GOLD", minLifetimePoints: 1500, earnMultiplier: "1.5", perk: "Free shipping + 1.5x earn" },
    { name: "PLATINUM", minLifetimePoints: 5000, earnMultiplier: "2.0", perk: "VIP concierge + 2x earn" },
  ],
};

export function parseLoyaltyTiersConfig(raw: unknown): LoyaltyTiersConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_LOYALTY_TIERS_CONFIG;
  }
  const obj = raw as Record<string, unknown>;
  const expiryDays =
    typeof obj.expiryDays === "number" && Number.isFinite(obj.expiryDays) && obj.expiryDays >= 0
      ? Math.trunc(obj.expiryDays)
      : DEFAULT_LOYALTY_TIERS_CONFIG.expiryDays;
  const referralBonusPoints =
    typeof obj.referralBonusPoints === "number" &&
    Number.isFinite(obj.referralBonusPoints) &&
    obj.referralBonusPoints >= 0
      ? Math.trunc(obj.referralBonusPoints)
      : DEFAULT_LOYALTY_TIERS_CONFIG.referralBonusPoints;
  const tiers = Array.isArray(obj.tiers) && obj.tiers.length > 0
    ? (obj.tiers as LoyaltyTierRule[])
    : DEFAULT_LOYALTY_TIERS_CONFIG.tiers;
  return { expiryDays, referralBonusPoints, tiers };
}

export function computeLoyaltyTierName(lifetimePoints: number, tiersJson: unknown): string {
  const cfg = parseLoyaltyTiersConfig(tiersJson);
  const sorted = [...cfg.tiers].sort((a, b) => b.minLifetimePoints - a.minLifetimePoints);
  for (const tier of sorted) {
    if (lifetimePoints >= tier.minLifetimePoints) {
      return tier.name.toUpperCase();
    }
  }
  return "BRONZE";
}

export async function upsertLoyaltyProgram(params: {
  organizationId: string;
  programId?: string;
  name: string;
  earnRatePerCurrency: string;
  redemptionValuePerPoint: string;
  expiryDays?: number;
  referralBonusPoints?: number;
  tiers?: LoyaltyTierRule[];
  isActive?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Loyalty program configuration");

    const earnRate = parseSafeDecimal(params.earnRatePerCurrency, "Earn rate");
    const redeemVal = parseSafeDecimal(params.redemptionValuePerPoint, "Redemption value per point");
    if (earnRate.lt(0) || redeemVal.lte(0)) {
      throw new Error("Earn rate must be >= 0 and redemption value per point must be > 0.");
    }

    const liabilityAcc = await ensureSuiteLedgerAccount(tx, params.organizationId, "2230");
    const tiersConfig: LoyaltyTiersConfig = {
      expiryDays: Math.max(0, Math.trunc(params.expiryDays ?? 365)),
      referralBonusPoints: Math.max(0, Math.trunc(params.referralBonusPoints ?? 100)),
      tiers: params.tiers && params.tiers.length > 0 ? params.tiers : DEFAULT_LOYALTY_TIERS_CONFIG.tiers,
    };

    let program;
    if (params.programId) {
      const existing = await tx.loyaltyProgram.findFirst({
        where: { id: params.programId, organizationId: params.organizationId },
      });
      if (!existing) {
        throw new TenantOwnershipError("Loyalty program does not belong to this organization.");
      }
      program = await tx.loyaltyProgram.update({
        where: { id: existing.id },
        data: {
          name: params.name.trim(),
          earnRatePerCurrency: toDbDecimal(earnRate),
          redemptionValuePerPoint: toDbDecimal(redeemVal),
          tiersJson: tiersConfig as unknown as Prisma.InputJsonValue,
          liabilityAccountId: existing.liabilityAccountId ?? liabilityAcc.id,
          ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
        },
      });
    } else {
      program = await tx.loyaltyProgram.create({
        data: {
          organizationId: params.organizationId,
          name: params.name.trim(),
          earnRatePerCurrency: toDbDecimal(earnRate),
          redemptionValuePerPoint: toDbDecimal(redeemVal),
          tiersJson: tiersConfig as unknown as Prisma.InputJsonValue,
          liabilityAccountId: liabilityAcc.id,
          isActive: params.isActive ?? true,
        },
      });
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "LoyaltyProgram",
        entityId: program.id,
        action: params.programId ? "UPDATE" : "CREATE",
        nextJson: program,
        reason: `Saved Thrive Loyalty program "${program.name}" (GL 2230)`,
        actorId: params.actorId,
      },
      tx
    );

    return program;
  });
}

export async function enrollLoyaltyMember(params: {
  organizationId: string;
  programId: string;
  partyId: string;
  referredByCode?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Loyalty member enrollment");

    const [program, party] = await Promise.all([
      tx.loyaltyProgram.findFirst({
        where: { id: params.programId, organizationId: params.organizationId },
      }),
      tx.party.findFirst({
        where: { id: params.partyId, organizationId: params.organizationId },
      }),
    ]);
    if (!program) {
      throw new TenantOwnershipError("Loyalty program does not belong to this organization.");
    }
    if (!party) {
      throw new TenantOwnershipError("Customer party does not belong to this organization.");
    }

    const existing = await tx.loyaltyAccount.findUnique({
      where: { programId_partyId: { programId: program.id, partyId: party.id } },
    });
    if (existing) {
      throw new Error(`Customer "${party.name}" is already enrolled in "${program.name}".`);
    }

    const referralCode = `THRIVE-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const account = await tx.loyaltyAccount.create({
      data: {
        organizationId: params.organizationId,
        programId: program.id,
        partyId: party.id,
        pointsBalance: 0,
        lifetimePoints: 0,
        tierName: "BRONZE",
        referralCode,
      },
      include: { party: { select: { id: true, name: true, code: true } }, program: true },
    });

    let referralAwarded: { referrerAccountId: string; bonusPoints: number; voucherNumber?: string } | null = null;
    const trimmedRef = params.referredByCode?.trim().toUpperCase();
    if (trimmedRef) {
      const referrer = await tx.loyaltyAccount.findFirst({
        where: {
          organizationId: params.organizationId,
          programId: program.id,
          referralCode: trimmedRef,
          id: { not: account.id },
        },
      });
      const cfg = parseLoyaltyTiersConfig(program.tiersJson);
      if (referrer && cfg.referralBonusPoints > 0) {
        const res = await postLoyaltyPointsEntry(
          {
            organizationId: params.organizationId,
            accountId: referrer.id,
            entryType: "EARN",
            points: cfg.referralBonusPoints,
            sourceType: "REFERRAL_BONUS",
            sourceId: account.id,
            notes: `Referral bonus for enrolling ${party.name} (${trimmedRef})`,
            actorId: params.actorId,
          },
          tx
        );
        referralAwarded = {
          referrerAccountId: referrer.id,
          bonusPoints: cfg.referralBonusPoints,
          voucherNumber: res.voucher?.voucherNumber,
        };
      }
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "LoyaltyAccount",
        entityId: account.id,
        action: "CREATE",
        nextJson: {
          partyId: party.id,
          referralCode: account.referralCode,
          referralAwarded,
        },
        reason: `Enrolled ${party.name} into Thrive Loyalty (${account.referralCode})`,
        actorId: params.actorId,
      },
      tx
    );

    return { account, referralAwarded };
  });
}

/**
 * Core Thrive Loyalty GL Engine (Ind AS 115 + CGST Sec 15(3)):
 * - EARN: Dr 4000 Sales Revenue / Cr 2230 Customer Loyalty Points Liability
 * - REDEEM: Atomic CAS (pointsBalance >= points) + Dr 2230 Liability / Cr 4000 Sales Revenue
 * - EXPIRE_BREAKAGE: Atomic CAS (pointsBalance >= points) + Dr 2230 Liability / Cr 4210 Breakage Income
 * Exported for both `/api/suites/loyalty` and `/api/pos` checkout integration.
 */
export async function postLoyaltyPointsEntry(
  params: {
    organizationId: string;
    accountId: string;
    entryType: "EARN" | "REDEEM" | "EXPIRE_BREAKAGE";
    points: number;
    postingDate?: string;
    sourceType?: string | null;
    sourceId?: string | null;
    notes?: string | null;
    actorId: string;
  },
  externalTx?: Prisma.TransactionClient
) {
  const run = async (tx: Prisma.TransactionClient) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, `Loyalty ${params.entryType.toLowerCase()} posting`);

    const pts = Math.trunc(params.points);
    if (!Number.isInteger(pts) || pts <= 0) {
      throw new Error("Loyalty points must be a positive integer.");
    }

    const account = await tx.loyaltyAccount.findFirst({
      where: { id: params.accountId, organizationId: params.organizationId },
      include: {
        program: true,
        party: { select: { id: true, name: true, code: true } },
      },
    });
    if (!account) {
      throw new TenantOwnershipError("Loyalty account does not belong to the active organization.");
    }

    const monetaryValue = roundMoney(
      mulMoney(pts, account.program.redemptionValuePerPoint.toString(), 4),
      2
    );

    // Resolve GL accounts (verify program.liabilityAccountId tenant ownership if set)
    let liabilityAccountId: string;
    if (account.program.liabilityAccountId) {
      const ownedLiability = await tx.ledgerAccount.findFirst({
        where: { id: account.program.liabilityAccountId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!ownedLiability) {
        throw new TenantOwnershipError(
          "Loyalty program liability ledger does not belong to this organization."
        );
      }
      liabilityAccountId = ownedLiability.id;
    } else {
      const acc2230 = await ensureSuiteLedgerAccount(tx, params.organizationId, "2230");
      liabilityAccountId = acc2230.id;
    }

    const postingDate = params.postingDate || new Date().toISOString().slice(0, 10);
    let pointsDelta = pts;
    let updatedBalance = account.pointsBalance;
    let updatedLifetime = account.lifetimePoints;
    let updatedTier = account.tierName;
    let debitAccountId: string;
    let creditAccountId: string;
    let narration: string;

    if (params.entryType === "EARN") {
      const acc4000 = await ensureSuiteLedgerAccount(tx, params.organizationId, "4000");
      const incremented = await tx.loyaltyAccount.update({
        where: { id: account.id },
        data: {
          pointsBalance: { increment: pts },
          lifetimePoints: { increment: pts },
        },
      });
      updatedBalance = incremented.pointsBalance;
      updatedLifetime = incremented.lifetimePoints;
      updatedTier = computeLoyaltyTierName(updatedLifetime, account.program.tiersJson);
      if (updatedTier !== incremented.tierName) {
        await tx.loyaltyAccount.update({
          where: { id: account.id },
          data: { tierName: updatedTier },
        });
      }

      // Ind AS 115: Defer portion of sales revenue to Customer Loyalty Points Liability (2230)
      debitAccountId = acc4000.id;
      creditAccountId = liabilityAccountId;
      narration = `Ind AS 115 Loyalty Earn Deferral (+${pts} pts) — ${account.party.name}`;
      pointsDelta = pts;
    } else if (params.entryType === "REDEEM") {
      // Atomic conditional CAS prevents concurrent double-redemption
      const claimed = await tx.loyaltyAccount.updateMany({
        where: {
          id: account.id,
          organizationId: params.organizationId,
          pointsBalance: { gte: pts },
        },
        data: {
          pointsBalance: { decrement: pts },
        },
      });
      if (claimed.count !== 1) {
        throw new Error(
          `Insufficient loyalty points balance: requested ${pts} pts, available ${account.pointsBalance} pts.`
        );
      }

      const acc4000 = await ensureSuiteLedgerAccount(tx, params.organizationId, "4000");
      updatedBalance = account.pointsBalance - pts;
      // Ind AS 115 / CGST Sec 15(3): Release loyalty liability into Sales Revenue on redemption
      debitAccountId = liabilityAccountId;
      creditAccountId = acc4000.id;
      narration = `Thrive Loyalty Redemption (-${pts} pts, Ind AS 115 / CGST Sec 15(3)) — ${account.party.name}`;
      pointsDelta = -pts;
    } else {
      // EXPIRE_BREAKAGE — Atomic conditional CAS
      const claimed = await tx.loyaltyAccount.updateMany({
        where: {
          id: account.id,
          organizationId: params.organizationId,
          pointsBalance: { gte: pts },
        },
        data: {
          pointsBalance: { decrement: pts },
        },
      });
      if (claimed.count !== 1) {
        throw new Error(
          `Insufficient loyalty points balance for expiry breakage: requested ${pts} pts, available ${account.pointsBalance} pts.`
        );
      }

      const acc4210 = await ensureSuiteLedgerAccount(tx, params.organizationId, "4210");
      updatedBalance = account.pointsBalance - pts;
      // Recognize expired unredeemed points into Breakage & Other Operating Income (4210)
      debitAccountId = liabilityAccountId;
      creditAccountId = acc4210.id;
      narration = `Thrive Loyalty Breakage / Expiry (-${pts} pts) — ${account.party.name}`;
      pointsDelta = -pts;
    }

    let voucher: { id: string; voucherNumber: string } | null = null;
    if (monetaryValue.gt(0)) {
      const posted = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "JOURNAL",
          postingDate,
          referenceNumber: `LOY-${params.entryType.slice(0, 3)}-${account.referralCode.slice(-4)}`,
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          narration: params.notes ? `${narration} | ${params.notes}` : narration,
          postImmediately: true,
          sourceEntityType: "LoyaltyLedgerEntry",
          lines: [
            {
              accountId: debitAccountId,
              partyRef: account.partyId,
              debitAmount: toDbDecimal(monetaryValue),
              creditAmount: "0.0000",
              narration,
            },
            {
              accountId: creditAccountId,
              partyRef: account.partyId,
              debitAmount: "0.0000",
              creditAmount: toDbDecimal(monetaryValue),
              narration,
            },
          ],
        },
        params.actorId,
        tx
      );
      voucher = { id: posted.voucher.id, voucherNumber: posted.voucher.voucherNumber };
    }

    const entry = await tx.loyaltyLedgerEntry.create({
      data: {
        organizationId: params.organizationId,
        accountId: account.id,
        entryType: params.entryType,
        pointsDelta,
        monetaryValue: toDbDecimal(monetaryValue),
        sourceType: params.sourceType ?? "THRIVE_LOYALTY",
        sourceId: params.sourceId ?? null,
        voucherId: voucher?.id ?? null,
        notes: params.notes?.trim() || narration,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "LoyaltyAccount",
        entityId: account.id,
        action: "POST",
        previousJson: { pointsBalance: account.pointsBalance, tierName: account.tierName },
        nextJson: {
          entryType: params.entryType,
          pointsDelta,
          monetaryValue: monetaryValue.toFixed(2),
          pointsBalance: updatedBalance,
          tierName: updatedTier,
          voucherId: voucher?.id ?? null,
        },
        reason: `Loyalty ${params.entryType}: ${pointsDelta > 0 ? `+${pointsDelta}` : pointsDelta} pts (${monetaryValue.toFixed(2)})`,
        actorId: params.actorId,
      },
      tx
    );

    return {
      entry,
      voucher,
      account: {
        id: account.id,
        pointsBalance: updatedBalance,
        lifetimePoints: updatedLifetime,
        tierName: updatedTier,
      },
      monetaryValue: monetaryValue.toFixed(2),
    };
  };

  return externalTx ? run(externalTx) : prisma.$transaction(run);
}

// ============================================================================
// 3. BOOKINGS (SERVICES, OVERLAP CHECK, RFC 5545 .ICS & SAC 9983 BILLING)
// ============================================================================

export interface BookingAvailabilityConfig {
  staffName: string;
  timezone: string;
  daysOfWeek: number[];
  startHour: number;
  endHour: number;
  slots: string[];
}

export function escapeIcsText(input: string): string {
  return input
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function formatIcsUtcTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/**
 * Pure RFC 5545 `.ics` Calendar string generator (zero disk writes).
 */
export function generateBookingIcs(params: {
  appointmentId: string;
  serviceTitle: string;
  organizationName: string;
  staffName?: string | null;
  customerName: string;
  customerEmail: string;
  scheduledAt: Date | string;
  durationMinutes: number;
  notes?: string | null;
}): string {
  const start =
    params.scheduledAt instanceof Date ? params.scheduledAt : new Date(params.scheduledAt);
  if (Number.isNaN(start.getTime())) {
    throw new Error("Invalid appointment scheduledAt timestamp for .ics export.");
  }
  const end = new Date(start.getTime() + Math.max(5, params.durationMinutes) * 60_000);
  const now = new Date();
  const descriptionParts = [
    `Consultation: ${params.serviceTitle}`,
    params.staffName ? `Consultant / Staff: ${params.staffName}` : null,
    `Customer: ${params.customerName} (${params.customerEmail})`,
    params.notes ? `Notes: ${params.notes}` : null,
  ].filter(Boolean);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PrimeCore ERP//Bookings//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(params.appointmentId)}@primecore.erp`,
    `DTSTAMP:${formatIcsUtcTimestamp(now)}`,
    `DTSTART:${formatIcsUtcTimestamp(start)}`,
    `DTEND:${formatIcsUtcTimestamp(end)}`,
    `SUMMARY:${escapeIcsText(`${params.serviceTitle} — ${params.organizationName}`)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join("\n"))}`,
    `ORGANIZER;CN=${escapeIcsText(params.organizationName)}:mailto:bookings@primecore.erp`,
    `ATTENDEE;CN=${escapeIcsText(params.customerName)}:mailto:${escapeIcsText(params.customerEmail)}`,
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  return lines.join("\r\n");
}

export async function createBookingService(params: {
  organizationId: string;
  title: string;
  slug?: string;
  description?: string | null;
  durationMinutes: number;
  feeAmount: string;
  currencyCode?: string;
  taxRatePct?: string;
  hsnSacCode?: string;
  staffName?: string;
  availabilitySlots?: string[];
  timezone?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "Booking service creation");

    const fee = roundMoney(parseSafeDecimal(params.feeAmount, "Consultation fee"), 2);
    const tax = roundMoney(parseSafeDecimal(params.taxRatePct ?? "18", "Tax rate"), 4);
    if (fee.lt(0) || tax.lt(0) || tax.gt(100)) {
      throw new Error("Fee amount and tax rate must be valid non-negative numbers.");
    }
    const duration = Math.trunc(params.durationMinutes);
    if (duration < 5 || duration > 480) {
      throw new Error("Duration must be between 5 and 480 minutes.");
    }

    const baseSlug = slugifyPublicIdentifier(params.slug || params.title, "book");
    const existingSlug = await tx.bookingService.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    const finalSlug = existingSlug
      ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`
      : baseSlug;

    const tz = params.timezone?.trim() || "Asia/Kolkata";
    if (!isValidIanaTimeZone(tz)) {
      throw new Error(`Invalid IANA timezone "${tz}".`);
    }
    const rawSlots =
      params.availabilitySlots && params.availabilitySlots.length > 0
        ? params.availabilitySlots.map((s) => s.trim()).filter(Boolean)
        : ["09:30", "11:00", "14:00", "15:30", "17:00"];
    const invalidSlot = rawSlots.find((s) => !isValidSlotTime(s));
    if (invalidSlot) {
      throw new Error(`Invalid time slot "${invalidSlot}". Use 24-hour HH:MM format (e.g. 09:30).`);
    }

    const availabilityJson: BookingAvailabilityConfig = {
      staffName: params.staffName?.trim() || "Lead Consultant",
      timezone: tz,
      daysOfWeek: [1, 2, 3, 4, 5],
      startHour: 9,
      endHour: 18,
      slots: Array.from(new Set(rawSlots)),
    };

    const service = await tx.bookingService.create({
      data: {
        organizationId: params.organizationId,
        slug: finalSlug,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        durationMinutes: duration,
        feeAmount: toDbDecimal(fee),
        currencyCode: params.currencyCode ?? org.baseCurrencyCode,
        taxRatePct: toDbDecimal(tax, 4),
        hsnSacCode: params.hsnSacCode?.trim() || "998314",
        availabilityJson: availabilityJson as unknown as Prisma.InputJsonValue,
        isActive: true,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "BookingService",
        entityId: service.id,
        action: "CREATE",
        nextJson: service,
        reason: `Created booking service "${service.title}" (/p/book/${service.slug})`,
        actorId: params.actorId,
      },
      tx
    );

    return service;
  });
}

/**
 * Books a public appointment on `/p/book/[slug]` with 423 Locked enforcement
 * and double-booking slot overlap check inside a single transaction.
 */
export async function bookPublicAppointment(params: {
  slug: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  scheduledAt: string;
  notes?: string | null;
}) {
  const start = new Date(params.scheduledAt);
  if (Number.isNaN(start.getTime())) {
    throw new Error("Invalid appointment date/time.");
  }

  return prisma.$transaction(async (tx) => {
    const service = await tx.bookingService.findUnique({
      where: { slug: params.slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
      },
    });
    if (!service || !service.isActive) {
      throw new Error("Booking service not found or inactive.");
    }

    assertActiveOrganizationForMutation(service.organization.status, "Public appointment booking");

    // Serialize concurrent bookings on the same BookingService row to prevent double-booking races
    if (typeof tx.bookingService.updateMany === "function") {
      const activeGuard = await tx.bookingService.updateMany({
        where: { id: service.id, organizationId: service.organizationId, isActive: true },
        data: { updatedAt: new Date() },
      });
      if (activeGuard.count !== 1) {
        throw new Error("Booking service is no longer active.");
      }
    }

    const durationMs = Math.max(5, service.durationMinutes) * 60_000;
    const reqStartMs = start.getTime();
    const reqEndMs = reqStartMs + durationMs;

    // Check active appointments in surrounding window for exact interval overlap
    const windowStart = new Date(reqStartMs - 12 * 3600_000);
    const windowEnd = new Date(reqEndMs + 12 * 3600_000);
    const existingAppts = await tx.bookingAppointment.findMany({
      where: {
        organizationId: service.organizationId,
        serviceId: service.id,
        status: { notIn: ["CANCELLED", "NO_SHOW"] },
        scheduledAt: { gte: windowStart, lte: windowEnd },
      },
      select: { id: true, scheduledAt: true },
    });

    for (const appt of existingAppts) {
      const apptStartMs = appt.scheduledAt.getTime();
      const apptEndMs = apptStartMs + durationMs;
      if (reqStartMs < apptEndMs && apptStartMs < reqEndMs) {
        throw new Error(
          "Selected time slot overlaps with an existing booked appointment. Please choose another slot."
        );
      }
    }

    const trimmedEmail = params.customerEmail.trim().toLowerCase();
    const matchingParty = await tx.party.findFirst({
      where: {
        organizationId: service.organizationId,
        email: { equals: trimmedEmail, mode: "insensitive" },
        partyType: { in: ["CUSTOMER", "BOTH"] },
      },
      select: { id: true },
    });

    const appointment = await tx.bookingAppointment.create({
      data: {
        organizationId: service.organizationId,
        serviceId: service.id,
        partyId: matchingParty?.id ?? null,
        customerName: params.customerName.trim(),
        customerEmail: trimmedEmail,
        customerPhone: params.customerPhone?.trim() || null,
        scheduledAt: start,
        status: "CONFIRMED",
        notes: params.notes?.trim() || null,
      },
      include: { service: true },
    });

    const actorId = await resolveSystemActorId(tx, service.organizationId, null);
    await recordEditLog(
      {
        organizationId: service.organizationId,
        entityType: "BookingAppointment",
        entityId: appointment.id,
        action: "CREATE",
        nextJson: {
          serviceTitle: service.title,
          customerName: appointment.customerName,
          scheduledAt: appointment.scheduledAt.toISOString(),
        },
        reason: `Public booking confirmed for "${service.title}"`,
        actorId,
      },
      tx
    );

    const avail =
      service.availabilityJson &&
      typeof service.availabilityJson === "object" &&
      !Array.isArray(service.availabilityJson)
        ? (service.availabilityJson as Record<string, unknown>)
        : {};
    const icsContent = generateBookingIcs({
      appointmentId: appointment.id,
      serviceTitle: service.title,
      organizationName: service.organization.name,
      staffName: typeof avail.staffName === "string" ? avail.staffName : null,
      customerName: appointment.customerName,
      customerEmail: appointment.customerEmail,
      scheduledAt: appointment.scheduledAt,
      durationMinutes: service.durationMinutes,
      notes: appointment.notes,
    });

    return { appointment, service, organizationName: service.organization.name, icsContent };
  });
}

/**
 * Atomic CAS 1-Click "Bill Consultation (SAC 9983)" posting a real SalesInvoice + EditLog.
 */
export async function billBookingAppointment(params: {
  organizationId: string;
  appointmentId: string;
  feeOverride?: string;
  exchangeRate?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "Consultation billing");

    const appointment = await tx.bookingAppointment.findFirst({
      where: { id: params.appointmentId, organizationId: params.organizationId },
      include: { service: true, party: true },
    });
    if (!appointment) {
      throw new TenantOwnershipError(
        "Booking appointment does not belong to the active organization."
      );
    }

    const feeAmt = roundMoney(
      parseSafeDecimal(
        params.feeOverride ?? appointment.service.feeAmount.toString(),
        "Consultation fee"
      ),
      2
    );
    if (feeAmt.lte(0)) {
      throw new Error("Consultation fee must be greater than zero to post an invoice.");
    }

    const fx = resolveDocumentExchangeRate(
      appointment.service.currencyCode,
      org.baseCurrencyCode,
      params.exchangeRate
    );

    // Atomic CAS prevents double-billing
    const claimed = await tx.bookingAppointment.updateMany({
      where: {
        id: appointment.id,
        organizationId: params.organizationId,
        salesInvoiceId: null,
        status: { notIn: ["CANCELLED", "BILLING"] },
      },
      data: { status: "BILLING" },
    });
    if (claimed.count !== 1) {
      throw new Error("Appointment has already been billed or is cancelled.");
    }

    const customer = await findOrCreateCustomerPartyTx(tx, {
      organizationId: params.organizationId,
      existingPartyId: appointment.partyId,
      name: appointment.customerName,
      email: appointment.customerEmail,
      phone: appointment.customerPhone,
      currencyCode: fx.currencyCode,
    });

    const [arAcc, revAcc, taxAcc] = await Promise.all([
      ensureSuiteLedgerAccount(tx, params.organizationId, "1100"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "4000"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "2100"),
    ]);

    const invoiceDate = new Date().toISOString().slice(0, 10);
    const sacCode = appointment.service.hsnSacCode?.trim() || "998314";
    const invoice = await createAndPostSalesInvoice(
      {
        organizationId: params.organizationId,
        customerId: customer.id,
        invoiceDate,
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        receivableAccountId: customer.receivableAccountId ?? arAcc.id,
        revenueAccountId: revAcc.id,
        outputTaxAccountId: taxAcc.id,
        lines: [
          {
            description: `Consultation: ${appointment.service.title} (${appointment.scheduledAt.toISOString().slice(0, 10)})`,
            hsnSacCode: sacCode,
            quantity: "1",
            unitPrice: feeAmt.toFixed(2),
            taxRatePct: appointment.service.taxRatePct.toString(),
          },
        ],
        actorId: params.actorId,
      },
      tx
    );

    const updated = await tx.bookingAppointment.update({
      where: { id: appointment.id },
      data: {
        salesInvoiceId: invoice.id,
        partyId: customer.id,
        status: "COMPLETED",
      },
      include: { service: true, salesInvoice: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "BookingAppointment",
        entityId: appointment.id,
        action: "POST",
        nextJson: {
          salesInvoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          sacCode,
          grandTotal: invoice.grandTotal.toString(),
        },
        reason: `Billed consultation "${appointment.service.title}" (SAC ${sacCode}) -> Invoice ${invoice.invoiceNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return { appointment: updated, invoice };
  });
}

// ============================================================================
// 4. FORMS (DECLARATIVE JSON BUILDER, DPDP CONSENT, FORMULA-SAFE CSV, LEAD CAS)
// ============================================================================

export interface FormFieldSpec {
  id: string;
  name: string;
  label: string;
  type: "TEXT" | "EMAIL" | "PHONE" | "TEXTAREA" | "NUMBER" | "SELECT" | "CHECKBOX" | "DATE";
  required: boolean;
  placeholder?: string;
  options?: string[];
}

export interface FormSettingsSpec {
  requireConsent: boolean;
  consentPurposeText: string;
  submitButtonLabel: string;
  thankYouMessage: string;
}

export const DEFAULT_DPDP_CONSENT_TEXT =
  "I hereby provide free, specific, informed, and unambiguous consent under Section 6 of the Digital Personal Data Protection (DPDP) Act, 2023 for the processing of the personal details submitted in this form for inquiry fulfillment and customer onboarding.";

export async function createFormDefinition(params: {
  organizationId: string;
  title: string;
  slug?: string;
  description?: string | null;
  fields: FormFieldSpec[];
  settings?: Partial<FormSettingsSpec>;
  isPublished?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Form creation");

    if (params.fields.length === 0) {
      throw new Error("A form must include at least one declarative field.");
    }
    const seenNames = new Set<string>();
    for (const f of params.fields) {
      const key = f.name.trim().toLowerCase();
      if (seenNames.has(key)) {
        throw new Error(`Duplicate form field name "${f.name}". Each field must have a unique name.`);
      }
      seenNames.add(key);
    }

    const baseSlug = slugifyPublicIdentifier(params.slug || params.title, "form");
    const existingSlug = await tx.formSurvey.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    const finalSlug = existingSlug
      ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`
      : baseSlug;

    const settings: FormSettingsSpec = {
      requireConsent: params.settings?.requireConsent !== false,
      consentPurposeText:
        params.settings?.consentPurposeText?.trim() || DEFAULT_DPDP_CONSENT_TEXT,
      submitButtonLabel: params.settings?.submitButtonLabel?.trim() || "Submit Form",
      thankYouMessage:
        params.settings?.thankYouMessage?.trim() ||
        "Thank you! Your response has been securely recorded.",
    };

    const form = await tx.formSurvey.create({
      data: {
        organizationId: params.organizationId,
        kind: "FORM",
        slug: finalSlug,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        fieldsJson: params.fields as unknown as Prisma.InputJsonValue,
        settingsJson: settings as unknown as Prisma.InputJsonValue,
        isPublished: params.isPublished ?? true,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "FormSurvey",
        entityId: form.id,
        action: "CREATE",
        nextJson: { slug: form.slug, title: form.title, fieldCount: params.fields.length },
        reason: `Created DPDP-compliant intake form "${form.title}" (/p/form/${form.slug})`,
        actorId: params.actorId,
      },
      tx
    );

    return form;
  });
}

export async function submitPublicForm(params: {
  slug: string;
  submitterName?: string | null;
  submitterEmail?: string | null;
  answers: Record<string, string | number | boolean | null>;
  consentGiven: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const form = await tx.formSurvey.findUnique({
      where: { slug: params.slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
      },
    });
    if (!form || form.kind !== "FORM" || !form.isPublished) {
      throw new Error("Form not found or not currently published.");
    }

    assertActiveOrganizationForMutation(form.organization.status, "Public form submission");

    const settingsObj =
      form.settingsJson && typeof form.settingsJson === "object" && !Array.isArray(form.settingsJson)
        ? (form.settingsJson as Partial<FormSettingsSpec>)
        : {};
    const requireConsent = settingsObj.requireConsent !== false;
    if (requireConsent && !params.consentGiven) {
      throw new Error(
        "Explicit DPDP Act 2023 consent is required before submitting personal data."
      );
    }

    const fields = Array.isArray(form.fieldsJson)
      ? (form.fieldsJson as unknown as FormFieldSpec[])
      : [];

    const sanitizedAnswers: Record<string, string | number | boolean | null> = {};
    for (const field of fields) {
      const val = params.answers[field.name];
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === "string" && val.trim() === "") ||
        (field.type === "CHECKBOX" && val === false);
      if (field.required && isEmpty) {
        throw new Error(`Required field "${field.label}" cannot be empty.`);
      }
      if (!isEmpty && val !== undefined && val !== null) {
        if (field.type === "EMAIL") {
          const emailStr = String(val).trim();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr)) {
            throw new Error(`Field "${field.label}" must be a valid email address.`);
          }
          sanitizedAnswers[field.name] = emailStr.toLowerCase();
        } else if (field.type === "NUMBER") {
          parseSafeDecimal(String(val), field.label);
          sanitizedAnswers[field.name] = typeof val === "number" ? val : String(val).trim();
        } else if (
          field.type === "SELECT" &&
          Array.isArray(field.options) &&
          field.options.length > 0 &&
          !field.options.includes(String(val))
        ) {
          throw new Error(`Field "${field.label}" contains an unsupported option.`);
        } else {
          sanitizedAnswers[field.name] =
            typeof val === "string" ? val.trim().slice(0, 4000) : val;
        }
      } else if (val !== undefined) {
        sanitizedAnswers[field.name] = val;
      }
    }

    const storedAnswers = fields.length > 0 ? sanitizedAnswers : params.answers;

    // Derive submitterName/Email cleanly from explicit fields or answers
    let resolvedName = params.submitterName?.trim() || null;
    let resolvedEmail = params.submitterEmail?.trim().toLowerCase() || null;
    for (const field of fields) {
      const val = storedAnswers[field.name];
      if (!resolvedEmail && field.type === "EMAIL" && typeof val === "string" && val.trim()) {
        resolvedEmail = val.trim().toLowerCase();
      }
      if (
        !resolvedName &&
        (field.name.toLowerCase().includes("name") || field.label.toLowerCase().includes("name")) &&
        typeof val === "string" &&
        val.trim()
      ) {
        resolvedName = val.trim();
      }
    }

    const submission = await tx.formSubmission.create({
      data: {
        organizationId: form.organizationId,
        formId: form.id,
        submitterName: resolvedName,
        submitterEmail: resolvedEmail,
        answersJson: storedAnswers as Prisma.InputJsonValue,
        consentGiven: Boolean(params.consentGiven),
      },
    });

    const actorId = await resolveSystemActorId(tx, form.organizationId, null);
    await recordEditLog(
      {
        organizationId: form.organizationId,
        entityType: "FormSubmission",
        entityId: submission.id,
        action: "CREATE",
        nextJson: {
          formSlug: form.slug,
          consentGiven: submission.consentGiven,
          submitterName: submission.submitterName,
        },
        reason: `Recorded public form submission on "${form.title}" (DPDP consent: ${submission.consentGiven ? "YES" : "NO"})`,
        actorId,
      },
      tx
    );

    return {
      submission,
      thankYouMessage:
        settingsObj.thankYouMessage || "Thank you! Your response has been securely recorded.",
    };
  });
}

/**
 * Formula-safe CSV export helper neutralizing =, +, -, @, \t, \r cells (OWASP CSV Injection).
 */
export function buildFormSubmissionsSafeCsv(params: {
  fields: FormFieldSpec[];
  submissions: Array<{
    id: string;
    createdAt: Date | string;
    submitterName: string | null;
    submitterEmail: string | null;
    consentGiven: boolean;
    convertedLeadId: string | null;
    answersJson: unknown;
  }>;
}): string {
  const headers = [
    "Submission ID",
    "Submitted At",
    "Submitter Name",
    "Submitter Email",
    "DPDP Consent",
    "Converted Lead ID",
    ...params.fields.map((f) => f.label),
  ];

  const rows = params.submissions.map((sub) => {
    const answers =
      sub.answersJson && typeof sub.answersJson === "object" && !Array.isArray(sub.answersJson)
        ? (sub.answersJson as Record<string, unknown>)
        : {};
    return [
      sub.id,
      sub.createdAt instanceof Date ? sub.createdAt.toISOString() : String(sub.createdAt),
      sub.submitterName ?? "",
      sub.submitterEmail ?? "",
      sub.consentGiven ? "YES" : "NO",
      sub.convertedLeadId ?? "",
      ...params.fields.map((f) => {
        const v = answers[f.name];
        return v === null || v === undefined ? "" : String(v);
      }),
    ];
  });

  return buildSafeCsv(headers, rows);
}

/**
 * Atomic CAS 1-Click "Push Submission -> CRM Lead" with convertedLeadId guard.
 */
export async function pushFormSubmissionToCrmLead(params: {
  organizationId: string;
  submissionId: string;
  estimatedValue?: string;
  ownerName?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "Form submission to CRM lead push");

    const submission = await tx.formSubmission.findFirst({
      where: { id: params.submissionId, organizationId: params.organizationId },
      include: { form: true },
    });
    if (!submission) {
      throw new TenantOwnershipError("Form submission does not belong to the active organization.");
    }

    // Atomic CAS guard prevents concurrent duplicate CRM lead creation
    const claimed = await tx.formSubmission.updateMany({
      where: {
        id: submission.id,
        organizationId: params.organizationId,
        convertedLeadId: null,
      },
      data: { convertedLeadId: "__CLAIMING__" },
    });
    if (claimed.count !== 1) {
      throw new Error("This form submission has already been pushed to CRM Leads.");
    }

    const answers =
      submission.answersJson &&
      typeof submission.answersJson === "object" &&
      !Array.isArray(submission.answersJson)
        ? (submission.answersJson as Record<string, unknown>)
        : {};

    const phoneVal =
      typeof answers.phone === "string"
        ? answers.phone
        : typeof answers.mobile === "string"
        ? answers.mobile
        : null;
    const companyVal =
      typeof answers.company === "string"
        ? answers.company
        : typeof answers.companyName === "string"
        ? answers.companyName
        : null;

    const lead = await createCrmLead(
      {
        organizationId: params.organizationId,
        name: submission.submitterName || submission.submitterEmail || `Lead from ${submission.form.title}`,
        companyName: companyVal,
        email: submission.submitterEmail,
        phone: phoneVal,
        source: "FORM",
        status: "NEW",
        estimatedValue: params.estimatedValue ?? "0",
        currencyCode: org.baseCurrencyCode,
        ownerName: params.ownerName ?? null,
        notes: `Captured via Form "${submission.form.title}" (DPDP Consent: ${submission.consentGiven ? "YES" : "NO"}). Answers: ${JSON.stringify(answers).slice(0, 500)}`,
        actorId: params.actorId,
      },
      tx
    );

    const updatedSubmission = await tx.formSubmission.update({
      where: { id: submission.id },
      data: { convertedLeadId: lead.id },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "FormSubmission",
        entityId: submission.id,
        action: "UPDATE",
        nextJson: { convertedLeadId: lead.id, leadNumber: lead.leadNumber },
        reason: `Pushed form submission ${submission.id} to CRM Lead ${lead.leadNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return { submission: updatedSubmission, lead };
  });
}

// ============================================================================
// 5. TRAINERCENTRAL ACADEMY (COURSES, ENROLLMENTS, CERTIFICATES & SAC 999293)
// ============================================================================

export interface CourseLessonSpec {
  id: string;
  title: string;
  type: "VIDEO" | "READING" | "QUIZ";
  durationMinutes: number;
  quizQuestionCount?: number;
}

export interface CourseModuleSpec {
  id: string;
  title: string;
  lessons: CourseLessonSpec[];
}

export async function createAcademyCourse(params: {
  organizationId: string;
  title: string;
  slug?: string;
  description?: string | null;
  price: string;
  currencyCode?: string;
  taxRatePct?: string;
  hsnSacCode?: string;
  curriculum?: CourseModuleSpec[];
  isPublished?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "Academy course creation");

    const price = roundMoney(parseSafeDecimal(params.price, "Course price"), 2);
    const tax = roundMoney(parseSafeDecimal(params.taxRatePct ?? "18", "Tax rate"), 4);
    if (price.lt(0) || tax.lt(0) || tax.gt(100)) {
      throw new Error("Course price and tax rate must be valid non-negative numbers.");
    }

    const baseSlug = slugifyPublicIdentifier(params.slug || params.title, "course");
    const existingSlug = await tx.academyCourse.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    const finalSlug = existingSlug
      ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`
      : baseSlug;

    const course = await tx.academyCourse.create({
      data: {
        organizationId: params.organizationId,
        slug: finalSlug,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        price: toDbDecimal(price),
        currencyCode: params.currencyCode ?? org.baseCurrencyCode,
        taxRatePct: toDbDecimal(tax, 4),
        hsnSacCode: params.hsnSacCode?.trim() || "999293",
        curriculumJson: (params.curriculum ?? []) as unknown as Prisma.InputJsonValue,
        isPublished: params.isPublished ?? true,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "AcademyCourse",
        entityId: course.id,
        action: "CREATE",
        nextJson: course,
        reason: `Created Academy Course "${course.title}" (SAC ${course.hsnSacCode})`,
        actorId: params.actorId,
      },
      tx
    );

    return course;
  });
}

export async function enrollPublicAcademyCourse(params: {
  slug: string;
  learnerName: string;
  learnerEmail: string;
}) {
  return prisma.$transaction(async (tx) => {
    const course = await tx.academyCourse.findUnique({
      where: { slug: params.slug },
      include: { organization: { select: { id: true, name: true, status: true } } },
    });
    if (!course || !course.isPublished) {
      throw new Error("Academy course not found or not published.");
    }

    assertActiveOrganizationForMutation(course.organization.status, "Public course enrollment");

    const email = params.learnerEmail.trim().toLowerCase();
    const party = await tx.party.findFirst({
      where: {
        organizationId: course.organizationId,
        email: { equals: email, mode: "insensitive" },
        partyType: { in: ["CUSTOMER", "BOTH"] },
      },
      select: { id: true },
    });

    const certificateCode = `CERT-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    const enrollment = await tx.courseEnrollment.create({
      data: {
        organizationId: course.organizationId,
        courseId: course.id,
        learnerName: params.learnerName.trim(),
        learnerEmail: email,
        partyId: party?.id ?? null,
        progressPct: 0,
        certificateCode,
      },
      include: { course: true },
    });

    const actorId = await resolveSystemActorId(tx, course.organizationId, null);
    await recordEditLog(
      {
        organizationId: course.organizationId,
        entityType: "CourseEnrollment",
        entityId: enrollment.id,
        action: "CREATE",
        nextJson: {
          courseTitle: course.title,
          learnerName: enrollment.learnerName,
          certificateCode: enrollment.certificateCode,
        },
        reason: `Public academy enrollment in "${course.title}" (${enrollment.certificateCode})`,
        actorId,
      },
      tx
    );

    return { enrollment, course, organizationName: course.organization.name };
  });
}

export async function updateCourseEnrollmentProgress(params: {
  organizationId: string;
  enrollmentId: string;
  progressPct: number;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Course progress update");

    const existing = await tx.courseEnrollment.findFirst({
      where: { id: params.enrollmentId, organizationId: params.organizationId },
      include: { course: { select: { title: true } } },
    });
    if (!existing) {
      throw new TenantOwnershipError("Course enrollment does not belong to this organization.");
    }

    const clamped = Math.max(0, Math.min(100, Math.trunc(params.progressPct)));
    const updated = await tx.courseEnrollment.update({
      where: { id: existing.id },
      data: {
        progressPct: clamped,
        completedAt: clamped === 100 ? existing.completedAt ?? new Date() : null,
      },
      include: { course: true, salesInvoice: { select: { id: true, invoiceNumber: true } } },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CourseEnrollment",
        entityId: updated.id,
        action: "UPDATE",
        previousJson: { progressPct: existing.progressPct },
        nextJson: { progressPct: updated.progressPct, completedAt: updated.completedAt },
        reason: `Updated learner progress for "${existing.course.title}" to ${clamped}%`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

/**
 * Atomic CAS 1-Click "Bill Course Fee (SAC 999293)" posting SalesInvoice + EditLog.
 */
export async function billCourseEnrollment(params: {
  organizationId: string;
  enrollmentId: string;
  feeOverride?: string;
  exchangeRate?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "Academy course fee billing");

    const enrollment = await tx.courseEnrollment.findFirst({
      where: { id: params.enrollmentId, organizationId: params.organizationId },
      include: { course: true, party: true },
    });
    if (!enrollment) {
      throw new TenantOwnershipError("Course enrollment does not belong to this organization.");
    }

    const feeAmt = roundMoney(
      parseSafeDecimal(params.feeOverride ?? enrollment.course.price.toString(), "Course fee"),
      2
    );
    if (feeAmt.lte(0)) {
      throw new Error("Course fee must be greater than zero to generate an invoice.");
    }

    const fx = resolveDocumentExchangeRate(
      enrollment.course.currencyCode,
      org.baseCurrencyCode,
      params.exchangeRate
    );

    // Atomic CAS guard prevents concurrent double-billing
    const claimed = await tx.courseEnrollment.updateMany({
      where: {
        id: enrollment.id,
        organizationId: params.organizationId,
        salesInvoiceId: null,
        OR: [{ paymentTxnId: null }, { paymentTxnId: { not: "__BILLING__" } }],
      },
      data: { paymentTxnId: "__BILLING__" },
    });
    if (claimed.count !== 1) {
      throw new Error("Course enrollment has already been billed.");
    }

    const customer = await findOrCreateCustomerPartyTx(tx, {
      organizationId: params.organizationId,
      existingPartyId: enrollment.partyId,
      name: enrollment.learnerName,
      email: enrollment.learnerEmail,
      currencyCode: fx.currencyCode,
    });

    const [arAcc, revAcc, taxAcc] = await Promise.all([
      ensureSuiteLedgerAccount(tx, params.organizationId, "1100"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "4000"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "2100"),
    ]);

    const sacCode = enrollment.course.hsnSacCode?.trim() || "999293";
    const invoice = await createAndPostSalesInvoice(
      {
        organizationId: params.organizationId,
        customerId: customer.id,
        invoiceDate: new Date().toISOString().slice(0, 10),
        currencyCode: fx.currencyCode,
        exchangeRate: fx.exchangeRate,
        receivableAccountId: customer.receivableAccountId ?? arAcc.id,
        revenueAccountId: revAcc.id,
        outputTaxAccountId: taxAcc.id,
        lines: [
          {
            description: `Academy Course Fee: ${enrollment.course.title} (${enrollment.certificateCode})`,
            hsnSacCode: sacCode,
            quantity: "1",
            unitPrice: feeAmt.toFixed(2),
            taxRatePct: enrollment.course.taxRatePct.toString(),
          },
        ],
        actorId: params.actorId,
      },
      tx
    );

    const updated = await tx.courseEnrollment.update({
      where: { id: enrollment.id },
      data: {
        salesInvoiceId: invoice.id,
        partyId: customer.id,
        paymentTxnId: enrollment.paymentTxnId,
      },
      include: { course: true, salesInvoice: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CourseEnrollment",
        entityId: enrollment.id,
        action: "POST",
        nextJson: {
          salesInvoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          sacCode,
          grandTotal: invoice.grandTotal.toString(),
        },
        reason: `Billed course fee "${enrollment.course.title}" (SAC ${sacCode}) -> Invoice ${invoice.invoiceNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return { enrollment: updated, invoice };
  });
}

// ============================================================================
// 6. ROUTEIQ (NEAREST-NEIGHBOR STOP OPTIMIZER & FIELD RECEIPT POSTING)
// ============================================================================

export interface RouteStopItem {
  sequence?: number;
  partyId?: string | null;
  customerName: string;
  address?: string;
  postalCode?: string;
  priority?: number;
  lat?: number;
  lng?: number;
  targetCollection?: string;
  collectedAmt?: string;
  status: "PENDING" | "VISITED" | "SKIPPED";
  notes?: string;
  paymentId?: string | null;
  receiptNumber?: string | null;
}

function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Zero-key Nearest-Neighbor Stop Optimizer:
 * - Uses Haversine distance when >= 2 stops carry coordinates (lat/lng).
 * - Falls back deterministically to priority (desc) -> postalCode (asc) -> customerName (asc).
 */
export function optimizeRouteStops(
  stops: RouteStopItem[],
  origin?: { lat: number; lng: number } | null
): {
  stops: RouteStopItem[];
  totalDistanceKm: string;
  strategy: "HAVERSINE_NEAREST_NEIGHBOR" | "PRIORITY_POSTAL_FALLBACK";
} {
  if (stops.length <= 1) {
    return {
      stops: stops.map((s, idx) => ({ ...s, sequence: idx + 1 })),
      totalDistanceKm: "0.00",
      strategy: "PRIORITY_POSTAL_FALLBACK",
    };
  }

  const withCoords = stops.filter(
    (s) =>
      typeof s.lat === "number" &&
      Number.isFinite(s.lat) &&
      typeof s.lng === "number" &&
      Number.isFinite(s.lng)
  );
  const withoutCoords = stops
    .filter(
      (s) =>
        !(
          typeof s.lat === "number" &&
          Number.isFinite(s.lat) &&
          typeof s.lng === "number" &&
          Number.isFinite(s.lng)
        )
    )
    .sort((a, b) => {
      const pDiff = (b.priority ?? 0) - (a.priority ?? 0);
      if (pDiff !== 0) return pDiff;
      const postCmp = (a.postalCode ?? "").localeCompare(b.postalCode ?? "");
      if (postCmp !== 0) return postCmp;
      return a.customerName.localeCompare(b.customerName);
    });

  if (withCoords.length < 2) {
    const fallbackSorted = [...stops].sort((a, b) => {
      const pDiff = (b.priority ?? 0) - (a.priority ?? 0);
      if (pDiff !== 0) return pDiff;
      const postCmp = (a.postalCode ?? "").localeCompare(b.postalCode ?? "");
      if (postCmp !== 0) return postCmp;
      return a.customerName.localeCompare(b.customerName);
    });
    return {
      stops: fallbackSorted.map((s, idx) => ({ ...s, sequence: idx + 1 })),
      totalDistanceKm: "0.00",
      strategy: "PRIORITY_POSTAL_FALLBACK",
    };
  }

  const remaining = [...withCoords];
  const ordered: RouteStopItem[] = [];
  let totalDist = d(0);
  let curLat: number;
  let curLng: number;

  if (origin) {
    curLat = origin.lat;
    curLng = origin.lng;
  } else {
    // Pick highest priority stop (or first stop) as starting anchor
    let startIdx = 0;
    for (let i = 1; i < remaining.length; i++) {
      if ((remaining[i].priority ?? 0) > (remaining[startIdx].priority ?? 0)) {
        startIdx = i;
      }
    }
    const [first] = remaining.splice(startIdx, 1);
    ordered.push(first);
    curLat = first.lat!;
    curLng = first.lng!;
  }

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = haversineDistanceKm(curLat, curLng, remaining[0].lat!, remaining[0].lng!);
    for (let i = 1; i < remaining.length; i++) {
      const dist = haversineDistanceKm(curLat, curLng, remaining[i].lat!, remaining[i].lng!);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    const [next] = remaining.splice(bestIdx, 1);
    ordered.push(next);
    totalDist = totalDist.plus(d(bestDist.toFixed(6)));
    curLat = next.lat!;
    curLng = next.lng!;
  }

  const combined = [...ordered, ...withoutCoords].map((s, idx) => ({
    ...s,
    sequence: idx + 1,
  }));

  return {
    stops: combined,
    totalDistanceKm: toMoneyString(totalDist, 2),
    strategy: "HAVERSINE_NEAREST_NEIGHBOR",
  };
}

/**
 * Merges client-edited route stops onto persisted DB stops while ALWAYS preserving
 * already-posted receipt linkage (`paymentId`, `receiptNumber`, `collectedAmt`)
 * so stale tabs or crafted PATCH payloads can never erase posted receipt locks.
 */
export function mergeRouteStopsPreservingReceipts(
  dbStops: RouteStopItem[],
  clientStops?: RouteStopItem[]
): RouteStopItem[] {
  if (!clientStops) return dbStops;
  const dbBySeq = new Map<number, RouteStopItem>();
  for (let i = 0; i < dbStops.length; i++) {
    const seq = dbStops[i].sequence ?? i + 1;
    dbBySeq.set(seq, dbStops[i]);
  }
  const merged: RouteStopItem[] = clientStops.map((stop, idx) => {
    const seq = stop.sequence ?? idx + 1;
    const persisted = dbBySeq.get(seq);
    if (persisted?.paymentId) {
      return {
        ...stop,
        sequence: seq,
        partyId: persisted.partyId ?? stop.partyId,
        status: "VISITED" as const,
        collectedAmt: persisted.collectedAmt ?? stop.collectedAmt,
        paymentId: persisted.paymentId,
        receiptNumber: persisted.receiptNumber ?? stop.receiptNumber,
      };
    }
    return {
      ...stop,
      sequence: seq,
      paymentId: null,
      receiptNumber: null,
    };
  });
  // Ensure no persisted receipted stop was dropped from the client array
  const mergedSeqs = new Set(merged.map((s) => s.sequence));
  for (const [seq, persisted] of dbBySeq.entries()) {
    if (persisted.paymentId && !mergedSeqs.has(seq)) {
      merged.push({ ...persisted, sequence: seq });
    }
  }
  return merged.sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
}

/**
 * Posts a RouteIQ field check-in receipt creating a CustomerPayment + balanced RECEIPT voucher
 * (Dr 1000 Cash or 1010 Bank / Cr 1100 Accounts Receivable) + EditLog inside one $transaction.
 */
export async function postRouteFieldReceipt(params: {
  organizationId: string;
  planId: string;
  partyId: string;
  amount: string;
  paymentMode: "CASH" | "BANK";
  reference?: string | null;
  stopSequence?: number;
  actualVisits?: number;
  collectedAmt?: string;
  status?: "PLANNED" | "IN_PROGRESS" | "COMPLETED";
  stopsJson?: RouteStopItem[];
  notes?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "RouteIQ field collection receipt");

    const [plan, customer] = await Promise.all([
      tx.journeyPlan.findFirst({
        where: { id: params.planId, organizationId: params.organizationId },
        include: { route: true },
      }),
      tx.party.findFirst({
        where: { id: params.partyId, organizationId: params.organizationId },
      }),
    ]);
    if (!plan) {
      throw new TenantOwnershipError("Journey plan does not belong to the active organization.");
    }
    if (!customer) {
      throw new TenantOwnershipError("Customer party does not belong to the active organization.");
    }

    const receiptAmt = roundMoney(parseSafeDecimal(params.amount, "Receipt amount"), 2);
    if (receiptAmt.lte(0)) {
      throw new Error("Receipt amount must be greater than zero.");
    }

    // ALWAYS trust persisted DB stops for receipt duplicate & customer-binding guards
    const dbStops: RouteStopItem[] = Array.isArray(plan.stopsJson)
      ? (plan.stopsJson as unknown as RouteStopItem[])
      : [];
    const existingStops = mergeRouteStopsPreservingReceipts(dbStops, params.stopsJson);

    if (params.stopSequence !== undefined) {
      const dbTargetStop = dbStops.find((s, idx) => (s.sequence ?? idx + 1) === params.stopSequence);
      const targetStop =
        dbTargetStop ??
        existingStops.find((s, idx) => (s.sequence ?? idx + 1) === params.stopSequence);
      if (targetStop?.paymentId) {
        throw new Error(
          `Stop #${params.stopSequence} already has posted receipt ${targetStop.receiptNumber ?? targetStop.paymentId}.`
        );
      }
      if (targetStop?.partyId && targetStop.partyId !== customer.id) {
        throw new Error(
          `Stop #${params.stopSequence} belongs to a different customer (${targetStop.customerName}). Select the matching customer or clear stop linkage.`
        );
      }
    }

    // Optimistic CAS claim on JourneyPlan prevents concurrent double-receipt posting on the same beat
    if (typeof tx.journeyPlan.updateMany === "function") {
      const claimed = await tx.journeyPlan.updateMany({
        where: {
          id: plan.id,
          organizationId: params.organizationId,
          collectedAmt: plan.collectedAmt,
          actualVisits: plan.actualVisits,
        },
        data: {
          status: plan.status === "PLANNED" ? "IN_PROGRESS" : plan.status,
        },
      });
      if (claimed.count !== 1) {
        throw new Error(
          "Journey plan was modified concurrently by another check-in. Refresh and verify receipt status before retrying."
        );
      }
    }

    const [cashOrBankAcc, arAcc] = await Promise.all([
      ensureSuiteLedgerAccount(tx, params.organizationId, params.paymentMode === "CASH" ? "1000" : "1010"),
      ensureSuiteLedgerAccount(tx, params.organizationId, "1100"),
    ]);

    const receiptNumber = await generateDocumentNumber(
      params.organizationId,
      "CUSTOMER_PAYMENT",
      "RCPT",
      tx
    );
    const paymentDate = new Date().toISOString().slice(0, 10);
    const narration = `RouteIQ Field Receipt ${receiptNumber} (${plan.route.code} — ${customer.name})`;

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "RECEIPT",
        postingDate: paymentDate,
        referenceNumber: receiptNumber,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration,
        postImmediately: true,
        sourceEntityType: "CustomerPayment",
        lines: [
          {
            accountId: cashOrBankAcc.id,
            partyRef: customer.id,
            debitAmount: toDbDecimal(receiptAmt),
            creditAmount: "0.0000",
            narration: `Field ${params.paymentMode} Collection (${receiptNumber})`,
          },
          {
            accountId: customer.receivableAccountId ?? arAcc.id,
            partyRef: customer.id,
            debitAmount: "0.0000",
            creditAmount: toDbDecimal(receiptAmt),
            narration: `AR Credit via RouteIQ Beat ${plan.route.code}`,
          },
        ],
      },
      params.actorId,
      tx
    );

    const payment = await tx.customerPayment.create({
      data: {
        organizationId: params.organizationId,
        receiptNumber,
        customerId: customer.id,
        paymentDate: new Date(paymentDate),
        currencyCode: org.baseCurrencyCode,
        exchangeRate: toDbDecimal("1", 8),
        amountReceived: toDbDecimal(receiptAmt),
        bankAccountId: cashOrBankAcc.id,
        reference: params.reference?.trim() || `ROUTEIQ:${plan.route.code}`,
        voucherId: voucher.id,
      },
    });

    const nextStops = existingStops.map((stop, idx) => {
      const seq = stop.sequence ?? idx + 1;
      if (params.stopSequence !== undefined && seq === params.stopSequence) {
        return {
          ...stop,
          sequence: seq,
          partyId: customer.id,
          status: "VISITED" as const,
          collectedAmt: receiptAmt.toFixed(2),
          paymentId: payment.id,
          receiptNumber: payment.receiptNumber,
        };
      }
      return stop;
    });

    const priorPlusReceipt = roundMoney(d(plan.collectedAmt.toString()).plus(receiptAmt), 2);
    const stopsCollectedSum =
      nextStops.length > 0
        ? roundMoney(sumMoney(nextStops.map((s) => s.collectedAmt ?? "0")), 2)
        : d(0);
    const minimumCollected = priorPlusReceipt.gte(stopsCollectedSum)
      ? priorPlusReceipt
      : stopsCollectedSum;
    const explicitCollected =
      params.collectedAmt !== undefined
        ? roundMoney(parseSafeDecimal(params.collectedAmt, "Collected amount"), 2)
        : null;
    const computedCollected =
      explicitCollected && explicitCollected.gte(minimumCollected)
        ? explicitCollected
        : minimumCollected;

    const computedVisits =
      params.actualVisits !== undefined
        ? Math.max(0, Math.trunc(params.actualVisits))
        : nextStops.length > 0
        ? nextStops.filter((s) => s.status === "VISITED").length
        : plan.actualVisits + 1;

    const updatedPlan = await tx.journeyPlan.update({
      where: { id: plan.id },
      data: {
        actualVisits: computedVisits,
        collectedAmt: toDbDecimal(computedCollected),
        status: params.status ?? (plan.status === "PLANNED" ? "IN_PROGRESS" : plan.status),
        ...(nextStops.length > 0 ? { stopsJson: nextStops as unknown as Prisma.InputJsonValue } : {}),
        ...(params.notes !== undefined ? { notes: params.notes?.trim() || null } : {}),
      },
      include: { route: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CustomerPayment",
        entityId: payment.id,
        action: "POST",
        nextJson: {
          receiptNumber: payment.receiptNumber,
          customerId: customer.id,
          amountReceived: receiptAmt.toFixed(2),
          paymentMode: params.paymentMode,
          voucherId: voucher.id,
          journeyPlanId: plan.id,
        },
        reason: `RouteIQ Check-In posted receipt ${receiptNumber} (${receiptAmt.toFixed(2)} via ${params.paymentMode})`,
        actorId: params.actorId,
      },
      tx
    );

    return { plan: updatedPlan, payment, voucher };
  });
}

// ============================================================================
// 7. SALES OPS SUITE (VOICE, SALESIQ, PUBLISH, TOUCHPOINT, DAP, COMMANDCENTER)
// ============================================================================

export function escapeVcardValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/**
 * Pure RFC 6350 vCard 4.0 `.vcf` string generator (zero disk writes).
 */
export function generateTouchpointVcard(params: {
  fullName: string;
  jobTitle?: string | null;
  companyName?: string | null;
  email?: string | null;
  phone?: string | null;
  websiteUrl?: string | null;
  address?: string | null;
  bio?: string | null;
}): string {
  const nameParts = params.fullName.trim().split(/\s+/);
  const givenName = nameParts[0] ?? params.fullName.trim();
  const familyName = nameParts.length > 1 ? nameParts.slice(1).join(" ") : "";

  const lines = [
    "BEGIN:VCARD",
    "VERSION:4.0",
    `FN:${escapeVcardValue(params.fullName.trim())}`,
    `N:${escapeVcardValue(familyName)};${escapeVcardValue(givenName)};;;`,
  ];

  if (params.companyName?.trim()) {
    lines.push(`ORG:${escapeVcardValue(params.companyName.trim())}`);
  }
  if (params.jobTitle?.trim()) {
    lines.push(`TITLE:${escapeVcardValue(params.jobTitle.trim())}`);
  }
  if (params.phone?.trim()) {
    lines.push(`TEL;TYPE=work,voice:${escapeVcardValue(params.phone.trim())}`);
  }
  if (params.email?.trim()) {
    lines.push(`EMAIL;TYPE=work:${escapeVcardValue(params.email.trim())}`);
  }
  if (params.websiteUrl?.trim()) {
    const safeUrl = assertSafePublicRedirectUrl(params.websiteUrl);
    lines.push(`URL:${escapeVcardValue(safeUrl)}`);
  }
  if (params.address?.trim()) {
    lines.push(`ADR;TYPE=work:;;${escapeVcardValue(params.address.trim())};;;;`);
  }
  if (params.bio?.trim()) {
    lines.push(`NOTE:${escapeVcardValue(params.bio.trim())}`);
  }
  lines.push("END:VCARD", "");
  return lines.join("\r\n");
}

/**
 * Computes NAP (Name, Address, Phone) consistency score (0–100) via decimal.js.
 */
export function computeLocalListingNapScore(content: {
  branchName?: string;
  addressLine?: string;
  city?: string;
  phone?: string;
  directories?: Array<{ synced?: boolean; napMatch?: boolean }>;
}): string {
  let basePts = d(0);
  if (content.branchName?.trim()) basePts = basePts.plus(15);
  if (content.addressLine?.trim() && content.city?.trim()) basePts = basePts.plus(15);
  if (content.phone?.trim()) basePts = basePts.plus(10);

  const dirs = content.directories ?? [];
  if (dirs.length === 0) {
    return toMoneyString(basePts, 0);
  }
  const matched = dirs.filter((dir) => dir.synced && dir.napMatch).length;
  const dirScore = mulMoney(divMoney(matched, dirs.length, 4), 60, 2);
  return toMoneyString(roundMoney(basePts.plus(dirScore), 0), 0);
}

/**
 * Atomic CAS conversion of a SalesIQ chat session (CrmActivity CHAT_SESSION) -> CrmLead.
 */
export async function convertChatSessionToCrmLead(params: {
  organizationId: string;
  activityId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "SalesIQ chat-to-lead conversion");

    const session = await tx.crmActivity.findFirst({
      where: {
        id: params.activityId,
        organizationId: params.organizationId,
        activityType: "CHAT_SESSION",
      },
    });
    if (!session) {
      throw new TenantOwnershipError("Chat session does not belong to this organization.");
    }

    const claimed = await tx.crmActivity.updateMany({
      where: {
        id: session.id,
        organizationId: params.organizationId,
        activityType: "CHAT_SESSION",
        leadId: null,
        status: { not: "CONVERTED" },
      },
      data: {
        status: "CONVERTED",
        completedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new Error("This SalesIQ chat session has already been converted to a CRM Lead.");
    }

    const meta =
      session.metadataJson &&
      typeof session.metadataJson === "object" &&
      !Array.isArray(session.metadataJson)
        ? (session.metadataJson as Record<string, unknown>)
        : {};

    const lead = await createCrmLead(
      {
        organizationId: params.organizationId,
        name:
          (typeof meta.visitorName === "string" && meta.visitorName.trim()) ||
          session.subject ||
          "Website Visitor",
        companyName:
          typeof meta.companyName === "string" && meta.companyName.trim()
            ? meta.companyName.trim()
            : null,
        email: typeof meta.visitorEmail === "string" ? meta.visitorEmail : null,
        phone: typeof meta.visitorPhone === "string" ? meta.visitorPhone : null,
        source: "SALESIQ",
        status: "QUALIFIED",
        estimatedValue:
          typeof meta.estimatedValue === "string" ? meta.estimatedValue : "0",
        currencyCode: org.baseCurrencyCode,
        notes: `Converted from SalesIQ Chat (${typeof meta.pageUrl === "string" ? meta.pageUrl : "Website"}). Transcript: ${(session.notes ?? "").slice(0, 400)}`,
        actorId: params.actorId,
      },
      tx
    );

    const updatedSession = await tx.crmActivity.update({
      where: { id: session.id },
      data: {
        leadId: lead.id,
        metadataJson: {
          ...meta,
          convertedLeadId: lead.id,
          convertedLeadNumber: lead.leadNumber,
        } as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CrmActivity",
        entityId: session.id,
        action: "UPDATE",
        nextJson: { leadId: lead.id, leadNumber: lead.leadNumber, status: "CONVERTED" },
        reason: `Converted SalesIQ chat session to CRM Lead ${lead.leadNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return { session: updatedSession, lead };
  });
}

/**
 * Records a Dynamic QR scan on `/p/qr/[slug]` with 423 Locked enforcement and URL safety verification.
 */
export async function recordTouchpointQrScan(slug: string) {
  return prisma.$transaction(async (tx) => {
    const asset = await tx.webPublishAsset.findUnique({
      where: { slug },
      include: { organization: { select: { id: true, name: true, status: true } } },
    });
    if (!asset || asset.kind !== "TOUCHPOINT_QR" || !asset.isPublished) {
      throw new Error("Dynamic QR link not found or inactive.");
    }

    assertActiveOrganizationForMutation(asset.organization.status, "Dynamic QR scan tracking");

    // Serialize concurrent scan counter increments via row lock before reading analyticsJson
    if (typeof tx.webPublishAsset.updateMany === "function") {
      await tx.webPublishAsset.updateMany({
        where: { id: asset.id, organizationId: asset.organizationId, isPublished: true },
        data: { updatedAt: new Date() },
      });
    }
    const freshAsset =
      typeof tx.webPublishAsset.findUnique === "function"
        ? (await tx.webPublishAsset.findUnique({ where: { id: asset.id } })) ?? asset
        : asset;

    const content =
      freshAsset.contentJson &&
      typeof freshAsset.contentJson === "object" &&
      !Array.isArray(freshAsset.contentJson)
        ? (freshAsset.contentJson as Record<string, unknown>)
        : {};
    const targetUrl = assertSafePublicRedirectUrl(
      typeof content.targetUrl === "string" ? content.targetUrl : ""
    );

    const analytics =
      freshAsset.analyticsJson &&
      typeof freshAsset.analyticsJson === "object" &&
      !Array.isArray(freshAsset.analyticsJson)
        ? (freshAsset.analyticsJson as Record<string, unknown>)
        : {};
    const nextScanCount =
      (typeof analytics.scanCount === "number" && Number.isFinite(analytics.scanCount)
        ? Math.trunc(analytics.scanCount)
        : 0) + 1;

    await tx.webPublishAsset.update({
      where: { id: asset.id },
      data: {
        analyticsJson: {
          ...analytics,
          scanCount: nextScanCount,
          lastScannedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    return {
      slug: asset.slug,
      title: asset.title,
      targetUrl,
      scanCount: nextScanCount,
      organizationName: asset.organization.name,
    };
  });
}
