import { z } from "zod";
import { env } from "@/lib/env";
import { buildGeminiFunctionDeclarations } from "@/lib/bot/tool-registry";
import type { BotAttachment, BotExecutionContext, GenerativeBlock } from "@/lib/bot/types";

export interface PlannedToolCall {
  toolName: string;
  args: Record<string, unknown>;
}

export interface ConnectionPlan {
  mode: "DETERMINISTIC" | "GEMINI_BYOK";
  replyText?: string;
  toolCalls: PlannedToolCall[];
  followUpBlocks?: GenerativeBlock[];
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  fallbackReason?: string;
}

export interface ConnectionStrategy {
  readonly mode: "DETERMINISTIC" | "GEMINI_BYOK";
  planTurn(params: {
    prompt: string;
    history: Array<{ role: "USER" | "ASSISTANT" | "TOOL"; content: string }>;
    summaryText?: string | null;
    ctx: BotExecutionContext;
    attachments?: BotAttachment[];
    structuredToolSubmission?: { toolName: string; args: Record<string, unknown> };
  }): Promise<ConnectionPlan>;
  synthesizeAfterTools?(params: {
    prompt: string;
    toolSummaries: Array<{ toolName: string; summary: string }>;
    ctx: BotExecutionContext;
  }): Promise<{ text: string; inputTokens: number; outputTokens: number }>;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function extractAmount(text: string): number | null {
  const m = text.match(/(?:₹|\$|£|€|INR|USD|GBP|EUR|for|amount|of)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (m) {
    const val = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(val) && val > 0) return val;
  }
  const plain = text.match(/\b(\d{2,9}(?:\.\d{1,2})?)\b/);
  if (plain) {
    const val = Number(plain[1]);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return null;
}

function extractQuotedOrAfter(text: string, regex: RegExp): string | null {
  const m = text.match(regex);
  return m?.[1]?.trim() || null;
}

export interface ExtractedPartyDetails {
  partyType: "CUSTOMER" | "VENDOR" | "BOTH";
  name: string | null;
  code: string | null;
  taxId: string | null;
  email: string | null;
}

export function extractPartyDetails(prompt: string): ExtractedPartyDetails {
  const q = prompt.trim();
  const lower = q.toLowerCase();

  const isBoth =
    /\b(customer\s*(?:and|&|\/)\s*vendor|vendor\s*(?:and|&|\/)\s*customer)\b/i.test(lower);
  const partyType: "CUSTOMER" | "VENDOR" | "BOTH" = isBoth
    ? "BOTH"
    : /\b(vendor|supplier)\b/i.test(lower)
      ? "VENDOR"
      : "CUSTOMER";

  const emailMatch = q.match(/\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/);
  const email = emailMatch?.[1] ?? null;

  const codeMatch = q.match(
    /\b(?:with\s+)?(?:party\s+|customer\s+|vendor\s+)?code(?:\s*(?:(?:is|as)\b|=|:)\s*|\s+)["']?([A-Za-z0-9][A-Za-z0-9_-]{1,31})["']?(?=\b|["',;)\s]|$)/i
  );
  const rawCode = codeMatch?.[1] ?? null;
  const codeBlocklist = /^(?:and|or|with|for|named|called|name|email|gstin|tax|vat|ein|pan|is|as|a|an|the)$/i;
  const code = rawCode && !codeBlocklist.test(rawCode) ? rawCode.toUpperCase() : null;

  const taxMatch = q.match(
    /\b(?:gstin|tax\s*id|vat(?:\s*(?:no\.?|number|id))?|ein|pan)(?:\s*(?:(?:is|as)\b|=|:)\s*|\s+)["']?((?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{6,25})["']?(?=\b|["',;)\s]|$)/i
  );
  const taxId = taxMatch?.[1]?.toUpperCase() ?? null;

  const fieldStop =
    "(?=\\s*(?:[,;]|\\(|$|(?:\\b(?:with|and)\\s+)?(?:(?:(?:a|the|party|customer|vendor)\\s+)?\\bcode(?:\\s*(?:(?:is|as)\\b|=|:)|\\s+)|\\bemail\\b|\\b[A-Za-z0-9._%+-]+@|\\b(?:gstin|tax\\s*id)\\b|\\b(?:vat(?:\\s*(?:no\\.?|number|id))?|ein|pan)(?:\\s*(?:(?:is|as)\\b|=|:)\\s*|\\s+)[\"']?(?=[A-Za-z0-9-]*\\d)[A-Za-z0-9-]{6,25})))";

  const namedQuotedRe = /\b(?:named|called|name\s*(?:is|=|:))\s*"([^"\n]+)"/i;
  const namedUnquotedRe = new RegExp(
    `\\b(?:named|called|name\\s*(?:is|=|:))\\s+([^"\\n,;]+?)${fieldStop}`,
    "i"
  );
  const entityPrefix =
    "\\b(?:customer\\s*(?:and|&|\\/)\\s*vendor|vendor\\s*(?:and|&|\\/)\\s*customer|customer|vendor|party|supplier|client)(?:\\s+master|\\s+record|\\s+account)?(?:\\s*[:=-]\\s*|\\s+)";
  const afterEntityQuotedRe = new RegExp(`${entityPrefix}"([^"\\n]+)"`, "i");
  const afterEntityUnquotedRe = new RegExp(`${entityPrefix}([^"\\n,;]+?)${fieldStop}`, "i");

  let rawName: string | null = null;
  const match =
    q.match(namedQuotedRe) ??
    q.match(namedUnquotedRe) ??
    q.match(afterEntityQuotedRe) ??
    q.match(afterEntityUnquotedRe);
  if (match?.[1]) {
    rawName = match[1];
  }

  let name: string | null = null;
  if (rawName) {
    let cleaned = rawName
      .replace(/^["'\s:=-]+|["'\s,;:-]+$/g, "")
      .replace(/^(?:for|as|to|named|called)\s+/i, "")
      .trim();
    // Strip trailing sentence period unless part of a corporate abbreviation (Co., Inc., Ltd., Pvt., Corp.)
    if (cleaned.endsWith(".") && !/\b(?:Co|Inc|Ltd|Pvt|Corp|LLC|LLP)\.$/i.test(cleaned)) {
      cleaned = cleaned.replace(/\.+$/, "").trim();
    }
    const genericBlocklist =
      /^(?:a|an|the|new|master|record|account|entry|details?|profile|please|now|here|with|code|in\s+.+)$/i;
    if (cleaned.length >= 2 && !genericBlocklist.test(cleaned)) {
      name = cleaned;
    }
  }

  return { partyType, name, code, taxId, email };
}

/**
 * 100% Free Zero-Key Deterministic Connection Strategy.
 * Intelligently routes prompts & attachments across all 14 ERP domains, extracts slots,
 * triggers structured follow-up forms when required fields are missing, and runs CFO analytics.
 */
export class DeterministicToolConnection implements ConnectionStrategy {
  readonly mode = "DETERMINISTIC" as const;

  async planTurn(params: {
    prompt: string;
    history: Array<{ role: "USER" | "ASSISTANT" | "TOOL"; content: string }>;
    summaryText?: string | null;
    ctx: BotExecutionContext;
    attachments?: BotAttachment[];
    structuredToolSubmission?: { toolName: string; args: Record<string, unknown> };
  }): Promise<ConnectionPlan> {
    const { prompt, ctx, attachments, structuredToolSubmission } = params;
    const inputTokens = estimateTokens(prompt);

    // 0) Direct structured form submission from inline Follow-Up Form card
    if (structuredToolSubmission) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [
          {
            toolName: structuredToolSubmission.toolName,
            args: structuredToolSubmission.args,
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 40,
      };
    }

    const q = prompt.trim();
    const lower = q.toLowerCase();

    // 1) File / document attachment uploaded -> parse immediately & verify company
    if (attachments && attachments.length > 0) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "parse_uploaded_document", args: { raw_text: q } }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }

    // 2) Pasted CSV / Tally XML / Multi-line Invoice, Bill, POS Receipt, or Dr/Cr Voucher block
    const lineCount = q.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    const looksLikePastedDocument =
      lineCount >= 3 &&
      (/\b(?:Invoice\s*No|Bill\s*No|POS\s*Receipt|POS\s*Sale|Grand\s*Total|Subtotal|Taxable\s*Value)\b/i.test(q) ||
        (/^(?:Dr\.?|Debit)\b/im.test(q) && /^(?:Cr\.?|Credit)\b/im.test(q)));

    if (
      q.includes("<TALLYMESSAGE") ||
      q.includes("<ENVELOPE") ||
      (q.includes(",") && q.split(/\r?\n/).length >= 3 && /name|code|date|amount|debit|credit/i.test(q.split(/\r?\n/)[0])) ||
      looksLikePastedDocument
    ) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "parse_uploaded_document", args: { raw_text: q } }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }

    // 2b) Dedicated CA / Tax / Legal What-to-Do & What-Not-to-Do Accounting Advisory
    if (
      /\b(what\s+to\s+do|what\s+not\s+to\s+do|accounting\s*advis|tax\s*advis|compliance\s*advis|ca\s*advis|advisory\s*check|fy\s*close\s*(check|readiness)|statutory\s*advis)\b/i.test(
        lower
      )
    ) {
      const inferredContext = /\b(payroll|epf|esi|gratuity|24q|salary|fica|paye)\b/i.test(lower)
        ? "PAYROLL_RUN"
        : /\b(company|shut|delete|archive|gstin|tan|lut|lifecycle)\b/i.test(lower)
          ? "COMPANY_LIFECYCLE"
          : /\b(vendor\s*bill|17\(5\)|43b\(h\)|msme|rcm|tds|26q)\b/i.test(lower)
            ? "VENDOR_BILL"
            : /\b(sales\s*invoice|e-?way|b2cl|retainer|bill\s*of\s*supply)\b/i.test(lower)
              ? "SALES_INVOICE"
              : /\b(pos|269st|tender|till)\b/i.test(lower)
                ? "POS_SALE"
                : /\b(voucher|40a\(3\)|narration|reversal)\b/i.test(lower)
                  ? "VOUCHER"
                  : "FISCAL_YEAR_CLOSE";
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "get_accounting_advisory", args: { context: inferredContext } }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 110,
      };
    }

    // 3) CFO Executive Brief / Company Health / Advisory / Guidance / Analytics
    if (
      /\b(cfo|health\s*score|executive\s*brief|analytics\s*report|guide\s*me|guidance|advis|company\s*health|how\s+is\s+(my|our|the)\s+company|business\s*health|financial\s*overview|insights?)\b/i.test(
        lower
      )
    ) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "get_cfo_executive_brief", args: {} }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 120,
      };
    }

    // 4) Switch, shut, reopen, archive, split, delete, list, or create companies
    if (/\b(list|show|all|my)\b.*\b(compan|org|workspace)/i.test(lower)) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "list_companies", args: {} }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 60,
      };
    }
    if (/\b(shut|unload|close)\b.*\b(company|org)\b/i.test(lower)) {
      const target = extractQuotedOrAfter(q, /(?:shut|unload|close)\s+(?:company\s+)?["']?([A-Za-z0-9 &.,'-]{2,60})["']?/i);
      return {
        mode: "DETERMINISTIC",
        toolCalls: [
          {
            toolName: "shut_company",
            args:
              target && !/^(this|current|active|my|the)$/i.test(target)
                ? { target_organization_id: target }
                : {},
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 60,
      };
    }
    if (/\b(re-?open|restore|reactivate)\b.*\b(company|org)\b/i.test(lower)) {
      const target = extractQuotedOrAfter(q, /(?:re-?open|restore|reactivate)\s+(?:company\s+)?["']?([A-Za-z0-9 &.,'-]{2,60})["']?/i);
      if (target && !/^(this|a|the)$/i.test(target)) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [{ toolName: "reopen_company", args: { target_organization_id: target } }],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 60,
        };
      }
      return {
        mode: "DETERMINISTIC",
        replyText: "Select which shut company to re-open:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `reopen_company_${Date.now()}`,
            title: "Re-open Company",
            description: "Restore a SHUT company back to ACTIVE status.",
            toolName: "reopen_company",
            fields: [
              {
                name: "target_organization_id",
                label: "Company to Re-open",
                type: "select",
                required: true,
                options: ctx.companies.map((c) => ({
                  value: c.organizationId,
                  label: `${c.name} (${c.status ?? "ACTIVE"})`,
                })),
              },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 70,
      };
    }
    if (/\barchive\b.*\b(company|org)\b/i.test(lower)) {
      const target = extractQuotedOrAfter(q, /archive\s+(?:company\s+)?["']?([A-Za-z0-9 &.,'-]{2,60})["']?/i);
      return {
        mode: "DETERMINISTIC",
        toolCalls: [
          {
            toolName: "archive_company",
            args:
              target && !/^(this|current|active|my|the)$/i.test(target)
                ? { target_organization_id: target }
                : {},
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 60,
      };
    }
    if (/\bsplit\b.*\b(company|financial\s*year|fiscal\s*year|fy)\b/i.test(lower)) {
      const dateMatch = q.match(/\b(\d{4}-\d{2}-\d{2})\b/);
      if (dateMatch) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [{ toolName: "split_company_fy", args: { split_date: dateMatch[1] } }],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 70,
        };
      }
      return {
        mode: "DETERMINISTIC",
        replyText: "Provide the Financial Year split date to run TallyPrime Alt+Y pre-split verification & opening TB carry-forward:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `split_company_fy_${Date.now()}`,
            title: "Split Company Data by Financial Year (Alt+Y)",
            description: `Verifies balanced Trial Balance & folds closing P&L into Retained Earnings (3100) for ${ctx.organization.name}.`,
            toolName: "split_company_fy",
            fields: [
              { name: "split_date", label: "Split From Date", type: "date", required: true, defaultValue: `${new Date().getUTCFullYear()}-04-01` },
              { name: "new_company_name", label: "New Company Name (Optional)", type: "text", placeholder: `${ctx.organization.name} (Next FY)` },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }
    if (/\bdelete\b.*\b(company|org)\b/i.test(lower)) {
      return {
        mode: "DETERMINISTIC",
        replyText:
          "Permanent hard-delete is permitted ONLY for empty/sandbox companies (0 posted vouchers) by an OWNER. Companies with posted books should be Shut (Ctrl+F3) or Archived into the Statutory Vault (MCA Sec 128(5) & GST Sec 36).",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `delete_company_${Date.now()}`,
            title: "Safe Delete Empty/Sandbox Company",
            description: "Checks posted vouchers & user fallback safety before staging deletion.",
            toolName: "delete_company",
            fields: [
              {
                name: "target_organization_id",
                label: "Company to Delete",
                type: "select",
                required: true,
                options: ctx.companies.map((c) => ({
                  value: c.organizationId,
                  label: `${c.name} (${c.status ?? "ACTIVE"} • ${c.role})`,
                })),
              },
              {
                name: "confirm_company_name",
                label: "Type Exact Company Name to Confirm",
                type: "text",
                required: true,
                placeholder: "Exact company name",
              },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }
    if (/\bswitch\b.*\b(company|org|to)\b/i.test(lower)) {
      const target = extractQuotedOrAfter(q, /(?:switch\s+(?:company\s+)?to)\s+["']?([^"'\n]+)["']?/i);
      if (target) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [{ toolName: "switch_company", args: { target_organization_id: target } }],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 60,
        };
      }
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "list_companies", args: {} }],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `switch_company_${Date.now()}`,
            title: "Switch Active Company",
            description: "Select which company workspace you want to switch to (staged for confirmation).",
            toolName: "switch_company",
            fields: [
              {
                name: "target_organization_id",
                label: "Target Company",
                type: "select",
                required: true,
                options: ctx.companies.map((c) => ({
                  value: c.organizationId,
                  label: `${c.name} (${c.baseCurrencyCode} • ${c.activeTaxRegime})`,
                })),
              },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }
    if (/\bcreate\b.*\b(new\s+)?company\b/i.test(lower)) {
      const name = extractQuotedOrAfter(q, /company\s+(?:named|called)?\s*["']?([A-Za-z0-9 &.,'-]{2,60})["']?/i);
      if (name && !/^(new|a|the)$/i.test(name)) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [{ toolName: "create_company", args: { name } }],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 60,
        };
      }
      return {
        mode: "DETERMINISTIC",
        replyText: "Provide the new company details below to preview and stage company creation:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `create_company_${Date.now()}`,
            title: "Create New Company Workspace",
            description: "Auto-seeds Fiscal Year, 12 Accounting Periods, and 28-group Chart of Accounts.",
            toolName: "create_company",
            fields: [
              { name: "name", label: "Company Name", type: "text", required: true, placeholder: "Acme Global Technologies Pvt Ltd" },
              {
                name: "base_currency_code",
                label: "Base Currency",
                type: "select",
                required: true,
                defaultValue: "INR",
                options: [
                  { value: "INR", label: "INR (₹)" },
                  { value: "USD", label: "USD ($)" },
                  { value: "GBP", label: "GBP (£)" },
                  { value: "EUR", label: "EUR (€)" },
                ],
              },
              {
                name: "tax_regime",
                label: "Tax Regime",
                type: "select",
                required: true,
                defaultValue: "INDIA_GST",
                options: [
                  { value: "INDIA_GST", label: "India GST" },
                  { value: "US_SALES_TAX", label: "US Sales Tax" },
                  { value: "UK_EU_VAT", label: "UK / EU VAT" },
                  { value: "GLOBAL_CUSTOM", label: "Global Custom" },
                ],
              },
              { name: "gstin", label: "Tax ID / GSTIN (Optional)", type: "text", placeholder: "27ABCDE1234F1Z5" },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }

    // 5) Financial Statements (P&L, Balance Sheet, Trial Balance, Cash Flow, Ratios)
    if (
      /\b(p&l|profit\s*(and|&)\s*loss|balance\s*sheet|trial\s*balance|financial\s*statement|cash\s*flow|schedule\s*iii|ratio\s*analysis|dso|dpo|runway)\b/i.test(
        lower
      )
    ) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "get_financial_statements", args: {} }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 90,
      };
    }

    // 6) Specific ERP Suite Reports (27 reports)
    const reportMap: Array<[RegExp, string]> = [
      [/\bbills?\s*receivable|ar\s*outstanding/i, "bills-receivable"],
      [/\bbills?\s*payable|ap\s*outstanding/i, "bills-payable"],
      [/\bcash[\s\/]*bank\s*book/i, "cash-bank-book"],
      [/\bfunds?\s*flow/i, "funds-flow"],
      [/\bstock\s*summary/i, "stock-summary"],
      [/\bstock\s*age?ing/i, "stock-ageing"],
      [/\babc\s*(analysis|pareto|classification)/i, "inventory-abc"],
      [/\bstock\s*movement/i, "stock-movement"],
      [/\bsales\s*dashboard/i, "sales-dashboard"],
      [/\bpurchase\s*dashboard/i, "purchase-dashboard"],
      [/\bexception\s*report|negative\s*stock/i, "exception-reports"],
      [/\baudit\s*tool|holiday\s*voucher|repeated/i, "audit-tools"],
      [/\bsaas\s*metric|mrr|arr\b/i, "saas-metrics"],
      [/\bmaster.*statistic|voucher.*statistic|\bstatistics\b/i, "statistics"],
      [/\bforex\s*exposure/i, "forex-exposure"],
      [/\bverification\s*report/i, "verification-reports"],
    ];
    for (const [re, reportKey] of reportMap) {
      if (re.test(lower)) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [{ toolName: "run_erp_report", args: { report_key: reportKey } }],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 80,
        };
      }
    }

    // 7) Anomalies & Control Scan
    if (/\b(run|scan|refresh)\b.*\banomal/i.test(lower)) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "scan_anomalies", args: {} }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 60,
      };
    }

    // 8) Post Voucher (Write -> single-pair OR multi-line compound Dr/Cr)
    if (/\b(post|create|record|enter)\b.*\b(voucher|journal|payment\s*voucher|receipt\s*voucher|contra)\b/i.test(lower)) {
      const vType = /contra/i.test(lower)
        ? "CONTRA"
        : /payment/i.test(lower)
          ? "PAYMENT"
          : /receipt/i.test(lower)
            ? "RECEIPT"
            : "JOURNAL";

      // Check for compound multi-line Dr/Cr mentions in prompt (e.g. "Dr Rent 5000, Dr Electricity 2000, Cr Bank 7000")
      const compoundMatches = Array.from(
        q.matchAll(/\b(dr\.?|debit|cr\.?|credit)\s+([A-Za-z0-9 &_-]{2,40}?)\s+(?:for\s+)?(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/gi)
      );
      if (compoundMatches.length >= 2) {
        const lines = compoundMatches.map((m) => ({
          side: /^c/i.test(m[1]) ? "CREDIT" : "DEBIT",
          account: m[2].trim(),
          amount: Number(m[3].replace(/,/g, "")),
        }));
        return {
          mode: "DETERMINISTIC",
          toolCalls: [
            {
              toolName: "post_voucher",
              args: {
                voucher_type: vType,
                lines,
                narration: q.slice(0, 140),
              },
            },
          ],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 80,
        };
      }

      const amount = extractAmount(q);
      const dr = extractQuotedOrAfter(q, /\b(?:dr|debit)\s+([A-Za-z0-9 &_-]{2,40}?)(?=\s+(?:cr|credit|for|₹|\$|£|€|\d)|$)/i);
      const cr = extractQuotedOrAfter(q, /\b(?:cr|credit)\s+([A-Za-z0-9 &_-]{2,40}?)(?=\s+(?:for|narration|memo|₹|\$|£|€|\d)|$)/i);

      if (amount && dr && cr) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [
            {
              toolName: "post_voucher",
              args: {
                voucher_type: vType,
                debit_account: dr,
                credit_account: cr,
                amount,
                narration: q.slice(0, 140),
              },
            },
          ],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 70,
        };
      }

      return {
        mode: "DETERMINISTIC",
        replyText: "Complete the balanced double-entry voucher below (supports 2-line or compound multi-line Dr/Cr entries). PrimeBot validates Dr === Cr and period locks before posting:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `post_voucher_${Date.now()}`,
            title: "Stage Double-Entry Voucher",
            description: `Target company: ${ctx.organization.name} (${ctx.organization.baseCurrencyCode})`,
            toolName: "post_voucher",
            fields: [
              {
                name: "voucher_type",
                label: "Voucher Type",
                type: "select",
                required: true,
                defaultValue: vType,
                options: [
                  { value: "JOURNAL", label: "Journal (JV)" },
                  { value: "PAYMENT", label: "Payment (PV)" },
                  { value: "RECEIPT", label: "Receipt (RV)" },
                  { value: "CONTRA", label: "Contra (CV)" },
                  { value: "DEBIT_NOTE", label: "Debit Note" },
                  { value: "CREDIT_NOTE", label: "Credit Note" },
                ],
              },
              { name: "posting_date", label: "Posting Date", type: "date", defaultValue: new Date().toISOString().slice(0, 10) },
              { name: "narration", label: "Narration / Memo", type: "text", placeholder: "Monthly rent / settlement" },
              { name: "reference_number", label: "Reference # (Optional)", type: "text", placeholder: "REF-001" },
              {
                name: "lines_text",
                label: "Double-Entry Lines (DR/CR | Ledger | Amount — 2 or more lines)",
                type: "textarea",
                required: true,
                defaultValue: dr && cr && amount
                  ? `DR | ${dr} | ${amount}\nCR | ${cr} | ${amount}`
                  : "DR | Office Expenses | 10000\nCR | Bank Account | 10000",
                placeholder: "DR | Office Rent | 8000\nDR | Input GST | 1440\nCR | Bank Account | 9440",
              },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }

    // 8b) Retail POS Shift Open / Close & POS Checkout Sale
    if (/\b(open|start)\b.*\bpos\s*shift\b|\bopen\s*shift\b/i.test(lower)) {
      const floatMatch = q.match(
        /\b(?:float|opening\s*float|cash|with|of)\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)\b/i
      );
      const openingFloat = floatMatch ? Number(floatMatch[1].replace(/,/g, "")) : extractAmount(q.replace(/\b[A-Z]+-[A-Z0-9-]+\b/g, ""));
      const terminal = extractQuotedOrAfter(q, /\b(?:on|terminal)\s+["']?([A-Za-z0-9 _-]{2,40}?)["']?(?=\s+(?:with|float|₹|\$|£|€|\d)|$)/i);
      if (openingFloat !== null && Number.isFinite(openingFloat)) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [
            {
              toolName: "open_pos_shift",
              args: {
                ...(terminal ? { terminal } : {}),
                opening_float: openingFloat,
              },
            },
          ],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 60,
        };
      }
      return {
        mode: "DETERMINISTIC",
        replyText: "Enter the POS terminal and opening cash drawer float to open a cashier shift:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `open_pos_shift_${Date.now()}`,
            title: "Open Retail POS Shift",
            description: `Target company: ${ctx.organization.name} (${ctx.organization.baseCurrencyCode})`,
            toolName: "open_pos_shift",
            fields: [
              { name: "terminal", label: "POS Terminal (Optional — auto-selects primary)", type: "text", defaultValue: terminal ?? "", placeholder: "e.g. POS-MAIN-01" },
              { name: "opening_float", label: `Opening Cash Float (${ctx.organization.baseCurrencyCode})`, type: "number", required: true, defaultValue: "5000" },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 70,
      };
    }

    if (/\b(close|end|reconcile)\b.*\bpos\s*shift\b|\bclose\s*shift\b/i.test(lower)) {
      const closeMatch = q.match(
        /\b(?:float|closing\s*float|cash|with|of|counted)\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)\b/i
      );
      const closingFloat = closeMatch ? Number(closeMatch[1].replace(/,/g, "")) : extractAmount(q.replace(/\b[A-Z]+-[A-Z0-9-]+\b/g, ""));
      if (closingFloat !== null && Number.isFinite(closingFloat)) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [{ toolName: "close_pos_shift", args: { closing_float: closingFloat } }],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 60,
        };
      }
      return {
        mode: "DETERMINISTIC",
        replyText: "Enter the counted cash in the drawer to reconcile expected cash and close the active POS shift:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `close_pos_shift_${Date.now()}`,
            title: "Close & Reconcile POS Shift",
            description: `Computes Opening Float + Cash Sales vs Counted Cash variance in ${ctx.organization.baseCurrencyCode}.`,
            toolName: "close_pos_shift",
            fields: [
              { name: "closing_float", label: `Counted Closing Cash (${ctx.organization.baseCurrencyCode})`, type: "number", required: true, placeholder: "e.g. 12500" },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 70,
      };
    }

    if (/\b(create|post|record|enter|ring\s*up|checkout|bill)\b.*\b(pos\s*(sale|entry|entries|invoice|receipt|checkout|order)|retail\s*sale)\b|\bpos\s*(checkout|sale)\b/i.test(lower)) {
      const amount = extractAmount(q);
      const skuMatch = q.match(/\b(?:sku|item|code)\s*[:#-]?\s*([A-Z0-9_-]{3,24})\b/i);
      const tender =
        /\bupi\b/i.test(lower)
          ? "UPI"
          : /\bcard\b/i.test(lower)
            ? "CARD"
            : /\bwallet\b/i.test(lower)
              ? "WALLET"
              : /\bbank\b/i.test(lower)
                ? "BANK_TRANSFER"
                : "CASH";
      const defaultTax = ctx.organization.activeTaxRegime === "INDIA_GST" ? "18" : "0";

      return {
        mode: "DETERMINISTIC",
        replyText: "Complete the Retail POS cart and tender splits below. PrimeBot will preview the balanced POS voucher, multi-rate tax snapshot, and Store godown stock deduction before posting:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `create_pos_sale_${Date.now()}`,
            title: "Stage Retail POS Checkout",
            description: `Posts PosInvoice + balanced POS Voucher + thermal receipt + Store stock OUT in ${ctx.organization.name}.`,
            toolName: "create_pos_sale",
            fields: [
              { name: "customer", label: "Customer (Optional — blank for Walk-In)", type: "text", placeholder: "Walk-In Customer" },
              {
                name: "tender_method",
                label: "Primary Tender (if not splitting)",
                type: "select",
                defaultValue: tender,
                options: [
                  { value: "CASH", label: "Cash" },
                  { value: "UPI", label: "UPI" },
                  { value: "CARD", label: "Card" },
                  { value: "WALLET", label: "Wallet" },
                  { value: "BANK_TRANSFER", label: "Bank Transfer" },
                ],
              },
              {
                name: "payments_text",
                label: "Split Tenders (Optional — e.g. CASH: 500, UPI: 680)",
                type: "text",
                placeholder: "Leave blank to pay full total via Primary Tender",
              },
              {
                name: "deduct_stock",
                label: "Store Inventory Deduction",
                type: "select",
                defaultValue: "true",
                options: [
                  { value: "true", label: "Yes — Deduct matched SKUs from Store" },
                  { value: "false", label: "No — Accounting & Receipt only" },
                ],
              },
              {
                name: "lines_text",
                label: "POS Cart Items (SKU? | Description | Qty | UnitPrice | Tax%)",
                type: "textarea",
                required: true,
                defaultValue: skuMatch
                  ? `${skuMatch[1]} | Retail Item | 1 | ${amount ?? 1000} | ${defaultTax}`
                  : `Retail Counter Item | 1 | ${amount ?? 1000} | ${defaultTax}`,
                placeholder: "FG-ENCL-01 | Steel Enclosure | 2 | 1500 | 18",
              },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 90,
      };
    }

    // 9) Create Sales Invoice
    if (/\b(create|post|raise|generate|issue)\b.*\b(sales\s*)?invoice\b/i.test(lower)) {
      const customer = extractQuotedOrAfter(q, /(?:for|to)\s+["']?([A-Za-z0-9 &.,'-]{2,50}?)["']?(?=\s+(?:for|amount|of|₹|\$|£|€|\d)|$)/i);
      const amount = extractAmount(q);
      const defaultTax = ctx.organization.activeTaxRegime === "INDIA_GST" ? "18" : "0";
      if (customer && amount) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [
            {
              toolName: "create_sales_invoice",
              args: {
                customer,
                description: "Services / Goods",
                quantity: 1,
                unit_price: amount,
                tax_rate_pct: Number(defaultTax),
              },
            },
          ],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 70,
        };
      }
      return {
        mode: "DETERMINISTIC",
        replyText: "Fill in the sales invoice details below (supports single or multi-line items and optional auto-creation of new customers) to preview the exact tax split and AR/Revenue Dr/Cr posting:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `create_invoice_${Date.now()}`,
            title: "Create Sales Invoice",
            description: `Posts to ${ctx.organization.name} (${ctx.organization.baseCurrencyCode} • ${ctx.organization.activeTaxRegime})`,
            toolName: "create_sales_invoice",
            fields: [
              { name: "customer", label: "Customer (Name or Code)", type: "text", required: true, defaultValue: customer ?? "", placeholder: "e.g. Acme Corp" },
              { name: "invoice_date", label: "Invoice Date", type: "date", defaultValue: new Date().toISOString().slice(0, 10) },
              {
                name: "auto_create_party",
                label: "If Customer Missing",
                type: "select",
                defaultValue: "false",
                options: [
                  { value: "false", label: "Match existing Customer" },
                  { value: "true", label: "Auto-create new Customer on approval" },
                ],
              },
              { name: "party_tax_id", label: "Customer Tax ID (Optional)", type: "text", placeholder: "GSTIN / VAT / EIN" },
              {
                name: "lines_text",
                label: "Invoice Lines (Description | Qty | UnitPrice | Tax% | HSN?)",
                type: "textarea",
                required: true,
                defaultValue: `Consulting & Software Services | 1 | ${amount ?? 10000} | ${defaultTax}`,
                placeholder: "Implementation | 1 | 25000 | 18 | 998314\nAnnual Support | 1 | 10000 | 18 | 998314",
              },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }

    // 10) Create Vendor Bill
    if (/\b(create|post|record|enter)\b.*\b(vendor\s*)?bill\b/i.test(lower)) {
      const vendor = extractQuotedOrAfter(q, /(?:from|for)\s+["']?([A-Za-z0-9 &.,'-]{2,50}?)["']?(?=\s+(?:for|amount|of|₹|\$|£|€|\d)|$)/i);
      const amount = extractAmount(q);
      const defaultTax = ctx.organization.activeTaxRegime === "INDIA_GST" ? "18" : "0";
      if (vendor && amount) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [
            {
              toolName: "create_vendor_bill",
              args: {
                vendor,
                description: "Vendor Supplies / Services",
                quantity: 1,
                unit_price: amount,
                tax_rate_pct: Number(defaultTax),
              },
            },
          ],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 70,
        };
      }
      return {
        mode: "DETERMINISTIC",
        replyText: "Provide the vendor bill details below (supports multi-line items & auto-creating new vendors) for dry-run Expense / Input Tax / AP verification:",
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `create_bill_${Date.now()}`,
            title: "Record Vendor Bill",
            description: `Target company: ${ctx.organization.name} (${ctx.organization.baseCurrencyCode})`,
            toolName: "create_vendor_bill",
            fields: [
              { name: "vendor", label: "Vendor (Name or Code)", type: "text", required: true, defaultValue: vendor ?? "" },
              { name: "vendor_invoice_ref", label: "Vendor Invoice Ref #", type: "text", placeholder: "INV-2026-009" },
              { name: "bill_date", label: "Bill Date", type: "date", defaultValue: new Date().toISOString().slice(0, 10) },
              {
                name: "auto_create_party",
                label: "If Vendor Missing",
                type: "select",
                defaultValue: "false",
                options: [
                  { value: "false", label: "Match existing Vendor" },
                  { value: "true", label: "Auto-create new Vendor on approval" },
                ],
              },
              {
                name: "lines_text",
                label: "Bill Lines (Description | Qty | UnitPrice | Tax% | HSN?)",
                type: "textarea",
                required: true,
                defaultValue: `Operating Supplies | 1 | ${amount ?? 5000} | ${defaultTax}`,
                placeholder: "Raw Steel Sheets | 10 | 1200 | 18 | 7208\nFreight Charges | 1 | 800 | 5 | 9965",
              },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }

    // 11) Create Customer or Vendor Party
    if (/\b(create|add|new)\b.*\b(customer|vendor|party|supplier|client)\b/i.test(lower)) {
      const extracted = extractPartyDetails(q);
      const { partyType, name, code, taxId, email } = extracted;

      if (name && code) {
        return {
          mode: "DETERMINISTIC",
          toolCalls: [
            {
              toolName: "create_party",
              args: {
                code,
                name,
                party_type: partyType,
                ...(taxId ? { tax_id: taxId } : {}),
                ...(email ? { email } : {}),
              },
            },
          ],
          estimatedInputTokens: inputTokens,
          estimatedOutputTokens: 70,
        };
      }

      const suggestedCode =
        code ??
        `${partyType === "VENDOR" ? "VEND" : "CUST"}-${Math.floor(100 + Math.random() * 899)}`;

      return {
        mode: "DETERMINISTIC",
        replyText: `Enter the ${partyType === "BOTH" ? "customer/vendor" : partyType.toLowerCase()} master details below to preview and stage creation:`,
        toolCalls: [],
        followUpBlocks: [
          {
            type: "follow_up_form",
            formId: `create_party_${Date.now()}`,
            title: `Create ${partyType === "VENDOR" ? "Vendor" : partyType === "BOTH" ? "Customer & Vendor" : "Customer"} Master`,
            description: `Added to ${ctx.organization.name}`,
            toolName: "create_party",
            fields: [
              { name: "code", label: "Code", type: "text", required: true, defaultValue: suggestedCode },
              {
                name: "name",
                label: "Party Name",
                type: "text",
                required: true,
                defaultValue: name ?? "",
                placeholder: "Horizon Logistics Pvt Ltd",
              },
              {
                name: "party_type",
                label: "Type",
                type: "select",
                required: true,
                defaultValue: partyType,
                options: [
                  { value: "CUSTOMER", label: "Customer" },
                  { value: "VENDOR", label: "Vendor" },
                  { value: "BOTH", label: "Both" },
                ],
              },
              { name: "tax_id", label: "GSTIN / EIN / VAT (Optional)", type: "text", defaultValue: taxId ?? "" },
              { name: "email", label: "Email (Optional)", type: "text", defaultValue: email ?? "" },
            ],
          },
        ],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 80,
      };
    }

    // 12) Run Payroll
    if (/\b(run|process|execute)\b.*\bpayroll\b/i.test(lower)) {
      const monthMatch = q.match(/\b(20\d{2}-\d{2})\b/);
      const periodMonth = monthMatch?.[1] ?? new Date().toISOString().slice(0, 7);
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "run_payroll_cycle", args: { period_month: periodMonth } }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 70,
      };
    }

    // 13) Backup Snapshot
    if (/\b(create|take|generate)\b.*\bbackup\b/i.test(lower)) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "create_backup_snapshot", args: {} }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 60,
      };
    }

    // 14) Domain Read Queries across all 14 ERP domains
    if (/\b(chart of accounts|\bcoa\b|ledgers?)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "get_chart_of_accounts", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(day\s*book|vouchers?)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_vouchers", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\bcost\s*cent(re|er)/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_cost_centres", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\bbudget/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_budgets", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\bfixed\s*asset|depreciation/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_fixed_assets", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\bbank|reconcil|brs\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "get_bank_reconciliation_status", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\bcheque|check\s*register/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_cheques", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\boverdue\b.*\b(invoice|receivable|ar\b|customer)/i.test(lower) || /\b(receivable|ar\b)\b.*\boverdue/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_sales_documents", args: { doc_kind: "INVOICES", overdue_only: true } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(sales\s*quote|quotes?)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_sales_documents", args: { doc_kind: "QUOTES" } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(sales\s*order)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_sales_documents", args: { doc_kind: "ORDERS" } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(sales|invoice|receivable)/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_sales_documents", args: { doc_kind: "INVOICES" } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(subscription|deferred\s*rev)/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_subscriptions", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\bpos\b|retail\s*register/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "get_pos_summary", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\broute|field\s*sales/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_sales_routes", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(customer|vendor|supplier|part(y|ies))\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_parties", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\bpurchase\s*order|\bpos?\b/i.test(lower) && /\bpurchase/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_purchase_documents", args: { doc_kind: "POS" } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(bill|payable|3-way|three-way|purchase)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_purchase_documents", args: { doc_kind: "BILLS" } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(expense|spend|corporate\s*card|travel)/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_expense_claims", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\blow\s*stock|reorder/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_items_and_stock", args: { low_stock_only: true } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(item|sku|inventory|stock|valuation)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_items_and_stock", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(godown|warehouse|bin)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_godowns", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(wms|putaway|picklist|shipment|quality|qc)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_wms_operations", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(bom|mrp|manufactur|production|job\s*work|work\s*center)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_manufacturing_overview", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(project|timesheet)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_projects_and_timesheets", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(payroll|payslip|salary\s*run)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_payroll_runs", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(employee|people|staff|headcount|contractor)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_people", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(donation|donor|fund|contribution|10bd)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_contributions_summary", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(gstr|gst|tds|vat|1099|e-?invoice|e-?way|compliance|tax\s*filing)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "get_compliance_overview", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(approval)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_approvals", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(lock|period\s*close)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_record_locks", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(edit\s*log|audit\s*trail|mca)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "query_edit_logs", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(fiscal\s*year|accounting\s*period)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_fiscal_years", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(user|rbac|role)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_users_and_roles", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(backup|restore)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_backups", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(custom\s*field|workflow|webhook|reporting\s*tag|customization)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_customization_config", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(crm|pipeline|deals?|leads?)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_crm_pipeline", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(commerce|storefront|online\s*order)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_commerce_orders", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(payment\s*link|checkout\s*page|gateway\s*clearing|payment\s*transaction)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_payments_and_checkout", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(sign\s*envelope|e-?sign|signature\s*envelope)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_sign_envelopes", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(marketing|campaign|webinar|backstage|event|survey|nps)\b/i.test(lower)) {
      return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "list_marketing_and_events", args: {} }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
    }
    if (/\b(search|find|lookup)\b/i.test(lower)) {
      const term = q.replace(/^(search|find|lookup)\s*(for)?\s*/i, "").trim();
      if (term) {
        return { mode: "DETERMINISTIC", toolCalls: [{ toolName: "global_erp_search", args: { query: term } }], estimatedInputTokens: inputTokens, estimatedOutputTokens: 60 };
      }
    }

    // Default helpful response + instant CFO brief if prompt asks for general help/overview
    if (/\b(help|what can you do|menu|capabilities|start)\b/i.test(lower)) {
      return {
        mode: "DETERMINISTIC",
        replyText: [
          `I am **PrimeBot**, your autonomous ERP Copilot for **${ctx.organization.name}** (${ctx.organization.baseCurrencyCode} • ${ctx.organization.activeTaxRegime}).`,
          "",
          "Here is what I can do right now — **100% free with zero API keys** (or enhanced with optional BYOK Gemini):",
          "- **Executive CFO Analytics**: Ask for a *CFO Health Brief*, *P&L & Indirect Cash Flow*, *DSO/DPO & Runway*, or *Scan Anomalies*.",
          "- **All 14 ERP Modules + Full POS**: Query or stage multi-line Vouchers, Sales Invoices, Vendor Bills, Retail POS Shifts & Split-Tender Checkouts (with Store stock deduction), Banking, WMS, MRP, Projects, Payroll, and Compliance.",
          "- **Universal Data Ingestion**: Drag & drop or paste CSV, JSON, Tally XML, Zoho Contacts, Bank CSV, or Invoice/Bill/POS Receipt/Voucher images & PDFs (up to 2.5 MB) — I verify the target company, extract multi-line items, and offer auto-creation of new parties.",
          "- **1-Click Formatted Exports**: Download any table or analytics report as **CSV**, multi-sheet **Excel (.xlsx)**, **JSON**, **Markdown**, or branded **Print/PDF**.",
          "- **Strict Safety Guardrails**: Every write action previews balanced Dr/Cr, RBAC, and period locks first and requires your 1-click **Approve & Post**.",
        ].join("\n"),
        toolCalls: [],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 120,
      };
    }

    // Fallback: run global search if short query, else CFO executive brief
    if (q.length <= 32 && q.split(/\s+/).length <= 3) {
      return {
        mode: "DETERMINISTIC",
        toolCalls: [{ toolName: "global_erp_search", args: { query: q } }],
        estimatedInputTokens: inputTokens,
        estimatedOutputTokens: 60,
      };
    }

    return {
      mode: "DETERMINISTIC",
      toolCalls: [{ toolName: "get_cfo_executive_brief", args: {} }],
      estimatedInputTokens: inputTokens,
      estimatedOutputTokens: 100,
    };
  }
}

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(
              z.object({
                text: z.string().optional(),
                functionCall: z
                  .object({
                    name: z.string(),
                    args: z.record(z.unknown()).optional(),
                  })
                  .optional(),
              })
            ),
          })
          .optional(),
      })
    )
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
    })
    .optional(),
});

/**
 * Enhanced BYOK Gemini Connection Strategy:
 * - Strictly passes API key via `x-goog-api-key` HTTP header (never URL query string).
 * - Supports function calling over the unified snake_case ERP tool catalog + multimodal inlineData.
 * - Validates API responses with Zod and falls back gracefully to DeterministicToolConnection.
 */
export class GeminiByokConnection implements ConnectionStrategy {
  readonly mode = "GEMINI_BYOK" as const;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fallback = new DeterministicToolConnection();

  constructor(apiKey: string, model?: string) {
    this.apiKey = apiKey;
    this.model = model || env.GEMINI_MODEL;
  }

  async planTurn(params: {
    prompt: string;
    history: Array<{ role: "USER" | "ASSISTANT" | "TOOL"; content: string }>;
    summaryText?: string | null;
    ctx: BotExecutionContext;
    attachments?: BotAttachment[];
    structuredToolSubmission?: { toolName: string; args: Record<string, unknown> };
  }): Promise<ConnectionPlan> {
    if (params.structuredToolSubmission) {
      return this.fallback.planTurn(params);
    }

    const systemInstruction = [
      `You are PrimeBot, an enterprise autonomous ERP Copilot inside PrimeCore ERP.`,
      `Active Company: ${params.ctx.organization.name} (Currency: ${params.ctx.organization.baseCurrencyCode}, Tax Regime: ${params.ctx.organization.activeTaxRegime}, GSTIN/Tax ID: ${params.ctx.organization.gstin ?? params.ctx.organization.vatNumber ?? params.ctx.organization.ein ?? "None"}).`,
      `User Role: ${params.ctx.session.role}. Active Route: ${params.ctx.contextRoute ?? "/dashboard"}.`,
      `Accessible Companies: ${params.ctx.companies.map((c) => `${c.name} [${c.baseCurrencyCode}]`).join(", ")}.`,
      `Rules: Never invent financial numbers — ALWAYS invoke ERP tools to fetch live data or stage write previews. Never bypass company verification. All write tools automatically stage a dry-run confirmation card for user approval.`,
      params.summaryText ? `Prior compacted conversation summary: ${params.summaryText}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const userParts: Array<Record<string, unknown>> = [{ text: params.prompt }];
    if (params.attachments) {
      for (const att of params.attachments.slice(0, 2)) {
        if (att.base64Data && (att.mimeType.startsWith("image/") || att.mimeType === "application/pdf")) {
          userParts.push({
            inlineData: { mimeType: att.mimeType, data: att.base64Data },
          });
        } else if (att.textContent) {
          userParts.push({
            text: `\n[Attached File: ${att.name} (${att.mimeType})]\n${att.textContent.slice(0, 12000)}`,
          });
        }
      }
    }

    const contents = [
      ...params.history.slice(-8).map((m) => ({
        role: m.role === "USER" ? "user" : "model",
        parts: [{ text: m.content.slice(0, 2000) }],
      })),
      { role: "user", parts: userParts },
    ];

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          tools: [{ functionDeclarations: buildGeminiFunctionDeclarations() }],
        }),
      });

      if (!response.ok) {
        const fb = await this.fallback.planTurn(params);
        return {
          ...fb,
          fallbackReason: `Gemini API returned HTTP ${response.status}; executed via zero-key deterministic engine.`,
        };
      }

      const rawJson = await response.json();
      const validated = geminiResponseSchema.safeParse(rawJson);
      if (!validated.success) {
        const fb = await this.fallback.planTurn(params);
        return {
          ...fb,
          fallbackReason: "Gemini response failed schema validation; executed via deterministic engine.",
        };
      }

      const parts = validated.data.candidates?.[0]?.content?.parts ?? [];
      const toolCalls: PlannedToolCall[] = [];
      const texts: string[] = [];
      for (const part of parts) {
        if (part.functionCall) {
          toolCalls.push({
            toolName: part.functionCall.name,
            args: part.functionCall.args ?? {},
          });
        }
        if (part.text) texts.push(part.text);
      }

      return {
        mode: "GEMINI_BYOK",
        replyText: texts.join("\n").trim() || undefined,
        toolCalls,
        estimatedInputTokens:
          validated.data.usageMetadata?.promptTokenCount ?? estimateTokens(params.prompt),
        estimatedOutputTokens:
          validated.data.usageMetadata?.candidatesTokenCount ??
          estimateTokens(texts.join(" ") || "tool_call"),
      };
    } catch {
      const fb = await this.fallback.planTurn(params);
      return {
        ...fb,
        fallbackReason: "Gemini request unavailable; seamlessly executed via zero-key deterministic engine.",
      };
    }
  }

  async synthesizeAfterTools(params: {
    prompt: string;
    toolSummaries: Array<{ toolName: string; summary: string }>;
    ctx: BotExecutionContext;
  }): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
    const synthesisPrompt = [
      `User asked: "${params.prompt}"`,
      `Active company: ${params.ctx.organization.name} (${params.ctx.organization.baseCurrencyCode})`,
      `Live ERP tool results:`,
      ...params.toolSummaries.map((s) => `- ${s.toolName}: ${s.summary}`),
      `Write a concise, executive-grade 2-4 sentence insight summarizing the findings and next actionable step. Do not invent any numbers beyond the tool results.`,
    ].join("\n");

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: synthesisPrompt }] }],
        }),
      });
      if (!response.ok) {
        return {
          text: params.toolSummaries.map((s) => s.summary).join("\n\n"),
          inputTokens: 0,
          outputTokens: 0,
        };
      }
      const rawJson = await response.json();
      const validated = geminiResponseSchema.safeParse(rawJson);
      const text = validated.success
        ? validated.data.candidates?.[0]?.content?.parts
            ?.map((p) => p.text)
            .filter(Boolean)
            .join("\n")
            .trim()
        : "";
      return {
        text: text || params.toolSummaries.map((s) => s.summary).join("\n\n"),
        inputTokens: validated.success ? validated.data.usageMetadata?.promptTokenCount ?? 0 : 0,
        outputTokens: validated.success ? validated.data.usageMetadata?.candidatesTokenCount ?? 0 : 0,
      };
    } catch {
      return {
        text: params.toolSummaries.map((s) => s.summary).join("\n\n"),
        inputTokens: 0,
        outputTokens: 0,
      };
    }
  }
}

export function createConnectionStrategy(geminiApiKey?: string | null): ConnectionStrategy {
  const key = geminiApiKey?.trim() || env.GEMINI_API_KEY?.trim();
  if (key) {
    return new GeminiByokConnection(key, env.GEMINI_MODEL);
  }
  return new DeterministicToolConnection();
}
