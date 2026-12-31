import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import * as sessionModule from "@/lib/auth/session";
import * as voucherEngine from "@/lib/accounting/voucher-engine";
import * as recordLock from "@/lib/governance/record-lock";
import * as editLog from "@/lib/governance/edit-log";
import { AuthError } from "@/lib/auth/session";
import { RecordLockError } from "@/lib/governance/record-lock";
import { TALLY_28_GROUPS } from "@/lib/accounting/chart-of-accounts";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import {
  TallyExportBalanceError,
  buildTallyXmlDocument,
  exportOrganizationTallyXml,
  stableTallyVoucherGuid,
} from "@/lib/exporters/tally-xml-export";
import {
  dryRunOrImportTally,
  parseTallyBundle,
  rollbackImportJob,
} from "@/lib/importers/tally-xml-json";
import {
  ZohoOAuthError,
  assertAllowedZohoApiUrl,
  assertReadOnlyZohoScopes,
  buildIntegrationTokenAad,
  decryptIntegrationSecret,
  encryptIntegrationSecret,
  resolveCanonicalAppBase,
  resolveZohoEndpoints,
  signZohoOAuthState,
  verifyZohoOAuthState,
} from "@/lib/integrations/zoho-oauth";
import {
  dryRunOrCommitZohoDataset,
  mapZohoAccountTypeToGroupCode,
  pullZohoBooksDataset,
  zohoFetchWithBackoff,
  type ZohoPulledDataset,
} from "@/lib/integrations/zoho-books-client";
import { POST as integrationsPost } from "@/app/api/integrations/route";
import { POST as zohoConnectPost } from "@/app/api/integrations/zoho/connect/route";
import { GET as zohoCallbackGet } from "@/app/api/integrations/zoho/callback/route";
import { GET as tallyExportGet } from "@/app/api/integrations/tally-export/route";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Integrations Schema, Backup Privacy & Lifecycle Safety", () => {
  const schemaText = fs.readFileSync(
    path.resolve(process.cwd(), "prisma/schema.prisma"),
    "utf8"
  );

  it("declares IntegrationConnection and ExternalRecordLink with strict tenant indexes and uniqueness", () => {
    const connMatch = schemaText.match(/model\s+IntegrationConnection\s*\{([\s\S]*?)\n\}/m);
    expect(connMatch).not.toBeNull();
    expect(connMatch![1]).toContain("@@unique([organizationId, provider])");
    expect(connMatch![1]).toContain("@@index([organizationId])");
    expect(connMatch![1]).not.toMatch(/\bFloat\b/);
    expect(connMatch![1]).not.toMatch(/\bUser\s+@relation\b/);

    const linkMatch = schemaText.match(/model\s+ExternalRecordLink\s*\{([\s\S]*?)\n\}/m);
    expect(linkMatch).not.toBeNull();
    expect(linkMatch![1]).toContain("@@unique([organizationId, source, externalId])");
    expect(linkMatch![1]).toContain("@@index([organizationId])");
    expect(linkMatch![1]).not.toMatch(/\bFloat\b/);
    expect(linkMatch![1]).not.toMatch(/\bUser\s+@relation\b/);

    const backupSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/erp/backup-restore.ts"),
      "utf8"
    );
    expect(backupSrc).toContain("externalRecordLinks");
    expect(backupSrc).not.toMatch(/encryptedRefreshToken:\s*true/);

    const integrationsApiSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/integrations/route.ts"),
      "utf8"
    );
    expect(integrationsApiSrc).not.toMatch(/encryptedRefreshToken:\s*true/);
  });

  it("maps every Zoho Books account type to an exact existing TALLY_28_GROUPS code", () => {
    const validCodes = new Set(TALLY_28_GROUPS.map((g) => g.code));
    const samples = [
      "bank",
      "cash",
      "accounts_receivable",
      "accounts_payable",
      "fixed_asset",
      "stock",
      "equity",
      "income",
      "cost_of_goods_sold",
      "other_current_liability",
      "tax_payable",
      "expense",
      "other_current_asset",
    ];
    for (const s of samples) {
      const mapped = mapZohoAccountTypeToGroupCode(s);
      expect(validCodes.has(mapped.groupCode), `${s} -> ${mapped.groupCode} not in TALLY_28_GROUPS`).toBe(true);
    }
    expect(mapZohoAccountTypeToGroupCode("bank")).toEqual({
      groupCode: "GRP-CA-BANK",
      isBankOrCash: true,
    });
    expect(mapZohoAccountTypeToGroupCode("cash")).toEqual({
      groupCode: "GRP-CA-CASH",
      isBankOrCash: true,
    });
    expect(mapZohoAccountTypeToGroupCode("income").groupCode).toBe("GRP-REV");
  });
});

describe("Step 2 — TallyPrime XML Export Round-Trip, Real buildTaxSnapshot, Balance & GUID Idempotency", () => {
  it("exports balanced XML using real buildTaxSnapshot() taxAmount, scales FX GST, emits Vouchers reportName when vouchers-only, and round-trips cleanly", () => {
    // Real production buildTaxSnapshot() produces `taxAmount` (not `amount`)
    const realIntraSnapshot = buildTaxSnapshot({
      regime: "INDIA_GST",
      taxableAmount: "10000.00",
      taxRatePercent: "18",
      sellerGstin: "27AABCA1234F1Z5",
      buyerGstin: "27AACCA9999K1Z2",
    });

    const realForeignIgstSnapshot = buildTaxSnapshot({
      regime: "INDIA_GST",
      taxableAmount: "100.00",
      taxRatePercent: "18",
      isInterState: true,
      sellerGstin: "27AABCA1234F1Z5",
      buyerGstin: "29AACCA9999K1Z2",
    });

    const exported = buildTallyXmlDocument({
      companyName: "Apex & Sons <India> Pvt. Ltd.",
      companyGstin: "27AABCA1234F1Z5",
      fromDate: "2026-04-01",
      toDate: "2026-04-30",
      groups: [
        { id: "g_child", code: "GRP-CA-AR", name: "Sundry Debtors", parentId: "g_root", parentName: "Current Assets" },
        { id: "g_root", code: "GRP-CA", name: "Current Assets", parentId: null, parentName: null },
      ],
      ledgers: [
        {
          id: "l_ar",
          code: "1100",
          name: "Accounts Receivable & Debtors",
          groupName: "Sundry Debtors",
          openingBalance: "25000.00",
          openingSide: "DR",
          partyGstin: "27AACCA9999K1Z2",
        },
        {
          id: "l_sales",
          code: "4000",
          name: "Sales Revenue",
          groupName: "Sales Accounts",
          openingBalance: "0.00",
          openingSide: "CR",
        },
        {
          id: "l_gst",
          code: "2100",
          name: "Output GST Payable",
          groupName: "Duties & Taxes",
          openingBalance: "0.00",
          openingSide: "CR",
        },
        {
          id: "l_utgst",
          code: "2102U",
          name: "Output UTGST",
          groupName: "Duties & Taxes",
          openingBalance: "0.00",
          openingSide: "CR",
        },
      ],
      units: [{ id: "u_nos", code: "NOS", name: "Numbers" }],
      stockItems: [
        {
          id: "i_1",
          sku: "BOLT-M8",
          name: "SS Bolt M8 & Washer",
          uomCode: "NOS",
          hsnSacCode: "7318",
          standardCost: "12.50",
        },
      ],
      costCentres: [{ id: "cc_1", name: "Pune Plant", categoryName: "Branches" }],
      vouchers: [
        {
          id: "vch_abc123",
          voucherNumber: "SV-00001",
          voucherType: "SALES",
          postingDate: "2026-04-15",
          exchangeRate: "1",
          referenceNumber: "INV-2026-001",
          narration: "Invoice for <Batch #1> & Packaging",
          taxSnapshotJson: realIntraSnapshot,
          lines: [
            {
              ledgerName: "Accounts Receivable & Debtors",
              ledgerCode: "1100",
              baseDebit: "11800.0000",
              baseCredit: "0.0000",
              costCentreName: "Pune Plant",
              costCentreCategory: "Branches",
            },
            {
              ledgerName: "Sales Revenue",
              ledgerCode: "4000",
              baseDebit: "0.0000",
              baseCredit: "10000.0000",
            },
            {
              ledgerName: "Output GST Payable",
              ledgerCode: "2100",
              baseDebit: "0.0000",
              baseCredit: "1800.0000",
            },
          ],
        },
        {
          id: "vch_fx_usd",
          voucherNumber: "SV-00002",
          voucherType: "SALES",
          postingDate: "2026-04-16",
          exchangeRate: "85.00",
          taxSnapshotJson: realForeignIgstSnapshot, // $18 IGST * 85 = ₹1,530.00
          lines: [
            {
              ledgerName: "Accounts Receivable & Debtors",
              ledgerCode: "1100",
              baseDebit: "10030.0000",
              baseCredit: "0.0000",
            },
            {
              ledgerName: "Sales Revenue",
              ledgerCode: "4000",
              baseDebit: "0.0000",
              baseCredit: "8500.0000",
            },
            {
              ledgerName: "Output GST Payable",
              ledgerCode: "2100",
              baseDebit: "0.0000",
              baseCredit: "1530.0000",
            },
          ],
        },
      ],
    });

    expect(exported.totals).toEqual({ totalDebit: "21830.00", totalCredit: "21830.00" });
    expect(exported.counts.vouchers).toBe(2);
    expect(exported.reportName).toBe("All Masters");
    expect(exported.xml).toContain(`<GUID>${stableTallyVoucherGuid("vch_abc123")}</GUID>`);
    expect(exported.xml).toContain("<GSTDUTYHEAD>UT Tax</GSTDUTYHEAD>");
    expect(exported.xml).toContain("Output CGST");
    expect(exported.xml).toContain("Output SGST");
    expect(exported.xml).toContain("Output IGST");
    expect(exported.xml.indexOf('NAME="Current Assets"')).toBeLessThan(
      exported.xml.indexOf('NAME="Sundry Debtors"')
    );

    // Round-trip parse through Tally importer (including entity decoding & FX IGST split)
    const parsed = parseTallyBundle(exported.xml);
    expect(parsed.groups).toHaveLength(2);
    expect(parsed.units).toHaveLength(1);
    expect(parsed.stockItems).toHaveLength(1);
    expect(parsed.stockItems[0].hsnSacCode).toBe("7318");
    expect(parsed.costCentres).toHaveLength(1);
    expect(parsed.vouchers).toHaveLength(2);
    expect(parsed.vouchers[0].guid).toBe("primecore-vch_abc123");
    expect(parsed.vouchers[0].entries.map((e) => e.ledgerName)).toEqual([
      "Accounts Receivable & Debtors",
      "Sales Revenue",
      "Output CGST",
      "Output SGST",
    ]);
    expect(parsed.vouchers[1].entries.map((e) => e.ledgerName)).toEqual([
      "Accounts Receivable & Debtors",
      "Sales Revenue",
      "Output IGST",
    ]);

    // Vouchers-only mode must emit <REPORTNAME>Vouchers</REPORTNAME>
    const vouchersOnly = buildTallyXmlDocument({
      companyName: "Apex Precision",
      includeGroups: false,
      includeLedgers: false,
      includeStockItems: false,
      includeCostCentres: false,
      includeVouchers: true,
      groups: [],
      ledgers: [],
      units: [],
      stockItems: [],
      costCentres: [],
      vouchers: [
        {
          id: "v1",
          voucherNumber: "JV-1",
          voucherType: "JOURNAL",
          postingDate: "2026-04-15",
          lines: [
            { ledgerName: "Cash", baseDebit: "100.00", baseCredit: "0.00" },
            { ledgerName: "Sales", baseDebit: "0.00", baseCredit: "100.00" },
          ],
        },
      ],
    });
    expect(vouchersOnly.reportName).toBe("Vouchers");
    expect(vouchersOnly.xml).toContain("<REPORTNAME>Vouchers</REPORTNAME>");
  });

  it("parses Tally contra/discount lines using authoritative signed <AMOUNT> and ignores zero lines", () => {
    const contraXml = `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>
      <VOUCHER VCHTYPE="Sales">
        <DATE>20260418</DATE>
        <VOUCHERNUMBER>SV-CONTRA-1</VOUCHERNUMBER>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Customer A</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <AMOUNT>-950.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Trade Discount Allowed</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>-50.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Round Off</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>0.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>Sales Revenue</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>1000.00</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

    const parsed = parseTallyBundle(contraXml);
    expect(parsed.vouchers).toHaveLength(1);
    expect(parsed.vouchers[0].entries).toHaveLength(3); // zero Round Off filtered out
    const discount = parsed.vouchers[0].entries.find((e) => e.ledgerName === "Trade Discount Allowed");
    expect(discount).toEqual({
      ledgerName: "Trade Discount Allowed",
      amount: "50.00",
      isDebit: true, // negative <AMOUNT> wins over ISDEEMEDPOSITIVE=No
    });
  });

  it("halts export with TallyExportBalanceError when any voucher has Dr !== Cr", () => {
    expect(() =>
      buildTallyXmlDocument({
        companyName: "Apex Precision",
        groups: [],
        ledgers: [],
        units: [],
        stockItems: [],
        costCentres: [],
        vouchers: [
          {
            id: "vch_bad",
            voucherNumber: "JV-ERR-01",
            voucherType: "JOURNAL",
            postingDate: "2026-04-20",
            lines: [
              { ledgerName: "Cash", baseDebit: "1000.00", baseCredit: "0.00" },
              { ledgerName: "Sales", baseDebit: "0.00", baseCredit: "999.95" },
            ],
          },
        ],
      })
    ).toThrow(TallyExportBalanceError);
  });

  it("skips EditLog writes on preview=true and enforces audit:read RBAC on /api/integrations/tally-export", async () => {
    vi.spyOn(prisma.voucher, "count").mockResolvedValueOnce(0);
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValueOnce({
      id: "org_1",
      name: "Apex",
      gstin: null,
      status: "ACTIVE",
    } as never);
    vi.spyOn(prisma.accountGroup, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.ledgerAccount, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.party, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.unitOfMeasure, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.item, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.costCentre, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.voucher, "findMany").mockResolvedValueOnce([] as never);
    const editSpy = vi.spyOn(editLog, "recordEditLog");

    await exportOrganizationTallyXml({
      organizationId: "org_1",
      actorId: "u1",
      preview: true,
    });
    expect(editSpy).not.toHaveBeenCalled();

    // RBAC: STAFF does not have audit:read -> 403 Forbidden
    vi.spyOn(sessionModule, "requireSession").mockRejectedValueOnce(
      new AuthError("Forbidden: missing permission 'audit:read'", 403)
    );
    const res = await tallyExportGet(new Request("http://localhost:3000/api/integrations/tally-export"));
    expect(res.status).toBe(403);
  });

  it("skips duplicate Tally vouchers when re-importing the exact same GUID", async () => {
    const exported = buildTallyXmlDocument({
      companyName: "Apex Precision",
      groups: [],
      ledgers: [],
      units: [],
      stockItems: [],
      costCentres: [],
      vouchers: [
        {
          id: "vch_guid_01",
          voucherNumber: "JV-001",
          voucherType: "JOURNAL",
          postingDate: "2026-04-21",
          lines: [
            { ledgerName: "Cash-in-Hand", baseDebit: "5000.00", baseCredit: "0.00" },
            { ledgerName: "Capital", baseDebit: "0.00", baseCredit: "5000.00" },
          ],
        },
      ],
    });

    const persistedLinks = new Set<string>();
    vi.spyOn(recordLock, "assertNotLocked").mockResolvedValue(undefined as never);
    vi.spyOn(prisma.externalRecordLink, "findMany").mockImplementation((async (args: { where?: { externalId?: { in?: string[] } } }) => {
      const requested = args?.where?.externalId?.in ?? [];
      return requested
        .filter((id) => persistedLinks.has(id))
        .map((externalId) => ({ externalId }));
    }) as never);
    vi.spyOn(prisma.externalRecordLink, "upsert").mockImplementation((async (args: { create: { externalId: string } }) => {
      persistedLinks.add(args.create.externalId);
      return args.create;
    }) as never);
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValue({
      baseCurrencyCode: "INR",
      status: "ACTIVE",
    } as never);
    vi.spyOn(prisma.accountGroup, "findMany").mockResolvedValue([{ id: "grp_1", name: "Current Assets" }] as never);
    vi.spyOn(prisma.ledgerAccount, "findMany").mockResolvedValue([
      { id: "l_cash", name: "Cash-in-Hand" },
      { id: "l_cap", name: "Capital" },
    ] as never);
    const postSpy = vi
      .spyOn(voucherEngine, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_new_1" } } as never);
    vi.spyOn(prisma.importJob, "create").mockImplementation((async (args: { data: Record<string, unknown> }) => ({
      id: `job_${persistedLinks.size + 1}`,
      ...args.data,
      errors: [],
    })) as never);

    const first = await dryRunOrImportTally({
      organizationId: "org_1",
      fileName: "export.xml",
      rawContent: exported.xml,
      sourceType: "TALLY_XML",
      dryRun: false,
      actorId: "user_1",
    });
    expect(first.dryRun).toBe(false);
    expect(first.job?.importedRows).toBe(1);
    expect(postSpy).toHaveBeenCalledTimes(1);

    const drySecond = await dryRunOrImportTally({
      organizationId: "org_1",
      fileName: "export.xml",
      rawContent: exported.xml,
      sourceType: "TALLY_XML",
      dryRun: true,
      actorId: "user_1",
    });
    expect(drySecond.dryRun).toBe(true);
    expect(drySecond.counts?.duplicateVouchers).toBe(1);
    expect(drySecond.validVouchers).toBe(0);

    const second = await dryRunOrImportTally({
      organizationId: "org_1",
      fileName: "export.xml",
      rawContent: exported.xml,
      sourceType: "TALLY_XML",
      dryRun: false,
      actorId: "user_1",
    });
    expect(second.job?.importedRows).toBe(0);
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  it("blocks rollbackImportJob when an imported invoice already has payment allocations or live e-Invoice IRN", async () => {
    vi.spyOn(recordLock, "assertNotLocked").mockResolvedValue(undefined as never);
    const txStub = {
      organization: { findUnique: vi.fn().mockResolvedValue({ status: "ACTIVE" }) },
      importJob: {
        findFirstOrThrow: vi.fn().mockResolvedValue({
          id: "job_1",
          organizationId: "org_1",
          status: "COMPLETED",
          fileName: "zoho_pull",
          summaryJson: { createdInvoiceIds: ["inv_paid_1"] },
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      salesInvoice: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "inv_paid_1",
            invoiceNumber: "INV-001",
            invoiceDate: new Date("2026-04-15"),
            status: "PARTIALLY_PAID",
            amountPaid: "500.0000",
            balanceDue: "500.0000",
            eInvoiceIrn: null,
            allocations: [{ id: "alloc_1" }],
            creditNotes: [],
          },
        ]),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(txStub)) as never);

    await expect(rollbackImportJob("org_1", "job_1", "u1")).rejects.toThrow(/payment allocations exist/i);
  });
});

describe("Step 3 — Zoho OAuth Token Encryption (AAD), State CSRF, Prototype & Scope Guards, 429 Backoff", () => {
  const secretKey = "super-strong-aes-256-gcm-integration-key-2026";

  it("encrypts and decrypts refresh tokens with AES-256-GCM + tenant AAD and rejects tampering, wrong key, or cross-tenant AAD", () => {
    const token = "1000.abcdef1234567890.secret_refresh_token";
    const aadA = buildIntegrationTokenAad("org_A");
    const aadB = buildIntegrationTokenAad("org_B");

    const enc1 = encryptIntegrationSecret(token, secretKey, aadA);
    const enc2 = encryptIntegrationSecret(token, secretKey, aadA);

    expect(enc1).not.toBe(enc2);
    expect(enc1).not.toContain(token);
    expect(decryptIntegrationSecret(enc1, secretKey, aadA)).toBe(token);

    // Cross-tenant AAD transplant rejected
    expect(() => decryptIntegrationSecret(enc1, secretKey, aadB)).toThrow(ZohoOAuthError);

    // Wrong key rejected
    expect(() => decryptIntegrationSecret(enc1, "different-wrong-encryption-key-9999", aadA)).toThrow(
      ZohoOAuthError
    );

    // Tampered ciphertext rejected
    const parsed = JSON.parse(enc1) as { ciphertext: string };
    const flipped = Buffer.from(parsed.ciphertext, "base64");
    flipped[0] ^= 0xff;
    parsed.ciphertext = flipped.toString("base64");
    expect(() => decryptIntegrationSecret(JSON.stringify(parsed), secretKey, aadA)).toThrow(
      ZohoOAuthError
    );
  });

  it("verifies signed OAuth state + nonce cookie and rejects tampering, expiry, cross-tenant replay, prototype DCs, non-READ scopes, and non-Zoho URLs", () => {
    const stateSecret = "unit-test-oauth-state-signing-secret-32chars";
    const now = 1_750_000_000;
    const state = signZohoOAuthState(
      {
        organizationId: "org_A",
        userId: "user_1",
        dataCenter: "in",
        nonce: "nonce_abc123",
        ttlSeconds: 300,
        nowSeconds: now,
      },
      stateSecret
    );

    const verified = verifyZohoOAuthState(
      state,
      { organizationId: "org_A", userId: "user_1", expectedNonce: "nonce_abc123", nowSeconds: now + 60 },
      stateSecret
    );
    expect(verified.dataCenter).toBe("in");

    // Nonce mismatch rejected
    expect(() =>
      verifyZohoOAuthState(
        state,
        { organizationId: "org_A", userId: "user_1", expectedNonce: "wrong_nonce", nowSeconds: now + 10 },
        stateSecret
      )
    ).toThrow(/nonce verification failed/i);

    // Tampered signature rejected
    const [payloadPart, sigPart] = state.split(".");
    expect(() =>
      verifyZohoOAuthState(
        `${payloadPart}.${sigPart.slice(0, -2)}ZZ`,
        { organizationId: "org_A", userId: "user_1", nowSeconds: now + 10 },
        stateSecret
      )
    ).toThrow(/signature verification failed/i);

    // Cross-tenant hijack rejected
    expect(() =>
      verifyZohoOAuthState(
        state,
        { organizationId: "org_B", userId: "user_1", nowSeconds: now + 10 },
        stateSecret
      )
    ).toThrow(/tenant or user mismatch/i);

    // Expired state rejected
    expect(() =>
      verifyZohoOAuthState(
        state,
        { organizationId: "org_A", userId: "user_1", nowSeconds: now + 301 },
        stateSecret
      )
    ).toThrow(/expired/i);

    // Prototype & arbitrary DC rejected (SSRF defense)
    expect(() => resolveZohoEndpoints("constructor")).toThrow(ZohoOAuthError);
    expect(() => resolveZohoEndpoints("toString")).toThrow(ZohoOAuthError);
    expect(() => resolveZohoEndpoints("evil.example.com")).toThrow(ZohoOAuthError);
    expect(() => assertAllowedZohoApiUrl("https://evil.example.com/books/v3/contacts")).toThrow(
      ZohoOAuthError
    );

    // Strictly READ-ONLY scopes enforced
    expect(() => assertReadOnlyZohoScopes("ZohoBooks.fullaccess.READ")).not.toThrow();
    expect(() => assertReadOnlyZohoScopes("ZohoBooks.fullaccess.ALL")).toThrow(ZohoOAuthError);
  });

  it("enforces 423 Locked on SHUT/ARCHIVED orgs across zoho/connect, zoho/callback (never 302!), DISCONNECT_ZOHO, and SELECT_ZOHO_ORG", async () => {
    const shutSession = {
      userId: "u_owner",
      organizationId: "org_shut",
      email: "owner@test.in",
      fullName: "Owner",
      role: "OWNER" as const,
      preferredUxMode: "MODERN" as const,
      organizationStatus: "SHUT" as const,
    };
    vi.spyOn(sessionModule, "requireSession").mockResolvedValue(shutSession);

    const connectRes = await zohoConnectPost(
      new Request("http://localhost:3000/api/integrations/zoho/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataCenter: "in" }),
      })
    );
    expect(connectRes.status).toBe(423);

    const callbackRes = await zohoCallbackGet(
      new Request("http://localhost:3000/api/integrations/zoho/callback?code=abc&state=xyz")
    );
    expect(callbackRes.status).toBe(423); // Preserves 423, NEVER converts AuthError into 302

    const disconnectRes = await integrationsPost(
      new Request("http://localhost:3000/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "DISCONNECT_ZOHO" }),
      })
    );
    expect(disconnectRes.status).toBe(423);

    const selectRes = await integrationsPost(
      new Request("http://localhost:3000/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "SELECT_ZOHO_ORG",
          externalOrgId: "60012345",
          externalOrgName: "Acme Zoho",
        }),
      })
    );
    expect(selectRes.status).toBe(423);
  });

  it("backs off and retries cleanly on HTTP 429 honoring Retry-After and exponential delay", async () => {
    const sleeps: number[] = [];
    let calls = 0;

    const fakeFetch = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return new Response(JSON.stringify({ message: "Too many requests" }), {
          status: 429,
          headers: { "Retry-After": "2" },
        });
      }
      if (calls === 2) {
        return new Response(JSON.stringify({ message: "Still limited" }), {
          status: 429,
        });
      }
      return new Response(JSON.stringify({ contacts: [{ contact_id: "c1" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await zohoFetchWithBackoff<{ contacts: Array<{ contact_id: string }> }>(
      "https://www.zohoapis.in/books/v3/contacts",
      "fake-access-token",
      {
        maxRetries: 3,
        baseDelayMs: 250,
        maxDelayMs: 5000,
        fetchFn: fakeFetch as unknown as typeof fetch,
        sleepFn: async (ms) => {
          sleeps.push(ms);
        },
      }
    );

    expect(result.contacts).toHaveLength(1);
    expect(calls).toBe(3);
    expect(sleeps).toEqual([2000, 500]);
  });

  it("skips draft/void Zoho documents, never defaults foreign exchange_rate to 1, and makes ZERO detail calls for already-linked docs", async () => {
    const fetchedUrls: string[] = [];
    const fakeFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.includes("/invoices?")) {
        return new Response(
          JSON.stringify({
            invoices: [
              { invoice_id: "inv_draft", status: "draft", invoice_number: "D-1" },
              { invoice_id: "inv_already_linked", status: "sent", invoice_number: "INV-OLD" },
              {
                invoice_id: "inv_usd_missing_fx",
                status: "sent",
                invoice_number: "INV-USD-1",
                currency_code: "USD",
                date: "2026-04-15",
                line_items: [{ name: "Consulting", quantity: 1, rate: 500, tax_percentage: 0 }],
              },
            ],
            page_context: { has_more_page: false },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/journals?")) {
        return new Response(
          JSON.stringify({
            journals: [
              { journal_id: "j_draft", status: "draft" },
              { journal_id: "j_void", status: "void" },
            ],
            page_context: { has_more_page: false },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const pulled = await pullZohoBooksDataset({
      accessToken: "tok",
      dataCenter: "in",
      zohoOrgId: "600123",
      orgBaseCurrency: "INR",
      entities: ["invoices", "journals"],
      skipExternalIds: new Set(["INV:inv_already_linked"]),
      backoff: { fetchFn: fakeFetch as unknown as typeof fetch, sleepFn: async () => {} },
    });

    // Draft invoice and draft/void journals skipped completely
    expect(pulled.journals).toHaveLength(0);
    expect(pulled.invoices.map((i) => i.externalId)).toEqual([
      "inv_already_linked",
      "inv_usd_missing_fx",
    ]);
    // Zero detail HTTP requests were made for already-linked invoice
    expect(fetchedUrls.some((u) => u.includes("/invoices/inv_already_linked"))).toBe(false);
    // Foreign USD invoice with missing exchange_rate MUST resolve to 0.0000 (fail closed, NEVER 1.0000!)
    const usdInv = pulled.invoices.find((i) => i.externalId === "inv_usd_missing_fx")!;
    expect(usdInv.exchangeRate).toBe("0.0000");
  });
});

describe("Step 3 — Zoho Live Import Idempotency, 423 Locked & Lock-Date Enforcement", () => {
  const sampleDataset: ZohoPulledDataset = {
    accounts: [{ externalId: "za_1", name: "Zoho Marketing Expense", accountType: "expense" }],
    parties: [
      {
        externalId: "zp_1",
        code: "ZHO-ZP1",
        name: "Zoho Client Pvt Ltd",
        partyType: "CUSTOMER",
        currencyCode: "INR",
      },
    ],
    items: [
      {
        externalId: "zi_1",
        sku: "ZHO-SKU-1",
        name: "Cloud Retainer",
        itemType: "SERVICE",
        sellingPrice: "5000.0000",
        standardCost: "0.0000",
        unitCode: "NOS",
      },
    ],
    invoices: [],
    bills: [],
    journals: [
      {
        externalId: "zj_1",
        journalNumber: "JRN-101",
        date: "2026-04-15",
        currencyCode: "INR",
        exchangeRate: "1",
        lines: [
          { accountName: "Zoho Marketing Expense", debitAmount: "2000.0000", creditAmount: "0.0000" },
          { accountName: "Cash-in-Hand", debitAmount: "0.0000", creditAmount: "2000.0000" },
        ],
      },
    ],
  };

  it("rejects SHUT and ARCHIVED organizations with 423 Locked", async () => {
    for (const status of ["SHUT", "ARCHIVED"] as const) {
      vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValueOnce({
        id: "org_locked",
        status,
        baseCurrencyCode: "INR",
        activeTaxRegime: "INDIA_GST",
      } as never);

      try {
        await dryRunOrCommitZohoDataset({
          organizationId: "org_locked",
          actorId: "u1",
          dataset: sampleDataset,
          dryRun: false,
        });
        expect.fail(`Expected 423 for status ${status}`);
      } catch (err) {
        expect(err).toBeInstanceOf(AuthError);
        expect((err as AuthError).status).toBe(423);
      }
    }
  });

  it("blocks journals/invoices dated inside a locked period or missing foreign FX rate in dry-run", async () => {
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValue({
      id: "org_1",
      status: "ACTIVE",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
    } as never);
    vi.spyOn(prisma.externalRecordLink, "findMany").mockResolvedValue([] as never);
    vi.spyOn(recordLock, "assertNotLocked").mockRejectedValue(
      new RecordLockError("Period locked through 2026-04-30 (GST filed).")
    );

    const dry = await dryRunOrCommitZohoDataset({
      organizationId: "org_1",
      actorId: "u1",
      dataset: {
        accounts: [],
        parties: [],
        items: [],
        invoices: [],
        bills: [],
        journals: [
          sampleDataset.journals[0],
          {
            externalId: "zj_usd_no_fx",
            journalNumber: "JRN-USD",
            date: "2026-05-01",
            currencyCode: "USD",
            exchangeRate: "0.0000",
            lines: [
              { accountName: "Bank", debitAmount: "100.0000", creditAmount: "0.0000" },
              { accountName: "Sales", debitAmount: "0.0000", creditAmount: "100.0000" },
            ],
          },
        ],
      },
      dryRun: true,
    });
    expect(dry.dryRun).toBe(true);
    if (dry.dryRun) {
      expect(dry.errors).toHaveLength(2);
      expect(dry.errors[0].errorMessage).toMatch(/Period locked/);
      expect(dry.errors[1].errorMessage).toMatch(/missing positive exchangeRate/i);
      expect(dry.validNewRows).toBe(0);
    }
  });

  it("creates zero duplicate rows on a second pull when ExternalRecordLink already exists", async () => {
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValue({
      id: "org_1",
      status: "ACTIVE",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
    } as never);
    vi.spyOn(recordLock, "assertNotLocked").mockResolvedValue(undefined as never);
    vi.spyOn(editLog, "recordEditLog").mockResolvedValue({} as never);

    const linkedIds = ["ACC:za_1", "PTY:zp_1", "ITM:zi_1", "JRN:zj_1"];
    vi.spyOn(prisma.externalRecordLink, "findMany").mockResolvedValue(
      linkedIds.map((externalId) => ({
        externalId,
        entityType: externalId.split(":")[0],
        entityId: `existing_${externalId}`,
        externalHash: "different_or_same",
      })) as never
    );

    vi.spyOn(prisma.accountGroup, "findMany").mockResolvedValue([{ id: "g1", code: "GRP-IND-EXP" }] as never);
    vi.spyOn(prisma.ledgerAccount, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.party, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.item, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.unitOfMeasure, "findMany").mockResolvedValue([] as never);

    const ledgerCreateSpy = vi.spyOn(prisma.ledgerAccount, "create");
    const partyCreateSpy = vi.spyOn(prisma.party, "create");
    const itemCreateSpy = vi.spyOn(prisma.item, "create");
    const voucherPostSpy = vi.spyOn(voucherEngine, "createAndPostVoucher");
    vi.spyOn(prisma.ledgerAccount, "updateMany").mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.party, "updateMany").mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.item, "updateMany").mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.externalRecordLink, "updateMany").mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.importJob, "create").mockResolvedValue({ id: "job_dup_1" } as never);
    vi.spyOn(prisma.importJob, "findUnique").mockResolvedValue({
      id: "job_dup_1",
      status: "COMPLETED",
      errors: [],
    } as never);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        importJob: { update: vi.fn().mockResolvedValue({ id: "job_dup_1" }) },
        integrationConnection: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      })) as never);

    const res = await dryRunOrCommitZohoDataset({
      organizationId: "org_1",
      actorId: "u1",
      dataset: sampleDataset,
      dryRun: false,
    });

    expect(res.dryRun).toBe(false);
    if (!res.dryRun) {
      expect(ledgerCreateSpy).not.toHaveBeenCalled();
      expect(partyCreateSpy).not.toHaveBeenCalled();
      expect(itemCreateSpy).not.toHaveBeenCalled();
      expect(voucherPostSpy).not.toHaveBeenCalled();
      expect(res.summary.skippedDuplicates).toBe(1);
      expect(res.summary.updatedMasters).toBe(3);
    }
  });

  it("Carbon Audit Regressions: Vercel OAuth canonical URL, 2-step Vouchers XML GST name consistency, 4dp->2dp FX reconciliation, single-pass XML unescape, and Zoho expectedTotal check", async () => {
    // 1. resolveCanonicalAppBase ignores localhost NEXT_PUBLIC_APP_URL on Vercel production
    const prevVercel = process.env.VERCEL;
    const prevVercelEnv = process.env.VERCEL_ENV;
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    const prevProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    try {
      process.env.VERCEL = "1";
      process.env.VERCEL_ENV = "production";
      process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
      process.env.VERCEL_PROJECT_PRODUCTION_URL = "primecore-erp.vercel.app";
      expect(
        resolveCanonicalAppBase("https://primecore-95qqczvba.vercel.app/api/integrations/zoho/connect")
      ).toBe("https://primecore-erp.vercel.app");
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevVercelEnv;
      if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      if (prevProdUrl === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
      else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevProdUrl;
    }

    // 2. Two-step Vouchers-only XML uses exact COA 2101/2102 names AND reconciles 1-paisa 4dp->2dp FX residual
    const snap = buildTaxSnapshot({
      regime: "INDIA_GST",
      taxableAmount: "1000.00",
      taxRatePercent: "18",
      sellerGstin: "27AABCA1234F1Z5",
      buyerGstin: "27AACCA9999K1Z2",
    });
    const vchOnly = buildTallyXmlDocument({
      companyName: "Apex",
      includeGroups: false,
      includeLedgers: false,
      includeStockItems: false,
      includeCostCentres: false,
      includeVouchers: true,
      groups: [],
      ledgers: [
        { id: "l1", code: "2101", name: "CGST Payable (2101)", groupName: "Duties & Taxes", openingBalance: "0", openingSide: "CR" },
        { id: "l2", code: "2102", name: "SGST Payable (2102)", groupName: "Duties & Taxes", openingBalance: "0", openingSide: "CR" },
      ],
      units: [],
      stockItems: [],
      costCentres: [],
      vouchers: [
        {
          id: "v_gst",
          voucherNumber: "SV-10",
          voucherType: "SALES",
          postingDate: "2026-04-15",
          taxSnapshotJson: snap,
          lines: [
            { ledgerName: "AR", ledgerCode: "1100", baseDebit: "1180.0000", baseCredit: "0.0000" },
            { ledgerName: "Sales", ledgerCode: "4000", baseDebit: "0.0000", baseCredit: "1000.0000" },
            { ledgerName: "GST", ledgerCode: "2100", baseDebit: "0.0000", baseCredit: "180.0000" },
          ],
        },
        {
          // Strictly balanced at 4dp: 33.3340 + 33.3340 + 33.3320 === 100.0000
          id: "v_fx4",
          voucherNumber: "JV-FX4",
          voucherType: "JOURNAL",
          postingDate: "2026-04-16",
          lines: [
            { ledgerName: "AR", baseDebit: "100.0000", baseCredit: "0.0000" },
            { ledgerName: "Rev A", baseDebit: "0.0000", baseCredit: "33.3340" },
            { ledgerName: "Rev B", baseDebit: "0.0000", baseCredit: "33.3340" },
            { ledgerName: "Rev C", baseDebit: "0.0000", baseCredit: "33.3320" },
          ],
        },
      ],
    });
    expect(vchOnly.counts.ledgers).toBe(0); // No <LEDGER> masters emitted in Vouchers-only XML
    expect(vchOnly.xml).not.toContain("<LEDGER ");
    expect(vchOnly.xml).toContain("<LEDGERNAME>CGST Payable (2101)</LEDGERNAME>");
    expect(vchOnly.xml).toContain("<LEDGERNAME>SGST Payable (2102)</LEDGERNAME>");
    expect(vchOnly.totals).toEqual({ totalDebit: "1280.00", totalCredit: "1280.00" });

    // 3. Single-pass XML decoder never double-unescapes &amp;lt; into <
    const doubleEncXml = `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>
      <COSTCENTRE NAME="A &amp;lt; B" />
    </TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    const parsedDouble = parseTallyBundle(doubleEncXml);
    expect(parsedDouble.costCentres[0].name).toBe("A &lt; B");

    // 4. Zoho expectedTotal reconciliation catches unmapped header shipping/adjustments
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValueOnce({
      id: "org_1",
      status: "ACTIVE",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
    } as never);
    vi.spyOn(prisma.externalRecordLink, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(recordLock, "assertNotLocked").mockResolvedValue(undefined as never);

    const mismatchDry = await dryRunOrCommitZohoDataset({
      organizationId: "org_1",
      actorId: "u1",
      dryRun: true,
      dataset: {
        accounts: [],
        parties: [],
        items: [],
        bills: [],
        journals: [],
        invoices: [
          {
            externalId: "inv_ship_mismatch",
            invoiceNumber: "ZINV-99",
            date: "2026-04-20",
            customerName: "Client",
            currencyCode: "INR",
            exchangeRate: "1.0000",
            expectedTotal: "1450.0000", // Line + 18% GST is 1180.00, missing 270.00 shipping
            lines: [{ description: "Item", quantity: "1.0000", unitPrice: "1000.0000", taxRatePct: "18.0000" }],
          },
        ],
      },
    });
    expect(mismatchDry.dryRun).toBe(true);
    if (mismatchDry.dryRun) {
      expect(mismatchDry.errors).toHaveLength(1);
      expect(mismatchDry.errors[0].errorMessage).toMatch(/differs from Zoho document total/i);
    }
  });
});
