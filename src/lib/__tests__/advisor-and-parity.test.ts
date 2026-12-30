import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import * as sessionModule from "@/lib/auth/session";
import { AuthError } from "@/lib/auth/session";
import { RecordLockError } from "@/lib/governance/record-lock";
import * as recordLockModule from "@/lib/governance/record-lock";
import * as voucherEngineModule from "@/lib/accounting/voucher-engine";
import { evaluateAccountingAdvisory } from "@/lib/accounting/advisor-engine";
import { computeGstinChecksum } from "@/lib/tax/india-gst";
import {
  applyRetainerToInvoice,
  computeDueDateFromTerms,
  createAndPostSalesInvoice,
} from "@/lib/erp/o2c-service";
import { evaluateOverdueInvoicesForDunning, sendPaymentReminder } from "@/lib/erp/dunning-engine";
import { createAndPostVendorBill } from "@/lib/erp/p2p-service";
import { buildSafeCsv, escapeCsvField, sanitizeCsvCell } from "@/lib/ui/csv-safety";
import { buildSuiteReport } from "@/lib/erp/reports-suite-service";
import * as financialReportsModule from "@/lib/accounting/financial-reports";
import { POST as purchasesPost } from "@/app/api/purchases/documents/route";
import { POST as compliancePost, PATCH as compliancePatch } from "@/app/api/reports/compliance/route";
import { POST as accountsPost, PATCH as accountsPatch } from "@/app/api/accounting/accounts/route";
import { POST as bankReconcilePost } from "@/app/api/banking/reconcile/route";
import { GET as financialsGet } from "@/app/api/reports/financials/route";
import { POST as advisoryPost } from "@/app/api/accounting/advisory/route";
import { DeterministicToolConnection } from "@/lib/bot/connections";
import type { BotExecutionContext } from "@/lib/bot/types";

const VALID_MH_GSTIN = `27AABCU9603R1Z${computeGstinChecksum("27AABCU9603R1Z")}`;
const VALID_KA_GSTIN = `29AABCU9603R1Z${computeGstinChecksum("29AABCU9603R1Z")}`;

afterEach(() => {
  vi.restoreAllMocks();
});

function mockOwnerSession(orgId = "org_1") {
  vi.spyOn(sessionModule, "requireSession").mockResolvedValue({
    userId: "user_owner",
    organizationId: orgId,
    email: "owner@primecore.in",
    fullName: "Priya Owner",
    role: "OWNER",
    preferredUxMode: "MODERN",
    organizationStatus: "ACTIVE",
  });
}

describe("Wave 3 — Deterministic Accounting & Compliance Advisor Engine (All 7 Contexts + India/US/UK)", () => {
  it("evaluates VOUCHER rules: MCA Rule 3(1), Sec 40A(3), Sec 269ST, Contra, Payment/Receipt, Narration, Sunday & Future Date", () => {
    const res = evaluateAccountingAdvisory({
      context: "VOUCHER",
      regime: "INDIA_GST",
      todayIso: "2026-08-01",
      voucher: {
        voucherType: "PAYMENT",
        entryMode: "STANDARD",
        postingDate: "2026-08-09", // Sunday + Future date
        narration: "",
        voucherStatus: "POSTED",
        isEditingExisting: true,
        enableEditLogLocked: true,
        isPeriodLocked: true,
        lines: [
          { accountCode: "6100", accountName: "Office Expense", debitAmount: "25000", creditAmount: "0" },
          { accountCode: "1000", accountName: "Cash-in-Hand", debitAmount: "0", creditAmount: "25000" },
        ],
      },
    });

    const ids = new Set(res.items.map((i) => i.id));
    expect(ids.has("voucher_mca_rule_3_1_immutable")).toBe(true);
    expect(ids.has("voucher_period_locked")).toBe(true);
    expect(ids.has("india_sec_40a3_cash_payment")).toBe(true);
    expect(ids.has("voucher_empty_narration")).toBe(true);
    expect(ids.has("voucher_sunday_posting")).toBe(true);
    expect(ids.has("voucher_future_date")).toBe(true);
    expect(res.summary.blockerCount).toBeGreaterThanOrEqual(2);

    // Sec 269ST Cash Receipt >= ₹2,00,000 BLOCKER
    const res269 = evaluateAccountingAdvisory({
      context: "VOUCHER",
      regime: "INDIA_GST",
      voucher: {
        voucherType: "RECEIPT",
        narration: "Cash collection from party",
        lines: [
          { accountCode: "1000", accountName: "Cash-in-Hand", debitAmount: "200000", creditAmount: "0" },
          { accountCode: "1100", accountName: "Accounts Receivable", debitAmount: "0", creditAmount: "200000" },
        ],
      },
    });
    expect(res269.items.some((i) => i.id === "india_sec_269st_cash_receipt" && i.severity === "BLOCKER")).toBe(true);

    // Contra with non-bank/cash account -> warning + autoFix to JOURNAL
    const resContra = evaluateAccountingAdvisory({
      context: "VOUCHER",
      regime: "INDIA_GST",
      voucher: {
        voucherType: "CONTRA",
        narration: "Wrong contra",
        lines: [
          { accountCode: "6000", accountName: "Rent Expense", debitAmount: "5000", creditAmount: "0" },
          { accountCode: "1010", accountName: "Primary Bank", debitAmount: "0", creditAmount: "5000" },
        ],
      },
    });
    expect(resContra.items.find((i) => i.id === "voucher_contra_non_cash_bank")?.autoFix?.patch).toEqual({
      voucherType: "JOURNAL",
    });
  });

  it("evaluates SALES_INVOICE across India GST (PoS/IGST, E-Way Goods vs SAC 99xxxx, LUT, Bill of Supply, Retainer, RCM), US & UK", () => {
    // Inter-state GSTIN mismatch + Goods E-Way > ₹50k + Credit limit + Retainer + Export LUT expired
    const resIn = evaluateAccountingAdvisory({
      context: "SALES_INVOICE",
      regime: "INDIA_GST",
      todayIso: "2026-08-01",
      salesInvoice: {
        invoiceKind: "RETAINER",
        sellerGstin: VALID_MH_GSTIN,
        buyerGstin: VALID_KA_GSTIN,
        isInterState: false, // Wrong! 27 -> 29 requires IGST
        isReverseCharge: true,
        supplyType: "B2B",
        creditLimit: "50000",
        existingCustomerOutstanding: "10000",
        lines: [
          { description: "Industrial Pump", hsnSacCode: "8413", quantity: "1", unitPrice: "60000", taxRatePct: "18" },
        ],
      },
    });
    const ids = new Set(resIn.items.map((i) => i.id));
    expect(ids.has("sales_retainer_liability_guidance")).toBe(true);
    expect(ids.has("sales_credit_limit_breach")).toBe(true);
    expect(ids.has("sales_pos_igst_mismatch")).toBe(true);
    expect(ids.has("sales_eway_bill_required")).toBe(true);
    expect(ids.has("sales_outward_rcm")).toBe(true);

    // Pure services SAC 998314 > ₹50k -> E-Way Bill exempt (not required!)
    const resSvc = evaluateAccountingAdvisory({
      context: "SALES_INVOICE",
      regime: "INDIA_GST",
      todayIso: "2026-08-01",
      salesInvoice: {
        sellerGstin: VALID_MH_GSTIN,
        buyerGstin: VALID_KA_GSTIN,
        isInterState: true,
        supplyType: "EXPWOP",
        lutNumber: "AD2704250001234",
        lutValidUntil: "2026-03-31", // Expired!
        lines: [
          { description: "SaaS Architecture", hsnSacCode: "998314", quantity: "1", unitPrice: "100000", taxRatePct: "0" },
        ],
      },
    });
    expect(resSvc.items.some((i) => i.id === "sales_eway_bill_required")).toBe(false);
    expect(resSvc.items.some((i) => i.id === "sales_eway_exempt_services")).toBe(true);
    expect(resSvc.items.some((i) => i.id === "sales_export_lut_guidance" && i.severity === "WARNING")).toBe(true);

    // US & UK regimes
    const resUs = evaluateAccountingAdvisory({
      context: "SALES_INVOICE",
      regime: "US_SALES_TAX",
      salesInvoice: {
        docKind: "INVOICE",
        lines: [{ description: "Cloud Seats", quantity: "1", unitPrice: "2000", taxRatePct: "0" }],
      },
    });
    expect(resUs.items.some((i) => i.id === "us_sales_tax_exemption_tip")).toBe(true);

    const resUk = evaluateAccountingAdvisory({
      context: "SALES_INVOICE",
      regime: "UK_EU_VAT",
      salesInvoice: {
        isReverseCharge: true,
        lines: [{ description: "B2B Advisory", quantity: "1", unitPrice: "1500", taxRatePct: "0" }],
      },
    });
    expect(resUk.items.some((i) => i.id === "uk_vat_reverse_charge_tip")).toBe(true);
  });

  it("evaluates VENDOR_BILL (Duplicate Ref, Sec 17(5), RCM, AP TDS 206AA, MSME 43B(h), US 1099-NEC, UK RCM)", () => {
    const res = evaluateAccountingAdvisory({
      context: "VENDOR_BILL",
      regime: "INDIA_GST",
      todayIso: "2026-08-01",
      vendorBill: {
        vendorInvoiceRef: "INV-DUP-1",
        duplicateVendorInvoiceRef: true,
        duplicateBillNumber: "BILL-0010",
        billDate: "2026-07-01",
        dueDate: "2026-08-30", // 60 days > 15-day MSME limit!
        msmeUdyamNumber: "UDYAM-MH-01-0001234",
        msmeCategory: "MICRO",
        hasWrittenAgreement: false,
        isReverseCharge: true,
        tdsSection: "194J_PROF",
        vendorPan: "", // Missing PAN -> Sec 206AA 20% (Finance Act 2025 194J threshold > ₹50,000)
        lines: [
          { description: "Corporate Catering Lunch", hsnSacCode: "9963", quantity: "1", unitPrice: "60000", taxRatePct: "18" },
        ],
      },
    });
    const ids = new Set(res.items.map((i) => i.id));
    expect(ids.has("bill_duplicate_vendor_ref")).toBe(true);
    expect(Array.from(ids).some((id) => id.startsWith("bill_sec_17_5_detected_"))).toBe(true);
    expect(ids.has("bill_inward_rcm_cash_discharge")).toBe(true);
    expect(ids.has("bill_tds_206aa_missing_pan")).toBe(true);
    expect(ids.has("bill_msme_43bh_violation")).toBe(true);
    expect(res.items.find((i) => i.id === "bill_msme_43bh_violation")?.autoFix?.patch).toEqual({
      dueDate: "2026-07-16",
    });

    // Boundary check: exact ₹50,000 is NOT > ₹50,000 Finance Act 2025 Sec 194J threshold
    const resBoundary = evaluateAccountingAdvisory({
      context: "VENDOR_BILL",
      regime: "INDIA_GST",
      vendorBill: {
        tdsSection: "194J_PROF",
        vendorPan: "",
        lines: [{ description: "Audit Consultation", quantity: "1", unitPrice: "50000", taxRatePct: "18" }],
      },
    });
    expect(resBoundary.items.some((i) => i.id === "bill_tds_206aa_missing_pan")).toBe(false);

    const resUs = evaluateAccountingAdvisory({
      context: "VENDOR_BILL",
      regime: "US_SALES_TAX",
      vendorBill: {
        lines: [{ description: "Contractor Consulting", quantity: "1", unitPrice: "1200", taxRatePct: "0" }],
      },
    });
    expect(resUs.items.some((i) => i.id === "us_1099_nec_w9_reminder")).toBe(true);
  });

  it("evaluates POS_SALE, PAYROLL_RUN (India/US/UK + GL 2100/1010 blocker), COMPANY_LIFECYCLE & FISCAL_YEAR_CLOSE", () => {
    const pos = evaluateAccountingAdvisory({
      context: "POS_SALE",
      regime: "INDIA_GST",
      posSale: {
        grandTotal: "250000.00",
        cashTender: "220000.00",
        upiTender: "10000.00",
        expectedCash: "5000.00",
        closingFloat: "4850.00",
        lowStockItems: [{ sku: "SKU-1", name: "Pump", availableQty: "1", requestedQty: "3" }],
      },
    });
    expect(pos.items.some((i) => i.id === "pos_india_sec_269st_cash_limit" && i.severity === "BLOCKER")).toBe(true);
    expect(pos.items.some((i) => i.id === "pos_split_tender_mismatch" && i.severity === "BLOCKER")).toBe(true);
    expect(pos.items.some((i) => i.id === "pos_cash_drawer_variance")).toBe(true);
    expect(pos.items.some((i) => i.id === "pos_low_negative_stock")).toBe(true);

    const payrollBadGl = evaluateAccountingAdvisory({
      context: "PAYROLL_RUN",
      regime: "INDIA_GST",
      todayIso: "2026-08-01",
      payrollRun: {
        statutoryPayableCode: "2100",
        salaryPayableCode: "1010",
        people: [
          {
            employeeCode: "EMP-1",
            fullName: "Asha Rao",
            workerType: "EMPLOYEE",
            pan: null,
            epfApplicable: true,
            uanNumber: null,
            esiApplicable: false,
            monthlyCtcOrFee: "18000",
            dateOfJoining: "2020-01-01",
          },
        ],
      },
    });
    expect(payrollBadGl.items.some((i) => i.id === "payroll_wrong_gl_routing" && i.severity === "BLOCKER")).toBe(true);
    expect(payrollBadGl.items.some((i) => i.id === "payroll_india_missing_pan")).toBe(true);
    expect(payrollBadGl.items.some((i) => i.id === "payroll_india_esi_eligibility")).toBe(true);
    expect(payrollBadGl.items.some((i) => i.id === "payroll_india_gratuity_check")).toBe(true);

    const payrollUk = evaluateAccountingAdvisory({
      context: "PAYROLL_RUN",
      regime: "UK_EU_VAT",
      payrollRun: { statutoryPayableCode: "2150", salaryPayableCode: "2300" },
    });
    expect(payrollUk.items.some((i) => i.id === "payroll_uk_paye_ni_checklist")).toBe(true);

    const comp = evaluateAccountingAdvisory({
      context: "COMPANY_LIFECYCLE",
      regime: "INDIA_GST",
      todayIso: "2026-08-01",
      companyLifecycle: {
        action: "DELETE",
        gstin: VALID_MH_GSTIN,
        pan: "WRONG1234Z",
        tan: null,
        postedVouchersCount: 4,
      },
    });
    expect(comp.items.some((i) => i.id === "company_gstin_pan_mismatch" && i.autoFix?.patch.pan === "AABCU9603R")).toBe(true);
    expect(comp.items.some((i) => i.id === "company_delete_blocked_posted_books" && i.severity === "BLOCKER")).toBe(true);

    const fy = evaluateAccountingAdvisory({
      context: "FISCAL_YEAR_CLOSE",
      regime: "INDIA_GST",
      fiscalYearClose: {
        trialBalanceBalanced: false,
        draftVouchersCount: 2,
        unmatchedBankLinesCount: 3,
        overdueMsmeBillsCount: 1,
      },
    });
    expect(fy.items.some((i) => i.id === "fy_close_tb_unbalanced" && i.severity === "BLOCKER")).toBe(true);
    expect(fy.items.some((i) => i.id === "fy_close_open_drafts")).toBe(true);
    expect(fy.items.some((i) => i.id === "fy_close_unreconciled_bank")).toBe(true);
    expect(fy.items.some((i) => i.id === "fy_close_msme_43bh_disallowance")).toBe(true);
  });
});

describe("Wave 4 — Sales Parity: Retainer (2220), Apply Retainer, LUT/Bill of Supply, Auto Due Date & Dunning Engine", () => {
  it("computes dueDate from Party.paymentTermsDays and routes Retainer Invoices to GL 2220 (not 4000 Revenue)", async () => {
    expect(computeDueDateFromTerms("2026-04-01", 45)).toBe("2026-05-16");
    expect(computeDueDateFromTerms("2026-04-01", 0)).toBe("2026-04-01");

    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_ret_1", voucherNumber: "SV-0001" } } as never);

    let createdInvoicePayload: Record<string, unknown> | null = null;
    const txStub = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ activeTaxRegime: "INDIA_GST", gstin: VALID_MH_GSTIN }),
      },
      party: {
        findFirstOrThrow: vi.fn().mockResolvedValue({
          id: "cust_1",
          name: "Acme Corp",
          taxId: VALID_MH_GSTIN,
          placeOfSupply: "27-Maharashtra",
          paymentTermsDays: 15,
          receivableAccountId: "acc_1100",
        }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "RET", nextNumber: 2, padding: 4 }),
      },
      ledgerAccount: {
        findFirst: vi.fn().mockResolvedValue({ id: "acc_2220" }),
      },
      salesInvoice: {
        create: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
          createdInvoicePayload = args.data;
          return { id: "inv_ret_1", ...args.data };
        }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_1" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(txStub)) as never);

    await createAndPostSalesInvoice({
      organizationId: "org_1",
      customerId: "cust_1",
      invoiceKind: "RETAINER",
      invoiceDate: "2026-04-01",
      // Omit dueDate to prove auto-compute from customer.paymentTermsDays (15 days -> 2026-04-16)
      currencyCode: "INR",
      exchangeRate: "1",
      receivableAccountId: "acc_1100",
      revenueAccountId: "acc_4000",
      outputTaxAccountId: "acc_2100",
      lines: [{ description: "Implementation Advance", quantity: "1", unitPrice: "50000", taxRatePct: "18" }],
      actorId: "user_owner",
    });

    expect(voucherSpy).toHaveBeenCalledTimes(1);
    const postedLines = voucherSpy.mock.calls[0][0].lines;
    // Cr Retainer Liability 2220 (NOT Revenue 4000!)
    expect(postedLines.some((l) => l.accountId === "acc_2220" && Number(l.creditAmount) === 50000)).toBe(true);
    expect(postedLines.some((l) => l.accountId === "acc_4000")).toBe(false);
    expect(createdInvoicePayload).not.toBeNull();
    expect((createdInvoicePayload as unknown as { invoiceKind: string }).invoiceKind).toBe("RETAINER");
    expect(
      ((createdInvoicePayload as unknown as { dueDate: Date }).dueDate).toISOString().slice(0, 10)
    ).toBe("2026-04-16");
  });

  it("applyRetainerToInvoice posts Dr 2220 / Cr AR and settles target invoice balance cleanly", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_apply_1", voucherNumber: "JV-0099" } } as never);

    const invoiceUpdates: Array<Record<string, unknown>> = [];
    const txStub = {
      salesInvoice: {
        findFirstOrThrow: vi
          .fn()
          .mockResolvedValueOnce({
            id: "inv_ret_1",
            invoiceNumber: "RET-0001",
            invoiceKind: "RETAINER",
            customerId: "cust_1",
            currencyCode: "INR",
            exchangeRate: "1",
            subtotal: "50000.00",
            grandTotal: "59000.00",
            taxSnapshotJson: {},
            customer: { id: "cust_1", name: "Acme", receivableAccountId: "acc_1100" },
          })
          .mockResolvedValueOnce({
            id: "inv_std_1",
            invoiceNumber: "INV-0005",
            invoiceKind: "STANDARD",
            customerId: "cust_1",
            currencyCode: "INR",
            exchangeRate: "1",
            grandTotal: "80000.00",
            amountPaid: "0.00",
            balanceDue: "80000.00",
            status: "POSTED",
            customer: { id: "cust_1", name: "Acme", receivableAccountId: "acc_1100" },
          }),
        update: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
          invoiceUpdates.push(args.data);
          return { id: "inv_std_1", ...args.data };
        }),
      },
      ledgerAccount: {
        findFirst: vi.fn().mockResolvedValue({ id: "acc_2220" }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_apply" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(txStub)) as never);

    const applied = await applyRetainerToInvoice({
      organizationId: "org_1",
      retainerInvoiceId: "inv_ret_1",
      targetInvoiceId: "inv_std_1",
      amountToApply: "50000.00",
      applyDate: "2026-04-20",
      actorId: "user_owner",
    });

    expect(applied.appliedAmount).toBe("50000.00");
    expect(applied.remainingRetainer).toBe("0.00");
    const lines = voucherSpy.mock.calls[0][0].lines;
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_2220", debitAmount: "50000.0000" }),
        expect.objectContaining({ accountId: "acc_1100", creditAmount: "50000.0000" }),
      ])
    );
    expect(invoiceUpdates[0]).toMatchObject({
      amountPaid: "50000.0000",
      balanceDue: "30000.0000",
      status: "PARTIAL",
    });
  });

  it("evaluates overdue AR invoices accurately in dunning-engine with FX conversion and excludes retainers", () => {
    const out = evaluateOverdueInvoicesForDunning({
      companyName: "PrimeCore India Pvt Ltd",
      baseCurrencyCode: "INR",
      asOfDate: new Date("2026-08-31T00:00:00Z"),
      invoices: [
        {
          id: "i1",
          invoiceNumber: "INV-001",
          invoiceKind: "STANDARD",
          customerId: "c1",
          customerName: "Alpha Retail",
          customerEmail: "ap@alpha.in",
          invoiceDate: "2026-07-01",
          dueDate: "2026-07-20", // 42 days overdue -> 31-60 bucket, 30d rule
          currencyCode: "USD",
          exchangeRate: "84.00",
          grandTotal: "1000.00",
          balanceDue: "500.00",
          status: "PARTIAL",
        },
        {
          id: "i2",
          invoiceNumber: "RET-002",
          invoiceKind: "RETAINER",
          customerId: "c1",
          customerName: "Alpha Retail",
          invoiceDate: "2026-06-01",
          dueDate: "2026-06-15",
          currencyCode: "INR",
          exchangeRate: "1",
          grandTotal: "25000.00",
          balanceDue: "25000.00",
          status: "POSTED",
        },
        {
          id: "i3",
          invoiceNumber: "INV-003",
          invoiceKind: "STANDARD",
          customerId: "c2",
          customerName: "Beta Co",
          invoiceDate: "2026-08-25",
          dueDate: "2026-09-15", // Not yet due
          currencyCode: "INR",
          exchangeRate: "1",
          grandTotal: "10000.00",
          balanceDue: "10000.00",
          status: "POSTED",
        },
      ],
    });

    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({
      invoiceNumber: "INV-001",
      daysOverdue: 42,
      agingBucket: "31-60",
      baseExposure: "42000.00",
      matchedRuleName: "Final Overdue Notice (30 Days)",
    });
    expect(out.totalOverdueBase).toBe("42000.00");
    expect(out.bucketCounts["31-60"]).toBe(1);
  });
});

describe("Wave 4 — P2P GL Routing (2105 RCM, 2157 AP TDS, 6400 Sec 17(5)) & Cross-Tenant IDOR Guards", () => {
  it("routes Inward RCM to 2105, AP TDS to 2157, and Sec 17(5) blocked ITC to 6400", async () => {
    const voucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValue({ voucher: { id: "v_bill_1", voucherNumber: "PV-0001" } } as never);

    const txStub = {
      organization: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ activeTaxRegime: "INDIA_GST", gstin: VALID_MH_GSTIN }),
      },
      party: {
        findFirstOrThrow: vi.fn().mockResolvedValue({
          id: "vend_1",
          name: "Metro Legal LLP",
          taxId: VALID_MH_GSTIN,
          placeOfSupply: "27-Maharashtra",
          msmeUdyamNumber: null,
          payableAccountId: "acc_2000",
        }),
      },
      vendorBill: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: "bill_1", billNumber: "BILL-0001" }),
      },
      numberingSeries: {
        upsert: vi.fn().mockResolvedValue({ prefix: "BILL", nextNumber: 2, padding: 4 }),
      },
      ledgerAccount: {
        findFirst: vi.fn().mockImplementation(async (args: { where: { code?: string } }) => {
          if (args.where.code === "6400") return { id: "acc_6400" };
          if (args.where.code === "2105") return { id: "acc_2105" };
          if (args.where.code === "2157") return { id: "acc_2157" };
          return null;
        }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "el_b1" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(txStub)) as never);

    await createAndPostVendorBill({
      organizationId: "org_1",
      vendorId: "vend_1",
      billDate: "2026-06-15",
      dueDate: "2026-06-30",
      currencyCode: "INR",
      exchangeRate: "1",
      isReverseCharge: true,
      isItcBlocked17_5: true,
      blockedItcCategory: "FOOD_BEVERAGE_CATERING",
      tdsSection: "194J_PROF",
      expenseAccountId: "acc_5000",
      inputTaxAccountId: "acc_1200",
      payableAccountId: "acc_2000",
      lines: [{ description: "Catering & Legal Event", quantity: "1", unitPrice: "100000", taxRatePct: "18" }],
      actorId: "user_owner",
    });

    const lines = voucherSpy.mock.calls[0][0].lines;
    // Dr 5000 Expense (100,000), Dr 6400 Sec 17(5) Blocked ITC (18,000), Cr 2000 AP (90,000 after 10% TDS on 100k excl GST), Cr 2105 RCM (18,000), Cr 2157 AP TDS (10,000)
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "acc_5000", debitAmount: "100000.0000" }),
        expect.objectContaining({ accountId: "acc_6400", debitAmount: "18000.0000" }),
        expect.objectContaining({ accountId: "acc_2000", creditAmount: "90000.0000" }),
        expect.objectContaining({ accountId: "acc_2105", creditAmount: "18000.0000" }),
        expect.objectContaining({ accountId: "acc_2157", creditAmount: "10000.0000" }),
      ])
    );
    expect(lines.some((l) => l.accountId === "acc_1200")).toBe(false);
  });

  it("blocks cross-tenant IDOR on RFQ_BID and LANDED_COST in /api/purchases/documents", async () => {
    mockOwnerSession("org_1");
    vi.spyOn(prisma.requestForQuote, "findFirst").mockResolvedValueOnce(null);
    vi.spyOn(prisma.party, "findFirst").mockResolvedValueOnce({ id: "v_1", name: "V" } as never);

    const rfqBidRes = await purchasesPost(
      new Request("http://localhost:3000/api/purchases/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "RFQ_BID",
          rfqId: "rfq_other_tenant",
          vendorId: "v_1",
          quotedTotal: "15000",
        }),
      })
    );
    expect(rfqBidRes.status).toBe(403);

    vi.spyOn(prisma.goodsReceiptNote, "findFirst").mockResolvedValueOnce(null);
    const landedRes = await purchasesPost(
      new Request("http://localhost:3000/api/purchases/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "LANDED_COST",
          grnId: "grn_other_tenant",
          costLabel: "Customs",
          amount: "5000",
        }),
      })
    );
    expect(landedRes.status).toBe(403);
  });
});

describe("Wave 4 — Payroll GL (2150/2300) Fix, CSV Formula Neutralization, Compliance IMS/RBAC, COA IDOR, Report Suite & Banking Quick-Categorize", () => {
  it("neutralizes spreadsheet formula injection while preserving valid negative numbers and verifies Payroll GL routing 2150/2300", () => {
    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell("+1+1")).toBe("'+1+1");
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeCsvCell("\r=1+1")).toBe("'\r=1+1");
    expect(sanitizeCsvCell("-HYPERLINK(\"http://evil\")")).toBe("'-HYPERLINK(\"http://evil\")");
    // Valid negative numeric values stay intact
    expect(sanitizeCsvCell("-1234.56")).toBe("-1234.56");
    expect(sanitizeCsvCell("-12.5%")).toBe("-12.5%");
    expect(escapeCsvField("=SUM(A1,B1)")).toBe("\"'=SUM(A1,B1)\"");

    const csv = buildSafeCsv(["Name", "Net"], [["=Evil, Inc", "-500.00"]]);
    expect(csv).toBe('Name,Net\n"\'=Evil, Inc",-500.00');

    // Static check: payroll/runs/page.tsx routes statutory payables to 2150 and net salary accrual to 2300
    const payrollUi = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(erp)/payroll/runs/page.tsx"),
      "utf8"
    );
    expect(payrollUi).toContain('accounts.find((a) => a.code === "2150")');
    expect(payrollUi).toContain('accounts.find((a) => a.code === "2300")');
    expect(payrollUi).toContain("buildSafeCsv");
    expect(payrollUi).toContain("<AccountingAdvisorBanner");
  });

  it("enforces accounting:write RBAC on Compliance POST and persists VendorBill.imsAction with EditLog on PATCH", async () => {
    // 1) POST blocked for VIEWER (requires accounting:write)
    vi.spyOn(sessionModule, "requireSession").mockRejectedValueOnce(
      new AuthError("Forbidden: insufficient role permissions", 403)
    );
    const forbiddenRes = await compliancePost(
      new Request("http://localhost:3000/api/reports/compliance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnType: "GSTR1", periodCode: "2026-08" }),
      })
    );
    expect(forbiddenRes.status).toBe(403);

    // 2) PATCH persists imsAction & logs EditLog
    mockOwnerSession("org_1");
    vi.spyOn(prisma.vendorBill, "findFirst").mockResolvedValueOnce({
      id: "bill_ims_1",
      billNumber: "BILL-0042",
      imsAction: null,
    } as never);
    const txUpdate = vi.fn().mockResolvedValue({
      id: "bill_ims_1",
      billNumber: "BILL-0042",
      imsAction: "ACCEPT",
    });
    const txEditLog = vi.fn().mockResolvedValue({ id: "el_ims" });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        vendorBill: { update: txUpdate },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: txEditLog },
      })) as never);

    const patchRes = await compliancePatch(
      new Request("http://localhost:3000/api/reports/compliance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billId: "bill_ims_1", imsAction: "ACCEPT" }),
      })
    );
    expect(patchRes.status).toBe(200);
    expect(txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { imsAction: "ACCEPT" } })
    );
    expect(txEditLog).toHaveBeenCalledTimes(1);

    // 3) PATCH rejects foreign-tenant billId with 403
    vi.spyOn(prisma.vendorBill, "findFirst").mockResolvedValueOnce(null);
    const foreignRes = await compliancePatch(
      new Request("http://localhost:3000/api/reports/compliance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billId: "bill_other_org", imsAction: "REJECT" }),
      })
    );
    expect(foreignRes.status).toBe(403);
  });

  it("verifies tenant ownership on parentId and groupId in /api/accounting/accounts POST & PATCH", async () => {
    mockOwnerSession("org_1");
    vi.spyOn(prisma.accountGroup, "findFirst").mockResolvedValueOnce(null);
    const badParentRes = await accountsPost(
      new Request("http://localhost:3000/api/accounting/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "GROUP",
          code: "GRP-X",
          name: "Foreign Parent Group",
          nature: "EXPENSE",
          parentId: "grp_other_tenant",
        }),
      })
    );
    expect(badParentRes.status).toBe(403);

    vi.spyOn(prisma.accountGroup, "findFirst").mockResolvedValueOnce(null);
    const badGroupCreateRes = await accountsPost(
      new Request("http://localhost:3000/api/accounting/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: "6999",
          name: "Cross Tenant Ledger",
          groupId: "grp_other_tenant",
        }),
      })
    );
    expect(badGroupCreateRes.status).toBe(403);

    vi.spyOn(prisma.accountGroup, "findFirst").mockResolvedValueOnce(null);
    const badGroupPatchRes = await accountsPatch(
      new Request("http://localhost:3000/api/accounting/accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountIds: ["acc_1"],
          groupId: "grp_other_tenant",
        }),
      })
    );
    expect(badGroupPatchRes.status).toBe(403);
  });

  it("wires basisMode (POSTED_ONLY vs ALL) in reports-suite-service and enforces lock + EditLog in banking QUICK_CATEGORIZE", async () => {
    const voucherFindSpy = vi.spyOn(prisma.voucher, "findMany").mockResolvedValue([] as never);

    await buildSuiteReport({
      organizationId: "org_1",
      report: "registers",
      basisMode: "POSTED_ONLY",
    });
    expect(voucherFindSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org_1", status: "POSTED" }),
      })
    );

    await buildSuiteReport({
      organizationId: "org_1",
      report: "registers",
      basisMode: "ALL",
    });
    expect(voucherFindSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org_1", status: { not: "CANCELLED" } }),
      })
    );

    // Banking Quick Categorize enforces period lock (423 Locked) inside $transaction
    mockOwnerSession("org_1");
    vi.spyOn(recordLockModule, "assertNotLocked").mockRejectedValueOnce(
      new RecordLockError("Banking module locked for audit")
    );
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { findUnique: vi.fn().mockResolvedValue({ baseCurrencyCode: "INR" }) },
        bankMatchRule: { findMany: vi.fn().mockResolvedValue([]) },
        ledgerAccount: { findFirst: vi.fn().mockResolvedValue({ id: "acc_6100" }) },
        bankStatementLine: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: "bsl_1",
              txnDate: new Date("2026-08-10T00:00:00Z"),
              description: "Bank SMS Charges",
              reference: "CHG1",
              debitAmount: "118.00",
              creditAmount: "0.00",
              statementImport: {
                bankAccount: {
                  id: "ba_1",
                  bankName: "HDFC",
                  ledgerAccountId: "acc_1010",
                  currencyCode: "INR",
                },
              },
            },
          ]),
        },
      })) as never);

    const lockedRes = await bankReconcilePost(
      new Request("http://localhost:3000/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "QUICK_CATEGORIZE",
          statementLineId: "bsl_1",
          targetAccountId: "acc_6100",
        }),
      })
    );
    expect(lockedRes.status).toBe(423);

    // Banking Quick Categorize happy path: resolves BankMatchRule, atomically claims line (CAS), posts PAYMENT voucher, reconciles, writes EditLog
    vi.spyOn(recordLockModule, "assertNotLocked").mockResolvedValueOnce(undefined as never);
    const bankVoucherSpy = vi
      .spyOn(voucherEngineModule, "createAndPostVoucher")
      .mockResolvedValueOnce({
        voucher: { id: "v_bnk_1", voucherNumber: "PV-0077", status: "POSTED" },
      } as never);
    const reconcileUpsertSpy = vi.fn().mockResolvedValue({ id: "rec_1" });
    const stmtClaimSpy = vi.fn().mockResolvedValue({ count: 1 });
    const bankEditLogSpy = vi.fn().mockResolvedValue({ id: "el_bnk_1" });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { findUnique: vi.fn().mockResolvedValue({ baseCurrencyCode: "INR" }) },
        bankMatchRule: {
          findMany: vi.fn().mockResolvedValue([
            { id: "r_1", name: "SMS Charges", pattern: "SMS Charges", targetAccountId: "acc_6100" },
          ]),
        },
        bankStatementLine: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: "bsl_1",
              txnDate: new Date("2026-08-10T00:00:00Z"),
              description: "Bank SMS Charges",
              reference: "CHG1",
              debitAmount: "118.00",
              creditAmount: "0.00",
              statementImport: {
                bankAccount: {
                  id: "ba_1",
                  bankName: "HDFC",
                  ledgerAccountId: "acc_1010",
                  currencyCode: "INR",
                },
              },
            },
          ]),
          updateMany: stmtClaimSpy,
        },
        voucherLine: { findFirst: vi.fn().mockResolvedValue({ id: "vl_bnk_1" }) },
        bankReconciliation: { upsert: reconcileUpsertSpy },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: bankEditLogSpy },
      })) as never);

    const catRes = await bankReconcilePost(
      new Request("http://localhost:3000/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "BULK_CATEGORIZE_BY_RULES",
        }),
      })
    );
    expect(catRes.status).toBe(201);
    const catJson = await catRes.json();
    expect(catJson.categorizedCount).toBe(1);
    expect(bankVoucherSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        voucherType: "PAYMENT",
        lines: expect.arrayContaining([
          expect.objectContaining({ accountId: "acc_6100", debitAmount: "118.0000" }),
          expect.objectContaining({ accountId: "acc_1010", creditAmount: "118.0000" }),
        ]),
      }),
      "user_owner",
      expect.anything()
    );
    expect(reconcileUpsertSpy).toHaveBeenCalledTimes(1);
    expect(stmtClaimSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "bsl_1", matchStatus: "UNMATCHED" },
        data: { matchStatus: "RECONCILED" },
      })
    );
    expect(bankEditLogSpy).toHaveBeenCalledTimes(1);
  });

  it("regression hardening: FY end-of-day asOfDate, B2C -> B2CL resolution, cancelled retainer/dunning guards, banking CAS/FX/draft checks, COA bulk IDOR, advisory empty-string fallback & whitespace CSV injection", async () => {
    // 1) Date-only asOfDate extends to 23:59:59.999Z so March 31 intraday postings are included
    mockOwnerSession("org_1");
    const finSpy = vi
      .spyOn(financialReportsModule, "getFinancialStatements")
      .mockResolvedValueOnce({ ok: true } as never);
    const finRes = await financialsGet(
      new Request("http://localhost:3000/api/reports/financials?fromDate=2026-04-01&asOfDate=2027-03-31")
    );
    expect(finRes.status).toBe(200);
    const finArg = finSpy.mock.calls[0][0];
    expect(finArg.fromDate?.toISOString()).toBe("2026-04-01T00:00:00.000Z");
    expect(finArg.asOfDate?.toISOString()).toBe("2027-03-31T23:59:59.999Z");

    // 2) supplyType: "B2C" on inter-state invoice > ₹1,00,000 resolves to B2CL (Notif. 12/2024-CT), not B2CS
    vi.spyOn(voucherEngineModule, "createAndPostVoucher").mockResolvedValueOnce({
      voucher: { id: "v_b2cl", voucherNumber: "SV-0100" },
    } as never);
    let savedSnapshot: Record<string, unknown> | null = null;
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({ activeTaxRegime: "INDIA_GST", gstin: VALID_MH_GSTIN }),
        },
        party: {
          findFirstOrThrow: vi.fn().mockResolvedValue({
            id: "cust_b2c",
            name: "Walk-in Karnataka Buyer",
            taxId: null,
            placeOfSupply: "29-Karnataka",
            paymentTermsDays: 15,
            receivableAccountId: "acc_1100",
          }),
        },
        numberingSeries: { upsert: vi.fn().mockResolvedValue({ prefix: "INV", nextNumber: 2, padding: 4 }) },
        salesInvoice: {
          create: vi.fn().mockImplementation(async (args: { data: { taxSnapshotJson: Record<string, unknown> } }) => {
            savedSnapshot = args.data.taxSnapshotJson;
            return { id: "inv_b2cl", ...args.data };
          }),
        },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: "el_b2cl" }) },
      })) as never);

    await createAndPostSalesInvoice({
      organizationId: "org_1",
      customerId: "cust_b2c",
      invoiceDate: "2026-08-15",
      currencyCode: "INR",
      exchangeRate: "1",
      isInterState: true,
      supplyType: "B2C",
      receivableAccountId: "acc_1100",
      revenueAccountId: "acc_4000",
      outputTaxAccountId: "acc_2100",
      lines: [{ description: "High-value Equipment", quantity: "1", unitPrice: "150000", taxRatePct: "18" }],
      actorId: "user_owner",
    });
    expect(savedSnapshot).toMatchObject({ supplyType: "B2CL", isInterState: true });

    // 3) applyRetainerToInvoice rejects CANCELLED retainer invoices
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        salesInvoice: {
          findFirstOrThrow: vi
            .fn()
            .mockResolvedValueOnce({
              id: "inv_ret_cancel",
              invoiceNumber: "RET-0009",
              invoiceKind: "RETAINER",
              status: "CANCELLED",
              customerId: "cust_1",
              currencyCode: "INR",
              subtotal: "50000.00",
              customer: { id: "cust_1", name: "Acme" },
            })
            .mockResolvedValueOnce({
              id: "inv_std_9",
              invoiceNumber: "INV-0009",
              invoiceKind: "STANDARD",
              status: "POSTED",
              customerId: "cust_1",
              currencyCode: "INR",
              balanceDue: "50000.00",
              customer: { id: "cust_1", name: "Acme" },
            }),
        },
      })) as never);
    await expect(
      applyRetainerToInvoice({
        organizationId: "org_1",
        retainerInvoiceId: "inv_ret_cancel",
        targetInvoiceId: "inv_std_9",
        amountToApply: "10000.00",
        applyDate: "2026-08-20",
        actorId: "user_owner",
      })
    ).rejects.toThrow(/CANCELLED/i);

    // 4) sendPaymentReminder rejects CANCELLED / RETAINER invoices
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { findUniqueOrThrow: vi.fn().mockResolvedValue({ name: "Apex", baseCurrencyCode: "INR" }) },
        salesInvoice: {
          findFirstOrThrow: vi.fn().mockResolvedValue({
            id: "inv_cancel_1",
            invoiceNumber: "INV-0099",
            invoiceKind: "STANDARD",
            status: "CANCELLED",
            balanceDue: "10000.00",
            dueDate: new Date("2026-07-01T00:00:00Z"),
            currencyCode: "INR",
            customer: { id: "c1", name: "Beta", email: "ap@beta.in" },
          }),
        },
        dunningRule: { findMany: vi.fn().mockResolvedValue([]) },
      })) as never);
    await expect(
      sendPaymentReminder({ organizationId: "org_1", invoiceId: "inv_cancel_1", actorId: "user_owner" })
    ).rejects.toThrow(/CANCELLED/i);

    // 5) QUICK_CATEGORIZE without statementLineId returns 400 (never bulk-categorizes all 100 lines)
    const missingIdRes = await bankReconcilePost(
      new Request("http://localhost:3000/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "QUICK_CATEGORIZE", targetAccountId: "acc_6100" }),
      })
    );
    expect(missingIdRes.status).toBe(400);

    // 6) QUICK_CATEGORIZE refuses to reconcile when voucher is DRAFT (pending approval)
    vi.spyOn(recordLockModule, "assertNotLocked").mockResolvedValueOnce(undefined as never);
    vi.spyOn(voucherEngineModule, "createAndPostVoucher").mockResolvedValueOnce({
      voucher: { id: "v_draft", voucherNumber: "PV-DRAFT", status: "PENDING_APPROVAL" },
    } as never);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { findUnique: vi.fn().mockResolvedValue({ baseCurrencyCode: "INR" }) },
        bankMatchRule: { findMany: vi.fn().mockResolvedValue([]) },
        ledgerAccount: { findFirst: vi.fn().mockResolvedValue({ id: "acc_6100" }) },
        bankStatementLine: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: "bsl_2",
              txnDate: new Date("2026-08-10T00:00:00Z"),
              description: "Large Wire",
              reference: "W1",
              debitAmount: "500000.00",
              creditAmount: "0.00",
              statementImport: {
                bankAccount: { id: "ba_1", bankName: "HDFC", ledgerAccountId: "acc_1010", currencyCode: "INR" },
              },
            },
          ]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      })) as never);
    const pendingRes = await bankReconcilePost(
      new Request("http://localhost:3000/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "QUICK_CATEGORIZE",
          statementLineId: "bsl_2",
          targetAccountId: "acc_6100",
        }),
      })
    );
    expect(pendingRes.status).toBe(400);

    // 7) Bulk COA PATCH blocks foreign-tenant accountIds with 403 and rejects empty patch with 400
    vi.spyOn(prisma.ledgerAccount, "count").mockResolvedValueOnce(1);
    const bulkIdorRes = await accountsPatch(
      new Request("http://localhost:3000/api/accounting/accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountIds: ["acc_1", "acc_foreign_org"],
          taxCode: "GST-18",
        }),
      })
    );
    expect(bulkIdorRes.status).toBe(403);

    const emptyPatchRes = await accountsPatch(
      new Request("http://localhost:3000/api/accounting/accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountIds: ["acc_1"] }),
      })
    );
    expect(emptyPatchRes.status).toBe(400);

    // 8) /api/accounting/advisory treats empty-string buyerGstin as absent and enriches from DB customer
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValueOnce({
      id: "org_1",
      name: "Apex MH",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
      status: "ACTIVE",
      gstin: VALID_MH_GSTIN,
      pan: "AABCU9603R",
      tan: "MUMA12345B",
      cin: null,
      ein: null,
      vatNumber: null,
      lutNumber: null,
      lutValidUntil: null,
      enableEditLogLocked: true,
    } as never);
    vi.spyOn(prisma.party, "findFirst").mockResolvedValueOnce({
      name: "KA Client",
      taxId: VALID_KA_GSTIN,
      placeOfSupply: "29-Karnataka",
      creditLimit: "0",
      paymentTermsDays: 30,
    } as never);
    vi.spyOn(prisma.salesInvoice, "findMany").mockResolvedValueOnce([] as never);

    const advRes = await advisoryPost(
      new Request("http://localhost:3000/api/accounting/advisory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          context: "SALES_INVOICE",
          payload: {
            customerId: "cust_ka",
            buyerGstin: "", // Empty string from form should fall back to DB VALID_KA_GSTIN!
            placeOfSupply: "",
            isInterState: false, // Mismatch: 27 -> 29 requires IGST!
            lines: [{ description: "Consulting", hsnSacCode: "998314", quantity: "1", unitPrice: "10000", taxRatePct: "18" }],
          },
        }),
      })
    );
    expect(advRes.status).toBe(200);
    const advJson = await advRes.json();
    expect(advJson.items.some((i: { id: string }) => i.id === "sales_pos_igst_mismatch")).toBe(true);

    // 9) CSV formula injection neutralization with leading whitespace / newline
    expect(sanitizeCsvCell(" =CMD|' /C calc'!A0")).toBe("' =CMD|' /C calc'!A0");
    expect(sanitizeCsvCell("\n=SUM(A1:A2)")).toBe("'\n=SUM(A1:A2)");
    expect(sanitizeCsvCell(" -HYPERLINK(\"http://evil\")")).toBe("' -HYPERLINK(\"http://evil\")");
  });

  it("routes PrimeBot advisory prompts to get_accounting_advisory while preserving CFO brief routing", async () => {
    const conn = new DeterministicToolConnection();
    const ctx: BotExecutionContext = {
      session: {
        userId: "u1",
        organizationId: "org_1",
        email: "cfo@co.in",
        fullName: "CFO",
        role: "OWNER",
        preferredUxMode: "MODERN",
      },
      organization: {
        organizationId: "org_1",
        name: "Apex India",
        legalName: "Apex India Pvt Ltd",
        baseCurrencyCode: "INR",
        activeTaxRegime: "INDIA_GST",
        gstin: VALID_MH_GSTIN,
        pan: "AABCU9603R",
        ein: null,
        vatNumber: null,
        role: "OWNER",
        isCurrent: true,
      },
      companies: [],
      fiscalYearCode: "FY2026-27",
      contextRoute: "/purchases/bills",
      source: "IN_APP",
    };

    const advPlan = await conn.planTurn({
      prompt: "Give me accounting advisory what to do and what not to do for vendor bills TDS",
      history: [],
      ctx,
    });
    expect(advPlan.toolCalls[0]).toEqual({
      toolName: "get_accounting_advisory",
      args: { context: "VENDOR_BILL" },
    });

    const cfoPlan = await conn.planTurn({
      prompt: "Generate a CFO executive health brief and guidance",
      history: [],
      ctx,
    });
    expect(cfoPlan.toolCalls[0]?.toolName).toBe("get_cfo_executive_brief");
  });
});
