import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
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
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { ensureSuiteLedgerAccount } from "@/lib/accounting/chart-of-accounts";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { createAndPostSalesInvoice } from "@/lib/erp/o2c-service";
import { postStockMovement } from "@/lib/erp/inventory-valuation";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { recordEditLog } from "@/lib/governance/edit-log";
import { TenantOwnershipError } from "@/lib/bot/company-guard";

// ============================================================================
// CONSTANTS & SHARED HELPERS
// ============================================================================

export const SIMULATED_CAPTURE_LABEL = "SIMULATED / MANUAL CAPTURE";

export const ELECTRONIC_SIGNATURE_DISCLOSURE =
  "Simple Electronic Signature Disclosure (India Information Technology Act, 2000 Section 3A / US ESIGN Act 15 U.S.C. § 7001 / UK Electronic Communications Act 2000): By entering your signature and confirming consent, you agree to conduct this transaction electronically. PrimeCore ERP seals the envelope payload with a tamper-evident SHA-256 fingerprint and maintains an immutable signer audit log. Note: Statutory documents requiring Aadhaar eSign / Class-3 Digital Signature Certificates (DSC) under Schedule I of the IT Act (e.g., negotiable instruments, powers of attorney, immovable property conveyances) must be executed via a licensed Certifying Authority.";

export const PRACTICE_FILING_TYPES = [
  "GSTR_1",
  "GSTR_3B",
  "TDS_24Q",
  "TDS_26Q",
  "ROC_AOC4",
  "ROC_MGT7",
  "ITR",
  "US_1099",
  "UK_MTD_VAT",
  "CUSTOM",
] as const;

export type PracticeFilingType = (typeof PRACTICE_FILING_TYPES)[number];

export const PAYMENT_PAGE_TYPES = [
  "ONE_TIME",
  "RECURRING",
  "INVOICE_SETTLEMENT",
  "DONATION",
] as const;

export type PaymentPageType = (typeof PAYMENT_PAGE_TYPES)[number];

export interface SignAuditEvent {
  event: "CREATED" | "SENT" | "VIEWED" | "SIGNED" | "DECLINED" | "COMPLETED" | "VOIDED";
  timestamp: string;
  actor: string;
  details?: string;
  signerIp?: string | null;
  digest?: string;
}

export interface StorefrontConfigData {
  slug: string;
  title: string;
  isPublished: boolean;
  tagline: string;
  themeColor: string;
  seoTitle: string;
  seoDescription: string;
  shippingFlatRate: string;
  freeShippingThreshold: string;
  upiVpa: string;
  supportEmail: string;
  enableCoupons: boolean;
  webhookUrl?: string | null;
}

function isBlockedIpv4(ip: string): boolean {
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

function isBlockedIpv6(rawHost: string): boolean {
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
  const mappedDotted = normalized.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mappedDotted) return isBlockedIpv4(mappedDotted[1]);
  const mappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isBlockedIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
  }
  return false;
}

/**
 * SSRF guard for optional webhook/callback URLs configured on Checkout/Storefront pages.
 */
export function assertSafeOptionalWebhookUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid webhook URL format.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Webhook URL must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook URL must not include embedded credentials.");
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
    isBlockedIpv4(unbracketed) ||
    isBlockedIpv6(host)
  ) {
    throw new Error("Webhook URL cannot target localhost, private, internal, or metadata hosts.");
  }
  return parsed.toString();
}

export function slugifyPublicIdentifier(input: string, fallbackPrefix = "page"): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || `${fallbackPrefix}-${crypto.randomBytes(3).toString("hex")}`;
}

export function generateUpiPaymentUri(params: {
  vpa?: string | null;
  payeeName: string;
  amount?: string | null;
  currencyCode?: string;
  note?: string;
  txnRef?: string;
}): string | null {
  const vpa = params.vpa?.trim();
  if (!vpa || !vpa.includes("@")) return null;
  const qs = new URLSearchParams();
  qs.set("pa", vpa);
  qs.set("pn", params.payeeName.slice(0, 60));
  if (params.amount && d(params.amount).gt(0)) {
    qs.set("am", toMoneyString(params.amount));
  }
  qs.set("cu", (params.currencyCode ?? "INR").toUpperCase());
  if (params.note) qs.set("tn", params.note.slice(0, 80));
  if (params.txnRef) qs.set("tr", params.txnRef.slice(0, 35));
  return `upi://pay?${qs.toString()}`;
}

export function computeGatewayFeeBreakdown(params: {
  grossAmount: string;
  method?: string;
  feePct?: string;
  feeFlat?: string;
  feeTaxRatePct?: string;
}) {
  const gross = roundMoney(params.grossAmount, 2);
  if (gross.lte(0)) {
    throw new Error("Payment gross amount must be greater than zero.");
  }

  // Default gateway fee schedule (UPI 0% statutory MDR in India; Cards/Netbanking 2.00%)
  const defaultFeePct = params.method === "UPI" || params.method === "CASH" ? "0" : "2";
  const feePct = d(params.feePct ?? defaultFeePct);
  const feeFlat = d(params.feeFlat ?? "0");
  const feeTaxRatePct = d(params.feeTaxRatePct ?? "18");

  if (feePct.lt(0) || feeFlat.lt(0) || feeTaxRatePct.lt(0)) {
    throw new Error("Gateway fee percentage, flat fee, and fee tax rate cannot be negative.");
  }

  const gatewayFee = roundMoney(
    mulMoney(gross, divMoney(feePct, 100, 6), 4).plus(feeFlat),
    2
  );
  const gatewayFeeTax =
    gatewayFee.gt(0) && feeTaxRatePct.gt(0)
      ? roundMoney(mulMoney(gatewayFee, divMoney(feeTaxRatePct, 100, 6), 4), 2)
      : d(0);
  const netSettlement = roundMoney(gross.minus(gatewayFee).minus(gatewayFeeTax), 2);

  if (netSettlement.lte(0)) {
    throw new Error(
      `Gateway fees (${gatewayFee.plus(gatewayFeeTax).toFixed(2)}) cannot equal or exceed gross payment (${gross.toFixed(2)}).`
    );
  }

  return {
    gross,
    gatewayFee,
    gatewayFeeTax,
    netSettlement,
  };
}

export function maskEmailForPublic(email: string | null | undefined): string {
  if (!email) return "";
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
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
    throw new Error("No active user found in organization to attribute automated posting.");
  }
  return user.id;
}

async function resolveLedgerAccountId(
  tx: Prisma.TransactionClient,
  organizationId: string,
  code: string
): Promise<string> {
  const acc = await ensureSuiteLedgerAccount(tx, organizationId, code);
  return acc.id;
}

// ============================================================================
// 1. PAYMENTS & CHECKOUT SERVICE
// ============================================================================

export async function createPaymentPage(params: {
  organizationId: string;
  title: string;
  slug?: string;
  description?: string | null;
  pageType: PaymentPageType;
  amount: string;
  currencyCode?: string;
  allowCustomAmount?: boolean;
  taxRatePct?: string;
  hsnSacCode?: string | null;
  salesInvoiceId?: string | null;
  subscriptionPlanId?: string | null;
  fundId?: string | null;
  upiVpa?: string | null;
  brandColor?: string | null;
  thankYouMessage?: string | null;
  webhookUrl?: string | null;
  isRetainerAdvance?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { id: true, name: true, status: true, baseCurrencyCode: true },
    });
    assertActiveOrganizationForMutation(org.status, "Payment page creation");

    let resolvedAmount = roundMoney(params.amount || "0", 2);
    let resolvedCurrency = params.currencyCode ?? org.baseCurrencyCode;

    if (params.salesInvoiceId) {
      const inv = await tx.salesInvoice.findFirst({
        where: { id: params.salesInvoiceId, organizationId: params.organizationId },
        select: { id: true, balanceDue: true, currencyCode: true },
      });
      if (!inv) {
        throw new TenantOwnershipError("Sales invoice does not belong to the active organization.");
      }
      if (resolvedAmount.lte(0)) {
        resolvedAmount = roundMoney(inv.balanceDue.toString(), 2);
      }
      resolvedCurrency = inv.currencyCode;
    }

    if (params.subscriptionPlanId) {
      const plan = await tx.subscriptionPlan.findFirst({
        where: { id: params.subscriptionPlanId, organizationId: params.organizationId },
        select: { id: true, price: true, currencyCode: true },
      });
      if (!plan) {
        throw new TenantOwnershipError(
          "Subscription plan does not belong to the active organization."
        );
      }
      if (resolvedAmount.lte(0)) {
        resolvedAmount = roundMoney(plan.price.toString(), 2);
      }
      resolvedCurrency = plan.currencyCode;
    }

    if (params.fundId) {
      const fund = await tx.contributionFund.findFirst({
        where: { id: params.fundId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!fund) {
        throw new TenantOwnershipError(
          "Contribution fund does not belong to the active organization."
        );
      }
    }

    if (!params.allowCustomAmount && resolvedAmount.lte(0)) {
      throw new Error("Fixed-amount payment pages require an amount greater than zero.");
    }

    const safeWebhook = assertSafeOptionalWebhookUrl(params.webhookUrl);
    const baseSlug = slugifyPublicIdentifier(params.slug || params.title, "pay");
    const existingSlug = await tx.paymentPage.findUnique({
      where: { slug: baseSlug },
      select: { id: true },
    });
    const finalSlug = existingSlug
      ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`
      : baseSlug;

    const upiUri = generateUpiPaymentUri({
      vpa: params.upiVpa,
      payeeName: org.name,
      amount: resolvedAmount.gt(0) ? resolvedAmount.toFixed(2) : null,
      currencyCode: resolvedCurrency,
      note: params.title,
    });

    const page = await tx.paymentPage.create({
      data: {
        organizationId: params.organizationId,
        slug: finalSlug,
        title: params.title.trim(),
        description: params.description?.trim() || null,
        pageType: params.pageType,
        amount: toDbDecimal(resolvedAmount),
        currencyCode: resolvedCurrency,
        allowCustomAmount: Boolean(params.allowCustomAmount),
        taxRatePct: toDbDecimal(params.taxRatePct ?? "0", 4),
        hsnSacCode: params.hsnSacCode?.trim() || null,
        salesInvoiceId: params.salesInvoiceId ?? null,
        subscriptionPlanId: params.subscriptionPlanId ?? null,
        fundId: params.fundId ?? null,
        brandingJson: {
          upiVpa: params.upiVpa?.trim() || null,
          upiUri,
          brandColor: params.brandColor?.trim() || "#4F46E5",
          thankYouMessage:
            params.thankYouMessage?.trim() || "Thank you! Your payment receipt has been recorded.",
          webhookUrl: safeWebhook,
          isRetainerAdvance: Boolean(params.isRetainerAdvance),
        } as Prisma.InputJsonValue,
        isActive: true,
      },
      include: {
        salesInvoice: { select: { id: true, invoiceNumber: true, balanceDue: true } },
        subscriptionPlan: { select: { id: true, code: true, name: true, price: true } },
        fund: { select: { id: true, code: true, name: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PaymentPage",
        entityId: page.id,
        action: "CREATE",
        nextJson: {
          slug: page.slug,
          title: page.title,
          pageType: page.pageType,
          amount: page.amount.toString(),
          currencyCode: page.currencyCode,
        },
        reason: `Created hosted payment page /p/pay/${page.slug}`,
        actorId: params.actorId,
      },
      tx
    );

    return page;
  });
}

export async function updatePaymentPage(params: {
  organizationId: string;
  id: string;
  title?: string;
  description?: string | null;
  amount?: string;
  allowCustomAmount?: boolean;
  taxRatePct?: string;
  hsnSacCode?: string | null;
  isActive?: boolean;
  upiVpa?: string | null;
  brandColor?: string | null;
  thankYouMessage?: string | null;
  webhookUrl?: string | null;
  isRetainerAdvance?: boolean;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { id: true, name: true, status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Payment page update");

    const existing = await tx.paymentPage.findFirst({
      where: { id: params.id, organizationId: params.organizationId },
    });
    if (!existing) {
      throw new TenantOwnershipError("Payment page does not belong to the active organization.");
    }

    const nextAllowCustom =
      params.allowCustomAmount !== undefined ? params.allowCustomAmount : existing.allowCustomAmount;
    const nextAmount =
      params.amount !== undefined
        ? roundMoney(params.amount, 2)
        : roundMoney(existing.amount.toString(), 2);
    if (!nextAllowCustom && nextAmount.lte(0)) {
      throw new Error("Fixed-amount payment pages require an amount greater than zero.");
    }
    if (nextAmount.lt(0)) {
      throw new Error("Payment page amount cannot be negative.");
    }

    const nextTaxRate =
      params.taxRatePct !== undefined ? d(params.taxRatePct) : d(existing.taxRatePct.toString());
    if (nextTaxRate.lt(0) || nextTaxRate.gt(100)) {
      throw new Error("Tax rate must be between 0 and 100.");
    }

    const prevBrand =
      existing.brandingJson &&
      typeof existing.brandingJson === "object" &&
      !Array.isArray(existing.brandingJson)
        ? (existing.brandingJson as Record<string, unknown>)
        : {};

    const nextUpiVpa =
      params.upiVpa !== undefined
        ? params.upiVpa?.trim() || null
        : typeof prevBrand.upiVpa === "string"
        ? prevBrand.upiVpa
        : null;
    const nextWebhook =
      params.webhookUrl !== undefined
        ? assertSafeOptionalWebhookUrl(params.webhookUrl)
        : typeof prevBrand.webhookUrl === "string"
        ? prevBrand.webhookUrl
        : null;
    const nextTitle = params.title !== undefined ? params.title.trim() : existing.title;
    const nextUpiUri = generateUpiPaymentUri({
      vpa: nextUpiVpa,
      payeeName: org.name,
      amount: nextAmount.gt(0) ? nextAmount.toFixed(2) : null,
      currencyCode: existing.currencyCode,
      note: nextTitle,
    });

    const updated = await tx.paymentPage.update({
      where: { id: existing.id },
      data: {
        title: nextTitle,
        ...(params.description !== undefined
          ? { description: params.description?.trim() || null }
          : {}),
        amount: toDbDecimal(nextAmount),
        allowCustomAmount: nextAllowCustom,
        taxRatePct: toDbDecimal(nextTaxRate, 4),
        ...(params.hsnSacCode !== undefined
          ? { hsnSacCode: params.hsnSacCode?.trim() || null }
          : {}),
        ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
        brandingJson: {
          ...prevBrand,
          upiVpa: nextUpiVpa,
          upiUri: nextUpiUri,
          brandColor:
            params.brandColor !== undefined
              ? params.brandColor?.trim() || "#4F46E5"
              : (prevBrand.brandColor ?? "#4F46E5"),
          thankYouMessage:
            params.thankYouMessage !== undefined
              ? params.thankYouMessage?.trim() ||
                "Thank you! Your payment receipt has been recorded."
              : (prevBrand.thankYouMessage ?? "Thank you! Your payment receipt has been recorded."),
          webhookUrl: nextWebhook,
          isRetainerAdvance:
            params.isRetainerAdvance !== undefined
              ? Boolean(params.isRetainerAdvance)
              : Boolean(prevBrand.isRetainerAdvance),
        } as Prisma.InputJsonValue,
      },
      include: {
        salesInvoice: { select: { id: true, invoiceNumber: true, balanceDue: true } },
        subscriptionPlan: { select: { id: true, code: true, name: true, price: true } },
        fund: { select: { id: true, code: true, name: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PaymentPage",
        entityId: existing.id,
        action: "UPDATE",
        previousJson: {
          title: existing.title,
          amount: existing.amount.toString(),
          isActive: existing.isActive,
        },
        nextJson: {
          title: updated.title,
          amount: updated.amount.toString(),
          isActive: updated.isActive,
        },
        reason: `Updated hosted payment page /p/pay/${existing.slug}`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

export async function deletePaymentPage(params: {
  organizationId: string;
  id: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { id: true, status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Payment page deletion");

    const existing = await tx.paymentPage.findFirst({
      where: { id: params.id, organizationId: params.organizationId },
      include: { _count: { select: { transactions: true } } },
    });
    if (!existing) {
      throw new TenantOwnershipError("Payment page does not belong to the active organization.");
    }
    if (existing._count.transactions > 0) {
      throw new Error(
        `Cannot delete payment page "/p/pay/${existing.slug}" because ${existing._count.transactions} transaction(s) reference it. Deactivate it instead to preserve statutory audit trails.`
      );
    }

    await tx.paymentPage.delete({ where: { id: existing.id } });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PaymentPage",
        entityId: existing.id,
        action: "CANCEL",
        previousJson: {
          slug: existing.slug,
          title: existing.title,
          pageType: existing.pageType,
        },
        reason: `Deleted unused hosted payment page /p/pay/${existing.slug}`,
        actorId: params.actorId,
      },
      tx
    );

    return { deletedId: existing.id, slug: existing.slug };
  });
}

export async function capturePaymentTransaction(
  params: {
    organizationId: string;
    sourceType: "CHECKOUT" | "INVOICE" | "COMMERCE" | "RETAINER" | "BOOKING" | "EVENT" | "COURSE" | "DONATION" | "MANUAL";
    sourceId?: string | null;
    paymentPageId?: string | null;
    customerId?: string | null;
    salesInvoiceId?: string | null;
    method?: "UPI" | "CARD" | "NETBANKING" | "WALLET" | "BANK_TRANSFER" | "CASH";
    grossAmount: string;
    feePct?: string;
    feeFlat?: string;
    feeTaxRatePct?: string;
    isInterStateFee?: boolean;
    isInterStateSupply?: boolean;
    taxRatePct?: string;
    isRetainerAdvance?: boolean;
    currencyCode?: string;
    gatewayRef?: string | null;
    payerName?: string | null;
    payerEmail?: string | null;
    paymentDate?: string;
    captureMode?: string;
    actorId?: string | null;
    metadata?: Record<string, unknown>;
  },
  externalTx?: Prisma.TransactionClient
) {
  const runInTx = async (tx: Prisma.TransactionClient) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: {
        id: true,
        name: true,
        status: true,
        baseCurrencyCode: true,
        activeTaxRegime: true,
        gstin: true,
      },
    });
    assertActiveOrganizationForMutation(org.status, "Payment transaction capture");

    const actorId = await resolveSystemActorId(tx, params.organizationId, params.actorId);
    const paymentDateStr = params.paymentDate ?? new Date().toISOString().slice(0, 10);
    const method = params.method ?? "UPI";
    const captureMode = params.captureMode ?? SIMULATED_CAPTURE_LABEL;
    const currencyCode = params.currencyCode ?? org.baseCurrencyCode;

    let linkedPage: {
      id: string;
      pageType: string;
      salesInvoiceId: string | null;
      taxRatePct: { toString(): string };
      brandingJson: unknown;
    } | null = null;
    if (params.paymentPageId) {
      linkedPage = await tx.paymentPage.findFirst({
        where: { id: params.paymentPageId, organizationId: params.organizationId },
        select: {
          id: true,
          pageType: true,
          salesInvoiceId: true,
          taxRatePct: true,
          brandingJson: true,
        },
      });
      if (!linkedPage) {
        throw new TenantOwnershipError("Payment page does not belong to the active organization.");
      }
    }

    const resolvedInvoiceId = params.salesInvoiceId ?? linkedPage?.salesInvoiceId ?? null;
    let invoice: {
      id: string;
      invoiceNumber: string;
      customerId: string;
      currencyCode: string;
      exchangeRate: { toString(): string };
      grandTotal: { toString(): string };
      amountPaid: { toString(): string };
      balanceDue: { toString(): string };
      status: string;
      customer: { id: string; name: string; receivableAccountId: string | null };
    } | null = null;

    if (resolvedInvoiceId) {
      invoice = await tx.salesInvoice.findFirst({
        where: { id: resolvedInvoiceId, organizationId: params.organizationId },
        include: {
          customer: { select: { id: true, name: true, receivableAccountId: true } },
        },
      });
      if (!invoice) {
        throw new TenantOwnershipError("Sales invoice does not belong to the active organization.");
      }
      if (invoice.status === "CANCELLED") {
        throw new Error(`Invoice ${invoice.invoiceNumber} is cancelled and cannot accept payment.`);
      }
    }

    let resolvedCustomerId = params.customerId ?? invoice?.customerId ?? null;
    if (resolvedCustomerId && !invoice) {
      const ownedParty = await tx.party.findFirst({
        where: { id: resolvedCustomerId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!ownedParty) {
        throw new TenantOwnershipError("Customer does not belong to the active organization.");
      }
      resolvedCustomerId = ownedParty.id;
    }

    const breakdown = computeGatewayFeeBreakdown({
      grossAmount: params.grossAmount,
      method,
      feePct: params.feePct,
      feeFlat: params.feeFlat,
      feeTaxRatePct: params.feeTaxRatePct ?? (org.activeTaxRegime === "INDIA_GST" ? "18" : "0"),
    });

    if (invoice) {
      const invBal = roundMoney(invoice.balanceDue.toString(), 2);
      if (invBal.lte(0)) {
        throw new Error(`Invoice ${invoice.invoiceNumber} is already fully settled.`);
      }
      if (breakdown.gross.gt(invBal)) {
        throw new Error(
          `Payment amount (${breakdown.gross.toFixed(2)}) exceeds invoice ${invoice.invoiceNumber} balance due (${invBal.toFixed(2)}).`
        );
      }
    }

    // Resolve system ledgers inside the active transaction
    const clearingAccId = await resolveLedgerAccountId(tx, params.organizationId, "1030");
    const feeAccId = breakdown.gatewayFee.gt(0)
      ? await resolveLedgerAccountId(tx, params.organizationId, "6510")
      : null;
    const feeItcCode = params.isInterStateFee ? "1203" : "1200";
    const feeItcAccId = breakdown.gatewayFeeTax.gt(0)
      ? await resolveLedgerAccountId(tx, params.organizationId, feeItcCode)
      : null;

    const txnNumber = await generateDocumentNumber(
      params.organizationId,
      "PAYMENT_TXN",
      "PAY",
      tx
    );
    const gatewayRef =
      params.gatewayRef?.trim() ||
      `SIM-${txnNumber}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const voucherLines: Array<{
      accountId: string;
      partyRef?: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [
      {
        accountId: clearingAccId,
        partyRef: resolvedCustomerId,
        debitAmount: toDbDecimal(breakdown.netSettlement),
        creditAmount: "0.0000",
        narration: `Gateway Clearing (${method} · ${txnNumber}) [${captureMode}]`,
      },
    ];

    if (feeAccId && breakdown.gatewayFee.gt(0)) {
      voucherLines.push({
        accountId: feeAccId,
        partyRef: resolvedCustomerId,
        debitAmount: toDbDecimal(breakdown.gatewayFee),
        creditAmount: "0.0000",
        narration: `Payment Gateway Processing Fee (${txnNumber})`,
      });
    }

    if (feeItcAccId && breakdown.gatewayFeeTax.gt(0)) {
      voucherLines.push({
        accountId: feeItcAccId,
        partyRef: resolvedCustomerId,
        debitAmount: toDbDecimal(breakdown.gatewayFeeTax),
        creditAmount: "0.0000",
        narration: `Input GST ITC on Gateway Fee (${feeItcCode} · ${txnNumber})`,
      });
    }

    const pageBrand =
      linkedPage?.brandingJson &&
      typeof linkedPage.brandingJson === "object" &&
      !Array.isArray(linkedPage.brandingJson)
        ? (linkedPage.brandingJson as Record<string, unknown>)
        : {};
    const isRetainer =
      Boolean(params.isRetainerAdvance) ||
      params.sourceType === "RETAINER" ||
      Boolean(pageBrand.isRetainerAdvance);

    let effectiveTaxRate = d(params.taxRatePct ?? linkedPage?.taxRatePct?.toString() ?? "0");
    if (effectiveTaxRate.lt(0) || effectiveTaxRate.gt(100)) {
      throw new Error("Output tax rate must be between 0 and 100.");
    }
    if (params.sourceType === "DONATION" || linkedPage?.pageType === "DONATION") {
      effectiveTaxRate = d(0);
    }

    const resolvedCurrencyCode = invoice ? invoice.currencyCode : currencyCode;
    const resolvedExchangeRate = invoice ? invoice.exchangeRate.toString() : "1";
    const outputTaxCode =
      org.activeTaxRegime === "INDIA_GST" && params.isInterStateSupply ? "2103" : "2100";

    let creditClassification: "AR_INVOICE" | "RETAINER" | "DIRECT_REVENUE" | "DONATION_INCOME" =
      "DIRECT_REVENUE";
    let bookedOutputTax = d(0);
    let bookedTaxable = breakdown.gross;

    if (invoice) {
      creditClassification = "AR_INVOICE";
      const arAccId =
        invoice.customer.receivableAccountId ??
        (await resolveLedgerAccountId(tx, params.organizationId, "1100"));
      voucherLines.push({
        accountId: arAccId,
        partyRef: invoice.customerId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(breakdown.gross),
        narration: `AR Settlement for ${invoice.invoiceNumber} (${txnNumber})`,
      });
    } else if (isRetainer) {
      creditClassification = "RETAINER";
      const retainerAccId = await resolveLedgerAccountId(tx, params.organizationId, "2220");
      if (effectiveTaxRate.gt(0)) {
        const divisor = d(1).plus(divMoney(effectiveTaxRate, 100, 6));
        bookedTaxable = roundMoney(divMoney(breakdown.gross, divisor, 4), 2);
        bookedOutputTax = roundMoney(breakdown.gross.minus(bookedTaxable), 2);
      }
      voucherLines.push({
        accountId: retainerAccId,
        partyRef: resolvedCustomerId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(bookedTaxable),
        narration: `Service Advance / Retainer Liability (2220 · ${txnNumber})`,
      });
      if (bookedOutputTax.gt(0)) {
        const outputTaxAccId = await resolveLedgerAccountId(tx, params.organizationId, outputTaxCode);
        voucherLines.push({
          accountId: outputTaxAccId,
          partyRef: resolvedCustomerId,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(bookedOutputTax),
          narration: `Output GST on Service Advance u/s 13(2) (${outputTaxCode} · ${txnNumber})`,
        });
      }
    } else {
      const isDonation = params.sourceType === "DONATION" || linkedPage?.pageType === "DONATION";
      creditClassification = isDonation ? "DONATION_INCOME" : "DIRECT_REVENUE";
      const incomeAccId = await resolveLedgerAccountId(
        tx,
        params.organizationId,
        isDonation ? "4210" : "4000"
      );
      if (!isDonation && effectiveTaxRate.gt(0)) {
        const divisor = d(1).plus(divMoney(effectiveTaxRate, 100, 6));
        bookedTaxable = roundMoney(divMoney(breakdown.gross, divisor, 4), 2);
        bookedOutputTax = roundMoney(breakdown.gross.minus(bookedTaxable), 2);
      }
      voucherLines.push({
        accountId: incomeAccId,
        partyRef: resolvedCustomerId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(bookedTaxable),
        narration: isDonation
          ? `Contribution / Other Operating Receipt (4210 · ${txnNumber})`
          : `Direct Checkout Sales Revenue (4000 · ${txnNumber})`,
      });
      if (bookedOutputTax.gt(0)) {
        const outputTaxAccId = await resolveLedgerAccountId(tx, params.organizationId, outputTaxCode);
        voucherLines.push({
          accountId: outputTaxAccId,
          partyRef: resolvedCustomerId,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(bookedOutputTax),
          narration: `Output Tax on Checkout Receipt (${outputTaxCode} · ${txnNumber})`,
        });
      }
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "RECEIPT",
        postingDate: paymentDateStr,
        referenceNumber: txnNumber,
        currencyCode: resolvedCurrencyCode,
        exchangeRate: resolvedExchangeRate,
        narration: `${isRetainer ? "RETAINER " : ""}Payment Capture ${txnNumber} (${method} · ${captureMode})${params.payerName ? ` — ${params.payerName}` : ""}`,
        postImmediately: true,
        sourceEntityType: isRetainer ? "RETAINER" : "PaymentTransaction",
        lines: voucherLines,
      },
      actorId,
      tx
    );

    let customerPaymentId: string | null = null;
    if (invoice) {
      const receiptNumber = await generateDocumentNumber(
        params.organizationId,
        "CUSTOMER_PAYMENT",
        "RCPT",
        tx
      );
      const cp = await tx.customerPayment.create({
        data: {
          organizationId: params.organizationId,
          receiptNumber,
          customerId: invoice.customerId,
          paymentDate: new Date(paymentDateStr),
          currencyCode: invoice.currencyCode,
          exchangeRate: invoice.exchangeRate.toString(),
          amountReceived: toDbDecimal(breakdown.gross),
          bankAccountId: clearingAccId,
          reference: `${txnNumber} (${gatewayRef})`,
          voucherId: voucher.id,
          allocations: {
            create: [
              {
                invoiceId: invoice.id,
                allocatedAmount: toDbDecimal(breakdown.gross),
              },
            ],
          },
        },
      });
      customerPaymentId = cp.id;

      const newPaid = roundMoney(d(invoice.amountPaid.toString()).plus(breakdown.gross), 2);
      const newBal = roundMoney(d(invoice.grandTotal.toString()).minus(newPaid), 2);
      // Atomic CAS guard prevents concurrent double-settlement of the same invoice balance
      const invUpdate = await tx.salesInvoice.updateMany({
        where: {
          id: invoice.id,
          organizationId: params.organizationId,
          status: { in: ["POSTED", "PARTIAL"] },
          amountPaid: invoice.amountPaid.toString(),
          balanceDue: invoice.balanceDue.toString(),
        },
        data: {
          amountPaid: toDbDecimal(newPaid),
          balanceDue: toDbDecimal(newBal.lt(0) ? 0 : newBal),
          status: newBal.lte(0) ? "PAID" : "PARTIAL",
        },
      });
      if (invUpdate.count === 0) {
        throw new Error(
          `Concurrent payment detected on invoice ${invoice.invoiceNumber}; please retry.`
        );
      }
    }

    const txn = await tx.paymentTransaction.create({
      data: {
        organizationId: params.organizationId,
        txnNumber,
        sourceType: isRetainer ? "RETAINER" : params.sourceType,
        sourceId: params.sourceId ?? null,
        paymentPageId: linkedPage?.id ?? null,
        customerId: resolvedCustomerId,
        method,
        grossAmount: toDbDecimal(breakdown.gross),
        gatewayFee: toDbDecimal(breakdown.gatewayFee),
        gatewayFeeTax: toDbDecimal(breakdown.gatewayFeeTax),
        netSettlement: toDbDecimal(breakdown.netSettlement),
        currencyCode: resolvedCurrencyCode,
        status: "CAPTURED",
        gatewayRef,
        voucherId: voucher.id,
        salesInvoiceId: invoice?.id ?? null,
        customerPaymentId,
        metadataJson: {
          captureMode,
          creditClassification,
          feeItcAccountCode: feeItcCode,
          outputTaxAccountCode: outputTaxCode,
          exchangeRate: resolvedExchangeRate,
          payerName: params.payerName ?? null,
          payerEmail: params.payerEmail ?? null,
          bookedTaxable: bookedTaxable.toFixed(2),
          bookedOutputTax: bookedOutputTax.toFixed(2),
          ...(params.metadata ?? {}),
        } as Prisma.InputJsonValue,
      },
      include: {
        voucher: { select: { id: true, voucherNumber: true } },
        salesInvoice: { select: { id: true, invoiceNumber: true, status: true, balanceDue: true } },
        customer: { select: { id: true, name: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PaymentTransaction",
        entityId: txn.id,
        action: "POST",
        nextJson: {
          txnNumber: txn.txnNumber,
          method: txn.method,
          grossAmount: breakdown.gross.toFixed(2),
          gatewayFee: breakdown.gatewayFee.toFixed(2),
          gatewayFeeTax: breakdown.gatewayFeeTax.toFixed(2),
          netSettlement: breakdown.netSettlement.toFixed(2),
          captureMode,
          voucherId: voucher.id,
          salesInvoiceId: invoice?.id ?? null,
          customerPaymentId,
        },
        reason: `Captured payment ${txn.txnNumber} [${captureMode}]`,
        actorId,
      },
      tx
    );

    return { transaction: txn, voucher };
  };

  return externalTx
    ? runInTx(externalTx)
    : prisma.$transaction(runInTx, { maxWait: 10000, timeout: 30000 });
}

export async function settleClearingPayoutBatch(params: {
  organizationId: string;
  transactionIds: string[];
  bankAccountId?: string | null;
  settlementDate?: string;
  batchRef?: string;
  actorId: string;
}) {
  const uniqueIds = Array.from(new Set(params.transactionIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error("Select at least one captured payment transaction to settle.");
  }

  return prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { id: true, status: true, baseCurrencyCode: true },
      });
      assertActiveOrganizationForMutation(org.status, "Clearing payout settlement");

      const txns = await tx.paymentTransaction.findMany({
        where: {
          organizationId: params.organizationId,
          id: { in: uniqueIds },
        },
      });
      if (txns.length !== uniqueIds.length) {
        throw new TenantOwnershipError(
          "One or more payment transactions do not exist or do not belong to the active organization."
        );
      }

      const nonCaptured = txns.filter((t) => t.status !== "CAPTURED");
      if (nonCaptured.length > 0) {
        throw new Error(
          `Only CAPTURED transactions can be settled. Found ${nonCaptured[0].txnNumber} in ${nonCaptured[0].status} status.`
        );
      }

      // Enforce single-currency payout batches so foreign-currency settlements never mix with base currency
      const distinctCurrencies = Array.from(
        new Set(txns.map((t) => t.currencyCode || org.baseCurrencyCode))
      );
      if (distinctCurrencies.length > 1) {
        throw new Error(
          `Cannot settle mixed currencies (${distinctCurrencies.join(", ")}) in a single payout batch. Settle each currency separately.`
        );
      }
      const batchCurrency = distinctCurrencies[0] ?? org.baseCurrencyCode;

      let targetBankId = params.bankAccountId ?? null;
      if (targetBankId) {
        const ownedBank = await tx.ledgerAccount.findFirst({
          where: { id: targetBankId, organizationId: params.organizationId },
          select: { id: true },
        });
        if (!ownedBank) {
          throw new TenantOwnershipError(
            "Target bank ledger account does not belong to the active organization."
          );
        }
      } else {
        targetBankId = await resolveLedgerAccountId(tx, params.organizationId, "1010");
      }

      const clearingAccId = await resolveLedgerAccountId(tx, params.organizationId, "1030");
      const batchRef =
        params.batchRef?.trim() ||
        (await generateDocumentNumber(params.organizationId, "PAYOUT_BATCH", "STL", tx));

      // Atomic CAS claim prevents concurrent double-settlement of the same clearing rows
      const claimed = await tx.paymentTransaction.updateMany({
        where: {
          organizationId: params.organizationId,
          id: { in: uniqueIds },
          status: "CAPTURED",
        },
        data: {
          status: "SETTLED",
          settlementBatchRef: batchRef,
        },
      });
      if (claimed.count !== uniqueIds.length) {
        throw new Error("Concurrent modification detected: one or more transactions were already settled.");
      }

      const totalNet = roundMoney(sumMoney(txns.map((t) => t.netSettlement.toString())), 2);
      if (totalNet.lte(0)) {
        throw new Error("Payout batch net settlement total must be greater than zero.");
      }

      const settlementDateStr = params.settlementDate ?? new Date().toISOString().slice(0, 10);
      let batchExchangeRate = "1";
      if (batchCurrency !== org.baseCurrencyCode) {
        const weightedBase = txns.reduce((acc, t) => {
          const meta =
            t.metadataJson && typeof t.metadataJson === "object" && !Array.isArray(t.metadataJson)
              ? (t.metadataJson as Record<string, unknown>)
              : {};
          const rateVal =
            typeof meta.exchangeRate === "string" && d(meta.exchangeRate).gt(0)
              ? d(meta.exchangeRate)
              : d(0);
          return rateVal.gt(0) ? acc.plus(mulMoney(t.netSettlement.toString(), rateVal, 6)) : acc;
        }, d(0));
        if (weightedBase.gt(0)) {
          batchExchangeRate = divMoney(weightedBase, totalNet, 8).toFixed(8);
        } else if (tx.exchangeRate?.findFirst) {
          const fxRow = await tx.exchangeRate.findFirst({
            where: {
              organizationId: params.organizationId,
              fromCurrency: batchCurrency,
              toCurrency: org.baseCurrencyCode,
              effectiveDate: { lte: new Date(settlementDateStr) },
            },
            orderBy: { effectiveDate: "desc" },
          });
          if (fxRow && d(fxRow.rate.toString()).gt(0)) {
            batchExchangeRate = fxRow.rate.toString();
          }
        }
      }

      const { voucher } = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "CONTRA",
          postingDate: settlementDateStr,
          referenceNumber: batchRef,
          currencyCode: batchCurrency,
          exchangeRate: batchExchangeRate,
          narration: `Gateway Clearing Payout Settlement ${batchRef} (${txns.length} transactions, ${batchCurrency})`,
          postImmediately: true,
          sourceEntityType: "PaymentPayoutBatch",
          lines: [
            {
              accountId: targetBankId,
              debitAmount: toDbDecimal(totalNet),
              creditAmount: "0.0000",
              narration: `Bank Settlement Credit (${batchRef})`,
            },
            {
              accountId: clearingAccId,
              debitAmount: "0.0000",
              creditAmount: toDbDecimal(totalNet),
              narration: `Clear Gateway Clearing A/c 1030 (${batchRef})`,
            },
          ],
        },
        params.actorId,
        tx
      );

      await recordEditLog(
        {
          organizationId: params.organizationId,
          entityType: "PaymentTransaction",
          entityId: uniqueIds[0],
          action: "POST",
          nextJson: {
            batchRef,
            settledCount: txns.length,
            transactionIds: uniqueIds,
            totalNet: totalNet.toFixed(2),
            voucherId: voucher.id,
          },
          reason: `Settled clearing payout batch ${batchRef} (${txns.length} txns, net ${totalNet.toFixed(2)})`,
          actorId: params.actorId,
        },
        tx
      );

      return {
        batchRef,
        settledCount: txns.length,
        totalNet: totalNet.toFixed(2),
        voucher,
      };
    },
    { maxWait: 10000, timeout: 30000 }
  );
}

export async function refundPaymentTransaction(params: {
  organizationId: string;
  transactionId: string;
  reason?: string;
  refundDate?: string;
  refundMode?: "PAYMENT" | "CREDIT_NOTE";
  refundFromAccountId?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: {
          id: true,
          status: true,
          baseCurrencyCode: true,
          activeTaxRegime: true,
          gstin: true,
        },
      });
      assertActiveOrganizationForMutation(org.status, "Payment refund");

      const txn = await tx.paymentTransaction.findFirst({
        where: { id: params.transactionId, organizationId: params.organizationId },
        include: {
          salesInvoice: {
            include: {
              customer: {
                select: {
                  id: true,
                  name: true,
                  receivableAccountId: true,
                  taxId: true,
                  placeOfSupply: true,
                },
              },
            },
          },
        },
      });
      if (!txn) {
        throw new TenantOwnershipError(
          "Payment transaction does not belong to the active organization."
        );
      }
      if (txn.status === "REFUNDED") {
        throw new Error(`Payment transaction ${txn.txnNumber} has already been refunded.`);
      }
      if (txn.status !== "CAPTURED" && txn.status !== "SETTLED") {
        throw new Error(
          `Payment transaction ${txn.txnNumber} cannot be refunded from ${txn.status} status.`
        );
      }

      const priorStatus = txn.status;
      const refundDateStr = params.refundDate ?? new Date().toISOString().slice(0, 10);
      const gross = roundMoney(txn.grossAmount.toString(), 2);
      const prevMeta =
        txn.metadataJson && typeof txn.metadataJson === "object" && !Array.isArray(txn.metadataJson)
          ? (txn.metadataJson as Record<string, unknown>)
          : {};

      // Non-destructive CAS claim (NEVER deletes original voucher!)
      const claimed = await tx.paymentTransaction.updateMany({
        where: {
          id: txn.id,
          organizationId: params.organizationId,
          status: priorStatus,
        },
        data: {
          status: "REFUNDED",
        },
      });
      if (claimed.count === 0) {
        throw new Error("Payment transaction status changed concurrently; refund aborted.");
      }

      // Determine cash/bank/clearing outflow ledger
      let outflowAccountId = params.refundFromAccountId ?? null;
      if (outflowAccountId) {
        const ownedOut = await tx.ledgerAccount.findFirst({
          where: { id: outflowAccountId, organizationId: params.organizationId },
          select: { id: true },
        });
        if (!ownedOut) {
          throw new TenantOwnershipError(
            "Refund payout ledger account does not belong to the active organization."
          );
        }
      } else {
        outflowAccountId = await resolveLedgerAccountId(
          tx,
          params.organizationId,
          priorStatus === "SETTLED" ? "1010" : "1030"
        );
      }

      const reversalLines: Array<{
        accountId: string;
        partyRef?: string | null;
        debitAmount: string;
        creditAmount: string;
        narration: string;
      }> = [];

      const refundVoucherType =
        params.refundMode === "CREDIT_NOTE" ? "CREDIT_NOTE" : "PAYMENT";
      let creditNoteRecordId: string | null = null;
      let cnSubForRecord = gross;
      let cnTaxForRecord = d(0);

      if (txn.salesInvoice && refundVoucherType === "CREDIT_NOTE") {
        // Sales Return / Credit Note refund: reverse proportional Revenue (4000) + Output Tax (2100)
        const invGrand = d(txn.salesInvoice.grandTotal.toString());
        const invSub = d(txn.salesInvoice.subtotal.toString());
        const ratio = invGrand.gt(0) ? divMoney(gross, invGrand, 8) : d(1);
        cnSubForRecord = roundMoney(mulMoney(invSub, ratio, 4), 2);
        cnTaxForRecord = roundMoney(gross.minus(cnSubForRecord), 2);
        if (cnTaxForRecord.lt(0)) {
          cnSubForRecord = gross;
          cnTaxForRecord = d(0);
        }

        const revAccId = await resolveLedgerAccountId(tx, params.organizationId, "4000");
        reversalLines.push({
          accountId: revAccId,
          partyRef: txn.salesInvoice.customerId,
          debitAmount: toDbDecimal(cnSubForRecord),
          creditAmount: "0.0000",
          narration: `Sales Return / Credit Note Refund (${txn.txnNumber} / ${txn.salesInvoice.invoiceNumber})`,
        });
        if (cnTaxForRecord.gt(0)) {
          const outTaxAccId = await resolveLedgerAccountId(tx, params.organizationId, "2100");
          reversalLines.push({
            accountId: outTaxAccId,
            partyRef: txn.salesInvoice.customerId,
            debitAmount: toDbDecimal(cnTaxForRecord),
            creditAmount: "0.0000",
            narration: `Output Tax Reversal on Credit Note Refund (${txn.txnNumber})`,
          });
        }
      } else if (txn.salesInvoice) {
        const arAccId =
          txn.salesInvoice.customer.receivableAccountId ??
          (await resolveLedgerAccountId(tx, params.organizationId, "1100"));
        reversalLines.push({
          accountId: arAccId,
          partyRef: txn.salesInvoice.customerId,
          debitAmount: toDbDecimal(gross),
          creditAmount: "0.0000",
          narration: `Reverse AR Receipt on Refund (${txn.txnNumber} / ${txn.salesInvoice.invoiceNumber})`,
        });

        // Restore invoice paid/balance due cleanly
        const currentPaid = roundMoney(txn.salesInvoice.amountPaid.toString(), 2);
        const restoredPaid = currentPaid.minus(gross).lt(0) ? d(0) : roundMoney(currentPaid.minus(gross), 2);
        const restoredBal = roundMoney(d(txn.salesInvoice.grandTotal.toString()).minus(restoredPaid), 2);
        await tx.salesInvoice.update({
          where: { id: txn.salesInvoice.id },
          data: {
            amountPaid: toDbDecimal(restoredPaid),
            balanceDue: toDbDecimal(restoredBal.lt(0) ? 0 : restoredBal),
            status: restoredPaid.lte(0) ? "POSTED" : "PARTIAL",
          },
        });
      } else {
        const creditClass = String(prevMeta.creditClassification ?? "DIRECT_REVENUE");
        let bookedTax = roundMoney(
          typeof prevMeta.bookedOutputTax === "string" ? prevMeta.bookedOutputTax : "0",
          2
        );
        let bookedTaxable = roundMoney(
          typeof prevMeta.bookedTaxable === "string"
            ? prevMeta.bookedTaxable
            : gross.minus(bookedTax).toFixed(2),
          2
        );
        // Defensive balance guard: guarantee Dr(taxable + tax) === Cr(gross)
        if (bookedTax.lt(0) || bookedTax.gt(gross)) {
          bookedTax = d(0);
          bookedTaxable = gross;
        } else if (!bookedTaxable.plus(bookedTax).equals(gross)) {
          bookedTaxable = roundMoney(gross.minus(bookedTax), 2);
        }
        const debitCode =
          creditClass === "RETAINER"
            ? "2220"
            : creditClass === "DONATION_INCOME"
            ? "4210"
            : "4000";
        const debitAccId = await resolveLedgerAccountId(tx, params.organizationId, debitCode);
        reversalLines.push({
          accountId: debitAccId,
          partyRef: txn.customerId,
          debitAmount: toDbDecimal(bookedTaxable),
          creditAmount: "0.0000",
          narration: `Reversal of ${txn.txnNumber} (${params.reason ?? "Customer refund"})`,
        });
        if (bookedTax.gt(0)) {
          const outTaxCode =
            typeof prevMeta.outputTaxAccountCode === "string" ? prevMeta.outputTaxAccountCode : "2100";
          const outTaxId = await resolveLedgerAccountId(tx, params.organizationId, outTaxCode);
          reversalLines.push({
            accountId: outTaxId,
            partyRef: txn.customerId,
            debitAmount: toDbDecimal(bookedTax),
            creditAmount: "0.0000",
            narration: `Output Tax Reversal on Refund (${txn.txnNumber})`,
          });
        }
      }

      reversalLines.push({
        accountId: outflowAccountId,
        partyRef: txn.customerId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(gross),
        narration: `Refund Outflow for ${txn.txnNumber}`,
      });

      const { voucher: reversalVoucher } = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: refundVoucherType,
          postingDate: refundDateStr,
          referenceNumber: `RFD-${txn.txnNumber}`,
          currencyCode: txn.salesInvoice ? txn.salesInvoice.currencyCode : txn.currencyCode,
          exchangeRate: txn.salesInvoice ? txn.salesInvoice.exchangeRate.toString() : "1",
          narration: `Non-destructive Refund Reversal for ${txn.txnNumber}${params.reason ? ` — ${params.reason}` : ""}`,
          postImmediately: true,
          sourceEntityType: refundVoucherType === "CREDIT_NOTE" ? "CreditNote" : "PaymentRefund",
          sourceEntityId: txn.id,
          lines: reversalLines,
        },
        params.actorId,
        tx
      );

      if (txn.salesInvoice && refundVoucherType === "CREDIT_NOTE") {
        const cnNumber = await generateDocumentNumber(
          params.organizationId,
          "CREDIT_NOTE",
          "CN",
          tx
        );
        const cnRatePct = cnSubForRecord.gt(0)
          ? divMoney(cnTaxForRecord.times(100), cnSubForRecord, 4).toFixed(4)
          : "0";
        const cnSnap = buildTaxSnapshot({
          regime: org.activeTaxRegime,
          taxableAmount: cnSubForRecord.toFixed(2),
          taxRatePercent: cnRatePct,
          sellerGstin: org.gstin ?? undefined,
          buyerGstin: txn.salesInvoice.customer.taxId ?? undefined,
          placeOfSupply: txn.salesInvoice.customer.placeOfSupply ?? undefined,
          lines: [
            {
              description: `Refund Credit Note for ${txn.salesInvoice.invoiceNumber} (${txn.txnNumber})`,
              quantity: "1.0000",
              taxableAmount: cnSubForRecord.toFixed(2),
              taxRatePercent: cnRatePct,
            },
          ],
        });
        const cn = await tx.creditNote.create({
          data: {
            organizationId: params.organizationId,
            creditNoteNumber: cnNumber,
            salesInvoiceId: txn.salesInvoice.id,
            customerId: txn.salesInvoice.customerId,
            noteDate: new Date(refundDateStr),
            subtotal: toDbDecimal(cnSubForRecord),
            taxTotal: toDbDecimal(cnTaxForRecord),
            grandTotal: toDbDecimal(gross),
            reason: params.reason ?? `Refund for ${txn.txnNumber}`,
            status: "POSTED",
            taxSnapshotJson: cnSnap as unknown as Prisma.InputJsonValue,
            voucherId: reversalVoucher.id,
            lines: {
              create: [
                {
                  description: `Refund Credit Note for ${txn.salesInvoice.invoiceNumber} (${txn.txnNumber})`,
                  quantity: "1.0000",
                  unitPrice: toDbDecimal(cnSubForRecord),
                  lineTotal: toDbDecimal(gross),
                },
              ],
            },
          },
        });
        creditNoteRecordId = cn.id;
      }

      const updatedTxn = await tx.paymentTransaction.update({
        where: { id: txn.id },
        data: {
          metadataJson: {
            ...prevMeta,
            refundedAt: new Date().toISOString(),
            refundReason: params.reason ?? "Customer refund",
            refundVoucherId: reversalVoucher.id,
            refundVoucherNumber: reversalVoucher.voucherNumber,
            creditNoteId: creditNoteRecordId,
            originalVoucherId: txn.voucherId,
          } as Prisma.InputJsonValue,
        },
      });

      await recordEditLog(
        {
          organizationId: params.organizationId,
          entityType: "PaymentTransaction",
          entityId: txn.id,
          action: "CANCEL",
          previousJson: { status: priorStatus, voucherId: txn.voucherId },
          nextJson: {
            status: "REFUNDED",
            refundVoucherId: reversalVoucher.id,
            refundVoucherNumber: reversalVoucher.voucherNumber,
            reason: params.reason ?? "Customer refund",
          },
          reason: `Refunded payment ${txn.txnNumber} via non-destructive reversal ${reversalVoucher.voucherNumber}`,
          actorId: params.actorId,
        },
        tx
      );

      return { transaction: updatedTxn, reversalVoucher };
    },
    { maxWait: 10000, timeout: 30000 }
  );
}

// ============================================================================
// 2. COMMERCE HUB SERVICE (ZOHO COMMERCE PARITY)
// ============================================================================

export async function getOrDefaultStorefrontConfig(organizationId: string) {
  const [org, asset] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, name: true, baseCurrencyCode: true },
    }),
    prisma.webPublishAsset.findFirst({
      where: { organizationId, kind: "COMMERCE_STOREFRONT" },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const raw =
    asset?.contentJson && typeof asset.contentJson === "object" && !Array.isArray(asset.contentJson)
      ? (asset.contentJson as Record<string, unknown>)
      : {};

  const config: StorefrontConfigData = {
    slug: asset?.slug ?? slugifyPublicIdentifier(`${org.name}-store`, "store"),
    title: asset?.title ?? `${org.name} Online Store`,
    isPublished: asset?.isPublished ?? false,
    tagline:
      typeof raw.tagline === "string"
        ? raw.tagline
        : "Direct B2B & B2C storefront synced with live ERP inventory & GST invoicing.",
    themeColor: typeof raw.themeColor === "string" ? raw.themeColor : "#4F46E5",
    seoTitle: typeof raw.seoTitle === "string" ? raw.seoTitle : `${org.name} Store`,
    seoDescription:
      typeof raw.seoDescription === "string"
        ? raw.seoDescription
        : `Shop directly from ${org.name}.`,
    shippingFlatRate:
      typeof raw.shippingFlatRate === "string" ? raw.shippingFlatRate : "0.00",
    freeShippingThreshold:
      typeof raw.freeShippingThreshold === "string" ? raw.freeShippingThreshold : "0.00",
    upiVpa: typeof raw.upiVpa === "string" ? raw.upiVpa : "",
    supportEmail: typeof raw.supportEmail === "string" ? raw.supportEmail : "",
    enableCoupons: raw.enableCoupons !== false,
    webhookUrl: typeof raw.webhookUrl === "string" ? raw.webhookUrl : null,
  };

  return { asset, config };
}

export async function upsertStorefrontConfig(params: {
  organizationId: string;
  slug: string;
  title: string;
  isPublished: boolean;
  tagline?: string;
  themeColor?: string;
  seoTitle?: string;
  seoDescription?: string;
  shippingFlatRate?: string;
  freeShippingThreshold?: string;
  upiVpa?: string;
  supportEmail?: string;
  enableCoupons?: boolean;
  webhookUrl?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { id: true, status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Storefront configuration");

    const safeWebhook = assertSafeOptionalWebhookUrl(params.webhookUrl);
    const cleanSlug = slugifyPublicIdentifier(params.slug, "store");
    const shippingFlat = roundMoney(params.shippingFlatRate ?? "0", 2);
    const freeThreshold = roundMoney(params.freeShippingThreshold ?? "0", 2);
    if (shippingFlat.lt(0) || freeThreshold.lt(0)) {
      throw new Error("Shipping flat rate and free-shipping threshold cannot be negative.");
    }

    const existing = await tx.webPublishAsset.findFirst({
      where: { organizationId: params.organizationId, kind: "COMMERCE_STOREFRONT" },
    });

    const slugConflict = await tx.webPublishAsset.findUnique({
      where: { slug: cleanSlug },
      select: { id: true, organizationId: true },
    });
    if (slugConflict && slugConflict.id !== existing?.id) {
      throw new Error(`Storefront slug "${cleanSlug}" is already in use. Choose another slug.`);
    }

    const contentJson = {
      tagline: params.tagline?.trim() ?? "",
      themeColor: params.themeColor?.trim() || "#4F46E5",
      seoTitle: params.seoTitle?.trim() || params.title.trim(),
      seoDescription: params.seoDescription?.trim() || "",
      shippingFlatRate: shippingFlat.toFixed(2),
      freeShippingThreshold: freeThreshold.toFixed(2),
      upiVpa: params.upiVpa?.trim() || "",
      supportEmail: params.supportEmail?.trim() || "",
      enableCoupons: params.enableCoupons !== false,
      webhookUrl: safeWebhook,
    };

    const asset = existing
      ? await tx.webPublishAsset.update({
          where: { id: existing.id },
          data: {
            slug: cleanSlug,
            title: params.title.trim(),
            status: params.isPublished ? "PUBLISHED" : "DRAFT",
            isPublished: params.isPublished,
            contentJson: contentJson as Prisma.InputJsonValue,
          },
        })
      : await tx.webPublishAsset.create({
          data: {
            organizationId: params.organizationId,
            kind: "COMMERCE_STOREFRONT",
            slug: cleanSlug,
            title: params.title.trim(),
            status: params.isPublished ? "PUBLISHED" : "DRAFT",
            isPublished: params.isPublished,
            contentJson: contentJson as Prisma.InputJsonValue,
          },
        });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "WebPublishAsset",
        entityId: asset.id,
        action: existing ? "UPDATE" : "CREATE",
        nextJson: { slug: asset.slug, isPublished: asset.isPublished, title: asset.title },
        reason: `Updated storefront configuration (/p/store/${asset.slug})`,
        actorId: params.actorId,
      },
      tx
    );

    return asset;
  });
}

export async function createCommerceOrder(params: {
  organizationId: string;
  customerId?: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  shippingAddress?: Record<string, unknown> | null;
  couponCode?: string | null;
  paymentStatus?: "PENDING" | "PAID";
  paymentMethod?: "UPI" | "CARD" | "NETBANKING" | "WALLET" | "BANK_TRANSFER" | "CASH";
  lines: Array<{
    itemId?: string | null;
    sku?: string;
    name?: string;
    quantity: string;
    unitPrice?: string;
    taxRatePct?: string;
  }>;
  actorId?: string | null;
}) {
  if (!params.lines.length) {
    throw new Error("Commerce order requires at least one cart item.");
  }

  return prisma.$transaction(
    async (tx) => {
      const [org, storefrontAsset] = await Promise.all([
        tx.organization.findUniqueOrThrow({
          where: { id: params.organizationId },
          select: {
            id: true,
            status: true,
            baseCurrencyCode: true,
            activeTaxRegime: true,
            gstin: true,
          },
        }),
        tx.webPublishAsset.findFirst({
          where: { organizationId: params.organizationId, kind: "COMMERCE_STOREFRONT" },
          select: { contentJson: true },
        }),
      ]);
      assertActiveOrganizationForMutation(org.status, "Commerce order creation");

      const actorId = await resolveSystemActorId(tx, params.organizationId, params.actorId);

      if (params.customerId) {
        const ownedCust = await tx.party.findFirst({
          where: { id: params.customerId, organizationId: params.organizationId },
          select: { id: true },
        });
        if (!ownedCust) {
          throw new TenantOwnershipError("Customer does not belong to the active organization.");
        }
      }

      const requestedItemIds = Array.from(
        new Set(params.lines.map((l) => l.itemId).filter((id): id is string => Boolean(id)))
      );
      const dbItems = requestedItemIds.length
        ? await tx.item.findMany({
            where: {
              organizationId: params.organizationId,
              id: { in: requestedItemIds },
              isActive: true,
            },
          })
        : [];
      if (dbItems.length !== requestedItemIds.length) {
        throw new TenantOwnershipError(
          "One or more catalog items are unavailable or do not belong to the active organization."
        );
      }
      const itemMap = new Map(dbItems.map((it) => [it.id, it]));

      const defaultTaxRate =
        org.activeTaxRegime === "INDIA_GST"
          ? "18"
          : org.activeTaxRegime === "UK_EU_VAT"
          ? "20"
          : "0";

      // Compute raw line subtotals first (strictly decimal.js)
      const rawLines = params.lines.map((reqLine) => {
        const dbItem = reqLine.itemId ? itemMap.get(reqLine.itemId) : undefined;
        const qty = d(reqLine.quantity);
        if (qty.lte(0)) {
          throw new Error("Order line quantity must be greater than zero.");
        }
        const unitPrice = roundMoney(
          dbItem ? dbItem.sellingPrice.toString() : reqLine.unitPrice ?? "0",
          2
        );
        if (unitPrice.lt(0)) {
          throw new Error("Unit price cannot be negative.");
        }
        const taxRatePct = d(reqLine.taxRatePct ?? defaultTaxRate);
        const lineSub = roundMoney(mulMoney(qty, unitPrice, 4), 2);
        return {
          itemId: dbItem?.id ?? null,
          sku: dbItem?.sku ?? reqLine.sku?.trim() ?? "CUSTOM",
          name: dbItem?.name ?? reqLine.name?.trim() ?? "Storefront Item",
          hsnSacCode: dbItem?.hsnSacCode ?? null,
          quantity: qty,
          unitPrice,
          taxRatePct,
          lineSub,
        };
      });

      const grossSubtotal = roundMoney(sumMoney(rawLines.map((l) => l.lineSub)), 2);

      // Apply optional coupon with atomic redemption increment
      let discountTotal = d(0);
      let appliedCouponCode: string | null = null;
      if (params.couponCode && params.couponCode.trim()) {
        const normalizedCode = params.couponCode.trim().toUpperCase();
        const coupon = await tx.coupon.findFirst({
          where: { organizationId: params.organizationId, code: normalizedCode },
        });
        if (!coupon || !coupon.isActive) {
          throw new Error(`Coupon "${normalizedCode}" is invalid or inactive.`);
        }
        if (coupon.validUntil && coupon.validUntil.getTime() < Date.now()) {
          throw new Error(`Coupon "${normalizedCode}" has expired.`);
        }
        const claimed = await tx.coupon.updateMany({
          where: {
            id: coupon.id,
            organizationId: params.organizationId,
            isActive: true,
            redemptionCount: { lt: coupon.maxRedemptions },
          },
          data: { redemptionCount: { increment: 1 } },
        });
        if (claimed.count === 0) {
          throw new Error(`Coupon "${normalizedCode}" has reached its redemption limit.`);
        }
        discountTotal =
          coupon.discountType === "PERCENT"
            ? roundMoney(
                mulMoney(grossSubtotal, divMoney(coupon.discountValue.toString(), 100, 6), 4),
                2
              )
            : roundMoney(coupon.discountValue.toString(), 2);
        if (discountTotal.gt(grossSubtotal)) {
          discountTotal = grossSubtotal;
        }
        appliedCouponCode = coupon.code;
      }

      // Prorate pre-supply discount across lines (GST Sec 15(3) compliant)
      let remainingDiscount = discountTotal;
      const computedLines = rawLines.map((l, idx) => {
        let lineDiscount = d(0);
        if (discountTotal.gt(0) && grossSubtotal.gt(0)) {
          if (idx === rawLines.length - 1) {
            lineDiscount = remainingDiscount;
          } else {
            lineDiscount = roundMoney(
              mulMoney(discountTotal, divMoney(l.lineSub, grossSubtotal, 8), 4),
              2
            );
            if (lineDiscount.gt(remainingDiscount)) lineDiscount = remainingDiscount;
            remainingDiscount = roundMoney(remainingDiscount.minus(lineDiscount), 2);
          }
        }
        const netTaxable = roundMoney(l.lineSub.minus(lineDiscount), 2);
        const taxAmount = roundMoney(
          mulMoney(netTaxable, divMoney(l.taxRatePct, 100, 6), 4),
          2
        );
        const lineTotal = roundMoney(netTaxable.plus(taxAmount), 2);
        return {
          ...l,
          lineDiscount,
          netTaxable,
          taxAmount,
          lineTotal,
        };
      });

      const netSubtotal = roundMoney(sumMoney(computedLines.map((l) => l.netTaxable)), 2);
      const taxTotal = roundMoney(sumMoney(computedLines.map((l) => l.taxAmount)), 2);

      // Compute storefront shipping rule via decimal.js
      const sfJson =
        storefrontAsset?.contentJson &&
        typeof storefrontAsset.contentJson === "object" &&
        !Array.isArray(storefrontAsset.contentJson)
          ? (storefrontAsset.contentJson as Record<string, unknown>)
          : {};
      const flatShip = roundMoney(
        typeof sfJson.shippingFlatRate === "string" ? sfJson.shippingFlatRate : "0",
        2
      );
      const freeShipThreshold = roundMoney(
        typeof sfJson.freeShippingThreshold === "string" ? sfJson.freeShippingThreshold : "0",
        2
      );
      const shippingTotal =
        flatShip.gt(0) && (freeShipThreshold.lte(0) || netSubtotal.lt(freeShipThreshold))
          ? flatShip
          : d(0);

      const grandTotal = roundMoney(netSubtotal.plus(taxTotal).plus(shippingTotal), 2);
      const effectiveRate = netSubtotal.gt(0)
        ? divMoney(taxTotal.times(100), netSubtotal, 4).toFixed(4)
        : "0";

      const snapshot = buildTaxSnapshot({
        regime: org.activeTaxRegime,
        taxableAmount: netSubtotal.toFixed(2),
        taxRatePercent: effectiveRate,
        sellerGstin: org.gstin ?? undefined,
        lines: computedLines.map((l) => ({
          hsnSacCode: l.hsnSacCode ?? undefined,
          description: l.name,
          quantity: toDbDecimal(l.quantity),
          taxableAmount: l.netTaxable.toFixed(2),
          taxRatePercent: l.taxRatePct.toFixed(4),
        })),
      });

      const orderNumber = await generateDocumentNumber(
        params.organizationId,
        "COMMERCE_ORDER",
        "ORD",
        tx
      );

      const order = await tx.commerceOrder.create({
        data: {
          organizationId: params.organizationId,
          orderNumber,
          customerId: params.customerId ?? null,
          customerName: params.customerName.trim(),
          customerEmail: params.customerEmail.trim().toLowerCase(),
          customerPhone: params.customerPhone?.trim() || null,
          shippingAddressJson: params.shippingAddress
            ? (params.shippingAddress as Prisma.InputJsonValue)
            : undefined,
          subtotal: toDbDecimal(grossSubtotal),
          discountTotal: toDbDecimal(discountTotal),
          shippingTotal: toDbDecimal(shippingTotal),
          loyaltyDiscount: "0.0000",
          taxTotal: toDbDecimal(taxTotal),
          grandTotal: toDbDecimal(grandTotal),
          currencyCode: org.baseCurrencyCode,
          couponCode: appliedCouponCode,
          paymentStatus: params.paymentStatus ?? "PENDING",
          fulfillmentStatus: "NEW",
          taxSnapshotJson: {
            ...snapshot,
            prepaidMethod: params.paymentMethod ?? "UPI",
            captureMode: params.paymentStatus === "PAID" ? SIMULATED_CAPTURE_LABEL : null,
          } as unknown as Prisma.InputJsonValue,
          lines: {
            create: computedLines.map((l) => ({
              organizationId: params.organizationId,
              itemId: l.itemId,
              sku: l.sku,
              name: l.name,
              hsnSacCode: l.hsnSacCode,
              quantity: toDbDecimal(l.quantity),
              unitPrice: toDbDecimal(l.unitPrice),
              taxRatePct: toDbDecimal(l.taxRatePct, 4),
              taxAmount: toDbDecimal(l.taxAmount),
              lineTotal: toDbDecimal(l.lineTotal),
            })),
          },
        },
        include: { lines: true },
      });

      await recordEditLog(
        {
          organizationId: params.organizationId,
          entityType: "CommerceOrder",
          entityId: order.id,
          action: "CREATE",
          nextJson: {
            orderNumber: order.orderNumber,
            customerEmail: order.customerEmail,
            grandTotal: grandTotal.toFixed(2),
            paymentStatus: order.paymentStatus,
            couponCode: appliedCouponCode,
          },
          reason: `Created online store order ${order.orderNumber}`,
          actorId,
        },
        tx
      );

      return order;
    },
    { maxWait: 10000, timeout: 30000 }
  );
}

/**
 * Atomically confirms a CommerceOrder inside ONE prisma.$transaction:
 * 1. Atomic CAS status guard (fulfillmentStatus: NEW & paymentStatus in PENDING/PAID -> CONFIRMED)
 * 2. Finds or creates customer Party
 * 3. Calls createAndPostSalesInvoice inside same tx
 * 4. Calls postStockMovement(..., "OUT") for stock-tracked items
 * 5. Posts COGS JOURNAL (Dr 5000 / Cr 1300) when total COGS > 0
 * 6. If prepaid (paymentStatus === "PAID"), settles invoice via PaymentTransaction + CustomerPayment + PaymentAllocation
 * 7. Writes EditLog inside the same tx
 */
export async function confirmCommerceOrder(params: {
  organizationId: string;
  orderId: string;
  godownId?: string | null;
  confirmDate?: string;
  actorId: string;
}) {
  return prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { id: true, status: true, baseCurrencyCode: true, activeTaxRegime: true },
      });
      assertActiveOrganizationForMutation(org.status, "Commerce order confirmation");

      const order = await tx.commerceOrder.findFirst({
        where: { id: params.orderId, organizationId: params.organizationId },
        include: { lines: true },
      });
      if (!order) {
        throw new TenantOwnershipError("Commerce order does not belong to the active organization.");
      }

      const orderGrand = roundMoney(order.grandTotal.toString(), 2);
      if (orderGrand.lte(0)) {
        throw new Error(
          `Order ${order.orderNumber} has a zero grand total and cannot post a sales voucher.`
        );
      }

      // Atomic CAS guard prevents concurrent double-invoicing & double stock deduction
      const claimed = await tx.commerceOrder.updateMany({
        where: {
          id: order.id,
          organizationId: params.organizationId,
          fulfillmentStatus: "NEW",
          salesInvoiceId: null,
          paymentStatus: { in: ["PENDING", "PAID"] },
        },
        data: {
          fulfillmentStatus: "CONFIRMED",
        },
      });
      if (claimed.count === 0) {
        throw new Error(
          `Order ${order.orderNumber} has already been confirmed, cancelled, or is not in a confirmable state.`
        );
      }

      // Resolve or create customer Party
      let customer = order.customerId
        ? await tx.party.findFirst({
            where: { id: order.customerId, organizationId: params.organizationId },
          })
        : null;
      if (!customer) {
        customer = await tx.party.findFirst({
          where: {
            organizationId: params.organizationId,
            email: { equals: order.customerEmail, mode: "insensitive" },
          },
        });
      }
      if (!customer) {
        const custCode = `WEB-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        customer = await tx.party.create({
          data: {
            organizationId: params.organizationId,
            code: custCode,
            name: order.customerName,
            partyType: "CUSTOMER",
            currencyCode: order.currencyCode,
            email: order.customerEmail,
            phone: order.customerPhone,
            paymentTermsDays: 0,
          },
        });
      }

      const [arAccId, revAccId, outTaxAccId] = await Promise.all([
        resolveLedgerAccountId(tx, params.organizationId, "1100"),
        resolveLedgerAccountId(tx, params.organizationId, "4000"),
        resolveLedgerAccountId(tx, params.organizationId, "2100"),
      ]);

      const postingDateStr = params.confirmDate ?? new Date().toISOString().slice(0, 10);

      // Build invoice lines reconciling exact net taxable amounts after discount + shipping
      const grossSub = roundMoney(order.subtotal.toString(), 2);
      const totalDiscount = roundMoney(
        d(order.discountTotal.toString()).plus(d(order.loyaltyDiscount.toString())),
        2
      );
      let remDiscount = totalDiscount;

      const invoiceLines: Array<{
        itemCode?: string | null;
        description: string;
        hsnSacCode?: string | null;
        quantity: string;
        unitPrice: string;
        taxRatePct: string;
      }> = [];

      for (let idx = 0; idx < order.lines.length; idx++) {
        const line = order.lines[idx];
        const qty = d(line.quantity.toString());
        const rawSub = roundMoney(mulMoney(qty, line.unitPrice.toString(), 4), 2);
        let lineDisc = d(0);
        if (totalDiscount.gt(0) && grossSub.gt(0)) {
          if (idx === order.lines.length - 1) {
            lineDisc = remDiscount;
          } else {
            lineDisc = roundMoney(mulMoney(totalDiscount, divMoney(rawSub, grossSub, 8), 4), 2);
            if (lineDisc.gt(remDiscount)) lineDisc = remDiscount;
            remDiscount = roundMoney(remDiscount.minus(lineDisc), 2);
          }
        }
        const netLineSub = roundMoney(rawSub.minus(lineDisc), 2);
        const netUnitPrice = qty.gt(0) ? divMoney(netLineSub, qty, 4) : d(0);
        const recomputedSub = roundMoney(mulMoney(qty, netUnitPrice, 4), 2);

        // Guarantee exact penny reconciliation between CommerceOrder.grandTotal & SalesInvoice.grandTotal
        // (both subtotal AND per-line GST) when large qty does not evenly divide netLineSub at 4dp.
        if (qty.gt(1) && !recomputedSub.equals(netLineSub)) {
          invoiceLines.push({
            itemCode: line.sku,
            description: `${line.name} (Qty ${qty.toDecimalPlaces(2).toString()} net after discount)`,
            hsnSacCode: line.hsnSacCode,
            quantity: "1.0000",
            unitPrice: netLineSub.toFixed(4),
            taxRatePct: line.taxRatePct.toString(),
          });
        } else {
          invoiceLines.push({
            itemCode: line.sku,
            description: line.name,
            hsnSacCode: line.hsnSacCode,
            quantity: qty.toFixed(4),
            unitPrice: netUnitPrice.toFixed(4),
            taxRatePct: line.taxRatePct.toString(),
          });
        }
      }

      const shippingTotal = roundMoney(order.shippingTotal.toString(), 2);
      if (shippingTotal.gt(0)) {
        invoiceLines.push({
          itemCode: "SHIPPING",
          description: "Shipping & Handling Charges",
          hsnSacCode: "996812",
          quantity: "1",
          unitPrice: shippingTotal.toFixed(2),
          taxRatePct: "0",
        });
      }

      const invoice = await createAndPostSalesInvoice(
        {
          organizationId: params.organizationId,
          customerId: customer.id,
          invoiceDate: postingDateStr,
          dueDate: postingDateStr,
          currencyCode: order.currencyCode,
          exchangeRate: "1",
          receivableAccountId: arAccId,
          revenueAccountId: revAccId,
          outputTaxAccountId: outTaxAccId,
          lines: invoiceLines,
          actorId: params.actorId,
        },
        tx
      );

      // Stock deduction (OUT) for non-SERVICE stock-tracked items
      const itemIds = Array.from(
        new Set(order.lines.map((l) => l.itemId).filter((id): id is string => Boolean(id)))
      );
      let totalCogs = d(0);
      const stockMovements: Array<{ sku: string; quantity: string; cost: string }> = [];
      const stockWarnings: string[] = [];

      if (itemIds.length > 0) {
        const items = await tx.item.findMany({
          where: { organizationId: params.organizationId, id: { in: itemIds } },
        });
        const itemMap = new Map(items.map((it) => [it.id, it]));
        const stockedLines = order.lines.filter((l) => {
          const it = l.itemId ? itemMap.get(l.itemId) : null;
          return Boolean(it && it.itemType !== "SERVICE");
        });

        if (stockedLines.length > 0) {
          let godown = params.godownId
            ? await tx.godown.findFirst({
                where: { id: params.godownId, organizationId: params.organizationId, isActive: true },
              })
            : null;
          if (params.godownId && !godown) {
            throw new TenantOwnershipError("Godown does not belong to the active organization.");
          }
          if (!godown) {
            godown = await tx.godown.findFirst({
              where: { organizationId: params.organizationId, isActive: true },
              orderBy: [{ isDefault: "desc" }, { code: "asc" }],
            });
          }

          if (godown) {
            for (const line of stockedLines) {
              const item = itemMap.get(line.itemId!)!;
              const move = await postStockMovement(
                {
                  organizationId: params.organizationId,
                  itemId: item.id,
                  godownId: godown.id,
                  movementType: "OUT",
                  postingDate: postingDateStr,
                  quantity: line.quantity.toString(),
                  sourceType: "CommerceOrder",
                  sourceId: order.id,
                  notes: `Commerce Order ${order.orderNumber} Fulfillment`,
                },
                tx
              );
              const moveCost = roundMoney(d(move.totalValue.toString()).abs(), 2);
              totalCogs = roundMoney(totalCogs.plus(moveCost), 2);
              stockMovements.push({
                sku: item.sku,
                quantity: line.quantity.toString(),
                cost: moveCost.toFixed(2),
              });
            }
          } else {
            stockWarnings.push(
              `No active godown configured: stock deduction and COGS skipped for ${stockedLines.length} stock-tracked line(s).`
            );
          }
        }
      }

      // Post COGS JOURNAL (Dr 5000 / Cr 1300) when totalCogs > 0
      let cogsVoucher: { id: string; voucherNumber: string } | null = null;
      if (totalCogs.gt(0)) {
        const [cogsAccId, invAccId] = await Promise.all([
          resolveLedgerAccountId(tx, params.organizationId, "5000"),
          resolveLedgerAccountId(tx, params.organizationId, "1300"),
        ]);
        const postedCogs = await createAndPostVoucher(
          {
            organizationId: params.organizationId,
            voucherType: "JOURNAL",
            postingDate: postingDateStr,
            referenceNumber: `COGS-${order.orderNumber}`,
            currencyCode: org.baseCurrencyCode,
            exchangeRate: "1",
            narration: `COGS Recognition for Storefront Order ${order.orderNumber} (${invoice.invoiceNumber})`,
            postImmediately: true,
            sourceEntityType: "CommerceOrder",
            sourceEntityId: order.id,
            lines: [
              {
                accountId: cogsAccId,
                partyRef: customer.id,
                debitAmount: toDbDecimal(totalCogs),
                creditAmount: "0.0000",
                narration: `Cost of Goods Sold (${order.orderNumber})`,
              },
              {
                accountId: invAccId,
                partyRef: customer.id,
                debitAmount: "0.0000",
                creditAmount: toDbDecimal(totalCogs),
                narration: `Inventory Stock Issue (${order.orderNumber})`,
              },
            ],
          },
          params.actorId,
          tx
        );
        cogsVoucher = {
          id: postedCogs.voucher.id,
          voucherNumber: postedCogs.voucher.voucherNumber,
        };
      }

      // If prepaid, settle invoice atomically via PaymentTransaction + CustomerPayment + Allocation
      let paymentTxnId: string | null = order.paymentTxnId;
      if (order.paymentStatus === "PAID" && !paymentTxnId) {
        const snapMeta =
          order.taxSnapshotJson &&
          typeof order.taxSnapshotJson === "object" &&
          !Array.isArray(order.taxSnapshotJson)
            ? (order.taxSnapshotJson as Record<string, unknown>)
            : {};
        const methodRaw = String(snapMeta.prepaidMethod ?? "UPI");
        const safeMethod = (
          ["UPI", "CARD", "NETBANKING", "WALLET", "BANK_TRANSFER", "CASH"].includes(methodRaw)
            ? methodRaw
            : "UPI"
        ) as "UPI" | "CARD" | "NETBANKING" | "WALLET" | "BANK_TRANSFER" | "CASH";

        const captured = await capturePaymentTransaction(
          {
            organizationId: params.organizationId,
            sourceType: "COMMERCE",
            sourceId: order.id,
            customerId: customer.id,
            salesInvoiceId: invoice.id,
            method: safeMethod,
            grossAmount: invoice.grandTotal.toString(),
            currencyCode: order.currencyCode,
            payerName: order.customerName,
            payerEmail: order.customerEmail,
            paymentDate: postingDateStr,
            captureMode: SIMULATED_CAPTURE_LABEL,
            actorId: params.actorId,
            metadata: { orderNumber: order.orderNumber },
          },
          tx
        );
        paymentTxnId = captured.transaction.id;
      }

      const confirmedOrder = await tx.commerceOrder.update({
        where: { id: order.id },
        data: {
          customerId: customer.id,
          salesInvoiceId: invoice.id,
          paymentTxnId,
          fulfillmentStatus: "CONFIRMED",
        },
        include: {
          lines: true,
          customer: { select: { id: true, name: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true, status: true, grandTotal: true } },
          paymentTxn: { select: { id: true, txnNumber: true, status: true } },
        },
      });

      await recordEditLog(
        {
          organizationId: params.organizationId,
          entityType: "CommerceOrder",
          entityId: order.id,
          action: "POST",
          previousJson: { fulfillmentStatus: "NEW", salesInvoiceId: null },
          nextJson: {
            fulfillmentStatus: "CONFIRMED",
            salesInvoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            totalCogs: totalCogs.toFixed(2),
            cogsVoucherId: cogsVoucher?.id ?? null,
            paymentTxnId,
            stockMovements,
            stockWarnings,
          },
          reason: `Confirmed Commerce Order ${order.orderNumber} -> ${invoice.invoiceNumber}`,
          actorId: params.actorId,
        },
        tx
      );

      return {
        order: confirmedOrder,
        invoice,
        cogsVoucher,
        totalCogs: totalCogs.toFixed(2),
        stockMovements,
        stockWarnings,
      };
    },
    { maxWait: 10000, timeout: 30000 }
  );
}

// ============================================================================
// 3. SIGN SERVICE (ZOHO SIGN PARITY — TAMPER-EVIDENT SHA-256 + SEQUENTIAL ROUTING)
// ============================================================================

export function computeEnvelopeSha256(payload: {
  organizationId: string;
  title: string;
  documentFileId?: string | null;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
  documentSummary?: string | null;
  signingOrder: string;
  recipients: Array<{ name: string; email: string; role: string; routingOrder: number }>;
}): string {
  const canonical = JSON.stringify({
    organizationId: payload.organizationId,
    title: payload.title.trim(),
    documentFileId: payload.documentFileId ?? null,
    sourceEntityType: payload.sourceEntityType ?? null,
    sourceEntityId: payload.sourceEntityId ?? null,
    documentSummary: payload.documentSummary?.trim() ?? "",
    signingOrder: payload.signingOrder,
    recipients: [...payload.recipients]
      .sort((a, b) => a.routingOrder - b.routingOrder || a.email.localeCompare(b.email))
      .map((r) => ({
        name: r.name.trim(),
        email: r.email.trim().toLowerCase(),
        role: r.role,
        routingOrder: r.routingOrder,
      })),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export async function createSignEnvelope(params: {
  organizationId: string;
  title: string;
  documentFileId?: string | null;
  sourceEntityType?: "SalesQuote" | "SalesInvoice" | "PurchaseOrder" | "DocumentFile" | null;
  sourceEntityId?: string | null;
  documentSummary?: string | null;
  signingOrder?: "SEQUENTIAL" | "PARALLEL";
  expiresAt?: string | null;
  sendImmediately?: boolean;
  recipients: Array<{
    name: string;
    email: string;
    role?: "SIGNER" | "APPROVER" | "CC";
    routingOrder?: number;
  }>;
  actorId: string;
  actorName?: string;
}) {
  if (!params.recipients.length) {
    throw new Error("An envelope requires at least one recipient.");
  }

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { id: true, status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Sign envelope creation");

    if (params.documentFileId) {
      const doc = await tx.documentFile.findFirst({
        where: { id: params.documentFileId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!doc) {
        throw new TenantOwnershipError("Document file does not belong to the active organization.");
      }
    }

    if (params.sourceEntityType && params.sourceEntityId) {
      if (params.sourceEntityType === "SalesQuote") {
        const q = await tx.salesQuote.findFirst({
          where: { id: params.sourceEntityId, organizationId: params.organizationId },
          select: { id: true },
        });
        if (!q) throw new TenantOwnershipError("Sales quote does not belong to the active organization.");
      } else if (params.sourceEntityType === "SalesInvoice") {
        const inv = await tx.salesInvoice.findFirst({
          where: { id: params.sourceEntityId, organizationId: params.organizationId },
          select: { id: true },
        });
        if (!inv) {
          throw new TenantOwnershipError("Sales invoice does not belong to the active organization.");
        }
      } else if (params.sourceEntityType === "PurchaseOrder") {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: params.sourceEntityId, organizationId: params.organizationId },
          select: { id: true },
        });
        if (!po) {
          throw new TenantOwnershipError("Purchase order does not belong to the active organization.");
        }
      }
    }

    const signingOrder = params.signingOrder ?? "SEQUENTIAL";
    const normalizedRecipients = params.recipients.map((r, idx) => ({
      name: r.name.trim(),
      email: r.email.trim().toLowerCase(),
      role: r.role ?? "SIGNER",
      routingOrder: r.routingOrder ?? idx + 1,
      token: crypto.randomBytes(24).toString("hex"),
    }));
    const hasActionableRecipient = normalizedRecipients.some((r) => r.role !== "CC");
    if (!hasActionableRecipient) {
      throw new Error(
        "An envelope requires at least one SIGNER or APPROVER recipient (cannot contain only CC observers)."
      );
    }

    const documentSha256 = computeEnvelopeSha256({
      organizationId: params.organizationId,
      title: params.title,
      documentFileId: params.documentFileId,
      sourceEntityType: params.sourceEntityType,
      sourceEntityId: params.sourceEntityId,
      documentSummary: params.documentSummary,
      signingOrder,
      recipients: normalizedRecipients,
    });

    const envelopeNumber = await generateDocumentNumber(
      params.organizationId,
      "SIGN_ENVELOPE",
      "ENV",
      tx
    );
    const nowIso = new Date().toISOString();
    const auditTrail: SignAuditEvent[] = [
      {
        event: "CREATED",
        timestamp: nowIso,
        actor: params.actorName ?? params.actorId,
        details: `Created envelope ${envelopeNumber} (${signingOrder})`,
        digest: documentSha256,
      },
    ];
    if (params.sendImmediately) {
      auditTrail.push({
        event: "SENT",
        timestamp: nowIso,
        actor: params.actorName ?? params.actorId,
        details: `Dispatched signing links to ${normalizedRecipients.length} recipient(s)`,
        digest: documentSha256,
      });
    }

    const envelope = await tx.signEnvelope.create({
      data: {
        organizationId: params.organizationId,
        envelopeNumber,
        title: params.title.trim(),
        documentFileId: params.documentFileId ?? null,
        sourceEntityType: params.sourceEntityType ?? null,
        sourceEntityId: params.sourceEntityId ?? null,
        documentSha256,
        signingOrder,
        status: params.sendImmediately ? "SENT" : "DRAFT",
        fieldsJson: {
          documentSummary: params.documentSummary?.trim() ?? "",
          disclosure: ELECTRONIC_SIGNATURE_DISCLOSURE,
        } as Prisma.InputJsonValue,
        auditTrailJson: auditTrail as unknown as Prisma.InputJsonValue,
        expiresAt: params.expiresAt ? new Date(params.expiresAt) : null,
        createdById: params.actorId,
        recipients: {
          create: normalizedRecipients.map((r) => ({
            organizationId: params.organizationId,
            name: r.name,
            email: r.email,
            role: r.role,
            routingOrder: r.routingOrder,
            token: r.token,
            status: "PENDING",
          })),
        },
      },
      include: {
        recipients: { orderBy: { routingOrder: "asc" } },
        documentFile: { select: { id: true, fileName: true, mimeType: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SignEnvelope",
        entityId: envelope.id,
        action: "CREATE",
        nextJson: {
          envelopeNumber: envelope.envelopeNumber,
          title: envelope.title,
          documentSha256: envelope.documentSha256,
          signingOrder: envelope.signingOrder,
          status: envelope.status,
          recipientCount: normalizedRecipients.length,
        },
        reason: `Created e-sign envelope ${envelope.envelopeNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return envelope;
  });
}

export async function transitionSignEnvelopeStatus(params: {
  organizationId: string;
  envelopeId: string;
  action: "SEND" | "VOID";
  reason?: string;
  actorId: string;
  actorName?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { id: true, status: true },
    });
    assertActiveOrganizationForMutation(org.status, "Sign envelope update");

    const env = await tx.signEnvelope.findFirst({
      where: { id: params.envelopeId, organizationId: params.organizationId },
    });
    if (!env) {
      throw new TenantOwnershipError("Sign envelope does not belong to the active organization.");
    }
    if (params.action === "SEND" && env.status !== "DRAFT") {
      throw new Error(
        `Envelope ${env.envelopeNumber} can only be sent from DRAFT status (currently ${env.status}).`
      );
    }
    if (
      params.action === "VOID" &&
      (env.status === "COMPLETED" || env.status === "VOIDED" || env.status === "DECLINED")
    ) {
      throw new Error(`Envelope ${env.envelopeNumber} is already ${env.status} and cannot be voided.`);
    }

    const prevTrail = Array.isArray(env.auditTrailJson)
      ? (env.auditTrailJson as unknown as SignAuditEvent[])
      : [];
    const nextStatus = params.action === "SEND" ? "SENT" : "VOIDED";
    const nextTrail: SignAuditEvent[] = [
      ...prevTrail,
      {
        event: params.action === "SEND" ? "SENT" : "VOIDED",
        timestamp: new Date().toISOString(),
        actor: params.actorName ?? params.actorId,
        details: params.reason ?? (params.action === "SEND" ? "Envelope sent to signers" : "Envelope voided"),
        digest: env.documentSha256,
      },
    ];

    const updated = await tx.signEnvelope.update({
      where: { id: env.id },
      data: {
        status: nextStatus,
        auditTrailJson: nextTrail as unknown as Prisma.InputJsonValue,
      },
      include: { recipients: { orderBy: { routingOrder: "asc" } } },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SignEnvelope",
        entityId: env.id,
        action: params.action === "VOID" ? "CANCEL" : "UPDATE",
        previousJson: { status: env.status },
        nextJson: { status: nextStatus },
        reason: `${params.action} sign envelope ${env.envelopeNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

export function isRecipientTurnReady(
  signingOrder: string,
  targetRecipient: { id: string; routingOrder: number; role: string },
  allRecipients: Array<{ id: string; routingOrder: number; role: string; status: string }>
): boolean {
  if (signingOrder !== "SEQUENTIAL") return true;
  if (targetRecipient.role === "CC") return true;
  const priorIncomplete = allRecipients.some(
    (r) =>
      r.id !== targetRecipient.id &&
      r.role !== "CC" &&
      r.routingOrder < targetRecipient.routingOrder &&
      r.status !== "SIGNED"
  );
  return !priorIncomplete;
}

export async function actOnPublicSignEnvelope(params: {
  token: string;
  action: "VIEWED" | "SIGNED" | "DECLINED";
  signatureText?: string;
  signatureStyle?: string;
  consentAccepted?: boolean;
  declineReason?: string;
  signerIp?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    const recipient = await tx.signRecipient.findUnique({
      where: { token: params.token },
      include: {
        envelope: {
          include: {
            organization: { select: { id: true, name: true, status: true } },
            recipients: { orderBy: { routingOrder: "asc" } },
          },
        },
      },
    });
    if (!recipient) {
      throw new Error("Invalid or expired signature access token.");
    }

    const env = recipient.envelope;
    // Enforce 423 Locked on SHUT/ARCHIVED orgs for ALL public signature mutations
    assertActiveOrganizationForMutation(
      env.organization.status,
      "Electronic signature actions"
    );

    if (env.status === "VOIDED" || env.status === "DECLINED" || env.status === "COMPLETED") {
      throw new Error(`Envelope ${env.envelopeNumber} is already ${env.status} and cannot be modified.`);
    }
    if (env.status === "DRAFT") {
      throw new Error(`Envelope ${env.envelopeNumber} has not been sent for signature yet.`);
    }
    if (env.expiresAt && env.expiresAt.getTime() < Date.now()) {
      throw new Error(`Envelope ${env.envelopeNumber} has expired.`);
    }

    const prevTrail = Array.isArray(env.auditTrailJson)
      ? (env.auditTrailJson as unknown as SignAuditEvent[])
      : [];
    const now = new Date();
    const nowIso = now.toISOString();

    if (params.action === "VIEWED") {
      const nextTrail: SignAuditEvent[] = [
        ...prevTrail,
        {
          event: "VIEWED",
          timestamp: nowIso,
          actor: `${recipient.name} <${maskEmailForPublic(recipient.email)}>`,
          signerIp: params.signerIp ?? null,
          details: "Recipient opened public signing portal",
          digest: env.documentSha256,
        },
      ];
      await tx.signEnvelope.update({
        where: { id: env.id },
        data: { auditTrailJson: nextTrail as unknown as Prisma.InputJsonValue },
      });
      return { status: env.status, recipientStatus: recipient.status, envelopeNumber: env.envelopeNumber };
    }

    if (recipient.role === "CC") {
      throw new Error(
        "CC recipients are view-only observers and cannot sign or decline this envelope."
      );
    }

    if (recipient.status === "SIGNED" || recipient.status === "DECLINED") {
      throw new Error(`You have already ${recipient.status.toLowerCase()} this envelope.`);
    }

    if (!isRecipientTurnReady(env.signingOrder, recipient, env.recipients)) {
      throw new Error(
        "Sequential routing order enforced: awaiting earlier signer(s) before your turn."
      );
    }

    const actorId = await resolveSystemActorId(tx, env.organizationId);

    if (params.action === "DECLINED") {
      const reason = params.declineReason?.trim() || "Declined by recipient";
      // Atomic CAS prevents concurrent duplicate decline / race against signing
      const declinedClaim = await tx.signRecipient.updateMany({
        where: { id: recipient.id, status: "PENDING" },
        data: {
          status: "DECLINED",
          signerIp: params.signerIp ?? null,
          signatureDataJson: {
            declinedAt: nowIso,
            reason,
          } as Prisma.InputJsonValue,
        },
      });
      if (declinedClaim.count === 0) {
        throw new Error("Recipient signature status changed concurrently; decline aborted.");
      }

      const nextTrail: SignAuditEvent[] = [
        ...prevTrail,
        {
          event: "DECLINED",
          timestamp: nowIso,
          actor: `${recipient.name} <${maskEmailForPublic(recipient.email)}>`,
          signerIp: params.signerIp ?? null,
          details: reason,
          digest: env.documentSha256,
        },
      ];

      await tx.signEnvelope.update({
        where: { id: env.id },
        data: {
          status: "DECLINED",
          auditTrailJson: nextTrail as unknown as Prisma.InputJsonValue,
        },
      });

      await recordEditLog(
        {
          organizationId: env.organizationId,
          entityType: "SignEnvelope",
          entityId: env.id,
          action: "REJECT",
          previousJson: { status: env.status },
          nextJson: { status: "DECLINED", declinedBy: recipient.name, reason },
          reason: `Recipient ${recipient.name} declined envelope ${env.envelopeNumber}`,
          actorId,
        },
        tx
      );

      return { status: "DECLINED", recipientStatus: "DECLINED", envelopeNumber: env.envelopeNumber };
    }

    // SIGNED flow
    if (!params.consentAccepted) {
      throw new Error(
        "Explicit electronic signature consent under IT Act Sec 3A / ESIGN is required before signing."
      );
    }
    const sigText = params.signatureText?.trim();
    if (!sigText || sigText.length < 2) {
      throw new Error("Please enter your full signature name.");
    }

    const signatureHash = crypto
      .createHash("sha256")
      .update(`${env.documentSha256}|${recipient.id}|${sigText}|${nowIso}`)
      .digest("hex");

    // Atomic CAS prevents concurrent double-signing by the same recipient token
    const signedClaim = await tx.signRecipient.updateMany({
      where: { id: recipient.id, status: "PENDING" },
      data: {
        status: "SIGNED",
        signedAt: now,
        signerIp: params.signerIp ?? null,
        signatureDataJson: {
          typedSignature: sigText,
          style: params.signatureStyle ?? "SERIF",
          consentAccepted: true,
          consentText: ELECTRONIC_SIGNATURE_DISCLOSURE,
          signatureHash,
          signedAt: nowIso,
        } as Prisma.InputJsonValue,
      },
    });
    if (signedClaim.count === 0) {
      throw new Error("Recipient has already acted on this envelope.");
    }

    // Fresh post-CAS count prevents concurrent parallel signers from sticking in IN_PROGRESS
    const remainingUnsigned =
      typeof tx.signRecipient.count === "function"
        ? await tx.signRecipient.count({
            where: {
              envelopeId: env.id,
              role: { not: "CC" },
              status: { not: "SIGNED" },
            },
          })
        : env.recipients.filter(
            (r) => r.role !== "CC" && r.id !== recipient.id && r.status !== "SIGNED"
          ).length;
    const allActionableSigned = remainingUnsigned === 0;

    const nextEnvStatus = allActionableSigned ? "COMPLETED" : "IN_PROGRESS";
    const nextTrail: SignAuditEvent[] = [
      ...prevTrail,
      {
        event: "SIGNED",
        timestamp: nowIso,
        actor: `${recipient.name} <${maskEmailForPublic(recipient.email)}>`,
        signerIp: params.signerIp ?? null,
        details: `Signed electronically ("${sigText}")`,
        digest: signatureHash,
      },
    ];
    if (allActionableSigned) {
      nextTrail.push({
        event: "COMPLETED",
        timestamp: nowIso,
        actor: "PrimeCore Sign Seal",
        details: "All required signers completed; envelope sealed.",
        digest: env.documentSha256,
      });
    }

    await tx.signEnvelope.update({
      where: { id: env.id },
      data: {
        status: nextEnvStatus,
        completedAt: allActionableSigned ? now : null,
        auditTrailJson: nextTrail as unknown as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: env.organizationId,
        entityType: "SignEnvelope",
        entityId: env.id,
        action: allActionableSigned ? "POST" : "UPDATE",
        previousJson: { status: env.status },
        nextJson: {
          status: nextEnvStatus,
          signedBy: recipient.name,
          signatureHash,
        },
        reason: `Recipient ${recipient.name} signed envelope ${env.envelopeNumber}`,
        actorId,
      },
      tx
    );

    return {
      status: nextEnvStatus,
      recipientStatus: "SIGNED",
      envelopeNumber: env.envelopeNumber,
      signatureHash,
    };
  });
}

// ============================================================================
// 4. CA PRACTICE HUB SERVICE (STRICT OrganizationMembership SCOPING)
// ============================================================================

async function assertUserMemberOfOrgs(
  tx: Prisma.TransactionClient,
  userId: string,
  orgIds: string[]
) {
  const uniqueIds = Array.from(new Set(orgIds));
  const memberships = await tx.organizationMembership.findMany({
    where: {
      userId,
      organizationId: { in: uniqueIds },
    },
    select: { organizationId: true, role: true },
  });
  if (memberships.length !== uniqueIds.length) {
    throw new TenantOwnershipError(
      "Access denied: active OrganizationMembership is required for both the CA firm and client organization."
    );
  }
  return memberships;
}

export async function listPracticeHub(params: {
  userId: string;
  firmOrganizationId: string;
}) {
  const memberships = await prisma.organizationMembership.findMany({
    where: { userId: params.userId },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          gstin: true,
          activeTaxRegime: true,
          baseCurrencyCode: true,
          status: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const allowedOrgIds = memberships.map((m) => m.organizationId);
  if (!allowedOrgIds.includes(params.firmOrganizationId)) {
    throw new TenantOwnershipError(
      "Access denied: user does not hold an active membership in the active firm organization."
    );
  }

  const tasks = await prisma.practiceComplianceTask.findMany({
    where: {
      organizationId: params.firmOrganizationId,
      clientOrganizationId: { in: allowedOrgIds },
    },
    include: {
      clientOrganization: {
        select: { id: true, name: true, gstin: true, activeTaxRegime: true, status: true },
      },
      billedInvoice: {
        select: { id: true, invoiceNumber: true, grandTotal: true, status: true },
      },
    },
    orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
  });

  return {
    clientOrganizations: memberships.map((m) => ({
      ...m.organization,
      memberRole: m.role,
    })),
    tasks,
  };
}

export async function createPracticeComplianceTask(params: {
  firmOrganizationId: string;
  clientOrganizationId: string;
  filingType: PracticeFilingType;
  periodCode: string;
  dueDate: string;
  status?: "PENDING" | "IN_PROGRESS" | "UNDER_REVIEW" | "FILED" | "BILLED";
  notes?: string | null;
  workpaperChecklist?: Array<{ label: string; done: boolean }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const firmOrg = await tx.organization.findUniqueOrThrow({
      where: { id: params.firmOrganizationId },
      select: { id: true, status: true },
    });
    assertActiveOrganizationForMutation(firmOrg.status, "Practice compliance task creation");

    await assertUserMemberOfOrgs(tx, params.actorId, [
      params.firmOrganizationId,
      params.clientOrganizationId,
    ]);

    const task = await tx.practiceComplianceTask.create({
      data: {
        organizationId: params.firmOrganizationId,
        clientOrganizationId: params.clientOrganizationId,
        filingType: params.filingType,
        periodCode: params.periodCode.trim(),
        dueDate: new Date(params.dueDate),
        assigneeUserId: params.actorId,
        status: params.status ?? "PENDING",
        notes: params.notes?.trim() || null,
        workpaperJson: params.workpaperChecklist
          ? ({ checklist: params.workpaperChecklist } as Prisma.InputJsonValue)
          : undefined,
      },
      include: {
        clientOrganization: { select: { id: true, name: true, gstin: true } },
        billedInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true, status: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.firmOrganizationId,
        entityType: "PracticeComplianceTask",
        entityId: task.id,
        action: "CREATE",
        nextJson: {
          clientOrganizationId: task.clientOrganizationId,
          filingType: task.filingType,
          periodCode: task.periodCode,
          dueDate: params.dueDate,
          status: task.status,
        },
        reason: `Created ${task.filingType} (${task.periodCode}) compliance task for ${task.clientOrganization.name}`,
        actorId: params.actorId,
      },
      tx
    );

    return task;
  });
}

export async function updatePracticeComplianceTask(params: {
  firmOrganizationId: string;
  taskId: string;
  status?: "PENDING" | "IN_PROGRESS" | "UNDER_REVIEW" | "FILED" | "BILLED";
  notes?: string | null;
  workpaperChecklist?: Array<{ label: string; done: boolean }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const firmOrg = await tx.organization.findUniqueOrThrow({
      where: { id: params.firmOrganizationId },
      select: { id: true, status: true },
    });
    assertActiveOrganizationForMutation(firmOrg.status, "Practice compliance task update");

    const task = await tx.practiceComplianceTask.findFirst({
      where: { id: params.taskId, organizationId: params.firmOrganizationId },
    });
    if (!task) {
      throw new TenantOwnershipError(
        "Practice compliance task does not belong to the active firm organization."
      );
    }

    await assertUserMemberOfOrgs(tx, params.actorId, [
      params.firmOrganizationId,
      task.clientOrganizationId,
    ]);

    const updated = await tx.practiceComplianceTask.update({
      where: { id: task.id },
      data: {
        ...(params.status ? { status: params.status } : {}),
        ...(params.notes !== undefined ? { notes: params.notes?.trim() || null } : {}),
        ...(params.workpaperChecklist
          ? { workpaperJson: { checklist: params.workpaperChecklist } as Prisma.InputJsonValue }
          : {}),
      },
      include: {
        clientOrganization: { select: { id: true, name: true, gstin: true } },
        billedInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true, status: true } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.firmOrganizationId,
        entityType: "PracticeComplianceTask",
        entityId: task.id,
        action: "UPDATE",
        previousJson: { status: task.status },
        nextJson: { status: updated.status },
        reason: `Updated practice task ${task.filingType} (${task.periodCode}) to ${updated.status}`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}

export async function billPracticeComplianceTask(params: {
  firmOrganizationId: string;
  taskId: string;
  feeAmount: string;
  sacCode: "998221" | "998222";
  taxRatePct?: string;
  invoiceDate?: string;
  description?: string;
  actorId: string;
}) {
  const fee = roundMoney(params.feeAmount, 2);
  if (fee.lte(0)) {
    throw new Error("Professional fee amount must be greater than zero.");
  }

  return prisma.$transaction(
    async (tx) => {
      const firmOrg = await tx.organization.findUniqueOrThrow({
        where: { id: params.firmOrganizationId },
        select: { id: true, status: true, baseCurrencyCode: true, activeTaxRegime: true },
      });
      assertActiveOrganizationForMutation(firmOrg.status, "Client fee invoice generation");

      const task = await tx.practiceComplianceTask.findFirst({
        where: { id: params.taskId, organizationId: params.firmOrganizationId },
        include: {
          clientOrganization: {
            select: { id: true, name: true, gstin: true, baseCurrencyCode: true },
          },
        },
      });
      if (!task) {
        throw new TenantOwnershipError(
          "Practice compliance task does not belong to the active firm organization."
        );
      }

      await assertUserMemberOfOrgs(tx, params.actorId, [
        params.firmOrganizationId,
        task.clientOrganizationId,
      ]);

      if (task.billedInvoiceId) {
        throw new Error("This compliance task has already been billed to a client invoice.");
      }

      // Find or create client Party inside the CA firm's books
      let clientParty = await tx.party.findFirst({
        where: {
          organizationId: params.firmOrganizationId,
          OR: [
            ...(task.clientOrganization.gstin
              ? [{ taxId: task.clientOrganization.gstin }]
              : []),
            { name: { equals: task.clientOrganization.name, mode: "insensitive" } },
          ],
        },
      });

      if (!clientParty) {
        const code = `CLI-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        clientParty = await tx.party.create({
          data: {
            organizationId: params.firmOrganizationId,
            code,
            name: task.clientOrganization.name,
            partyType: "CUSTOMER",
            currencyCode: firmOrg.baseCurrencyCode,
            taxId: task.clientOrganization.gstin ?? null,
            paymentTermsDays: 15,
          },
        });
      }

      const [arAccId, revAccId, outTaxAccId] = await Promise.all([
        resolveLedgerAccountId(tx, params.firmOrganizationId, "1100"),
        resolveLedgerAccountId(tx, params.firmOrganizationId, "4000"),
        resolveLedgerAccountId(tx, params.firmOrganizationId, "2100"),
      ]);

      const defaultTaxRate =
        params.taxRatePct ?? (firmOrg.activeTaxRegime === "INDIA_GST" ? "18" : "0");
      const sacLabel =
        params.sacCode === "998221"
          ? "Accounting & Bookkeeping Services"
          : "Tax Consultancy & Statutory Filing Services";
      const invDateStr = params.invoiceDate ?? new Date().toISOString().slice(0, 10);

      const invoice = await createAndPostSalesInvoice(
        {
          organizationId: params.firmOrganizationId,
          customerId: clientParty.id,
          invoiceDate: invDateStr,
          currencyCode: firmOrg.baseCurrencyCode,
          exchangeRate: "1",
          receivableAccountId: arAccId,
          revenueAccountId: revAccId,
          outputTaxAccountId: outTaxAccId,
          lines: [
            {
              itemCode: `SAC-${params.sacCode}`,
              description:
                params.description?.trim() ||
                `${sacLabel} — ${task.filingType} (${task.periodCode}) for ${task.clientOrganization.name}`,
              hsnSacCode: params.sacCode,
              quantity: "1",
              unitPrice: fee.toFixed(2),
              taxRatePct: defaultTaxRate,
            },
          ],
          actorId: params.actorId,
        },
        tx
      );

      // Atomic CAS prevents concurrent double-billing of the same compliance task
      const nextStatus = task.status === "FILED" ? "FILED" : "BILLED";
      const billedClaim = await tx.practiceComplianceTask.updateMany({
        where: {
          id: task.id,
          organizationId: params.firmOrganizationId,
          billedInvoiceId: null,
        },
        data: {
          billedInvoiceId: invoice.id,
          status: nextStatus,
        },
      });
      if (billedClaim.count === 0) {
        throw new Error("This compliance task has already been billed to a client invoice.");
      }

      const updatedTask = await tx.practiceComplianceTask.findUnique({
        where: { id: task.id },
        include: {
          clientOrganization: { select: { id: true, name: true, gstin: true } },
          billedInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true, status: true } },
        },
      });

      await recordEditLog(
        {
          organizationId: params.firmOrganizationId,
          entityType: "PracticeComplianceTask",
          entityId: task.id,
          action: "POST",
          nextJson: {
            billedInvoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            sacCode: params.sacCode,
            feeAmount: fee.toFixed(2),
          },
          reason: `Billed client compliance task ${task.filingType} (${task.periodCode}) via ${invoice.invoiceNumber} (SAC ${params.sacCode})`,
          actorId: params.actorId,
        },
        tx
      );

      return { task: updatedTask, invoice };
    },
    { maxWait: 10000, timeout: 30000 }
  );
}

// ============================================================================
// 5. SPEND CONTROL OVERVIEW (AGGREGATED VIA decimal.js)
// ============================================================================

export async function getSpendOverview(organizationId: string) {
  const [budgets, cards, claims, trips, vendorBills, claimTaxVoucherLines] = await Promise.all([
    prisma.budget.findMany({
      where: { organizationId, isActive: true },
      include: {
        fiscalYear: true,
        lines: {
          include: {
            account: {
              select: {
                id: true,
                code: true,
                name: true,
                group: { select: { nature: true } },
              },
            },
            costCentre: { select: { name: true } },
          },
        },
      },
      orderBy: [{ fiscalYear: { startDate: "desc" } }, { createdAt: "desc" }],
    }),
    prisma.corporateCard.findMany({
      where: { organizationId },
      include: { transactions: { orderBy: { txnDate: "desc" } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.expenseClaim.findMany({
      where: { organizationId },
      include: {
        claimant: { select: { fullName: true } },
        lines: { include: { category: { select: { name: true, code: true } } } },
      },
      orderBy: { claimDate: "desc" },
    }),
    prisma.travelTrip.findMany({
      where: { organizationId },
      orderBy: { startDate: "desc" },
    }),
    prisma.vendorBill.findMany({
      where: { organizationId, status: { not: "CANCELLED" } },
      include: { vendor: { select: { name: true, msmeUdyamNumber: true } } },
      orderBy: { dueDate: "asc" },
    }),
    prisma.voucherLine.findMany({
      where: {
        voucher: {
          organizationId,
          status: "POSTED",
          sourceEntityType: "ExpenseClaim",
        },
        account: { code: { in: ["1200", "1201", "1202", "1203", "6400"] } },
      },
      include: { account: { select: { code: true } } },
    }),
  ]);

  // Budget vs Actual calculation via decimal.js across all active budgets of the active/latest FY
  let totalBudgeted = d(0);
  let totalBudgetActual = d(0);
  const budgetRows: Array<{
    budgetName: string;
    accountCode: string;
    accountName: string;
    costCentre: string;
    budgeted: string;
    actual: string;
    variance: string;
    utilizationPct: string;
  }> = [];

  const targetFyId = budgets[0]?.fiscalYearId;
  const activeFyBudgets = targetFyId
    ? budgets.filter((b) => b.fiscalYearId === targetFyId && b.lines.length > 0)
    : [];

  if (activeFyBudgets.length > 0) {
    const fy = activeFyBudgets[0].fiscalYear;
    const allLines = activeFyBudgets.flatMap((b) =>
      b.lines.map((l) => ({ ...l, budgetName: b.name }))
    );
    const accountIds = Array.from(new Set(allLines.map((l) => l.accountId)));
    const postedLines = await prisma.voucherLine.findMany({
      where: {
        accountId: { in: accountIds },
        voucher: {
          organizationId,
          status: "POSTED",
          postingDate: {
            gte: fy.startDate,
            lte: fy.endDate,
          },
        },
      },
      select: {
        accountId: true,
        costCentreId: true,
        baseDebit: true,
        baseCredit: true,
      },
    });

    const groupedBudget = new Map<
      string,
      {
        budgetName: string;
        accountId: string;
        accountCode: string;
        accountName: string;
        nature: string;
        costCentreId: string | null;
        costCentre: string;
        budgeted: ReturnType<typeof d>;
      }
    >();
    for (const bl of allLines) {
      const key = `${bl.budgetName}:${bl.accountId}:${bl.costCentreId ?? "ALL"}`;
      const cur = groupedBudget.get(key) ?? {
        budgetName: bl.budgetName,
        accountId: bl.accountId,
        accountCode: bl.account.code,
        accountName: bl.account.name,
        nature: bl.account.group?.nature ?? "EXPENSE",
        costCentreId: bl.costCentreId,
        costCentre: bl.costCentre?.name ?? "All",
        budgeted: d(0),
      };
      cur.budgeted = cur.budgeted.plus(d(bl.budgetedAmount.toString()));
      groupedBudget.set(key, cur);
    }

    for (const entry of groupedBudget.values()) {
      const matching = postedLines.filter(
        (vl) =>
          vl.accountId === entry.accountId &&
          (entry.costCentreId ? vl.costCentreId === entry.costCentreId : true)
      );
      const debitMinusCredit = matching.reduce(
        (acc, vl) => acc.plus(d(vl.baseDebit.toString())).minus(d(vl.baseCredit.toString())),
        d(0)
      );
      const isCreditNormal =
        entry.nature === "INCOME" || entry.nature === "LIABILITY" || entry.nature === "EQUITY";
      const actualSigned = roundMoney(
        isCreditNormal ? debitMinusCredit.negated() : debitMinusCredit,
        2
      );
      const budgeted = roundMoney(entry.budgeted, 2);
      const variance = roundMoney(budgeted.minus(actualSigned), 2);
      const utilPct = budgeted.gt(0)
        ? roundMoney(divMoney(actualSigned.times(100), budgeted, 4), 2)
        : d(0);

      totalBudgeted = totalBudgeted.plus(budgeted);
      totalBudgetActual = totalBudgetActual.plus(actualSigned);

      budgetRows.push({
        budgetName: entry.budgetName,
        accountCode: entry.accountCode,
        accountName: entry.accountName,
        costCentre: entry.costCentre,
        budgeted: budgeted.toFixed(2),
        actual: actualSigned.toFixed(2),
        variance: variance.toFixed(2),
        utilizationPct: utilPct.toFixed(2),
      });
    }
  }

  // Corporate Cards utilization
  let totalCardLimit = d(0);
  let totalCardSpend = d(0);
  let unmatchedCardTxns = 0;
  const cardSummaries = cards.map((c) => {
    const limit = roundMoney(c.monthlyLimit.toString(), 2);
    const spend = roundMoney(sumMoney(c.transactions.map((t) => t.amount.toString())), 2);
    const unmatched = c.transactions.filter((t) => !t.isMatched).length;
    totalCardLimit = totalCardLimit.plus(limit);
    totalCardSpend = totalCardSpend.plus(spend);
    unmatchedCardTxns += unmatched;
    const util = limit.gt(0) ? roundMoney(divMoney(spend.times(100), limit, 4), 2) : d(0);
    return {
      id: c.id,
      cardLabel: c.cardLabel,
      last4: c.last4,
      holderName: c.holderName,
      monthlyLimit: limit.toFixed(2),
      spent: spend.toFixed(2),
      utilizationPct: util.toFixed(2),
      unmatchedCount: unmatched,
    };
  });

  // Expense Claims & Sec 17(5) Blocked vs Eligible ITC split (net of credit reversals)
  const totalExpenseClaims = roundMoney(sumMoney(claims.map((c) => c.totalAmount.toString())), 2);
  let eligibleItcTotal = d(0);
  let blockedItc175Total = d(0);
  for (const vl of claimTaxVoucherLines) {
    const netAmt = d(vl.baseDebit.toString()).minus(d(vl.baseCredit?.toString() ?? "0"));
    if (vl.account.code === "6400") {
      blockedItc175Total = blockedItc175Total.plus(netAmt);
    } else {
      eligibleItcTotal = eligibleItcTotal.plus(netAmt);
    }
  }

  // Trips
  const totalTripBudget = roundMoney(sumMoney(trips.map((t) => t.estimatedBudget.toString())), 2);

  // Vendor Bills (base-currency converted balanceDue * exchangeRate)
  const nowMs = Date.now();
  let totalVendorBilled = d(0);
  let openApBalance = d(0);
  let overdueApBalance = d(0);
  let msmeAtRiskCount = 0;

  for (const bill of vendorBills) {
    const rate = d(bill.exchangeRate.toString());
    const grandBase = roundMoney(mulMoney(bill.grandTotal.toString(), rate, 4), 2);
    const balBase = roundMoney(mulMoney(bill.balanceDue.toString(), rate, 4), 2);
    totalVendorBilled = totalVendorBilled.plus(grandBase);
    if (balBase.gt(0)) {
      openApBalance = openApBalance.plus(balBase);
      if (bill.dueDate.getTime() < nowMs) {
        overdueApBalance = overdueApBalance.plus(balBase);
      }
      if (bill.vendor.msmeUdyamNumber) {
        const ageDays = Math.floor((nowMs - bill.billDate.getTime()) / (1000 * 60 * 60 * 24));
        if (ageDays >= 30) msmeAtRiskCount += 1;
      }
    }
  }

  const budgetUtilizationPct = totalBudgeted.gt(0)
    ? roundMoney(divMoney(totalBudgetActual.times(100), totalBudgeted, 4), 2)
    : d(0);
  const cardUtilizationPct = totalCardLimit.gt(0)
    ? roundMoney(divMoney(totalCardSpend.times(100), totalCardLimit, 4), 2)
    : d(0);

  return {
    kpis: {
      totalBudgeted: roundMoney(totalBudgeted, 2).toFixed(2),
      totalBudgetActual: roundMoney(totalBudgetActual, 2).toFixed(2),
      budgetVariance: roundMoney(totalBudgeted.minus(totalBudgetActual), 2).toFixed(2),
      budgetUtilizationPct: budgetUtilizationPct.toFixed(2),
      totalCardLimit: roundMoney(totalCardLimit, 2).toFixed(2),
      totalCardSpend: roundMoney(totalCardSpend, 2).toFixed(2),
      cardUtilizationPct: cardUtilizationPct.toFixed(2),
      unmatchedCardTxns,
      totalExpenseClaims: totalExpenseClaims.toFixed(2),
      expenseClaimCount: claims.length,
      eligibleItcTotal: roundMoney(eligibleItcTotal, 2).toFixed(2),
      blockedItc175Total: roundMoney(blockedItc175Total, 2).toFixed(2),
      totalTripBudget: totalTripBudget.toFixed(2),
      tripCount: trips.length,
      totalVendorBilled: roundMoney(totalVendorBilled, 2).toFixed(2),
      openApBalance: roundMoney(openApBalance, 2).toFixed(2),
      overdueApBalance: roundMoney(overdueApBalance, 2).toFixed(2),
      msmeAtRiskCount,
    },
    budgetRows,
    cardSummaries,
    recentClaims: claims.slice(0, 15).map((c) => ({
      id: c.id,
      claimNumber: c.claimNumber,
      claimDate: c.claimDate.toISOString(),
      claimant: c.claimant.fullName,
      totalAmount: roundMoney(c.totalAmount.toString(), 2).toFixed(2),
      status: c.status,
    })),
    recentTrips: trips.slice(0, 15).map((t) => ({
      id: t.id,
      tripNumber: t.tripNumber,
      employeeName: t.employeeName,
      destination: t.destination,
      estimatedBudget: roundMoney(t.estimatedBudget.toString(), 2).toFixed(2),
      status: t.status,
    })),
    upcomingPayables: vendorBills
      .filter((b) => d(b.balanceDue.toString()).gt(0))
      .slice(0, 15)
      .map((b) => ({
        id: b.id,
        billNumber: b.billNumber,
        vendorName: b.vendor.name,
        isMsme: Boolean(b.vendor.msmeUdyamNumber),
        dueDate: b.dueDate.toISOString(),
        balanceDueBase: roundMoney(
          mulMoney(b.balanceDue.toString(), b.exchangeRate.toString(), 4),
          2
        ).toFixed(2),
        status: b.status,
      })),
  };
}
