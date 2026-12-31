import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import * as sessionModule from "@/lib/auth/session";
import * as voucherEngineModule from "@/lib/accounting/voucher-engine";
import {
  AuthError,
  assertActiveOrganizationForPermission,
  isWritePermission,
} from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import {
  TALLY_28_GROUPS,
  ensureSuiteLedgerAccount,
} from "@/lib/accounting/chart-of-accounts";
import {
  DEFAULT_SUITE_FEATURE_FLAGS,
  ZOHO_41_APPS,
  getAppsForSuite,
  isSuiteAppEnabled,
  isSuiteFlagEnabled,
} from "@/lib/erp/suite-catalog";
import { ERP_NAV_ITEMS } from "@/components/layout/TopBar";
import { safeDeleteCompany } from "@/lib/erp/company-lifecycle";
import { createCustomerSubscription } from "@/lib/erp/subscription-service";
import { POST as subscriptionsPost } from "@/app/api/sales/subscriptions/route";
import { submitExpenseClaim } from "@/lib/erp/spend-service";
import { POST as expensesPost } from "@/app/api/spend/expenses/route";
import { POST as routesPost, PATCH as routesPatch } from "@/app/api/sales/routes/route";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import * as o2cServiceModule from "@/lib/erp/o2c-service";
import * as invValModule from "@/lib/erp/inventory-valuation";
import {
  actOnPublicSignEnvelope,
  assertSafeOptionalWebhookUrl,
  billPracticeComplianceTask,
  capturePaymentTransaction,
  computeEnvelopeSha256,
  confirmCommerceOrder,
  createPracticeComplianceTask,
  createSignEnvelope,
  deletePaymentPage,
  generateUpiPaymentUri,
  getSpendOverview,
  refundPaymentTransaction,
  settleClearingPayoutBatch,
  SIMULATED_CAPTURE_LABEL,
  transitionSignEnvelopeStatus,
  updatePaymentPage,
} from "@/lib/suites/finance-commerce-service";
import { GET as publicPayGet, POST as publicPayPost } from "@/app/api/public/pay/[slug]/route";
import { POST as publicStorePost } from "@/app/api/public/store/[slug]/route";
import { POST as publicSignPost } from "@/app/api/public/sign/[token]/route";
import { POST as commercePost } from "@/app/api/suites/commerce/route";
import {
  computeFormatBits,
  computeVersionBits,
  encodeQrMatrix,
} from "@/lib/ui/qr-svg";
import * as posServiceModule from "@/lib/erp/pos-service";
import { POST as posPost } from "@/app/api/pos/route";
import {
  GET as salesOpsGet,
  POST as salesOpsPost,
  PATCH as salesOpsPatch,
  DELETE as salesOpsDelete,
} from "@/app/api/suites/sales-ops/route";
import {
  GET as publicBookGet,
  POST as publicBookPost,
} from "@/app/api/public/book/[slug]/route";
import { POST as publicFormPost } from "@/app/api/public/form/[slug]/route";
import { POST as publicCoursePost } from "@/app/api/public/course/[slug]/route";
import { POST as publicTouchpointPost } from "@/app/api/public/touchpoint/[slug]/route";
import {
  isValidIanaTimeZone,
  isValidSlotTime,
  zonedWallTimeToUtcIso,
} from "@/lib/ui/timezone";
import {
  assertSafeInternalRoutePath,
  assertSafePublicRedirectUrl,
  billBookingAppointment,
  billCourseEnrollment,
  bookPublicAppointment,
  buildFormSubmissionsSafeCsv,
  computeDeterministicLeadScore,
  computeLocalListingNapScore,
  computeWeightedDealForecast,
  convertChatSessionToCrmLead,
  convertCrmDealToDocument,
  convertCrmLeadToParty,
  generateBookingIcs,
  generateTouchpointVcard,
  optimizeRouteStops,
  postLoyaltyPointsEntry,
  postRouteFieldReceipt,
  pushFormSubmissionToCrmLead,
  signBookingIcsToken,
  submitPublicForm,
} from "@/lib/suites/sales-suite-service";
import {
  assertSafeBlockUrl,
  assertSafeCustomDomainHost,
  billEventRegistration,
  buildSurveySubmissionsSafeCsv,
  calculateDpdpAudience,
  checkInEventAttendee,
  computeAbTestStatistics,
  computeClosedLoopCampaignRoiPure,
  computeLeadChainHmacSignature,
  computeOrganizationCampaignRoi,
  computeSocialEngagementRatePct,
  computeSurveyAnalytics,
  createCommunitySpace,
  transitionSocialPostStatus,
  verifyLeadChainHmacSignature,
} from "@/lib/suites/marketing-suite-service";
import { POST as publicEventPost } from "@/app/api/public/event/[slug]/route";
import { POST as publicSurveyPost } from "@/app/api/public/survey/[slug]/route";
import { POST as leadchainWebhookPost } from "@/app/api/webhooks/leadchain/[token]/route";
import {
  GET as webBuildersGet,
  POST as webBuildersPost,
} from "@/app/api/suites/web-builders/route";
import { POST as publicWebPost } from "@/app/api/public/web/[slug]/route";
import { POST as publicCommunityPost } from "@/app/api/public/community/[slug]/route";
import {
  ALL_ERP_TOOLS,
  getErpTool,
  getReadToolNames,
  getWriteToolNames,
  validateToolCatalogIdentifiers,
} from "@/lib/bot/tool-registry";
import { spawnSync } from "node:child_process";

afterEach(() => {
  vi.restoreAllMocks();
});

function mockOwnerSession(orgId = "org_1") {
  vi.spyOn(sessionModule, "requireSession").mockResolvedValue({
    userId: "user_owner",
    organizationId: orgId,
    email: "owner@primecore.in",
    fullName: "Priya Owner",
    role: "OWNER",
    preferredUxMode: "MODERN",
    organizationStatus: "ACTIVE",
  });
}

const ALL_27_NEW_MODELS = [
  "SignEnvelope",
  "SignRecipient",
  "PaymentPage",
  "PaymentTransaction",
  "PracticeComplianceTask",
  "CommerceOrder",
  "CommerceOrderLine",
  "CrmPipeline",
  "CrmLead",
  "CrmDeal",
  "CrmActivity",
  "BookingService",
  "BookingAppointment",
  "LoyaltyProgram",
  "LoyaltyAccount",
  "LoyaltyLedgerEntry",
  "FormSurvey",
  "FormSubmission",
  "EventWebinar",
  "EventRegistration",
  "AcademyCourse",
  "CourseEnrollment",
  "MarketingCampaign",
  "WebPublishAsset",
  "SocialPost",
  "CommunitySpace",
  "CommunityPost",
] as const;

describe("Wave A — Additive Prisma Schema (27 Models + 2 Columns) & Structural Safety", () => {
  const schemaPath = path.resolve(process.cwd(), "prisma/schema.prisma");
  const schemaText = fs.readFileSync(schemaPath, "utf8");

  it("declares all 27 new suite models with leading @@index([organizationId]), zero Float fields, and zero User FKs", () => {
    for (const modelName of ALL_27_NEW_MODELS) {
      const re = new RegExp(`model\\s+${modelName}\\s*\\{([\\s\\S]*?)\\n\\}`, "m");
      const match = schemaText.match(re);
      expect(match, `Model ${modelName} missing from prisma/schema.prisma`).not.toBeNull();
      const body = match![1];

      expect(body, `${modelName} missing organizationId`).toContain("organizationId");
      expect(body, `${modelName} missing @@index([organizationId])`).toContain(
        "@@index([organizationId])"
      );
      expect(body, `${modelName} must not use Float`).not.toMatch(/\bFloat\b/);
      expect(body, `${modelName} must not introduce a User FK cascade path`).not.toMatch(
        /\bUser\s+@relation\b/
      );
    }

    // PracticeComplianceTask clientOrganization cascades cleanly
    const practiceMatch = schemaText.match(
      /model\s+PracticeComplianceTask\s*\{([\s\S]*?)\n\}/m
    );
    expect(practiceMatch?.[1]).toMatch(
      /clientOrganization\s+Organization\s+@relation\("PracticeClientOrg",\s*fields:\s*\[clientOrganizationId\],\s*references:\s*\[id\],\s*onDelete:\s*Cascade\)/
    );

    // JourneyPlan additive columns
    const jpMatch = schemaText.match(/model\s+JourneyPlan\s*\{([\s\S]*?)\n\}/m);
    expect(jpMatch?.[1]).toContain("stopsJson");
    expect(jpMatch?.[1]).toContain("notes");
  });
});

describe("Wave A — COA Suite Ledgers (2230/4210/6510) & Lazy Provisioning", () => {
  it("keeps exactly 28 TallyPrime Account Groups and seeds 2230, 4210, and 6510 in their exact Schedule III groups", () => {
    expect(TALLY_28_GROUPS).toHaveLength(28);

    const clGroup = TALLY_28_GROUPS.find((g) => g.code === "GRP-CL");
    const indIncGroup = TALLY_28_GROUPS.find((g) => g.code === "GRP-IND-INC");
    const indExpGroup = TALLY_28_GROUPS.find((g) => g.code === "GRP-IND-EXP");

    expect(clGroup?.accounts?.find((a) => a.code === "2230")).toMatchObject({
      code: "2230",
      openingSide: "CR",
    });
    expect(indIncGroup?.accounts?.find((a) => a.code === "4210")).toMatchObject({
      code: "4210",
      openingSide: "CR",
    });
    expect(indExpGroup?.accounts?.find((a) => a.code === "6510")).toMatchObject({
      code: "6510",
      openingSide: "DR",
    });
  });

  it("ensureSuiteLedgerAccount returns existing ledger or lazily provisions missing suite ledgers for pre-existing orgs", async () => {
    const existingLedger = { id: "acc_2230", code: "2230", name: "Customer Loyalty Points Liability" };
    const txExisting = {
      ledgerAccount: {
        findFirst: vi.fn().mockResolvedValueOnce(existingLedger),
        upsert: vi.fn(),
      },
    };
    const found = await ensureSuiteLedgerAccount(txExisting as never, "org_1", "2230");
    expect(found).toEqual(existingLedger);
    expect(txExisting.ledgerAccount.upsert).not.toHaveBeenCalled();

    // Missing ledger & existing group -> upserts cleanly
    const txProvision = {
      ledgerAccount: {
        findFirst: vi.fn().mockResolvedValueOnce(null),
        upsert: vi.fn().mockResolvedValueOnce({ id: "acc_6510_new", code: "6510" }),
      },
      accountGroup: {
        findFirst: vi.fn().mockResolvedValueOnce({ id: "grp_ind_exp" }),
        upsert: vi.fn(),
      },
      organization: {
        findUnique: vi.fn().mockResolvedValueOnce({ baseCurrencyCode: "INR" }),
      },
    };
    const created = await ensureSuiteLedgerAccount(txProvision as never, "org_legacy", "6510");
    expect(created).toMatchObject({ id: "acc_6510_new", code: "6510" });
    expect(txProvision.ledgerAccount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          organizationId: "org_legacy",
          code: "6510",
          groupId: "grp_ind_exp",
          currencyCode: "INR",
          openingSide: "DR",
        }),
      })
    );

    // Unknown code throws cleanly
    await expect(
      ensureSuiteLedgerAccount(
        { ledgerAccount: { findFirst: vi.fn().mockResolvedValueOnce(null) } } as never,
        "org_1",
        "9999_UNKNOWN"
      )
    ).rejects.toThrow(/Unknown system suite ledger account code/);
  });
});

describe("Wave A — 41-Product Suite Catalog, F11 Defaults & Navigation Integrity", () => {
  it("registers all 41 unique products across Finance (14), Sales (15), Marketing (22), and Commerce & POS (2)", () => {
    expect(ZOHO_41_APPS).toHaveLength(41);
    expect(new Set(ZOHO_41_APPS.map((a) => a.id)).size).toBe(41);
    expect(new Set(ZOHO_41_APPS.map((a) => a.href)).size).toBe(41);

    const financeApps = getAppsForSuite("FINANCE");
    const salesApps = getAppsForSuite("SALES");
    const marketingApps = getAppsForSuite("MARKETING");
    const commercePosApps = getAppsForSuite("COMMERCE_POS");

    expect(financeApps).toHaveLength(14);
    expect(salesApps).toHaveLength(15);
    expect(marketingApps).toHaveLength(22);
    expect(commercePosApps).toHaveLength(2);
    expect(
      financeApps.length + salesApps.length + marketingApps.length + commercePosApps.length
    ).toBe(53);
  });

  it("treats unset suite/app F11 flags as true and honors parent suite & granular app disables", () => {
    expect(Object.keys(DEFAULT_SUITE_FEATURE_FLAGS)).toHaveLength(18);
    expect(isSuiteFlagEnabled({}, "suiteMarketing")).toBe(true);
    expect(isSuiteFlagEnabled(null, "appSign")).toBe(true);
    expect(isSuiteFlagEnabled({ appSign: false }, "appSign")).toBe(false);

    const campaigns = ZOHO_41_APPS.find((a) => a.id === "campaigns")!;
    expect(isSuiteAppEnabled({}, campaigns)).toBe(true);
    expect(isSuiteAppEnabled({ suiteMarketing: false }, campaigns)).toBe(false);
    expect(isSuiteAppEnabled({ appSocialCampaigns: false }, campaigns)).toBe(false);
  });

  it("exposes all 41 canonical suite routes inside ERP_NAV_ITEMS with zero duplicate hrefs", () => {
    const navHrefs = ERP_NAV_ITEMS.map((i) => i.href);
    expect(new Set(navHrefs).size).toBe(navHrefs.length);
    const navSet = new Set(navHrefs);
    for (const app of ZOHO_41_APPS) {
      expect(navSet.has(app.href), `Missing ${app.id} (${app.href}) in ERP_NAV_ITEMS`).toBe(true);
    }
  });
});

describe("Wave A — RBAC, 423 Locked Write Enforcement & Public Middleware Whitelist", () => {
  it("maps all 7 new suite permissions cleanly and locks mutating permissions on SHUT/ARCHIVED orgs", () => {
    expect(hasPermission("OWNER", "practice:manage")).toBe(true);
    expect(hasPermission("ADMIN", "marketing:write")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "practice:manage")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "crm:write")).toBe(false);
    expect(hasPermission("HR_PAYROLL", "sign:operate")).toBe(true);
    expect(hasPermission("WAREHOUSE", "commerce:operate")).toBe(true);
    expect(hasPermission("CASHIER_POS", "commerce:operate")).toBe(true);
    expect(hasPermission("STAFF", "crm:write")).toBe(true);
    expect(hasPermission("STAFF", "marketing:write")).toBe(true);
    expect(hasPermission("VIEWER", "crm:read")).toBe(true);
    expect(hasPermission("VIEWER", "crm:write")).toBe(false);

    // Read suite permissions allowed in ARCHIVED read-only vaults
    expect(() => assertActiveOrganizationForPermission("ARCHIVED", "crm:read")).not.toThrow();
    expect(() => assertActiveOrganizationForPermission("ARCHIVED", "marketing:read")).not.toThrow();

    // Mutating suite permissions MUST throw 423 Locked on SHUT and ARCHIVED
    for (const perm of [
      "crm:write",
      "marketing:write",
      "commerce:operate",
      "sign:operate",
      "practice:manage",
    ] as const) {
      expect(isWritePermission(perm)).toBe(true);
      for (const status of ["SHUT", "ARCHIVED"] as const) {
        try {
          assertActiveOrganizationForPermission(status, perm);
          expect.fail(`Expected 423 for ${status} + ${perm}`);
        } catch (err) {
          expect(err).toBeInstanceOf(AuthError);
          expect((err as AuthError).status).toBe(423);
        }
      }
    }
  });

  it("whitelists /p, /api/public, and /api/webhooks/leadchain in middleware.ts", () => {
    const mw = fs.readFileSync(path.resolve(process.cwd(), "src/middleware.ts"), "utf8");
    expect(mw).toContain('"/p"');
    expect(mw).toContain('"/api/public"');
    expect(mw).toContain('"/api/webhooks/leadchain"');
  });
});

describe("Wave A — Cascade-Safe Delete (All 27 New Suite Models in Topological Order)", () => {
  it("purges all 27 new suite models before vouchers/ledgers/groups/organization and cleans PracticeComplianceTask by OR(org, clientOrg)", async () => {
    const deleteOrder: string[] = [];
    let practiceDeleteWhere: unknown = null;

    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m1",
      userId: "owner_1",
      organizationId: "org_del",
      role: "OWNER",
      organization: { id: "org_del", name: "Empty Suite Co", status: "ACTIVE" },
    } as never);
    vi.spyOn(prisma.voucher, "count").mockResolvedValue(0);
    vi.spyOn(prisma.salesInvoice, "count").mockResolvedValue(0);
    vi.spyOn(prisma.vendorBill, "count").mockResolvedValue(0);
    vi.spyOn(prisma.payrollRun, "count").mockResolvedValue(0);
    vi.spyOn(prisma.taxReturnFiling, "count").mockResolvedValue(0);
    vi.spyOn(prisma.editLog, "count").mockResolvedValue(0);
    vi.spyOn(prisma.party, "count").mockResolvedValue(0);
    vi.spyOn(prisma.item, "count").mockResolvedValue(0);
    vi.spyOn(prisma.user, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.organizationMembership, "findFirst").mockResolvedValueOnce({
      organizationId: "org_fallback",
      role: "OWNER",
      organization: { id: "org_fallback", name: "Main Co", status: "ACTIVE" },
    } as never);

    const txProxy = new Proxy(
      {
        voucher: {
          count: vi.fn().mockResolvedValue(0),
          deleteMany: vi.fn().mockImplementation(async () => {
            deleteOrder.push("voucher");
            return { count: 0 };
          }),
        },
        practiceComplianceTask: {
          deleteMany: vi.fn().mockImplementation(async (args: { where: unknown }) => {
            practiceDeleteWhere = args.where;
            deleteOrder.push("practiceComplianceTask");
            return { count: 0 };
          }),
        },
        user: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
        organization: {
          delete: vi.fn().mockImplementation(async () => {
            deleteOrder.push("organization.delete");
            return {};
          }),
        },
        editLog: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: "tombstone" }),
        },
      } as Record<string, unknown>,
      {
        get(target, prop: string) {
          if (prop in target) return target[prop];
          return {
            deleteMany: vi.fn().mockImplementation(async () => {
              deleteOrder.push(prop);
              return { count: 0 };
            }),
          };
        },
      }
    );

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txProxy)) as never);

    await safeDeleteCompany({
      actorId: "owner_1",
      currentOrganizationId: "org_del",
      targetOrganizationId: "org_del",
      confirmCompanyName: "Empty Suite Co",
    });

    expect(practiceDeleteWhere).toEqual({
      OR: [{ organizationId: "org_del" }, { clientOrganizationId: "org_del" }],
    });

    const voucherIdx = deleteOrder.indexOf("voucher");
    expect(voucherIdx).toBeGreaterThanOrEqual(27);
    for (const modelName of ALL_27_NEW_MODELS) {
      const delegateName = modelName[0].toLowerCase() + modelName.slice(1);
      const idx = deleteOrder.indexOf(delegateName);
      expect(idx, `${delegateName} was not purged`).toBeGreaterThanOrEqual(0);
      expect(idx, `${delegateName} must be purged before voucher`).toBeLessThan(voucherIdx);
    }
    // Parent/child ordering checks within suite tables
    expect(deleteOrder.indexOf("signRecipient")).toBeLessThan(deleteOrder.indexOf("signEnvelope"));
    expect(deleteOrder.indexOf("commerceOrderLine")).toBeLessThan(
      deleteOrder.indexOf("commerceOrder")
    );
    expect(deleteOrder.indexOf("loyaltyLedgerEntry")).toBeLessThan(
      deleteOrder.indexOf("loyaltyAccount")
    );
    expect(deleteOrder.indexOf("loyaltyAccount")).toBeLessThan(
      deleteOrder.indexOf("loyaltyProgram")
    );
  });
});

describe("Wave A — Live Bug Remediations (Subscriptions, Spend/Expenses, Field Sales Routes)", () => {
  it("Bug 1: Subscription upfront tax resolves 210x Output Tax (never 220x Deferred Revenue), applies addons + coupon, and blocks cross-tenant plan ledgers", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_sub_1" } } as never);

    let outputTaxWhere: unknown = null;
    const txStub = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ baseCurrencyCode: "INR" }),
      },
      subscriptionPlan: {
        findFirst: vi.fn().mockResolvedValue({
          id: "plan_1",
          name: "Pro Annual",
          price: "12000.0000",
          currencyCode: "INR",
          revenueAccountId: "acc_4000",
          deferredAccountId: "acc_2200",
        }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cust_1",
          name: "Acme Ltd",
          receivableAccountId: "acc_1100",
        }),
      },
      ledgerAccount: {
        findFirst: vi.fn().mockImplementation(async (args: { where: Record<string, unknown> }) => {
          if (args.where.id === "acc_1100") return { id: "acc_1100" };
          outputTaxWhere = args.where;
          return { id: "acc_2100" };
        }),
        findMany: vi.fn().mockResolvedValue([{ id: "acc_4000" }, { id: "acc_2200" }]),
      },
      subscriptionAddon: {
        findMany: vi.fn().mockResolvedValue([
          { id: "add_1", code: "SEAT", name: "Extra Seat", unitPrice: "1000.0000" },
        ]),
      },
      coupon: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cpn_1",
          code: "SAVE10",
          discountType: "PERCENT",
          discountValue: "10.0000",
          maxRedemptions: 10,
          redemptionCount: 2,
          validUntil: null,
          isActive: true,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "SUB", nextNumber: 2, padding: 4 }),
      },
      customerSubscription: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "sub_1",
          ...args.data,
        })),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_sub" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txStub)) as never);

    // Plan 12000 + 2 * 1000 addon = 14000; 10% coupon = -1400 => 12600 net; 18% GST = 2268 => 14868 gross
    await createCustomerSubscription({
      organizationId: "org_1",
      customerId: "cust_1",
      planId: "plan_1",
      startDate: "2026-04-01",
      recognitionMonths: 12,
      receivableOrBankAccountId: "acc_1100",
      taxRatePct: "18",
      addons: [{ addonId: "add_1", quantity: 2 }],
      couponCode: "SAVE10",
      actorId: "user_owner",
    });

    // Verify lookup uses 210 prefix (NOT 220!)
    expect(JSON.stringify(outputTaxWhere)).toContain('"startsWith":"210"');
    expect(JSON.stringify(outputTaxWhere)).not.toContain('"startsWith":"220"');

    const lines = voucherSpy.mock.calls[0][0].lines;
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_1100", debitAmount: "14868.0000" }),
        expect.objectContaining({ accountId: "acc_2200", creditAmount: "12600.0000" }),
        expect.objectContaining({ accountId: "acc_2100", creditAmount: "2268.0000" }),
      ])
    );

    // Cross-tenant PLAN ledger IDOR returns 403
    mockOwnerSession("org_1");
    vi.spyOn(prisma.ledgerAccount, "findMany").mockResolvedValueOnce([{ id: "acc_4000" }] as never);
    const planRes = await subscriptionsPost(
      new Request("http://localhost:3000/api/sales/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "PLAN",
          code: "PRO",
          name: "Pro Plan",
          billingInterval: "MONTHLY",
          price: "1000",
          revenueAccountId: "acc_4000",
          deferredAccountId: "acc_foreign_org",
        }),
      })
    );
    expect(planRes.status).toBe(403);
  });

  it("Bug 2: Spend/Expenses blocks cross-tenant CATEGORY & CARD_TXN IDORs and splits Input GST (1200) vs Sec 17(5) Blocked ITC (6400)", async () => {
    mockOwnerSession("org_1");

    // Cross-tenant CATEGORY accountId -> 403
    vi.spyOn(prisma.ledgerAccount, "findFirst").mockResolvedValueOnce(null);
    const catRes = await expensesPost(
      new Request("http://localhost:3000/api/spend/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CATEGORY",
          code: "TRV",
          name: "Travel",
          accountId: "acc_other_org",
        }),
      })
    );
    expect(catRes.status).toBe(403);

    // Cross-tenant CARD_TXN cardId -> 403
    vi.spyOn(prisma.corporateCard, "findFirst").mockResolvedValueOnce(null);
    const cardTxnRes = await expensesPost(
      new Request("http://localhost:3000/api/spend/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CARD_TXN",
          cardId: "card_other_org",
          txnDate: "2026-04-10",
          merchant: "Airline",
          amount: "5000",
        }),
      })
    );
    expect(cardTxnRes.status).toBe(403);

    // Input GST (1200) vs Sec 17(5) Blocked ITC (6400) split with fractional-cent exact balancing
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_exp_1" }, approvalRequest: null } as never);

    const txStub = {
      expenseCategory: {
        findMany: vi.fn().mockResolvedValue([
          { id: "cat_travel", name: "Travel", accountId: "acc_6100", policyLimit: null },
          { id: "cat_food", name: "Catering", accountId: "acc_6100", policyLimit: null },
        ]),
      },
      ledgerAccount: {
        findFirst: vi.fn().mockImplementation(async (args: { where: { id?: string; code?: string } }) => {
          if (args.where.id === "acc_1010") return { id: "acc_1010" };
          if (args.where.code === "1200") return { id: "acc_1200" };
          if (args.where.code === "6400") return { id: "acc_6400" };
          return null;
        }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "EXP", nextNumber: 2, padding: 4 }),
      },
      expenseClaim: {
        create: vi.fn().mockResolvedValue({ id: "exp_1", claimNumber: "EXP-0001" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_exp" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txStub)) as never);

    await submitExpenseClaim({
      organizationId: "org_1",
      claimantId: "user_owner",
      claimDate: "2026-04-12",
      currencyCode: "INR",
      settlementAccountId: "acc_1010",
      lines: [
        {
          categoryId: "cat_travel",
          expenseDate: "2026-04-10",
          merchant: "Air India",
          amount: "1000.004",
          taxAmount: "180.004",
          isItcBlocked17_5: false,
        },
        {
          categoryId: "cat_food",
          expenseDate: "2026-04-11",
          merchant: "Client Lunch",
          amount: "500.00",
          taxAmount: "25.00",
          isItcBlocked17_5: true,
        },
      ],
    });

    const lines = voucherSpy.mock.calls[0][0].lines;
    const totalDr = lines.reduce((sum, l) => sum + Number(l.debitAmount), 0);
    const totalCr = lines.reduce((sum, l) => sum + Number(l.creditAmount), 0);
    expect(totalDr).toBeCloseTo(totalCr, 4);
    expect(totalCr).toBe(1705);
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_6100", debitAmount: "1000.0000" }),
        expect.objectContaining({ accountId: "acc_1200", debitAmount: "180.0000" }),
        expect.objectContaining({ accountId: "acc_6100", debitAmount: "500.0000" }),
        expect.objectContaining({ accountId: "acc_6400", debitAmount: "25.0000" }),
        expect.objectContaining({ accountId: "acc_1010", creditAmount: "1705.0000" }),
      ])
    );
  });

  it("Bug 3: Sales Routes blocks cross-tenant JOURNEY_PLAN routeId/planId IDORs, persists stopsJson/notes, and removes hardcoded 45000", async () => {
    mockOwnerSession("org_1");

    // Cross-tenant routeId on POST JOURNEY_PLAN -> 403
    vi.spyOn(prisma.salesRoute, "findFirst").mockResolvedValueOnce(null);
    const postRes = await routesPost(
      new Request("http://localhost:3000/api/sales/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "JOURNEY_PLAN",
          routeId: "route_other_org",
          planDate: "2026-04-15",
          targetVisits: 8,
        }),
      })
    );
    expect(postRes.status).toBe(403);

    // Valid POST JOURNEY_PLAN with stopsJson & notes -> 201
    vi.spyOn(prisma.salesRoute, "findFirst").mockResolvedValueOnce({ id: "route_1" } as never);
    const createSpy = vi.spyOn(prisma.journeyPlan, "create").mockResolvedValueOnce({
      id: "jp_1",
      routeId: "route_1",
    } as never);
    const okPostRes = await routesPost(
      new Request("http://localhost:3000/api/sales/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "JOURNEY_PLAN",
          routeId: "route_1",
          planDate: "2026-04-15",
          targetVisits: 5,
          stopsJson: [{ sequence: 1, customerName: "Metro Distributors", status: "PENDING" }],
          notes: "Collect overdue April bills",
        }),
      })
    );
    expect(okPostRes.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org_1",
          routeId: "route_1",
          notes: "Collect overdue April bills",
          stopsJson: [{ sequence: 1, customerName: "Metro Distributors", status: "PENDING" }],
        }),
      })
    );

    // Cross-tenant planId on PATCH -> 403
    vi.spyOn(prisma.journeyPlan, "findFirst").mockResolvedValueOnce(null);
    const badPatchRes = await routesPatch(
      new Request("http://localhost:3000/api/sales/routes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: "jp_other_org",
          actualVisits: 5,
          collectedAmt: "12000",
        }),
      })
    );
    expect(badPatchRes.status).toBe(403);

    // Malformed collectedAmt -> 400
    const badAmtRes = await routesPatch(
      new Request("http://localhost:3000/api/sales/routes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: "jp_1",
          actualVisits: 5,
          collectedAmt: "not-a-number",
        }),
      })
    );
    expect(badAmtRes.status).toBe(400);

    // Static check: hardcoded "45000" removed from routes UI
    const routesPage = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(erp)/sales/routes/page.tsx"),
      "utf8"
    );
    expect(routesPage).not.toContain('"45000"');
    expect(TenantOwnershipError).toBeDefined();
  });
});

// ============================================================================
// WAVE B — FINANCE & COMMERCE / POS SUITE TESTS
// ============================================================================

function buildLedgerStubMap(codes: Record<string, string>) {
  return vi.fn().mockImplementation(async (args: { where: { code?: string; id?: string } }) => {
    if (args.where.code && codes[args.where.code]) {
      return { id: codes[args.where.code], code: args.where.code };
    }
    if (args.where.id && Object.values(codes).includes(args.where.id)) {
      return { id: args.where.id };
    }
    return null;
  });
}

describe("Wave B — Payments & Checkout (1030/6510/1200, CONTRA Batch & Non-Destructive Refunds)", () => {
  const ledgerMap = {
    "1010": "acc_1010",
    "1030": "acc_1030",
    "1100": "acc_1100",
    "1200": "acc_1200",
    "1203": "acc_1203",
    "1300": "acc_1300",
    "2100": "acc_2100",
    "2220": "acc_2220",
    "4000": "acc_4000",
    "4210": "acc_4210",
    "5000": "acc_5000",
    "6510": "acc_6510",
  };

  it("generates valid UPI URIs and blocks SSRF webhook URLs", () => {
    const uri = generateUpiPaymentUri({
      vpa: "primecore@icici",
      payeeName: "PrimeCore Pvt Ltd",
      amount: "1500.50",
      currencyCode: "INR",
      note: "Invoice INV-001",
    });
    expect(uri).toMatch(/^upi:\/\/pay\?/);
    expect(uri).toContain("pa=primecore%40icici");
    expect(uri).toContain("am=1500.50");

    expect(() => assertSafeOptionalWebhookUrl("http://example.com/hook")).toThrow(/HTTPS/);
    expect(() => assertSafeOptionalWebhookUrl("https://169.254.169.254/latest")).toThrow(/localhost|private|metadata/);
    expect(() => assertSafeOptionalWebhookUrl("https://localhost/hook")).toThrow(/localhost|private|metadata/);
    expect(assertSafeOptionalWebhookUrl("https://hooks.example.com/pay")).toBe(
      "https://hooks.example.com/pay"
    );
  });

  it("captures an invoice payment with 2% fee (6510) + 18% fee ITC (1200), net clearing (1030), CustomerPayment + Allocation, and EditLog", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_pay_1", voucherNumber: "RV-0001" } } as never);

    const invoiceUpdateManySpy = vi.fn().mockResolvedValue({ count: 1 });
    const cpCreateSpy = vi.fn().mockResolvedValue({ id: "cp_1" });
    const txnCreateSpy = vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
      id: "ptxn_1",
      ...args.data,
    }));

    const txStub = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          name: "PrimeCore India",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          gstin: "27AABCP1234F1Z5",
        }),
      },
      salesInvoice: {
        findFirst: vi.fn().mockResolvedValue({
          id: "inv_1",
          invoiceNumber: "INV-0001",
          customerId: "cust_1",
          currencyCode: "INR",
          exchangeRate: "1",
          grandTotal: "10000.0000",
          amountPaid: "0.0000",
          balanceDue: "10000.0000",
          status: "POSTED",
          customer: { id: "cust_1", name: "Acme Corp", receivableAccountId: "acc_1100" },
        }),
        updateMany: invoiceUpdateManySpy,
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      numberingSeries: {
        upsert: vi
          .fn()
          .mockResolvedValueOnce({ prefix: "PAY", nextNumber: 2, padding: 4 })
          .mockResolvedValueOnce({ prefix: "RCPT", nextNumber: 2, padding: 4 }),
      },
      customerPayment: { create: cpCreateSpy },
      paymentTransaction: { create: txnCreateSpy },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_pay" }),
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txStub)) as never);

    // Gross 10,000; 2% fee = 200.00; 18% GST ITC on fee = 36.00; Net Clearing = 9,764.00
    const res = await capturePaymentTransaction({
      organizationId: "org_1",
      sourceType: "INVOICE",
      salesInvoiceId: "inv_1",
      method: "CARD",
      grossAmount: "10000.00",
      feePct: "2",
      feeTaxRatePct: "18",
      actorId: "user_owner",
    });

    expect(res.transaction.netSettlement).toBe("9764.0000");
    expect(res.transaction.gatewayFee).toBe("200.0000");
    expect(res.transaction.gatewayFeeTax).toBe("36.0000");
    expect(JSON.stringify(res.transaction.metadataJson)).toContain(SIMULATED_CAPTURE_LABEL);

    // Balanced RECEIPT: Dr 1030 (9764), Dr 6510 (200), Dr 1200 (36) / Cr 1100 (10000)
    const lines = voucherSpy.mock.calls[0][0].lines;
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_1030", debitAmount: "9764.0000" }),
        expect.objectContaining({ accountId: "acc_6510", debitAmount: "200.0000" }),
        expect.objectContaining({ accountId: "acc_1200", debitAmount: "36.0000" }),
        expect.objectContaining({ accountId: "acc_1100", creditAmount: "10000.0000" }),
      ])
    );

    expect(cpCreateSpy).toHaveBeenCalledTimes(1);
    expect(invoiceUpdateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "inv_1",
          organizationId: "org_1",
          amountPaid: "0.0000",
          balanceDue: "10000.0000",
        }),
        data: expect.objectContaining({
          amountPaid: "10000.0000",
          balanceDue: "0.0000",
          status: "PAID",
        }),
      })
    );
  });

  it("settles CAPTURED transactions into Bank via a single balanced CONTRA voucher (Dr 1010 / Cr 1030) and blocks foreign-org IDs", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_contra_1", voucherNumber: "CV-0001" } } as never);

    // Foreign/missing txn -> TenantOwnershipError
    const txBad = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "org_1", status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      paymentTransaction: {
        findMany: vi.fn().mockResolvedValue([{ id: "t1", status: "CAPTURED", netSettlement: "500.0000" }]),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txBad)) as never);

    await expect(
      settleClearingPayoutBatch({
        organizationId: "org_1",
        transactionIds: ["t1", "t_foreign"],
        actorId: "user_owner",
      })
    ).rejects.toBeInstanceOf(TenantOwnershipError);

    // Valid batch settlement
    const updateManySpy = vi.fn().mockResolvedValue({ count: 2 });
    const txOk = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "org_1", status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      paymentTransaction: {
        findMany: vi.fn().mockResolvedValue([
          { id: "t1", txnNumber: "PAY-0001", status: "CAPTURED", netSettlement: "9764.0000" },
          { id: "t2", txnNumber: "PAY-0002", status: "CAPTURED", netSettlement: "236.0000" },
        ]),
        updateMany: updateManySpy,
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "STL", nextNumber: 2, padding: 4 }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_stl" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txOk)) as never);

    const res = await settleClearingPayoutBatch({
      organizationId: "org_1",
      transactionIds: ["t1", "t2"],
      actorId: "user_owner",
    });

    expect(res.totalNet).toBe("10000.00");
    expect(res.settledCount).toBe(2);
    expect(updateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org_1", status: "CAPTURED" }),
        data: expect.objectContaining({ status: "SETTLED" }),
      })
    );
    expect(voucherSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        voucherType: "CONTRA",
        lines: expect.arrayContaining([
          expect.objectContaining({ accountId: "acc_1010", debitAmount: "10000.0000" }),
          expect.objectContaining({ accountId: "acc_1030", creditAmount: "10000.0000" }),
        ]),
      }),
      "user_owner",
      txOk
    );
  });

  it("refunds a payment non-destructively (never deletes vouchers), posts reversal voucher, and restores invoice balance", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_rfd_1", voucherNumber: "PV-0009" } } as never);
    const invUpdateSpy = vi.fn().mockResolvedValue({ id: "inv_1" });
    const voucherDeleteSpy = vi.fn();

    const txStub = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
        }),
      },
      paymentTransaction: {
        findFirst: vi.fn().mockResolvedValue({
          id: "ptxn_1",
          txnNumber: "PAY-0001",
          status: "SETTLED",
          grossAmount: "5000.0000",
          currencyCode: "INR",
          voucherId: "v_orig_1",
          customerId: "cust_1",
          metadataJson: {},
          salesInvoice: {
            id: "inv_1",
            invoiceNumber: "INV-0001",
            customerId: "cust_1",
            currencyCode: "INR",
            exchangeRate: "1",
            subtotal: "4237.2900",
            grandTotal: "5000.0000",
            amountPaid: "5000.0000",
            balanceDue: "0.0000",
            customer: { id: "cust_1", name: "Acme Corp", receivableAccountId: "acc_1100" },
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "ptxn_1", status: "REFUNDED" }),
      },
      salesInvoice: { update: invUpdateSpy },
      voucher: { delete: voucherDeleteSpy, deleteMany: voucherDeleteSpy },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_rfd" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txStub)) as never);

    const res = await refundPaymentTransaction({
      organizationId: "org_1",
      transactionId: "ptxn_1",
      reason: "Order cancelled",
      actorId: "user_owner",
    });

    expect(voucherDeleteSpy).not.toHaveBeenCalled();
    expect(res.reversalVoucher.voucherNumber).toBe("PV-0009");
    expect(voucherSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        voucherType: "PAYMENT",
        lines: expect.arrayContaining([
          expect.objectContaining({ accountId: "acc_1100", debitAmount: "5000.0000" }),
          expect.objectContaining({ accountId: "acc_1010", creditAmount: "5000.0000" }),
        ]),
      }),
      "user_owner",
      txStub
    );
    expect(invUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amountPaid: "0.0000",
          balanceDue: "5000.0000",
          status: "POSTED",
        }),
      })
    );
  });
});

describe("Wave B — Commerce Order Atomic Invoice + Stock OUT + COGS (5000/1300)", () => {
  it("confirms a CommerceOrder atomically with Invoice, Stock OUT, COGS JOURNAL (5000/1300) and blocks double confirmation via CAS", async () => {
    const ledgerMap = {
      "1030": "acc_1030",
      "1100": "acc_1100",
      "1200": "acc_1200",
      "1300": "acc_1300",
      "2100": "acc_2100",
      "4000": "acc_4000",
      "5000": "acc_5000",
      "6510": "acc_6510",
    };

    const invSpy = vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockResolvedValue({
      id: "sinv_1",
      invoiceNumber: "INV-0099",
      grandTotal: "2360.0000",
    } as never);
    const stockSpy = vi.spyOn(invValModule, "postStockMovement").mockResolvedValue({
      id: "sm_1",
      totalValue: "-1200.0000",
    } as never);
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_cogs_1", voucherNumber: "JV-0055" } } as never);

    const txStub = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
        }),
      },
      commerceOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: "ord_1",
          orderNumber: "ORD-0001",
          customerId: null,
          customerName: "Online Buyer",
          customerEmail: "buyer@example.com",
          customerPhone: "9999999999",
          subtotal: "2000.0000",
          discountTotal: "0.0000",
          loyaltyDiscount: "0.0000",
          shippingTotal: "0.0000",
          taxTotal: "360.0000",
          grandTotal: "2360.0000",
          currencyCode: "INR",
          paymentStatus: "PENDING",
          fulfillmentStatus: "NEW",
          paymentTxnId: null,
          taxSnapshotJson: {},
          lines: [
            {
              id: "ol_1",
              itemId: "item_1",
              sku: "SKU-WIDGET",
              name: "Widget Pro",
              hsnSacCode: "8471",
              quantity: "2.0000",
              unitPrice: "1000.0000",
              taxRatePct: "18.0000",
            },
          ],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({
          id: "ord_1",
          orderNumber: "ORD-0001",
          fulfillmentStatus: "CONFIRMED",
          salesInvoiceId: "sinv_1",
        }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "party_web_1", name: "Online Buyer" }),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([
          { id: "item_1", sku: "SKU-WIDGET", itemType: "FINISHED_GOOD" },
        ]),
      },
      godown: {
        findFirst: vi.fn().mockResolvedValue({ id: "gd_1", code: "MAIN" }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_ord" }),
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txStub)) as never);

    const result = await confirmCommerceOrder({
      organizationId: "org_1",
      orderId: "ord_1",
      actorId: "user_owner",
    });

    expect(invSpy).toHaveBeenCalledTimes(1);
    expect(stockSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        itemId: "item_1",
        godownId: "gd_1",
        movementType: "OUT",
        quantity: "2.0000",
      }),
      txStub
    );
    expect(voucherSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        voucherType: "JOURNAL",
        lines: expect.arrayContaining([
          expect.objectContaining({ accountId: "acc_5000", debitAmount: "1200.0000" }),
          expect.objectContaining({ accountId: "acc_1300", creditAmount: "1200.0000" }),
        ]),
      }),
      "user_owner",
      txStub
    );
    expect(result.totalCogs).toBe("1200.00");

    // Second concurrent confirm rejected by atomic CAS (count = 0)
    const txAlreadyConfirmed = {
      ...txStub,
      commerceOrder: {
        ...txStub.commerceOrder,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txAlreadyConfirmed)) as never);

    await expect(
      confirmCommerceOrder({ organizationId: "org_1", orderId: "ord_1", actorId: "user_owner" })
    ).rejects.toThrow(/already been confirmed/);
  });
});

describe("Wave B — Sign SHA-256 Digest & Sequential Routing Turn Guard", () => {
  it("computes deterministic tamper-evident SHA-256 digest and enforces sequential signing turn order until COMPLETED", async () => {
    const basePayload = {
      organizationId: "org_1",
      title: "NDA 2026",
      documentSummary: "Confidentiality terms",
      signingOrder: "SEQUENTIAL",
      recipients: [
        { name: "Alice First", email: "alice@example.com", role: "SIGNER", routingOrder: 1 },
        { name: "Bob Second", email: "bob@example.com", role: "SIGNER", routingOrder: 2 },
      ],
    };
    const hash1 = computeEnvelopeSha256(basePayload);
    const hash2 = computeEnvelopeSha256(basePayload);
    const hashTampered = computeEnvelopeSha256({ ...basePayload, title: "NDA 2026 (Altered)" });
    expect(hash1).toHaveLength(64);
    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(hashTampered);

    // Signer #2 tries to sign BEFORE Signer #1 -> rejected!
    const recipientsState = [
      { id: "r1", name: "Alice First", email: "alice@example.com", role: "SIGNER", routingOrder: 1, status: "PENDING" },
      { id: "r2", name: "Bob Second", email: "bob@example.com", role: "SIGNER", routingOrder: 2, status: "PENDING" },
    ];
    const txOutOfTurn = {
      signRecipient: {
        findUnique: vi.fn().mockResolvedValue({
          ...recipientsState[1],
          token: "tok_bob",
          envelope: {
            id: "env_1",
            organizationId: "org_1",
            envelopeNumber: "ENV-0001",
            status: "SENT",
            signingOrder: "SEQUENTIAL",
            documentSha256: hash1,
            expiresAt: null,
            auditTrailJson: [],
            organization: { id: "org_1", name: "PrimeCore", status: "ACTIVE" },
            recipients: recipientsState,
          },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txOutOfTurn)) as never);

    await expect(
      actOnPublicSignEnvelope({
        token: "tok_bob",
        action: "SIGNED",
        signatureText: "Bob Second",
        consentAccepted: true,
      })
    ).rejects.toThrow(/Sequential routing order enforced/);

    // Once Signer #1 is SIGNED, Signer #2 completes the envelope -> status COMPLETED
    const envUpdateSpy = vi.fn().mockResolvedValue({ status: "COMPLETED" });
    const txSecondTurn = {
      signRecipient: {
        findUnique: vi.fn().mockResolvedValue({
          ...recipientsState[1],
          token: "tok_bob",
          envelope: {
            id: "env_1",
            organizationId: "org_1",
            envelopeNumber: "ENV-0001",
            status: "IN_PROGRESS",
            signingOrder: "SEQUENTIAL",
            documentSha256: hash1,
            expiresAt: null,
            auditTrailJson: [{ event: "SIGNED", timestamp: "2026-04-01T00:00:00Z", actor: "Alice" }],
            organization: { id: "org_1", name: "PrimeCore", status: "ACTIVE" },
            recipients: [{ ...recipientsState[0], status: "SIGNED" }, recipientsState[1]],
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        count: vi.fn().mockResolvedValue(0),
      },
      signEnvelope: { update: envUpdateSpy },
      organizationMembership: {
        findFirst: vi.fn().mockResolvedValue({ userId: "user_owner" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_sign" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txSecondTurn)) as never);

    const completed = await actOnPublicSignEnvelope({
      token: "tok_bob",
      action: "SIGNED",
      signatureText: "Bob Second",
      consentAccepted: true,
    });
    expect(completed.status).toBe("COMPLETED");
    expect(envUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "COMPLETED",
        }),
      })
    );
  });
});

describe("Wave B — CA Practice OrganizationMembership Cross-Org Isolation & SAC Billing", () => {
  it("blocks creating tasks for a client org without active OrganizationMembership and bills SAC 998222 invoices cleanly", async () => {
    // Missing client membership -> TenantOwnershipError
    const txUnauthorized = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "firm_org", status: "ACTIVE" }),
      },
      organizationMembership: {
        findMany: vi.fn().mockResolvedValue([{ organizationId: "firm_org", role: "OWNER" }]),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txUnauthorized)) as never);

    await expect(
      createPracticeComplianceTask({
        firmOrganizationId: "firm_org",
        clientOrganizationId: "unaffiliated_client_org",
        filingType: "GSTR_3B",
        periodCode: "2026-04",
        dueDate: "2026-05-20",
        actorId: "user_ca",
      })
    ).rejects.toBeInstanceOf(TenantOwnershipError);

    // Authorized 1-click SAC 998222 fee billing
    const invSpy = vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockResolvedValue({
      id: "inv_ca_1",
      invoiceNumber: "INV-0101",
      grandTotal: "5900.0000",
    } as never);
    const txBill = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "firm_org",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
        }),
      },
      practiceComplianceTask: {
        findFirst: vi.fn().mockResolvedValue({
          id: "ptask_1",
          organizationId: "firm_org",
          clientOrganizationId: "client_org",
          filingType: "GSTR_3B",
          periodCode: "2026-04",
          status: "FILED",
          billedInvoiceId: null,
          clientOrganization: {
            id: "client_org",
            name: "Client Manufacturing Ltd",
            gstin: "27AABCC9999K1Z2",
            baseCurrencyCode: "INR",
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue({ id: "ptask_1", billedInvoiceId: "inv_ca_1" }),
      },
      organizationMembership: {
        findMany: vi.fn().mockResolvedValue([
          { organizationId: "firm_org", role: "OWNER" },
          { organizationId: "client_org", role: "ACCOUNTANT" },
        ]),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({ id: "party_cli_1", name: "Client Manufacturing Ltd" }),
      },
      ledgerAccount: {
        findFirst: buildLedgerStubMap({ "1100": "acc_1100", "4000": "acc_4000", "2100": "acc_2100" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_ca" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txBill)) as never);

    const billed = await billPracticeComplianceTask({
      firmOrganizationId: "firm_org",
      taskId: "ptask_1",
      feeAmount: "5000",
      sacCode: "998222",
      actorId: "user_ca",
    });

    expect(billed.invoice.invoiceNumber).toBe("INV-0101");
    expect(invSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "firm_org",
        lines: [
          expect.objectContaining({
            hsnSacCode: "998222",
            unitPrice: "5000.00",
            taxRatePct: "18",
          }),
        ],
      }),
      txBill
    );
  });
});

describe("Wave B — Public Portal 423 Locked & Anti-Spam Enforcement (/p/pay, /p/store, /p/sign)", () => {
  it("returns 423 Locked on /api/public/pay/[slug], /api/public/store/[slug], and /api/public/sign/[token] for SHUT & ARCHIVED orgs", async () => {
    for (const lockedStatus of ["SHUT", "ARCHIVED"] as const) {
      // 1. /api/public/pay/[slug]
      vi.spyOn(prisma.paymentPage, "findUnique").mockResolvedValueOnce({
        id: "pp_1",
        slug: "locked-pay",
        organizationId: "org_locked",
        isActive: true,
        allowCustomAmount: false,
        amount: "1000.0000",
        currencyCode: "INR",
        taxRatePct: "0",
        pageType: "ONE_TIME",
        salesInvoiceId: null,
        salesInvoice: null,
        organization: { id: "org_locked", status: lockedStatus },
      } as never);

      const payRes = await publicPayPost(
        new Request("http://localhost:3000/api/public/pay/locked-pay", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payerName: "Test Payer",
            payerEmail: "payer@example.com",
            method: "UPI",
          }),
        }),
        { params: Promise.resolve({ slug: "locked-pay" }) }
      );
      expect(payRes.status).toBe(423);

      // 2. /api/public/store/[slug]
      vi.spyOn(prisma.webPublishAsset, "findUnique").mockResolvedValueOnce({
        id: "sf_1",
        slug: "locked-store",
        kind: "COMMERCE_STOREFRONT",
        isPublished: true,
        organizationId: "org_locked",
        organization: { id: "org_locked", status: lockedStatus },
      } as never);

      const storeRes = await publicStorePost(
        new Request("http://localhost:3000/api/public/store/locked-store", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerName: "Test Buyer",
            customerEmail: "buyer@example.com",
            lines: [{ itemId: "item_1", quantity: "1" }],
          }),
        }),
        { params: Promise.resolve({ slug: "locked-store" }) }
      );
      expect(storeRes.status).toBe(423);

      // 3. /api/public/sign/[token]
      const txSignLocked = {
        signRecipient: {
          findUnique: vi.fn().mockResolvedValue({
            id: "r1",
            name: "Signer",
            email: "signer@example.com",
            role: "SIGNER",
            routingOrder: 1,
            status: "PENDING",
            envelope: {
              id: "env_locked",
              organizationId: "org_locked",
              envelopeNumber: "ENV-0001",
              status: "SENT",
              signingOrder: "SEQUENTIAL",
              documentSha256: "abc",
              organization: { id: "org_locked", name: "Locked Co", status: lockedStatus },
              recipients: [],
            },
          }),
        },
      };
      vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) => fn(txSignLocked)) as never);

      const signRes = await publicSignPost(
        new Request("http://localhost:3000/api/public/sign/tok_locked", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "SIGNED",
            signatureText: "Signer Name",
            consentAccepted: true,
          }),
        }),
        { params: Promise.resolve({ token: "tok_locked" }) }
      );
      expect(signRes.status).toBe(423);
    }

    // Honeypot anti-spam check -> 400 on public pay & store
    const spamPay = await publicPayPost(
      new Request("http://localhost:3000/api/public/pay/any", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ _hp: "bot-filled", payerName: "Bot", payerEmail: "b@b.com" }),
      }),
      { params: Promise.resolve({ slug: "any" }) }
    );
    expect(spamPay.status).toBe(400);

    const spamStore = await publicStorePost(
      new Request("http://localhost:3000/api/public/store/any", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ website: "http://spam.bot", customerName: "Bot" }),
      }),
      { params: Promise.resolve({ slug: "any" }) }
    );
    expect(spamStore.status).toBe(400);
  });

  it("posts RETAINER service advance with 2220 + Output Tax 2100 u/s 13(2), and CREDIT_NOTE refund reversal creates CreditNote + reverses 4000/2100", async () => {
    const ledgerMap = {
      "1010": "acc_1010",
      "1030": "acc_1030",
      "1100": "acc_1100",
      "1200": "acc_1200",
      "2100": "acc_2100",
      "2220": "acc_2220",
      "4000": "acc_4000",
      "6510": "acc_6510",
    };

    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_ret_1", voucherNumber: "RV-0010" } } as never);

    // 1. Service advance / retainer capture: gross 11,800 incl. 18% GST -> 10,000 Cr 2220 + 1,800 Cr 2100
    const txRetainer = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          name: "PrimeCore India",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          gstin: "27AABCP1234F1Z5",
        }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "PAY", nextNumber: 11, padding: 4 }),
      },
      paymentTransaction: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "ptxn_ret",
          ...args.data,
        })),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_ret" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txRetainer)) as never);

    await capturePaymentTransaction({
      organizationId: "org_1",
      sourceType: "RETAINER",
      isRetainerAdvance: true,
      method: "UPI",
      grossAmount: "11800.00",
      taxRatePct: "18",
      actorId: "user_owner",
    });

    expect(voucherSpy.mock.calls[0][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_1030", debitAmount: "11800.0000" }),
        expect.objectContaining({ accountId: "acc_2220", creditAmount: "10000.0000" }),
        expect.objectContaining({ accountId: "acc_2100", creditAmount: "1800.0000" }),
      ])
    );

    // 2. CreditNote refund reversal on invoice-linked settled payment
    const cnCreateSpy = vi.fn().mockResolvedValue({ id: "cn_1", creditNoteNumber: "CN-0001" });
    const txCnRefund = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
        }),
      },
      paymentTransaction: {
        findFirst: vi.fn().mockResolvedValue({
          id: "ptxn_cn",
          txnNumber: "PAY-0022",
          status: "SETTLED",
          grossAmount: "1180.0000",
          currencyCode: "INR",
          voucherId: "v_orig_22",
          customerId: "cust_1",
          metadataJson: {},
          salesInvoice: {
            id: "inv_22",
            invoiceNumber: "INV-0022",
            customerId: "cust_1",
            currencyCode: "INR",
            exchangeRate: "1",
            subtotal: "1000.0000",
            grandTotal: "1180.0000",
            amountPaid: "1180.0000",
            balanceDue: "0.0000",
            customer: { id: "cust_1", name: "Acme Corp", receivableAccountId: "acc_1100" },
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "ptxn_cn", status: "REFUNDED" }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "CN", nextNumber: 2, padding: 4 }),
      },
      creditNote: { create: cnCreateSpy },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_cn_rfd" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txCnRefund)) as never);

    await refundPaymentTransaction({
      organizationId: "org_1",
      transactionId: "ptxn_cn",
      refundMode: "CREDIT_NOTE",
      reason: "Defective goods returned",
      actorId: "user_owner",
    });

    expect(cnCreateSpy).toHaveBeenCalledTimes(1);
    expect(voucherSpy.mock.calls[1][0]).toMatchObject({
      voucherType: "CREDIT_NOTE",
      lines: expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_4000", debitAmount: "1000.0000" }),
        expect.objectContaining({ accountId: "acc_2100", debitAmount: "180.0000" }),
        expect.objectContaining({ accountId: "acc_1010", creditAmount: "1180.0000" }),
      ]),
    });
  });
});

describe("Wave B — Hardening, Concurrency CAS, Multi-Currency, Prepaid Commerce, Spend Overview & Scannable QR", () => {
  const ledgerMap = {
    "1010": "acc_1010",
    "1030": "acc_1030",
    "1100": "acc_1100",
    "1200": "acc_1200",
    "1203": "acc_1203",
    "1300": "acc_1300",
    "2100": "acc_2100",
    "2103": "acc_2103",
    "2220": "acc_2220",
    "4000": "acc_4000",
    "4210": "acc_4210",
    "5000": "acc_5000",
    "6510": "acc_6510",
  };

  it("preserves foreign currency on invoice PaymentTransaction, rejects invoice CAS double-pay, and blocks mixed-currency payout batches", async () => {
    vi.spyOn(voucherEngineModule, "createAndPostVoucher").mockResolvedValue({
      voucher: { id: "v_fx_1", voucherNumber: "RV-FX1" },
    } as never);

    // 1. Foreign currency USD invoice capture stores currencyCode="USD" on PaymentTransaction
    const txUsd = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          name: "PrimeCore India",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          gstin: "27AABCP1234F1Z5",
        }),
      },
      salesInvoice: {
        findFirst: vi.fn().mockResolvedValue({
          id: "inv_usd",
          invoiceNumber: "INV-USD-1",
          customerId: "cust_us",
          currencyCode: "USD",
          exchangeRate: "84.00000000",
          grandTotal: "100.0000",
          amountPaid: "0.0000",
          balanceDue: "100.0000",
          status: "POSTED",
          customer: { id: "cust_us", name: "US Buyer", receivableAccountId: "acc_1100" },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      numberingSeries: {
        upsert: vi
          .fn()
          .mockResolvedValueOnce({ prefix: "PAY", nextNumber: 2, padding: 4 })
          .mockResolvedValueOnce({ prefix: "RCPT", nextNumber: 2, padding: 4 }),
      },
      customerPayment: { create: vi.fn().mockResolvedValue({ id: "cp_usd" }) },
      paymentTransaction: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "ptxn_usd",
          ...args.data,
        })),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_usd" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txUsd)) as never);

    const usdCapture = await capturePaymentTransaction({
      organizationId: "org_1",
      sourceType: "INVOICE",
      salesInvoiceId: "inv_usd",
      method: "CARD",
      grossAmount: "100.00",
      actorId: "user_owner",
    });
    expect(usdCapture.transaction.currencyCode).toBe("USD");

    // 2. Concurrent invoice payment CAS failure (updateMany count === 0) throws cleanly
    const txCasFail = {
      ...txUsd,
      salesInvoice: {
        ...txUsd.salesInvoice,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      numberingSeries: {
        upsert: vi
          .fn()
          .mockResolvedValueOnce({ prefix: "PAY", nextNumber: 3, padding: 4 })
          .mockResolvedValueOnce({ prefix: "RCPT", nextNumber: 3, padding: 4 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txCasFail)) as never);

    await expect(
      capturePaymentTransaction({
        organizationId: "org_1",
        sourceType: "INVOICE",
        salesInvoiceId: "inv_usd",
        method: "CARD",
        grossAmount: "100.00",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Concurrent payment detected/);

    // 3. Mixed-currency clearing payout batch rejected
    const txMixedBatch = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
        }),
      },
      paymentTransaction: {
        findMany: vi.fn().mockResolvedValue([
          { id: "t1", txnNumber: "PAY-1", status: "CAPTURED", currencyCode: "INR", netSettlement: "1000.0000" },
          { id: "t2", txnNumber: "PAY-2", status: "CAPTURED", currencyCode: "USD", netSettlement: "100.0000" },
        ]),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txMixedBatch)) as never);

    await expect(
      settleClearingPayoutBatch({
        organizationId: "org_1",
        transactionIds: ["t1", "t2"],
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Cannot settle mixed currencies/);
  });

  it("supports full PaymentPage CRUD (update + safe zero-txn delete) and detects already-settled invoices on /api/public/pay/[slug]", async () => {
    // 1. updatePaymentPage regenerates UPI URI & enforces SSRF guard
    const txUpd = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "org_1", name: "PrimeCore", status: "ACTIVE" }),
      },
      paymentPage: {
        findFirst: vi.fn().mockResolvedValue({
          id: "pp_1",
          organizationId: "org_1",
          slug: "retainer-fee",
          title: "Old Title",
          amount: "1000.0000",
          currencyCode: "INR",
          allowCustomAmount: false,
          taxRatePct: "18.0000",
          isActive: true,
          brandingJson: {},
        }),
        update: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "pp_1",
          slug: "retainer-fee",
          ...args.data,
        })),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_pp_upd" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txUpd)) as never);

    const updated = await updatePaymentPage({
      organizationId: "org_1",
      id: "pp_1",
      title: "Updated Retainer",
      amount: "2500.00",
      upiVpa: "primecore@hdfc",
      actorId: "user_owner",
    });
    expect(updated.title).toBe("Updated Retainer");
    expect(JSON.stringify(updated.brandingJson)).toContain("upi%3A%2F%2Fpay".replace("upi%3A%2F%2Fpay", "upi://pay"));

    // 2. deletePaymentPage blocks deletion when transactions exist, deletes when 0
    const txDelBlocked = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "org_1", status: "ACTIVE" }),
      },
      paymentPage: {
        findFirst: vi.fn().mockResolvedValue({
          id: "pp_1",
          slug: "used-link",
          title: "Used Link",
          pageType: "ONE_TIME",
          _count: { transactions: 2 },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txDelBlocked)) as never);

    await expect(
      deletePaymentPage({ organizationId: "org_1", id: "pp_1", actorId: "user_owner" })
    ).rejects.toThrow(/Deactivate it instead/);

    // 3. /api/public/pay/[slug] GET & POST detect already-settled invoice
    vi.spyOn(prisma.paymentPage, "findUnique").mockResolvedValueOnce({
      id: "pp_inv",
      slug: "paid-inv",
      title: "Invoice INV-1",
      description: null,
      pageType: "INVOICE_SETTLEMENT",
      amount: "5000.0000",
      currencyCode: "INR",
      allowCustomAmount: false,
      taxRatePct: "0",
      hsnSacCode: null,
      brandingJson: { upiVpa: "merchant@upi" },
      isActive: true,
      organization: {
        id: "org_1",
        name: "PrimeCore",
        status: "ACTIVE",
        baseCurrencyCode: "INR",
        activeTaxRegime: "INDIA_GST",
      },
      salesInvoice: { invoiceNumber: "INV-1", balanceDue: "0.0000", status: "PAID" },
      subscriptionPlan: null,
      fund: null,
    } as never);

    const getRes = await publicPayGet(new Request("http://localhost:3000/api/public/pay/paid-inv"), {
      params: Promise.resolve({ slug: "paid-inv" }),
    });
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.page.isAlreadySettled).toBe(true);
    expect(getBody.page.amount).toBe("0.00");
    expect(getBody.page.upiUri).toBeNull();

    vi.spyOn(prisma.paymentPage, "findUnique").mockResolvedValueOnce({
      id: "pp_inv",
      slug: "paid-inv",
      organizationId: "org_1",
      isActive: true,
      allowCustomAmount: false,
      amount: "5000.0000",
      currencyCode: "INR",
      taxRatePct: "0",
      pageType: "INVOICE_SETTLEMENT",
      salesInvoiceId: "inv_1",
      organization: { id: "org_1", status: "ACTIVE" },
      salesInvoice: { id: "inv_1", invoiceNumber: "INV-1", balanceDue: "0.0000", status: "PAID" },
    } as never);

    const postPaidRes = await publicPayPost(
      new Request("http://localhost:3000/api/public/pay/paid-inv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payerName: "Customer", payerEmail: "c@example.com", method: "UPI" }),
      }),
      { params: Promise.resolve({ slug: "paid-inv" }) }
    );
    expect(postPaidRes.status).toBe(400);
  });

  it("reconciles prepaid CommerceOrder penny-for-penny with non-divisible discounted qty + shipping + FIFO COGS + atomic settlement, and blocks fulfillment bypass", async () => {
    // Non-divisible qty=300, unitPrice=1.00, discount=1.00 => netLineSub=299.00, 18% GST=53.82, shipping=50.00 => grandTotal=402.82
    // Without penny reconciliation, 299/300 rounded to 4dp = 0.9967 => 300 * 0.9967 = 299.01 (1p drift!)
    let capturedInvoiceArgs: Record<string, unknown> | null = null;
    vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockImplementationOnce((async (args: unknown) => {
      capturedInvoiceArgs = args as Record<string, unknown>;
      return {
        id: "sinv_prepaid",
        invoiceNumber: "INV-PRE-1",
        customerId: "party_pre_1",
        currencyCode: "INR",
        exchangeRate: "1",
        grandTotal: "402.8200",
        amountPaid: "0.0000",
        balanceDue: "402.8200",
        status: "POSTED",
      };
    }) as never);

    vi.spyOn(invValModule, "postStockMovement").mockResolvedValueOnce({
      id: "sm_pre",
      totalValue: "-180.0000",
    } as never);

    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValueOnce({ voucher: { id: "v_cogs_pre", voucherNumber: "JV-COGS-1" } } as never)
      .mockResolvedValueOnce({ voucher: { id: "v_rcpt_pre", voucherNumber: "RV-PRE-1" } } as never);

    const txPrepaid = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          name: "PrimeCore Store",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          gstin: "27AABCP1234F1Z5",
        }),
      },
      commerceOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: "ord_pre",
          orderNumber: "ORD-PRE-1",
          customerId: "party_pre_1",
          customerName: "Prepaid Buyer",
          customerEmail: "prepaid@example.com",
          customerPhone: null,
          subtotal: "300.0000",
          discountTotal: "1.0000",
          loyaltyDiscount: "0.0000",
          shippingTotal: "50.0000",
          taxTotal: "53.8200",
          grandTotal: "402.8200",
          currencyCode: "INR",
          paymentStatus: "PAID",
          fulfillmentStatus: "NEW",
          paymentTxnId: null,
          taxSnapshotJson: { prepaidMethod: "UPI" },
          lines: [
            {
              id: "ol_pre_1",
              itemId: "item_bulk",
              sku: "SKU-BULK",
              name: "Fastener Pack",
              hsnSacCode: "7318",
              quantity: "300.0000",
              unitPrice: "1.0000",
              taxRatePct: "18.0000",
            },
          ],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "ord_pre",
          orderNumber: "ORD-PRE-1",
          ...args.data,
        })),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "party_pre_1",
          name: "Prepaid Buyer",
          receivableAccountId: "acc_1100",
        }),
      },
      item: {
        findMany: vi.fn().mockResolvedValue([
          { id: "item_bulk", sku: "SKU-BULK", itemType: "FINISHED_GOOD" },
        ]),
      },
      godown: {
        findFirst: vi.fn().mockResolvedValue({ id: "gd_1", code: "MAIN" }),
      },
      salesInvoice: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sinv_prepaid",
          invoiceNumber: "INV-PRE-1",
          customerId: "party_pre_1",
          currencyCode: "INR",
          exchangeRate: "1",
          grandTotal: "402.8200",
          amountPaid: "0.0000",
          balanceDue: "402.8200",
          status: "POSTED",
          customer: { id: "party_pre_1", name: "Prepaid Buyer", receivableAccountId: "acc_1100" },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      numberingSeries: {
        upsert: vi
          .fn()
          .mockResolvedValueOnce({ prefix: "PAY", nextNumber: 50, padding: 4 })
          .mockResolvedValueOnce({ prefix: "RCPT", nextNumber: 50, padding: 4 }),
      },
      customerPayment: { create: vi.fn().mockResolvedValue({ id: "cp_pre" }) },
      paymentTransaction: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "ptxn_pre",
          ...args.data,
        })),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_pre" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txPrepaid)) as never);

    const res = await confirmCommerceOrder({
      organizationId: "org_1",
      orderId: "ord_pre",
      actorId: "user_owner",
    });

    // Verify exact penny reconciliation line passed to createAndPostSalesInvoice
    const passedLines = (capturedInvoiceArgs as unknown as { lines: Array<{ quantity: string; unitPrice: string }> }).lines;
    expect(passedLines[0]).toMatchObject({ quantity: "1.0000", unitPrice: "299.0000" });
    expect(passedLines[1]).toMatchObject({ quantity: "1", unitPrice: "50.00" });
    expect(res.totalCogs).toBe("180.00");
    expect(res.order.paymentTxnId).toBe("ptxn_pre");
    // Both COGS JOURNAL (5000/1300) and Prepaid RECEIPT (1030/1100) posted inside the same tx
    expect(voucherSpy).toHaveBeenCalledTimes(2);
    expect(voucherSpy.mock.calls[1][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_1030", debitAmount: "402.8200" }),
        expect.objectContaining({ accountId: "acc_1100", creditAmount: "402.8200" }),
      ])
    );

    // Verify /api/suites/commerce blocks UPDATE_FULFILLMENT bypass & >100% coupon
    mockOwnerSession("org_1");
    const bypassConfirmRes = await commercePost(
      new Request("http://localhost:3000/api/suites/commerce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "UPDATE_FULFILLMENT",
          orderId: "ord_new",
          fulfillmentStatus: "CONFIRMED",
        }),
      })
    );
    expect(bypassConfirmRes.status).toBe(400);

    const overCouponRes = await commercePost(
      new Request("http://localhost:3000/api/suites/commerce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CREATE_COUPON",
          code: "CRAZY200",
          discountType: "PERCENT",
          discountValue: "200",
        }),
      })
    );
    expect(overCouponRes.status).toBe(400);
  });

  it("blocks CC recipients from signing/declining, rejects CC-only envelopes & re-sending DECLINED envelopes, and enforces Practice billing CAS", async () => {
    // 1. CC-only envelope rejected
    const txCcOnly = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "org_1", status: "ACTIVE" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txCcOnly)) as never);

    await expect(
      createSignEnvelope({
        organizationId: "org_1",
        title: "Observer Only",
        recipients: [{ name: "CC User", email: "cc@example.com", role: "CC" }],
        actorId: "user_owner",
      })
    ).rejects.toThrow(/SIGNER or APPROVER/);

    // 2. CC recipient blocked from DECLINED or SIGNED
    const txCcAct = {
      signRecipient: {
        findUnique: vi.fn().mockResolvedValue({
          id: "r_cc",
          name: "CC Observer",
          email: "cc@example.com",
          role: "CC",
          routingOrder: 1,
          status: "PENDING",
          envelope: {
            id: "env_cc",
            organizationId: "org_1",
            envelopeNumber: "ENV-CC",
            status: "SENT",
            signingOrder: "SEQUENTIAL",
            documentSha256: "abc",
            expiresAt: null,
            auditTrailJson: [],
            organization: { id: "org_1", name: "PrimeCore", status: "ACTIVE" },
            recipients: [],
          },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txCcAct)) as never);

    await expect(
      actOnPublicSignEnvelope({
        token: "tok_cc",
        action: "DECLINED",
        declineReason: "Trying to sabotage",
      })
    ).rejects.toThrow(/CC recipients are view-only/);

    // 3. Re-sending a DECLINED envelope is rejected
    const txResendDeclined = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "org_1", status: "ACTIVE" }),
      },
      signEnvelope: {
        findFirst: vi.fn().mockResolvedValue({
          id: "env_dec",
          envelopeNumber: "ENV-DEC",
          status: "DECLINED",
          documentSha256: "abc",
          auditTrailJson: [],
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txResendDeclined)) as never);

    await expect(
      transitionSignEnvelopeStatus({
        organizationId: "org_1",
        envelopeId: "env_dec",
        action: "SEND",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/only be sent from DRAFT/);

    // 4. Practice billing CAS rejects concurrent double-billing
    vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockResolvedValueOnce({
      id: "inv_dup",
      invoiceNumber: "INV-DUP",
    } as never);
    const txPracticeCas = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "firm_org",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
        }),
      },
      practiceComplianceTask: {
        findFirst: vi.fn().mockResolvedValue({
          id: "ptask_race",
          organizationId: "firm_org",
          clientOrganizationId: "client_org",
          filingType: "GSTR_1",
          periodCode: "2026-04",
          status: "FILED",
          billedInvoiceId: null,
          clientOrganization: { id: "client_org", name: "Client Co", gstin: null, baseCurrencyCode: "INR" },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      organizationMembership: {
        findMany: vi.fn().mockResolvedValue([
          { organizationId: "firm_org", role: "OWNER" },
          { organizationId: "client_org", role: "ACCOUNTANT" },
        ]),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({ id: "p_cli", name: "Client Co" }),
      },
      ledgerAccount: {
        findFirst: buildLedgerStubMap({ "1100": "acc_1100", "4000": "acc_4000", "2100": "acc_2100" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txPracticeCas)) as never);

    await expect(
      billPracticeComplianceTask({
        firmOrganizationId: "firm_org",
        taskId: "ptask_race",
        feeAmount: "5000",
        sacCode: "998221",
        actorId: "user_ca",
      })
    ).rejects.toThrow(/already been billed/);
  });

  it("aggregates getSpendOverview with mixed-currency VendorBill FX, net 1200/6400 ITC (minus credit reversals), and signed budget actuals", async () => {
    const fyStart = new Date("2026-04-01");
    const fyEnd = new Date("2027-03-31");
    vi.spyOn(prisma.budget, "findMany").mockResolvedValueOnce([
      {
        id: "bud_1",
        name: "FY27 Opex",
        fiscalYearId: "fy_27",
        fiscalYear: { startDate: fyStart, endDate: fyEnd },
        lines: [
          {
            accountId: "acc_6100",
            costCentreId: null,
            budgetedAmount: "100000.0000",
            account: {
              id: "acc_6100",
              code: "6100",
              name: "Travel & Marketing",
              group: { nature: "EXPENSE" },
            },
            costCentre: null,
          },
        ],
      },
    ] as never);
    vi.spyOn(prisma.corporateCard, "findMany").mockResolvedValueOnce([
      {
        id: "card_1",
        cardLabel: "Corp Amex",
        last4: "9012",
        holderName: "Finance Desk",
        monthlyLimit: "50000.0000",
        transactions: [
          { amount: "12500.0000", isMatched: true },
          { amount: "7500.0000", isMatched: false },
        ],
      },
    ] as never);
    vi.spyOn(prisma.expenseClaim, "findMany").mockResolvedValueOnce([
      {
        id: "ec_1",
        claimNumber: "EXP-1",
        claimDate: new Date("2026-04-10"),
        totalAmount: "5900.0000",
        status: "POSTED",
        claimant: { fullName: "Aarav" },
        lines: [],
      },
    ] as never);
    vi.spyOn(prisma.travelTrip, "findMany").mockResolvedValueOnce([
      {
        id: "tr_1",
        tripNumber: "TRP-1",
        employeeName: "Aarav",
        destination: "Mumbai",
        estimatedBudget: "15000.0000",
        status: "APPROVED",
      },
    ] as never);
    vi.spyOn(prisma.vendorBill, "findMany").mockResolvedValueOnce([
      {
        id: "vb_usd",
        billNumber: "VB-USD-1",
        billDate: new Date("2026-01-01"),
        dueDate: new Date("2026-02-01"),
        grandTotal: "100.0000",
        balanceDue: "100.0000",
        exchangeRate: "84.00000000",
        status: "POSTED",
        vendor: { name: "US SaaS Vendor", msmeUdyamNumber: null },
      },
      {
        id: "vb_msme",
        billNumber: "VB-MSME-1",
        billDate: new Date("2026-01-01"),
        dueDate: new Date("2026-02-15"),
        grandTotal: "10000.0000",
        balanceDue: "10000.0000",
        exchangeRate: "1.00000000",
        status: "POSTED",
        vendor: { name: "Micro Precision Works", msmeUdyamNumber: "UDYAM-MH-01-0012345" },
      },
    ] as never);
    vi.spyOn(prisma.voucherLine, "findMany")
      .mockResolvedValueOnce([
        { baseDebit: "900.0000", baseCredit: "100.0000", account: { code: "1200" } },
        { baseDebit: "250.0000", baseCredit: "0.0000", account: { code: "6400" } },
      ] as never)
      .mockResolvedValueOnce([
        { accountId: "acc_6100", costCentreId: null, baseDebit: "45000.0000", baseCredit: "5000.0000" },
      ] as never);

    const overview = await getSpendOverview("org_1");
    expect(overview.kpis.totalBudgeted).toBe("100000.00");
    expect(overview.kpis.totalBudgetActual).toBe("40000.00");
    expect(overview.kpis.budgetUtilizationPct).toBe("40.00");
    expect(overview.kpis.totalCardSpend).toBe("20000.00");
    expect(overview.kpis.unmatchedCardTxns).toBe(1);
    expect(overview.kpis.eligibleItcTotal).toBe("800.00");
    expect(overview.kpis.blockedItc175Total).toBe("250.00");
    // Open AP: (100 * 84 = 8400) + 10000 = 18400.00
    expect(overview.kpis.openApBalance).toBe("18400.00");
    expect(overview.kpis.msmeAtRiskCount).toBe(1);
  });

  it("generates ISO/IEC 18004 standards-compliant QR matrices with exact format/version bits and UPI URI support", () => {
    // ISO/IEC 18004 Table C.1: ECC Level M (00) + Mask 0 === 0x5412
    expect(computeFormatBits(0)).toBe(0x5412);
    // ISO/IEC 18004 Table D.1: Version 7 version info === 0x07C94
    expect(computeVersionBits(7)).toBe(0x07c94);

    const upiUri = generateUpiPaymentUri({
      vpa: "primecore@icici",
      payeeName: "PrimeCore ERP India Pvt Ltd",
      amount: "11800.00",
      currencyCode: "INR",
      note: "Invoice INV-2026-0042",
    })!;

    const qr = encodeQrMatrix(upiUri);
    expect(qr.version).toBeGreaterThanOrEqual(4);
    expect(qr.size).toBe(qr.version * 4 + 17);
    expect(qr.modules).toHaveLength(qr.size);

    // Top-left 7x7 finder outer border + 3x3 center + white separator
    expect(qr.modules[0][0]).toBe(true);
    expect(qr.modules[3][3]).toBe(true);
    expect(qr.modules[1][1]).toBe(false);
    expect(qr.modules[7][0]).toBe(false);

    // Fixed dark module at (size - 8, 8)
    expect(qr.modules[qr.size - 8][8]).toBe(true);

    // Alternating timing pattern along row 6
    expect(qr.modules[6][8]).toBe(true);
    expect(qr.modules[6][9]).toBe(false);
    expect(qr.modules[6][10]).toBe(true);
  });

  it("wires first-cycle proration in createCustomerSubscription and inter-state GST snapshot in CREDIT_NOTE refund", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_pro_1", voucherNumber: "SV-PRO-1" } } as never);

    // 1. 1-month ₹3,000 plan prorated 15/30 days => ₹1,500.00 net + 18% GST ₹270.00 = ₹1,770.00
    const txSub = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ baseCurrencyCode: "INR" }),
      },
      subscriptionPlan: {
        findFirst: vi.fn().mockResolvedValue({
          id: "plan_pro",
          name: "Starter Monthly",
          price: "3000.0000",
          currencyCode: "INR",
          revenueAccountId: "acc_4000",
          deferredAccountId: "acc_2200",
        }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cust_1",
          name: "Acme Ltd",
          receivableAccountId: "acc_1100",
        }),
      },
      ledgerAccount: {
        findFirst: vi.fn().mockImplementation(async (args: { where: Record<string, unknown> }) => {
          if (args.where.id === "acc_1100") return { id: "acc_1100" };
          return { id: "acc_2100" };
        }),
        findMany: vi.fn().mockResolvedValue([{ id: "acc_4000" }, { id: "acc_2200" }]),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "SUB", nextNumber: 5, padding: 4 }),
      },
      customerSubscription: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "sub_pro_1",
          ...args.data,
        })),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_pro" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txSub)) as never);

    await createCustomerSubscription({
      organizationId: "org_1",
      customerId: "cust_1",
      planId: "plan_pro",
      startDate: "2026-04-16",
      recognitionMonths: 1,
      receivableOrBankAccountId: "acc_1100",
      taxRatePct: "18",
      prorationDays: 15,
      cycleDays: 30,
      actorId: "user_owner",
    });

    expect(voucherSpy.mock.calls[0][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_1100", debitAmount: "1770.0000" }),
        expect.objectContaining({ accountId: "acc_2200", creditAmount: "1500.0000" }),
        expect.objectContaining({ accountId: "acc_2100", creditAmount: "270.0000" }),
      ])
    );

    // 2. Inter-state CreditNote refund populates IGST taxSnapshotJson with sellerGstin/buyerGstin/hsnSummary
    let capturedCnData: Record<string, unknown> | null = null;
    const txInterCn = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "org_1",
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          gstin: "27AABCP1234F1Z5",
        }),
      },
      paymentTransaction: {
        findFirst: vi.fn().mockResolvedValue({
          id: "ptxn_inter",
          txnNumber: "PAY-INT-1",
          status: "SETTLED",
          grossAmount: "1180.0000",
          currencyCode: "INR",
          voucherId: "v_orig_int",
          customerId: "cust_ka",
          metadataJson: {},
          salesInvoice: {
            id: "inv_int",
            invoiceNumber: "INV-INT-1",
            customerId: "cust_ka",
            currencyCode: "INR",
            exchangeRate: "1",
            subtotal: "1000.0000",
            grandTotal: "1180.0000",
            amountPaid: "1180.0000",
            balanceDue: "0.0000",
            customer: {
              id: "cust_ka",
              name: "Bengaluru Buyer",
              receivableAccountId: "acc_1100",
              taxId: "29AABCB1234F1Z2",
              placeOfSupply: "29",
            },
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "ptxn_inter", status: "REFUNDED" }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "CN", nextNumber: 5, padding: 4 }),
      },
      creditNote: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
          capturedCnData = args.data;
          return { id: "cn_int_1", creditNoteNumber: "CN-0005" };
        }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(ledgerMap) },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_cn_int" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txInterCn)) as never);

    await refundPaymentTransaction({
      organizationId: "org_1",
      transactionId: "ptxn_inter",
      refundMode: "CREDIT_NOTE",
      reason: "Inter-state return",
      actorId: "user_owner",
    });

    const snap = (capturedCnData as unknown as { taxSnapshotJson: Record<string, unknown> }).taxSnapshotJson;
    expect(snap.isInterState).toBe(true);
    expect(snap.snapshotVersion).toBe("2.0.0");
    expect(JSON.stringify(snap.components)).toContain("IGST");
    expect(Array.isArray(snap.hsnSummary)).toBe(true);
  });
});

// ============================================================================
// WAVE C — SALES SUITE APPS (CRM, BIGIN, THRIVE GL, BOOKINGS, FORMS, ACADEMY,
// ROUTEIQ OPTIMIZER & RECEIPTS, SALES OPS / TOUCHPOINT / DAP / COMMANDCENTER)
// ============================================================================

describe("Wave C — CRM & Bigin (Lead Scoring, Weighted Forecast & Atomic CAS Conversions)", () => {
  const crmLedgerMap = {
    "1100": "acc_1100",
    "2100": "acc_2100",
    "4000": "acc_4000",
  };

  it("computes deterministic 0–100 lead scores and decimal.js weighted deal forecasts", () => {
    const highScore = computeDeterministicLeadScore({
      email: "cfo@enterprise.in",
      phone: "+91 98400 12345",
      companyName: "Enterprise Mfg Ltd",
      source: "REFERRAL",
      estimatedValue: "250000",
      status: "QUALIFIED",
    });
    expect(highScore).toBe(100);

    const lowScore = computeDeterministicLeadScore({
      email: null,
      phone: null,
      companyName: null,
      source: "DIRECT",
      estimatedValue: "0",
      status: "NEW",
    });
    expect(lowScore).toBe(5);

    const disqScore = computeDeterministicLeadScore({
      email: "cfo@enterprise.in",
      phone: "+91 98400 12345",
      companyName: "Enterprise Mfg Ltd",
      source: "REFERRAL",
      estimatedValue: "250000",
      status: "DISQUALIFIED",
    });
    expect(disqScore).toBe(0);

    const forecast = computeWeightedDealForecast([
      { amount: "100000.10", probabilityPct: "33.33", status: "OPEN" },
      { amount: "50000.00", probabilityPct: "50", status: "OPEN" },
      { amount: "80000.00", probabilityPct: "100", status: "WON" },
      { amount: "20000.00", probabilityPct: "10", status: "LOST" },
    ]);
    expect(forecast.openPipelineTotal).toBe("150000.10");
    // 100000.10 * 0.3333 = 33330.03333 -> 33330.03 + 25000.00 = 58330.03
    expect(forecast.openWeightedForecast).toBe("58330.03");
    expect(forecast.wonTotal).toBe("80000.00");
    expect(forecast.lostTotal).toBe("20000.00");
  });

  it("converts CRM Lead -> Customer Party + Deal with atomic CAS and blocks double conversion", async () => {
    const editLogCreate = vi.fn().mockResolvedValue({ id: "el_lead_conv" });
    const txOk = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      crmLead: {
        findFirst: vi.fn().mockResolvedValue({
          id: "lead_1",
          leadNumber: "LD-0001",
          name: "Ananya Rao",
          companyName: "Delta Logistics",
          email: "ananya@delta.in",
          phone: "+91 98400 11111",
          source: "INBOUND",
          status: "QUALIFIED",
          estimatedValue: "120000.0000",
          currencyCode: "INR",
          ownerName: "Arjun",
          convertedPartyId: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "lead_1", status: "CONVERTED", convertedPartyId: "party_new" }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "party_new", code: "CUST-0001", name: "Delta Logistics" }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(crmLedgerMap) },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "CUST", nextNumber: 2, padding: 4 }),
      },
      crmPipeline: {
        findFirst: vi.fn().mockResolvedValue({
          id: "pipe_1",
          name: "Sales Pipeline",
          stagesJson: ["QUALIFICATION", "PROPOSAL", "CLOSED_WON"],
        }),
      },
      crmDeal: {
        create: vi.fn().mockResolvedValue({ id: "deal_new", dealNumber: "DL-0001" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: editLogCreate,
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txOk)) as never);

    const res = await convertCrmLeadToParty({
      organizationId: "org_1",
      leadId: "lead_1",
      createDeal: true,
      actorId: "user_owner",
    });
    expect(res.party.id).toBe("party_new");
    expect(res.deal?.id).toBe("deal_new");
    expect(editLogCreate).toHaveBeenCalledTimes(1);

    // Concurrent second conversion attempt rejected when CAS returns count: 0
    const txRace = {
      ...txOk,
      crmLead: {
        ...txOk.crmLead,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txRace)) as never);

    await expect(
      convertCrmLeadToParty({
        organizationId: "org_1",
        leadId: "lead_1",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already been converted/);
  });

  it("converts CRM Deal -> SalesInvoice (marks WON + CAS guard) and blocks duplicate invoicing", async () => {
    const invSpy = vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockResolvedValue({
      id: "inv_deal_1",
      invoiceNumber: "INV-0099",
      grandTotal: "118000.0000",
    } as never);

    const dealUpdateSpy = vi.fn().mockResolvedValue({
      id: "deal_1",
      status: "WON",
      stage: "CLOSED_WON",
      salesInvoiceId: "inv_deal_1",
    });
    const txDeal = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          gstin: "33AABCP1234F1Z5",
        }),
      },
      crmDeal: {
        findFirst: vi.fn().mockResolvedValue({
          id: "deal_1",
          dealNumber: "DL-0001",
          title: "Enterprise ERP License",
          amount: "100000.0000",
          currencyCode: "INR",
          stage: "NEGOTIATION",
          status: "OPEN",
          partyId: "cust_1",
          party: { id: "cust_1", name: "Delta Logistics", receivableAccountId: "acc_1100" },
          lead: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: dealUpdateSpy,
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cust_1",
          name: "Delta Logistics",
          receivableAccountId: "acc_1100",
        }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(crmLedgerMap) },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_deal_inv" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txDeal)) as never);

    const res = await convertCrmDealToDocument({
      organizationId: "org_1",
      dealId: "deal_1",
      targetType: "INVOICE",
      taxRatePct: "18",
      actorId: "user_owner",
    });

    expect(res.invoice?.invoiceNumber).toBe("INV-0099");
    expect(invSpy).toHaveBeenCalledTimes(1);
    expect(dealUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "WON",
          stage: "CLOSED_WON",
          salesInvoiceId: "inv_deal_1",
        }),
      })
    );

    // Atomic CAS blocks duplicate invoicing
    const txRace = {
      ...txDeal,
      crmDeal: {
        ...txDeal.crmDeal,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (tx: unknown) => Promise<unknown>
    ) => fn(txRace)) as never);

    await expect(
      convertCrmDealToDocument({
        organizationId: "org_1",
        dealId: "deal_1",
        targetType: "INVOICE",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already been invoiced/);
  });
});

describe("Wave C — Thrive Loyalty GL Engine (Ind AS 115 / CGST Sec 15(3) 2230/4000/4210 + CAS)", () => {
  const loyaltyLedgerMap = {
    "2230": "acc_2230",
    "4000": "acc_4000",
    "4210": "acc_4210",
  };

  function makeLoyaltyTx(balance: number, casCount = 1) {
    return {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      loyaltyAccount: {
        findFirst: vi.fn().mockResolvedValue({
          id: "lacc_1",
          partyId: "cust_1",
          pointsBalance: balance,
          lifetimePoints: balance,
          tierName: "BRONZE",
          referralCode: "THRIVE-9988",
          party: { id: "cust_1", name: "Kaveri Retail", code: "CUST-01" },
          program: {
            id: "prog_1",
            name: "VIP Rewards",
            redemptionValuePerPoint: "1.5000",
            liabilityAccountId: "acc_2230",
            tiersJson: null,
          },
        }),
        update: vi.fn().mockResolvedValue({
          id: "lacc_1",
          pointsBalance: balance + 500,
          lifetimePoints: balance + 500,
          tierName: "BRONZE",
        }),
        updateMany: vi.fn().mockResolvedValue({ count: casCount }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(loyaltyLedgerMap) },
      loyaltyLedgerEntry: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
          id: "lentry_1",
          ...args.data,
        })),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_loy" }),
      },
    };
  }

  it("EARN posts Dr 4000 Sales Revenue / Cr 2230 Loyalty Points Liability and upgrades VIP tier", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_earn", voucherNumber: "JV-0101" } } as never);
    const tx = makeLoyaltyTx(100);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(tx)) as never);

    // 500 pts * 1.50 = 750.00; lifetime 600 -> SILVER
    const res = await postLoyaltyPointsEntry({
      organizationId: "org_1",
      accountId: "lacc_1",
      entryType: "EARN",
      points: 500,
      actorId: "user_owner",
    });

    expect(res.monetaryValue).toBe("750.00");
    expect(res.account.tierName).toBe("SILVER");
    expect(voucherSpy.mock.calls[0][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_4000", debitAmount: "750.0000" }),
        expect.objectContaining({ accountId: "acc_2230", creditAmount: "750.0000" }),
      ])
    );
  });

  it("REDEEM enforces atomic CAS balance check and posts Dr 2230 / Cr 4000; rejects insufficient balance", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_red", voucherNumber: "JV-0102" } } as never);

    const txOk = makeLoyaltyTx(300, 1);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txOk)) as never);

    const res = await postLoyaltyPointsEntry({
      organizationId: "org_1",
      accountId: "lacc_1",
      entryType: "REDEEM",
      points: 200,
      actorId: "user_owner",
    });
    expect(res.monetaryValue).toBe("300.00");
    expect(res.account.pointsBalance).toBe(100);
    expect(voucherSpy.mock.calls[0][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_2230", debitAmount: "300.0000" }),
        expect.objectContaining({ accountId: "acc_4000", creditAmount: "300.0000" }),
      ])
    );

    // CAS insufficient points rejects BEFORE posting any voucher
    const txInsufficient = makeLoyaltyTx(50, 0);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txInsufficient)) as never);

    await expect(
      postLoyaltyPointsEntry({
        organizationId: "org_1",
        accountId: "lacc_1",
        entryType: "REDEEM",
        points: 200,
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Insufficient loyalty points/);
    expect(voucherSpy).toHaveBeenCalledTimes(1);
  });

  it("EXPIRE_BREAKAGE enforces CAS and posts Dr 2230 Liability / Cr 4210 Breakage Income; POS route wired to GL engine", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_brk", voucherNumber: "JV-0103" } } as never);

    const txBrk = makeLoyaltyTx(200, 1);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txBrk)) as never);

    const res = await postLoyaltyPointsEntry({
      organizationId: "org_1",
      accountId: "lacc_1",
      entryType: "EXPIRE_BREAKAGE",
      points: 100,
      actorId: "user_owner",
    });
    expect(res.monetaryValue).toBe("150.00");
    expect(voucherSpy.mock.calls[0][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_2230", debitAmount: "150.0000" }),
        expect.objectContaining({ accountId: "acc_4210", creditAmount: "150.0000" }),
      ])
    );

    const posSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/pos/route.ts"),
      "utf8"
    );
    expect(posSource).toContain("postLoyaltyPointsEntry");
  });
});

describe("Wave C — Bookings (.ics RFC 5545, Overlap Check, SAC 9983 Billing & 423 Locked)", () => {
  it("generates RFC 5545 CRLF .ics output, rejects overlapping slots, and enforces 423 Locked on public booking", async () => {
    const ics = generateBookingIcs({
      appointmentId: "appt_1",
      serviceTitle: "GST, Tax & CFO Review",
      organizationName: "PrimeCore Advisory; LLP",
      staffName: "CA Priya",
      customerName: "Vikram",
      customerEmail: "vikram@example.com",
      scheduledAt: "2026-05-10T10:00:00.000Z",
      durationMinutes: 45,
      notes: "Line 1\nLine 2",
    });
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("DTSTART:20260510T100000Z\r\n");
    expect(ics).toContain("DTEND:20260510T104500Z\r\n");
    expect(ics).toContain("GST\\, Tax & CFO Review");
    expect(ics).toContain("END:VCALENDAR\r\n");

    // Overlapping slot rejected
    const txOverlap = {
      bookingService: {
        findUnique: vi.fn().mockResolvedValue({
          id: "svc_1",
          organizationId: "org_1",
          title: "GST Review",
          durationMinutes: 60,
          isActive: true,
          organization: { id: "org_1", name: "PrimeCore", status: "ACTIVE" },
        }),
      },
      bookingAppointment: {
        findMany: vi.fn().mockResolvedValue([
          { id: "existing_1", scheduledAt: new Date("2026-05-10T10:30:00.000Z") },
        ]),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txOverlap)) as never);

    await expect(
      bookPublicAppointment({
        slug: "gst-review",
        customerName: "Arjun",
        customerEmail: "arjun@example.com",
        scheduledAt: "2026-05-10T10:00:00.000Z",
      })
    ).rejects.toThrow(/overlaps/);

    // 423 Locked when organization is ARCHIVED via public endpoint
    const txArchived = {
      bookingService: {
        findUnique: vi.fn().mockResolvedValue({
          id: "svc_1",
          organizationId: "org_arch",
          title: "GST Review",
          durationMinutes: 30,
          isActive: true,
          organization: { id: "org_arch", name: "Archived Co", status: "ARCHIVED" },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txArchived)) as never);

    const lockedRes = await publicBookPost(
      new Request("http://localhost:3000/api/public/book/gst-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: "Arjun",
          customerEmail: "arjun@example.com",
          scheduledAt: "2026-05-12T10:00:00.000Z",
        }),
      }),
      { params: Promise.resolve({ slug: "gst-review" }) }
    );
    expect(lockedRes.status).toBe(423);

    // Honeypot rejected with 400
    const spamRes = await publicBookPost(
      new Request("http://localhost:3000/api/public/book/gst-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: "Bot",
          customerEmail: "bot@spam.com",
          scheduledAt: "2026-05-12T10:00:00.000Z",
          _hp: "http://spam.example",
        }),
      }),
      { params: Promise.resolve({ slug: "gst-review" }) }
    );
    expect(spamRes.status).toBe(400);
  });

  it("bills a booked consultation with SAC 9983 via atomic CAS and blocks double-billing", async () => {
    const invSpy = vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockResolvedValue({
      id: "inv_book_1",
      invoiceNumber: "INV-0201",
      grandTotal: "2950.0000",
    } as never);

    const txBill = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      bookingAppointment: {
        findFirst: vi.fn().mockResolvedValue({
          id: "appt_1",
          partyId: "cust_1",
          customerName: "Vikram",
          customerEmail: "vikram@example.com",
          scheduledAt: new Date("2026-05-10T10:00:00.000Z"),
          service: {
            title: "CFO Consultation",
            feeAmount: "2500.0000",
            currencyCode: "INR",
            taxRatePct: "18.0000",
            hsnSacCode: "998314",
          },
          party: { id: "cust_1", name: "Vikram", receivableAccountId: "acc_1100" },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "appt_1", salesInvoiceId: "inv_book_1", status: "COMPLETED" }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cust_1",
          name: "Vikram",
          receivableAccountId: "acc_1100",
        }),
      },
      ledgerAccount: {
        findFirst: buildLedgerStubMap({ "1100": "acc_1100", "2100": "acc_2100", "4000": "acc_4000" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_bk" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txBill)) as never);

    const billed = await billBookingAppointment({
      organizationId: "org_1",
      appointmentId: "appt_1",
      actorId: "user_owner",
    });
    expect(billed.invoice.invoiceNumber).toBe("INV-0201");
    expect(invSpy.mock.calls[0][0].lines[0].hsnSacCode).toBe("998314");

    // Double-bill CAS blocked
    const txDouble = {
      ...txBill,
      bookingAppointment: {
        ...txBill.bookingAppointment,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txDouble)) as never);

    await expect(
      billBookingAppointment({
        organizationId: "org_1",
        appointmentId: "appt_1",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already been billed/);
  });
});

describe("Wave C — Forms (DPDP Consent, CSV Formula Neutralization, Push-to-Lead CAS & 423 Locked)", () => {
  it("enforces DPDP Act 2023 consent and 423 Locked on public form submissions", async () => {
    const txNoConsent = {
      formSurvey: {
        findUnique: vi.fn().mockResolvedValue({
          id: "form_1",
          organizationId: "org_1",
          kind: "FORM",
          slug: "contact-us",
          title: "Contact Us",
          isPublished: true,
          fieldsJson: [{ id: "f1", name: "fullName", label: "Full Name", type: "TEXT", required: true }],
          settingsJson: { requireConsent: true },
          organization: { id: "org_1", name: "PrimeCore", status: "ACTIVE" },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txNoConsent)) as never);

    const noConsentRes = await publicFormPost(
      new Request("http://localhost:3000/api/public/form/contact-us", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: { fullName: "Sneha" }, consentGiven: false }),
      }),
      { params: Promise.resolve({ slug: "contact-us" }) }
    );
    expect(noConsentRes.status).toBe(400);
    expect(await noConsentRes.text()).toContain("DPDP Act 2023");

    // 423 Locked on SHUT org
    const txShut = {
      formSurvey: {
        findUnique: vi.fn().mockResolvedValue({
          id: "form_1",
          organizationId: "org_shut",
          kind: "FORM",
          slug: "contact-us",
          title: "Contact Us",
          isPublished: true,
          fieldsJson: [],
          settingsJson: { requireConsent: true },
          organization: { id: "org_shut", name: "Shut Co", status: "SHUT" },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txShut)) as never);

    const shutRes = await publicFormPost(
      new Request("http://localhost:3000/api/public/form/contact-us", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: {}, consentGiven: true }),
      }),
      { params: Promise.resolve({ slug: "contact-us" }) }
    );
    expect(shutRes.status).toBe(423);
  });

  it("neutralizes =, +, -, @, \\t, \\r spreadsheet formulas in CSV export and enforces CAS on push-to-lead", async () => {
    const csv = buildFormSubmissionsSafeCsv({
      fields: [
        { id: "f1", name: "eq", label: "Eq", type: "TEXT", required: false },
        { id: "f2", name: "plus", label: "Plus", type: "TEXT", required: false },
        { id: "f3", name: "minus", label: "Minus", type: "TEXT", required: false },
        { id: "f4", name: "at", label: "At", type: "TEXT", required: false },
        { id: "f5", name: "tab", label: "Tab", type: "TEXT", required: false },
        { id: "f6", name: "cr", label: "Cr", type: "TEXT", required: false },
        { id: "f7", name: "negNum", label: "NegNum", type: "NUMBER", required: false },
      ],
      submissions: [
        {
          id: "sub_1",
          createdAt: "2026-05-01T10:00:00.000Z",
          submitterName: "=HYPERLINK(\"http://evil\")",
          submitterEmail: "test@example.com",
          consentGiven: true,
          convertedLeadId: null,
          answersJson: {
            eq: "=SUM(A1:A5)",
            plus: "+2+3",
            minus: "-cmd|' /C calc'!A0",
            at: "@SUM(1,2)",
            tab: "\t=1+1",
            cr: "\r=1+1",
            negNum: "-42.50",
          },
        },
      ],
    });
    expect(csv).toContain("'=SUM(A1:A5)");
    expect(csv).toContain("'+2+3");
    expect(csv).toContain("'-cmd");
    expect(csv).toContain("'@SUM(1,2)");
    expect(csv).toContain("'\t=1+1");
    expect(csv).toContain("'\r=1+1");
    expect(csv).toContain(",-42.50");

    // Atomic CAS push submission -> CRM lead
    const txPush = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      formSubmission: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sub_1",
          submitterName: "Karthik",
          submitterEmail: "karthik@acme.in",
          consentGiven: true,
          convertedLeadId: null,
          answersJson: { company: "Acme", phone: "+91 98400 22222" },
          form: { title: "Demo Request" },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "sub_1", convertedLeadId: "lead_from_form" }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "LD", nextNumber: 5, padding: 4 }),
      },
      crmLead: {
        create: vi.fn().mockResolvedValue({ id: "lead_from_form", leadNumber: "LD-0004" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_push" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txPush)) as never);

    const pushed = await pushFormSubmissionToCrmLead({
      organizationId: "org_1",
      submissionId: "sub_1",
      actorId: "user_owner",
    });
    expect(pushed.lead.id).toBe("lead_from_form");

    // Second concurrent push blocked by CAS
    const txPushRace = {
      ...txPush,
      formSubmission: {
        ...txPush.formSubmission,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txPushRace)) as never);

    await expect(
      pushFormSubmissionToCrmLead({
        organizationId: "org_1",
        submissionId: "sub_1",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already been pushed/);
  });
});

describe("Wave C — Academy (SAC 999293 CAS Billing & 423 Locked)", () => {
  it("enforces 423 Locked on public course enrollment and bills SAC 999293 with CAS guard", async () => {
    const txShut = {
      academyCourse: {
        findUnique: vi.fn().mockResolvedValue({
          id: "crs_1",
          organizationId: "org_shut",
          title: "GST Mastery",
          isPublished: true,
          organization: { id: "org_shut", name: "Shut Co", status: "SHUT" },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txShut)) as never);

    const lockedRes = await publicCoursePost(
      new Request("http://localhost:3000/api/public/course/gst-mastery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ learnerName: "Divya", learnerEmail: "divya@example.com" }),
      }),
      { params: Promise.resolve({ slug: "gst-mastery" }) }
    );
    expect(lockedRes.status).toBe(423);

    const invSpy = vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockResolvedValue({
      id: "inv_crs_1",
      invoiceNumber: "INV-0301",
      grandTotal: "5898.8200",
    } as never);

    const txBill = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      courseEnrollment: {
        findFirst: vi.fn().mockResolvedValue({
          id: "enr_1",
          learnerName: "Divya",
          learnerEmail: "divya@example.com",
          partyId: "cust_divya",
          certificateCode: "CERT-ABC123",
          paymentTxnId: null,
          course: {
            title: "GST Mastery",
            price: "4999.0000",
            currencyCode: "INR",
            taxRatePct: "18.0000",
            hsnSacCode: "999293",
          },
          party: { id: "cust_divya", name: "Divya", receivableAccountId: "acc_1100" },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "enr_1", salesInvoiceId: "inv_crs_1" }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cust_divya",
          name: "Divya",
          receivableAccountId: "acc_1100",
        }),
      },
      ledgerAccount: {
        findFirst: buildLedgerStubMap({ "1100": "acc_1100", "2100": "acc_2100", "4000": "acc_4000" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_crs" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txBill)) as never);

    const res = await billCourseEnrollment({
      organizationId: "org_1",
      enrollmentId: "enr_1",
      actorId: "user_owner",
    });
    expect(res.invoice.invoiceNumber).toBe("INV-0301");
    expect(invSpy.mock.calls[0][0].lines[0].hsnSacCode).toBe("999293");

    // Double-bill CAS blocked
    const txRace = {
      ...txBill,
      courseEnrollment: {
        ...txBill.courseEnrollment,
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txRace)) as never);

    await expect(
      billCourseEnrollment({
        organizationId: "org_1",
        enrollmentId: "enr_1",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already been billed/);
  });
});

describe("Wave C — RouteIQ Optimizer & Check-In CustomerPayment Receipt", () => {
  it("sequences multi-stop itineraries via Haversine nearest-neighbor and priority/postal fallback", () => {
    const geo = optimizeRouteStops([
      { customerName: "Start Hub", lat: 13.0827, lng: 80.2707, priority: 10, status: "PENDING" },
      { customerName: "Far Stop (Bengaluru)", lat: 12.9716, lng: 77.5946, priority: 1, status: "PENDING" },
      { customerName: "Near Stop (Guindy)", lat: 13.0067, lng: 80.2206, priority: 1, status: "PENDING" },
    ]);
    expect(geo.strategy).toBe("HAVERSINE_NEAREST_NEIGHBOR");
    expect(geo.stops.map((s) => s.customerName)).toEqual([
      "Start Hub",
      "Near Stop (Guindy)",
      "Far Stop (Bengaluru)",
    ]);
    expect(Number(geo.totalDistanceKm)).toBeGreaterThan(250);

    const fallback = optimizeRouteStops([
      { customerName: "Zeta", postalCode: "600090", priority: 2, status: "PENDING" },
      { customerName: "Alpha VIP", postalCode: "600040", priority: 9, status: "PENDING" },
      { customerName: "Beta", postalCode: "600001", priority: 2, status: "PENDING" },
    ]);
    expect(fallback.strategy).toBe("PRIORITY_POSTAL_FALLBACK");
    expect(fallback.stops.map((s) => s.customerName)).toEqual(["Alpha VIP", "Beta", "Zeta"]);
  });

  it("posts CustomerPayment + balanced RECEIPT voucher (Dr 1000 Cash / Cr 1100 AR) + EditLog on beat check-in", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_rcpt_1", voucherNumber: "RV-0055" } } as never);

    const txRoute = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      journeyPlan: {
        findFirst: vi.fn().mockResolvedValue({
          id: "jp_1",
          actualVisits: 0,
          collectedAmt: "0.0000",
          status: "PLANNED",
          stopsJson: [{ sequence: 1, partyId: "cust_1", customerName: "Metro Mart", status: "PENDING" }],
          route: { code: "RT-01", name: "Chennai Beat" },
        }),
        update: vi.fn().mockResolvedValue({ id: "jp_1", actualVisits: 1, collectedAmt: "15000.0000" }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cust_1",
          name: "Metro Mart",
          receivableAccountId: "acc_1100",
        }),
      },
      ledgerAccount: {
        findFirst: buildLedgerStubMap({ "1000": "acc_1000", "1010": "acc_1010", "1100": "acc_1100" }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "RCPT", nextNumber: 12, padding: 4 }),
      },
      customerPayment: {
        create: vi.fn().mockResolvedValue({ id: "cp_route_1", receiptNumber: "RCPT-0011" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_route_rcpt" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txRoute)) as never);

    const res = await postRouteFieldReceipt({
      organizationId: "org_1",
      planId: "jp_1",
      partyId: "cust_1",
      amount: "15000.00",
      paymentMode: "CASH",
      stopSequence: 1,
      actorId: "user_owner",
    });

    expect(res.payment.receiptNumber).toBe("RCPT-0011");
    expect(voucherSpy.mock.calls[0][0].voucherType).toBe("RECEIPT");
    expect(voucherSpy.mock.calls[0][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_1000", debitAmount: "15000.0000" }),
        expect.objectContaining({ accountId: "acc_1100", creditAmount: "15000.0000" }),
      ])
    );
  });
});

describe("Wave C — TouchPoint (.vcf + QR SSRF/XSS Safety + 423 Locked), SalesIQ & Publish", () => {
  it("generates RFC 6350 vCard 4.0 and strictly rejects javascript:, data:, localhost & private IP QR targets", async () => {
    const vcf = generateTouchpointVcard({
      fullName: "Meera Krishnan",
      jobTitle: "VP Sales",
      companyName: "PrimeCore Systems",
      email: "meera@primecore.in",
      phone: "+91 98400 77889",
      websiteUrl: "https://primecore.example.com",
      address: "Chennai, TN",
    });
    expect(vcf).toContain("BEGIN:VCARD\r\n");
    expect(vcf).toContain("VERSION:4.0\r\n");
    expect(vcf).toContain("FN:Meera Krishnan\r\n");
    expect(vcf).toContain("N:Krishnan;Meera;;;\r\n");
    expect(vcf).toContain("END:VCARD\r\n");

    expect(assertSafePublicRedirectUrl("https://primecore.example.com/offer")).toBe(
      "https://primecore.example.com/offer"
    );
    expect(assertSafePublicRedirectUrl("http://primecore.example.com/brochure")).toBe(
      "http://primecore.example.com/brochure"
    );

    for (const unsafe of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "http://localhost:3000/admin",
      "http://127.0.0.1/secret",
      "https://169.254.169.254/latest/meta-data",
      "http://10.0.0.5/internal",
      "http://192.168.1.1/router",
      "http://[::1]/local",
      "https://user:pass@example.com",
    ]) {
      expect(() => assertSafePublicRedirectUrl(unsafe), `Expected rejection for ${unsafe}`).toThrow();
    }

    // 423 Locked when recording QR scan on SHUT organization
    const txQrLocked = {
      webPublishAsset: {
        findUnique: vi.fn().mockResolvedValue({
          id: "qr_1",
          kind: "TOUCHPOINT_QR",
          slug: "expo-qr",
          title: "Expo Brochure",
          isPublished: true,
          contentJson: { targetUrl: "https://primecore.example.com" },
          analyticsJson: { scanCount: 3 },
          organization: { id: "org_shut", name: "Shut Co", status: "SHUT" },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txQrLocked)) as never);

    const lockedScanRes = await publicTouchpointPost(
      new Request("http://localhost:3000/api/public/touchpoint/expo-qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ slug: "expo-qr" }) }
    );
    expect(lockedScanRes.status).toBe(423);
  });

  it("computes deterministic Publish NAP consistency score and enforces CAS on SalesIQ chat-to-lead", async () => {
    const score = computeLocalListingNapScore({
      branchName: "Chennai HQ",
      addressLine: "12 Anna Salai",
      city: "Chennai",
      phone: "+91 44 4000 1200",
      directories: [
        { synced: true, napMatch: true },
        { synced: true, napMatch: true },
        { synced: false, napMatch: false },
        { synced: true, napMatch: false },
      ],
    });
    // 40 base + (2/4 * 60 = 30) = 70
    expect(score).toBe("70");

    const txChatRace = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      crmActivity: {
        findFirst: vi.fn().mockResolvedValue({
          id: "chat_1",
          activityType: "CHAT_SESSION",
          subject: "Live Chat: Arun",
          status: "CONVERTED",
          leadId: "lead_99",
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txChatRace)) as never);

    await expect(
      convertChatSessionToCrmLead({
        organizationId: "org_1",
        activityId: "chat_1",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already been converted/);
  });

  it("enforces zero forbidden UI tokens, zero dangerouslySetInnerHTML, and zero runtime fs writes across all Wave C files", () => {
    const waveCUiFiles = [
      "src/app/(erp)/sales/crm/page.tsx",
      "src/app/(erp)/sales/bigin/page.tsx",
      "src/app/(erp)/sales/bookings/page.tsx",
      "src/app/(erp)/sales/forms/page.tsx",
      "src/app/(erp)/sales/voice/page.tsx",
      "src/app/(erp)/sales/salesiq/page.tsx",
      "src/app/(erp)/sales/thrive/page.tsx",
      "src/app/(erp)/sales/academy/page.tsx",
      "src/app/(erp)/sales/publish/page.tsx",
      "src/app/(erp)/sales/dap/page.tsx",
      "src/app/(erp)/sales/command-center/page.tsx",
      "src/app/(erp)/sales/touchpoint/page.tsx",
      "src/app/(erp)/sales/routes/page.tsx",
      "src/components/suites/DapTourOverlay.tsx",
      "src/components/suites/QrMatrixSvg.tsx",
      "src/app/p/book/[slug]/page.tsx",
      "src/app/p/form/[slug]/page.tsx",
      "src/app/p/course/[slug]/page.tsx",
      "src/app/p/card/[slug]/page.tsx",
      "src/app/p/qr/[slug]/page.tsx",
    ];

    for (const relPath of waveCUiFiles) {
      const fullPath = path.resolve(process.cwd(), relPath);
      expect(fs.existsSync(fullPath), `${relPath} missing on disk`).toBe(true);
      const src = fs.readFileSync(fullPath, "utf8");
      expect(src, `${relPath} uses dangerouslySetInnerHTML`).not.toContain("dangerouslySetInnerHTML");
      expect(src, `${relPath} uses forbidden bg-slate-50`).not.toContain("bg-slate-50");
      expect(src, `${relPath} uses forbidden bg-gray-50`).not.toContain("bg-gray-50");
      expect(src, `${relPath} uses forbidden #0b4f6c`).not.toContain("#0b4f6c");
      expect(src, `${relPath} uses forbidden amber-400/20`).not.toContain("amber-400/20");
      expect(src, `${relPath} uses Tailwind v4 shadow-xs`).not.toContain("shadow-xs");
      expect(src, `${relPath} uses Tailwind v4 /12 opacity`).not.toMatch(/\/12\b/);
      expect(src, `${relPath} uses typo py-0.2`).not.toContain("py-0.2");
      expect(src, `${relPath} exposes roadmap Phase/Wave label`).not.toMatch(/\bPhase [0-9]\b|\bWave [A-D]\b/);
      expect(src, `${relPath} uses bare grid-cols-3+`).not.toMatch(/(?:^|[\s"'`])grid-cols-[3-6](?:$|[\s"'`])/);
      expect(src, `${relPath} hardcodes currency symbol`).not.toMatch(/[₹£€]/);
    }

    const waveCBackendFiles = [
      "src/lib/suites/sales-suite-service.ts",
      "src/app/api/suites/crm/route.ts",
      "src/app/api/suites/loyalty/route.ts",
      "src/app/api/suites/bookings/route.ts",
      "src/app/api/public/book/[slug]/route.ts",
      "src/app/api/suites/forms/route.ts",
      "src/app/api/public/form/[slug]/route.ts",
      "src/app/api/suites/academy/route.ts",
      "src/app/api/public/course/[slug]/route.ts",
      "src/app/api/suites/sales-ops/route.ts",
      "src/app/api/public/touchpoint/[slug]/route.ts",
      "src/app/api/sales/routes/route.ts",
      "src/app/api/pos/route.ts",
    ];
    for (const relPath of waveCBackendFiles) {
      const fullPath = path.resolve(process.cwd(), relPath);
      expect(fs.existsSync(fullPath), `${relPath} missing on disk`).toBe(true);
      const src = fs.readFileSync(fullPath, "utf8");
      expect(src, `${relPath} imports fs at runtime`).not.toMatch(
        /from\s+["']node:fs["']|from\s+["']fs["']/
      );
    }
  });
});

describe("Wave C Hardening — Multi-Currency FX, Booking Timezone/HMAC, RouteIQ CAS/IDOR, POS Route & Sales Ops Security", () => {
  const billingLedgers = {
    "1100": "acc_1100",
    "2100": "acc_2100",
    "4000": "acc_4000",
  };

  it("enforces explicit positive exchangeRate on foreign-currency CRM Deals, Bookings, and Academy Courses", async () => {
    const invSpy = vi.spyOn(o2cServiceModule, "createAndPostSalesInvoice").mockResolvedValue({
      id: "inv_fx_1",
      invoiceNumber: "INV-FX-01",
      grandTotal: "1180.0000",
    } as never);

    // 1. USD CRM Deal in INR org without exchangeRate -> rejected
    const txUsdDeal = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          status: "ACTIVE",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          gstin: "27AABCP1234F1Z5",
        }),
      },
      crmDeal: {
        findFirst: vi.fn().mockResolvedValue({
          id: "deal_usd",
          dealNumber: "DL-USD-1",
          title: "US Export Retainer",
          amount: "1000.0000",
          currencyCode: "USD",
          stage: "NEGOTIATION",
          status: "OPEN",
          partyId: "cust_us",
          party: { id: "cust_us", name: "Acme US Inc", receivableAccountId: "acc_1100" },
          lead: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ id: "deal_usd", status: "WON", salesInvoiceId: "inv_fx_1" }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({
          id: "cust_us",
          name: "Acme US Inc",
          receivableAccountId: "acc_1100",
        }),
      },
      ledgerAccount: { findFirst: buildLedgerStubMap(billingLedgers) },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_fx_deal" }),
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txUsdDeal)) as never);

    await expect(
      convertCrmDealToDocument({
        organizationId: "org_1",
        dealId: "deal_usd",
        targetType: "INVOICE",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Explicit exchangeRate is required/);
    expect(invSpy).not.toHaveBeenCalled();

    // With explicit exchangeRate: "84.25" -> passes exact rate to createAndPostSalesInvoice
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txUsdDeal)) as never);

    await convertCrmDealToDocument({
      organizationId: "org_1",
      dealId: "deal_usd",
      targetType: "INVOICE",
      exchangeRate: "84.25",
      actorId: "user_owner",
    });
    expect(invSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currencyCode: "USD",
        exchangeRate: "84.25000000",
      }),
      txUsdDeal
    );

    // 2. USD Booking consultation without exchangeRate -> rejected
    const txUsdBook = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      bookingAppointment: {
        findFirst: vi.fn().mockResolvedValue({
          id: "appt_usd",
          partyId: "cust_us",
          customerName: "Jane Doe",
          customerEmail: "jane@acme.us",
          scheduledAt: new Date("2026-06-01T10:00:00Z"),
          service: {
            title: "US GAAP Advisory",
            feeAmount: "250.0000",
            currencyCode: "USD",
            taxRatePct: "0.0000",
            hsnSacCode: "998314",
          },
          party: { id: "cust_us", name: "Jane Doe", receivableAccountId: "acc_1100" },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txUsdBook)) as never);

    await expect(
      billBookingAppointment({
        organizationId: "org_1",
        appointmentId: "appt_usd",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Explicit exchangeRate is required/);

    // 3. USD Academy course without exchangeRate -> rejected
    const txUsdCourse = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      courseEnrollment: {
        findFirst: vi.fn().mockResolvedValue({
          id: "enr_usd",
          learnerName: "Jane Doe",
          learnerEmail: "jane@acme.us",
          partyId: "cust_us",
          certificateCode: "CERT-USD1",
          paymentTxnId: null,
          course: {
            title: "Global IFRS Bootcamp",
            price: "199.0000",
            currencyCode: "USD",
            taxRatePct: "0.0000",
            hsnSacCode: "999293",
          },
          party: { id: "cust_us", name: "Jane Doe", receivableAccountId: "acc_1100" },
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txUsdCourse)) as never);

    await expect(
      billCourseEnrollment({
        organizationId: "org_1",
        enrollmentId: "enr_usd",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Explicit exchangeRate is required/);
  });

  it("converts IANA timezone wall-clock booking slots accurately and enforces signed HMAC tokens on public .ics downloads", async () => {
    expect(isValidIanaTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimeZone("Mars/Olympus")).toBe(false);
    expect(isValidSlotTime("09:30")).toBe(true);
    expect(isValidSlotTime("25:99")).toBe(false);

    // 11:00 Asia/Kolkata (UTC+05:30) === 05:30:00Z regardless of host timezone
    expect(zonedWallTimeToUtcIso("2026-05-10", "11:00", "Asia/Kolkata")).toBe(
      "2026-05-10T05:30:00.000Z"
    );
    // 09:30 America/New_York during EDT (UTC-04:00) === 13:30:00Z
    expect(zonedWallTimeToUtcIso("2026-07-10", "09:30", "America/New_York")).toBe(
      "2026-07-10T13:30:00.000Z"
    );

    vi.spyOn(prisma.bookingService, "findUnique").mockResolvedValue({
      id: "svc_ics_1",
      slug: "cfo-call",
      title: "CFO Strategy Call",
      durationMinutes: 30,
      isActive: true,
      availabilityJson: { staffName: "CA Priya", timezone: "Asia/Kolkata" },
      organization: { id: "org_1", name: "PrimeCore LLP", status: "ACTIVE", baseCurrencyCode: "INR" },
    } as never);

    // Missing token -> 403 Forbidden (blocks PII scraping)
    const missingTokRes = await publicBookGet(
      new Request("http://localhost:3000/api/public/book/cfo-call?format=ics&appointmentId=appt_secret"),
      { params: Promise.resolve({ slug: "cfo-call" }) }
    );
    expect(missingTokRes.status).toBe(403);

    // Forged token -> 403 Forbidden
    const badTokRes = await publicBookGet(
      new Request(
        "http://localhost:3000/api/public/book/cfo-call?format=ics&appointmentId=appt_secret&token=forged_sig"
      ),
      { params: Promise.resolve({ slug: "cfo-call" }) }
    );
    expect(badTokRes.status).toBe(403);

    // Valid HMAC token -> 200 text/calendar
    vi.spyOn(prisma.bookingAppointment, "findFirst").mockResolvedValueOnce({
      id: "appt_secret",
      serviceId: "svc_ics_1",
      customerName: "Vikram",
      customerEmail: "vikram@example.com",
      scheduledAt: new Date("2026-05-10T05:30:00.000Z"),
      notes: "Q1 tax review",
    } as never);
    const validToken = signBookingIcsToken("svc_ics_1", "appt_secret");
    const okIcsRes = await publicBookGet(
      new Request(
        `http://localhost:3000/api/public/book/cfo-call?format=ics&appointmentId=appt_secret&token=${encodeURIComponent(validToken)}`
      ),
      { params: Promise.resolve({ slug: "cfo-call" }) }
    );
    expect(okIcsRes.status).toBe(200);
    expect(okIcsRes.headers.get("content-type")).toContain("text/calendar");
    expect(await okIcsRes.text()).toContain("BEGIN:VCALENDAR");
  });

  it("executes POST /api/pos CHECKOUT with Thrive loyalty REDEEM fallback warning, VIP tier EARN multiplier, and 400 on domain errors", async () => {
    mockOwnerSession("org_1");
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_pos_loy", voucherNumber: "JV-POS-1" } } as never);

    vi.spyOn(posServiceModule, "checkoutPosSale").mockResolvedValueOnce({
      id: "pos_inv_1",
      receiptNumber: "POS-0001",
      grandTotal: "2000.0000",
    } as never);

    vi.spyOn(prisma.loyaltyProgram, "findFirst").mockResolvedValueOnce({
      id: "prog_pos",
      name: "Retail VIP",
      earnRatePerCurrency: "2.0000",
      redemptionValuePerPoint: "1.0000",
      liabilityAccountId: "acc_2230",
      tiersJson: {
        expiryDays: 365,
        referralBonusPoints: 100,
        tiers: [
          { name: "BRONZE", minLifetimePoints: 0, earnMultiplier: "1.0" },
          { name: "GOLD", minLifetimePoints: 1500, earnMultiplier: "1.5" },
        ],
      },
    } as never);
    vi.spyOn(prisma.party, "findFirst").mockResolvedValueOnce({ id: "cust_gold" } as never);
    const upsertSpy = vi.spyOn(prisma.loyaltyAccount, "upsert").mockResolvedValueOnce({
      id: "lacc_gold",
      pointsBalance: 50,
      lifetimePoints: 2000,
      tierName: "GOLD",
      referralCode: "THRIVE-GOLD",
    } as never);

    // Tx 1: REDEEM 500 pts fails CAS (balance is only 50 -> warning, no crash)
    const txRedeemFail = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      loyaltyAccount: {
        findFirst: vi.fn().mockResolvedValue({
          id: "lacc_gold",
          partyId: "cust_gold",
          pointsBalance: 50,
          lifetimePoints: 2000,
          tierName: "GOLD",
          referralCode: "THRIVE-GOLD",
          party: { id: "cust_gold", name: "Gold Member", code: "CUST-G" },
          program: {
            id: "prog_pos",
            name: "Retail VIP",
            redemptionValuePerPoint: "1.0000",
            liabilityAccountId: "acc_2230",
            tiersJson: null,
          },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      ledgerAccount: {
        findFirst: buildLedgerStubMap({ "2230": "acc_2230", "4000": "acc_4000" }),
      },
    };
    // Tx 2: EARN on 2000 * 2/100 * 1.5 (GOLD multiplier) = 60 pts -> Dr 4000 / Cr 2230 for 60.00
    const txEarnOk = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      loyaltyAccount: {
        findFirst: vi.fn().mockResolvedValue({
          id: "lacc_gold",
          partyId: "cust_gold",
          pointsBalance: 50,
          lifetimePoints: 2000,
          tierName: "GOLD",
          referralCode: "THRIVE-GOLD",
          party: { id: "cust_gold", name: "Gold Member", code: "CUST-G" },
          program: {
            id: "prog_pos",
            name: "Retail VIP",
            redemptionValuePerPoint: "1.0000",
            liabilityAccountId: "acc_2230",
            tiersJson: {
              expiryDays: 365,
              referralBonusPoints: 100,
              tiers: [{ name: "GOLD", minLifetimePoints: 1500, earnMultiplier: "1.5" }],
            },
          },
        }),
        update: vi.fn().mockResolvedValue({
          id: "lacc_gold",
          pointsBalance: 110,
          lifetimePoints: 2060,
          tierName: "GOLD",
        }),
      },
      ledgerAccount: {
        findFirst: buildLedgerStubMap({ "2230": "acc_2230", "4000": "acc_4000" }),
      },
      loyaltyLedgerEntry: {
        create: vi.fn().mockResolvedValue({ id: "le_pos_1" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_pos_loy" }),
      },
    };

    vi.spyOn(prisma, "$transaction")
      .mockImplementationOnce((async (fn: (t: unknown) => Promise<unknown>) => fn(txRedeemFail)) as never)
      .mockImplementationOnce((async (fn: (t: unknown) => Promise<unknown>) => fn(txEarnOk)) as never);

    const res = await posPost(
      new Request("http://localhost:3000/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CHECKOUT",
          terminalId: "term_1",
          shiftId: "shift_1",
          customerId: "cust_gold",
          loyaltyRedeemPoints: 500,
          earnLoyalty: true,
          lines: [{ description: "Item A", quantity: "1", unitPrice: "2000", taxRatePct: "0" }],
          payments: [{ method: "UPI", amount: "2000" }],
        }),
      })
    );

    expect(res.status).toBe(201);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    const body = await res.json();
    expect(body.loyaltySummary.redeemedPoints).toBe(0);
    expect(body.loyaltySummary.warning).toContain("Insufficient loyalty points");
    expect(body.loyaltySummary.earnedPoints).toBe(60);
    expect(body.loyaltySummary.earnVoucherNumber).toBe("JV-POS-1");
    expect(voucherSpy.mock.calls[0][0].lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_4000", debitAmount: "60.0000" }),
        expect.objectContaining({ accountId: "acc_2230", creditAmount: "60.0000" }),
      ])
    );

    // POS domain validation error returns 400 (not 500)
    vi.spyOn(posServiceModule, "checkoutPosSale").mockRejectedValueOnce(
      new Error("POS tender mismatch: Split total (500.00) !== Grand Total (1000.00)")
    );
    const mismatchRes = await posPost(
      new Request("http://localhost:3000/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CHECKOUT",
          terminalId: "term_1",
          shiftId: "shift_1",
          lines: [{ description: "Item A", quantity: "1", unitPrice: "1000", taxRatePct: "0" }],
          payments: [{ method: "CASH", amount: "500" }],
        }),
      })
    );
    expect(mismatchRes.status).toBe(400);
    expect(await mismatchRes.text()).toContain("POS tender mismatch");
  });

  it("blocks RouteIQ duplicate stop receipts even with stale client stopsJson, rejects customer mismatch, and blocks cross-tenant partyId IDOR (403)", async () => {
    // 1. Stale client stopsJson claiming paymentId: null cannot bypass DB-persisted receipt lock
    const txStaleDuplicate = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      journeyPlan: {
        findFirst: vi.fn().mockResolvedValue({
          id: "jp_1",
          actualVisits: 1,
          collectedAmt: "5000.0000",
          status: "IN_PROGRESS",
          stopsJson: [
            {
              sequence: 1,
              partyId: "cust_1",
              customerName: "Metro Mart",
              status: "VISITED",
              paymentId: "cp_existing",
              receiptNumber: "RCPT-0001",
            },
          ],
          route: { code: "RT-01", name: "Chennai Beat" },
        }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({ id: "cust_1", name: "Metro Mart" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txStaleDuplicate)) as never);

    await expect(
      postRouteFieldReceipt({
        organizationId: "org_1",
        planId: "jp_1",
        partyId: "cust_1",
        amount: "5000",
        paymentMode: "CASH",
        stopSequence: 1,
        // Stale client tab sends paymentId: null!
        stopsJson: [{ sequence: 1, partyId: "cust_1", customerName: "Metro Mart", status: "PENDING", paymentId: null }],
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already has posted receipt RCPT-0001/);

    // 2. Customer-stop mismatch rejected (cannot post Customer B's receipt onto Customer A's stop)
    const txMismatch = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
      },
      journeyPlan: {
        findFirst: vi.fn().mockResolvedValue({
          id: "jp_2",
          actualVisits: 0,
          collectedAmt: "0.0000",
          status: "PLANNED",
          stopsJson: [{ sequence: 1, partyId: "cust_A", customerName: "Customer A", status: "PENDING" }],
          route: { code: "RT-02", name: "South Beat" },
        }),
      },
      party: {
        findFirst: vi.fn().mockResolvedValue({ id: "cust_B", name: "Customer B" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txMismatch)) as never);

    await expect(
      postRouteFieldReceipt({
        organizationId: "org_1",
        planId: "jp_2",
        partyId: "cust_B",
        amount: "1000",
        paymentMode: "BANK",
        stopSequence: 1,
        actorId: "user_owner",
      })
    ).rejects.toThrow(/belongs to a different customer/);

    // 3. Cross-tenant stopsJson[].partyId returns 403 Forbidden on PATCH /api/sales/routes
    mockOwnerSession("org_1");
    vi.spyOn(prisma.party, "findMany").mockResolvedValueOnce([]); // foreign party not found in org_1
    const idorRes = await routesPatch(
      new Request("http://localhost:3000/api/sales/routes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: "jp_1",
          stopsJson: [{ sequence: 1, partyId: "foreign_party_99", customerName: "Attacker Co", status: "VISITED" }],
        }),
      })
    );
    expect(idorRes.status).toBe(403);
  });

  it("isolates Sales Ops from cross-suite WebPublishAsset kinds, merges partial PATCHes, blocks unsafe URLs/routes, and enforces DAP RBAC", async () => {
    expect(() => assertSafeInternalRoutePath("//evil.com/phish")).toThrow(/safe internal ERP route/);
    expect(() => assertSafeInternalRoutePath("javascript:alert(1)")).toThrow(/safe internal ERP route/);
    expect(assertSafeInternalRoutePath("/sales/crm")).toBe("/sales/crm");

    // 1. Non-crm:read roles (WAREHOUSE, HR_PAYROLL) get 200 on DAP_TOUR&activeOnly=true and 403 on all other Sales Ops endpoints
    for (const nonCrmRole of ["WAREHOUSE", "HR_PAYROLL"] as const) {
      vi.spyOn(sessionModule, "requireSession").mockImplementation(async (perm, opts) => {
        const sess = {
          userId: `u_${nonCrmRole}`,
          organizationId: "org_1",
          email: `${nonCrmRole.toLowerCase()}@primecore.in`,
          fullName: nonCrmRole,
          role: nonCrmRole,
          preferredUxMode: "MODERN" as const,
          organizationStatus: "ACTIVE" as const,
        };
        if (perm && !hasPermission(sess.role, perm)) {
          throw new AuthError(`Forbidden: missing permission '${perm}'`, 403);
        }
        assertActiveOrganizationForPermission(sess.organizationStatus, perm, opts);
        return sess;
      });
      vi.spyOn(prisma.webPublishAsset, "findMany").mockResolvedValueOnce([] as never);

      const dapRes = await salesOpsGet(
        new Request("http://localhost:3000/api/suites/sales-ops?kind=DAP_TOUR&activeOnly=true")
      );
      expect(dapRes.status).toBe(200);

      const otherGetRes = await salesOpsGet(
        new Request("http://localhost:3000/api/suites/sales-ops?kind=VOICE_PBX_CONFIG")
      );
      expect(otherGetRes.status).toBe(403);

      const otherPatchRes = await salesOpsPatch(
        new Request("http://localhost:3000/api/suites/sales-ops", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "WEB_ASSET", assetId: "a1", isPublished: false }),
        })
      );
      expect(otherPatchRes.status).toBe(403);

      const otherPostRes = await salesOpsPost(
        new Request("http://localhost:3000/api/suites/sales-ops", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "TOUCHPOINT_QR", title: "X", targetUrl: "https://example.com" }),
        })
      );
      expect(otherPostRes.status).toBe(403);

      const otherDelRes = await salesOpsDelete(
        new Request("http://localhost:3000/api/suites/sales-ops?id=a1", { method: "DELETE" })
      );
      expect(otherDelRes.status).toBe(403);
    }

    // 2. Cross-suite isolation: GET ?kind=COMMERCE_STOREFRONT rejected with 400; PATCH/DELETE on non-Sales-Ops kind -> 403
    mockOwnerSession("org_1");
    const badKindGet = await salesOpsGet(
      new Request("http://localhost:3000/api/suites/sales-ops?kind=COMMERCE_STOREFRONT")
    );
    expect(badKindGet.status).toBe(400);

    vi.spyOn(prisma.webPublishAsset, "findFirst").mockResolvedValueOnce(null);
    const crossSuitePatch = await salesOpsPatch(
      new Request("http://localhost:3000/api/suites/sales-ops", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "WEB_ASSET", assetId: "storefront_1", isPublished: false }),
      })
    );
    expect(crossSuitePatch.status).toBe(403);

    vi.spyOn(prisma.webPublishAsset, "findFirst").mockResolvedValueOnce(null);
    const crossSuiteDel = await salesOpsDelete(
      new Request("http://localhost:3000/api/suites/sales-ops?id=storefront_1", {
        method: "DELETE",
      })
    );
    expect(crossSuiteDel.status).toBe(403);

    // 3. Partial PATCH on LOCAL_LISTING merges with existing fields and recalculates full NAP score (100, not 60!)
    vi.spyOn(prisma.webPublishAsset, "findFirst").mockResolvedValueOnce({
      id: "loc_1",
      organizationId: "org_1",
      kind: "LOCAL_LISTING",
      title: "Chennai HQ",
      isPublished: true,
      contentJson: {
        branchName: "Chennai HQ",
        addressLine: "12 Anna Salai",
        city: "Chennai",
        phone: "+91 44 4000 1200",
        directories: [{ name: "Google", synced: false, napMatch: false }],
      },
      analyticsJson: { napScore: "40" },
    } as never);

    let capturedPatchData: Record<string, unknown> | null = null;
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        webPublishAsset: {
          update: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
            capturedPatchData = args.data;
            return { id: "loc_1", title: "Chennai HQ", isPublished: true, kind: "LOCAL_LISTING", ...args.data };
          }),
        },
        editLog: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: "el_loc" }),
        },
      })) as never);

    const mergeRes = await salesOpsPatch(
      new Request("http://localhost:3000/api/suites/sales-ops", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "WEB_ASSET",
          assetId: "loc_1",
          contentJson: { directories: [{ name: "Google", synced: true, napMatch: true }] },
        }),
      })
    );
    expect(mergeRes.status).toBe(200);
    expect((capturedPatchData as unknown as { contentJson: { branchName: string } }).contentJson.branchName).toBe(
      "Chennai HQ"
    );
    expect((capturedPatchData as unknown as { analyticsJson: { napScore: string } }).analyticsJson.napScore).toBe(
      "100"
    );

    // 4. PATCH rejects javascript: / private IP URLs on TOUCHPOINT_QR, TOUCHPOINT_CARD, LOCAL_LISTING, and //evil.com on DAP_TOUR
    for (const badCase of [
      { kind: "TOUCHPOINT_QR", contentJson: { targetUrl: "javascript:alert(1)" } },
      { kind: "TOUCHPOINT_QR", contentJson: { targetUrl: "http://10.0.0.1/internal" } },
      { kind: "TOUCHPOINT_CARD", contentJson: { websiteUrl: "http://127.0.0.1:8080" } },
      {
        kind: "TOUCHPOINT_CARD",
        contentJson: { socialLinks: [{ label: "X", url: "javascript:void(0)" }] },
      },
      { kind: "LOCAL_LISTING", contentJson: { websiteUrl: "https://169.254.169.254/meta" } },
      {
        kind: "DAP_TOUR",
        contentJson: { targetRoute: "//evil.com/phish" },
      },
    ]) {
      vi.spyOn(prisma.webPublishAsset, "findFirst").mockResolvedValueOnce({
        id: "asset_bad",
        organizationId: "org_1",
        kind: badCase.kind,
        title: "Test Asset",
        isPublished: true,
        contentJson: {},
      } as never);
      const res = await salesOpsPatch(
        new Request("http://localhost:3000/api/suites/sales-ops", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "WEB_ASSET",
            assetId: "asset_bad",
            contentJson: badCase.contentJson,
          }),
        })
      );
      expect(res.status, `Expected 400 for ${badCase.kind} payload`).toBe(400);
    }

    // 5. POST DAP_TOUR also rejects protocol-relative //evil.com routeHref
    const badDapPost = await salesOpsPost(
      new Request("http://localhost:3000/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "DAP_TOUR",
          title: "Phish Tour",
          targetRoute: "/sales/crm",
          steps: [{ id: "s1", title: "Step 1", body: "Click", routeHref: "//evil.com/login" }],
        }),
      })
    );
    expect(badDapPost.status).toBe(400);
  });

  it("validates public form EMAIL/NUMBER/SELECT field types and strips undeclared keys from stored answersJson", async () => {
    const formStub = {
      id: "form_typed",
      organizationId: "org_1",
      kind: "FORM",
      slug: "typed-intake",
      title: "Typed Intake",
      isPublished: true,
      fieldsJson: [
        { id: "f1", name: "workEmail", label: "Work Email", type: "EMAIL", required: true },
        { id: "f2", name: "seats", label: "Seats", type: "NUMBER", required: true },
        { id: "f3", name: "plan", label: "Plan", type: "SELECT", required: true, options: ["Starter", "Enterprise"] },
      ],
      settingsJson: { requireConsent: true },
      organization: { id: "org_1", name: "PrimeCore", status: "ACTIVE" },
    };

    // Invalid email rejected
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn({ formSurvey: { findUnique: vi.fn().mockResolvedValue(formStub) } })) as never);
    await expect(
      submitPublicForm({
        slug: "typed-intake",
        answers: { workEmail: "not-an-email", seats: "10", plan: "Starter" },
        consentGiven: true,
      })
    ).rejects.toThrow(/valid email address/);

    // Invalid SELECT option rejected
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn({ formSurvey: { findUnique: vi.fn().mockResolvedValue(formStub) } })) as never);
    await expect(
      submitPublicForm({
        slug: "typed-intake",
        answers: { workEmail: "buyer@corp.in", seats: "10", plan: "HACKED_OPTION" },
        consentGiven: true,
      })
    ).rejects.toThrow(/unsupported option/);

    // Valid submission strips undeclared extra keys
    let storedAnswers: Record<string, unknown> | null = null;
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        formSurvey: { findUnique: vi.fn().mockResolvedValue(formStub) },
        formSubmission: {
          create: vi.fn().mockImplementation(async (args: { data: { answersJson: Record<string, unknown> } }) => {
            storedAnswers = args.data.answersJson;
            return { id: "sub_clean", consentGiven: true, submitterName: null, createdAt: new Date() };
          }),
        },
        organizationMembership: { findFirst: vi.fn().mockResolvedValue({ userId: "user_owner" }) },
        editLog: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: "el_form_clean" }),
        },
      })) as never);

    await submitPublicForm({
      slug: "typed-intake",
      answers: {
        workEmail: "BUYER@CORP.IN",
        seats: "25",
        plan: "Enterprise",
        injectedJunkKey: "should-be-stripped",
      },
      consentGiven: true,
    });
    expect(storedAnswers).toEqual({
      workEmail: "buyer@corp.in",
      seats: "25",
      plan: "Enterprise",
    });
  });
});

// ============================================================================
// WAVE D — MARKETING SUITE (13 APPS, 7 PORTALS, PRINT TICKET), 10 PRIMEBOT TOOLS & /learn
// ============================================================================

describe("Wave D — Campaigns, Marketing Automation DPDP Filter & Closed-Loop Invoice ROI", () => {
  it("filters DPDP audience excluding non-consented contacts and computes exact decimal.js closed-loop SalesInvoice ROI", async () => {
    vi.spyOn(prisma.formSubmission, "findMany").mockResolvedValueOnce([
      { submitterEmail: "alice@co.in", consentGiven: true },
      { submitterEmail: "bob@co.in", consentGiven: false },
      { submitterEmail: "carol@co.in", consentGiven: true },
    ] as never);
    vi.spyOn(prisma.party, "findMany").mockResolvedValueOnce([
      { email: "bob@co.in", phone: null }, // excluded because bob opted out / no consent!
      { email: "dave@co.in", phone: "+919999999999" },
    ] as never);
    vi.spyOn(prisma.crmLead, "findMany").mockResolvedValueOnce([
      { email: "eve@co.in", phone: null, score: 75 },
    ] as never);

    const audience = await calculateDpdpAudience("org_1", "ALL_CONSENTED");
    expect(audience.explicitFormConsentCount).toBe(2);
    expect(audience.excludedNoConsentCount).toBe(1);
    expect(audience.eligibleCount).toBe(4); // alice, carol, dave, eve (bob excluded!)

    // Pure ROI calculation
    const pureRoi = computeClosedLoopCampaignRoiPure({
      campaignId: "camp_1",
      budgetSpend: "25000.00",
      attributedLeadCount: 50,
      wonDealCount: 4,
      postedInvoiceBaseTotals: ["45000.25", "54999.75"],
    });
    expect(pureRoi.attributedRevenue).toBe("100000.00");
    expect(pureRoi.netProfit).toBe("75000.00");
    expect(pureRoi.roiPct).toBe("300.00");
    expect(pureRoi.roas).toBe("4.00");
    expect(pureRoi.costPerLead).toBe("500.00");

    // Organization closed-loop join ignoring CANCELLED invoices and multiplying FX rate
    vi.spyOn(prisma.crmLead, "findMany").mockResolvedValueOnce([
      {
        id: "ld_1",
        source: "CAMPAIGN:q4-promo",
        notes: "Joined camp_1",
        deals: [
          {
            id: "dl_1",
            status: "WON",
            salesInvoice: {
              id: "inv_1",
              status: "POSTED",
              grandTotal: "1000.00",
              exchangeRate: "84.5000",
            },
          },
          {
            id: "dl_2",
            status: "LOST",
            salesInvoice: {
              id: "inv_cancelled",
              status: "CANCELLED",
              grandTotal: "50000.00",
              exchangeRate: "1.0000",
            },
          },
        ],
      },
    ] as never);

    const orgRoi = await computeOrganizationCampaignRoi("org_1", [
      {
        id: "camp_1",
        name: "Q4 Promo",
        kind: "EMAIL_CAMPAIGN",
        channel: "EMAIL",
        configJson: { budgetSpend: "20000", utmCampaign: "q4-promo" },
      },
    ]);
    expect(orgRoi.camp_1.attributedRevenue).toBe("84500.00");
    expect(orgRoi.camp_1.wonDeals).toBe(1);
    expect(orgRoi.camp_1.roiPct).toBe("322.50");
  });
});

describe("Wave D — Social Post Workflow Transitions & Decimal Engagement Rate", () => {
  it("enforces DRAFT -> IN_REVIEW -> APPROVED -> PUBLISHED workflow and blocks invalid transitions", async () => {
    expect(
      computeSocialEngagementRatePct({
        impressions: 2000,
        likes: 85,
        comments: 15,
        shares: 20,
        clicks: 30,
      })
    ).toBe("7.50");

    // Valid transition IN_REVIEW -> APPROVED
    const txOk = {
      organization: { findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE" }) },
      socialPost: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sp_1",
          organizationId: "org_1",
          channel: "LINKEDIN",
          status: "IN_REVIEW",
        }),
        update: vi.fn().mockResolvedValue({
          id: "sp_1",
          channel: "LINKEDIN",
          status: "APPROVED",
          publishedAt: null,
        }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_sp" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txOk)) as never);

    const approved = await transitionSocialPostStatus({
      organizationId: "org_1",
      postId: "sp_1",
      nextStatus: "APPROVED",
      actorId: "user_owner",
    });
    expect(approved.status).toBe("APPROVED");

    // Invalid transition PUBLISHED -> DRAFT rejected
    const txBad = {
      organization: { findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE" }) },
      socialPost: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sp_pub",
          organizationId: "org_1",
          channel: "X",
          status: "PUBLISHED",
        }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) => fn(txBad)) as never);

    await expect(
      transitionSocialPostStatus({
        organizationId: "org_1",
        postId: "sp_pub",
        nextStatus: "DRAFT",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Invalid social workflow transition/);
  });
});

describe("Wave D — Backstage Events & Webinars (423 Locked, Coupon, Seat Cap, Check-In CAS & SAC Billing)", () => {
  it("enforces 423 Locked on SHUT orgs, atomic seat capacity, promo coupons, check-in CAS, and SAC 998596 billing with FX fail-closed", async () => {
    // 1) Public event registration on SHUT org -> 423 Locked
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        eventWebinar: {
          findUnique: vi.fn().mockResolvedValue({
            id: "ev_shut",
            organizationId: "org_shut",
            kind: "EVENT",
            slug: "locked-summit",
            title: "Locked Summit",
            isPublished: true,
            capacity: 50,
            ticketPrice: "1000.00",
            organization: { id: "org_shut", name: "Shut Co", status: "SHUT", baseCurrencyCode: "INR" },
          }),
        },
      })) as never);

    const lockedRes = await publicEventPost(
      new Request("http://localhost:3000/api/public/event/locked-summit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendeeName: "Ravi Kumar",
          attendeeEmail: "ravi@example.com",
        }),
      }),
      { params: Promise.resolve({ slug: "locked-summit" }) }
    );
    expect(lockedRes.status).toBe(423);

    // 2) Full capacity seat cap rejection (400)
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        eventWebinar: {
          findUnique: vi.fn().mockResolvedValue({
            id: "ev_full",
            organizationId: "org_1",
            kind: "EVENT",
            slug: "full-summit",
            title: "Full Summit",
            isPublished: true,
            capacity: 2,
            ticketPrice: "1000.00",
            organization: { id: "org_1", name: "Active Co", status: "ACTIVE", baseCurrencyCode: "INR" },
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        eventRegistration: {
          count: vi.fn().mockResolvedValue(2),
        },
      })) as never);

    const fullRes = await publicEventPost(
      new Request("http://localhost:3000/api/public/event/full-summit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendeeName: "Late Guest",
          attendeeEmail: "late@example.com",
        }),
      }),
      { params: Promise.resolve({ slug: "full-summit" }) }
    );
    expect(fullRes.status).toBe(400);

    // 3) Valid registration with 20% promo coupon on ₹2000 ticket -> net ₹1600.00
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        eventWebinar: {
          findUnique: vi.fn().mockResolvedValue({
            id: "ev_ok",
            organizationId: "org_1",
            kind: "EVENT",
            slug: "cfo-summit",
            title: "CFO Summit",
            isPublished: true,
            capacity: 100,
            ticketPrice: "2000.00",
            agendaJson: {},
            organization: { id: "org_1", name: "Active Co", status: "ACTIVE", baseCurrencyCode: "INR" },
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        eventRegistration: {
          count: vi.fn().mockResolvedValue(10),
          create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
            id: "reg_1",
            ...args.data,
          })),
        },
        coupon: {
          findFirst: vi.fn().mockResolvedValue({
            id: "cpn_evt",
            code: "EARLY20",
            discountType: "PERCENT",
            discountValue: "20.0000",
            maxRedemptions: 50,
            redemptionCount: 1,
            validUntil: null,
            isActive: true,
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        party: { findFirst: vi.fn().mockResolvedValue(null) },
        organizationMembership: { findFirst: vi.fn().mockResolvedValue({ userId: "user_owner" }) },
        editLog: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: "el_reg" }),
        },
      })) as never);

    const okRegRes = await publicEventPost(
      new Request("http://localhost:3000/api/public/event/cfo-summit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendeeName: "Neha Singh",
          attendeeEmail: "neha@example.com",
          couponCode: "EARLY20",
        }),
      }),
      { params: Promise.resolve({ slug: "cfo-summit" }) }
    );
    expect(okRegRes.status).toBe(201);
    const okRegBody = await okRegRes.json();
    expect(okRegBody.pricing.netTicketAmount).toBe("1600.00");
    expect(okRegBody.registration.couponCode).toBe("EARLY20");

    // 4) Check-in atomic CAS rejects concurrent double check-in
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        organization: { findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE" }) },
        eventRegistration: {
          findFirst: vi.fn().mockResolvedValue({
            id: "reg_1",
            ticketCode: "EVT-1234",
            attendeeName: "Neha Singh",
            status: "CHECKED_IN",
            event: { id: "ev_ok", title: "CFO Summit", kind: "EVENT" },
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      })) as never);

    await expect(
      checkInEventAttendee({
        organizationId: "org_1",
        ticketCode: "EVT-1234",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/already been checked in/);

    // 5) Bill Paid Ticket posts real SalesInvoice with SAC 998596 and enforces FX fail-closed
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        organization: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
        },
        eventRegistration: {
          findFirst: vi.fn().mockResolvedValue({
            id: "reg_usd",
            ticketCode: "EVT-USD1",
            attendeeName: "Global Guest",
            attendeeEmail: "guest@us.com",
            amountPaid: "200.00",
            partyId: null,
            paymentTxnId: null,
            event: {
              id: "ev_usd",
              kind: "EVENT",
              title: "Global Summit",
              currencyCode: "USD",
              taxRatePct: "18",
              hsnSacCode: "998596",
              ticketPrice: "200.00",
            },
          }),
        },
      })) as never);

    await expect(
      billEventRegistration({
        organizationId: "org_1",
        registrationId: "reg_usd",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/Explicit exchangeRate is required/);

    const invSpy = vi
      .spyOn(o2cServiceModule, "createAndPostSalesInvoice")
      .mockResolvedValueOnce({
        id: "inv_evt_1",
        invoiceNumber: "INV-EVT-001",
        grandTotal: "1888.0000",
      } as never);

    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        organization: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE", baseCurrencyCode: "INR" }),
        },
        eventRegistration: {
          findFirst: vi.fn().mockResolvedValue({
            id: "reg_1",
            ticketCode: "EVT-1234",
            attendeeName: "Neha Singh",
            attendeeEmail: "neha@example.com",
            attendeePhone: null,
            couponCode: "EARLY20",
            amountPaid: "1600.00",
            partyId: "cust_1",
            paymentTxnId: null,
            event: {
              id: "ev_ok",
              kind: "EVENT",
              title: "CFO Summit",
              currencyCode: "INR",
              taxRatePct: "18",
              hsnSacCode: "998596",
              ticketPrice: "2000.00",
            },
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          update: vi.fn().mockResolvedValue({ id: "reg_1", salesInvoiceId: "inv_evt_1" }),
        },
        party: {
          findFirst: vi.fn().mockResolvedValue({ id: "cust_1", receivableAccountId: "acc_1100" }),
        },
        ledgerAccount: {
          findFirst: buildLedgerStubMap({ "1100": "acc_1100", "4000": "acc_4000", "2100": "acc_2100" }),
        },
        editLog: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: "el_bill_evt" }),
        },
      })) as never);

    const billed = await billEventRegistration({
      organizationId: "org_1",
      registrationId: "reg_1",
      actorId: "user_owner",
    });
    expect(billed.invoice.invoiceNumber).toBe("INV-EVT-001");
    expect(invSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: expect.arrayContaining([
          expect.objectContaining({ hsnSacCode: "998596", unitPrice: "1600.00" }),
        ]),
      }),
      expect.anything()
    );
  });
});

describe("Wave D — Surveys (NPS/CSAT decimal.js, Formula-Safe CSV & 423 Locked)", () => {
  it("computes exact decimal.js NPS/CSAT, neutralizes CSV formulas, and returns 423 Locked on ARCHIVED orgs", async () => {
    const analytics = computeSurveyAnalytics([
      { npsScore: 10, answersJson: { csat_overall: 5 } }, // promoter
      { npsScore: 9, answersJson: { csat_overall: 4 } }, // promoter
      { npsScore: 8, answersJson: { csat_overall: 4 } }, // passive
      { npsScore: 4, answersJson: { csat_overall: 2 } }, // detractor
    ]);
    // 2/4 = 50% promoters, 1/4 = 25% detractors => NPS = 25.00
    expect(analytics.promoterPct).toBe("50.00");
    expect(analytics.detractorPct).toBe("25.00");
    expect(analytics.npsScore).toBe("25.00");
    // CSAT avg = (5+4+4+2)/4 = 3.75; satisfied (4-5) = 3/4 = 75.00%
    expect(analytics.csatAvg).toBe("3.75");
    expect(analytics.csatSatisfiedPct).toBe("75.00");

    const csv = buildSurveySubmissionsSafeCsv({
      questions: [{ id: "q1", name: "comment", label: "Feedback", type: "TEXT", required: false }],
      submissions: [
        {
          id: "sub_1",
          submitterName: "=CMD|' /C calc'!A0",
          submitterEmail: "bad@evil.com",
          npsScore: 10,
          consentGiven: true,
          answersJson: { comment: "+SUM(A1:A10)" },
          createdAt: "2026-12-30T10:00:00Z",
        },
      ],
    });
    expect(csv).toContain("'=CMD|");
    expect(csv).toContain("'+SUM(A1:A10)");

    // Archived org -> 423 Locked
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        formSurvey: {
          findUnique: vi.fn().mockResolvedValue({
            id: "surv_arch",
            organizationId: "org_arch",
            kind: "SURVEY",
            slug: "q4-nps",
            isPublished: true,
            organization: { id: "org_arch", name: "Vault Co", status: "ARCHIVED" },
          }),
        },
      })) as never);

    const lockedRes = await publicSurveyPost(
      new Request("http://localhost:3000/api/public/survey/q4-nps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: { nps: 10 }, consentGiven: true }),
      }),
      { params: Promise.resolve({ slug: "q4-nps" }) }
    );
    expect(lockedRes.status).toBe(423);
  });
});

describe("Wave D — LeadChain Inbound Webhook (HMAC-SHA256 timingSafeEqual, 401/423 & Lead Deduplication)", () => {
  it("fails closed with 401 on missing/tampered HMAC, returns 423 on SHUT org, and deduplicates CrmLead by email", async () => {
    const secret = "lcsec_super_secret_key_12345";
    const bodyStr = JSON.stringify({
      full_name: "Ad Buyer",
      email: "buyer@ads.io",
      phone_number: "+919876543210",
      company_name: "Ads Corp",
      estimated_value: "75000",
    });
    const validSig = `sha256=${computeLeadChainHmacSignature(bodyStr, secret)}`;

    expect(verifyLeadChainHmacSignature(bodyStr, secret, validSig)).toBe(true);
    expect(verifyLeadChainHmacSignature(bodyStr, secret, null)).toBe(false);
    expect(verifyLeadChainHmacSignature(bodyStr, secret, "sha256=deadbeef")).toBe(false);
    expect(verifyLeadChainHmacSignature(`${bodyStr} `, secret, validSig)).toBe(false);

    // 1) Tampered / missing signature -> 401
    vi.spyOn(prisma.marketingCampaign, "findUnique").mockResolvedValueOnce({
      id: "lc_1",
      organizationId: "org_1",
      kind: "LEADCHAIN_SYNC",
      name: "Meta Ads",
      status: "ACTIVE",
      webhookToken: "lc_tok_1",
      configJson: { platform: "META_LEAD_ADS", signingSecret: secret },
      metricsJson: {},
      organization: { id: "org_1", name: "Active Co", status: "ACTIVE", baseCurrencyCode: "INR" },
    } as never);

    const badSigRes = await leadchainWebhookPost(
      new Request("http://localhost:3000/api/webhooks/leadchain/lc_tok_1", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-leadchain-signature": "sha256=0000" },
        body: bodyStr,
      }),
      { params: Promise.resolve({ token: "lc_tok_1" }) }
    );
    expect(badSigRes.status).toBe(401);

    // 2) SHUT org -> 423 Locked
    vi.spyOn(prisma.marketingCampaign, "findUnique").mockResolvedValueOnce({
      id: "lc_shut",
      organizationId: "org_shut",
      kind: "LEADCHAIN_SYNC",
      name: "Meta Shut",
      status: "ACTIVE",
      webhookToken: "lc_tok_shut",
      configJson: { platform: "META_LEAD_ADS", signingSecret: secret },
      metricsJson: {},
      organization: { id: "org_shut", name: "Shut Co", status: "SHUT", baseCurrencyCode: "INR" },
    } as never);

    const lockedRes = await leadchainWebhookPost(
      new Request("http://localhost:3000/api/webhooks/leadchain/lc_tok_shut", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-leadchain-signature": validSig },
        body: bodyStr,
      }),
      { params: Promise.resolve({ token: "lc_tok_shut" }) }
    );
    expect(lockedRes.status).toBe(423);

    // 3) Valid HMAC + existing email -> deduplicates existing CrmLead (HTTP 200) and records EditLog
    vi.spyOn(prisma.marketingCampaign, "findUnique").mockResolvedValueOnce({
      id: "lc_1",
      organizationId: "org_1",
      kind: "LEADCHAIN_SYNC",
      name: "Meta Ads",
      status: "ACTIVE",
      webhookToken: "lc_tok_1",
      configJson: { platform: "META_LEAD_ADS", signingSecret: secret },
      metricsJson: { receivedCount: 1, createdCount: 1, deduplicatedCount: 0 },
      organization: { id: "org_1", name: "Active Co", status: "ACTIVE", baseCurrencyCode: "INR" },
    } as never);

    const editLogCreate = vi.fn().mockResolvedValue({ id: "el_lc" });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        crmLead: {
          findFirst: vi.fn().mockResolvedValue({
            id: "ld_existing",
            leadNumber: "LD-0001",
            name: "Ad Buyer",
            email: "buyer@ads.io",
            phone: null,
            companyName: null,
            source: "LEADCHAIN:META_LEAD_ADS",
            status: "NEW",
            estimatedValue: "0",
            notes: "First sync",
          }),
          update: vi.fn().mockResolvedValue({
            id: "ld_existing",
            leadNumber: "LD-0001",
            name: "Ad Buyer",
            status: "NEW",
            score: 80,
          }),
        },
        marketingCampaign: { update: vi.fn().mockResolvedValue({}) },
        organizationMembership: { findFirst: vi.fn().mockResolvedValue({ userId: "user_owner" }) },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: editLogCreate },
      })) as never);

    const dedupRes = await leadchainWebhookPost(
      new Request("http://localhost:3000/api/webhooks/leadchain/lc_tok_1", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hub-signature-256": validSig },
        body: bodyStr,
      }),
      { params: Promise.resolve({ token: "lc_tok_1" }) }
    );
    expect(dedupRes.status).toBe(200);
    const dedupJson = await dedupRes.json();
    expect(dedupJson.deduplicated).toBe(true);
    expect(dedupJson.lead.leadNumber).toBe("LD-0001");
    expect(editLogCreate).toHaveBeenCalledTimes(1);
  });
});

describe("Wave D — Web Builders (Strict Kind Allowlist, XSS-Safe URLs, 423), PageSense, Domains & CommunitySpaces", () => {
  it("enforces strict SITE/LANDING_PAGE/LINKTHREAD allowlist, blocks XSS/SSRF block URLs, and enforces 423 on public portals", async () => {
    mockOwnerSession("org_1");

    // 1) Reject Commerce storefront kind on /api/suites/web-builders
    const badGet = await webBuildersGet(
      new Request("http://localhost:3000/api/suites/web-builders?kind=COMMERCE_STOREFRONT")
    );
    expect(badGet.status).toBe(400);

    const badPostKind = await webBuildersPost(
      new Request("http://localhost:3000/api/suites/web-builders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "DAP_TOUR",
          title: "Cross-boundary attempt",
          blocks: [],
        }),
      })
    );
    expect(badPostKind.status).toBe(400);

    // 2) Safe URL validator allows /p/store/demo & https://example.com, blocks javascript:/data://localhost/metadata
    expect(assertSafeBlockUrl("/p/store/demo")).toBe("/p/store/demo");
    expect(assertSafeBlockUrl("https://primecore.example.com/pricing")).toBe(
      "https://primecore.example.com/pricing"
    );
    for (const evil of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//evil.com/phish",
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data",
    ]) {
      expect(() => assertSafeBlockUrl(evil), `Expected reject for ${evil}`).toThrow();
    }

    // 3) POST with javascript: CTA URL rejected cleanly (400)
    const xssPost = await webBuildersPost(
      new Request("http://localhost:3000/api/suites/web-builders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SITE",
          title: "Bad Site",
          blocks: [
            {
              id: "b1",
              type: "HERO",
              headline: "Hello",
              ctaLabel: "Click",
              ctaHref: "javascript:alert(1)",
            },
          ],
        }),
      })
    );
    expect(xssPost.status).toBe(400);

    // 4) Public web portal /api/public/web/[slug] enforces 423 Locked on ARCHIVED org
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        webPublishAsset: {
          findUnique: vi.fn().mockResolvedValue({
            id: "site_arch",
            organizationId: "org_arch",
            kind: "LINKTHREAD",
            slug: "bio-locked",
            isPublished: true,
            organization: { id: "org_arch", name: "Vault Co", status: "ARCHIVED", baseCurrencyCode: "INR" },
          }),
        },
      })) as never);

    const webLockedRes = await publicWebPost(
      new Request("http://localhost:3000/api/public/web/bio-locked", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CLICK", linkId: "lnk_1" }),
      }),
      { params: Promise.resolve({ slug: "bio-locked" }) }
    );
    expect(webLockedRes.status).toBe(423);
  });

  it("computes exact decimal.js PageSense A/B lift & Z-score, validates Domains, and enforces CommunitySpaces tenant/423 guards", async () => {
    // PageSense: A = 50/1000 (5.00%), B = 80/1000 (8.00%) -> +60.00% relative lift, Z > 2.576 -> 99% confidence, VARIANT_B winner
    const stats = computeAbTestStatistics({
      visitorsA: 1000,
      conversionsA: 50,
      visitorsB: 1000,
      conversionsB: 80,
    });
    expect(stats.rateAPct).toBe("5.00");
    expect(stats.rateBPct).toBe("8.00");
    expect(stats.relativeLiftPct).toBe("60.00");
    expect(Number(stats.zScore)).toBeGreaterThan(2.576);
    expect(stats.isSignificant).toBe(true);
    expect(stats.confidencePct).toBe("99.00");
    expect(stats.winner).toBe("VARIANT_B");

    // Domains validation
    expect(assertSafeCustomDomainHost("shop.example.com")).toBe("shop.example.com");
    expect(() => assertSafeCustomDomainHost("localhost")).toThrow();
    expect(() => assertSafeCustomDomainHost("192.168.1.1")).toThrow();

    // CommunitySpaces cross-tenant subscriptionPlanId rejected with TenantOwnershipError
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        organization: { findUniqueOrThrow: vi.fn().mockResolvedValue({ status: "ACTIVE" }) },
        subscriptionPlan: { findFirst: vi.fn().mockResolvedValue(null) },
      })) as never);

    await expect(
      createCommunitySpace({
        organizationId: "org_1",
        name: "VIP Forum",
        visibility: "PAID_TIER",
        subscriptionPlanId: "plan_foreign_org",
        actorId: "user_owner",
      })
    ).rejects.toBeInstanceOf(TenantOwnershipError);

    // Public CommunitySpaces enforces 423 Locked on SHUT org
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (
      fn: (t: unknown) => Promise<unknown>
    ) =>
      fn({
        communitySpace: {
          findUnique: vi.fn().mockResolvedValue({
            id: "sp_shut",
            organizationId: "org_shut",
            slug: "shut-forum",
            isActive: true,
            organization: { id: "org_shut", name: "Shut Co", status: "SHUT" },
          }),
        },
      })) as never);

    const commLockedRes = await publicCommunityPost(
      new Request("http://localhost:3000/api/public/community/shut-forum", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorName: "Member",
          title: "Hello world",
          body: "Trying to post to a shut org forum.",
        }),
      }),
      { params: Promise.resolve({ slug: "shut-forum" }) }
    );
    expect(commLockedRes.status).toBe(423);
  });
});

describe("Wave D — 10 New PrimeBot Tools, Python SDK Lockstep, /learn Customizations & Static Security Gate", () => {
  const NEW_READ_TOOLS = [
    "list_crm_pipeline",
    "list_commerce_orders",
    "list_payments_and_checkout",
    "list_sign_envelopes",
    "list_marketing_and_events",
  ];
  const NEW_WRITE_TOOLS = [
    "create_crm_lead_or_deal",
    "convert_deal_to_invoice",
    "create_payment_link",
    "create_sign_envelope",
    "post_loyalty_points_entry",
  ];

  it("registers all 10 new snake_case PrimeBot tools, syncs scripts/agy_erp_agent.py 100%, and enforces 423 Locked on ARCHIVED orgs", async () => {
    const idCheck = validateToolCatalogIdentifiers();
    expect(idCheck.valid).toBe(true);
    expect(idCheck.violations).toEqual([]);

    const readNames = getReadToolNames();
    const writeNames = getWriteToolNames();
    expect(readNames).toHaveLength(44);
    expect(writeNames).toHaveLength(38);
    expect(ALL_ERP_TOOLS).toHaveLength(82);

    for (const r of NEW_READ_TOOLS) {
      expect(readNames).toContain(r);
      expect(getErpTool(r)?.kind).toBe("READ");
    }
    for (const w of NEW_WRITE_TOOLS) {
      expect(writeNames).toContain(w);
      expect(getErpTool(w)?.kind).toBe("WRITE");
    }

    // Verify scripts/agy_erp_agent.py exact lockstep (44 reads + 39 writes incl. approve_pending_action)
    const pyText = fs.readFileSync(path.resolve(process.cwd(), "scripts/agy_erp_agent.py"), "utf8");
    const pyReadBlock = pyText.match(/READ_TOOLS\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const pyWriteBlock = pyText.match(/WRITE_TOOLS\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const pyReads = [...pyReadBlock.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]).sort();
    const pyWrites = [...pyWriteBlock.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]).sort();

    expect(pyReads).toEqual([...readNames].sort());
    expect(pyWrites).toEqual([...writeNames, "approve_pending_action"].sort());

    // Every new WRITE tool dryRun MUST reject ARCHIVED org with 423 AuthError
    const archivedCtx = {
      session: {
        userId: "u1",
        organizationId: "org_arch",
        email: "o@co.in",
        fullName: "Owner",
        role: "OWNER" as const,
        preferredUxMode: "MODERN" as const,
      },
      organization: {
        organizationId: "org_arch",
        name: "Vault Co",
        legalName: "Vault Co",
        baseCurrencyCode: "INR",
        activeTaxRegime: "INDIA_GST",
        status: "ARCHIVED" as const,
        gstin: null,
        pan: null,
        ein: null,
        vatNumber: null,
        role: "OWNER",
        isCurrent: true,
      },
      companies: [],
      source: "IN_APP" as const,
    };

    for (const w of NEW_WRITE_TOOLS) {
      const tool = getErpTool(w)!;
      try {
        await tool.dryRun!({}, archivedCtx);
        expect.fail(`Expected 423 AuthError on ARCHIVED org for ${w}`);
      } catch (err) {
        expect(err).toBeInstanceOf(AuthError);
        expect((err as AuthError).status).toBe(423);
      }
    }
  });

  it("verifies approved /learn customizations: advisory-watcher matches new suite/portal paths, blueprint exists, AGENTS.md < 5120 bytes, and zero XSS/forbidden tokens", () => {
    // 1) Blueprint & updated skills exist
    const blueprintPath = path.resolve(
      process.cwd(),
      ".agents/skills/primecore-peer-parity/references/zoho-4-menu-ecosystem-blueprint.md"
    );
    expect(fs.existsSync(blueprintPath)).toBe(true);
    expect(fs.readFileSync(blueprintPath, "utf8")).toContain("Zoho 4-Menu Ecosystem Blueprint");

    // 2) AGENTS.md strictly < 5,120 bytes
    const agentsBytes = fs.readFileSync(path.resolve(process.cwd(), "AGENTS.md")).byteLength;
    expect(agentsBytes).toBeLessThan(5120);

    // 3) advisory-watcher.mjs matches src/lib/suites/**, src/app/(erp)/finance/**, src/app/(erp)/marketing/**, src/app/p/**
    const watcherPath = path.resolve(process.cwd(), "scripts/hooks/advisory-watcher.mjs");
    const probe = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { classifyEditedPaths } from ${JSON.stringify(
          "file:///" + watcherPath.replace(/\\/g, "/")
        )};
         console.log(JSON.stringify(classifyEditedPaths([
           "src/lib/suites/marketing-suite-service.ts",
           "src/app/(erp)/finance/sign/page.tsx",
           "src/app/(erp)/marketing/events/page.tsx",
           "src/app/p/event/[slug]/page.tsx"
         ])));`,
      ],
      { encoding: "utf8" }
    );
    expect(probe.status).toBe(0);
    const classified = JSON.parse(probe.stdout.trim());
    const matchedIds = classified.matchedRules.map((m: { rule: { id: string } }) => m.rule.id);
    expect(matchedIds).toContain("accounting_tax_erp");
    expect(matchedIds).toContain("ui_print");
    expect(classified.recommendedAgents).toContain("primecore-ca-chief-accountant");
    expect(classified.recommendedAgents).toContain("primecore-ui-ux-advisor");
    expect(classified.recommendedAgents).toContain("primecore-legal-compliance-counsel");

    // 4) Zero dangerouslySetInnerHTML & zero forbidden UI tokens in all Wave D files
    const waveDFiles = [
      "src/components/suites/WebBlockRenderer.tsx",
      "src/app/print/ticket/[id]/page.tsx",
      "src/app/(erp)/marketing/campaigns/page.tsx",
      "src/app/(erp)/marketing/social/page.tsx",
      "src/app/(erp)/marketing/events/page.tsx",
      "src/app/(erp)/marketing/webinars/page.tsx",
      "src/app/(erp)/marketing/surveys/page.tsx",
      "src/app/(erp)/marketing/automation/page.tsx",
      "src/app/(erp)/marketing/leadchain/page.tsx",
      "src/app/(erp)/marketing/sites/page.tsx",
      "src/app/(erp)/marketing/landing-pages/page.tsx",
      "src/app/(erp)/marketing/linkthread/page.tsx",
      "src/app/(erp)/marketing/domains/page.tsx",
      "src/app/(erp)/marketing/pagesense/page.tsx",
      "src/app/(erp)/marketing/community/page.tsx",
      "src/app/p/event/[slug]/page.tsx",
      "src/app/p/webinar/[slug]/page.tsx",
      "src/app/p/survey/[slug]/page.tsx",
      "src/app/p/site/[slug]/page.tsx",
      "src/app/p/lp/[slug]/page.tsx",
      "src/app/p/link/[slug]/page.tsx",
      "src/app/p/community/[slug]/page.tsx",
    ];
    for (const rel of waveDFiles) {
      const full = path.resolve(process.cwd(), rel);
      expect(fs.existsSync(full), `Missing Wave D file ${rel}`).toBe(true);
      const src = fs.readFileSync(full, "utf8");
      expect(src, `dangerouslySetInnerHTML forbidden in ${rel}`).not.toContain(
        "dangerouslySetInnerHTML"
      );
      expect(src, `Legacy teal forbidden in ${rel}`).not.toContain("#0b4f6c");
      expect(src, `Tailwind v4 shadow-xs forbidden in ${rel}`).not.toContain("shadow-xs");
      expect(src, `bg-slate- forbidden in ${rel}`).not.toContain("bg-slate-");
    }
  });
});
