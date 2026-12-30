import { z } from "zod";
import { env } from "@/lib/env";
import { d, mulMoney, roundMoney, sumMoney } from "@/lib/decimal";

export interface ParsedDocumentLineItem {
  itemCode?: string | null;
  hsnSacCode?: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
}

export interface ParsedTenderSplit {
  method: "CASH" | "CARD" | "UPI" | "WALLET" | "BANK_TRANSFER";
  amount: string;
  reference?: string | null;
}

export interface ParsedVoucherLine {
  side: "DEBIT" | "CREDIT";
  account: string;
  amount: string;
  narration?: string | null;
}

export type ParsedDocumentType =
  | "VENDOR_BILL"
  | "SALES_INVOICE"
  | "EXPENSE_RECEIPT"
  | "POS_RECEIPT"
  | "VOUCHER";

export interface ParsedDocumentDraft {
  mode: "GEMINI_BYOK" | "DETERMINISTIC_FALLBACK";
  documentType: ParsedDocumentType;
  voucherType?: string | null;
  vendorOrPartyName: string | null;
  taxId: string | null;
  detectedTaxIds?: {
    gstin?: string | null;
    pan?: string | null;
    ein?: string | null;
    vatNumber?: string | null;
  };
  documentNumber: string | null;
  documentDate: string | null;
  currencyCode: string;
  subtotal: string;
  taxTotal: string;
  grandTotal: string;
  lineItems?: ParsedDocumentLineItem[];
  tenderSplits?: ParsedTenderSplit[];
  voucherLines?: ParsedVoucherLine[];
}

export interface ParseDocumentOptions {
  apiKeyOverride?: string | null;
  defaultCurrencyCode?: string;
  model?: string;
  attachment?: {
    mimeType: string;
    base64Data: string;
  };
}

const parsedDocumentSchema = z.object({
  documentType: z
    .enum(["VENDOR_BILL", "SALES_INVOICE", "EXPENSE_RECEIPT", "POS_RECEIPT", "VOUCHER"])
    .default("VENDOR_BILL"),
  voucherType: z.string().nullable().optional(),
  vendorOrPartyName: z.string().nullable().optional(),
  taxId: z.string().nullable().optional(),
  documentNumber: z.string().nullable().optional(),
  documentDate: z.string().nullable().optional(),
  currencyCode: z.string().min(3).max(5).optional(),
  subtotal: z.union([z.number(), z.string()]).optional(),
  taxTotal: z.union([z.number(), z.string()]).optional(),
  grandTotal: z.union([z.number(), z.string()]).optional(),
  lineItems: z
    .array(
      z.object({
        itemCode: z.string().nullable().optional(),
        hsnSacCode: z.string().nullable().optional(),
        description: z.string().min(1),
        quantity: z.union([z.number(), z.string()]).default("1"),
        unitPrice: z.union([z.number(), z.string()]).default("0"),
        taxRatePct: z.union([z.number(), z.string()]).default("0"),
      })
    )
    .optional(),
  tenderSplits: z
    .array(
      z.object({
        method: z.enum(["CASH", "CARD", "UPI", "WALLET", "BANK_TRANSFER"]),
        amount: z.union([z.number(), z.string()]),
        reference: z.string().nullable().optional(),
      })
    )
    .optional(),
  voucherLines: z
    .array(
      z.object({
        side: z.enum(["DEBIT", "CREDIT"]),
        account: z.string().min(1),
        amount: z.union([z.number(), z.string()]),
        narration: z.string().nullable().optional(),
      })
    )
    .optional(),
});

function detectCurrencyCode(rawText: string, defaultCurrencyCode = "INR"): string {
  if (/€|\bEUR\b/i.test(rawText)) return "EUR";
  if (/\$|\bUSD\b/i.test(rawText)) return "USD";
  if (/£|\bGBP\b/i.test(rawText)) return "GBP";
  if (/₹|\bINR\b|\bRs\.?\b/i.test(rawText)) return "INR";
  if (/\bAED\b/i.test(rawText)) return "AED";
  return defaultCurrencyCode.toUpperCase();
}

function extractVoucherLinesDeterministic(rawText: string): ParsedVoucherLine[] {
  const results: ParsedVoucherLine[] = [];
  const rawLines = rawText.split(/\r?\n/);
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    // Matches: "Dr Rent Expense 10,000", "DEBIT | Office Rent | 10000", "Cr Bank Account: 10000"
    const m = trimmed.match(
      /^(Dr\.?|Debit|Cr\.?|Credit)\s*[:|\-]?\s*([^|:\r\n]+?)\s*(?:\||\s|:)\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,4})?)\s*$/i
    );
    if (m) {
      const side = /^c/i.test(m[1]) ? "CREDIT" : "DEBIT";
      const account = m[2].replace(/[-|:]+$/, "").trim();
      const amount = roundMoney(m[3].replace(/,/g, ""), 2);
      if (account.length >= 2 && amount.gt(0)) {
        results.push({ side, account, amount: amount.toFixed(2) });
      }
    }
  }
  return results;
}

function extractLineItemsDeterministic(rawText: string): ParsedDocumentLineItem[] {
  const items: ParsedDocumentLineItem[] = [];
  const rawLines = rawText.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^(?:item|desc|sl\.?\s*no|#|subtotal|sub\s*total|tax|gst|cgst|sgst|igst|grand\s*total|total|net\s*payable|invoice|bill|date|vendor|customer|cashier|terminal|tender|cash|upi|card|wallet|bank)/i.test(trimmed)) {
      continue;
    }

    // Pattern 1: Pipe-delimited "SKU? | Description | Qty | Price | Tax%? | HSN?"
    if (trimmed.includes("|")) {
      const parts = trimmed.split("|").map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 3) {
        const cleanNum = (s: string) => s.replace(/[^\d.]/g, "");
        // Detect if first token looks like a SKU code (e.g. FG-ENCL-01, SKU123) and we have >= 4 cols
        const looksLikeSku = /^[A-Z0-9][A-Z0-9_-]{2,20}$/.test(parts[0]) && parts.length >= 4 && !/^\d+(\.\d+)?$/.test(parts[0]);
        const itemCode = looksLikeSku ? parts[0] : null;
        const offset = looksLikeSku ? 1 : 0;
        const description = parts[offset];
        const qtyRaw = cleanNum(parts[offset + 1] ?? "");
        const priceRaw = cleanNum(parts[offset + 2] ?? "");
        const taxRaw = parts[offset + 3] ? cleanNum(parts[offset + 3]) : "0";
        const hsnRaw = parts[offset + 4] && /^\d{4,8}$/.test(parts[offset + 4].trim()) ? parts[offset + 4].trim() : null;

        if (description && qtyRaw && priceRaw && d(qtyRaw).gt(0) && d(priceRaw).gte(0)) {
          items.push({
            itemCode,
            hsnSacCode: hsnRaw,
            description,
            quantity: d(qtyRaw).toFixed(2),
            unitPrice: roundMoney(priceRaw, 2).toFixed(2),
            taxRatePct: roundMoney(taxRaw || "0", 2).toFixed(2),
          });
          continue;
        }
      }
    }

    // Pattern 2: "1. Steel Sheet (SKU: RM-01) x 5 @ 1200 (18% GST)" or "Steel Sheet × 2 @ ₹500 + 18%"
    const inlineMatch = trimmed.match(
      /^(?:\d+[\.\)]\s*)?(.+?)\s*[x×*]\s*([\d.]+)\s*@\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)(?:.*?(\d+(?:\.\d{1,2})?)\s*%)?/i
    );
    if (inlineMatch) {
      let desc = inlineMatch[1].trim();
      let itemCode: string | null = null;
      let hsnSacCode: string | null = null;
      const skuM = desc.match(/[\[(](?:SKU|CODE)[:\s#-]*([A-Z0-9_-]{2,24})[\])]/i);
      if (skuM) {
        itemCode = skuM[1].trim();
        desc = desc.replace(skuM[0], "").trim();
      }
      const hsnM = trimmed.match(/\b(?:HSN|SAC)[:\s#-]*(\d{4,8})\b/i);
      if (hsnM) {
        hsnSacCode = hsnM[1];
      }
      const qty = d(inlineMatch[2]);
      const price = roundMoney(inlineMatch[3].replace(/,/g, ""), 2);
      const taxPct = inlineMatch[4] ? roundMoney(inlineMatch[4], 2) : d(0);
      if (desc && qty.gt(0) && price.gte(0)) {
        items.push({
          itemCode,
          hsnSacCode,
          description: desc,
          quantity: qty.toFixed(2),
          unitPrice: price.toFixed(2),
          taxRatePct: taxPct.toFixed(2),
        });
      }
    }
  }

  return items;
}

function extractTenderSplitsDeterministic(rawText: string): ParsedTenderSplit[] {
  const splits: ParsedTenderSplit[] = [];
  const patterns: Array<[ParsedTenderSplit["method"], RegExp]> = [
    ["CASH", /\bCash(?:\s*Tender|\s*Paid)?\s*[:=\-]\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/gi],
    ["UPI", /\bUPI(?:\s*Paid)?\s*[:=\-]\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/gi],
    ["CARD", /\b(?:Card|Credit\s*Card|Debit\s*Card)(?:\s*Paid)?\s*[:=\-]\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/gi],
    ["WALLET", /\bWallet(?:\s*Paid)?\s*[:=\-]\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/gi],
    ["BANK_TRANSFER", /\b(?:Bank\s*Transfer|NEFT|IMPS|RTGS)\s*[:=\-]\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/gi],
  ];
  for (const [method, re] of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(rawText)) !== null) {
      const amt = roundMoney(m[1].replace(/,/g, ""), 2);
      if (amt.gt(0)) {
        splits.push({ method, amount: amt.toFixed(2) });
      }
    }
  }
  return splits;
}

function detectDocumentType(
  rawText: string,
  voucherLines: ParsedVoucherLine[],
  tenderSplits: ParsedTenderSplit[]
): ParsedDocumentType {
  // Explicit double-entry voucher (has both Debit and Credit lines or explicit voucher heading)
  const hasDebit = voucherLines.some((v) => v.side === "DEBIT");
  const hasCredit = voucherLines.some((v) => v.side === "CREDIT");
  if (
    (hasDebit && hasCredit) ||
    /\b(?:journal\s*voucher|payment\s*voucher|receipt\s*voucher|contra\s*voucher)\b/i.test(rawText)
  ) {
    return "VOUCHER";
  }
  // Explicit Retail POS receipt/checkout
  if (
    /\b(?:pos\s*receipt|pos\s*sale|pos\s*invoice|pos\s*terminal|point\s*of\s*sale|retail\s*pos|cashier\s*[:\-]|tender\s*split)\b/i.test(
      rawText
    ) ||
    tenderSplits.length >= 2
  ) {
    return "POS_RECEIPT";
  }
  if (/\b(?:receipt|pos\s*slip|reimbursement|expense\s*voucher|taxi|uber|hotel|meal)\b/i.test(rawText)) {
    return "EXPENSE_RECEIPT";
  }
  if (
    /\b(?:sales\s*invoice|tax\s*invoice\s*to|bill\s*to\s*customer|customer\s*invoice|sold\s*to)\b/i.test(
      rawText
    )
  ) {
    return "SALES_INVOICE";
  }
  return "VENDOR_BILL";
}

export function extractTaxIdentifiers(rawText: string) {
  const gstin = rawText.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1}\b/)?.[0] ?? null;
  const pan = rawText.match(/\b[A-Z]{5}\d{4}[A-Z]\b/)?.[0] ?? null;
  const ein = rawText.match(/\b(?:EIN[:\s#-]*)?(\d{2}-\d{7})\b/i)?.[1] ?? null;
  const vatNumber =
    rawText.match(/\b(?:GB\d{9}|GB\d{12}|EU\d{9}|DE\d{9}|FR[A-Z0-9]{2}\d{9}|NL\d{9}B\d{2})\b/)?.[0] ??
    null;
  return { gstin, pan, ein, vatNumber };
}

/**
 * Deterministic 100% free fallback parser extracting invoice/bill/receipt/POS/voucher fields
 * including multi-line items, split tenders, and Dr/Cr lines via regex heuristics when
 * GEMINI_API_KEY is not provided.
 */
export function deterministicParseDocumentText(
  rawText: string,
  defaultCurrencyCode = "INR"
): ParsedDocumentDraft {
  const taxIds = extractTaxIdentifiers(rawText);
  const primaryTaxId = taxIds.gstin ?? taxIds.vatNumber ?? taxIds.ein ?? taxIds.pan ?? null;
  const voucherLines = extractVoucherLinesDeterministic(rawText);
  const lineItems = extractLineItemsDeterministic(rawText);
  const tenderSplits = extractTenderSplitsDeterministic(rawText);
  const docType = detectDocumentType(rawText, voucherLines, tenderSplits);

  const invMatch = rawText.match(
    /(?:Invoice|Bill|Receipt|Voucher|Ref(?:erence)?)\s*(?:No\.?|Number|#)?\s*[:\-]?\s*([A-Z0-9\-\/]{3,28})/i
  );
  const dateMatch = rawText.match(/\b(\d{4}-\d{2}-\d{2}|\d{2}[\/\-]\d{2}[\/\-]\d{4})\b/);
  const totalMatch = rawText.match(
    /(?:Grand\s*Total|Total\s*Amount|Net\s*Payable|Amount\s*Due|Total)\s*[:\-]?\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/i
  );
  const taxMatch = rawText.match(
    /(?:Total\s*Tax|Tax|GST|IGST|CGST\+SGST|VAT|Sales\s*Tax)\s*[:\-]?\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/i
  );
  const subtotalMatch = rawText.match(
    /(?:Sub\s*total|Taxable\s*Value|Base\s*Amount)\s*[:\-]?\s*(?:INR|USD|GBP|EUR|AED|₹|\$|£|€|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)/i
  );

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const explicitParty = rawText.match(
    /(?:Vendor|Supplier|Customer|Bill\s*From|Bill\s*To|Party|Merchant)\s*[:\-]\s*([^\r\n]{2,80})/i
  );
  const partyLine = explicitParty?.[1]?.trim() ?? lines[0]?.slice(0, 80) ?? null;

  let grandTotal = roundMoney(totalMatch ? totalMatch[1].replace(/,/g, "") : "0", 2);
  let taxTotal = roundMoney(taxMatch ? taxMatch[1].replace(/,/g, "") : "0", 2);
  let subtotal = subtotalMatch
    ? roundMoney(subtotalMatch[1].replace(/,/g, ""), 2)
    : roundMoney(grandTotal.minus(taxTotal), 2);

  // If totals weren't explicitly stated, compute cleanly from extracted line items or voucher lines via decimal.js
  if (grandTotal.lte(0) && lineItems.length > 0) {
    const computedSub = sumMoney(
      lineItems.map((li) => roundMoney(mulMoney(li.quantity, li.unitPrice, 4), 2))
    );
    const computedTax = sumMoney(
      lineItems.map((li) =>
        roundMoney(mulMoney(mulMoney(li.quantity, li.unitPrice, 4), d(li.taxRatePct).dividedBy(100), 4), 2)
      )
    );
    subtotal = roundMoney(computedSub, 2);
    taxTotal = roundMoney(computedTax, 2);
    grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
  } else if (grandTotal.lte(0) && voucherLines.length > 0) {
    const drSum = sumMoney(voucherLines.filter((v) => v.side === "DEBIT").map((v) => v.amount));
    const crSum = sumMoney(voucherLines.filter((v) => v.side === "CREDIT").map((v) => v.amount));
    grandTotal = roundMoney(drSum.gt(crSum) ? drSum : crSum, 2);
    subtotal = grandTotal;
    taxTotal = d(0);
  }

  let isoDate: string | null = null;
  if (dateMatch) {
    const raw = dateMatch[1];
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      isoDate = raw;
    } else {
      const [dd, mm, yyyy] = raw.split(/[\/\-]/);
      isoDate = `${yyyy}-${mm}-${dd}`;
    }
  }

  const voucherType =
    docType === "VOUCHER"
      ? /contra/i.test(rawText)
        ? "CONTRA"
        : /payment/i.test(rawText)
          ? "PAYMENT"
          : /receipt/i.test(rawText)
            ? "RECEIPT"
            : "JOURNAL"
      : null;

  return {
    mode: "DETERMINISTIC_FALLBACK",
    documentType: docType,
    voucherType,
    vendorOrPartyName: partyLine,
    taxId: primaryTaxId,
    detectedTaxIds: taxIds,
    documentNumber: invMatch?.[1] ?? null,
    documentDate: isoDate,
    currencyCode: detectCurrencyCode(rawText, defaultCurrencyCode),
    subtotal: (subtotal.lt(0) ? grandTotal : subtotal).toFixed(2),
    taxTotal: taxTotal.toFixed(2),
    grandTotal: grandTotal.toFixed(2),
    ...(lineItems.length > 0 ? { lineItems } : {}),
    ...(tenderSplits.length > 0 ? { tenderSplits } : {}),
    ...(voucherLines.length > 0 ? { voucherLines } : {}),
  };
}

/**
 * Tally Docs by Ira style parser: uses optional BYOK GEMINI_API_KEY (sent strictly via
 * x-goog-api-key header, never URL query string) with Zod validation + multimodal inlineData
 * support, otherwise runs 100% free deterministic parsing with zero paid dependencies.
 */
export async function parseDocumentWithOptionalAi(
  rawText: string,
  options?: ParseDocumentOptions
): Promise<ParsedDocumentDraft> {
  const defaultCurrency = options?.defaultCurrencyCode ?? "INR";
  const apiKey = options?.apiKeyOverride?.trim() || env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return deterministicParseDocumentText(rawText, defaultCurrency);
  }

  const model = options?.model?.trim() || env.GEMINI_MODEL;
  const parts: Array<Record<string, unknown>> = [
    {
      text: [
        "Extract structured accounting document JSON with exact keys:",
        "documentType ('VENDOR_BILL' | 'SALES_INVOICE' | 'EXPENSE_RECEIPT' | 'POS_RECEIPT' | 'VOUCHER'),",
        "voucherType (optional string: 'JOURNAL'|'PAYMENT'|'RECEIPT'|'CONTRA'|null),",
        "vendorOrPartyName (string|null), taxId (GSTIN/PAN/EIN/VAT string|null),",
        "documentNumber (string|null), documentDate (YYYY-MM-DD|null),",
        `currencyCode (3-letter ISO code, default ${defaultCurrency}),`,
        "subtotal (decimal string), taxTotal (decimal string), grandTotal (decimal string),",
        "lineItems (array of { itemCode?, hsnSacCode?, description, quantity, unitPrice, taxRatePct } for every line on the invoice/bill/POS receipt),",
        "tenderSplits (optional array of { method: 'CASH'|'CARD'|'UPI'|'WALLET'|'BANK_TRANSFER', amount, reference? } for POS receipts),",
        "voucherLines (optional array of { side: 'DEBIT'|'CREDIT', account, amount, narration? } for accounting vouchers).",
        rawText ? `\nDocument text:\n${rawText}` : "\nExtract from the attached document image/PDF.",
      ].join(" "),
    },
  ];

  if (options?.attachment?.base64Data && options.attachment.mimeType) {
    parts.push({
      inlineData: {
        mimeType: options.attachment.mimeType,
        data: options.attachment.base64Data,
      },
    });
  }

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });

    if (!response.ok) {
      return deterministicParseDocumentText(rawText, defaultCurrency);
    }
    const payload = await response.json();
    const jsonText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!jsonText || typeof jsonText !== "string") {
      return deterministicParseDocumentText(rawText, defaultCurrency);
    }

    const validated = parsedDocumentSchema.safeParse(JSON.parse(jsonText));
    if (!validated.success) {
      return deterministicParseDocumentText(rawText, defaultCurrency);
    }

    const parsed = validated.data;
    const taxIds = extractTaxIdentifiers(`${rawText}\n${parsed.taxId ?? ""}`);
    const grandTotal = roundMoney(parsed.grandTotal ?? 0, 2);
    const taxTotal = roundMoney(parsed.taxTotal ?? 0, 2);
    const subtotal =
      parsed.subtotal !== undefined
        ? roundMoney(parsed.subtotal, 2)
        : roundMoney(grandTotal.minus(taxTotal), 2);

    return {
      mode: "GEMINI_BYOK",
      documentType: parsed.documentType,
      voucherType: parsed.voucherType ?? null,
      vendorOrPartyName: parsed.vendorOrPartyName ?? null,
      taxId: parsed.taxId ?? taxIds.gstin ?? taxIds.vatNumber ?? taxIds.ein ?? taxIds.pan ?? null,
      detectedTaxIds: taxIds,
      documentNumber: parsed.documentNumber ?? null,
      documentDate: parsed.documentDate ?? null,
      currencyCode: (parsed.currencyCode ?? defaultCurrency).toUpperCase(),
      subtotal: (subtotal.lt(0) ? grandTotal : subtotal).toFixed(2),
      taxTotal: taxTotal.toFixed(2),
      grandTotal: grandTotal.toFixed(2),
      lineItems: parsed.lineItems?.map((l) => ({
        itemCode: l.itemCode ?? null,
        hsnSacCode: l.hsnSacCode ?? null,
        description: l.description,
        quantity: String(l.quantity),
        unitPrice: roundMoney(l.unitPrice, 2).toFixed(2),
        taxRatePct: roundMoney(l.taxRatePct, 2).toFixed(2),
      })),
      tenderSplits: parsed.tenderSplits?.map((t) => ({
        method: t.method,
        amount: roundMoney(t.amount, 2).toFixed(2),
        reference: t.reference ?? null,
      })),
      voucherLines: parsed.voucherLines?.map((v) => ({
        side: v.side,
        account: v.account,
        amount: roundMoney(v.amount, 2).toFixed(2),
        narration: v.narration ?? null,
      })),
    };
  } catch {
    return deterministicParseDocumentText(rawText, defaultCurrency);
  }
}
