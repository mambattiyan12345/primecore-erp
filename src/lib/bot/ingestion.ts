import Papa from "papaparse";
import { parseDocumentWithOptionalAi, type ParsedDocumentDraft } from "@/lib/importers/ai-doc-parser";
import { parseTallyBundle } from "@/lib/importers/tally-xml-json";
import { parseZohoPartiesCsv } from "@/lib/importers/zoho-csv";
import { evaluateCompanyMatch } from "@/lib/bot/company-guard";
import { isEqualMoney, sumMoney } from "@/lib/decimal";
import {
  MAX_ATTACHMENT_BYTES,
  type BotAttachment,
  type CompanyCandidate,
  type CompanyMatchResult,
} from "@/lib/bot/types";

export type DetectedIngestionKind =
  | "TALLY_XML"
  | "TALLY_JSON"
  | "ZOHO_PARTIES_CSV"
  | "BANK_STATEMENT_CSV"
  | "GENERIC_CSV"
  | "GENERIC_JSON"
  | "DOCUMENT_DRAFT";

export interface IngestionPreviewResult {
  kind: DetectedIngestionKind;
  fileName: string;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  invalidRows: number;
  detectedColumns: string[];
  errors: Array<{ rowNumber: number; message: string }>;
  sampleRows: Array<Record<string, unknown>>;
  companyMatch: CompanyMatchResult;
  documentDraft?: ParsedDocumentDraft;
  rawTextForCommit?: string;
}

export function validateAttachmentSize(attachment: BotAttachment): void {
  if (attachment.sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error(
      `Attachment "${attachment.name}" (${(attachment.sizeBytes / 1_000_000).toFixed(2)} MB) exceeds the 2.5 MB serverless limit. Please split or compress the file.`
    );
  }
  if (attachment.base64Data) {
    const approxBytes = Math.ceil((attachment.base64Data.length * 3) / 4);
    if (approxBytes > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment "${attachment.name}" decoded size exceeds the 2.5 MB limit.`
      );
    }
  }
}

export async function inspectUploadedData(params: {
  attachment?: BotAttachment;
  rawText?: string;
  companies: CompanyCandidate[];
  activeOrganizationId: string;
  defaultCurrencyCode: string;
  geminiApiKey?: string | null;
}): Promise<IngestionPreviewResult> {
  if (params.attachment) {
    validateAttachmentSize(params.attachment);
  }

  const fileName = params.attachment?.name ?? "pasted-data.txt";
  const lowerName = fileName.toLowerCase();
  const mime = (params.attachment?.mimeType ?? "text/plain").toLowerCase();
  const textContent = (params.attachment?.textContent ?? params.rawText ?? "").trim();

  // Image or PDF -> multimodal / deterministic document parser
  if (
    mime.startsWith("image/") ||
    mime === "application/pdf" ||
    lowerName.endsWith(".pdf") ||
    lowerName.endsWith(".png") ||
    lowerName.endsWith(".jpg") ||
    lowerName.endsWith(".jpeg") ||
    lowerName.endsWith(".webp")
  ) {
    const draft = await parseDocumentWithOptionalAi(textContent, {
      apiKeyOverride: params.geminiApiKey,
      defaultCurrencyCode: params.defaultCurrencyCode,
      attachment: params.attachment?.base64Data
        ? { mimeType: params.attachment.mimeType, base64Data: params.attachment.base64Data }
        : undefined,
    });
    const combinedSignals = [
      textContent,
      draft.vendorOrPartyName ?? "",
      draft.taxId ?? "",
      draft.currencyCode,
    ].join("\n");
    const companyMatch = evaluateCompanyMatch({
      text: combinedSignals,
      companies: params.companies,
      activeOrganizationId: params.activeOrganizationId,
      explicitCurrencyCode: draft.currencyCode,
    });

    return {
      kind: "DOCUMENT_DRAFT",
      fileName,
      totalRows: 1,
      validRows: Number(draft.grandTotal) > 0 ? 1 : 0,
      duplicateRows: 0,
      invalidRows: Number(draft.grandTotal) > 0 ? 0 : 1,
      detectedColumns: [
        "documentType",
        "vendorOrPartyName",
        "taxId",
        "documentNumber",
        "documentDate",
        "currencyCode",
        "subtotal",
        "taxTotal",
        "grandTotal",
      ],
      errors:
        Number(draft.grandTotal) > 0
          ? []
          : [{ rowNumber: 1, message: "Could not detect a positive grand total; please verify fields." }],
      sampleRows: [
        {
          documentType: draft.documentType,
          party: draft.vendorOrPartyName ?? "Unidentified",
          taxId: draft.taxId ?? "—",
          docNo: draft.documentNumber ?? "—",
          date: draft.documentDate ?? "—",
          currency: draft.currencyCode,
          subtotal: draft.subtotal,
          tax: draft.taxTotal,
          grandTotal: draft.grandTotal,
        },
      ],
      companyMatch,
      documentDraft: draft,
    };
  }

  // Tally XML
  if (
    lowerName.endsWith(".xml") ||
    mime.includes("xml") ||
    textContent.startsWith("<ENVELOPE") ||
    textContent.includes("<TALLYMESSAGE")
  ) {
    const bundle = parseTallyBundle(textContent);
    const errors: Array<{ rowNumber: number; message: string }> = [];
    bundle.vouchers.forEach((v, idx) => {
      const dr = sumMoney(v.entries.filter((e) => e.isDebit).map((e) => e.amount));
      const cr = sumMoney(v.entries.filter((e) => !e.isDebit).map((e) => e.amount));
      if (!isEqualMoney(dr, cr)) {
        errors.push({
          rowNumber: idx + 1,
          message: `Unbalanced voucher ${v.referenceNumber ?? idx + 1}: Dr ${dr.toFixed(2)} !== Cr ${cr.toFixed(2)}`,
        });
      }
    });
    const companyMatch = evaluateCompanyMatch({
      text: textContent.slice(0, 8000),
      companies: params.companies,
      activeOrganizationId: params.activeOrganizationId,
    });
    return {
      kind: "TALLY_XML",
      fileName,
      totalRows: bundle.vouchers.length,
      validRows: Math.max(0, bundle.vouchers.length - errors.length),
      duplicateRows: 0,
      invalidRows: errors.length,
      detectedColumns: ["voucherType", "postingDate", "referenceNumber", "entriesCount", "narration"],
      errors,
      sampleRows: bundle.vouchers.slice(0, 10).map((v) => ({
        voucherType: v.voucherType,
        postingDate: v.postingDate,
        referenceNumber: v.referenceNumber ?? "—",
        entriesCount: v.entries.length,
        narration: v.narration ?? "—",
      })),
      companyMatch,
      rawTextForCommit: textContent,
    };
  }

  // JSON
  if (lowerName.endsWith(".json") || mime.includes("json") || textContent.startsWith("{") || textContent.startsWith("[")) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(textContent);
    } catch {
      // fall through to document parser
    }
    if (parsed !== null) {
      const isTallyJson =
        (typeof parsed === "object" && !Array.isArray(parsed) && "vouchers" in (parsed as Record<string, unknown>)) ||
        (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === "object" && parsed[0] !== null && "entries" in (parsed[0] as Record<string, unknown>));

      if (isTallyJson) {
        const bundle = parseTallyBundle(textContent);
        const errors: Array<{ rowNumber: number; message: string }> = [];
        bundle.vouchers.forEach((v, idx) => {
          const dr = sumMoney(v.entries.filter((e) => e.isDebit).map((e) => e.amount));
          const cr = sumMoney(v.entries.filter((e) => !e.isDebit).map((e) => e.amount));
          if (!isEqualMoney(dr, cr)) {
            errors.push({
              rowNumber: idx + 1,
              message: `Unbalanced voucher ${v.referenceNumber ?? idx + 1}: Dr ${dr.toFixed(2)} !== Cr ${cr.toFixed(2)}`,
            });
          }
        });
        const companyMatch = evaluateCompanyMatch({
          text: textContent.slice(0, 8000),
          companies: params.companies,
          activeOrganizationId: params.activeOrganizationId,
        });
        return {
          kind: "TALLY_JSON",
          fileName,
          totalRows: bundle.vouchers.length,
          validRows: Math.max(0, bundle.vouchers.length - errors.length),
          duplicateRows: 0,
          invalidRows: errors.length,
          detectedColumns: ["voucherType", "postingDate", "referenceNumber", "entriesCount"],
          errors,
          sampleRows: bundle.vouchers.slice(0, 10).map((v) => ({
            voucherType: v.voucherType,
            postingDate: v.postingDate,
            referenceNumber: v.referenceNumber ?? "—",
            entriesCount: v.entries.length,
          })),
          companyMatch,
          rawTextForCommit: textContent,
        };
      }

      const rows = Array.isArray(parsed)
        ? (parsed as Array<Record<string, unknown>>)
        : [parsed as Record<string, unknown>];
      const cols = rows[0] ? Object.keys(rows[0]) : [];
      const companyMatch = evaluateCompanyMatch({
        text: textContent.slice(0, 8000),
        companies: params.companies,
        activeOrganizationId: params.activeOrganizationId,
      });
      return {
        kind: "GENERIC_JSON",
        fileName,
        totalRows: rows.length,
        validRows: rows.length,
        duplicateRows: 0,
        invalidRows: 0,
        detectedColumns: cols,
        errors: [],
        sampleRows: rows.slice(0, 10),
        companyMatch,
        rawTextForCommit: textContent,
      };
    }
  }

  // CSV detection (Zoho Parties CSV vs Bank Statement CSV vs Generic CSV)
  const looksCsv =
    lowerName.endsWith(".csv") ||
    mime.includes("csv") ||
    (textContent.includes(",") && textContent.split(/\r?\n/).length >= 2);

  if (looksCsv) {
    const csvParsed = Papa.parse<Record<string, string>>(textContent, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
    });
    const headers = csvParsed.meta.fields ?? [];
    const lowerHeaders = headers.map((h) => h.toLowerCase());
    const companyMatch = evaluateCompanyMatch({
      text: textContent.slice(0, 8000),
      companies: params.companies,
      activeOrganizationId: params.activeOrganizationId,
    });

    const isBankCsv =
      lowerHeaders.some((h) => h.includes("date") || h.includes("txn")) &&
      (lowerHeaders.some((h) => h.includes("debit") || h.includes("withdrawal")) ||
        lowerHeaders.some((h) => h.includes("credit") || h.includes("deposit")) ||
        lowerHeaders.some((h) => h.includes("balance")));

    const isZohoContacts =
      lowerHeaders.some((h) => h === "name" || h === "contact name" || h === "display name") &&
      (lowerHeaders.some((h) => h.includes("type") || h.includes("gstin") || h.includes("tax") || h.includes("email") || h.includes("code")));

    if (isBankCsv) {
      return {
        kind: "BANK_STATEMENT_CSV",
        fileName,
        totalRows: csvParsed.data.length,
        validRows: csvParsed.data.length,
        duplicateRows: 0,
        invalidRows: csvParsed.errors.length,
        detectedColumns: headers,
        errors: csvParsed.errors.map((e) => ({
          rowNumber: (e.row ?? 0) + 1,
          message: e.message,
        })),
        sampleRows: csvParsed.data.slice(0, 10),
        companyMatch,
        rawTextForCommit: textContent,
      };
    }

    if (isZohoContacts) {
      const zohoRows = parseZohoPartiesCsv(textContent);
      const seenCodes = new Set<string>();
      let duplicateRows = 0;
      for (const r of zohoRows) {
        const key = r.code.toLowerCase();
        if (seenCodes.has(key)) duplicateRows++;
        seenCodes.add(key);
      }
      return {
        kind: "ZOHO_PARTIES_CSV",
        fileName,
        totalRows: zohoRows.length,
        validRows: zohoRows.length - duplicateRows,
        duplicateRows,
        invalidRows: 0,
        detectedColumns: ["code", "name", "partyType", "email", "taxId", "currencyCode"],
        errors: [],
        sampleRows: zohoRows.slice(0, 10) as unknown as Array<Record<string, unknown>>,
        companyMatch,
        rawTextForCommit: textContent,
      };
    }

    return {
      kind: "GENERIC_CSV",
      fileName,
      totalRows: csvParsed.data.length,
      validRows: csvParsed.data.length,
      duplicateRows: 0,
      invalidRows: csvParsed.errors.length,
      detectedColumns: headers,
      errors: csvParsed.errors.map((e) => ({
        rowNumber: (e.row ?? 0) + 1,
        message: e.message,
      })),
      sampleRows: csvParsed.data.slice(0, 10),
      companyMatch,
      rawTextForCommit: textContent,
    };
  }

  // Fallback: invoice / bill / receipt text parser
  const draft = await parseDocumentWithOptionalAi(textContent, {
    apiKeyOverride: params.geminiApiKey,
    defaultCurrencyCode: params.defaultCurrencyCode,
  });
  const companyMatch = evaluateCompanyMatch({
    text: textContent,
    companies: params.companies,
    activeOrganizationId: params.activeOrganizationId,
    explicitCurrencyCode: draft.currencyCode,
  });

  return {
    kind: "DOCUMENT_DRAFT",
    fileName,
    totalRows: 1,
    validRows: Number(draft.grandTotal) > 0 ? 1 : 0,
    duplicateRows: 0,
    invalidRows: Number(draft.grandTotal) > 0 ? 0 : 1,
    detectedColumns: [
      "documentType",
      "vendorOrPartyName",
      "taxId",
      "documentNumber",
      "documentDate",
      "currencyCode",
      "subtotal",
      "taxTotal",
      "grandTotal",
    ],
    errors: [],
    sampleRows: [
      {
        documentType: draft.documentType,
        party: draft.vendorOrPartyName ?? "Unidentified",
        taxId: draft.taxId ?? "—",
        docNo: draft.documentNumber ?? "—",
        date: draft.documentDate ?? "—",
        currency: draft.currencyCode,
        subtotal: draft.subtotal,
        tax: draft.taxTotal,
        grandTotal: draft.grandTotal,
      },
    ],
    companyMatch,
    documentDraft: draft,
  };
}
