import type { BalanceSide, VoucherType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, isEqualMoney, mulMoney, round4, roundMoney, sumMoney } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";

export const MAX_TALLY_EXPORT_VOUCHERS = 5000;

export class TallyExportBalanceError extends Error {
  readonly status = 422;
  readonly voucherNumber: string;
  readonly totalDebit: string;
  readonly totalCredit: string;

  constructor(voucherNumber: string, totalDebit: string, totalCredit: string) {
    super(
      `Tally XML export halted: voucher "${voucherNumber}" is unbalanced (Debits ${totalDebit} !== Credits ${totalCredit}). Rectify the voucher before exporting.`
    );
    this.name = "TallyExportBalanceError";
    this.voucherNumber = voucherNumber;
    this.totalDebit = totalDebit;
    this.totalCredit = totalCredit;
  }
}

export class TallyExportLimitError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "TallyExportLimitError";
  }
}

export interface TallyExportGroupInput {
  id: string;
  code: string;
  name: string;
  parentId?: string | null;
  parentName?: string | null;
}

export interface TallyExportLedgerInput {
  id: string;
  code: string;
  name: string;
  groupName: string;
  openingBalance: string;
  openingSide: BalanceSide | "DR" | "CR";
  taxCode?: string | null;
  partyGstin?: string | null;
  stateName?: string | null;
}

export interface TallyExportUnitInput {
  id: string;
  code: string;
  name: string;
}

export interface TallyExportStockItemInput {
  id: string;
  sku: string;
  name: string;
  uomCode: string;
  hsnSacCode?: string | null;
  standardCost: string;
}

export interface TallyExportCostCentreInput {
  id: string;
  name: string;
  categoryName?: string | null;
  parentId?: string | null;
  parentName?: string | null;
}

export interface TallyExportVoucherLineInput {
  ledgerName: string;
  ledgerCode?: string | null;
  taxCode?: string | null;
  baseDebit: string;
  baseCredit: string;
  costCentreName?: string | null;
  costCentreCategory?: string | null;
}

export interface TallyExportVoucherInput {
  id: string;
  voucherNumber: string;
  voucherType: VoucherType | string;
  postingDate: string | Date;
  exchangeRate?: string | number | null;
  referenceNumber?: string | null;
  narration?: string | null;
  taxSnapshotJson?: unknown;
  lines: TallyExportVoucherLineInput[];
}

export interface TallyExportBundleInput {
  companyName: string;
  companyGstin?: string | null;
  fromDate?: string;
  toDate?: string;
  includeGroups?: boolean;
  includeLedgers?: boolean;
  includeStockItems?: boolean;
  includeCostCentres?: boolean;
  includeVouchers?: boolean;
  groups: TallyExportGroupInput[];
  ledgers: TallyExportLedgerInput[];
  units: TallyExportUnitInput[];
  stockItems: TallyExportStockItemInput[];
  costCentres: TallyExportCostCentreInput[];
  vouchers: TallyExportVoucherInput[];
}

export interface TallyExportResult {
  xml: string;
  fileName: string;
  reportName: "All Masters" | "Vouchers";
  counts: {
    groups: number;
    ledgers: number;
    units: number;
    stockItems: number;
    costCentres: number;
    vouchers: number;
  };
  totals: {
    totalDebit: string;
    totalCredit: string;
  };
}

/**
 * Escapes XML 1.0 special characters and strips forbidden ASCII control chars
 * so TallyPrime never rejects exported masters or voucher narrations.
 */
export function escapeXml(value: unknown): string {
  const cleaned = String(value ?? "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  return cleaned
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatTallyDate(date: string | Date): string {
  const dt = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(dt.getTime())) {
    const digits = String(date).replace(/[^0-9]/g, "");
    if (digits.length >= 8) return digits.slice(0, 8);
    throw new TallyExportLimitError(
      `Invalid voucher posting date for Tally export: "${String(date)}"`
    );
  }
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

export function mapVoucherTypeToTally(voucherType: VoucherType | string): string {
  switch (String(voucherType).toUpperCase()) {
    case "SALES":
    case "POS":
      return "Sales";
    case "PURCHASE":
      return "Purchase";
    case "PAYMENT":
      return "Payment";
    case "RECEIPT":
      return "Receipt";
    case "CONTRA":
      return "Contra";
    case "DEBIT_NOTE":
      return "Debit Note";
    case "CREDIT_NOTE":
      return "Credit Note";
    case "MANUFACTURING":
      return "Stock Journal";
    case "PAYROLL":
      return "Payroll";
    default:
      return "Journal";
  }
}

export function stableTallyVoucherGuid(voucherId: string): string {
  return `primecore-${voucherId}`;
}

function detectGstDutyHead(
  ledger: Pick<TallyExportLedgerInput, "code" | "name" | "taxCode">
): string | null {
  const combined = `${ledger.code ?? ""} ${ledger.name ?? ""} ${ledger.taxCode ?? ""}`.toUpperCase();
  if (combined.includes("UTGST")) return "UT Tax";
  if (combined.includes("CGST")) return "Central Tax";
  if (combined.includes("SGST")) return "State Tax";
  if (combined.includes("IGST")) return "Integrated Tax";
  if (combined.includes("CESS")) return "Cess";
  return null;
}

const INDIA_STATE_CODES: Record<string, string> = {
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman & Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
};

function deriveStateFromGstin(gstin?: string | null): string | null {
  if (!gstin || gstin.trim().length < 2) return null;
  return INDIA_STATE_CODES[gstin.trim().slice(0, 2)] ?? null;
}

interface SnapshotComponent {
  label?: string;
  code?: string;
  taxAmount?: string | number;
  amount?: string | number;
}

type GstHeadKey = "CGST" | "SGST" | "UTGST" | "IGST" | "CESS";

const HEAD_TO_SYSTEM_CODE: Record<"OUTPUT" | "INPUT", Record<GstHeadKey, string>> = {
  OUTPUT: { CGST: "2101", SGST: "2102", UTGST: "2102", IGST: "2103", CESS: "2104" },
  INPUT: { CGST: "1201", SGST: "1202", UTGST: "1202", IGST: "1203", CESS: "1204" },
};

function detectComponentHead(c: SnapshotComponent): GstHeadKey | null {
  const key = `${c.code ?? ""} ${c.label ?? ""}`.toUpperCase();
  if (key.includes("UTGST")) return "UTGST";
  if (key.includes("CGST")) return "CGST";
  if (key.includes("SGST")) return "SGST";
  if (key.includes("IGST")) return "IGST";
  if (key.includes("CESS")) return "CESS";
  return null;
}

/**
 * Expands a single generic Output/Input GST voucher line (code 2100 or 1200)
 * into explicit CGST / SGST / UTGST / IGST / Cess ledger lines using
 * `buildTaxSnapshot()`'s `taxAmount` (with fallback to `amount`), scaled to base currency
 * by `voucher.exchangeRate` and aggregated cleanly by tax head.
 * Resolves against existing COA ledgers (2101-2104 / 1201-1204) before synthesizing names.
 */
function expandGstSplitLines(
  voucher: TallyExportVoucherInput,
  ledgerNameByCode: Map<string, string>
): Array<{
  ledgerName: string;
  isDebit: boolean;
  amount: string;
  synthesizedGstHead?: GstHeadKey;
  synthesizedDirection?: "OUTPUT" | "INPUT";
  costCentreName?: string | null;
  costCentreCategory?: string | null;
}> {
  const fxRate =
    voucher.exchangeRate !== undefined && voucher.exchangeRate !== null && d(String(voucher.exchangeRate)).gt(0)
      ? d(String(voucher.exchangeRate))
      : d(1);

  const snap = (voucher.taxSnapshotJson ?? null) as {
    components?: SnapshotComponent[];
  } | null;

  // Aggregate snapshot components by GST head in base currency
  const headTotals = new Map<GstHeadKey, ReturnType<typeof d>>();
  if (Array.isArray(snap?.components)) {
    for (const c of snap.components) {
      const head = detectComponentHead(c);
      const rawVal = c.taxAmount ?? c.amount;
      if (!head || rawVal === undefined || rawVal === null) continue;
      const docAmt = d(String(rawVal));
      if (docAmt.lte(0)) continue;
      const baseAmt = mulMoney(docAmt, fxRate, 4);
      headTotals.set(head, (headTotals.get(head) ?? d(0)).plus(baseAmt));
    }
  }

  const aggregatedHeads = Array.from(headTotals.entries()).map(([head, val]) => ({
    head,
    amount: roundMoney(val, 2),
  }));

  const result: Array<{
    ledgerName: string;
    isDebit: boolean;
    amount: string;
    synthesizedGstHead?: GstHeadKey;
    synthesizedDirection?: "OUTPUT" | "INPUT";
    costCentreName?: string | null;
    costCentreCategory?: string | null;
  }> = [];

  for (const line of voucher.lines) {
    const dr = roundMoney(line.baseDebit, 2);
    const cr = roundMoney(line.baseCredit, 2);
    if (dr.gt(0) && cr.gt(0)) {
      throw new TallyExportBalanceError(
        voucher.voucherNumber,
        dr.toFixed(2),
        cr.toFixed(2)
      );
    }
    if (dr.isZero() && cr.isZero()) continue;

    const isDebit = dr.gt(0);
    const amt = isDebit ? dr : cr;
    const code = (line.ledgerCode ?? "").trim();
    const isGenericGstLine = code === "2100" || code === "1200";

    if (isGenericGstLine && aggregatedHeads.length > 0) {
      const compSum = roundMoney(sumMoney(aggregatedHeads.map((c) => c.amount)), 2);
      const diff = roundMoney(amt.minus(compSum), 2);
      // Match exact amount OR absorb <= 0.02 FX rounding residual onto the final component
      if (diff.abs().lte(d("0.02"))) {
        const direction: "OUTPUT" | "INPUT" = code === "2100" ? "OUTPUT" : "INPUT";
        const prefix = direction === "OUTPUT" ? "Output" : "Input";
        aggregatedHeads.forEach((item, idx) => {
          const isLast = idx === aggregatedHeads.length - 1;
          const adjustedAmt = isLast ? roundMoney(item.amount.plus(diff), 2) : item.amount;
          if (adjustedAmt.lte(0)) return;
          const existingSystemLedger = ledgerNameByCode.get(HEAD_TO_SYSTEM_CODE[direction][item.head]);
          const fallbackName =
            item.head === "CESS" ? `${prefix} GST Cess` : `${prefix} ${item.head}`;
          result.push({
            ledgerName: existingSystemLedger ?? fallbackName,
            isDebit,
            amount: adjustedAmt.toFixed(2),
            synthesizedGstHead: existingSystemLedger ? undefined : item.head,
            synthesizedDirection: existingSystemLedger ? undefined : direction,
            costCentreName: line.costCentreName,
            costCentreCategory: line.costCentreCategory,
          });
        });
        continue;
      }
    }

    result.push({
      ledgerName: line.ledgerName,
      isDebit,
      amount: amt.toFixed(2),
      costCentreName: line.costCentreName,
      costCentreCategory: line.costCentreCategory,
    });
  }

  return result;
}

function sortByParentFirst<T extends { id: string; parentId?: string | null; name: string }>(
  items: T[]
): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: T[] = [];

  function visit(item: T) {
    if (visited.has(item.id) || visiting.has(item.id)) return;
    visiting.add(item.id);
    if (item.parentId && byId.has(item.parentId)) {
      visit(byId.get(item.parentId)!);
    }
    visiting.delete(item.id);
    visited.add(item.id);
    ordered.push(item);
  }

  for (const item of items) visit(item);
  return ordered;
}

/**
 * Pure deterministic TallyPrime XML (ENVELOPE / IMPORTDATA) builder.
 * Validates Dr === Cr via decimal.js on EVERY voucher BEFORE building XML;
 * throws TallyExportBalanceError if any voucher is unbalanced.
 */
export function buildTallyXmlDocument(input: TallyExportBundleInput): TallyExportResult {
  const includeGroups = input.includeGroups ?? true;
  const includeLedgers = input.includeLedgers ?? true;
  const includeStockItems = input.includeStockItems ?? true;
  const includeCostCentres = input.includeCostCentres ?? true;
  const includeVouchers = input.includeVouchers ?? true;

  const ledgerNameByCode = new Map<string, string>();
  for (const l of input.ledgers) {
    if (l.code) ledgerNameByCode.set(l.code, l.name);
  }

  // 1. Pre-validate EVERY voucher balance before emitting any XML bytes
  const preparedVouchers: Array<{
    voucher: TallyExportVoucherInput;
    entries: ReturnType<typeof expandGstSplitLines>;
    voucherDebit: string;
    voucherCredit: string;
  }> = [];

  let grandDebit = d(0);
  let grandCredit = d(0);

  if (includeVouchers) {
    for (const v of input.vouchers) {
      // Check exact 4-decimal ledger balance first so genuinely unbalanced vouchers always fail closed
      const rawDr4 = round4(sumMoney(v.lines.map((l) => l.baseDebit)));
      const rawCr4 = round4(sumMoney(v.lines.map((l) => l.baseCredit)));
      if (v.lines.length < 2 || !isEqualMoney(rawDr4, rawCr4) || rawDr4.lte(0)) {
        throw new TallyExportBalanceError(
          v.voucherNumber,
          roundMoney(rawDr4, 2).toFixed(2),
          roundMoney(rawCr4, 2).toFixed(2)
        );
      }

      const entries = expandGstSplitLines(v, ledgerNameByCode);
      let sumDr = roundMoney(
        sumMoney(entries.filter((e) => e.isDebit).map((e) => e.amount)),
        2
      );
      let sumCr = roundMoney(
        sumMoney(entries.filter((e) => !e.isDebit).map((e) => e.amount)),
        2
      );

      // Reconcile <= 0.02 4dp->2dp quantization residual on verified 4dp-balanced multi-line FX vouchers
      const residual2 = roundMoney(sumDr.minus(sumCr), 2);
      if (!residual2.isZero() && residual2.abs().lte(d("0.02"))) {
        const adjustDebitSide = residual2.lt(0); // sumDr < sumCr -> add |residual2| to largest debit
        let targetIdx = -1;
        let maxAmt = d(-1);
        entries.forEach((e, idx) => {
          if (e.isDebit === adjustDebitSide && d(e.amount).gt(maxAmt)) {
            maxAmt = d(e.amount);
            targetIdx = idx;
          }
        });
        if (targetIdx >= 0) {
          entries[targetIdx] = {
            ...entries[targetIdx],
            amount: roundMoney(d(entries[targetIdx].amount).plus(residual2.abs()), 2).toFixed(2),
          };
          sumDr = roundMoney(
            sumMoney(entries.filter((e) => e.isDebit).map((e) => e.amount)),
            2
          );
          sumCr = roundMoney(
            sumMoney(entries.filter((e) => !e.isDebit).map((e) => e.amount)),
            2
          );
        }
      }

      if (entries.length < 2 || !sumDr.eq(sumCr) || sumDr.lte(0)) {
        throw new TallyExportBalanceError(v.voucherNumber, sumDr.toFixed(2), sumCr.toFixed(2));
      }

      grandDebit = grandDebit.plus(sumDr);
      grandCredit = grandCredit.plus(sumCr);
      preparedVouchers.push({
        voucher: v,
        entries,
        voucherDebit: sumDr.toFixed(2),
        voucherCredit: sumCr.toFixed(2),
      });
    }
  }

  const messages: string[] = [];

  // 2. Account Groups (topologically sorted so parents always precede children)
  const exportedGroups = includeGroups ? sortByParentFirst(input.groups) : [];
  for (const g of exportedGroups) {
    messages.push(
      [
        `        <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
        `          <GROUP NAME="${escapeXml(g.name)}" ACTION="Create">`,
        `            <NAME.LIST><NAME>${escapeXml(g.name)}</NAME></NAME.LIST>`,
        `            <PARENT>${escapeXml(g.parentName ?? "")}</PARENT>`,
        `            <GUID>primecore-group-${escapeXml(g.id)}</GUID>`,
        `            <ISSUBLEDGER>No</ISSUBLEDGER>`,
        `          </GROUP>`,
        `        </TALLYMESSAGE>`,
      ].join("\n")
    );
  }

  // 3. Ledgers (including GSTIN, State, Opening Balance, and GST Duty Head)
  const exportedLedgers = includeLedgers ? input.ledgers : [];
  const emittedLedgerNames = new Set(exportedLedgers.map((l) => l.name.toLowerCase()));
  for (const l of exportedLedgers) {
    const absOpening = roundMoney(d(l.openingBalance).abs(), 2);
    // Tally convention: Debit opening balance is negative, Credit opening balance is positive
    const signedOpening =
      absOpening.isZero()
        ? "0.00"
        : l.openingSide === "DR"
          ? `-${absOpening.toFixed(2)}`
          : absOpening.toFixed(2);
    const dutyHead = detectGstDutyHead(l);
    const state =
      l.stateName ?? deriveStateFromGstin(l.partyGstin) ?? deriveStateFromGstin(input.companyGstin);

    const lines = [
      `        <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
      `          <LEDGER NAME="${escapeXml(l.name)}" ACTION="Create">`,
      `            <NAME.LIST><NAME>${escapeXml(l.name)}</NAME></NAME.LIST>`,
      `            <PARENT>${escapeXml(l.groupName)}</PARENT>`,
      `            <GUID>primecore-ledger-${escapeXml(l.id)}</GUID>`,
      `            <OPENINGBALANCE>${signedOpening}</OPENINGBALANCE>`,
    ];
    if (l.partyGstin) {
      lines.push(`            <PARTYGSTIN>${escapeXml(l.partyGstin)}</PARTYGSTIN>`);
      lines.push(`            <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>`);
    }
    if (state) {
      lines.push(`            <LEDSTATENAME>${escapeXml(state)}</LEDSTATENAME>`);
    }
    if (dutyHead) {
      lines.push(`            <TAXTYPE>GST</TAXTYPE>`);
      lines.push(`            <GSTDUTYHEAD>${escapeXml(dutyHead)}</GSTDUTYHEAD>`);
    }
    lines.push(`          </LEDGER>`);
    lines.push(`        </TALLYMESSAGE>`);
    messages.push(lines.join("\n"));
  }

  // Only synthesize missing GST split masters when explicitly expanded from a generic 2100/1200 line
  // (NEVER misclassify non-GST / inactive business ledgers under Duties & Taxes!)
  if (includeLedgers && includeVouchers) {
    for (const pv of preparedVouchers) {
      for (const entry of pv.entries) {
        if (!entry.synthesizedGstHead) continue;
        const key = entry.ledgerName.toLowerCase();
        if (emittedLedgerNames.has(key)) continue;
        emittedLedgerNames.add(key);
        const dutyHead = detectGstDutyHead({ code: "", name: entry.ledgerName, taxCode: null });
        if (!dutyHead) continue;
        const parentGroup =
          entry.synthesizedDirection === "INPUT" ? "Current Assets" : "Duties & Taxes";
        const lines = [
          `        <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
          `          <LEDGER NAME="${escapeXml(entry.ledgerName)}" ACTION="Create">`,
          `            <NAME.LIST><NAME>${escapeXml(entry.ledgerName)}</NAME></NAME.LIST>`,
          `            <PARENT>${escapeXml(parentGroup)}</PARENT>`,
          `            <OPENINGBALANCE>0.00</OPENINGBALANCE>`,
          `            <TAXTYPE>GST</TAXTYPE>`,
          `            <GSTDUTYHEAD>${escapeXml(dutyHead)}</GSTDUTYHEAD>`,
          `          </LEDGER>`,
          `        </TALLYMESSAGE>`,
        ];
        messages.push(lines.join("\n"));
      }
    }
  }

  // 4. Units of Measure & Stock Items
  const exportedUnits = includeStockItems ? input.units : [];
  for (const u of exportedUnits) {
    messages.push(
      [
        `        <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
        `          <UNIT NAME="${escapeXml(u.code)}" ACTION="Create">`,
        `            <NAME>${escapeXml(u.code)}</NAME>`,
        `            <FORMALNAME>${escapeXml(u.name)}</FORMALNAME>`,
        `            <ISSIMPLEUNIT>Yes</ISSIMPLEUNIT>`,
        `          </UNIT>`,
        `        </TALLYMESSAGE>`,
      ].join("\n")
    );
  }

  const exportedStockItems = includeStockItems ? input.stockItems : [];
  for (const item of exportedStockItems) {
    const lines = [
      `        <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
      `          <STOCKITEM NAME="${escapeXml(item.name)}" ACTION="Create">`,
      `            <NAME.LIST><NAME>${escapeXml(item.name)}</NAME></NAME.LIST>`,
      `            <GUID>primecore-item-${escapeXml(item.id)}</GUID>`,
      `            <BASEUNITS>${escapeXml(item.uomCode)}</BASEUNITS>`,
      `            <OPENINGRATE>${roundMoney(item.standardCost, 2).toFixed(2)}/${escapeXml(item.uomCode)}</OPENINGRATE>`,
    ];
    if (item.hsnSacCode) {
      lines.push(`            <HSNCODE>${escapeXml(item.hsnSacCode)}</HSNCODE>`);
    }
    lines.push(`          </STOCKITEM>`);
    lines.push(`        </TALLYMESSAGE>`);
    messages.push(lines.join("\n"));
  }

  // 5. Cost Centres (topologically sorted)
  const exportedCostCentres = includeCostCentres ? sortByParentFirst(input.costCentres) : [];
  for (const cc of exportedCostCentres) {
    messages.push(
      [
        `        <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
        `          <COSTCENTRE NAME="${escapeXml(cc.name)}" ACTION="Create">`,
        `            <NAME.LIST><NAME>${escapeXml(cc.name)}</NAME></NAME.LIST>`,
        `            <GUID>primecore-cc-${escapeXml(cc.id)}</GUID>`,
        `            <CATEGORY>${escapeXml(cc.categoryName ?? "Primary Cost Category")}</CATEGORY>`,
        `            <PARENT>${escapeXml(cc.parentName ?? "")}</PARENT>`,
        `          </COSTCENTRE>`,
        `        </TALLYMESSAGE>`,
      ].join("\n")
    );
  }

  // 6. Vouchers with stable GUID = primecore-<voucherId> for duplicate-free re-imports
  for (const { voucher, entries } of preparedVouchers) {
    const tallyVchType = mapVoucherTypeToTally(voucher.voucherType);
    const tallyDate = formatTallyDate(voucher.postingDate);
    const guid = stableTallyVoucherGuid(voucher.id);

    const vchLines = [
      `        <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
      `          <VOUCHER REMOTEID="${escapeXml(guid)}" VCHTYPE="${escapeXml(tallyVchType)}" ACTION="Create">`,
      `            <GUID>${escapeXml(guid)}</GUID>`,
      `            <DATE>${tallyDate}</DATE>`,
      `            <VOUCHERTYPENAME>${escapeXml(tallyVchType)}</VOUCHERTYPENAME>`,
      `            <VOUCHERNUMBER>${escapeXml(voucher.voucherNumber)}</VOUCHERNUMBER>`,
    ];

    if (voucher.referenceNumber) {
      vchLines.push(`            <REFERENCE>${escapeXml(voucher.referenceNumber)}</REFERENCE>`);
    }
    if (voucher.narration) {
      vchLines.push(`            <NARRATION>${escapeXml(voucher.narration)}</NARRATION>`);
    }

    for (const entry of entries) {
      // TallyPrime convention: Debit -> ISDEEMEDPOSITIVE=Yes & negative AMOUNT; Credit -> No & positive
      const signedAmt = entry.isDebit ? `-${entry.amount}` : entry.amount;
      vchLines.push(`            <ALLLEDGERENTRIES.LIST>`);
      vchLines.push(`              <LEDGERNAME>${escapeXml(entry.ledgerName)}</LEDGERNAME>`);
      vchLines.push(
        `              <ISDEEMEDPOSITIVE>${entry.isDebit ? "Yes" : "No"}</ISDEEMEDPOSITIVE>`
      );
      vchLines.push(`              <AMOUNT>${signedAmt}</AMOUNT>`);
      if (entry.costCentreName) {
        vchLines.push(`              <CATEGORYALLOCATIONS.LIST>`);
        vchLines.push(
          `                <CATEGORY>${escapeXml(entry.costCentreCategory ?? "Primary Cost Category")}</CATEGORY>`
        );
        vchLines.push(`                <COSTCENTREALLOCATIONS.LIST>`);
        vchLines.push(`                  <NAME>${escapeXml(entry.costCentreName)}</NAME>`);
        vchLines.push(`                  <AMOUNT>${signedAmt}</AMOUNT>`);
        vchLines.push(`                </COSTCENTREALLOCATIONS.LIST>`);
        vchLines.push(`              </CATEGORYALLOCATIONS.LIST>`);
      }
      vchLines.push(`            </ALLLEDGERENTRIES.LIST>`);
    }

    vchLines.push(`          </VOUCHER>`);
    vchLines.push(`        </TALLYMESSAGE>`);
    messages.push(vchLines.join("\n"));
  }

  const includeAnyMasters =
    includeGroups || includeLedgers || includeStockItems || includeCostCentres;
  const reportName: "All Masters" | "Vouchers" =
    includeVouchers && !includeAnyMasters ? "Vouchers" : "All Masters";

  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<ENVELOPE>`,
    `  <HEADER>`,
    `    <TALLYREQUEST>Import Data</TALLYREQUEST>`,
    `  </HEADER>`,
    `  <BODY>`,
    `    <IMPORTDATA>`,
    `      <REQUESTDESC>`,
    `        <REPORTNAME>${reportName}</REPORTNAME>`,
    `        <STATICVARIABLES>`,
    `          <SVCURRENTCOMPANY>${escapeXml(input.companyName)}</SVCURRENTCOMPANY>`,
    `        </STATICVARIABLES>`,
    `      </REQUESTDESC>`,
    `      <REQUESTDATA>`,
    messages.join("\n"),
    `      </REQUESTDATA>`,
    `    </IMPORTDATA>`,
    `  </BODY>`,
    `</ENVELOPE>`,
  ].join("\n");

  const safeCompany =
    input.companyName.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40) || "PrimeCore";
  const scopeTag =
    includeVouchers && !includeAnyMasters
      ? "Vouchers"
      : !includeVouchers && includeAnyMasters
        ? "Masters"
        : "Full";
  const dateTag =
    input.fromDate && input.toDate
      ? `${input.fromDate}_to_${input.toDate}`
      : new Date().toISOString().slice(0, 10);

  return {
    xml,
    fileName: `TallyExport_${safeCompany}_${scopeTag}_${dateTag}.xml`,
    reportName,
    counts: {
      groups: exportedGroups.length,
      ledgers: emittedLedgerNames.size,
      units: exportedUnits.length,
      stockItems: exportedStockItems.length,
      costCentres: exportedCostCentres.length,
      vouchers: preparedVouchers.length,
    },
    totals: {
      totalDebit: roundMoney(grandDebit, 2).toFixed(2),
      totalCredit: roundMoney(grandCredit, 2).toFixed(2),
    },
  };
}

/**
 * Queries organization masters & posted standard vouchers in memory (zero disk writes)
 * and generates a verified TallyPrime XML export package.
 */
export async function exportOrganizationTallyXml(params: {
  organizationId: string;
  actorId: string;
  fromDate?: string;
  toDate?: string;
  includeGroups?: boolean;
  includeLedgers?: boolean;
  includeStockItems?: boolean;
  includeCostCentres?: boolean;
  includeVouchers?: boolean;
  preview?: boolean;
}): Promise<TallyExportResult> {
  const fromDt = params.fromDate
    ? new Date(`${params.fromDate.slice(0, 10)}T00:00:00.000Z`)
    : undefined;
  const toDt = params.toDate
    ? new Date(`${params.toDate.slice(0, 10)}T23:59:59.999Z`)
    : undefined;

  if (fromDt && Number.isNaN(fromDt.getTime())) {
    throw new TallyExportLimitError("Invalid fromDate format (expected YYYY-MM-DD)");
  }
  if (toDt && Number.isNaN(toDt.getTime())) {
    throw new TallyExportLimitError("Invalid toDate format (expected YYYY-MM-DD)");
  }
  if (fromDt && toDt && fromDt > toDt) {
    throw new TallyExportLimitError("fromDate cannot be after toDate");
  }

  const voucherWhere = {
    organizationId: params.organizationId,
    status: "POSTED" as const,
    entryMode: "STANDARD" as const,
    ...(fromDt || toDt
      ? {
          postingDate: {
            ...(fromDt ? { gte: fromDt } : {}),
            ...(toDt ? { lte: toDt } : {}),
          },
        }
      : {}),
  };

  if (params.includeVouchers !== false) {
    const voucherCount = await prisma.voucher.count({ where: voucherWhere });
    if (voucherCount > MAX_TALLY_EXPORT_VOUCHERS) {
      throw new TallyExportLimitError(
        `Export range contains ${voucherCount} posted vouchers (maximum ${MAX_TALLY_EXPORT_VOUCHERS} per file). Narrow From Date / To Date and export in smaller periods.`
      );
    }
  }

  const [org, groups, ledgers, parties, units, items, costCentres, vouchers] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { id: true, name: true, gstin: true, status: true },
    }),
    params.includeGroups === false
      ? Promise.resolve([])
      : prisma.accountGroup.findMany({
          where: { organizationId: params.organizationId },
          include: { parent: { select: { name: true } } },
          orderBy: { code: "asc" },
        }),
    // Load ledgers whenever exporting ledgers OR vouchers so 2101-2104 / 1201-1204 GST split names
    // match identically between "1. Masters XML" and "2. Vouchers XML" exports.
    params.includeLedgers === false && params.includeVouchers === false
      ? Promise.resolve([])
      : prisma.ledgerAccount.findMany({
          where: { organizationId: params.organizationId },
          include: { group: { select: { name: true } } },
          orderBy: { code: "asc" },
        }),
    params.includeLedgers === false
      ? Promise.resolve([])
      : prisma.party.findMany({
          where: { organizationId: params.organizationId },
          select: {
            name: true,
            taxId: true,
            placeOfSupply: true,
            receivableAccountId: true,
            payableAccountId: true,
          },
        }),
    params.includeStockItems === false
      ? Promise.resolve([])
      : prisma.unitOfMeasure.findMany({
          where: { organizationId: params.organizationId },
          orderBy: { code: "asc" },
        }),
    params.includeStockItems === false
      ? Promise.resolve([])
      : prisma.item.findMany({
          where: { organizationId: params.organizationId, isActive: true },
          include: { uom: { select: { code: true } } },
          orderBy: { sku: "asc" },
        }),
    params.includeCostCentres === false
      ? Promise.resolve([])
      : prisma.costCentre.findMany({
          where: { organizationId: params.organizationId },
          include: {
            category: { select: { name: true } },
            parent: { select: { name: true } },
          },
          orderBy: { code: "asc" },
        }),
    params.includeVouchers === false
      ? Promise.resolve([])
      : prisma.voucher.findMany({
          where: voucherWhere,
          include: {
            lines: {
              include: {
                account: { select: { name: true, code: true, taxCode: true } },
                costCentre: {
                  select: { name: true, category: { select: { name: true } } },
                },
              },
              orderBy: { lineOrder: "asc" },
            },
          },
          orderBy: [{ postingDate: "asc" }, { voucherNumber: "asc" }],
          take: MAX_TALLY_EXPORT_VOUCHERS,
        }),
  ]);

  const partyByAccountId = new Map<string, { taxId: string | null; placeOfSupply: string | null }>();
  const partyByNameLower = new Map<string, { taxId: string | null; placeOfSupply: string | null }>();
  for (const p of parties) {
    const info = { taxId: p.taxId, placeOfSupply: p.placeOfSupply };
    partyByNameLower.set(p.name.toLowerCase(), info);
    if (p.receivableAccountId) partyByAccountId.set(p.receivableAccountId, info);
    if (p.payableAccountId) partyByAccountId.set(p.payableAccountId, info);
  }

  const result = buildTallyXmlDocument({
    companyName: org.name,
    companyGstin: org.gstin,
    fromDate: params.fromDate,
    toDate: params.toDate,
    includeGroups: params.includeGroups,
    includeLedgers: params.includeLedgers,
    includeStockItems: params.includeStockItems,
    includeCostCentres: params.includeCostCentres,
    includeVouchers: params.includeVouchers,
    groups: groups.map((g) => ({
      id: g.id,
      code: g.code,
      name: g.name,
      parentId: g.parentId,
      parentName: g.parent?.name ?? null,
    })),
    ledgers: ledgers.map((l) => {
      const party = partyByAccountId.get(l.id) ?? partyByNameLower.get(l.name.toLowerCase());
      return {
        id: l.id,
        code: l.code,
        name: l.name,
        groupName: l.group.name,
        openingBalance: l.openingBalance.toString(),
        openingSide: l.openingSide,
        taxCode: l.taxCode,
        partyGstin: party?.taxId ?? null,
        stateName: party?.placeOfSupply ?? null,
      };
    }),
    units: units.map((u) => ({
      id: u.id,
      code: u.code,
      name: u.name,
    })),
    stockItems: items.map((item) => ({
      id: item.id,
      sku: item.sku,
      name: item.name,
      uomCode: item.uom.code,
      hsnSacCode: item.hsnSacCode,
      standardCost: item.standardCost.toString(),
    })),
    costCentres: costCentres.map((cc) => ({
      id: cc.id,
      name: cc.name,
      categoryName: cc.category?.name ?? null,
      parentId: cc.parentId,
      parentName: cc.parent?.name ?? null,
    })),
    vouchers: vouchers.map((v) => ({
      id: v.id,
      voucherNumber: v.voucherNumber,
      voucherType: v.voucherType,
      postingDate: v.postingDate,
      exchangeRate: v.exchangeRate.toString(),
      referenceNumber: v.referenceNumber,
      narration: v.narration,
      taxSnapshotJson: v.taxSnapshotJson,
      lines: v.lines.map((l) => ({
        ledgerName: l.account.name,
        ledgerCode: l.account.code,
        taxCode: l.account.taxCode,
        baseDebit: l.baseDebit.toString(),
        baseCredit: l.baseCredit.toString(),
        costCentreName: l.costCentre?.name ?? null,
        costCentreCategory: l.costCentre?.category?.name ?? null,
      })),
    })),
  });

  // Never pollute EditLog on preview=true, and keep ARCHIVED vaults strictly DB read-only
  if (!params.preview && org.status === "ACTIVE") {
    await recordEditLog({
      organizationId: params.organizationId,
      entityType: "TallyXmlExport",
      entityId: org.id,
      action: "CREATE",
      nextJson: {
        fileName: result.fileName,
        reportName: result.reportName,
        fromDate: params.fromDate ?? null,
        toDate: params.toDate ?? null,
        counts: result.counts,
        totals: result.totals,
      },
      reason: `Exported TallyPrime XML (${result.counts.vouchers} vouchers, ${result.counts.ledgers} ledgers)`,
      actorId: params.actorId,
    });
  }

  return result;
}
