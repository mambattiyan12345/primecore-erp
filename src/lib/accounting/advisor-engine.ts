import { d, formatCurrency, roundMoney, sumMoney, toMoneyString } from "@/lib/decimal";
import {
  evaluateEWayBillRules,
  evaluateMsme43BhCompliance,
  evaluateSection17_5Itc,
  extractGstStateCode,
  isServiceSacCode,
  resolveIndiaGstSupply,
  validateGstin,
  validateHsnSac,
  type IndiaGstSupplyType,
  type MsmeCategory,
  type Section17_5BlockedCategory,
} from "@/lib/tax/india-gst";
import {
  computeVendorTds,
  INDIA_TDS_SECTIONS,
  validatePan,
  validateTan,
  type IndiaTdsSectionCode,
} from "@/lib/tax/india-tds";
import type { SupportedTaxRegime } from "@/types/tax";

export type AdvisoryContext =
  | "VOUCHER"
  | "SALES_INVOICE"
  | "VENDOR_BILL"
  | "POS_SALE"
  | "PAYROLL_RUN"
  | "COMPANY_LIFECYCLE"
  | "FISCAL_YEAR_CLOSE";

export type AdvisorySeverity = "BLOCKER" | "WARNING" | "TIP";
export type AdvisoryTeam = "CA" | "LEGAL" | "IT" | "UX";

export interface AdvisoryAutoFix {
  label: string;
  patch: Record<string, unknown>;
}

export interface AdvisoryItem {
  id: string;
  severity: AdvisorySeverity;
  team: AdvisoryTeam;
  title: string;
  whatToDo: string;
  whatNotToDo: string;
  citation: string;
  autoFix?: AdvisoryAutoFix;
}

export interface AdvisorySummary {
  blockerCount: number;
  warningCount: number;
  tipCount: number;
  totalCount: number;
}

export interface AdvisoryEvaluationResult {
  context: AdvisoryContext;
  regime: SupportedTaxRegime;
  items: AdvisoryItem[];
  summary: AdvisorySummary;
}

export interface VoucherAdvisoryLine {
  accountId?: string;
  accountCode?: string;
  accountName?: string;
  nature?: string;
  isBankOrCash?: boolean;
  debitAmount: string;
  creditAmount: string;
}

export interface VoucherAdvisoryInput {
  voucherType: string;
  entryMode?: string;
  postingDate?: string;
  narration?: string;
  voucherStatus?: string;
  isEditingExisting?: boolean;
  enableEditLogLocked?: boolean;
  isPeriodLocked?: boolean;
  lockedPeriodReason?: string;
  lines: VoucherAdvisoryLine[];
}

export interface CommercialAdvisoryLine {
  description?: string;
  hsnSacCode?: string | null;
  quantity?: string;
  unitPrice?: string;
  taxRatePct?: string;
}

export interface SalesInvoiceAdvisoryInput {
  docKind?: string;
  invoiceKind?: "STANDARD" | "RETAINER" | "PROGRESS";
  sellerGstin?: string | null;
  buyerGstin?: string | null;
  buyerName?: string | null;
  placeOfSupply?: string | null;
  isInterState?: boolean;
  isReverseCharge?: boolean;
  supplyType?: IndiaGstSupplyType | string | null;
  lutNumber?: string | null;
  lutValidUntil?: string | null;
  invoiceDate?: string;
  dueDate?: string;
  paymentTermsDays?: number;
  creditLimit?: string;
  existingCustomerOutstanding?: string;
  lines: CommercialAdvisoryLine[];
  grandTotal?: string;
  subtotal?: string;
  taxTotal?: string;
}

export interface VendorBillAdvisoryInput {
  docKind?: string;
  sellerGstin?: string | null;
  buyerGstin?: string | null;
  vendorName?: string | null;
  vendorPan?: string | null;
  vendorInvoiceRef?: string | null;
  duplicateVendorInvoiceRef?: boolean;
  duplicateBillNumber?: string | null;
  billDate?: string;
  dueDate?: string;
  isInterState?: boolean;
  isReverseCharge?: boolean;
  isItcBlocked17_5?: boolean;
  blockedItcCategory?: Section17_5BlockedCategory | null;
  tdsSection?: IndiaTdsSectionCode | "" | null;
  tdsRatePct?: string | null;
  ytdVendorTaxableTotal?: string;
  msmeUdyamNumber?: string | null;
  msmeCategory?: MsmeCategory;
  hasWrittenAgreement?: boolean;
  writtenAgreementDays?: number | null;
  lines: CommercialAdvisoryLine[];
  subtotal?: string;
  taxTotal?: string;
  grandTotal?: string;
}

export interface PosSaleAdvisoryInput {
  grandTotal?: string;
  cashTender?: string;
  cardTender?: string;
  upiTender?: string;
  walletTender?: string;
  bankTender?: string;
  expectedCash?: string;
  closingFloat?: string;
  lowStockItems?: Array<{ sku: string; name: string; availableQty: string; requestedQty: string }>;
  lines?: CommercialAdvisoryLine[];
}

export interface PayrollPersonAdvisorySnapshot {
  employeeCode: string;
  fullName: string;
  workerType?: string;
  pan?: string | null;
  uanNumber?: string | null;
  esiNumber?: string | null;
  bankAccountNumber?: string | null;
  ifscCode?: string | null;
  monthlyCtcOrFee?: string;
  epfApplicable?: boolean;
  epfWageCeiling?: string;
  esiApplicable?: boolean;
  dateOfJoining?: string;
}

export interface PayrollRunAdvisoryInput {
  periodMonth?: string;
  runType?: string;
  peopleCount?: number;
  people?: PayrollPersonAdvisorySnapshot[];
  statutoryPayableCode?: string;
  salaryPayableCode?: string;
}

export interface CompanyLifecycleAdvisoryInput {
  action?: "CREATE" | "ALTER" | "SHUT" | "ARCHIVE" | "DELETE" | "SPLIT_FY" | "OVERVIEW";
  name?: string;
  status?: "ACTIVE" | "SHUT" | "ARCHIVED";
  gstin?: string | null;
  pan?: string | null;
  tan?: string | null;
  cin?: string | null;
  ein?: string | null;
  vatNumber?: string | null;
  lutNumber?: string | null;
  lutValidUntil?: string | null;
  postedVouchersCount?: number;
  changingTaxRegimeMidFy?: boolean;
  strandedUsersCount?: number;
}

export interface FiscalYearCloseAdvisoryInput {
  fiscalYearCode?: string;
  isClosed?: boolean;
  draftVouchersCount?: number;
  pendingApprovalsCount?: number;
  unmatchedBankLinesCount?: number;
  overdueMsmeBillsCount?: number;
  openPeriodsCount?: number;
  trialBalanceBalanced?: boolean;
  hasDepreciationRun?: boolean;
}

export interface AdvisoryEvaluationInput {
  context: AdvisoryContext;
  regime: SupportedTaxRegime;
  currencyCode?: string;
  todayIso?: string;
  voucher?: VoucherAdvisoryInput;
  salesInvoice?: SalesInvoiceAdvisoryInput;
  vendorBill?: VendorBillAdvisoryInput;
  posSale?: PosSaleAdvisoryInput;
  payrollRun?: PayrollRunAdvisoryInput;
  companyLifecycle?: CompanyLifecycleAdvisoryInput;
  fiscalYearClose?: FiscalYearCloseAdvisoryInput;
}

function safeDecimal(value: string | number | null | undefined): ReturnType<typeof d> {
  try {
    if (value === null || value === undefined || value === "") return d(0);
    return d(value);
  } catch {
    return d(0);
  }
}

function isCashLedger(line: VoucherAdvisoryLine): boolean {
  const code = (line.accountCode ?? "").trim();
  const name = (line.accountName ?? "").toLowerCase();
  if (code === "1000" || code === "1020") return true;
  if (/\bcash\b/.test(name) && !/\bbank\b/.test(name)) return true;
  return false;
}

function isBankOrCashLedger(line: VoucherAdvisoryLine): boolean {
  if (line.isBankOrCash) return true;
  if (isCashLedger(line)) return true;
  const code = (line.accountCode ?? "").trim();
  const name = (line.accountName ?? "").toLowerCase();
  if (["1000", "1010", "1020", "1030"].includes(code)) return true;
  return /\b(cash|bank|petty\s*cash|hdfc|icici|sbi|axis|kotak|checking|current\s*account|upi|clearing)\b/.test(
    name
  );
}

function computeCommercialAmounts(lines: CommercialAdvisoryLine[], zeroTax = false) {
  let subtotal = d(0);
  let taxTotal = d(0);
  for (const l of lines) {
    const qty = safeDecimal(l.quantity ?? "1");
    const rate = safeDecimal(l.unitPrice ?? "0");
    const taxPct = zeroTax ? d(0) : safeDecimal(l.taxRatePct ?? "0");
    const sub = roundMoney(qty.times(rate), 2);
    const tax = roundMoney(sub.times(taxPct).dividedBy(100), 2);
    subtotal = subtotal.plus(sub);
    taxTotal = taxTotal.plus(tax);
  }
  const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
  return {
    subtotal: roundMoney(subtotal, 2),
    taxTotal: roundMoney(taxTotal, 2),
    grandTotal,
  };
}

function sortAdvisoryItems(items: AdvisoryItem[]): AdvisoryItem[] {
  const rank: Record<AdvisorySeverity, number> = { BLOCKER: 0, WARNING: 1, TIP: 2 };
  return [...items].sort((a, b) => rank[a.severity] - rank[b.severity]);
}

function evaluateVoucherRules(
  input: VoucherAdvisoryInput,
  regime: SupportedTaxRegime,
  currencyCode: string,
  todayIso: string
): AdvisoryItem[] {
  const items: AdvisoryItem[] = [];
  const lines = input.lines ?? [];
  const totalDr = roundMoney(sumMoney(lines.map((l) => safeDecimal(l.debitAmount))), 2);
  const totalCr = roundMoney(sumMoney(lines.map((l) => safeDecimal(l.creditAmount))), 2);
  const isIndia = regime === "INDIA_GST";
  const narration = (input.narration ?? "").trim();

  // 1. MCA Rule 3(1) Posted Voucher Immutability
  if (
    input.isEditingExisting &&
    input.voucherStatus === "POSTED" &&
    (input.enableEditLogLocked ?? true)
  ) {
    items.push({
      id: "voucher_mca_rule_3_1_immutable",
      severity: "BLOCKER",
      team: "LEGAL",
      title: "Posted Voucher is Immutable (MCA Rule 3(1) Audit Trail Lock)",
      whatToDo:
        "Use the 1-click 'Create Reversal Voucher' action to pass an equal-and-opposite rectification entry preserving the SHA-256 EditLog chain.",
      whatNotToDo:
        "Do NOT attempt to directly overwrite or delete a posted voucher; Indian audit trail rules prohibit silent alteration of posted books.",
      citation: "Companies (Accounts) Rules 2014 — Rule 3(1) & Rule 11(g)",
      autoFix: {
        label: "Create Reversal Voucher",
        patch: { action: "CREATE_REVERSAL" },
      },
    });
  }

  // 2. Period / Module Lock Check
  if (input.isPeriodLocked) {
    items.push({
      id: "voucher_period_locked",
      severity: "BLOCKER",
      team: "LEGAL",
      title: "Posting Date Falls in a Locked / Closed Accounting Period",
      whatToDo:
        input.lockedPeriodReason ||
        "Move the posting date into an OPEN accounting period or request an OWNER/ADMIN to unlock the period with an EditLog audit reason.",
      whatNotToDo:
        "Do NOT backdate entries into a closed financial period after GST/tax returns have been filed.",
      citation: "Internal Financial Controls (ICFR) & Period Cut-Off Policy",
    });
  }

  // 3. Unbalanced Dr / Cr Check
  if (lines.length >= 2 && (totalDr.lte(0) || !totalDr.eq(totalCr))) {
    const diff = totalDr.minus(totalCr).abs();
    items.push({
      id: "voucher_unbalanced",
      severity: "BLOCKER",
      team: "CA",
      title: `Voucher Out of Balance by ${formatCurrency(diff, currencyCode)}`,
      whatToDo: `Ensure total Debits (${formatCurrency(totalDr, currencyCode)}) equal total Credits (${formatCurrency(totalCr, currencyCode)}) before posting.`,
      whatNotToDo: "Do NOT force-post an unbalanced voucher or plug unexplained differences into Suspense A/c.",
      citation: "Double-Entry Bookkeeping Invariant (Ind AS / IFRS / US GAAP)",
    });
  }

  // 4. India Income Tax Sec 40A(3) Cash Payment Limit (> ₹10,000; ₹35,000 transport)
  if (isIndia) {
    const cashCreditTotal = roundMoney(
      sumMoney(lines.filter(isCashLedger).map((l) => safeDecimal(l.creditAmount))),
      2
    );
    const isTransport =
      /\b(transport|freight|lorry|truck|goods\s*carriage|cartage|logistics|transporter)\b/i.test(
        `${narration} ${lines.map((l) => l.accountName ?? "").join(" ")}`
      );
    const limit = isTransport ? d("35000.00") : d("10000.00");
    if (cashCreditTotal.gt(limit)) {
      items.push({
        id: "india_sec_40a3_cash_payment",
        severity: "WARNING",
        team: "CA",
        title: `Cash Payment ${formatCurrency(cashCreditTotal, currencyCode)} Exceeds Sec 40A(3) Limit (${formatCurrency(limit, currencyCode)})`,
        whatToDo: `Route expenditure above ${formatCurrency(limit, currencyCode)} per day per payee through Account Payee Cheque, NEFT, RTGS, IMPS, or UPI to retain 100% Income Tax deductibility.`,
        whatNotToDo: `Do NOT settle business expenses above ${formatCurrency(limit, currencyCode)} in cash (unless covered by Rule 6DD exemptions); 100% of the expense is disallowed u/s 40A(3).`,
        citation: isTransport
          ? "Income Tax Act 1961 — Sec 40A(3) Proviso (₹35,000 Goods Carriage)"
          : "Income Tax Act 1961 — Sec 40A(3) (₹10,000 Cash Limit) & Rule 6DD",
      });
    }

    // 5. India Income Tax Sec 269ST Cash Receipt >= ₹2,00,000 (100% Penalty u/s 271DA)
    const cashDebitTotal = roundMoney(
      sumMoney(lines.filter(isCashLedger).map((l) => safeDecimal(l.debitAmount))),
      2
    );
    if (cashDebitTotal.gte("200000.00") && input.voucherType !== "CONTRA") {
      items.push({
        id: "india_sec_269st_cash_receipt",
        severity: "BLOCKER",
        team: "LEGAL",
        title: `Cash Receipt ${formatCurrency(cashDebitTotal, currencyCode)} Breaches Sec 269ST Limit (₹2,00,000)`,
        whatToDo:
          "Collect receipts of ₹2,00,000 or more strictly via Bank Transfer (NEFT/RTGS/IMPS/UPI) or Account Payee Cheque and credit the Bank ledger instead of Cash.",
        whatNotToDo:
          "Do NOT accept ₹2,00,000 or more in cash in aggregate from a person in a day or for a single transaction/event — attracts 100% penalty u/s 271DA.",
        citation: "Income Tax Act 1961 — Sec 269ST & Sec 271DA (100% Penalty)",
      });
    }
  }

  // 6. Voucher-Type vs Ledger-Nature Checks
  const populatedLines = lines.filter((l) => Boolean(l.accountId || l.accountCode || l.accountName));
  if (populatedLines.length >= 2) {
    if (input.voucherType === "CONTRA") {
      const nonCashBank = populatedLines.filter((l) => !isBankOrCashLedger(l));
      if (nonCashBank.length > 0) {
        items.push({
          id: "voucher_contra_non_cash_bank",
          severity: "WARNING",
          team: "CA",
          title: "Contra Voucher (F4) Contains Non-Cash/Bank Ledger(s)",
          whatToDo:
            "Use Contra (F4) strictly for Cash-to-Bank, Bank-to-Cash, or Bank-to-Bank fund transfers. Switch voucher type to Payment (F5), Receipt (F6), or Journal (F7) for party/expense entries.",
          whatNotToDo:
            "Do NOT book expenses, sales, or vendor settlements inside a Contra voucher — it distorts Cash/Bank Fund Flow reporting.",
          citation: "TallyPrime F4 Contra Discipline & Cash Flow Classification",
          autoFix: {
            label: "Switch to Journal (F7)",
            patch: { voucherType: "JOURNAL" },
          },
        });
      }
    }

    if (input.voucherType === "PAYMENT" || input.voucherType === "RECEIPT") {
      const hasBankOrCash = populatedLines.some(isBankOrCashLedger);
      if (!hasBankOrCash) {
        items.push({
          id: "voucher_pay_rcpt_missing_bank",
          severity: "WARNING",
          team: "CA",
          title: `${input.voucherType === "PAYMENT" ? "Payment (F5)" : "Receipt (F6)"} Voucher Has No Cash/Bank Ledger`,
          whatToDo:
            "Include at least one Cash or Bank ledger line (e.g., 1000 Cash-in-Hand or 1010 Primary Bank) — or change the voucher type to Journal (F7) for non-cash adjustments.",
          whatNotToDo:
            "Do NOT record non-cash accruals or inter-ledger adjustments as Payment/Receipt vouchers.",
          citation: "AS 3 / Ind AS 7 Cash Flow Classification & Voucher Discipline",
          autoFix: {
            label: "Switch to Journal (F7)",
            patch: { voucherType: "JOURNAL" },
          },
        });
      }
    }

    // Unusual Debit to Income or Credit to Expense
    if (["JOURNAL", "PAYMENT", "RECEIPT"].includes(input.voucherType)) {
      const debitIncome = populatedLines.find(
        (l) => l.nature === "INCOME" && safeDecimal(l.debitAmount).gt(0)
      );
      const creditExpense = populatedLines.find(
        (l) => l.nature === "EXPENSE" && safeDecimal(l.creditAmount).gt(0)
      );
      if (debitIncome || creditExpense) {
        items.push({
          id: "voucher_unusual_pnl_side",
          severity: "TIP",
          team: "CA",
          title: debitIncome
            ? `Income Ledger "${debitIncome.accountName ?? debitIncome.accountCode}" is Being Debited`
            : `Expense Ledger "${creditExpense?.accountName ?? creditExpense?.accountCode}" is Being Credited`,
          whatToDo:
            "Confirm this is an intentional reversal, rebate, or expense recovery and state the original reference voucher clearly in the narration (or issue a Credit/Debit Note for GST adjustments).",
          whatNotToDo:
            "Do NOT use a manual Journal debit to Sales Revenue for GST returns — issue a Credit Note (Alt+F6) so GSTR-1 Table 9B (CDNR) stays accurate.",
          citation: "CGST Act Sec 34 (Credit/Debit Notes) & Schedule III P&L",
        });
      }
    }
  }

  // 7. Empty Narration Check
  if (!narration) {
    const suggestedNarration = `Being ${input.voucherType.toLowerCase().replaceAll("_", " ")} entry recorded on ${input.postingDate || todayIso}`;
    items.push({
      id: "voucher_empty_narration",
      severity: "WARNING",
      team: "UX",
      title: "Voucher Narration is Empty",
      whatToDo:
        "Add a clear audit narration referencing invoice/cheque/UTR numbers and business purpose (Tip: press Alt+R to repeat your last narration).",
      whatNotToDo:
        "Do NOT post blank-narration entries that trigger statutory auditor queries during vouching.",
      citation: "SA 500 Audit Evidence & Internal Audit Documentation",
      autoFix: {
        label: "Insert Standard Narration",
        patch: { narration: suggestedNarration },
      },
    });
  }

  // 8. Weekend / Future Posting Date Checks
  if (input.postingDate && /^\d{4}-\d{2}-\d{2}$/.test(input.postingDate)) {
    const dt = new Date(`${input.postingDate}T00:00:00Z`);
    if (!Number.isNaN(dt.getTime())) {
      if (dt.getUTCDay() === 0) {
        items.push({
          id: "voucher_sunday_posting",
          severity: "TIP",
          team: "LEGAL",
          title: `Posting Date (${input.postingDate}) Falls on a Sunday`,
          whatToDo:
            "Verify the transaction genuinely occurred on a Sunday/holiday and document supporting evidence in the narration.",
          whatNotToDo:
            "Do NOT accidentally date weekday entries on Sundays — PrimeCore Audit Tools automatically flag Sunday postings for auditor review.",
          citation: "CAATs Holiday Posting Risk Check (Tally Audit Tools)",
        });
      }
      if (input.postingDate > todayIso && input.entryMode !== "POST_DATED") {
        items.push({
          id: "voucher_future_date",
          severity: "WARNING",
          team: "CA",
          title: `Future Posting Date (${input.postingDate}) in Standard Mode`,
          whatToDo:
            "Mark this entry as Post-Dated (Ctrl+T) so it does not prematurely affect today's Trial Balance, or correct the posting date.",
          whatNotToDo:
            "Do NOT post future-dated vouchers in Standard mode unless intentionally recording an advance cut-off entry.",
          citation: "Accrual Cut-Off Assertion (Ind AS 1 / TallyPrime Ctrl+T)",
          autoFix: {
            label: "Switch to Post-Dated (Ctrl+T)",
            patch: { entryMode: "POST_DATED" },
          },
        });
      }
    }
  }

  return sortAdvisoryItems(items);
}

function evaluateSalesInvoiceRules(
  input: SalesInvoiceAdvisoryInput,
  regime: SupportedTaxRegime,
  currencyCode: string,
  todayIso: string
): AdvisoryItem[] {
  const items: AdvisoryItem[] = [];
  const lines = input.lines ?? [];
  const supplyType = (input.supplyType ?? "").toUpperCase() as IndiaGstSupplyType | "";
  const isZeroTaxSupply = ["EXPWOP", "SEZWOP", "EXEMPT", "NIL_RATED", "NON_GST"].includes(
    supplyType
  );
  const calc = computeCommercialAmounts(lines, isZeroTaxSupply);
  const grandTotal = input.grandTotal ? safeDecimal(input.grandTotal) : calc.grandTotal;
  const taxTotal = input.taxTotal ? safeDecimal(input.taxTotal) : calc.taxTotal;
  const isIndia = regime === "INDIA_GST";

  // 1. Retainer Invoice Guidance
  if (input.invoiceKind === "RETAINER") {
    items.push({
      id: "sales_retainer_liability_guidance",
      severity: "TIP",
      team: "CA",
      title: "Retainer / Advance Invoice — Credited to Liability (2220)",
      whatToDo:
        "Post advance collections to Customer Advances / Retainer Liability (2220) and apply the retainer against the final Tax Invoice once services/goods are delivered.",
      whatNotToDo:
        "Do NOT recognize unearned customer retainer advances directly as Sales Revenue (Ind AS 115 / ASC 606 violation).",
      citation: "Ind AS 115 / ASC 606 Contract Liability & CGST Sec 13(2) Advances on Services",
    });
  }

  // 2. Credit Limit Check
  const creditLimit = safeDecimal(input.creditLimit);
  if (creditLimit.gt(0) && grandTotal.gt(0)) {
    const existing = safeDecimal(input.existingCustomerOutstanding);
    const projected = existing.plus(grandTotal);
    if (projected.gt(creditLimit)) {
      items.push({
        id: "sales_credit_limit_breach",
        severity: "WARNING",
        team: "CA",
        title: `Customer Credit Limit Exceeded (${formatCurrency(projected, currencyCode)} vs Limit ${formatCurrency(creditLimit, currencyCode)})`,
        whatToDo:
          "Collect a Retainer / advance payment or obtain Finance Manager approval before dispatching goods on credit.",
        whatNotToDo:
          "Do NOT ship high-value credit orders over the approved exposure ceiling without documented risk sign-off.",
        citation: "Accounts Receivable Credit Control Policy",
      });
    }
  }

  if (isIndia) {
    // 3. GSTIN Mod-36 Validation
    if (input.sellerGstin) {
      const sellerCheck = validateGstin(input.sellerGstin);
      if (!sellerCheck.valid) {
        items.push({
          id: "sales_invalid_seller_gstin",
          severity: "BLOCKER",
          team: "LEGAL",
          title: "Organization GSTIN Fails Mod-36 Checksum",
          whatToDo:
            "Update your company's 15-character GSTIN in Settings -> Companies before issuing GST Tax Invoices or generating NIC E-Invoices.",
          whatNotToDo:
            "Do NOT issue GST Tax Invoices with a malformed GSTIN — NIC IRP v1.1 and GSTR-1 JSON validation will reject the filing.",
          citation: "CGST Rule 46 & GSTN Mod-36 Specification",
        });
      }
    }

    if (input.buyerGstin && input.buyerGstin.trim().length > 0) {
      const buyerCheck = validateGstin(input.buyerGstin);
      if (!buyerCheck.valid) {
        items.push({
          id: "sales_invalid_buyer_gstin",
          severity: "BLOCKER",
          team: "LEGAL",
          title: `Customer GSTIN "${input.buyerGstin}" is Invalid (${buyerCheck.reason ?? "Checksum mismatch"})`,
          whatToDo:
            "Verify the customer's 15-character GSTIN on the GST Portal and correct it in Customers & Vendors before posting.",
          whatNotToDo:
            "Do NOT file B2B invoices in GSTR-1 with an invalid GSTIN — the buyer will lose GSTR-2B ITC and portal upload will fail.",
          citation: "CGST Rule 46(d) & GSTR-1 B2B Validation",
        });
      }
    }

    // 4. Place of Supply & IGST vs CGST+SGST/UTGST Consistency
    const resolution = resolveIndiaGstSupply({
      sellerGstin: input.sellerGstin,
      buyerGstin: input.buyerGstin,
      placeOfSupply: input.placeOfSupply,
      supplyType: supplyType || undefined,
      invoiceGrandTotal: grandTotal.toFixed(2),
    });

    const sellerCode = extractGstStateCode(input.sellerGstin);
    const posCode = extractGstStateCode(input.placeOfSupply) ?? extractGstStateCode(input.buyerGstin);

    if (
      sellerCode &&
      posCode &&
      !isZeroTaxSupply &&
      input.isInterState !== undefined &&
      input.isInterState !== resolution.isInterState
    ) {
      items.push({
        id: "sales_pos_igst_mismatch",
        severity: "BLOCKER",
        team: "CA",
        title: resolution.isInterState
          ? `Inter-State Supply (${sellerCode} → ${posCode}) Requires IGST`
          : `Intra-State Supply (${sellerCode} → ${posCode}) Requires CGST + ${resolution.isUtgst ? "UTGST" : "SGST"}`,
        whatToDo: resolution.isInterState
          ? `Enable Inter-State (IGST) because Seller State (${sellerCode}) differs from Place of Supply (${posCode}).`
          : `Disable Inter-State so CGST + ${resolution.isUtgst ? "UTGST" : "SGST"} applies within State ${posCode}.`,
        whatNotToDo:
          "Do NOT charge CGST+SGST on inter-state supplies or IGST on intra-state supplies — Sec 77 CGST Act requires refund & re-payment.",
        citation: "IGST Act 2017 Sec 7 & Sec 8; CGST Act Sec 77",
        autoFix: {
          label: resolution.isInterState ? "Switch to Inter-State (IGST)" : "Switch to Intra-State (CGST+SGST)",
          patch: { isInterState: resolution.isInterState },
        },
      });
    }

    // 5. B2CL > ₹1,00,000 Missing Place of Supply (Notification 12/2024-CT)
    const buyerValid = validateGstin(input.buyerGstin).valid;
    if (
      !buyerValid &&
      !isZeroTaxSupply &&
      (input.isInterState || resolution.isInterState) &&
      grandTotal.gt("100000.00") &&
      !posCode
    ) {
      items.push({
        id: "sales_b2cl_missing_pos",
        severity: "BLOCKER",
        team: "CA",
        title: "B2CL Invoice > ₹1,00,000 Missing Place of Supply State Code",
        whatToDo:
          "Record the customer's 2-digit State Code / Place of Supply so GSTR-1 Table 5 (B2CL > ₹1,00,000) reports correctly.",
        whatNotToDo:
          "Do NOT omit Place of Supply on inter-state unregistered invoices exceeding ₹1,00,000 (threshold lowered from ₹2.5L w.e.f. Aug 2024).",
        citation: "Notification No. 12/2024-Central Tax (GSTR-1 B2CL ₹1,00,000 Threshold)",
      });
    }

    // 6. E-Way Bill > ₹50,000 Goods-Only Rule (Exempt Pure SAC 99xxxx)
    const nonEmptyLines = lines.filter((l) => (l.description ?? "").trim().length > 0 || safeDecimal(l.unitPrice).gt(0));
    const allServices =
      nonEmptyLines.length > 0 &&
      nonEmptyLines.every((l) => Boolean(l.hsnSacCode) && isServiceSacCode(l.hsnSacCode));
    const ewb = evaluateEWayBillRules({
      consignmentValue: grandTotal.toFixed(2),
      allLinesAreServices: allServices,
      distanceKm: 50,
    });
    if (ewb.required) {
      items.push({
        id: "sales_eway_bill_required",
        severity: "WARNING",
        team: "LEGAL",
        title: `E-Way Bill Mandatory for Goods Consignment (${formatCurrency(grandTotal, currencyCode)} > ₹50,000)`,
        whatToDo:
          "Generate an E-Way Bill (Part-A & Part-B with transporter/vehicle number) from Reports -> Compliance before dispatching goods.",
        whatNotToDo:
          "Do NOT move goods exceeding ₹50,000 without a valid E-Way Bill — attracts detention & 200% tax penalty u/s 129 CGST Act.",
        citation: "CGST Rule 138 & Sec 129 (E-Way Bill Mandate; Exempt for Pure SAC 99xxxx Services)",
      });
    } else if (allServices && grandTotal.gt("50000.00")) {
      items.push({
        id: "sales_eway_exempt_services",
        severity: "TIP",
        team: "CA",
        title: "E-Way Bill Exempt (Pure Services — SAC 99xxxx)",
        whatToDo:
          "Proceed without generating an E-Way Bill since all line items carry SAC 99xxxx service codes.",
        whatNotToDo: "Do NOT generate unnecessary E-Way Bills for pure services.",
        citation: "CGST Rule 138 (Goods Movement Only)",
      });
    }

    // 7. Missing HSN/SAC
    const missingHsnCount = nonEmptyLines.filter((l) => !validateHsnSac(l.hsnSacCode).valid).length;
    if (missingHsnCount > 0 && input.docKind !== "CHALLAN") {
      items.push({
        id: "sales_missing_hsn_sac",
        severity: "WARNING",
        team: "CA",
        title: `${missingHsnCount} Line(s) Missing Valid 4/6/8-Digit HSN/SAC Code`,
        whatToDo:
          "Populate a valid 4-digit (turnover <= ₹5 Cr) or 6-digit (turnover > ₹5 Cr) HSN/SAC code on every line for GSTR-1 Table 12 (B2B/B2C split).",
        whatNotToDo:
          "Do NOT leave HSN/SAC blank on GST invoices — GSTN enforces mandatory Table 12 HSN validation.",
        citation: "Notification 78/2020-CT & GSTN May 2025 Table 12 B2B/B2C HSN Rules",
      });
    }

    // 8. Outward Reverse Charge Mechanism (Sec 9(3)/9(4))
    if (input.isReverseCharge) {
      items.push({
        id: "sales_outward_rcm",
        severity: "WARNING",
        team: "CA",
        title: "Outward Reverse Charge Supply (RCM) Active",
        whatToDo:
          "Do NOT collect output GST from the customer — PrimeCore automatically sets output tax liability to ₹0.00 and stamps 'Reverse Charge: YES' on the printed invoice.",
        whatNotToDo:
          "Do NOT add GST to the customer receivable or report outward RCM tax as your cash output liability in GSTR-3B.",
        citation: "CGST Act Sec 9(3)/9(4) & CGST Rule 46(p)",
      });
    }

    // 9. Export LUT (EXPWOP / SEZWOP) & Bill of Supply (EXEMPT / NIL_RATED)
    if (supplyType === "EXPWOP" || supplyType === "SEZWOP") {
      const lutExpired = Boolean(input.lutValidUntil && input.lutValidUntil.slice(0, 10) < todayIso);
      items.push({
        id: "sales_export_lut_guidance",
        severity: !input.lutNumber || lutExpired ? "WARNING" : "TIP",
        team: "LEGAL",
        title:
          !input.lutNumber || lutExpired
            ? "Export / SEZ Without Payment of Tax (LUT Missing or Expired)"
            : `Zero-Rated Supply Under LUT (${input.lutNumber})`,
        whatToDo:
          !input.lutNumber || lutExpired
            ? "Record your active FY Letter of Undertaking (Form GST RFD-11) ARN in Settings -> Companies so the mandatory LUT endorsement prints on the export invoice."
            : "Ensure 0% IGST is charged and print the LUT endorsement ('Supply meant for Export/SEZ under LUT without payment of IGST') on the invoice.",
        whatNotToDo:
          "Do NOT charge IGST on EXPWOP/SEZWOP invoices or export without an active LUT for the current financial year.",
        citation: "IGST Act Sec 16(3) & CGST Rule 96A (Form GST RFD-11 LUT)",
      });
    } else if (supplyType === "EXEMPT" || supplyType === "NIL_RATED" || supplyType === "NON_GST") {
      items.push({
        id: "sales_bill_of_supply",
        severity: "TIP",
        team: "LEGAL",
        title: "Exempt / Nil-Rated Supply — Issue 'BILL OF SUPPLY'",
        whatToDo:
          "Charge 0% tax; PrimeCore prints 'BILL OF SUPPLY' in the statutory header per CGST Rule 49 and reports the value in GSTR-3B Table 3.1(c)/(e).",
        whatNotToDo:
          "Do NOT issue a 'TAX INVOICE' or collect GST on exempted/nil-rated supplies.",
        citation: "CGST Act Sec 31(3)(c) & CGST Rule 49 (Bill of Supply)",
      });
    }
  } else if (regime === "US_SALES_TAX") {
    if (taxTotal.isZero() && grandTotal.gt(0) && input.docKind === "INVOICE") {
      items.push({
        id: "us_sales_tax_exemption_tip",
        severity: "TIP",
        team: "CA",
        title: "Zero US Sales Tax Applied — Retain Resale / Exemption Certificate",
        whatToDo:
          "Verify whether economic nexus applies in the buyer's ship-to state and store a valid Resale / Tax Exemption Certificate in Document Vault.",
        whatNotToDo:
          "Do NOT omit state/local sales tax on taxable B2C or non-exempt B2B sales in nexus states.",
        citation: "South Dakota v. Wayfair Economic Nexus & State Sales Tax Rules",
      });
    }
  } else if (regime === "UK_EU_VAT") {
    if (input.isReverseCharge) {
      items.push({
        id: "uk_vat_reverse_charge_tip",
        severity: "TIP",
        team: "CA",
        title: "UK / EU VAT Reverse Charge Invoice",
        whatToDo:
          "Include the customer's valid VAT registration number and 'Reverse charge: customer to account for VAT to HMRC' wording on the VAT invoice.",
        whatNotToDo: "Do NOT charge 20% UK output VAT on zero-rated/reverse-charge B2B cross-border services.",
        citation: "UK VAT Act 1994 & HMRC VAT Notice 700 / MTD VAT",
      });
    }
  }

  return sortAdvisoryItems(items);
}

function evaluateVendorBillRules(
  input: VendorBillAdvisoryInput,
  regime: SupportedTaxRegime,
  currencyCode: string,
  todayIso: string
): AdvisoryItem[] {
  const items: AdvisoryItem[] = [];
  const lines = input.lines ?? [];
  const calc = computeCommercialAmounts(lines, false);
  const subtotal = input.subtotal ? safeDecimal(input.subtotal) : calc.subtotal;
  const taxTotal = input.taxTotal ? safeDecimal(input.taxTotal) : calc.taxTotal;
  const isIndia = regime === "INDIA_GST";

  // 1. Duplicate Vendor Invoice Ref
  if (input.duplicateVendorInvoiceRef) {
    items.push({
      id: "bill_duplicate_vendor_ref",
      severity: "BLOCKER",
      team: "CA",
      title: `Duplicate Vendor Invoice Reference "${input.vendorInvoiceRef}" Detected`,
      whatToDo: `Inspect existing bill ${input.duplicateBillNumber ?? ""} for this vendor before posting to prevent double payment and duplicate ITC claim.`,
      whatNotToDo:
        "Do NOT post the same supplier invoice number twice in the same fiscal year — triggers GST Rule 36 ITC reversal + interest u/s 50.",
      citation: "AP 3-Way Match Duplicate Control & CGST Sec 16(2)",
    });
  }

  if (isIndia) {
    // 2. Section 17(5) Blocked ITC Auto-Detection
    if (!input.isItcBlocked17_5) {
      for (const line of lines) {
        const check = evaluateSection17_5Itc({
          hsnSacCode: line.hsnSacCode,
          description: line.description,
        });
        if (check.isAdvisoryWarning && check.category) {
          items.push({
            id: `bill_sec_17_5_detected_${check.category}`,
            severity: "WARNING",
            team: "CA",
            title: `Potential Sec 17(5) Blocked ITC Detected (${check.category.replaceAll("_", " ")})`,
            whatToDo:
              "Enable 'Sec 17(5) Blocked ITC' so GST is expensed to GL 6400 (Ineligible Input Tax Expense) and reported in GSTR-3B Table 4(B)(1) instead of claiming Input ITC.",
            whatNotToDo:
              "Do NOT claim Input Tax Credit on passenger motor vehicles (<=13 seats), food/catering, club/gym memberships, or personal gifts — attracts 18%/24% interest u/s 50(3).",
            citation: "CGST Act 2017 — Sec 17(5)(a)/(b)/(g)/(h) & GSTR-3B Table 4(B)(1)",
            autoFix: {
              label: "Mark Sec 17(5) Blocked ITC",
              patch: { isItcBlocked17_5: true, blockedItcCategory: check.category },
            },
          });
          break;
        }
      }
    } else {
      items.push({
        id: "bill_sec_17_5_active",
        severity: "TIP",
        team: "CA",
        title: "Sec 17(5) Blocked ITC Enabled — Routing Tax to GL 6400",
        whatToDo:
          "Tax amount will be expensed to GL 6400 (Ineligible Input Tax Expense) and tagged for GSTR-3B Table 4(B)(1) reporting.",
        whatNotToDo: "Do NOT manually journal this tax back into Input GST Receivable (1200).",
        citation: "CGST Act 2017 — Sec 17(5) & Schedule III Expense Classification",
      });
    }

    // 3. Inward Reverse Charge Mechanism (Sec 9(3)/9(4))
    if (input.isReverseCharge) {
      items.push({
        id: "bill_inward_rcm_cash_discharge",
        severity: "WARNING",
        team: "CA",
        title: "Inward RCM Active — Cash-Only Discharge via GL 2105",
        whatToDo:
          "Pay the vendor ONLY the taxable subtotal; discharge the RCM GST liability (credited to GL 2105) 100% in cash under GSTR-3B Table 3.1(d), then claim eligible ITC in Table 4(A)(3).",
        whatNotToDo:
          "Do NOT pay GST to the RCM supplier or attempt to offset RCM output liability using your Input Tax Credit ledger (prohibited u/s 49(4)).",
        citation: "CGST Act Sec 9(3)/9(4), Sec 49(4) & GSTR-3B Table 3.1(d) / 4(A)(3)",
      });
    }

    // 4. AP Vendor TDS (CBDT Cir 23/2017 Excl. GST + Sec 206AA 20% Missing PAN + Thresholds)
    const derivedPan =
      input.vendorPan?.trim() ||
      (input.sellerGstin && input.sellerGstin.trim().length === 15
        ? input.sellerGstin.trim().slice(2, 12)
        : "");
    const panValid = validatePan(derivedPan);

    if (input.tdsSection && input.tdsSection in INDIA_TDS_SECTIONS) {
      const tdsCalc = computeVendorTds({
        sectionCode: input.tdsSection as IndiaTdsSectionCode,
        taxableAmountExcludingGst: subtotal.toFixed(2),
        ytdVendorTaxableTotal: input.ytdVendorTaxableTotal ?? "0",
        vendorPan: derivedPan,
        overrideRatePercent: input.tdsRatePct || undefined,
        forceDeduct: Boolean(input.tdsRatePct),
      });

      if (tdsCalc.section206AAApplied) {
        items.push({
          id: "bill_tds_206aa_missing_pan",
          severity: "WARNING",
          team: "CA",
          title: `Vendor PAN Missing/Invalid — Sec 206AA ${tdsCalc.appliedRatePercent}% Penal TDS Applies`,
          whatToDo: `Collect the vendor's valid 10-character PAN before booking, or deduct ${tdsCalc.appliedRatePercent}% TDS (${formatCurrency(tdsCalc.tdsAmount, currencyCode)}) strictly on taxable subtotal excluding GST into GL 2157.`,
          whatNotToDo:
            "Do NOT deduct normal 1%/2%/10% TDS without a valid PAN (triggers short-deduction default u/s 201), and NEVER include GST in the TDS base.",
          citation: "Income Tax Act Sec 206AA & CBDT Circular No. 23/2017",
        });
      } else if (tdsCalc.tdsApplicable) {
        items.push({
          id: "bill_tds_cir_23_2017_confirmed",
          severity: "TIP",
          team: "CA",
          title: `AP TDS ${tdsCalc.statutorySection} @ ${tdsCalc.appliedRatePercent}% = ${formatCurrency(tdsCalc.tdsAmount, currencyCode)} (Excl. GST)`,
          whatToDo:
            "TDS is computed strictly on the taxable subtotal (excluding GST) per CBDT Circular 23/2017 and routed to GL 2157 (Vendor TDS Payable / Form 26Q).",
          whatNotToDo:
            "Do NOT deduct TDS on the GST component or delay depositing challan ITNS 281 beyond the 7th of the following month.",
          citation: `Income Tax Act Sec ${tdsCalc.statutorySection}, Sec 288B & CBDT Cir 23/2017`,
        });
      }
    } else if (subtotal.gt("30000.00")) {
      items.push({
        id: "bill_tds_threshold_check",
        severity: "WARNING",
        team: "CA",
        title: `Vendor Bill Subtotal (${formatCurrency(subtotal, currencyCode)}) Exceeds ₹30,000 — Verify AP TDS`,
        whatToDo: `Select the applicable TDS section (194C > ₹30k/₹1L, 194H > ₹20k, 194J > ₹50k, 194I > ₹50k/mo, 194Q > ₹50L) and deduct strictly on taxable value excluding GST${!panValid ? " (Note: vendor PAN is missing — Sec 206AA 20% applies)" : ""}.`,
        whatNotToDo:
          "Do NOT skip TDS on contractor/professional/rent bills — non-deduction triggers 30% expense disallowance u/s 40(a)(ia) + 1%–1.5%/month interest u/s 201(1A).",
        citation: "Income Tax Act Sec 194C/194H/194I/194J/194Q, Sec 40(a)(ia) & CBDT Cir 23/2017",
      });
    }

    // 5. MSME Section 43B(h) 15/45-Day Check
    if (input.msmeUdyamNumber && input.billDate && input.dueDate) {
      const msme = evaluateMsme43BhCompliance({
        msmeUdyamNumber: input.msmeUdyamNumber,
        msmeCategory: input.msmeCategory ?? "MICRO",
        billDate: input.billDate,
        dueDate: input.dueDate,
        hasWrittenAgreement: input.hasWrittenAgreement,
        writtenAgreementDays: input.writtenAgreementDays,
        asOfDate: new Date(`${todayIso}T00:00:00Z`),
      });
      if (msme.applicable && (msme.dueDateExceedsLimit || msme.atRiskFor43BhDisallowance)) {
        items.push({
          id: "bill_msme_43bh_violation",
          severity: "WARNING",
          team: "LEGAL",
          title: `MSME Sec 43B(h) Limit Breached (Max ${msme.statutoryMaxDays} Days -> ${msme.maxAllowedDueDate})`,
          whatToDo: `Cap the payment due date to ${msme.maxAllowedDueDate} (${msme.statutoryMaxDays} days under MSMED Act Sec 15) and settle before financial year-end to preserve Income Tax deduction.`,
          whatNotToDo:
            "Do NOT leave Micro/Small supplier bills unpaid beyond 15/45 days — disallowed u/s 43B(h) until actual payment and attracts 3x RBI bank rate compound interest u/s 16.",
          citation: "Income Tax Act Sec 43B(h) & MSMED Act 2006 Sec 15 / 16",
          autoFix: msme.maxAllowedDueDate
            ? {
                label: `Cap Due Date to ${msme.maxAllowedDueDate}`,
                patch: { dueDate: msme.maxAllowedDueDate },
              }
            : undefined,
        });
      }
    }

    // 6. Supplier GSTIN Check when ITC > 0
    if (taxTotal.gt(0) && !input.isReverseCharge && !validateGstin(input.sellerGstin).valid) {
      items.push({
        id: "bill_supplier_gstin_missing_itc",
        severity: "WARNING",
        team: "CA",
        title: "Supplier GSTIN Missing or Invalid on Bill Claiming Input ITC",
        whatToDo:
          "Update the vendor's valid 15-character GSTIN so this bill reconciles in GSTR-2B / IMS, or toggle Inward RCM if purchasing notified supplies from an unregistered supplier.",
        whatNotToDo:
          "Do NOT claim Input GST Credit (Sec 16(2)(aa)) unless the invoice reflects in GSTR-2B from a GST-registered supplier.",
        citation: "CGST Act Sec 16(2)(aa) & Rule 36(4) GSTR-2B Matching",
      });
    }
  } else if (regime === "US_SALES_TAX") {
    if (subtotal.gte("600.00")) {
      items.push({
        id: "us_1099_nec_w9_reminder",
        severity: "TIP",
        team: "CA",
        title: "US Vendor Spend >= $600 — Verify Form W-9 & 1099-NEC Tracking",
        whatToDo:
          "Collect a signed IRS Form W-9 (TIN/EIN) before issuing payment if this vendor is a non-corporate service provider.",
        whatNotToDo:
          "Do NOT pay reportable US contractors >= $600/year without W-9 backup withholding verification (24% IRS backup withholding risk).",
        citation: "IRS Form 1099-NEC ($600 Cash-Paid Threshold) & IRC Sec 3406",
      });
    }
  } else if (regime === "UK_EU_VAT") {
    if (input.isReverseCharge) {
      items.push({
        id: "uk_inward_rcm_box1_box4",
        severity: "TIP",
        team: "CA",
        title: "UK Reverse Charge / Postponed VAT — Boxes 1 & 4",
        whatToDo:
          "PrimeCore automatically reports Reverse Charge VAT in both Box 1 (Output VAT) and Box 4 (Input VAT Reclaimed) on your HMRC MTD VAT return.",
        whatNotToDo: "Do NOT reclaim VAT on non-recoverable UK entertaining expenses.",
        citation: "HMRC MTD VAT Notice 700/12 (Boxes 1 & 4 Reverse Charge)",
      });
    }
  }

  return sortAdvisoryItems(items);
}

function evaluatePosSaleRules(
  input: PosSaleAdvisoryInput,
  regime: SupportedTaxRegime,
  currencyCode: string
): AdvisoryItem[] {
  const items: AdvisoryItem[] = [];
  const grandTotal = safeDecimal(input.grandTotal);
  const cash = safeDecimal(input.cashTender);
  const card = safeDecimal(input.cardTender);
  const upi = safeDecimal(input.upiTender);
  const wallet = safeDecimal(input.walletTender);
  const bank = safeDecimal(input.bankTender);
  const tenderSum = roundMoney(cash.plus(card).plus(upi).plus(wallet).plus(bank), 2);
  const delta = roundMoney(tenderSum.minus(grandTotal), 2);

  // 1. India Sec 269ST Cash Tender >= ₹2,00,000
  if (regime === "INDIA_GST" && cash.gte("200000.00")) {
    const suggestedCash = d("199999.00");
    const suggestedUpi = roundMoney(grandTotal.minus(suggestedCash), 2);
    items.push({
      id: "pos_india_sec_269st_cash_limit",
      severity: "BLOCKER",
      team: "LEGAL",
      title: `POS Cash Tender (${formatCurrency(cash, currencyCode)}) Breaches Sec 269ST (₹2,00,000)`,
      whatToDo:
        "Switch this sale's tender to UPI, Card, or Bank Transfer — or cap cash strictly below ₹2,00,000 and collect the remainder via digital payment.",
      whatNotToDo:
        "Do NOT accept ₹2,00,000 or more in cash on a retail sale — attracts a 100% penalty u/s 271DA Income Tax Act.",
      citation: "Income Tax Act 1961 — Sec 269ST & Sec 271DA",
      autoFix:
        grandTotal.gte("200000.00")
          ? {
              label: "Move Excess Tender to UPI",
              patch: {
                cashTender: "0",
                upiTender: toMoneyString(grandTotal),
                cardTender: "0",
                walletTender: "0",
                bankTender: "0",
              },
            }
          : suggestedUpi.gt(0)
            ? {
                label: "Split Cash + UPI Safely",
                patch: { cashTender: toMoneyString(suggestedCash), upiTender: toMoneyString(suggestedUpi) },
              }
            : undefined,
    });
  }

  // 2. Split-Tender Delta Mismatch
  if (grandTotal.gt(0) && !delta.isZero()) {
    items.push({
      id: "pos_split_tender_mismatch",
      severity: "BLOCKER",
      team: "CA",
      title: `Split-Tender Mismatch by ${delta.gt(0) ? "+" : ""}${formatCurrency(delta, currencyCode)}`,
      whatToDo: `Adjust Cash/Card/UPI/Wallet/Bank tenders so the tendered sum (${formatCurrency(tenderSum, currencyCode)}) exactly matches Grand Total (${formatCurrency(grandTotal, currencyCode)}).`,
      whatNotToDo:
        "Do NOT complete checkout with an unbalanced tender split — POS double-entry voucher posting requires Dr Tenders === Cr Sales + Output Tax.",
      citation: "Retail POS Cash Control & Double-Entry Invariant",
      autoFix: {
        label: "Balance Tender to Exact Total",
        patch:
          regime === "INDIA_GST" && grandTotal.gte("200000.00")
            ? { cashTender: "0", upiTender: toMoneyString(grandTotal), cardTender: "0", walletTender: "0", bankTender: "0" }
            : { cashTender: toMoneyString(grandTotal), cardTender: "0", upiTender: "0", walletTender: "0", bankTender: "0" },
      },
    });
  }

  // 3. Cash-Drawer Closing Variance
  if (input.expectedCash !== undefined && input.closingFloat !== undefined) {
    const exp = safeDecimal(input.expectedCash);
    const actual = safeDecimal(input.closingFloat);
    const variance = roundMoney(actual.minus(exp), 2);
    if (!variance.isZero()) {
      items.push({
        id: "pos_cash_drawer_variance",
        severity: "WARNING",
        team: "CA",
        title: `Cash Drawer Shift Variance: ${variance.gt(0) ? "+" : ""}${formatCurrency(variance, currencyCode)}`,
        whatToDo:
          "Recount the physical till against Opening Float + Cash Sales before closing the shift, and record any unexplained shortage/overage in Cash Short/Over.",
        whatNotToDo:
          "Do NOT silently ignore recurring till variances without supervisor sign-off.",
        citation: "Retail Cash Drawer Internal Controls",
      });
    }
  }

  // 4. Low / Negative Stock Warning
  if (input.lowStockItems && input.lowStockItems.length > 0) {
    const list = input.lowStockItems
      .slice(0, 3)
      .map((i) => `${i.sku} (avail ${i.availableQty}, req ${i.requestedQty})`)
      .join(", ");
    items.push({
      id: "pos_low_negative_stock",
      severity: "WARNING",
      team: "IT",
      title: `${input.lowStockItems.length} Cart SKU(s) Below Available Store Stock`,
      whatToDo: `Verify physical stock on hand or post a Stock Transfer / GRN before checkout: ${list}.`,
      whatNotToDo:
        "Do NOT let FIFO/Weighted-Average stock drop negative — it distorts COGS valuation and triggers Exception Reports.",
      citation: "Ind AS 2 / IAS 2 Inventory Valuation & Exception Controls",
    });
  }

  return sortAdvisoryItems(items);
}

function evaluatePayrollRunRules(
  input: PayrollRunAdvisoryInput,
  regime: SupportedTaxRegime,
  currencyCode: string,
  todayIso: string
): AdvisoryItem[] {
  const items: AdvisoryItem[] = [];
  const people = input.people ?? [];

  // 1. Critical GL Routing Guardrail (2150 Statutory Payables & 2300 Net Salaries Payable)
  if (
    input.statutoryPayableCode === "2100" ||
    input.salaryPayableCode === "1010" ||
    input.salaryPayableCode === "1000"
  ) {
    items.push({
      id: "payroll_wrong_gl_routing",
      severity: "BLOCKER",
      team: "CA",
      title: "Payroll GL Routing Misconfigured (Avoid 2100 GST / 1010 Bank on Accrual)",
      whatToDo:
        "Route statutory payroll deductions to GL 2150 (Statutory Payroll Payables) and net salaries to GL 2300 (Net Salaries Payable); clear GL 2300 against 1010 Bank only on Disburse.",
      whatNotToDo:
        "Do NOT credit EPF/ESI/PT/TDS into 2100 Output GST Payable or credit 1010 Bank directly on payroll accrual before bank transfer.",
      citation: "Schedule III Current Liabilities & Payroll Accrual Control",
    });
  }

  if (regime === "INDIA_GST") {
    const missingPan = people.filter((p) => !validatePan(p.pan));
    const missingUan = people.filter((p) => p.epfApplicable && !(p.uanNumber ?? "").trim());
    const missingEsi = people.filter((p) => p.esiApplicable && !(p.esiNumber ?? "").trim());
    const missingBank = people.filter(
      (p) => !(p.bankAccountNumber ?? "").trim() || !(p.ifscCode ?? "").trim()
    );
    const highEpfCeiling = people.filter(
      (p) => p.epfApplicable && safeDecimal(p.epfWageCeiling).gt("15000.00")
    );
    const esiBoundary = people.filter(
      (p) =>
        p.workerType !== "CONTRACTOR" &&
        !p.esiApplicable &&
        safeDecimal(p.monthlyCtcOrFee).gt(0) &&
        safeDecimal(p.monthlyCtcOrFee).lte("21000.00")
    );

    const refDate = new Date(`${todayIso}T00:00:00Z`);
    const gratuityEligible = people.filter((p) => {
      if (!p.dateOfJoining || p.workerType === "CONTRACTOR") return false;
      const doj = new Date(p.dateOfJoining);
      if (Number.isNaN(doj.getTime())) return false;
      const years = (refDate.getTime() - doj.getTime()) / (365.25 * 86400_000);
      return years >= 4.65; // 4 years 240 days statutory gratuity eligibility threshold
    });

    if (missingPan.length > 0) {
      items.push({
        id: "payroll_india_missing_pan",
        severity: "WARNING",
        team: "CA",
        title: `${missingPan.length} Employee/Contractor(s) Missing Valid PAN — 20% Penal TDS Risk`,
        whatToDo: `Update valid 10-character PANs in Employees & Revisions (${missingPan.slice(0, 3).map((p) => p.employeeCode).join(", ")}) before generating Form 24Q / 26Q.`,
        whatNotToDo:
          "Do NOT file Form 24Q with PANNOTAVBL at lower slab rates — Sec 206AA mandates minimum 20% TDS whenever PAN is absent.",
        citation: "Income Tax Act Sec 192 & Sec 206AA (20% Missing PAN Rate)",
      });
    }

    if (missingUan.length > 0 || missingEsi.length > 0 || missingBank.length > 0) {
      const parts: string[] = [];
      if (missingUan.length > 0) parts.push(`${missingUan.length} missing UAN`);
      if (missingEsi.length > 0) parts.push(`${missingEsi.length} missing ESIC IP#`);
      if (missingBank.length > 0) parts.push(`${missingBank.length} missing Bank/IFSC`);
      items.push({
        id: "payroll_india_missing_statutory_ids",
        severity: "WARNING",
        team: "LEGAL",
        title: `Incomplete Statutory / Bank Master Data (${parts.join(" · ")})`,
        whatToDo:
          "Populate UAN, ESIC IP numbers, and Bank Account/IFSC in People -> Employees before exporting EPF ECR, ESIC Challan, or Bank Salary Advice CSV.",
        whatNotToDo:
          "Do NOT upload EPF ECR text files or bank payout CSVs with blank UAN or IFSC codes — EPFO & NEFT batch processing will reject those rows.",
        citation: "EPFO ECR v2.0 & ESIC Portal Compliance Standards",
      });
    }

    if (highEpfCeiling.length > 0) {
      items.push({
        id: "payroll_india_epf_ceiling_note",
        severity: "TIP",
        team: "CA",
        title: `EPF Ceiling Above ₹15,000 Configured for ${highEpfCeiling.length} Staff`,
        whatToDo:
          "Confirm voluntary higher-PF contribution election; EPS (8.33%) remains strictly capped at ₹1,250/mo (₹15,000 ceiling) and EDLI (0.50%) at ₹75/mo, with excess employer share routed to EPF A/c 1.",
        whatNotToDo:
          "Do NOT compute EPS 8.33% or EDLI 0.50% above the ₹15,000 statutory ceiling (EPFO rejects excess EPS).",
        citation: "EPF & MP Act 1952 — Para 26A & EPS 1995 Statutory ₹15,000 Cap",
      });
    } else {
      items.push({
        id: "payroll_india_epf_esi_checklist",
        severity: "TIP",
        team: "CA",
        title: "India Payroll Statutory Checklist (EPF ₹15k Cap · ESI 6-Month Lock · Sec 192)",
        whatToDo:
          "Verify EPF 12% EE / 13% ER split (EPS capped ₹1,250, EDLI ₹75, Admin 0.50%), ESI 0.75% EE / 3.25% ER rounded UP (ceil) with Apr–Sep / Oct–Mar contribution-period lock, and state PT slabs.",
        whatNotToDo:
          "Do NOT drop ESI mid-contribution period if an employee's salary crosses ₹21,000 (₹25,000 disabled) after Apr 1 / Oct 1.",
        citation: "EPF Act 1952, ESI Act 1948 Sec 2(9) & Finance Act 2025 Sec 115BAC",
      });
    }

    if (esiBoundary.length > 0) {
      items.push({
        id: "payroll_india_esi_eligibility",
        severity: "WARNING",
        team: "LEGAL",
        title: `${esiBoundary.length} Employee(s) Earn <= ₹21,000/mo With ESI Disabled`,
        whatToDo: `Review ESI applicability for ${esiBoundary.slice(0, 3).map((p) => p.employeeCode).join(", ")} if your establishment is covered under ESIC (>=10 employees).`,
        whatNotToDo:
          "Do NOT omit eligible <= ₹21,000 (<= ₹25,000 PwD) employees from ESIC coverage — attracts retrospective employer+employee recovery & damages.",
        citation: "ESI Act 1948 — ₹21,000 / ₹25,000 Wage Limit",
      });
    }

    if (gratuityEligible.length > 0 || input.runType === "FULL_AND_FINAL") {
      items.push({
        id: "payroll_india_gratuity_check",
        severity: "TIP",
        team: "CA",
        title:
          input.runType === "FULL_AND_FINAL"
            ? "Full & Final Run — Verify Statutory Gratuity (5 Yrs / 4 Yrs 240 Days)"
            : `${gratuityEligible.length} Employee(s) Reached Gratuity Eligibility Threshold`,
        whatToDo:
          "Calculate gratuity as (Last Drawn Basic + DA) × 15/26 × completed years (exempt u/s 10(10) up to ₹20,00,000) and accrue monthly Provision for Gratuity (2400).",
        whatNotToDo:
          "Do NOT divide by 30 days instead of 26 working days when computing statutory gratuity payout.",
        citation: "Payment of Gratuity Act 1972 Sec 4 & Income Tax Act Sec 10(10)",
      });
    }
  } else if (regime === "US_SALES_TAX") {
    items.push({
      id: "payroll_us_fica_1099_checklist",
      severity: "TIP",
      team: "CA",
      title: `US Payroll & 1099-NEC Statutory Checklist (${currencyCode})`,
      whatToDo:
        "Verify FICA Social Security (6.2% EE/ER up to annual wage base $176,100/$184,500), Medicare (1.45% EE/ER + 0.9% Addl > $200k), FUTA (0.6% ER on first $7k), IRS Pub 15-T FITW, and Form 1099-NEC ($600 cash-paid contractors).",
      whatNotToDo:
        "Do NOT deduct pre-tax 401(k) deferrals from FICA wages (401(k) reduces FITW only, never Social Security/Medicare) or mix W-2 employees with 1099-NEC contractors.",
      citation: "IRC FICA / FUTA, IRS Pub 15-T & Form 1099-NEC",
    });
  } else if (regime === "UK_EU_VAT") {
    items.push({
      id: "payroll_uk_paye_ni_checklist",
      severity: "TIP",
      team: "CA",
      title: `UK HMRC PAYE & 15% Employer NI Checklist (${currencyCode})`,
      whatToDo:
        "Apply PAYE tax code (default 1257L £12,570), Class 1 Employee NI (8% £12,570–£50,270, 2% above), Class 1 Employer NI at 15% above the £5,000 Secondary Threshold (w.e.f. Apr 2025), and Auto-Enrolment Pension (5% EE / 3% ER).",
      whatNotToDo:
        "Do NOT use legacy 13.8% Employer NI or £9,100 Secondary Threshold for 2025-26 / 2026-27 tax years.",
      citation: "HMRC PAYE RTI, UK Autumn Budget 2024 (15% ER NI / £5,000 ST) & Pensions Act 2008",
    });
  }

  return sortAdvisoryItems(items);
}

function evaluateCompanyLifecycleRules(
  input: CompanyLifecycleAdvisoryInput,
  regime: SupportedTaxRegime,
  todayIso: string
): AdvisoryItem[] {
  const items: AdvisoryItem[] = [];
  const isIndia = regime === "INDIA_GST";

  // 1. India GSTIN Mod-36 & GSTIN vs Embedded PAN Consistency
  if (isIndia && input.gstin && input.gstin.trim()) {
    const check = validateGstin(input.gstin);
    if (!check.valid) {
      items.push({
        id: "company_gstin_mod36_invalid",
        severity: "BLOCKER",
        team: "LEGAL",
        title: `GSTIN "${input.gstin}" Fails Mod-36 Validation`,
        whatToDo: `Correct the 15-character GSTIN (${check.reason ?? "invalid format/checksum"}) before saving.`,
        whatNotToDo: "Do NOT save an invalid GSTIN — E-Invoice, E-Way Bill, and GSTR-1/3B filings will fail.",
        citation: "CGST Act Sec 25 & GSTN Mod-36 Checksum",
      });
    } else if (input.pan && input.pan.trim() && check.pan && input.pan.trim().toUpperCase() !== check.pan) {
      items.push({
        id: "company_gstin_pan_mismatch",
        severity: "BLOCKER",
        team: "LEGAL",
        title: `PAN (${input.pan.trim().toUpperCase()}) Does Not Match Embedded GSTIN PAN (${check.pan})`,
        whatToDo: `Set company PAN to "${check.pan}" (characters 3–12 of your validated GSTIN) for statutory consistency.`,
        whatNotToDo:
          "Do NOT maintain mismatched PAN and GSTIN values across GST and Income Tax (TDS/Form 24Q/26Q) returns.",
        citation: "CGST Act Sec 25(6) PAN-Based GSTIN Structure",
        autoFix: {
          label: `Sync PAN to ${check.pan}`,
          patch: { pan: check.pan },
        },
      });
    }
  }

  // 2. Missing TAN Check (Form 24Q / 26Q)
  if (isIndia && (!input.tan || !validateTan(input.tan))) {
    items.push({
      id: "company_india_missing_tan",
      severity: "WARNING",
      team: "CA",
      title: input.tan ? `Invalid TAN Format "${input.tan}"` : "Company TAN Not Configured (Required for Form 24Q / 26Q)",
      whatToDo:
        "Enter your 10-character Tax Deduction Account Number (e.g., MUMA12345B) in Alter Company so Protean FVU TDS returns validate cleanly.",
      whatNotToDo:
        "Do NOT substitute PAN for TAN on TRACES TDS filings — Sec 272BB levies ₹10,000 penalty for failure to obtain/quote TAN.",
      citation: "Income Tax Act Sec 203A & Sec 272BB (Mandatory TAN)",
    });
  }

  // 3. LUT Validity Check
  if (isIndia && input.lutNumber && input.lutValidUntil && input.lutValidUntil.slice(0, 10) < todayIso) {
    items.push({
      id: "company_india_lut_expired",
      severity: "WARNING",
      team: "LEGAL",
      title: `Export LUT (${input.lutNumber}) Expired on ${input.lutValidUntil.slice(0, 10)}`,
      whatToDo:
        "Renew Form GST RFD-11 on the GST Portal for the current Financial Year and update LUT Valid Until before raising EXPWOP/SEZWOP export invoices.",
      whatNotToDo: "Do NOT issue zero-rated LUT export invoices against an expired prior-FY LUT.",
      citation: "CGST Rule 96A (Annual Financial Year LUT Renewal)",
    });
  }

  // 4. Mid-FY Tax Regime Change Warning
  if (input.changingTaxRegimeMidFy) {
    items.push({
      id: "company_mid_fy_regime_change",
      severity: "WARNING",
      team: "CA",
      title: "Switching Tax Regime Mid-Financial Year",
      whatToDo:
        "Create a separate company workspace for a foreign subsidiary (India GST vs US Sales Tax vs UK VAT) and consolidate them using a Group Company instead of flipping regimes mid-FY.",
      whatNotToDo:
        "Do NOT switch tax regimes on a company with mixed posted GST/VAT vouchers in the same fiscal year — statutory return tables will diverge.",
      citation: "Multi-Jurisdiction Entity Separation & Group Consolidation Best Practice",
    });
  }

  // 5. Shut / Archive / Delete Statutory Checklist
  const postedCount = input.postedVouchersCount ?? 0;
  if (input.action === "DELETE" && postedCount > 0) {
    items.push({
      id: "company_delete_blocked_posted_books",
      severity: "BLOCKER",
      team: "LEGAL",
      title: `Hard-Delete Blocked: Company Has ${postedCount} Posted Voucher(s)`,
      whatToDo:
        "Use Shut Company (Ctrl+F3) to unload from active workspace, or Archive to move into the Read-Only Statutory Vault (423 Locked) preserving reports, backups, and MCA EditLogs.",
      whatNotToDo:
        "Do NOT permanently delete books of account before the 8-year Companies Act / 6-year GST statutory retention window expires.",
      citation: "Companies Act 2013 Sec 128(5) (8 Years) & CGST Act Sec 36 (72 Months)",
    });
  } else if (input.action === "DELETE" && (input.strandedUsersCount ?? 0) > 0) {
    items.push({
      id: "company_delete_stranded_users",
      severity: "BLOCKER",
      team: "IT",
      title: `Cascade-Safe Guard: ${input.strandedUsersCount} User(s) Have No Fallback Active Company`,
      whatToDo:
        "Grant those users membership in another ACTIVE company first so PrimeCore can atomically reassign them without losing user accounts.",
      whatNotToDo:
        "Do NOT cascade-delete User accounts along with an empty/sandbox company.",
      citation: "PrimeCore Cascade-Safe Multi-Tenant Integrity Invariant",
    });
  } else {
    items.push({
      id: "company_lifecycle_statutory_checklist",
      severity: "TIP",
      team: "LEGAL",
      title: "Company Lifecycle Guide: Shut (Ctrl+F3) vs Archive Vault vs Safe Delete",
      whatToDo:
        "Use Shut (Ctrl+F3) to temporarily unload a company (zero data loss, instant re-open), Archive for read-only 8-year MCA/GST statutory vaults, FY Split (Alt+Y) for new financial year rollovers, and Safe Delete strictly for empty sandbox companies (0 posted vouchers).",
      whatNotToDo:
        "Do NOT delete live companies with posted vouchers or skip downloading an encrypted AES-256-GCM backup before major structural changes.",
      citation: "Companies Act 2013 Sec 128(5), CGST Sec 36 & TallyPrime Alt+K / Alt+Y Parity",
    });
  }

  return sortAdvisoryItems(items);
}

function evaluateFiscalYearCloseRules(
  input: FiscalYearCloseAdvisoryInput,
  regime: SupportedTaxRegime
): AdvisoryItem[] {
  const items: AdvisoryItem[] = [];

  if (input.trialBalanceBalanced === false) {
    items.push({
      id: "fy_close_tb_unbalanced",
      severity: "BLOCKER",
      team: "CA",
      title: "Trial Balance is Out of Balance — Do NOT Close Fiscal Year",
      whatToDo:
        "Run Reports -> Verification Reports and locate any unbalanced or corrupted opening/voucher entries before closing the financial year.",
      whatNotToDo: "Do NOT close a fiscal year or execute Alt+Y FY Split while Total Dr !== Total Cr.",
      citation: "Companies Act 2013 Schedule III & Double-Entry Integrity",
    });
  }

  if ((input.draftVouchersCount ?? 0) > 0 || (input.pendingApprovalsCount ?? 0) > 0) {
    items.push({
      id: "fy_close_open_drafts",
      severity: "WARNING",
      team: "CA",
      title: `Open Drafts (${input.draftVouchersCount ?? 0}) / Pending Approvals (${input.pendingApprovalsCount ?? 0})`,
      whatToDo:
        "Post, approve, or cancel all Draft / Optional / Pending-Approval vouchers before locking periods and closing the fiscal year.",
      whatNotToDo:
        "Do NOT leave unapproved vouchers stranded in a closed period where approvers cannot post them.",
      citation: "Year-End Cut-Off & Maker-Checker Governance",
    });
  }

  if ((input.unmatchedBankLinesCount ?? 0) > 0) {
    items.push({
      id: "fy_close_unreconciled_bank",
      severity: "WARNING",
      team: "CA",
      title: `${input.unmatchedBankLinesCount} Unreconciled Bank Statement Line(s)`,
      whatToDo:
        "Complete Bank Reconciliation (match or Quick-Categorize unmatched bank fees/interest/receipts) so Closing Bank Balance matches the bank statement as of March 31 / Dec 31.",
      whatNotToDo:
        "Do NOT finalize Balance Sheet Cash & Bank balances with unreconciled bank feed items.",
      citation: "SA 501 / Bank Reconciliation Audit Assertion",
    });
  }

  if (regime === "INDIA_GST" && (input.overdueMsmeBillsCount ?? 0) > 0) {
    items.push({
      id: "fy_close_msme_43bh_disallowance",
      severity: "WARNING",
      team: "LEGAL",
      title: `${input.overdueMsmeBillsCount} Overdue MSME Micro/Small Supplier Bill(s) at Risk u/s 43B(h)`,
      whatToDo:
        "Settle overdue Micro & Small enterprise payables before March 31 to avoid Income Tax disallowance u/s 43B(h) and disclose Schedule III MSME ageing accurately.",
      whatNotToDo:
        "Do NOT overlook MSME UDYAM payables > 15/45 days when finalizing FY tax computations.",
      citation: "Income Tax Act Sec 43B(h) & Companies Act Schedule III MSME Disclosure",
    });
  }

  items.push({
    id: "fy_close_readiness_checklist",
    severity: "TIP",
    team: "CA",
    title: "Pre-FY-Close & Period Lock Statutory Checklist",
    whatToDo:
      "1) Run final Schedule II Fixed Asset Depreciation & Forex Revaluation; 2) Reconcile GSTR-1/2B/3B or VAT/Sales Tax returns; 3) Soft-lock then Close all 12 periods; 4) Download an encrypted AES-256-GCM backup snapshot (incl. EditLogs); 5) Create next FY or run Alt+Y FY Split.",
    whatNotToDo:
      "Do NOT reopen closed periods without a documented audit reason logged to the immutable SHA-256 EditLog.",
    citation: "Companies Act 2013 Rule 3(1), Schedule II/III & Tax Audit Readiness",
  });

  return sortAdvisoryItems(items);
}

/**
 * Pure deterministic decimal.js accounting, tax, legal, IT & UX advisory evaluator.
 * Safe for both zero-latency client-side form evaluation and server-side DB-enriched API evaluation.
 */
export function evaluateAccountingAdvisory(
  input: AdvisoryEvaluationInput
): AdvisoryEvaluationResult {
  const currencyCode =
    input.currencyCode ??
    (input.regime === "INDIA_GST" ? "INR" : input.regime === "UK_EU_VAT" ? "GBP" : "USD");
  const todayIso = input.todayIso ?? new Date().toISOString().slice(0, 10);

  let items: AdvisoryItem[] = [];
  switch (input.context) {
    case "VOUCHER":
      items = evaluateVoucherRules(
        input.voucher ?? { voucherType: "JOURNAL", lines: [] },
        input.regime,
        currencyCode,
        todayIso
      );
      break;
    case "SALES_INVOICE":
      items = evaluateSalesInvoiceRules(
        input.salesInvoice ?? { lines: [] },
        input.regime,
        currencyCode,
        todayIso
      );
      break;
    case "VENDOR_BILL":
      items = evaluateVendorBillRules(
        input.vendorBill ?? { lines: [] },
        input.regime,
        currencyCode,
        todayIso
      );
      break;
    case "POS_SALE":
      items = evaluatePosSaleRules(input.posSale ?? {}, input.regime, currencyCode);
      break;
    case "PAYROLL_RUN":
      items = evaluatePayrollRunRules(
        input.payrollRun ?? {},
        input.regime,
        currencyCode,
        todayIso
      );
      break;
    case "COMPANY_LIFECYCLE":
      items = evaluateCompanyLifecycleRules(
        input.companyLifecycle ?? {},
        input.regime,
        todayIso
      );
      break;
    case "FISCAL_YEAR_CLOSE":
      items = evaluateFiscalYearCloseRules(input.fiscalYearClose ?? {}, input.regime);
      break;
  }

  let blockerCount = 0;
  let warningCount = 0;
  let tipCount = 0;
  for (const item of items) {
    if (item.severity === "BLOCKER") blockerCount += 1;
    else if (item.severity === "WARNING") warningCount += 1;
    else tipCount += 1;
  }

  return {
    context: input.context,
    regime: input.regime,
    items,
    summary: {
      blockerCount,
      warningCount,
      tipCount,
      totalCount: items.length,
    },
  };
}
