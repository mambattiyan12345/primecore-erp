import { env } from "@/lib/env";
import { roundMoney } from "@/lib/decimal";

export interface ParsedDocumentDraft {
  mode: "GEMINI_BYOK" | "DETERMINISTIC_FALLBACK";
  documentType: "VENDOR_BILL" | "SALES_INVOICE" | "EXPENSE_RECEIPT";
  vendorOrPartyName: string | null;
  taxId: string | null;
  documentNumber: string | null;
  documentDate: string | null;
  currencyCode: string;
  subtotal: string;
  taxTotal: string;
  grandTotal: string;
}

/**
 * Deterministic 100% free fallback parser extracting invoice/bill/receipt fields
 * via regex heuristics when GEMINI_API_KEY is not provided.
 */
export function deterministicParseDocumentText(rawText: string): ParsedDocumentDraft {
  const gstinMatch = rawText.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1}\b/);
  const invMatch = rawText.match(/(?:Invoice|Bill|Receipt)\s*(?:No\.?|Number|#)?\s*[:\-]?\s*([A-Z0-9\-\/]{3,24})/i);
  const dateMatch = rawText.match(/\b(\d{4}-\d{2}-\d{2}|\d{2}[\/\-]\d{2}[\/\-]\d{4})\b/);
  const totalMatch = rawText.match(/(?:Grand\s*Total|Total\s*Amount|Total)\s*[:\-]?\s*(?:INR|USD|GBP|₹|\$|£)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const taxMatch = rawText.match(/(?:Tax|GST|VAT)\s*[:\-]?\s*(?:INR|USD|GBP|₹|\$|£)?\s*([\d,]+(?:\.\d{1,2})?)/i);

  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const partyLine = lines[0]?.slice(0, 80) ?? null;

  const grandTotalNum = totalMatch ? totalMatch[1].replace(/,/g, "") : "0";
  const taxTotalNum = taxMatch ? taxMatch[1].replace(/,/g, "") : "0";
  const grandTotal = roundMoney(grandTotalNum, 2);
  const taxTotal = roundMoney(taxTotalNum, 2);
  const subtotal = roundMoney(grandTotal.minus(taxTotal), 2);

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
    documentType: /receipt/i.test(rawText) ? "EXPENSE_RECEIPT" : "VENDOR_BILL",
    vendorOrPartyName: partyLine,
    taxId: gstinMatch?.[0] ?? null,
    documentNumber: invMatch?.[1] ?? null,
    documentDate: isoDate,
    currencyCode: rawText.includes("$") ? "USD" : rawText.includes("£") ? "GBP" : "INR",
    subtotal: (subtotal.lt(0) ? grandTotal : subtotal).toFixed(2),
    taxTotal: taxTotal.toFixed(2),
    grandTotal: grandTotal.toFixed(2),
  };
}

/**
 * Tally Docs by Ira style parser: uses optional BYOK GEMINI_API_KEY if configured,
 * otherwise runs 100% free deterministic parsing with zero paid dependencies.
 */
export async function parseDocumentWithOptionalAi(rawText: string): Promise<ParsedDocumentDraft> {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return deterministicParseDocumentText(rawText);
  }

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Extract JSON fields (documentType, vendorOrPartyName, taxId, documentNumber, documentDate YYYY-MM-DD, currencyCode, subtotal, taxTotal, grandTotal) from this accounting document:\n\n${rawText}`,
              },
            ],
          },
        ],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });

    if (!response.ok) {
      return deterministicParseDocumentText(rawText);
    }
    const payload = await response.json();
    const jsonText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!jsonText) {
      return deterministicParseDocumentText(rawText);
    }

    const parsed = JSON.parse(jsonText);
    return {
      mode: "GEMINI_BYOK",
      documentType: parsed.documentType ?? "VENDOR_BILL",
      vendorOrPartyName: parsed.vendorOrPartyName ?? null,
      taxId: parsed.taxId ?? null,
      documentNumber: parsed.documentNumber ?? null,
      documentDate: parsed.documentDate ?? null,
      currencyCode: parsed.currencyCode ?? "INR",
      subtotal: roundMoney(parsed.subtotal ?? 0, 2).toFixed(2),
      taxTotal: roundMoney(parsed.taxTotal ?? 0, 2).toFixed(2),
      grandTotal: roundMoney(parsed.grandTotal ?? 0, 2).toFixed(2),
    };
  } catch {
    return deterministicParseDocumentText(rawText);
  }
}
