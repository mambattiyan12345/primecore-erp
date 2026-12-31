import crypto from "node:crypto";
import type { ItemType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, isEqualMoney, mulMoney, round4, roundMoney, roundRate, sumMoney, toDbDecimal } from "@/lib/decimal";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { createAndPostSalesInvoice, type SalesSupplyTypeInput } from "@/lib/erp/o2c-service";
import { createAndPostVendorBill } from "@/lib/erp/p2p-service";
import { validateGstin } from "@/lib/tax/india-gst";
import { normalizeZohoPartyInput, type ZohoPartyCsvRow } from "@/lib/importers/zoho-csv";
import {
  ZOHO_BOOKS_PROVIDER,
  ZohoOAuthError,
  assertAllowedZohoApiUrl,
  refreshZohoAccessToken,
  resolveZohoEndpoints,
  type ZohoDataCenter,
} from "@/lib/integrations/zoho-oauth";

export const ZOHO_SOURCE_KEY = "ZOHO_BOOKS" as const;
export const MAX_ZOHO_DETAIL_FETCHES_PER_PULL = 50;
const SAFE_ZOHO_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SKIP_ZOHO_STATUSES = new Set(["draft", "void", "pending_approval", "rejected"]);

export type ZohoSyncEntityKind =
  | "chartofaccounts"
  | "contacts"
  | "items"
  | "invoices"
  | "bills"
  | "journals";

export const ALL_ZOHO_SYNC_ENTITIES: ZohoSyncEntityKind[] = [
  "chartofaccounts",
  "contacts",
  "items",
  "invoices",
  "bills",
  "journals",
];

export interface ZohoPulledAccount {
  externalId: string;
  accountCode?: string;
  name: string;
  accountType: string;
}

export interface ZohoPulledItem {
  externalId: string;
  sku: string;
  name: string;
  itemType: ItemType;
  hsnSacCode?: string;
  sellingPrice: string;
  standardCost: string;
  unitCode?: string;
}

export interface ZohoPulledDocumentLine {
  itemCode?: string;
  description: string;
  hsnSacCode?: string;
  quantity: string;
  unitPrice: string;
  taxRatePct: string;
  cessRatePct?: string;
}

export interface ZohoPulledInvoice {
  externalId: string;
  invoiceNumber: string;
  date: string;
  dueDate?: string;
  customerExternalId?: string;
  customerName: string;
  currencyCode: string;
  exchangeRate: string;
  placeOfSupply?: string;
  isReverseCharge?: boolean;
  isInclusiveTax?: boolean;
  gstTreatment?: string;
  expectedTotal?: string;
  lines: ZohoPulledDocumentLine[];
}

export interface ZohoPulledBill {
  externalId: string;
  billNumber: string;
  date: string;
  dueDate?: string;
  vendorExternalId?: string;
  vendorName: string;
  currencyCode: string;
  exchangeRate: string;
  isReverseCharge?: boolean;
  isItcBlocked17_5?: boolean;
  isInclusiveTax?: boolean;
  expectedTotal?: string;
  lines: ZohoPulledDocumentLine[];
}

export interface ZohoPulledJournal {
  externalId: string;
  journalNumber: string;
  date: string;
  currencyCode: string;
  exchangeRate: string;
  notes?: string;
  lines: Array<{
    accountExternalId?: string;
    accountName: string;
    debitAmount: string;
    creditAmount: string;
    description?: string;
  }>;
}

export interface ZohoPulledDataset {
  accounts: ZohoPulledAccount[];
  parties: ZohoPartyCsvRow[];
  items: ZohoPulledItem[];
  invoices: ZohoPulledInvoice[];
  bills: ZohoPulledBill[];
  journals: ZohoPulledJournal[];
  hasMoreDetails?: boolean;
}

export interface ZohoBackoffOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function parseRetryAfterMs(headerVal: string | null, fallbackMs: number, maxMs: number): number {
  if (!headerVal) return Math.min(fallbackMs, maxMs);
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), maxMs);
  }
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), maxMs);
  }
  return Math.min(fallbackMs, maxMs);
}

/**
 * Calls an allowlisted Zoho Books HTTPS REST endpoint with HTTP 429 & transient 5xx
 * exponential backoff retries, redirect blocking, and per-request timeouts.
 */
export async function zohoFetchWithBackoff<T = Record<string, unknown>>(
  url: string,
  accessToken: string,
  options: ZohoBackoffOptions = {}
): Promise<T> {
  assertAllowedZohoApiUrl(url);

  const maxRetries = options.maxRetries ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 10_000;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn = options.sleepFn ?? defaultSleep;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "GET",
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
          Accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (netErr) {
      if (attempt === maxRetries) {
        throw new ZohoOAuthError(
          `Zoho Books network request timed out or failed after ${maxRetries + 1} attempts.`,
          504,
          "network_timeout"
        );
      }
      lastError = netErr instanceof Error ? netErr : new Error("Network failure");
      await sleepFn(Math.min(baseDelayMs * Math.pow(2, attempt), maxDelayMs));
      continue;
    }

    if (res.ok) {
      return (await res.json()) as T;
    }

    const isRetryable =
      res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
    const errPayload = (await res.json().catch(() => ({}))) as { message?: string };
    const message = errPayload.message || `Zoho API HTTP ${res.status}`;

    if (!isRetryable || attempt === maxRetries) {
      throw new ZohoOAuthError(
        res.status === 429
          ? `Zoho API rate limit exceeded after ${maxRetries + 1} attempts (${message}). Try again shortly.`
          : `Zoho Books request failed: ${message}`,
        res.status === 429 ? 429 : res.status >= 400 && res.status < 500 ? res.status : 502,
        res.status === 429 ? "rate_limited" : "api_error"
      );
    }

    const expDelay = baseDelayMs * Math.pow(2, attempt);
    const delayMs = parseRetryAfterMs(res.headers.get("retry-after"), expDelay, maxDelayMs);
    lastError = new Error(message);
    await sleepFn(delayMs);
  }

  throw lastError ?? new ZohoOAuthError("Zoho Books API request failed", 502);
}

interface ZohoPageContext {
  page?: number;
  per_page?: number;
  has_more_page?: boolean;
}

/**
 * Fetches all pages of a Zoho Books v3 list endpoint cleanly, capped at `maxPages`
 * to stay comfortably within Vercel Serverless function execution limits.
 */
export async function fetchZohoPaginatedList<T = Record<string, unknown>>(params: {
  apiBase: string;
  endpointPath: string;
  collectionKey: string;
  accessToken: string;
  zohoOrgId: string;
  extraQuery?: Record<string, string>;
  maxPages?: number;
  backoff?: ZohoBackoffOptions;
}): Promise<T[]> {
  const maxPages = params.maxPages ?? 10;
  const rows: T[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const url = new URL(`${params.apiBase}/books/v3/${params.endpointPath}`);
    url.searchParams.set("organization_id", params.zohoOrgId);
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", "200");
    if (params.extraQuery) {
      for (const [k, v] of Object.entries(params.extraQuery)) {
        if (v) url.searchParams.set(k, v);
      }
    }

    const json = await zohoFetchWithBackoff<Record<string, unknown>>(
      url.toString(),
      params.accessToken,
      params.backoff
    );
    const pageRows = Array.isArray(json[params.collectionKey])
      ? (json[params.collectionKey] as T[])
      : [];
    rows.push(...pageRows);

    const ctx = (json.page_context ?? {}) as ZohoPageContext;
    if (!ctx.has_more_page || pageRows.length === 0) break;
  }

  return rows;
}

function mapZohoItemType(rawType?: string): ItemType {
  const upper = (rawType ?? "").toUpperCase();
  if (upper.includes("SERVICE")) return "SERVICE";
  if (upper.includes("RAW")) return "RAW_MATERIAL";
  return "FINISHED_GOOD";
}

function safeNonNegativeDecimalString(val: unknown, fallback = "0.0000"): string {
  if (val === null || val === undefined || String(val).trim() === "") return fallback;
  try {
    const num = d(String(val));
    if (!num.isFinite() || num.lt(0)) return fallback;
    return num.toFixed(4);
  } catch {
    return fallback;
  }
}

/**
 * Extracts explicit positive exchange rate from Zoho payload.
 * CRITICAL (AS 11 / Ind AS 21): NEVER defaults a missing foreign-currency exchange_rate to "1";
 * returns "1.0000" ONLY when currency matches orgBaseCurrency, otherwise returns "0.0000"
 * so fail-closed validation rejects missing FX rates in both dry-run and commit.
 */
function resolvePulledExchangeRate(
  rawRate: unknown,
  currencyCode: string,
  orgBaseCurrency: string
): string {
  if (currencyCode === orgBaseCurrency) {
    if (rawRate === null || rawRate === undefined || String(rawRate).trim() === "") {
      return "1.0000";
    }
    try {
      const n = d(String(rawRate));
      return n.isFinite() && n.gt(0) ? n.toFixed(4) : "1.0000";
    } catch {
      return "1.0000";
    }
  }
  if (rawRate === null || rawRate === undefined || String(rawRate).trim() === "") {
    return "0.0000";
  }
  try {
    const n = d(String(rawRate));
    return n.isFinite() && n.gt(0) ? n.toFixed(4) : "0.0000";
  } catch {
    return "0.0000";
  }
}

function normalizeZohoDocumentLine(
  l: Record<string, unknown>,
  isInclusiveTax: boolean
): ZohoPulledDocumentLine {
  const qty = d(safeNonNegativeDecimalString(l.quantity, "1"));
  const rawRate = d(safeNonNegativeDecimalString(l.rate, "0"));
  const taxPct = d(safeNonNegativeDecimalString(l.tax_percentage, "0"));
  const cessPct = d(safeNonNegativeDecimalString(l.cess_percentage, "0"));

  // Apply line discount cleanly if Zoho provided discount_amount
  let effectiveUnit = rawRate;
  if (l.discount_amount !== undefined && l.discount_amount !== null && qty.gt(0)) {
    const discAmt = d(safeNonNegativeDecimalString(l.discount_amount, "0"));
    if (discAmt.gt(0)) {
      const netLine = rawRate.times(qty).minus(discAmt);
      effectiveUnit = netLine.gt(0) ? divMoney(netLine, qty, 4) : d(0);
    }
  }

  // Back out tax when Zoho document is marked tax-inclusive so GST is never double-charged
  if (isInclusiveTax && taxPct.plus(cessPct).gt(0)) {
    const divisor = d(1).plus(divMoney(taxPct.plus(cessPct), 100, 6));
    effectiveUnit = divMoney(effectiveUnit, divisor, 4);
  }

  return {
    itemCode: l.sku ? String(l.sku) : undefined,
    description: String(l.name ?? l.description ?? "Imported Line Item"),
    hsnSacCode: l.hsn_or_sac ? String(l.hsn_or_sac) : undefined,
    quantity: qty.toFixed(4),
    unitPrice: effectiveUnit.toFixed(4),
    taxRatePct: taxPct.toFixed(4),
    cessRatePct: cessPct.gt(0) ? cessPct.toFixed(4) : undefined,
  };
}

function mapZohoGstTreatmentToSupplyType(treatment?: string): SalesSupplyTypeInput | undefined {
  const t = (treatment ?? "").toLowerCase();
  if (t.includes("overseas") || t.includes("export")) return "EXPWP";
  if (t.includes("sez")) return "SEZWP";
  if (t.includes("consumer") || t.includes("unregistered")) return "B2C";
  return undefined;
}

/**
 * Pulls selected entities page-by-page from Zoho Books v3 API and normalizes them
 * into PrimeCore's canonical import dataset.
 * - Pre-skips detail HTTP fetches for any externalId already present in `skipExternalIds`
 * - Caps detail fetches per invocation at `maxDetailFetches` to guarantee Vercel serverless safety
 * - Skips draft, void, and pending_approval documents across invoices, bills, AND journals
 */
export async function pullZohoBooksDataset(params: {
  accessToken: string;
  dataCenter: ZohoDataCenter;
  zohoOrgId: string;
  orgBaseCurrency?: string;
  entities: ZohoSyncEntityKind[];
  fromDate?: string;
  toDate?: string;
  skipExternalIds?: Set<string>;
  maxDetailFetches?: number;
  backoff?: ZohoBackoffOptions;
}): Promise<ZohoPulledDataset> {
  if (!SAFE_ZOHO_ID_RE.test(params.zohoOrgId)) {
    throw new ZohoOAuthError("Invalid Zoho organization ID format.", 400, "invalid_org_id");
  }
  const endpoints = resolveZohoEndpoints(params.dataCenter);
  const selected = new Set(params.entities.length > 0 ? params.entities : ALL_ZOHO_SYNC_ENTITIES);
  const orgBaseCurrency = (params.orgBaseCurrency ?? "INR").toUpperCase();
  const skipIds = params.skipExternalIds ?? new Set<string>();
  const maxDetailFetches = params.maxDetailFetches ?? MAX_ZOHO_DETAIL_FETCHES_PER_PULL;
  let detailFetchesUsed = 0;
  let hasMoreDetails = false;

  const dateFilter: Record<string, string> = {};
  if (params.fromDate) dateFilter.date_start = params.fromDate;
  if (params.toDate) dateFilter.date_end = params.toDate;

  const dataset: ZohoPulledDataset = {
    accounts: [],
    parties: [],
    items: [],
    invoices: [],
    bills: [],
    journals: [],
    hasMoreDetails: false,
  };

  if (selected.has("chartofaccounts")) {
    const rawAccounts = await fetchZohoPaginatedList<Record<string, unknown>>({
      apiBase: endpoints.apiBase,
      endpointPath: "chartofaccounts",
      collectionKey: "chartofaccounts",
      accessToken: params.accessToken,
      zohoOrgId: params.zohoOrgId,
      backoff: params.backoff,
    });
    dataset.accounts = rawAccounts
      .filter((a) => a.account_id && a.account_name)
      .map((a) => ({
        externalId: String(a.account_id),
        accountCode: a.account_code ? String(a.account_code).trim() : undefined,
        name: String(a.account_name).trim(),
        accountType: String(a.account_type ?? "other_current_asset").trim(),
      }));
  }

  if (selected.has("contacts")) {
    const rawContacts = await fetchZohoPaginatedList<Record<string, unknown>>({
      apiBase: endpoints.apiBase,
      endpointPath: "contacts",
      collectionKey: "contacts",
      accessToken: params.accessToken,
      zohoOrgId: params.zohoOrgId,
      backoff: params.backoff,
    });
    dataset.parties = rawContacts
      .map((c, idx) =>
        normalizeZohoPartyInput(
          {
            externalId: c.contact_id ? String(c.contact_id) : undefined,
            code: c.contact_id ? `ZHO-${String(c.contact_id).slice(-10)}` : undefined,
            name: String(c.contact_name ?? c.company_name ?? ""),
            type: String(c.contact_type ?? "customer"),
            email: c.email ? String(c.email) : undefined,
            taxId: c.gst_no ? String(c.gst_no) : c.tax_id ? String(c.tax_id) : undefined,
            currencyCode: c.currency_code ? String(c.currency_code) : orgBaseCurrency,
          },
          idx + 1
        )
      )
      .filter((p): p is ZohoPartyCsvRow => Boolean(p && p.externalId));
  }

  if (selected.has("items")) {
    const rawItems = await fetchZohoPaginatedList<Record<string, unknown>>({
      apiBase: endpoints.apiBase,
      endpointPath: "items",
      collectionKey: "items",
      accessToken: params.accessToken,
      zohoOrgId: params.zohoOrgId,
      backoff: params.backoff,
    });
    dataset.items = rawItems
      .filter((it) => it.item_id && it.name)
      .map((it) => ({
        externalId: String(it.item_id),
        sku: String(it.sku || `ZHO-ITM-${String(it.item_id).slice(-8)}`).trim(),
        name: String(it.name).trim(),
        itemType: mapZohoItemType(String(it.product_type ?? it.item_type ?? "goods")),
        hsnSacCode: it.hsn_or_sac ? String(it.hsn_or_sac).trim() : undefined,
        sellingPrice: safeNonNegativeDecimalString(it.rate, "0.0000"),
        standardCost: safeNonNegativeDecimalString(it.purchase_rate ?? it.rate, "0.0000"),
        unitCode: it.unit ? String(it.unit).trim().toUpperCase().slice(0, 12) : "NOS",
      }));
  }

  if (selected.has("invoices")) {
    const rawInvoices = await fetchZohoPaginatedList<Record<string, unknown>>({
      apiBase: endpoints.apiBase,
      endpointPath: "invoices",
      collectionKey: "invoices",
      accessToken: params.accessToken,
      zohoOrgId: params.zohoOrgId,
      extraQuery: dateFilter,
      backoff: params.backoff,
    });
    for (const inv of rawInvoices) {
      const invId = inv.invoice_id ? String(inv.invoice_id) : "";
      if (!invId || !SAFE_ZOHO_ID_RE.test(invId)) continue;
      if (SKIP_ZOHO_STATUSES.has(String(inv.status ?? "").toLowerCase())) continue;

      const currencyCode = String(inv.currency_code ?? orgBaseCurrency).toUpperCase();
      let detailObj: Record<string, unknown> = inv;
      let rawLines = Array.isArray(inv.line_items)
        ? (inv.line_items as Array<Record<string, unknown>>)
        : null;

      if ((!rawLines || rawLines.length === 0) && !skipIds.has(`INV:${invId}`)) {
        if (detailFetchesUsed >= maxDetailFetches) {
          hasMoreDetails = true;
          break;
        }
        detailFetchesUsed++;
        const detailUrl = `${endpoints.apiBase}/books/v3/invoices/${encodeURIComponent(
          invId
        )}?organization_id=${encodeURIComponent(params.zohoOrgId)}`;
        const detail = await zohoFetchWithBackoff<{ invoice?: Record<string, unknown> }>(
          detailUrl,
          params.accessToken,
          params.backoff
        );
        if (detail.invoice) detailObj = detail.invoice;
        rawLines = Array.isArray(detailObj.line_items)
          ? (detailObj.line_items as Array<Record<string, unknown>>)
          : [];
      }

      const isInclusiveTax = Boolean(detailObj.is_inclusive_tax);
      dataset.invoices.push({
        externalId: invId,
        invoiceNumber: String(detailObj.invoice_number ?? invId),
        date: String(detailObj.date ?? new Date().toISOString().slice(0, 10)).slice(0, 10),
        dueDate: detailObj.due_date ? String(detailObj.due_date).slice(0, 10) : undefined,
        customerExternalId: detailObj.customer_id ? String(detailObj.customer_id) : undefined,
        customerName: String(detailObj.customer_name ?? "Zoho Customer"),
        currencyCode,
        exchangeRate: resolvePulledExchangeRate(detailObj.exchange_rate, currencyCode, orgBaseCurrency),
        placeOfSupply: detailObj.place_of_supply
          ? String(detailObj.place_of_supply)
          : detailObj.place_of_contact
            ? String(detailObj.place_of_contact)
            : undefined,
        isReverseCharge: Boolean(detailObj.is_reverse_charge_applied),
        isInclusiveTax,
        gstTreatment: detailObj.gst_treatment ? String(detailObj.gst_treatment) : undefined,
        expectedTotal:
          detailObj.total !== undefined
            ? safeNonNegativeDecimalString(detailObj.total, "0.0000")
            : undefined,
        lines: (rawLines ?? []).map((l) => normalizeZohoDocumentLine(l, isInclusiveTax)),
      });
    }
  }

  if (selected.has("bills")) {
    const rawBills = await fetchZohoPaginatedList<Record<string, unknown>>({
      apiBase: endpoints.apiBase,
      endpointPath: "bills",
      collectionKey: "bills",
      accessToken: params.accessToken,
      zohoOrgId: params.zohoOrgId,
      extraQuery: dateFilter,
      backoff: params.backoff,
    });
    for (const bill of rawBills) {
      const billId = bill.bill_id ? String(bill.bill_id) : "";
      if (!billId || !SAFE_ZOHO_ID_RE.test(billId)) continue;
      if (SKIP_ZOHO_STATUSES.has(String(bill.status ?? "").toLowerCase())) continue;

      const currencyCode = String(bill.currency_code ?? orgBaseCurrency).toUpperCase();
      let detailObj: Record<string, unknown> = bill;
      let rawLines = Array.isArray(bill.line_items)
        ? (bill.line_items as Array<Record<string, unknown>>)
        : null;

      if ((!rawLines || rawLines.length === 0) && !skipIds.has(`BILL:${billId}`)) {
        if (detailFetchesUsed >= maxDetailFetches) {
          hasMoreDetails = true;
          break;
        }
        detailFetchesUsed++;
        const detailUrl = `${endpoints.apiBase}/books/v3/bills/${encodeURIComponent(
          billId
        )}?organization_id=${encodeURIComponent(params.zohoOrgId)}`;
        const detail = await zohoFetchWithBackoff<{ bill?: Record<string, unknown> }>(
          detailUrl,
          params.accessToken,
          params.backoff
        );
        if (detail.bill) detailObj = detail.bill;
        rawLines = Array.isArray(detailObj.line_items)
          ? (detailObj.line_items as Array<Record<string, unknown>>)
          : [];
      }

      const isInclusiveTax = Boolean(detailObj.is_inclusive_tax);
      const itcElig = String(detailObj.itc_eligibility ?? "").toLowerCase();
      dataset.bills.push({
        externalId: billId,
        billNumber: String(detailObj.bill_number ?? billId),
        date: String(detailObj.date ?? new Date().toISOString().slice(0, 10)).slice(0, 10),
        dueDate: detailObj.due_date ? String(detailObj.due_date).slice(0, 10) : undefined,
        vendorExternalId: detailObj.vendor_id ? String(detailObj.vendor_id) : undefined,
        vendorName: String(detailObj.vendor_name ?? "Zoho Vendor"),
        currencyCode,
        exchangeRate: resolvePulledExchangeRate(detailObj.exchange_rate, currencyCode, orgBaseCurrency),
        isReverseCharge: Boolean(detailObj.is_reverse_charge_applied),
        isItcBlocked17_5: itcElig.includes("ineligible") || itcElig.includes("blocked"),
        isInclusiveTax,
        expectedTotal:
          detailObj.total !== undefined
            ? safeNonNegativeDecimalString(detailObj.total, "0.0000")
            : undefined,
        lines: (rawLines ?? []).map((l) => normalizeZohoDocumentLine(l, isInclusiveTax)),
      });
    }
  }

  if (selected.has("journals")) {
    const rawJournals = await fetchZohoPaginatedList<Record<string, unknown>>({
      apiBase: endpoints.apiBase,
      endpointPath: "journals",
      collectionKey: "journals",
      accessToken: params.accessToken,
      zohoOrgId: params.zohoOrgId,
      extraQuery: dateFilter,
      backoff: params.backoff,
    });
    for (const j of rawJournals) {
      const jId = j.journal_id ? String(j.journal_id) : "";
      if (!jId || !SAFE_ZOHO_ID_RE.test(jId)) continue;
      if (SKIP_ZOHO_STATUSES.has(String(j.status ?? "").toLowerCase())) continue;

      const currencyCode = String(j.currency_code ?? orgBaseCurrency).toUpperCase();
      let detailObj: Record<string, unknown> = j;
      let rawLines = Array.isArray(j.line_items)
        ? (j.line_items as Array<Record<string, unknown>>)
        : null;

      if ((!rawLines || rawLines.length === 0) && !skipIds.has(`JRN:${jId}`)) {
        if (detailFetchesUsed >= maxDetailFetches) {
          hasMoreDetails = true;
          break;
        }
        detailFetchesUsed++;
        const detailUrl = `${endpoints.apiBase}/books/v3/journals/${encodeURIComponent(
          jId
        )}?organization_id=${encodeURIComponent(params.zohoOrgId)}`;
        const detail = await zohoFetchWithBackoff<{ journal?: Record<string, unknown> }>(
          detailUrl,
          params.accessToken,
          params.backoff
        );
        if (detail.journal) detailObj = detail.journal;
        rawLines = Array.isArray(detailObj.line_items)
          ? (detailObj.line_items as Array<Record<string, unknown>>)
          : [];
      }

      const parsedLines = (rawLines ?? [])
        .map((l) => {
          const side = String(l.debit_or_credit ?? "").toLowerCase();
          if (side !== "debit" && side !== "credit") return null;
          const amt = safeNonNegativeDecimalString(l.amount, "0.0000");
          if (d(amt).lte(0)) return null;
          return {
            accountExternalId: l.account_id ? String(l.account_id) : undefined,
            accountName: String(l.account_name ?? "Suspense Account"),
            debitAmount: side === "debit" ? amt : "0.0000",
            creditAmount: side === "credit" ? amt : "0.0000",
            description: l.description ? String(l.description) : undefined,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      dataset.journals.push({
        externalId: jId,
        journalNumber: String(detailObj.entry_number ?? jId),
        date: String(detailObj.journal_date ?? new Date().toISOString().slice(0, 10)).slice(0, 10),
        currencyCode,
        exchangeRate: resolvePulledExchangeRate(detailObj.exchange_rate, currencyCode, orgBaseCurrency),
        notes: detailObj.notes ? String(detailObj.notes) : undefined,
        lines: parsedLines,
      });
    }
  }

  dataset.hasMoreDetails = hasMoreDetails;
  return dataset;
}

/**
 * Maps Zoho Books account_type strings to EXACT `TALLY_28_GROUPS` codes in `chart-of-accounts.ts`.
 */
export function mapZohoAccountTypeToGroupCode(zohoType: string): {
  groupCode: string;
  isBankOrCash: boolean;
} {
  const t = zohoType.toLowerCase();
  if (t.includes("bank")) return { groupCode: "GRP-CA-BANK", isBankOrCash: true };
  if (t.includes("cash")) return { groupCode: "GRP-CA-CASH", isBankOrCash: true };
  if (t.includes("accounts_receivable")) return { groupCode: "GRP-CA-AR", isBankOrCash: false };
  if (t.includes("accounts_payable")) return { groupCode: "GRP-CL-AP", isBankOrCash: false };
  if (t.includes("fixed_asset")) return { groupCode: "GRP-FA", isBankOrCash: false };
  if (t.includes("stock") || t.includes("inventory")) return { groupCode: "GRP-STOCK", isBankOrCash: false };
  if (t.includes("equity")) return { groupCode: "GRP-CAP", isBankOrCash: false };
  if (t.includes("income") || t.includes("sales")) return { groupCode: "GRP-REV", isBankOrCash: false };
  if (t.includes("cost_of_goods")) return { groupCode: "GRP-PURCH", isBankOrCash: false };
  if (t.includes("tax")) return { groupCode: "GRP-CL-TAX", isBankOrCash: false };
  if (t.includes("expense")) return { groupCode: "GRP-IND-EXP", isBankOrCash: false };
  if (t.includes("liability")) return { groupCode: "GRP-CL", isBankOrCash: false };
  return { groupCode: "GRP-CA", isBankOrCash: false };
}

function computeContentHash(obj: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 24);
}

/**
 * Reconciles PrimeCore's computed line + tax grandTotal against Zoho's header `total`
 * when supplied so documents with unmapped header shipping, adjustments, or TDS/TCS
 * fail closed with a clear diagnostic rather than posting a divergent AR/AP balance.
 */
function verifyExpectedZohoTotal(params: {
  lines: ZohoPulledDocumentLine[];
  expectedTotal?: string;
  omitTaxFromTotal?: boolean;
}): string | null {
  if (!params.expectedTotal) return null;
  const expected = roundMoney(params.expectedTotal, 2);
  if (expected.lte(0)) return null;

  const computedLines = params.lines.map((l) => {
    const sub = roundMoney(mulMoney(l.quantity, l.unitPrice, 4), 2);
    if (params.omitTaxFromTotal) return sub;
    const rate = d(l.taxRatePct).plus(d(l.cessRatePct ?? "0"));
    const tax = roundMoney(mulMoney(sub, divMoney(rate, 100, 6), 4), 2);
    return roundMoney(sub.plus(tax), 2);
  });
  const computedTotal = roundMoney(sumMoney(computedLines), 2);
  if (computedTotal.minus(expected).abs().gt(d("0.05"))) {
    return `Computed line total (${computedTotal.toFixed(2)}) differs from Zoho document total (${expected.toFixed(2)}); check header shipping, discounts, or TDS/TCS adjustments.`;
  }
  return null;
}

export interface ZohoLiveImportPreview {
  dryRun: true;
  hasMoreDetails: boolean;
  counts: {
    accounts: { total: number; newCount: number; existingCount: number };
    parties: { total: number; newCount: number; existingCount: number };
    items: { total: number; newCount: number; existingCount: number };
    invoices: { total: number; newCount: number; skippedDuplicates: number };
    bills: { total: number; newCount: number; skippedDuplicates: number };
    journals: { total: number; newCount: number; skippedDuplicates: number };
  };
  totalRows: number;
  validNewRows: number;
  errors: Array<{ rowNumber: number; entityType: string; externalId: string; errorMessage: string }>;
}

/**
 * Validates (dryRun=true) or idempotently commits (dryRun=false) a pulled Zoho Books dataset.
 * - Enforces Organization.status === "ACTIVE" (423 Locked on SHUT/ARCHIVED)
 * - Enforces assertNotLocked (cached per date+moduleKey) on every invoice, bill, and journal
 * - Creates ImportJob upfront (`IN_PROGRESS`) and persists each GL ExternalRecordLink IMMEDIATELY
 *   after posting so a mid-batch crash/timeout never orphans posted entries or causes duplicate retries
 * - Finalizes ImportJob + IntegrationConnection + EditLog atomically in `$transaction`
 */
export async function dryRunOrCommitZohoDataset(params: {
  organizationId: string;
  actorId: string;
  dataset: ZohoPulledDataset;
  dryRun: boolean;
  label?: string;
}): Promise<
  ZohoLiveImportPreview | { dryRun: false; job: unknown; summary: Record<string, unknown>; hasMoreDetails: boolean }
> {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
    select: { id: true, status: true, baseCurrencyCode: true, activeTaxRegime: true },
  });

  // Security & lifecycle invariant: SHUT / ARCHIVED companies MUST return 423 Locked
  assertActiveOrganizationForMutation(org.status, "import data from Zoho Books");

  // Batch-load all existing ExternalRecordLink records for this dataset (zero N+1)
  const allExternalIds = [
    ...params.dataset.accounts.map((a) => `ACC:${a.externalId}`),
    ...params.dataset.parties.map((p) => `PTY:${p.externalId ?? p.code}`),
    ...params.dataset.items.map((i) => `ITM:${i.externalId}`),
    ...params.dataset.invoices.map((inv) => `INV:${inv.externalId}`),
    ...params.dataset.bills.map((b) => `BILL:${b.externalId}`),
    ...params.dataset.journals.map((j) => `JRN:${j.externalId}`),
  ];

  const existingLinks =
    allExternalIds.length > 0
      ? await prisma.externalRecordLink.findMany({
          where: {
            organizationId: params.organizationId,
            source: ZOHO_SOURCE_KEY,
            externalId: { in: allExternalIds },
          },
          select: { externalId: true, entityType: true, entityId: true, externalHash: true },
        })
      : [];
  const linkMap = new Map(existingLinks.map((l) => [l.externalId, l]));

  // Cache period/module lock checks per (date, moduleKey) to eliminate N+1 DB queries
  const lockCache = new Map<string, string | null>();
  async function checkLockedCached(dateStr: string, moduleKey: string, entityType: string): Promise<string | null> {
    const cacheKey = `${dateStr}:${moduleKey}:${entityType}`;
    if (lockCache.has(cacheKey)) return lockCache.get(cacheKey)!;
    try {
      await assertNotLocked({
        organizationId: params.organizationId,
        postingDate: new Date(`${dateStr}T00:00:00.000Z`),
        moduleKey,
        entityType,
      });
      lockCache.set(cacheKey, null);
      return null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${entityType} date is in a locked period`;
      lockCache.set(cacheKey, msg);
      return msg;
    }
  }

  const previewErrors: Array<{
    rowNumber: number;
    entityType: string;
    externalId: string;
    errorMessage: string;
  }> = [];

  let rowSeq = 0;

  // Validate contacts GSTIN Mod-36 in India GST orgs
  if (org.activeTaxRegime === "INDIA_GST") {
    for (const p of params.dataset.parties) {
      rowSeq++;
      if (linkMap.has(`PTY:${p.externalId ?? p.code}`)) continue;
      if (p.taxId && !validateGstin(p.taxId).valid) {
        previewErrors.push({
          rowNumber: rowSeq,
          entityType: "PARTY",
          externalId: p.externalId ?? p.code,
          errorMessage: `Contact "${p.name}" has invalid GSTIN "${p.taxId}" (failed Mod-36 checksum).`,
        });
      }
    }
  }

  for (const inv of params.dataset.invoices) {
    rowSeq++;
    if (linkMap.has(`INV:${inv.externalId}`)) continue;
    if (inv.lines.length === 0) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "SALES_INVOICE",
        externalId: inv.externalId,
        errorMessage: `Invoice ${inv.invoiceNumber} has no line items.`,
      });
      continue;
    }
    if (inv.currencyCode !== org.baseCurrencyCode && d(inv.exchangeRate).lte(0)) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "SALES_INVOICE",
        externalId: inv.externalId,
        errorMessage: `Invoice ${inv.invoiceNumber} (${inv.currencyCode}) missing positive exchangeRate (AS 11 / Ind AS 21).`,
      });
      continue;
    }
    const invTotalErr = verifyExpectedZohoTotal({
      lines: inv.lines,
      expectedTotal: inv.expectedTotal,
      omitTaxFromTotal: Boolean(inv.isReverseCharge),
    });
    if (invTotalErr) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "SALES_INVOICE",
        externalId: inv.externalId,
        errorMessage: `Invoice ${inv.invoiceNumber}: ${invTotalErr}`,
      });
      continue;
    }
    const lockErr = await checkLockedCached(inv.date, "SALES", "SalesInvoice");
    if (lockErr) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "SALES_INVOICE",
        externalId: inv.externalId,
        errorMessage: lockErr,
      });
    }
  }

  for (const bill of params.dataset.bills) {
    rowSeq++;
    if (linkMap.has(`BILL:${bill.externalId}`)) continue;
    if (bill.lines.length === 0) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "VENDOR_BILL",
        externalId: bill.externalId,
        errorMessage: `Bill ${bill.billNumber} has no line items.`,
      });
      continue;
    }
    if (bill.currencyCode !== org.baseCurrencyCode && d(bill.exchangeRate).lte(0)) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "VENDOR_BILL",
        externalId: bill.externalId,
        errorMessage: `Bill ${bill.billNumber} (${bill.currencyCode}) missing positive exchangeRate (AS 11 / Ind AS 21).`,
      });
      continue;
    }
    const billTotalErr = verifyExpectedZohoTotal({
      lines: bill.lines,
      expectedTotal: bill.expectedTotal,
      omitTaxFromTotal: Boolean(bill.isReverseCharge),
    });
    if (billTotalErr) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "VENDOR_BILL",
        externalId: bill.externalId,
        errorMessage: `Bill ${bill.billNumber}: ${billTotalErr}`,
      });
      continue;
    }
    const lockErr = await checkLockedCached(bill.date, "PURCHASES", "VendorBill");
    if (lockErr) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "VENDOR_BILL",
        externalId: bill.externalId,
        errorMessage: lockErr,
      });
    }
  }

  for (const j of params.dataset.journals) {
    rowSeq++;
    if (linkMap.has(`JRN:${j.externalId}`)) continue;
    if (j.currencyCode !== org.baseCurrencyCode && d(j.exchangeRate).lte(0)) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "VOUCHER",
        externalId: j.externalId,
        errorMessage: `Journal ${j.journalNumber} (${j.currencyCode}) missing positive exchangeRate (AS 11 / Ind AS 21).`,
      });
      continue;
    }
    const rate = j.currencyCode === org.baseCurrencyCode ? d(1) : roundRate(j.exchangeRate);
    const sumBaseDr = round4(sumMoney(j.lines.map((l) => mulMoney(l.debitAmount, rate, 4))));
    const sumBaseCr = round4(sumMoney(j.lines.map((l) => mulMoney(l.creditAmount, rate, 4))));
    if (j.lines.length < 2 || !isEqualMoney(sumBaseDr, sumBaseCr) || sumBaseDr.lte(0)) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "VOUCHER",
        externalId: j.externalId,
        errorMessage: `Unbalanced Zoho journal ${j.journalNumber}: base Dr ${sumBaseDr.toFixed(4)} !== base Cr ${sumBaseCr.toFixed(4)}`,
      });
      continue;
    }
    const lockErr = await checkLockedCached(j.date, "ACCOUNTING", "Voucher");
    if (lockErr) {
      previewErrors.push({
        rowNumber: rowSeq,
        entityType: "VOUCHER",
        externalId: j.externalId,
        errorMessage: lockErr,
      });
    }
  }

  const accExisting = params.dataset.accounts.filter((a) => linkMap.has(`ACC:${a.externalId}`)).length;
  const ptyExisting = params.dataset.parties.filter((p) => linkMap.has(`PTY:${p.externalId ?? p.code}`)).length;
  const itmExisting = params.dataset.items.filter((i) => linkMap.has(`ITM:${i.externalId}`)).length;
  const invSkipped = params.dataset.invoices.filter((i) => linkMap.has(`INV:${i.externalId}`)).length;
  const billSkipped = params.dataset.bills.filter((b) => linkMap.has(`BILL:${b.externalId}`)).length;
  const jrnSkipped = params.dataset.journals.filter((j) => linkMap.has(`JRN:${j.externalId}`)).length;

  const totalRows =
    params.dataset.accounts.length +
    params.dataset.parties.length +
    params.dataset.items.length +
    params.dataset.invoices.length +
    params.dataset.bills.length +
    params.dataset.journals.length;

  const totalNew =
    params.dataset.accounts.length -
    accExisting +
    (params.dataset.parties.length - ptyExisting) +
    (params.dataset.items.length - itmExisting) +
    (params.dataset.invoices.length - invSkipped) +
    (params.dataset.bills.length - billSkipped) +
    (params.dataset.journals.length - jrnSkipped);

  if (params.dryRun) {
    return {
      dryRun: true,
      hasMoreDetails: Boolean(params.dataset.hasMoreDetails),
      counts: {
        accounts: {
          total: params.dataset.accounts.length,
          newCount: params.dataset.accounts.length - accExisting,
          existingCount: accExisting,
        },
        parties: {
          total: params.dataset.parties.length,
          newCount: params.dataset.parties.length - ptyExisting,
          existingCount: ptyExisting,
        },
        items: {
          total: params.dataset.items.length,
          newCount: params.dataset.items.length - itmExisting,
          existingCount: itmExisting,
        },
        invoices: {
          total: params.dataset.invoices.length,
          newCount: params.dataset.invoices.length - invSkipped,
          skippedDuplicates: invSkipped,
        },
        bills: {
          total: params.dataset.bills.length,
          newCount: params.dataset.bills.length - billSkipped,
          skippedDuplicates: billSkipped,
        },
        journals: {
          total: params.dataset.journals.length,
          newCount: params.dataset.journals.length - jrnSkipped,
          skippedDuplicates: jrnSkipped,
        },
      },
      totalRows,
      validNewRows: Math.max(0, totalNew - previewErrors.length),
      errors: previewErrors,
    };
  }

  // COMMIT PATH
  const [groups, ledgers, existingParties, existingItems, uoms] = await Promise.all([
    prisma.accountGroup.findMany({
      where: { organizationId: params.organizationId },
      select: { id: true, code: true },
    }),
    prisma.ledgerAccount.findMany({
      where: { organizationId: params.organizationId },
      select: { id: true, code: true, name: true },
    }),
    prisma.party.findMany({
      where: { organizationId: params.organizationId },
      select: { id: true, code: true, name: true, partyType: true },
    }),
    prisma.item.findMany({
      where: { organizationId: params.organizationId },
      select: { id: true, sku: true, name: true },
    }),
    prisma.unitOfMeasure.findMany({
      where: { organizationId: params.organizationId },
      select: { id: true, code: true },
    }),
  ]);

  const groupByCode = new Map(groups.map((g) => [g.code, g.id]));
  const fallbackGroupId = groupByCode.get("GRP-CA") ?? groups[0]?.id;
  if (!fallbackGroupId) {
    throw new Error("Chart of Accounts is not initialized for this organization.");
  }

  // Create ImportJob upfront (`IN_PROGRESS`) so every immediately persisted ExternalRecordLink
  // references a valid ImportJob even if a serverless timeout aborts mid-batch!
  const initialJob = await prisma.importJob.create({
    data: {
      organizationId: params.organizationId,
      sourceType: "ZOHO_API",
      fileName: params.label ?? `Zoho Books Live Pull (${new Date().toISOString().slice(0, 10)})`,
      totalRows,
      importedRows: 0,
      failedRows: 0,
      status: "IN_PROGRESS",
      summaryJson: {} as Prisma.InputJsonValue,
    },
  });

  const ledgerByNameLower = new Map(ledgers.map((l) => [l.name.toLowerCase(), l]));
  const ledgerByCode = new Map(ledgers.map((l) => [l.code, l]));
  const partyByCode = new Map(existingParties.map((p) => [p.code, p]));
  const partyByNameLower = new Map(existingParties.map((p) => [p.name.toLowerCase(), p]));
  const itemBySku = new Map(existingItems.map((it) => [it.sku.toLowerCase(), it]));
  const uomByCode = new Map(uoms.map((u) => [u.code.toUpperCase(), u.id]));

  const createdLedgerIds: string[] = [];
  const createdPartyIds: string[] = [];
  const createdItemIds: string[] = [];
  const createdInvoiceIds: string[] = [];
  const createdBillIds: string[] = [];
  const createdVoucherIds: string[] = [];

  let importedRows = 0;
  let updatedMasters = 0;
  let skippedDuplicates = 0;
  const commitErrors: Array<{ rowNumber: number; errorMessage: string }> = [];
  let rowCursor = 0;

  async function persistLinkNow(
    externalId: string,
    entityType: string,
    entityId: string,
    externalHash: string
  ) {
    await prisma.externalRecordLink.upsert({
      where: {
        organizationId_source_externalId: {
          organizationId: params.organizationId,
          source: ZOHO_SOURCE_KEY,
          externalId,
        },
      },
      create: {
        organizationId: params.organizationId,
        source: ZOHO_SOURCE_KEY,
        externalId,
        entityType,
        entityId,
        externalHash,
        importJobId: initialJob.id,
      },
      update: {
        entityId,
        externalHash,
        importJobId: initialJob.id,
      },
    });
    linkMap.set(externalId, { externalId, entityType, entityId, externalHash });
  }

  try {
    // 1. Accounts (COA) — mapped to exact TALLY_28_GROUPS codes
    for (const acc of params.dataset.accounts) {
      rowCursor++;
      const extKey = `ACC:${acc.externalId}`;
      const hash = computeContentHash(acc);
      const existingLink = linkMap.get(extKey);
      if (existingLink) {
        if (existingLink.externalHash !== hash) {
          await prisma.ledgerAccount.updateMany({
            where: { id: existingLink.entityId, organizationId: params.organizationId },
            data: { name: acc.name },
          });
          await prisma.externalRecordLink.updateMany({
            where: {
              organizationId: params.organizationId,
              source: ZOHO_SOURCE_KEY,
              externalId: extKey,
            },
            data: { externalHash: hash },
          });
          updatedMasters++;
        } else {
          skippedDuplicates++;
        }
        continue;
      }
      try {
        const existingByName = ledgerByNameLower.get(acc.name.toLowerCase());
        if (existingByName) {
          await persistLinkNow(extKey, "LEDGER", existingByName.id, hash);
          skippedDuplicates++;
          continue;
        }

        const desiredCode =
          acc.accountCode && !ledgerByCode.has(acc.accountCode)
            ? acc.accountCode
            : `ZHO-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        const mapped = mapZohoAccountTypeToGroupCode(acc.accountType);
        const groupId = groupByCode.get(mapped.groupCode) ?? fallbackGroupId;
        const created = await prisma.ledgerAccount.create({
          data: {
            organizationId: params.organizationId,
            code: desiredCode,
            name: acc.name,
            groupId,
            isBankOrCash: mapped.isBankOrCash,
            currencyCode: org.baseCurrencyCode,
          },
          select: { id: true, code: true, name: true },
        });
        ledgerByNameLower.set(created.name.toLowerCase(), created);
        ledgerByCode.set(created.code, created);
        createdLedgerIds.push(created.id);
        await persistLinkNow(extKey, "LEDGER", created.id, hash);
        importedRows++;
      } catch (err) {
        commitErrors.push({
          rowNumber: rowCursor,
          errorMessage: `Account ${acc.name}: ${err instanceof Error ? err.message : "import failed"}`,
        });
      }
    }

    // 2. Contacts (Parties)
    for (const pty of params.dataset.parties) {
      rowCursor++;
      const extKey = `PTY:${pty.externalId ?? pty.code}`;
      const hash = computeContentHash(pty);
      const existingLink = linkMap.get(extKey);
      if (existingLink) {
        if (existingLink.externalHash !== hash) {
          await prisma.party.updateMany({
            where: { id: existingLink.entityId, organizationId: params.organizationId },
            data: {
              name: pty.name,
              email: pty.email ?? null,
              taxId: pty.taxId ?? null,
            },
          });
          await prisma.externalRecordLink.updateMany({
            where: {
              organizationId: params.organizationId,
              source: ZOHO_SOURCE_KEY,
              externalId: extKey,
            },
            data: { externalHash: hash },
          });
          updatedMasters++;
        } else {
          skippedDuplicates++;
        }
        continue;
      }
      try {
        if (org.activeTaxRegime === "INDIA_GST" && pty.taxId && !validateGstin(pty.taxId).valid) {
          throw new Error(`Invalid GSTIN "${pty.taxId}" (failed Mod-36 checksum).`);
        }
        const match = partyByCode.get(pty.code) ?? partyByNameLower.get(pty.name.toLowerCase());
        if (match) {
          await prisma.party.updateMany({
            where: { id: match.id, organizationId: params.organizationId },
            data: {
              email: pty.email ?? undefined,
              taxId: pty.taxId ?? undefined,
            },
          });
          await persistLinkNow(extKey, "PARTY", match.id, hash);
          updatedMasters++;
          continue;
        }

        const created = await prisma.party.create({
          data: {
            organizationId: params.organizationId,
            code: pty.code,
            name: pty.name,
            partyType: pty.partyType,
            email: pty.email ?? null,
            taxId: pty.taxId ?? null,
            currencyCode: pty.currencyCode ?? org.baseCurrencyCode,
          },
          select: { id: true, code: true, name: true, partyType: true },
        });
        partyByCode.set(created.code, created);
        partyByNameLower.set(created.name.toLowerCase(), created);
        createdPartyIds.push(created.id);
        await persistLinkNow(extKey, "PARTY", created.id, hash);
        importedRows++;
      } catch (err) {
        commitErrors.push({
          rowNumber: rowCursor,
          errorMessage: `Contact ${pty.name}: ${err instanceof Error ? err.message : "import failed"}`,
        });
      }
    }

    // 3. Items
    async function ensureUom(code: string): Promise<string> {
      const clean = (code || "NOS").toUpperCase().slice(0, 12);
      const existing = uomByCode.get(clean);
      if (existing) return existing;
      const created = await prisma.unitOfMeasure.upsert({
        where: { organizationId_code: { organizationId: params.organizationId, code: clean } },
        create: { organizationId: params.organizationId, code: clean, name: clean },
        update: {},
        select: { id: true },
      });
      uomByCode.set(clean, created.id);
      return created.id;
    }

    for (const it of params.dataset.items) {
      rowCursor++;
      const extKey = `ITM:${it.externalId}`;
      const hash = computeContentHash(it);
      const existingLink = linkMap.get(extKey);
      if (existingLink) {
        if (existingLink.externalHash !== hash) {
          await prisma.item.updateMany({
            where: { id: existingLink.entityId, organizationId: params.organizationId },
            data: {
              name: it.name,
              hsnSacCode: it.hsnSacCode ?? null,
              sellingPrice: toDbDecimal(it.sellingPrice),
              standardCost: toDbDecimal(it.standardCost),
            },
          });
          await prisma.externalRecordLink.updateMany({
            where: {
              organizationId: params.organizationId,
              source: ZOHO_SOURCE_KEY,
              externalId: extKey,
            },
            data: { externalHash: hash },
          });
          updatedMasters++;
        } else {
          skippedDuplicates++;
        }
        continue;
      }
      try {
        const existingSku = itemBySku.get(it.sku.toLowerCase());
        if (existingSku) {
          await persistLinkNow(extKey, "ITEM", existingSku.id, hash);
          skippedDuplicates++;
          continue;
        }
        const uomId = await ensureUom(it.unitCode ?? "NOS");
        const created = await prisma.item.create({
          data: {
            organizationId: params.organizationId,
            sku: it.sku,
            name: it.name,
            itemType: it.itemType,
            uomId,
            hsnSacCode: it.hsnSacCode ?? null,
            standardCost: toDbDecimal(it.standardCost),
            sellingPrice: toDbDecimal(it.sellingPrice),
          },
          select: { id: true, sku: true, name: true },
        });
        itemBySku.set(created.sku.toLowerCase(), created);
        createdItemIds.push(created.id);
        await persistLinkNow(extKey, "ITEM", created.id, hash);
        importedRows++;
      } catch (err) {
        commitErrors.push({
          rowNumber: rowCursor,
          errorMessage: `Item ${it.sku}: ${err instanceof Error ? err.message : "import failed"}`,
        });
      }
    }

    // Resolve standard system accounts for Invoices & Bills
    const arAccount = ledgerByCode.get("1100");
    const salesAccount = ledgerByCode.get("4000");
    const outputTaxAccount = ledgerByCode.get("2100") ?? ledgerByCode.get("2103");
    const apAccount = ledgerByCode.get("2000");
    const expenseAccount = ledgerByCode.get("5000") ?? ledgerByCode.get("6000");
    const blockedItcAccount = ledgerByCode.get("6400") ?? expenseAccount;
    const inputTaxAccount = ledgerByCode.get("1200") ?? ledgerByCode.get("1203");
    const rcmPayableAccount = ledgerByCode.get("2105") ?? outputTaxAccount;

    // 4. Sales Invoices (strict lock-date + FX + GST + immediate ExternalRecordLink)
    for (const inv of params.dataset.invoices) {
      rowCursor++;
      const extKey = `INV:${inv.externalId}`;
      if (linkMap.has(extKey)) {
        skippedDuplicates++;
        continue;
      }
      try {
        const lockErr = await checkLockedCached(inv.date, "SALES", "SalesInvoice");
        if (lockErr) throw new Error(lockErr);
        if (!arAccount || !salesAccount || !outputTaxAccount) {
          throw new Error("Missing system AR (1100), Sales (4000), or Output Tax (2100) ledger.");
        }
        if (inv.lines.length === 0) throw new Error("Invoice has no line items.");
        const invTotalErr = verifyExpectedZohoTotal({
          lines: inv.lines,
          expectedTotal: inv.expectedTotal,
          omitTaxFromTotal: Boolean(inv.isReverseCharge),
        });
        if (invTotalErr) throw new Error(invTotalErr);
        const fxRate =
          inv.currencyCode === org.baseCurrencyCode
            ? "1"
            : d(inv.exchangeRate).gt(0)
              ? inv.exchangeRate
              : (() => {
                  throw new Error(
                    `Foreign-currency invoice ${inv.invoiceNumber} (${inv.currencyCode}) requires exchangeRate > 0.`
                  );
                })();

        let customerId = inv.customerExternalId
          ? linkMap.get(`PTY:${inv.customerExternalId}`)?.entityId
          : undefined;
        if (!customerId) {
          const byName = partyByNameLower.get(inv.customerName.toLowerCase());
          if (byName) {
            customerId = byName.id;
          } else {
            const createdCust = await prisma.party.create({
              data: {
                organizationId: params.organizationId,
                code: `ZHO-C-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
                name: inv.customerName,
                partyType: "CUSTOMER",
                currencyCode: inv.currencyCode,
                placeOfSupply: inv.placeOfSupply ?? null,
              },
              select: { id: true, code: true, name: true, partyType: true },
            });
            partyByNameLower.set(createdCust.name.toLowerCase(), createdCust);
            createdPartyIds.push(createdCust.id);
            customerId = createdCust.id;
          }
        }

        const posted = await createAndPostSalesInvoice({
          organizationId: params.organizationId,
          customerId,
          invoiceDate: inv.date,
          dueDate: inv.dueDate ?? inv.date,
          currencyCode: inv.currencyCode,
          exchangeRate: fxRate,
          isReverseCharge: inv.isReverseCharge,
          supplyType: mapZohoGstTreatmentToSupplyType(inv.gstTreatment),
          receivableAccountId: arAccount.id,
          revenueAccountId: salesAccount.id,
          outputTaxAccountId: outputTaxAccount.id,
          lines: inv.lines,
          actorId: params.actorId,
        });

        createdInvoiceIds.push(posted.id);
        if (posted.voucher?.id) createdVoucherIds.push(posted.voucher.id);
        await persistLinkNow(extKey, "SALES_INVOICE", posted.id, computeContentHash(inv));
        importedRows++;
      } catch (err) {
        commitErrors.push({
          rowNumber: rowCursor,
          errorMessage: `Invoice ${inv.invoiceNumber}: ${err instanceof Error ? err.message : "import failed"}`,
        });
      }
    }

    // 5. Vendor Bills (strict lock-date + FX + RCM/17(5) + immediate ExternalRecordLink)
    for (const bill of params.dataset.bills) {
      rowCursor++;
      const extKey = `BILL:${bill.externalId}`;
      if (linkMap.has(extKey)) {
        skippedDuplicates++;
        continue;
      }
      try {
        const lockErr = await checkLockedCached(bill.date, "PURCHASES", "VendorBill");
        if (lockErr) throw new Error(lockErr);
        if (!apAccount || !expenseAccount || !inputTaxAccount) {
          throw new Error("Missing system AP (2000), Expense (5000/6000), or Input Tax (1200) ledger.");
        }
        if (bill.lines.length === 0) throw new Error("Bill has no line items.");
        const billTotalErr = verifyExpectedZohoTotal({
          lines: bill.lines,
          expectedTotal: bill.expectedTotal,
          omitTaxFromTotal: Boolean(bill.isReverseCharge),
        });
        if (billTotalErr) throw new Error(billTotalErr);
        const fxRate =
          bill.currencyCode === org.baseCurrencyCode
            ? "1"
            : d(bill.exchangeRate).gt(0)
              ? bill.exchangeRate
              : (() => {
                  throw new Error(
                    `Foreign-currency bill ${bill.billNumber} (${bill.currencyCode}) requires exchangeRate > 0.`
                  );
                })();

        let vendorId = bill.vendorExternalId
          ? linkMap.get(`PTY:${bill.vendorExternalId}`)?.entityId
          : undefined;
        if (!vendorId) {
          const byName = partyByNameLower.get(bill.vendorName.toLowerCase());
          if (byName) {
            vendorId = byName.id;
          } else {
            const createdVendor = await prisma.party.create({
              data: {
                organizationId: params.organizationId,
                code: `ZHO-V-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
                name: bill.vendorName,
                partyType: "VENDOR",
                currencyCode: bill.currencyCode,
              },
              select: { id: true, code: true, name: true, partyType: true },
            });
            partyByNameLower.set(createdVendor.name.toLowerCase(), createdVendor);
            createdPartyIds.push(createdVendor.id);
            vendorId = createdVendor.id;
          }
        }

        const posted = await createAndPostVendorBill({
          organizationId: params.organizationId,
          vendorId,
          vendorInvoiceRef: bill.billNumber,
          billDate: bill.date,
          dueDate: bill.dueDate ?? bill.date,
          currencyCode: bill.currencyCode,
          exchangeRate: fxRate,
          isReverseCharge: bill.isReverseCharge,
          isItcBlocked17_5: bill.isItcBlocked17_5,
          rcmOutputTaxAccountId: bill.isReverseCharge ? rcmPayableAccount?.id : undefined,
          expenseAccountId: bill.isItcBlocked17_5 && blockedItcAccount ? blockedItcAccount.id : expenseAccount.id,
          inputTaxAccountId: inputTaxAccount.id,
          payableAccountId: apAccount.id,
          lines: bill.lines,
          actorId: params.actorId,
        });

        createdBillIds.push(posted.id);
        if (posted.voucher?.id) createdVoucherIds.push(posted.voucher.id);
        await persistLinkNow(extKey, "VENDOR_BILL", posted.id, computeContentHash(bill));
        importedRows++;
      } catch (err) {
        commitErrors.push({
          rowNumber: rowCursor,
          errorMessage: `Bill ${bill.billNumber}: ${err instanceof Error ? err.message : "import failed"}`,
        });
      }
    }

    // 6. Manual Journals (strict 4dp base-currency balance + FX + lock-date + immediate ExternalRecordLink)
    for (const j of params.dataset.journals) {
      rowCursor++;
      const extKey = `JRN:${j.externalId}`;
      if (linkMap.has(extKey)) {
        skippedDuplicates++;
        continue;
      }
      try {
        const lockErr = await checkLockedCached(j.date, "ACCOUNTING", "Voucher");
        if (lockErr) throw new Error(lockErr);
        const fxRate =
          j.currencyCode === org.baseCurrencyCode
            ? "1"
            : d(j.exchangeRate).gt(0)
              ? j.exchangeRate
              : (() => {
                  throw new Error(
                    `Foreign-currency journal ${j.journalNumber} (${j.currencyCode}) requires exchangeRate > 0.`
                  );
                })();

        const rate = roundRate(fxRate);
        const sumBaseDr = round4(sumMoney(j.lines.map((l) => mulMoney(l.debitAmount, rate, 4))));
        const sumBaseCr = round4(sumMoney(j.lines.map((l) => mulMoney(l.creditAmount, rate, 4))));
        if (j.lines.length < 2 || !isEqualMoney(sumBaseDr, sumBaseCr) || sumBaseDr.lte(0)) {
          throw new Error(
            `Unbalanced journal: base Dr ${sumBaseDr.toFixed(4)} !== base Cr ${sumBaseCr.toFixed(4)}`
          );
        }

        const lineInputs = [];
        for (const line of j.lines) {
          let accountId = line.accountExternalId
            ? linkMap.get(`ACC:${line.accountExternalId}`)?.entityId
            : undefined;
          if (!accountId) {
            let existing = ledgerByNameLower.get(line.accountName.toLowerCase());
            if (!existing) {
              existing = await prisma.ledgerAccount.create({
                data: {
                  organizationId: params.organizationId,
                  code: `ZHO-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
                  name: line.accountName,
                  groupId: fallbackGroupId,
                  currencyCode: org.baseCurrencyCode,
                },
                select: { id: true, code: true, name: true },
              });
              ledgerByNameLower.set(existing.name.toLowerCase(), existing);
              createdLedgerIds.push(existing.id);
            }
            accountId = existing.id;
          }
          lineInputs.push({
            accountId,
            debitAmount: toDbDecimal(line.debitAmount),
            creditAmount: toDbDecimal(line.creditAmount),
            narration: line.description ?? j.notes ?? `Zoho Journal ${j.journalNumber}`,
          });
        }

        const { voucher } = await createAndPostVoucher(
          {
            organizationId: params.organizationId,
            voucherType: "JOURNAL",
            postingDate: j.date,
            referenceNumber: j.journalNumber,
            currencyCode: j.currencyCode,
            exchangeRate: fxRate,
            narration: j.notes ?? `Imported from Zoho Books (${j.journalNumber})`,
            postImmediately: true,
            sourceEntityType: "ZohoApiImport",
            sourceEntityId: j.externalId,
            lines: lineInputs,
          },
          params.actorId
        );

        createdVoucherIds.push(voucher.id);
        await persistLinkNow(extKey, "VOUCHER", voucher.id, computeContentHash(j));
        importedRows++;
      } catch (err) {
        commitErrors.push({
          rowNumber: rowCursor,
          errorMessage: `Journal ${j.journalNumber}: ${err instanceof Error ? err.message : "import failed"}`,
        });
      }
    }
  } finally {
    // Always finalize ImportJob, IntegrationConnection, and MCA Rule 3(1) EditLog atomically!
    const summary = {
      createdLedgerIds,
      createdPartyIds,
      createdItemIds,
      createdInvoiceIds,
      createdBillIds,
      createdVoucherIds,
      updatedMasters,
      skippedDuplicates,
    };
    const finalStatus =
      commitErrors.length > 0 && importedRows === 0 ? "FAILED" : "COMPLETED";

    await prisma.$transaction(async (tx) => {
      await tx.importJob.update({
        where: { id: initialJob.id },
        data: {
          importedRows,
          failedRows: commitErrors.length,
          status: finalStatus,
          summaryJson: summary as Prisma.InputJsonValue,
          ...(commitErrors.length > 0
            ? {
                errors: {
                  create: commitErrors.map((e) => ({
                    rowNumber: e.rowNumber,
                    errorMessage: e.errorMessage,
                  })),
                },
              }
            : {}),
        },
      });

      await tx.integrationConnection.updateMany({
        where: {
          organizationId: params.organizationId,
          provider: ZOHO_BOOKS_PROVIDER,
        },
        data: {
          lastSyncedAt: new Date(),
          lastError:
            commitErrors.length > 0 ? `${commitErrors.length} row(s) had import errors` : null,
        },
      });

      await recordEditLog(
        {
          organizationId: params.organizationId,
          entityType: "ImportJob",
          entityId: initialJob.id,
          action: "CREATE",
          nextJson: {
            sourceType: "ZOHO_API",
            importedRows,
            updatedMasters,
            skippedDuplicates,
            failedRows: commitErrors.length,
            status: finalStatus,
          },
          reason: `Zoho Books on-demand import finalized (${importedRows} new, ${skippedDuplicates} skipped)`,
          actorId: params.actorId,
        },
        tx
      );
    });
  }

  const finalJob = await prisma.importJob.findUnique({
    where: { id: initialJob.id },
    include: { errors: true },
  });

  return {
    dryRun: false,
    job: finalJob ?? initialJob,
    summary: {
      createdLedgerIds,
      createdPartyIds,
      createdItemIds,
      createdInvoiceIds,
      createdBillIds,
      createdVoucherIds,
      updatedMasters,
      skippedDuplicates,
    },
    hasMoreDetails: Boolean(params.dataset.hasMoreDetails),
  };
}

/**
 * High-level orchestrator:
 * 1. Verifies Organization.status === "ACTIVE" (423 Locked) BEFORE calling Zoho APIs
 * 2. Acquires an atomic CAS sync-in-progress lock (`CONNECTED` -> `SYNCING`) on commit
 * 3. Pre-loads existing ExternalRecordLink IDs so already-imported docs make ZERO detail calls
 * 4. Refreshes encrypted refresh token in memory, pulls dataset, and executes dry-run or commit
 */
export async function pullAndImportZohoBooks(params: {
  organizationId: string;
  actorId: string;
  entities: ZohoSyncEntityKind[];
  fromDate?: string;
  toDate?: string;
  dryRun: boolean;
  backoff?: ZohoBackoffOptions;
}) {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
    select: { id: true, status: true, baseCurrencyCode: true },
  });
  assertActiveOrganizationForMutation(org.status, "pull data from Zoho Books");

  const conn = await prisma.integrationConnection.findUnique({
    where: {
      organizationId_provider: {
        organizationId: params.organizationId,
        provider: ZOHO_BOOKS_PROVIDER,
      },
    },
  });

  if (!conn || (conn.status !== "CONNECTED" && conn.status !== "SYNCING") || !conn.encryptedRefreshToken) {
    throw new ZohoOAuthError(
      "Zoho Books is not connected for this company. Connect Zoho first or use the CSV importer.",
      400
    );
  }
  if (!conn.externalOrgId) {
    throw new ZohoOAuthError(
      "No Zoho Books organization is selected on this connection. Select a Zoho organization first.",
      400
    );
  }

  // Atomic CAS concurrency guard for commit pulls (allows stale SYNCING lock recovery after 5 minutes)
  let acquiredSyncLock = false;
  if (!params.dryRun) {
    const staleThreshold = new Date(Date.now() - 5 * 60 * 1000);
    const claim = await prisma.integrationConnection.updateMany({
      where: {
        organizationId: params.organizationId,
        provider: ZOHO_BOOKS_PROVIDER,
        OR: [
          { status: "CONNECTED" },
          { status: "SYNCING", updatedAt: { lt: staleThreshold } },
        ],
      },
      data: { status: "SYNCING" },
    });
    if (claim.count === 0) {
      throw new ZohoOAuthError(
        "A Zoho Books import is already in progress for this company. Please wait for it to finish.",
        409,
        "sync_in_progress"
      );
    }
    acquiredSyncLock = true;
  }

  try {
    const existingLinks = await prisma.externalRecordLink.findMany({
      where: {
        organizationId: params.organizationId,
        source: ZOHO_SOURCE_KEY,
      },
      select: { externalId: true },
    });
    const skipExternalIds = new Set(existingLinks.map((l) => l.externalId));

    const dataCenter = resolveZohoEndpoints(conn.dataCenter).code;
    const { accessToken } = await refreshZohoAccessToken(
      {
        organizationId: params.organizationId,
        encryptedRefreshToken: conn.encryptedRefreshToken,
        dataCenter,
      },
      params.backoff?.fetchFn
    );

    const dataset = await pullZohoBooksDataset({
      accessToken,
      dataCenter,
      zohoOrgId: conn.externalOrgId,
      orgBaseCurrency: org.baseCurrencyCode,
      entities: params.entities,
      fromDate: params.fromDate,
      toDate: params.toDate,
      skipExternalIds,
      backoff: params.backoff,
    });

    return await dryRunOrCommitZohoDataset({
      organizationId: params.organizationId,
      actorId: params.actorId,
      dataset,
      dryRun: params.dryRun,
      label: `Zoho Books (${conn.externalOrgName ?? conn.externalOrgId})`,
    });
  } finally {
    if (acquiredSyncLock) {
      await prisma.integrationConnection.updateMany({
        where: {
          organizationId: params.organizationId,
          provider: ZOHO_BOOKS_PROVIDER,
          status: "SYNCING",
        },
        data: { status: "CONNECTED" },
      });
    }
  }
}
