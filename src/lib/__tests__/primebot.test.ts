import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import JSZip from "jszip";
import { SafetyPolicyEngine, policy } from "@/lib/bot/safety-policy";
import { assertTenantOwnership, evaluateCompanyMatch, TenantOwnershipError } from "@/lib/bot/company-guard";
import { prisma } from "@/lib/db";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { computeIndirectCashFlowMetrics } from "@/lib/accounting/financial-reports";
import { compute90DayCashflowBuckets, computeCfoHealthScore } from "@/lib/bot/analytics-advisor";
import { ErpAgent, decidePendingAction } from "@/lib/bot/agent";
import { hasPermission } from "@/lib/auth/rbac";
import { d } from "@/lib/decimal";
import {
  exportToCsv,
  exportToExecutiveHtml,
  exportToJson,
  exportToMarkdown,
  exportToXlsx,
} from "@/lib/bot/exporter";
import {
  deterministicParseDocumentText,
  parseDocumentWithOptionalAi,
} from "@/lib/importers/ai-doc-parser";
import {
  ALL_ERP_TOOLS,
  buildGeminiFunctionDeclarations,
  buildMcpToolDefinitions,
  createErpSafetyPolicyEngine,
  getReadToolNames,
  getWriteToolNames,
  validateToolCatalogIdentifiers,
} from "@/lib/bot/tool-registry";
import { DeterministicToolConnection, GeminiByokConnection, extractPartyDetails } from "@/lib/bot/connections";
import { parseInlineMarkdown } from "@/lib/bot/inline-markdown";
import { generateRawApiToken, hashApiToken, hasTokenScope } from "@/lib/bot/api-token";
import { inspectUploadedData, validateAttachmentSize } from "@/lib/bot/ingestion";
import { getErpTool } from "@/lib/bot/tool-registry";
import {
  parseCommercialLinesArg,
  parsePosPaymentsArg,
  parseVoucherLinesArg,
} from "@/lib/bot/tools-write";
import { MAX_ATTACHMENT_BYTES, type BotExecutionContext, type CompanyCandidate, type ExportDataset } from "@/lib/bot/types";
import type { TrialBalanceRow } from "@/types/accounting";

const MOCK_COMPANIES: CompanyCandidate[] = [
  {
    organizationId: "org_in",
    name: "Apex Tech India Pvt Ltd",
    legalName: "Apex Tech India Private Limited",
    baseCurrencyCode: "INR",
    activeTaxRegime: "INDIA_GST",
    gstin: "27AABCA1234F1Z5",
    pan: "AABCA1234F",
    ein: null,
    vatNumber: null,
    role: "OWNER",
    isCurrent: true,
  },
  {
    organizationId: "org_us",
    name: "Apex Cloud Inc",
    legalName: "Apex Cloud Incorporated",
    baseCurrencyCode: "USD",
    activeTaxRegime: "US_SALES_TAX",
    gstin: null,
    pan: null,
    ein: "45-1234567",
    vatNumber: null,
    role: "ADMIN",
    isCurrent: false,
  },
  {
    organizationId: "org_uk",
    name: "Apex Europe Ltd",
    legalName: "Apex Europe Limited",
    baseCurrencyCode: "GBP",
    activeTaxRegime: "UK_EU_VAT",
    gstin: null,
    pan: null,
    ein: null,
    vatNumber: "GB123456789",
    role: "ACCOUNTANT",
    isCurrent: false,
  },
];

function makeMockCtx(): BotExecutionContext {
  return {
    session: {
      userId: "user_1",
      organizationId: "org_in",
      email: "cfo@apextech.in",
      fullName: "Priya Sharma",
      role: "OWNER",
      preferredUxMode: "MODERN",
    },
    organization: MOCK_COMPANIES[0],
    companies: MOCK_COMPANIES,
    fiscalYearCode: "FY2026-27",
    contextRoute: "/dashboard",
    source: "IN_APP",
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PrimeBot 9-Level Safety Policy Engine (Google Antigravity SDK parity)", () => {
  it("enforces exact 9-level precedence order from Specific Deny down to Global Allow", () => {
    const engine = new SafetyPolicyEngine([
      policy.allowAll(),
      policy.askUser("*"),
      policy.denyAll(),
      policy.allow("sales/*"),
      policy.askUser("sales/*"),
      policy.deny("sales/*"),
      policy.allow("sales_list"),
      policy.askUser("sales_post"),
      policy.deny("sales_delete"),
    ]);

    expect(engine.evaluate("sales_delete", {}, { domain: "sales" })).toMatchObject({
      decision: "DENY",
      priorityLevel: 1,
    });
    expect(engine.evaluate("sales_post", {}, { domain: "sales" })).toMatchObject({
      decision: "ASK_USER",
      priorityLevel: 2,
    });
    expect(engine.evaluate("sales_list", {}, { domain: "sales" })).toMatchObject({
      decision: "ALLOW",
      priorityLevel: 3,
    });
    expect(engine.evaluate("sales_other", {}, { domain: "sales" })).toMatchObject({
      decision: "DENY",
      priorityLevel: 4,
    });
    expect(engine.evaluate("unknown_tool")).toMatchObject({
      decision: "DENY",
      priorityLevel: 7,
    });
  });

  it("fails closed when a predicate (`when`) throws a runtime exception", () => {
    const engine = new SafetyPolicyEngine([
      policy.allowAll(),
      policy.deny("post_voucher", {
        name: "deny_broken_predicate",
        when: () => {
          throw new Error("Simulated predicate crash");
        },
      }),
    ]);

    const res = engine.evaluate("post_voucher", { amount: 100 });
    expect(res.decision).toBe("DENY");
    expect(res.failedClosed).toBe(true);
    expect(res.matchedRule).toBe("deny_broken_predicate");
  });

  it("default ERP policy blocks forbidden tools, gates all writes with ASK_USER, allows reads, and denies unknown tools", () => {
    const engine = createErpSafetyPolicyEngine();

    expect(engine.evaluate("hard_delete_posted_voucher").decision).toBe("DENY");
    expect(engine.evaluate("delete_edit_log").decision).toBe("DENY");
    expect(engine.evaluate("nonexistent_arbitrary_tool").decision).toBe("DENY");

    for (const readTool of getReadToolNames()) {
      expect(engine.evaluate(readTool).decision, `Read tool ${readTool}`).toBe("ALLOW");
    }
    for (const writeTool of getWriteToolNames()) {
      expect(engine.evaluate(writeTool).decision, `Write tool ${writeTool}`).toBe("ASK_USER");
    }
  });
});

describe("Multi-Company Identity Verification Guard", () => {
  it("matches active company GSTIN cleanly without requiring confirmation", () => {
    const res = evaluateCompanyMatch({
      text: "Tax Invoice for Apex Tech India GSTIN: 27AABCA1234F1Z5 Total ₹50,000",
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
    });
    expect(res.status).toBe("MATCHED_ACTIVE");
    expect(res.matchedCompany?.organizationId).toBe("org_in");
    expect(res.requiresConfirmation).toBe(false);
  });

  it("detects cross-company mismatch via US EIN and pauses for confirmation", () => {
    const res = evaluateCompanyMatch({
      text: "Vendor Bill for EIN 45-1234567 Total $4,200.00",
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
    });
    expect(res.status).toBe("MISMATCH_OTHER_COMPANY");
    expect(res.matchedCompany?.organizationId).toBe("org_us");
    expect(res.requiresConfirmation).toBe(true);
  });

  it("detects cross-company mismatch via UK VAT number", () => {
    const res = evaluateCompanyMatch({
      text: "Invoice VAT GB123456789 Amount £1,250",
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
    });
    expect(res.status).toBe("MISMATCH_OTHER_COMPANY");
    expect(res.matchedCompany?.organizationId).toBe("org_uk");
    expect(res.requiresConfirmation).toBe(true);
  });

  it("flags ambiguity when multiple company names appear in the same input", () => {
    const res = evaluateCompanyMatch({
      text: "Transfer billing between Apex Tech India and Apex Cloud Inc",
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
    });
    expect(res.status).toBe("AMBIGUOUS");
    expect(res.requiresConfirmation).toBe(true);
  });

  it("detects currency mismatch across companies when active company is INR and input is USD", () => {
    const res = evaluateCompanyMatch({
      text: "Post SaaS subscription invoice for USD 2,500",
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
    });
    expect(res.status).toBe("MISMATCH_OTHER_COMPANY");
    expect(res.matchedCompany?.organizationId).toBe("org_us");
    expect(res.requiresConfirmation).toBe(true);
  });

  it("defaults safely to active company when no conflicting signals exist", () => {
    const res = evaluateCompanyMatch({
      text: "Show my overdue invoices",
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
    });
    expect(res.status).toBe("NO_SIGNALS");
    expect(res.requiresConfirmation).toBe(false);
  });
});

describe("Indirect Operating Cash Flow & CFO Health Score Engine", () => {
  it("computes true indirect operating cash flow (Net Profit + Depreciation - ΔAR - ΔInv + ΔAP) and DSO/DPO/Runway", () => {
    const tbRows: TrialBalanceRow[] = [
      {
        accountId: "a1",
        code: "4000",
        name: "Sales Revenue",
        nature: "INCOME",
        groupName: "Sales Accounts",
        scheduleIIICode: "PL_REV",
        openingDebit: "0.00",
        openingCredit: "0.00",
        periodDebit: "0.00",
        periodCredit: "1000000.00",
        closingDebit: "0.00",
        closingCredit: "1000000.00",
        openingSide: "CR",
      },
      {
        accountId: "a2",
        code: "5000",
        name: "Operating Expenses",
        nature: "EXPENSE",
        groupName: "Indirect Expenses",
        scheduleIIICode: "PL_OPEX",
        openingDebit: "0.00",
        openingCredit: "0.00",
        periodDebit: "600000.00",
        periodCredit: "0.00",
        closingDebit: "600000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
      {
        accountId: "a3",
        code: "5100",
        name: "Depreciation Expense",
        nature: "EXPENSE",
        groupName: "Depreciation",
        scheduleIIICode: "PL_DEP",
        openingDebit: "0.00",
        openingCredit: "0.00",
        periodDebit: "50000.00",
        periodCredit: "0.00",
        closingDebit: "50000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
      {
        accountId: "a4",
        code: "1010",
        name: "HDFC Bank",
        nature: "ASSET",
        groupName: "Bank Accounts",
        scheduleIIICode: "BS_CA_CASH",
        openingDebit: "200000.00",
        openingCredit: "0.00",
        periodDebit: "300000.00",
        periodCredit: "0.00",
        closingDebit: "500000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
      {
        accountId: "a5",
        code: "1100",
        name: "Trade Receivables",
        nature: "ASSET",
        groupName: "Sundry Debtors",
        scheduleIIICode: "BS_CA_TR",
        openingDebit: "100000.00",
        openingCredit: "0.00",
        periodDebit: "80000.00",
        periodCredit: "0.00",
        closingDebit: "180000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
      {
        accountId: "a6",
        code: "1200",
        name: "Stock In Hand",
        nature: "ASSET",
        groupName: "Inventory",
        scheduleIIICode: "BS_CA_INV",
        openingDebit: "50000.00",
        openingCredit: "0.00",
        periodDebit: "20000.00",
        periodCredit: "0.00",
        closingDebit: "70000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
      {
        accountId: "a7",
        code: "2100",
        name: "Trade Payables",
        nature: "LIABILITY",
        groupName: "Sundry Creditors",
        scheduleIIICode: "BS_CL_TP",
        openingDebit: "0.00",
        openingCredit: "90000.00",
        periodDebit: "0.00",
        periodCredit: "40000.00",
        closingDebit: "0.00",
        closingCredit: "130000.00",
        openingSide: "CR",
      },
    ];

    const res = computeIndirectCashFlowMetrics({
      tbRows,
      openReceivablesTotal: "180000.00",
      openPayablesTotal: "130000.00",
    });

    // Net Profit = 1,000,000 - 650,000 = 350,000
    // Dep Add-Back = +50,000
    // ΔAR = +80,000 (cash outflow -80,000)
    // ΔInv = +20,000 (cash outflow -20,000)
    // ΔAP = +40,000 (cash inflow +40,000)
    // Working Capital Adj = 40,000 - 80,000 - 20,000 = -60,000
    // Operating Cash Flow = 350,000 + 50,000 - 60,000 = 340,000.00
    expect(res.summary.netProfit).toBe("350000.00");
    expect(res.cashFlow.indirectBreakdown.depreciationAddBack).toBe("50000.00");
    expect(res.cashFlow.indirectBreakdown.workingCapitalAdjustment).toBe("-60000.00");
    expect(res.cashFlow.operatingCashFlow).toBe("340000.00");
    expect(Number(res.ratios.dsoDays)).toBeCloseTo(65.7, 1);
    expect(Number(res.ratios.currentRatio)).toBeGreaterThan(5);
  });

  it("scores healthy vs distressed companies accurately between 0 and 100", () => {
    const healthy = computeCfoHealthScore({
      currentRatio: "2.40",
      cashRunwayMonths: "14.5",
      cashAndBankClosing: "850000.00",
      netMarginPct: "24.50",
      operatingCashFlow: "420000.00",
      dsoDays: "28.0",
      dpoDays: "40.0",
      overdueReceivables: "5000.00",
      totalReceivables: "150000.00",
      lowStockCount: 0,
      negativeStockCount: 0,
      totalItemsCount: 25,
      criticalAnomalyCount: 0,
      highAnomalyCount: 0,
      trialBalanceBalanced: true,
      lockedPeriodsCount: 3,
    });
    expect(healthy.healthScore).toBeGreaterThanOrEqual(90);
    expect(healthy.grade).toBe("EXCELLENT");

    const distressed = computeCfoHealthScore({
      currentRatio: "0.45",
      cashRunwayMonths: "0.5",
      cashAndBankClosing: "0.00",
      netMarginPct: "-18.00",
      operatingCashFlow: "-250000.00",
      dsoDays: "120.0",
      dpoDays: "15.0",
      overdueReceivables: "90000.00",
      totalReceivables: "100000.00",
      lowStockCount: 6,
      negativeStockCount: 3,
      totalItemsCount: 10,
      criticalAnomalyCount: 4,
      highAnomalyCount: 5,
      trialBalanceBalanced: false,
      lockedPeriodsCount: 0,
    });
    expect(distressed.healthScore).toBeLessThan(35);
    expect(distressed.grade).toBe("CRITICAL");
  });
});

describe("Multi-Format In-Memory Exporter (CSV, Real .xlsx, JSON, Markdown, Executive HTML)", () => {
  const sampleDataset: ExportDataset = {
    title: "Q4 Receivables & Margin Brief",
    subtitle: "Includes <script>alert(1)</script> edge test",
    companyName: "Apex & Sons <India>",
    companyTaxId: "27AABCA1234F1Z5",
    fiscalYear: "FY2026-27",
    currencyCode: "INR",
    kpis: [{ label: "Net Profit", value: "₹3,50,000.00", tone: "success" }],
    sheets: [
      {
        name: "Receivables / AR: Summary",
        columns: [
          { key: "customer", label: "Customer" },
          { key: "amount", label: "Amount", align: "right", format: "currency" },
        ],
        rows: [
          { customer: 'Acme, "Global" Corp', amount: "125000.50" },
          { customer: "Beta <Ltd> & Co", amount: 48000 },
        ],
      },
      {
        name: "KPIs",
        columns: [{ key: "metric", label: "Metric" }, { key: "value", label: "Value" }],
        rows: [{ metric: "Current Ratio", value: "2.15" }],
      },
    ],
    advisoryNotes: [{ priority: "HIGH", title: "Collect Overdue", detail: "Follow up on 30+ day invoices." }],
  };

  it("generates valid RFC-4180 CSV with quoted commas and escaped quotes", () => {
    const csv = exportToCsv(sampleDataset);
    expect(csv).toContain("Customer,Amount");
    expect(csv).toContain('"Acme, ""Global"" Corp",125000.50');
  });

  it("generates a real multi-sheet OOXML .xlsx binary readable by JSZip with proper XML escaping", async () => {
    const bytes = await exportToXlsx(sampleDataset);
    expect(bytes.byteLength).toBeGreaterThan(500);

    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file("[Content_Types].xml")).not.toBeNull();
    expect(zip.file("xl/workbook.xml")).not.toBeNull();
    expect(zip.file("xl/styles.xml")).not.toBeNull();
    expect(zip.file("xl/worksheets/sheet1.xml")).not.toBeNull();
    expect(zip.file("xl/worksheets/sheet2.xml")).not.toBeNull();

    const sheet1Xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheet1Xml).toContain("Beta &lt;Ltd&gt; &amp; Co");
    expect(sheet1Xml).toContain("<v>125000.5</v>");
    expect(sheet1Xml).toContain("<v>48000</v>");
  });

  it("generates valid JSON, Markdown, and XSS-escaped Executive Print HTML", () => {
    const json = JSON.parse(exportToJson(sampleDataset));
    expect(json.meta.companyTaxId).toBe("27AABCA1234F1Z5");
    expect(json.sheets).toHaveLength(2);

    const md = exportToMarkdown(sampleDataset);
    expect(md).toContain("# Q4 Receivables & Margin Brief");
    expect(md).toContain("| Customer | Amount |");

    const html = exportToExecutiveHtml(sampleDataset);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Apex &amp; Sons &lt;India&gt;");
  });
});

describe("Hardened AI Document Parser (Header Auth, Zod, Multimodal, Multi-Currency)", () => {
  it("extracts GSTIN, PAN, EIN, VAT, currency symbols, and classifies Sales Invoice vs Receipt vs Bill deterministically", () => {
    const salesInv = deterministicParseDocumentText(
      "Sales Invoice To: EuroTech GmbH\nInvoice No: INV-EU-99\nDate: 2026-08-15\nVAT: DE123456789\nTax: €180.00\nGrand Total: €1,180.00",
      "INR"
    );
    expect(salesInv.documentType).toBe("SALES_INVOICE");
    expect(salesInv.currencyCode).toBe("EUR");
    expect(salesInv.taxId).toBe("DE123456789");
    expect(salesInv.grandTotal).toBe("1180.00");
    expect(salesInv.subtotal).toBe("1000.00");

    const receipt = deterministicParseDocumentText(
      "Uber Airport Receipt\nDate: 15/08/2026\nTotal: £42.50",
      "GBP"
    );
    expect(receipt.documentType).toBe("EXPENSE_RECEIPT");
    expect(receipt.currencyCode).toBe("GBP");
    expect(receipt.documentDate).toBe("2026-08-15");
  });

  it("sends BYOK Gemini API key strictly in x-goog-api-key header (never URL query) with multimodal inlineData", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    documentType: "VENDOR_BILL",
                    vendorOrPartyName: "Cloudflare Inc",
                    taxId: "45-1234567",
                    documentNumber: "CF-2026-88",
                    documentDate: "2026-10-01",
                    currencyCode: "USD",
                    subtotal: "200.00",
                    taxTotal: "0.00",
                    grandTotal: "200.00",
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const draft = await parseDocumentWithOptionalAi("Cloudflare bill", {
      apiKeyOverride: "AIza_TEST_SECRET_KEY",
      defaultCurrencyCode: "USD",
      attachment: { mimeType: "image/png", base64Data: "iVBORw0KGgo=" },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).not.toContain("?key=");
    expect(String(calledUrl)).not.toContain("AIza_TEST_SECRET_KEY");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("AIza_TEST_SECRET_KEY");
    expect(String(init.body)).toContain("inlineData");
    expect(draft.mode).toBe("GEMINI_BYOK");
    expect(draft.vendorOrPartyName).toBe("Cloudflare Inc");
  });
});

describe("Unified Tool Registry, Connections, API Tokens & Workspace Skill", () => {
  it("guarantees every ERP tool name and parameter is a strict Python snake_case identifier", () => {
    const check = validateToolCatalogIdentifiers();
    expect(check.violations).toEqual([]);
    expect(check.valid).toBe(true);
    expect(ALL_ERP_TOOLS.length).toBeGreaterThanOrEqual(45);
    expect(buildMcpToolDefinitions().length).toBe(ALL_ERP_TOOLS.length);
    expect(buildGeminiFunctionDeclarations().length).toBe(ALL_ERP_TOOLS.length);
  });

  it("deterministic zero-key connection routes analytics, financials, follow-up forms, and reports cleanly", async () => {
    const conn = new DeterministicToolConnection();
    const ctx = makeMockCtx();

    const cfoPlan = await conn.planTurn({
      prompt: "Generate a CFO executive health brief and guidance",
      history: [],
      ctx,
    });
    expect(cfoPlan.mode).toBe("DETERMINISTIC");
    expect(cfoPlan.toolCalls[0]?.toolName).toBe("get_cfo_executive_brief");

    const voucherFormPlan = await conn.planTurn({
      prompt: "Post a journal voucher",
      history: [],
      ctx,
    });
    expect(voucherFormPlan.followUpBlocks?.[0]?.type).toBe("follow_up_form");

    const reportPlan = await conn.planTurn({
      prompt: "Run bills receivable report",
      history: [],
      ctx,
    });
    expect(reportPlan.toolCalls[0]).toEqual({
      toolName: "run_erp_report",
      args: { report_key: "bills-receivable" },
    });
  });

  it("GeminiByokConnection sends x-goog-api-key header, parses function calls, and falls back gracefully on HTTP errors", async () => {
    const ctx = makeMockCtx();
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ functionCall: { name: "get_financial_statements", args: {} } }],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 25 },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const conn = new GeminiByokConnection("AIza_MOCK_KEY");
    const plan = await conn.planTurn({ prompt: "Show my P&L", history: [], ctx });
    expect(plan.mode).toBe("GEMINI_BYOK");
    expect(plan.toolCalls[0]?.toolName).toBe("get_financial_statements");
    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "AIza_MOCK_KEY"
    );

    // Fallback test on HTTP 429
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429 });
    const fbPlan = await conn.planTurn({ prompt: "Show CFO health score", history: [], ctx });
    expect(fbPlan.mode).toBe("DETERMINISTIC");
    expect(fbPlan.fallbackReason).toContain("HTTP 429");
  });

  it("generates hashed scoped API tokens and enforces 2.5 MB attachment limit", () => {
    const issued = generateRawApiToken();
    expect(issued.rawToken.startsWith("pc_live_")).toBe(true);
    expect(hashApiToken(issued.rawToken)).toBe(issued.hash);
    expect(hasTokenScope(["mcp:read", "mcp:stage_write"], "mcp:read")).toBe(true);
    expect(hasTokenScope(["mcp:read", "mcp:stage_write"], "mcp:commit")).toBe(false);

    expect(() =>
      validateAttachmentSize({
        name: "huge.pdf",
        mimeType: "application/pdf",
        sizeBytes: MAX_ATTACHMENT_BYTES + 1,
      })
    ).toThrow(/2\.5 MB/);
  });

  it("ships valid primecore-erp-agent workspace skill & Python Google Antigravity companion script", () => {
    const skillPath = path.resolve(process.cwd(), ".agents/skills/primecore-erp-agent/SKILL.md");
    const matrixPath = path.resolve(
      process.cwd(),
      ".agents/skills/primecore-erp-agent/references/tool-safety-matrix.md"
    );
    const pyPath = path.resolve(process.cwd(), "scripts/agy_erp_agent.py");

    const skillContent = fs.readFileSync(skillPath, "utf8");
    expect(skillContent.startsWith("---")).toBe(true);
    expect(skillContent).toContain("name: primecore-erp-agent");
    expect(fs.existsSync(matrixPath)).toBe(true);

    const pyContent = fs.readFileSync(pyPath, "utf8");
    expect(pyContent).toContain("McpStreamableHttpServer");
    expect(pyContent).toContain("policy.deny_all()");
  });

  it("enforces explicit tenant ownership checks and rejects cross-tenant foreign record IDs", async () => {
    vi.spyOn(prisma.ledgerAccount, "count").mockResolvedValueOnce(1);
    await expect(
      assertTenantOwnership("org_in", { accountIds: ["acc_ok", "acc_other_org"] })
    ).rejects.toBeInstanceOf(TenantOwnershipError);

    vi.spyOn(prisma.party, "findFirst").mockResolvedValueOnce(null);
    await expect(
      assertTenantOwnership("org_in", { partyId: "party_foreign_org" })
    ).rejects.toThrow(/Party ID does not belong/);

    vi.spyOn(prisma.ledgerAccount, "count").mockResolvedValueOnce(2);
    await expect(
      assertTenantOwnership("org_in", { accountIds: ["acc_1", "acc_2"] })
    ).resolves.toBeUndefined();
  });

  it("MCP /api/mcp endpoint rejects invalid Bearer tokens with 401 and serves JSON-RPC initialize & tools/list for valid scoped ApiToken", async () => {
    // 1) Invalid bearer token -> 401
    vi.spyOn(prisma.apiToken, "findUnique").mockResolvedValueOnce(null);
    const unauthReq = new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer pc_live_invalid_token_1234567890",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    const unauthRes = await mcpPost(unauthReq);
    expect(unauthRes.status).toBe(401);

    // 2) Valid bearer token -> initialize + tools/list
    const issued = generateRawApiToken();
    const mockTokenRecord = {
      id: "tok_1",
      organizationId: "org_in",
      userId: "user_1",
      name: "Test Token",
      tokenPrefix: issued.prefix,
      tokenHash: issued.hash,
      scopesJson: ["mcp:read", "mcp:stage_write"],
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: new Date(),
      user: {
        id: "user_1",
        organizationId: "org_in",
        email: "cfo@apextech.in",
        passwordHash: "x",
        fullName: "Priya Sharma",
        role: "OWNER",
        preferredUxMode: "MODERN",
        isActive: true,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };
    vi.spyOn(prisma.apiToken, "findUnique").mockResolvedValue(mockTokenRecord as never);
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValue({
      id: "mem_1",
      userId: "user_1",
      organizationId: "org_in",
      role: "OWNER",
      isDefault: true,
      createdAt: new Date(),
    } as never);
    vi.spyOn(prisma.apiToken, "update").mockResolvedValue(mockTokenRecord as never);

    const initRes = await mcpPost(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${issued.rawToken}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = await initRes.json();
    expect(initJson.result.serverInfo.name).toBe("primecore-erp-mcp");

    const listRes = await mcpPost(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${issued.rawToken}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.result.tools.length).toBe(ALL_ERP_TOOLS.length + 1);
    expect(
      listJson.result.tools.some((t: { name: string }) => t.name === "get_cfo_executive_brief")
    ).toBe(true);
    expect(
      listJson.result.tools.some((t: { name: string }) => t.name === "approve_pending_action")
    ).toBe(true);
  });
});

describe("PrimeBot Hardening & Adversarial Regression Suite", () => {
  it("rejects unauthorized explicitTargetCompanyId and detects multi-EIN/VAT tax ID ambiguity", () => {
    expect(() =>
      evaluateCompanyMatch({
        text: "Post invoice for $500",
        companies: MOCK_COMPANIES,
        activeOrganizationId: "org_in",
        explicitTargetCompanyId: "org_unauthorized_foreign",
      })
    ).toThrow(TenantOwnershipError);

    const multiTax = evaluateCompanyMatch({
      text: "Intercompany billing between EIN 45-1234567 and VAT GB123456789",
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
    });
    expect(multiTax.status).toBe("AMBIGUOUS");
    expect(multiTax.requiresConfirmation).toBe(true);
    expect(multiTax.candidates.map((c) => c.organizationId).sort()).toEqual(["org_uk", "org_us"]);
  });

  it("projects 90-day cashflow inflows across all three horizons (0-30d, 31-60d, 61-90d) including upcoming invoices", () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    const buckets = compute90DayCashflowBuckets({
      now,
      avgMonthlyPayroll: d("10000"),
      openInvoices: [
        { dueDate: new Date("2026-05-20T00:00:00.000Z"), balanceDue: "5000.00" }, // overdue -> 0-30d
        { dueDate: new Date("2026-06-15T00:00:00.000Z"), balanceDue: "12000.00" }, // +14d -> 0-30d
        { dueDate: new Date("2026-07-15T00:00:00.000Z"), balanceDue: "25000.00" }, // +44d -> 31-60d
        { dueDate: new Date("2026-08-15T00:00:00.000Z"), balanceDue: "18000.00" }, // +75d -> 61-90d
      ],
      openBills: [
        { dueDate: new Date("2026-06-20T00:00:00.000Z"), balanceDue: "4000.00" },
        { dueDate: new Date("2026-07-20T00:00:00.000Z"), balanceDue: "6000.00" },
      ],
    });

    expect(buckets[0]).toEqual({ bucket: "0–30 Days", inflow: 17000, outflow: 14000, net: 3000 });
    expect(buckets[1]).toEqual({ bucket: "31–60 Days", inflow: 25000, outflow: 16000, net: 9000 });
    expect(buckets[2]).toEqual({ bucket: "61–90 Days", inflow: 18000, outflow: 10000, net: 8000 });
  });

  it("flags unbalanced Tally JSON vouchers using decimal.js precision during ingestion inspection", async () => {
    const unbalancedTallyJson = JSON.stringify({
      vouchers: [
        {
          voucherType: "JOURNAL",
          postingDate: "2026-06-01",
          referenceNumber: "JV-BAD-1",
          entries: [
            { ledgerName: "Office Rent", amount: "1000.00", isDebit: true },
            { ledgerName: "Bank", amount: "950.00", isDebit: false },
          ],
        },
      ],
    });
    const preview = await inspectUploadedData({
      rawText: unbalancedTallyJson,
      companies: MOCK_COMPANIES,
      activeOrganizationId: "org_in",
      defaultCurrencyCode: "INR",
    });
    expect(preview.kind).toBe("TALLY_JSON");
    expect(preview.invalidRows).toBe(1);
    expect(preview.validRows).toBe(0);
    expect(preview.errors[0]?.message).toContain("Unbalanced voucher");
  });

  it("strips XML 1.0 control characters from .xlsx and neutralizes CSV formula injection while keeping negative numbers", async () => {
    const nastyDataset: ExportDataset = {
      title: "Security\x00Test\x08Report",
      sheets: [
        {
          name: "Data",
          columns: [
            { key: "label", label: "Label" },
            { key: "amount", label: "Amount", format: "currency" },
          ],
          rows: [
            { label: "=CMD|' /C calc'!A0", amount: "-1250.50" },
            { label: "  Leading Space\x0BName  ", amount: "500.00" },
          ],
        },
      ],
    };

    const csv = exportToCsv(nastyDataset);
    expect(csv).toContain("'=CMD|' /C calc'!A0,-1250.50");

    const xlsxBytes = await exportToXlsx(nastyDataset);
    const zip = await JSZip.loadAsync(xlsxBytes);
    const xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(xml).not.toMatch(/[\x00-\x08\x0B\x0C\x0E-\x1F]/);
    expect(xml).toContain('xml:space="preserve"');
  });

  it("blocks VIEWER role from mutating compliance, anomaly scan, and company creation write tools", () => {
    const toolsToCheck = ["generate_compliance_return", "scan_anomalies", "create_company"];
    for (const name of toolsToCheck) {
      const def = getErpTool(name);
      expect(def?.requiredPermission, `Tool ${name} must define requiredPermission`).toBeTruthy();
      expect(hasPermission("VIEWER", def!.requiredPermission!)).toBe(false);
    }
  });

  it("enforces confirmedCompanyId targeting, avoids duplicate Gemini user turns, and enforces model budget", async () => {
    vi.spyOn(prisma.botSession, "create").mockResolvedValue({ id: "sess_1" } as never);
    vi.spyOn(prisma.botSession, "findUniqueOrThrow").mockResolvedValue({
      summaryText: null,
      totalTokens: 0,
    } as never);
    vi.spyOn(prisma.botMessage, "findMany").mockResolvedValue([
      { id: "m0", role: "USER", content: "Prior message", createdAt: new Date() },
      { id: "m1", role: "ASSISTANT", content: "Prior reply", createdAt: new Date() },
    ] as never);
    vi.spyOn(prisma.botMessage, "create").mockResolvedValue({ id: "m_saved" } as never);
    vi.spyOn(prisma.botSession, "update").mockResolvedValue({ id: "sess_1" } as never);

    // 1) Budget = 0 stops cleanly without calling connection
    const planSpy = vi.fn();
    const zeroBudgetAgent = new ErpAgent({
      connection: { mode: "DETERMINISTIC", planTurn: planSpy },
      budget: { maxModelCalls: 0 },
    });
    const budgetRes = await zeroBudgetAgent.runTurn({ prompt: "Hello", ctx: makeMockCtx() });
    expect(budgetRes.stopReason).toBe("BUDGET_MODEL_CALLS_EXCEEDED");
    expect(planSpy).not.toHaveBeenCalled();

    // 2) Confirmed cross-company write stages under confirmed org_us (NOT active org_in) and does NOT duplicate current prompt in history
    const pendingCreateSpy = vi
      .spyOn(prisma.botPendingAction, "create")
      .mockResolvedValue({ id: "pa_us_1" } as never);

    const agent = new ErpAgent({
      connection: {
        mode: "DETERMINISTIC",
        planTurn: async (p) => {
          // Verify history contains ONLY prior turns (not the current prompt)
          expect(p.history.map((h) => h.content)).toEqual(["Prior message", "Prior reply"]);
          return {
            mode: "DETERMINISTIC",
            toolCalls: [{ toolName: "create_party", args: { code: "US-01", name: "Stripe US", party_type: "VENDOR" } }],
            estimatedInputTokens: 20,
            estimatedOutputTokens: 20,
          };
        },
      },
    });

    const turnRes = await agent.runTurn({
      prompt: "Create vendor Stripe US for EIN 45-1234567",
      ctx: makeMockCtx(),
      confirmedCompanyId: "org_us",
    });

    expect(turnRes.stopReason).toBe("AWAITING_USER_CONFIRMATION");
    expect(pendingCreateSpy).toHaveBeenCalledTimes(1);
    const createdData = pendingCreateSpy.mock.calls[0][0].data;
    expect(createdData.targetCompanyId).toBe("org_us");
    expect(createdData.actionSummary).toContain("Apex Cloud Inc");
  });

  it("prevents concurrent double-approval duplicate commits via atomic BotPendingAction claim", async () => {
    const mockPending = {
      id: "pa_race_1",
      sessionId: null,
      organizationId: "org_in",
      userId: "user_1",
      toolName: "switch_tax_regime",
      domain: "company",
      actionSummary: "Switch tax regime",
      targetCompanyId: "org_in",
      companyMatchJson: null,
      argsJson: { tax_regime: "INDIA_GST" },
      dryRunPreviewJson: {
        checks: { rbacOk: true, periodLockOk: true, tenantOwnershipOk: true, companyMatched: true },
      },
      status: "PENDING",
      resultJson: null,
      errorMessage: null,
      expiresAt: new Date(Date.now() + 60_000),
      decidedAt: null,
      createdAt: new Date(),
    };

    vi.spyOn(prisma.botPendingAction, "findFirst").mockResolvedValue(mockPending as never);
    // Simulate DB atomic compare-and-swap: first caller gets count=1, second concurrent caller gets count=0
    vi.spyOn(prisma.botPendingAction, "updateMany")
      .mockResolvedValueOnce({ count: 1 } as never)
      .mockResolvedValueOnce({ count: 0 } as never);
    vi.spyOn(prisma.botPendingAction, "update").mockResolvedValue({ ...mockPending, status: "APPROVED" } as never);
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValue({
      id: "org_in",
      name: "Apex Tech India Pvt Ltd",
      legalName: "Apex Tech India Private Limited",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
      gstin: "27AABCA1234F1Z5",
      pan: "AABCA1234F",
      ein: null,
      vatNumber: null,
    } as never);
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      role: "OWNER",
      organizationId: "org_in",
      isActive: true,
    } as never);
    vi.spyOn(prisma.organizationMembership, "findMany").mockResolvedValue([] as never);
    const orgUpdateSpy = vi.spyOn(prisma.organization, "update").mockResolvedValue({
      id: "org_in",
      name: "Apex Tech India Pvt Ltd",
      activeTaxRegime: "INDIA_GST",
    } as never);
    vi.spyOn(prisma.editLog, "findFirst").mockResolvedValue({ version: 1 } as never);
    vi.spyOn(prisma.editLog, "create").mockResolvedValue({ id: "el_1" } as never);

    const session = makeMockCtx().session;
    const [first, second] = await Promise.allSettled([
      decidePendingAction({ pendingActionId: "pa_race_1", decision: "APPROVE", session }),
      decidePendingAction({ pendingActionId: "pa_race_1", decision: "APPROVE", session }),
    ]);

    expect(first.status).toBe("fulfilled");
    expect(second.status).toBe("rejected");
    expect(orgUpdateSpy).toHaveBeenCalledTimes(1);
  });

  it("refuses to commit a BotPendingAction whose stored dry-run periodLockOk guardrail failed", async () => {
    const lockedPending = {
      id: "pa_locked_1",
      sessionId: null,
      organizationId: "org_in",
      userId: "user_1",
      toolName: "post_voucher",
      domain: "accounting",
      actionSummary: "Post voucher into locked period",
      targetCompanyId: "org_in",
      companyMatchJson: null,
      argsJson: {},
      dryRunPreviewJson: {
        warnings: ["Period Apr 2026 is locked."],
        checks: { rbacOk: true, periodLockOk: false, tenantOwnershipOk: true, companyMatched: true },
      },
      status: "PENDING",
      resultJson: null,
      errorMessage: null,
      expiresAt: new Date(Date.now() + 60_000),
      decidedAt: null,
      createdAt: new Date(),
    };

    vi.spyOn(prisma.botPendingAction, "findFirst").mockResolvedValueOnce(lockedPending as never);
    vi.spyOn(prisma.botPendingAction, "updateMany").mockResolvedValueOnce({ count: 1 } as never);
    const updateSpy = vi
      .spyOn(prisma.botPendingAction, "update")
      .mockResolvedValueOnce({ ...lockedPending, status: "FAILED" } as never);

    await expect(
      decidePendingAction({
        pendingActionId: "pa_locked_1",
        decision: "APPROVE",
        session: makeMockCtx().session,
      })
    ).rejects.toThrow(/Period Apr 2026 is locked/);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "pa_locked_1" },
        data: expect.objectContaining({ status: "FAILED" }),
      })
    );
  });

  it("MCP /api/mcp returns 202 for notifications, enforces mcp:read on resources/read, and matches Python companion tool lists", async () => {
    const issued = generateRawApiToken();
    const tokenWithoutRead = {
      id: "tok_no_read",
      organizationId: "org_in",
      userId: "user_1",
      name: "Stage Only",
      tokenPrefix: issued.prefix,
      tokenHash: issued.hash,
      scopesJson: ["mcp:stage_write"],
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: new Date(),
      user: {
        id: "user_1",
        organizationId: "org_in",
        email: "cfo@apextech.in",
        passwordHash: "x",
        fullName: "Priya Sharma",
        role: "OWNER",
        preferredUxMode: "MODERN",
        isActive: true,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };
    vi.spyOn(prisma.apiToken, "findUnique").mockResolvedValue(tokenWithoutRead as never);
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValue({
      id: "mem_1",
      userId: "user_1",
      organizationId: "org_in",
      role: "OWNER",
      isDefault: true,
      createdAt: new Date(),
    } as never);
    vi.spyOn(prisma.apiToken, "update").mockResolvedValue(tokenWithoutRead as never);

    // 1) Notification returns HTTP 202 Accepted
    const notifRes = await mcpPost(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${issued.rawToken}` },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      })
    );
    expect(notifRes.status).toBe(202);

    // 2) resources/read without mcp:read scope is rejected with -32003
    const resRead = await mcpPost(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${issued.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 9,
          method: "resources/read",
          params: { uri: "primecore://company/context" },
        }),
      })
    );
    const resReadJson = await resRead.json();
    expect(resReadJson.error?.code).toBe(-32003);

    // 3) Verify Python companion script READ_TOOLS & WRITE_TOOLS stay in exact lockstep with TypeScript registry
    const pyText = fs.readFileSync(path.resolve(process.cwd(), "scripts/agy_erp_agent.py"), "utf8");
    const pyReadBlock = pyText.match(/READ_TOOLS\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const pyWriteBlock = pyText.match(/WRITE_TOOLS\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const pyReads = [...pyReadBlock.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]).sort();
    const pyWrites = [...pyWriteBlock.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]).sort();

    expect(pyReads).toEqual([...getReadToolNames()].sort());
    expect(pyWrites).toEqual([...getWriteToolNames(), "approve_pending_action"].sort());
  });
});

describe("PrimeBot Live-Browser Polish: Inline Markdown & Zero-Key Entity Pre-filling", () => {
  it("parses **bold**, `code`, and *italic* cleanly without stripping math, snake_case, or escaping raw HTML", () => {
    const staged = parseInlineMarkdown(
      "Staged dry-run preview for **Apex Tech India**: run `create_party`. Click **Approve & Post**."
    );
    expect(staged).toEqual([
      { type: "text", text: "Staged dry-run preview for " },
      { type: "bold", text: "Apex Tech India" },
      { type: "text", text: ": run " },
      { type: "code", text: "create_party" },
      { type: "text", text: ". Click " },
      { type: "bold", text: "Approve & Post" },
      { type: "text", text: "." },
    ]);

    expect(parseInlineMarkdown("")).toEqual([]);
    expect(parseInlineMarkdown("2 * 3 * 4 = 24")).toEqual([{ type: "text", text: "2 * 3 * 4 = 24" }]);
    expect(parseInlineMarkdown("Check *CFO Health Brief* & <script>alert(1)</script>")).toEqual([
      { type: "text", text: "Check " },
      { type: "italic", text: "CFO Health Brief" },
      { type: "text", text: " & <script>alert(1)</script>" },
    ]);
    expect(parseInlineMarkdown("Unmatched **bold and `code")).toEqual([
      { type: "text", text: "Unmatched **bold and `code" },
    ]);
    expect(parseInlineMarkdown("**2 * 3 = 6**")).toEqual([{ type: "bold", text: "2 * 3 = 6" }]);
  });

  it("extracts party name, code, type, email, and tax ID from natural prompts in Zero-Key mode", async () => {
    const conn = new DeterministicToolConnection();
    const ctx = makeMockCtx();

    // 1) Full prompt with name + code -> stages create_party immediately with exact args
    const fullPlan = await conn.planTurn({
      prompt: "Create customer Orbit Demo Systems with code CUST-ORB99",
      history: [],
      ctx,
    });
    expect(fullPlan.toolCalls).toEqual([
      {
        toolName: "create_party",
        args: {
          code: "CUST-ORB99",
          name: "Orbit Demo Systems",
          party_type: "CUSTOMER",
        },
      },
    ]);

    // 2) Vendor with comma-separated code, email, and GSTIN
    const vendorPlan = await conn.planTurn({
      prompt: "Add vendor Horizon Logistics Pvt Ltd, code: VEND-501, email: ap@horizon.in, GSTIN 27AABCA1234F1Z5",
      history: [],
      ctx,
    });
    expect(vendorPlan.toolCalls).toEqual([
      {
        toolName: "create_party",
        args: {
          code: "VEND-501",
          name: "Horizon Logistics Pvt Ltd",
          party_type: "VENDOR",
          tax_id: "27AABCA1234F1Z5",
          email: "ap@horizon.in",
        },
      },
    ]);

    // 3) Name only (no explicit code) -> pre-fills follow-up form Party Name instead of leaving blank
    const nameOnlyPlan = await conn.planTurn({
      prompt: "Create customer Orbit Demo Systems.",
      history: [],
      ctx,
    });
    expect(nameOnlyPlan.toolCalls).toEqual([]);
    const nameOnlyForm = nameOnlyPlan.followUpBlocks?.[0];
    expect(nameOnlyForm?.type).toBe("follow_up_form");
    if (nameOnlyForm?.type === "follow_up_form") {
      expect(nameOnlyForm.fields.find((f) => f.name === "name")?.defaultValue).toBe("Orbit Demo Systems");
    }

    // 4) Code only (no name) -> pre-fills code and keeps Party Name empty
    const codeOnlyPlan = await conn.planTurn({
      prompt: "Create a customer with code CUST-77",
      history: [],
      ctx,
    });
    expect(codeOnlyPlan.toolCalls).toEqual([]);
    const codeOnlyForm = codeOnlyPlan.followUpBlocks?.[0];
    expect(codeOnlyForm?.type).toBe("follow_up_form");
    if (codeOnlyForm?.type === "follow_up_form") {
      expect(codeOnlyForm.fields.find((f) => f.name === "code")?.defaultValue).toBe("CUST-77");
      expect(codeOnlyForm.fields.find((f) => f.name === "name")?.defaultValue).toBe("");
    }

    // 5) Generic prompt -> leaves Party Name empty
    const generic = extractPartyDetails("Create a new customer");
    expect(generic.name).toBeNull();
    expect(generic.code).toBeNull();
    expect(generic.partyType).toBe("CUSTOMER");

    // 6) Both customer & vendor + corporate abbreviation period preserved
    const both = extractPartyDetails("Add customer & vendor Dual Partner Inc. with code dual-01");
    expect(both).toEqual({
      partyType: "BOTH",
      name: "Dual Partner Inc.",
      code: "DUAL-01",
      taxId: null,
      email: null,
    });

    // 7) Adversarial names: prefixes like Code/Pan/Ein, apostrophes, quoted commas, colons, "with", "and code", reversed order
    expect(extractPartyDetails("Create customer CodeCraft Systems with code CUST-CC1")).toEqual({
      partyType: "CUSTOMER",
      name: "CodeCraft Systems",
      code: "CUST-CC1",
      taxId: null,
      email: null,
    });
    expect(extractPartyDetails("Create customer Panoramic Logistics with code CUST-101")).toEqual({
      partyType: "CUSTOMER",
      name: "Panoramic Logistics",
      code: "CUST-101",
      taxId: null,
      email: null,
    });
    expect(extractPartyDetails("Create customer Pan Pacific Logistics with code CUST-PAN1")).toEqual({
      partyType: "CUSTOMER",
      name: "Pan Pacific Logistics",
      code: "CUST-PAN1",
      taxId: null,
      email: null,
    });
    expect(extractPartyDetails("Create customer Einsteinium Labs with code CUST-E1")).toEqual({
      partyType: "CUSTOMER",
      name: "Einsteinium Labs",
      code: "CUST-E1",
      taxId: null,
      email: null,
    });
    expect(extractPartyDetails("Create customer O'Reilly Media with code CUST-OR1")).toEqual({
      partyType: "CUSTOMER",
      name: "O'Reilly Media",
      code: "CUST-OR1",
      taxId: null,
      email: null,
    });
    expect(
      extractPartyDetails('Create customer "Orbit Demo Systems, Inc." with code CUST-ORB99')
    ).toEqual({
      partyType: "CUSTOMER",
      name: "Orbit Demo Systems, Inc.",
      code: "CUST-ORB99",
      taxId: null,
      email: null,
    });
    expect(extractPartyDetails("Create customer: Orbit Demo Systems, code CUST-ORB99")).toEqual({
      partyType: "CUSTOMER",
      name: "Orbit Demo Systems",
      code: "CUST-ORB99",
      taxId: null,
      email: null,
    });
    expect(
      extractPartyDetails("Create customer Design with Purpose LLC with code CUST-DWP1")
    ).toEqual({
      partyType: "CUSTOMER",
      name: "Design with Purpose LLC",
      code: "CUST-DWP1",
      taxId: null,
      email: null,
    });
    expect(
      extractPartyDetails("Create customer Orbit Demo Systems and code CUST-ORB99")
    ).toEqual({
      partyType: "CUSTOMER",
      name: "Orbit Demo Systems",
      code: "CUST-ORB99",
      taxId: null,
      email: null,
    });
    expect(
      extractPartyDetails("Create customer with code CUST-ORB99 named Orbit Demo Systems")
    ).toEqual({
      partyType: "CUSTOMER",
      name: "Orbit Demo Systems",
      code: "CUST-ORB99",
      taxId: null,
      email: null,
    });
  });
});

describe("PrimeBot POS Write Tools, Multi-Line Extraction & Auto-Create Party", () => {
  it("registers open_pos_shift, close_pos_shift, and create_pos_sale with ASK_USER policy and snake_case IDs", () => {
    const writes = getWriteToolNames();
    expect(writes).toContain("open_pos_shift");
    expect(writes).toContain("close_pos_shift");
    expect(writes).toContain("create_pos_sale");

    const engine = createErpSafetyPolicyEngine();
    for (const toolName of ["open_pos_shift", "close_pos_shift", "create_pos_sale"]) {
      const decision = engine.evaluate(toolName, {}, { domain: "pos" });
      expect(decision.decision).toBe("ASK_USER");
    }
    expect(validateToolCatalogIdentifiers().valid).toBe(true);
  });

  it("parses multi-line compound vouchers, multi-SKU commercial lines, and split POS tenders via decimal.js", () => {
    const voucherLines = parseVoucherLinesArg({
      lines_text: "DR | Office Rent | 8000\nDR | Input GST | 1440\nCR | Bank Account | 9440",
    });
    expect(voucherLines).toHaveLength(3);
    expect(voucherLines[0]).toMatchObject({ account: "Office Rent", debit: "8000.00", credit: "0.00" });
    expect(voucherLines[2]).toMatchObject({ account: "Bank Account", debit: "0.00", credit: "9440.00" });

    const cartLines = parseCommercialLinesArg(
      {
        lines_text:
          "FG-ENCL-01 | Steel Enclosure | 2 | 1500 | 18 | 8538\nPackaging Tape | 5 | 40 | 5 | 3919",
      },
      "18"
    );
    expect(cartLines).toHaveLength(2);
    expect(cartLines[0]).toMatchObject({
      itemCode: "FG-ENCL-01",
      description: "Steel Enclosure",
      quantity: "2.00",
      unitPrice: "1500.00",
      taxRatePct: "18.00",
      hsnSacCode: "8538",
    });
    expect(cartLines[1]).toMatchObject({
      itemCode: null,
      description: "Packaging Tape",
      quantity: "5.00",
      unitPrice: "40.00",
      taxRatePct: "5.00",
      hsnSacCode: "3919",
    });

    const splits = parsePosPaymentsArg({ payments_text: "CASH: 1500, UPI: 2250" }, "3750.00");
    expect(splits).toEqual([
      { method: "CASH", amount: "1500.00", reference: undefined },
      { method: "UPI", amount: "2250.00", reference: undefined },
    ]);
  });

  it("extracts multi-line POS receipts, compound Dr/Cr vouchers, and multi-line sales invoices deterministically", () => {
    const posDraft = deterministicParseDocumentText(
      [
        "Retail POS Receipt #POS-0042",
        "Date: 2026-12-20",
        "FG-ENCL-01 | Steel Enclosure | 2 | 1000 | 18",
        "ACC-BOLT | Mounting Kit | 1 | 200 | 5",
        "Cash: 1000",
        "UPI: 1570",
      ].join("\n"),
      "INR"
    );
    expect(posDraft.documentType).toBe("POS_RECEIPT");
    expect(posDraft.lineItems).toHaveLength(2);
    expect(posDraft.subtotal).toBe("2200.00");
    expect(posDraft.taxTotal).toBe("370.00");
    expect(posDraft.grandTotal).toBe("2570.00");
    expect(posDraft.tenderSplits).toEqual([
      { method: "CASH", amount: "1000.00" },
      { method: "UPI", amount: "1570.00" },
    ]);

    const voucherDraft = deterministicParseDocumentText(
      [
        "Journal Voucher #JV-99",
        "Date: 2026-12-20",
        "Dr Office Rent 8000",
        "Dr Input GST 1440",
        "Cr Bank Account 9440",
      ].join("\n"),
      "INR"
    );
    expect(voucherDraft.documentType).toBe("VOUCHER");
    expect(voucherDraft.voucherType).toBe("JOURNAL");
    expect(voucherDraft.voucherLines).toHaveLength(3);
    expect(voucherDraft.grandTotal).toBe("9440.00");
  });

  it("routes POS shifts, POS checkout, compound vouchers, and pasted documents cleanly in DeterministicToolConnection", async () => {
    const conn = new DeterministicToolConnection();
    const ctx = makeMockCtx();

    const openPlan = await conn.planTurn({
      prompt: "Open POS shift on POS-MAIN-01 with float 5000",
      history: [],
      ctx,
    });
    expect(openPlan.toolCalls[0]).toMatchObject({
      toolName: "open_pos_shift",
      args: { opening_float: 5000 },
    });

    const closePlan = await conn.planTurn({
      prompt: "Close POS shift with 12450",
      history: [],
      ctx,
    });
    expect(closePlan.toolCalls[0]).toMatchObject({
      toolName: "close_pos_shift",
      args: { closing_float: 12450 },
    });

    const posSalePlan = await conn.planTurn({
      prompt: "Record POS sale for ₹1500 via UPI",
      history: [],
      ctx,
    });
    expect(posSalePlan.followUpBlocks?.[0]).toMatchObject({
      type: "follow_up_form",
      toolName: "create_pos_sale",
    });

    const compoundVoucherPlan = await conn.planTurn({
      prompt: "Post journal voucher Dr Office Rent 8000, Dr Input GST 1440, Cr Bank Account 9440",
      history: [],
      ctx,
    });
    expect(compoundVoucherPlan.toolCalls[0]?.toolName).toBe("post_voucher");
    expect(Array.isArray(compoundVoucherPlan.toolCalls[0]?.args.lines)).toBe(true);
    expect((compoundVoucherPlan.toolCalls[0]?.args.lines as unknown[]).length).toBe(3);

    const pastedPosPlan = await conn.planTurn({
      prompt: "POS Receipt #POS-9\nFG-ENCL-01 | Enclosure | 1 | 1000 | 18\nCash: 500\nUPI: 680",
      history: [],
      ctx,
    });
    expect(pastedPosPlan.toolCalls[0]?.toolName).toBe("parse_uploaded_document");
  });

  it("validates balanced vs unbalanced compound vouchers in post_voucher.dryRun", async () => {
    const tool = getErpTool("post_voucher")!;
    const ctx = makeMockCtx();

    vi.spyOn(prisma.ledgerAccount, "findFirst").mockImplementation((async (args: { where?: { OR?: Array<{ code?: { equals?: string }; name?: { equals?: string } }> } }) => {
      const ref = String(args?.where?.OR?.[1]?.code?.equals ?? "").toLowerCase();
      if (ref.includes("rent")) return { id: "acc_rent", code: "5100", name: "Office Rent", group: { nature: "EXPENSE" } };
      if (ref.includes("gst")) return { id: "acc_gst", code: "1200", name: "Input GST", group: { nature: "ASSET" } };
      return { id: "acc_bank", code: "1010", name: "HDFC Bank", group: { nature: "ASSET" } };
    }) as never);
    vi.spyOn(prisma.ledgerAccount, "count").mockResolvedValue(3);
    vi.spyOn(prisma.accountingPeriod, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.recordLock, "findFirst").mockResolvedValue(null);

    const preview = await tool.dryRun!(
      {
        voucher_type: "JOURNAL",
        posting_date: "2026-12-20",
        lines_text: "DR | Office Rent | 8000\nDR | Input GST | 1440\nCR | Bank | 9440",
      },
      ctx
    );
    expect(preview.totals).toEqual({ debit: "9440.00", credit: "9440.00", balanced: true });
    expect(preview.checks.periodLockOk).toBe(true);
    expect(preview.drCrLines).toHaveLength(3);

    await expect(
      tool.dryRun!(
        {
          voucher_type: "JOURNAL",
          posting_date: "2026-12-20",
          lines_text: "DR | Office Rent | 8000\nDR | Input GST | 1440\nCR | Bank | 9000",
        },
        ctx
      )
    ).rejects.toThrow(/unbalanced/i);
  });

  it("validates multi-line create_pos_sale balanced Dr/Cr preview and rejects tender mismatch", async () => {
    const tool = getErpTool("create_pos_sale")!;
    const ctx = makeMockCtx();

    vi.spyOn(prisma.posShift, "findFirst").mockResolvedValue({
      id: "shift_1",
      organizationId: "org_in",
      terminalId: "term_1",
      status: "OPEN",
      terminal: {
        id: "term_1",
        organizationId: "org_in",
        code: "POS-MAIN-01",
        name: "Factory Outlet Counter",
        cashAccountId: "acc_cash",
        bankAccountId: "acc_bank",
        salesAccountId: "acc_sales",
        taxAccountId: "acc_tax",
      },
    } as never);
    vi.spyOn(prisma.posTerminal, "findFirst").mockResolvedValue({ id: "term_1" } as never);
    vi.spyOn(prisma.accountingPeriod, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.recordLock, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.ledgerAccount, "findMany").mockResolvedValue([
      { id: "acc_cash", code: "1001", name: "Cash in Hand" },
      { id: "acc_bank", code: "1010", name: "HDFC Bank" },
      { id: "acc_sales", code: "4001", name: "POS Retail Sales" },
      { id: "acc_tax", code: "2100", name: "Output GST" },
    ] as never);

    // 2 * 1000 @ 18% = 2360; 1 * 200 @ 5% = 210 => Subtotal 2200, Tax 370, Grand Total 2570
    const preview = await tool.dryRun!(
      {
        lines_text: "FG-ENCL-01 | Steel Enclosure | 2 | 1000 | 18\nACC-BOLT | Bolt Kit | 1 | 200 | 5",
        payments_text: "CASH: 1000, UPI: 1570",
      },
      ctx
    );
    expect(preview.totals).toEqual({ debit: "2570.00", credit: "2570.00", balanced: true });
    expect(preview.drCrLines).toHaveLength(4); // Dr Cash 1000, Dr Bank(UPI) 1570, Cr Sales 2200, Cr Tax 370
    expect(preview.checks.rbacOk).toBe(true);

    // Mismatched split tender (2500 !== 2570) must be rejected cleanly
    await expect(
      tool.dryRun!(
        {
          lines_text: "FG-ENCL-01 | Steel Enclosure | 2 | 1000 | 18\nACC-BOLT | Bolt Kit | 1 | 200 | 5",
          payments_text: "CASH: 1000, UPI: 1500",
        },
        ctx
      )
    ).rejects.toThrow(/tender mismatch/i);
  });

  it("supports multi-rate multi-line sales invoices and auto_create_party preview", async () => {
    const tool = getErpTool("create_sales_invoice")!;
    const ctx = makeMockCtx();

    vi.spyOn(prisma.party, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.accountingPeriod, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.recordLock, "findFirst").mockResolvedValue(null);
    vi.spyOn(prisma.ledgerAccount, "findMany").mockResolvedValue([
      { id: "acc_ar", code: "1100", name: "Accounts Receivable", isBankOrCash: false, group: { name: "Sundry Debtors", nature: "ASSET" } },
      { id: "acc_rev", code: "4000", name: "Sales Revenue", isBankOrCash: false, group: { name: "Sales Accounts", nature: "INCOME" } },
      { id: "acc_tax", code: "2100", name: "Output GST Payable", isBankOrCash: false, group: { name: "Duties & Taxes", nature: "LIABILITY" } },
    ] as never);

    // Without auto_create_party -> throws helpful error
    await expect(
      tool.dryRun!(
        {
          customer: "Brand New Retail Ltd",
          lines_text: "Consulting | 1 | 10000 | 18\nTraining Kit | 2 | 500 | 5",
        },
        ctx
      )
    ).rejects.toThrow(/not found/i);

    // With auto_create_party -> stages preview with multi-rate totals (10000+1800 + 1000+50 = 12850)
    const preview = await tool.dryRun!(
      {
        customer: "Brand New Retail Ltd",
        auto_create_party: true,
        party_tax_id: "27AABCB9999K1Z2",
        lines_text: "Consulting | 1 | 10000 | 18 | 998314\nTraining Kit | 2 | 500 | 5 | 4901",
      },
      ctx
    );
    expect(preview.totals).toEqual({ debit: "12850.00", credit: "12850.00", balanced: true });
    expect(preview.warnings?.some((w) => /auto-created/i.test(w))).toBe(true);
    expect(preview.resolvedArgs.new_customer_name).toBe("Brand New Retail Ltd");
  });
});
