import { z } from "zod";
import { env } from "@/lib/env";
import { roundMoney } from "@/lib/decimal";

export interface ParsedDocumentLineItem {
  description: string;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
}

export interface ParsedDocumentDraft {
  mode: "GEMINI_BYOK" | "DETERMINISTIC_FALLBACK";
  documentType: "VENDOR_BILL" | "SALES_INVOICE" | "EXPENSE_RECEIPT";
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
  documentType: z.enum(["VENDOR_BILL", "SALES_INVOICE", "EXPENSE_RECEIPT"]).default("VENDOR_BILL"),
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
        description: z.string().min(1),
        quantity: z.union([z.number(), z.string()]).default("1"),
        unitPrice: z.union([z.number(), z.string()]).default("0"),
        taxRatePct: z.union([z.number(), z.string()]).default("0"),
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

function detectDocumentType(rawText: string): "VENDOR_BILL" | "SALES_INVOICE" | "EXPENSE_RECEIPT" {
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
 * Deterministic 100% free fallback parser extracting invoice/bill/receipt fields
 * via regex heuristics when GEMINI_API_KEY is not provided.
 */
export function deterministicParseDocumentText(
  rawText: string,
  defaultCurrencyCode = "INR"
): ParsedDocumentDraft {
  const taxIds = extractTaxIdentifiers(rawText);
  const primaryTaxId = taxIds.gstin ?? taxIds.vatNumber ?? taxIds.ein ?? taxIds.pan ?? null;

  const invMatch = rawText.match(
    /(?:Invoice|Bill|Receipt|Ref(?:erence)?)\s*(?:No\.?|Number|#)?\s*[:\-]?\s*([A-Z0-9\-\/]{3,28})/i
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

  const grandTotalNum = totalMatch ? totalMatch[1].replace(/,/g, "") : "0";
  const taxTotalNum = taxMatch ? taxMatch[1].replace(/,/g, "") : "0";
  const grandTotal = roundMoney(grandTotalNum, 2);
  const taxTotal = roundMoney(taxTotalNum, 2);
  const subtotal = subtotalMatch
    ? roundMoney(subtotalMatch[1].replace(/,/g, ""), 2)
    : roundMoney(grandTotal.minus(taxTotal), 2);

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

  return {
    mode: "DETERMINISTIC_FALLBACK",
    documentType: detectDocumentType(rawText),
    vendorOrPartyName: partyLine,
    taxId: primaryTaxId,
    detectedTaxIds: taxIds,
    documentNumber: invMatch?.[1] ?? null,
    documentDate: isoDate,
    currencyCode: detectCurrencyCode(rawText, defaultCurrencyCode),
    subtotal: (subtotal.lt(0) ? grandTotal : subtotal).toFixed(2),
    taxTotal: taxTotal.toFixed(2),
    grandTotal: grandTotal.toFixed(2),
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
        "documentType ('VENDOR_BILL' | 'SALES_INVOICE' | 'EXPENSE_RECEIPT'),",
        "vendorOrPartyName (string|null), taxId (GSTIN/PAN/EIN/VAT string|null),",
        "documentNumber (string|null), documentDate (YYYY-MM-DD|null),",
        `currencyCode (3-letter ISO code, default ${defaultCurrency}),`,
        "subtotal (decimal string), taxTotal (decimal string), grandTotal (decimal string),",
        "lineItems (optional array of { description, quantity, unitPrice, taxRatePct }).",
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
        description: l.description,
        quantity: String(l.quantity),
        unitPrice: roundMoney(l.unitPrice, 2).toFixed(2),
        taxRatePct: roundMoney(l.taxRatePct, 2).toFixed(2),
      })),
    };
  } catch {
    return deterministicParseDocumentText(rawText, defaultCurrency);
  }
}
