---
name: primecore-ca-tax-standards
description: Enforces PrimeCore ERP's Chartered Accountant, Indian Statutory Compliance (FY 2025-26 / FY 2026-27: Companies Act 2013 Schedule II & III, Ind AS / AS, GST Act 2017, Income Tax Act 1961 / Finance Act 2025, MSME Sec 43B(h), EPF/ESI/PT/Gratuity) and Global Standards (US Sales Tax / 1099-NEC / FICA, UK MTD VAT / PAYE / Class 1 NI) across all accounting, billing, tax, payroll, fixed asset, and reporting code. Use whenever creating, modifying, reviewing, or auditing accounting engines, financial reports, tax snapshots, GST/TDS/VAT/1099 returns, e-invoices, e-way bills, fixed assets, or payroll in PrimeCore ERP.
---

# PrimeCore ERP — Chartered Accountant & Global Tax Standards

> **Authority:** Master Supervisor Domain Standard — Indian Standards predominant (FY 2025-26 / FY 2026-27) + Global IFRS, US GAAP/Tax, UK HMRC MTD.
> **Detailed Rate & Threshold Tables:** Always consult [indian-global-tax-matrix.md](references/indian-global-tax-matrix.md) when editing tax rates, slabs, thresholds, or payroll ceilings.

---

## 1. Core Accounting & Financial Reporting Invariants

1. **Zero Floating-Point Arithmetic:** Every monetary, tax, rate, depreciation, and payroll calculation MUST use `decimal.js` helpers from `src/lib/decimal.ts` (`d`, `mulMoney`, `divMoney`, `roundMoney`, `sumMoney`, `toDbDecimal`). Never use raw JS `Number()` math on currency values.
2. **Double-Entry & Immutability:**
   - Every posted voucher enforces `SUM(baseDebit) === SUM(baseCredit)` inside a Prisma `$transaction`.
   - Posted vouchers are immutable; corrections require a Reversal / Rectification Journal Voucher with full `EditLog` trail (Companies Act 2013 Rule 3(1) / Rule 11(g)).
   - Never leave operational disbursements (e.g., employee loans in `disburseEmployeeLoan`) without a corresponding double-entry voucher (`Dr Staff Loan Asset / Cr Bank`), and never credit loan recoveries into `Salaries Payable` (always credit Staff Loan Asset `1250` / `GRP-LOAN-ADV` separately!).
3. **Fiscal-Year Trial Balance & Schedule III Classification (`src/lib/accounting/financial-reports.ts`):**
   - `getTrialBalance` MUST support `fromDate` & `asOfDate`: Balance Sheet accounts (`ASSET`, `LIABILITY`, `EQUITY`) carry forward opening balances + prior-period activity; P&L accounts (`INCOME`, `EXPENSE`) isolate `[fromDate, asOfDate]` and fold prior-period net P&L into Retained Earnings (`3100` / `BS_EQ_RES`) so the Trial Balance remains 100% balanced.
   - Classify Trade Receivables strictly by `scheduleIIICode === "BS_CA_TR"` and Trade Payables strictly by `scheduleIIICode === "BS_CL_TP"` — **NEVER** use fuzzy `.includes("receivable")` / `.includes("payable")` matching that pulls Input GST (`1200`) into AR or Output GST (`2100`) / Payroll Payables (`2150`/`2300`) into AP!
   - Always multiply open invoice/bill `balanceDue` by `exchangeRate` in Aging, Cashflow Forecasts, and MSME Disclosures.
4. **AS 3 / Ind AS 7 Complete Cash Flow Statement:**
   - Must compute **CFO** (Net Profit + Depreciation + ΔAP + ΔOtherCL − ΔAR − ΔInventory − ΔOtherCA), **CFI** (`-(ΔNetNCA + Depreciation)`), **CFF** (`ΔBorrowings + ΔEquity`), and reconcile `Opening Cash + (CFO + CFI + CFF) === Closing Cash`.
5. **Companies Act 2013 Schedule III & COA (`src/lib/accounting/chart-of-accounts.ts`):**
   - Preserve all **28 TallyPrime Account Groups** (`TALLY_28_GROUPS.length === 28`).
   - Input GST / VAT Credit Receivable (`1200`–`1205`) and TDS Receivable (`1210`) MUST be classified under **Other Current Assets (`BS_CA_OTHER`)**, never Loans & Advances (`BS_CA_LOANS`).
   - Maintain separate ledgers for Output/Input CGST, SGST/UTGST, IGST, Cess, RCM Payable, EPF/EPS/EDLI/ESI/PT/TDS-192/TDS-194x, GRNI Clearing (`2210`), Staff Loans (`1250`), Gratuity Provision (`2400`), and Sec 17(5) Ineligible ITC Expense (`6400`).
   - Schedule III financial statements MUST include Statement of P&L lines and **MSME vs Non-MSME Trade Payables Ageing Disclosure** (`<1 yr`, `1-2 yrs`, `2-3 yrs`, `>3 yrs`).

---

## 2. Fixed Assets & Dual Depreciation (`src/lib/accounting/fixed-assets.ts`)

1. **Companies Act 2013 Schedule II (Books Depreciation):**
   - **Pro-Rata Day-Count Rule:** Always compute `activeDays / daysInFy` (365 or 366) from `max(periodStart, putToUseDate)` to `min(periodEnd, disposalDate)` inclusive. Never charge a flat full month on mid-month acquisitions.
   - **WDV Non-Compounding Rule:** WDV MUST be applied on the **Opening Financial Year WDV** (`currentBookValue + fyDepreciationAlreadyPosted`), NOT on the reducing monthly book value (monthly compounding understates 40% WDV to 33.5%!).
   - **5% Residual Value Rule:** Default `salvageValue` to **5% of `acquisitionCost`** (`computeDefaultScheduleIISalvage`) unless explicitly overridden; never depreciate below `salvageValue`.
   - **Disposal Rule:** Automatically charge pro-rata depreciation from the day after the last schedule up to `disposalDate` BEFORE derecognizing Gross Cost / Accumulated Depreciation and recognizing Gain/Loss on Disposal.
2. **Income Tax Act 1961 Section 32 (Tax Block-of-Assets WDV):**
   - Maintain block-wise WDV (5%/10% Buildings, 10% Furniture, 15% Plant & Machinery, 25% Intangibles, 40% Computers & Software) via `computeIncomeTaxBlockDepreciation`.
   - Enforce the **180-Day Rule**: assets put to use ≥180 days in FY receive 100% rate; <180 days receive **50% rate**. If sale proceeds exceed block WDV, recognize **Sec 50 Short-Term Capital Gain**.

---

## 3. Indian GST Act 2017 & E-Compliance (`src/lib/tax/india-gst.ts`, `src/lib/tax/snapshot.ts`, `src/lib/erp/compliance-export.ts`)

1. **Strict GSTIN & Place of Supply:**
   - Validate GSTIN strictly via 15-char regex + **GSTN Mod-36 checksum** (`validateGstin`). Never use `length >= 10`.
   - Derive intra-state vs inter-state from 2-digit Seller State Code vs Place of Supply / Buyer State Code (`resolveIndiaGstSupply`). Use **UTGST** (not SGST) for intra-UT supplies in Union Territories without legislature (`04` Chandigarh, `26` DNH&DD, `31` Lakshadweep, `35` A&N, `38` Ladakh).
2. **Multi-Rate Per-Line Snapshots (Never Blend Rates):**
   - Always pass per-line `lines` into `buildTaxSnapshot` (`snapshotVersion: "2.0.0"`) so mixed-rate invoices (e.g. 5% + 18% + 28%) emit exact `rateBuckets` and `hsnSummary` — NEVER collapse lines into a single blended `effectiveRate`.
3. **Reverse Charge Mechanism (Sec 9(3)/9(4)) & Sec 17(5) Blocked ITC:**
   - On **outward RCM supplies**, supplier has **ZERO output GST liability** (never sum `snap.components` into supplier's GSTR-3B output tax!).
   - On **inward RCM purchases** (`p2p-service.ts`), credit Vendor AP for **taxable value only**, debit Input ITC (or Expense if blocked u/s 17(5)), and credit RCM Liability Payable (cash-only discharge in GSTR-3B Table `3.1(d)`).
   - On **Sec 17(5) blocked ITC bills** (motor vehicles, food/catering, club/health, personal/gifts), capitalize/expense GST into `expenseAccountId` (do NOT debit Input Tax Receivable) and report under GSTR-3B Table `4(B)(1)`.
4. **GSTR-1, GSTR-3B & Rule 88A ITC Set-Off:**
   - **GSTR-1** MUST include: `b2b`, `b2cl` (inter-state unregistered **> ₹1,00,000** per Notification 12/2024-CT), `b2cs` (including ALL `PosInvoice` retail sales!), `exp` (WPAY/WOPAY), `cdnr`/`cdnur` (Credit Notes netted against outward liability!), Table 12 **`hsn_b2b` & `hsn_b2c`** split (GSTN May 2025), and Table 13 `doc_issue`.
   - **GSTR-3B** MUST compute Table `3.1(a–e)`, Table `3.2`, Table `4(A)(3/5)` & `4(B)(1)` (net of Vendor Debit Notes!), and apply **Sec 49(5) / Rule 88A set-off** (`computeGstr3bItcSetOff`): exhaust IGST ITC first (IGST → CGST → SGST); **CGST ITC can NEVER offset SGST** and **SGST ITC can NEVER offset CGST**; RCM is 100% cash-payable.
5. **NIC E-Invoice IRP v1.1 & E-Way Bill:**
   - Format dates strictly as `DD/MM/YYYY`; block domestic B2C (`URP` only for `EXPWP`/`EXPWOP`); require valid 15-char org GSTIN (NEVER fabricate fake GSTINs or vehicle numbers); use `crypto.randomInt` (never `Math.random`); explicitly stamp local payloads with `isSimulated: true`.
   - Enforce **E-Way Bill Rule 138** (mandatory only for goods > **₹50,000**, NOT pure services SAC `99xxxx`) and **Rule 138(10) validity** (`ceil(km / 200)` regular, `ceil(km / 20)` ODC).

---

## 4. Indian Direct Tax & MSME 43B(h) (`src/lib/tax/india-tds.ts`, `p2p-service.ts`, `compliance-export.ts`)

1. **FY 2025-26 / FY 2026-27 Personal Income Tax (Finance Act 2025):**
   - **New Regime (Sec 115BAC(1A)):** ₹75,000 std deduction; 0–4L (0%), 4–8L (5%), 8–12L (10%), 12–16L (15%), 16–20L (20%), 20–24L (25%), >24L (30%); Sec 87A rebate up to ₹12L **+ MANDATORY Marginal Relief** (tax before cess capped at `taxableIncome - ₹12,00,000`, active up to ₹12,70,588); Surcharge 10%/15%/25% (capped at 25%) with Surcharge Marginal Relief; +4% Health & Education Cess.
   - **Old Regime:** ₹50,000 std deduction; 80C cap ₹1.5L; 80D cap ₹75k/₹1L; HRA + `otherExemptions`; age slabs (60+/80+); Sec 87A ₹5L rebate; Surcharge 10%/15%/25%/37% with Marginal Relief; +4% Cess.
   - **Bonus Taxation (Sec 192):** Always include bonuses inside taxable income BEFORE computing TDS (`annualTax(regular + bonus) - annualTax(regular)`).
2. **AP Vendor TDS & Form 24Q / 26Q:**
   - Deduct TDS strictly on **taxable subtotal excluding GST** (CBDT Circular 23/2017), rounded to nearest rupee (Sec 288B), applying **Sec 206AA 20%** (5% for 194Q) whenever valid 10-char PAN is missing.
   - Enforce Finance Act 2025 thresholds: `194C` (1%/2%, ₹30k/₹1L), `194J` (2%/10%, **₹50k**), `194H` (**2%, ₹20k**), `194I` (2%/10%, **₹50k/mo**), `194Q` (0.1% excess >₹50L).
   - Separate **Form 24Q** (Salary u/s 192) and **Form 26Q** (Contractors + AP Vendor Bills) using a validated 10-char **TAN** (never substitute PAN; never hardcode fake BSR codes).
3. **MSME Section 43B(h) Compliance:**
   - Applies ONLY to **Micro & Small** manufacturing/service suppliers (NOT Medium enterprises or pure Traders).
   - Cap/flag payment due dates exceeding **15 days** (no written agreement) or **45 days** (max even with written agreement) u/s 15 MSMED Act.

---

## 5. Regime-Aware Payroll & Global Tax (`src/lib/erp/payroll-engine.ts`, `compliance-export.ts`)

Always route payroll calculations by `org.activeTaxRegime` — NEVER apply Indian EPF/ESI/PT/TDS to US or UK companies!

1. **India (`INDIA_GST`):**
   - **EPF:** Statutory default ceiling **`₹15,000.00`** (configurable upward, e.g. `₹25,000.00`). Split employer **13% statutory cost**: **EPS 8.33%** (strictly capped on ₹15k = max ₹1,250/mo) + **EPF A/c 1** (`12% - EPS`, 3.67% at ₹15k) + **EDLI 0.50%** (capped at ₹15k = max ₹75/mo) + **EPF Admin 0.50%**.
   - **ESI:** 0.75% EE / 3.25% ER; eligibility ≤₹21,000 (₹25,000 for disabled) on regular wages excl. OT with 6-month contribution-period lock (Apr–Sep / Oct–Mar); round contributions **UP to next whole rupee (`Decimal.ROUND_CEIL`)**.
   - **Professional Tax:** State-specific slabs (`MH` incl. women ≤₹25k exempt & Feb ₹300, `KA`, `TN`, `WB`, `GJ`, `TS`, `AP`, zero-PT states `DL`/`UP`/`HR`/`RJ`/`PB`).
   - **Gratuity:** Monthly accrual `Basic × 15/26 ÷ 12` (~4.81%); F&F payout `Basic × 15/26 × years` (≥5 yrs / 4y 240d; ₹20L tax-exempt cap u/s 10(10)).
   - **Salesperson Commission:** Always filter `salesInvoice` strictly by `periodMonth` date range AND `status !== "CANCELLED"`.
   - **Payroll Reversal:** Always restore `LoanAdvance.remainingBalance` and un-mark `LoanRepaymentSchedule.isDeducted`.
2. **US (`US_SALES_TAX`):**
   - **Payroll:** FICA Social Security 6.2% EE/ER (capped at $176,100 in 2025 / $184,500 in 2026) + Medicare 1.45% EE/ER + 0.9% Addl Medicare >$200k + FUTA 0.6% ER on first $7k + pre-tax 401(k) (reduces FITW, NOT FICA) + IRS Pub 15-T FITW.
   - **1099-NEC:** Strictly cash-paid basis filtered to requested tax year (`periodCode`), aggregating both Contractor Payslips AND AP Vendor Payments against the **$600.00** Box 1 threshold.
3. **UK (`UK_EU_VAT`):**
   - **MTD VAT:** Include POS sales & net Credit/Debit Notes; add Reverse Charge / PVA VAT to **BOTH Box 1 & Box 4**; format **Boxes 6, 7, 8, 9 as whole pounds (integers, zero decimals)** per HMRC MTD VAT API spec; include `box5_direction` alongside absolute `box5_netVatDue`.
   - **Payroll (2025-26 / 2026-27):** PAYE (default `1257L` £12,570 personal allowance, tapered >£100k; 20%/40%/45%), Class 1 Employee NI (8% £12,570–£50,270, 2% above), **Class 1 Employer NI 15% above £5,000 Secondary Threshold** (effective Apr 6, 2025), and Auto-Enrolment Workplace Pension (5% EE / 3% ER on Qualifying Earnings £6,240–£50,270).

---

## 6. Business Suite Double-Entry, SAC & Ind AS 115 Rules (`src/lib/suites/**`)

1. **Checkout & Payments (`finance-commerce-service.ts`):**
   - Route captured gateway inflows through Payment Gateway Clearing (`1030`), merchant fees to `6510`, and 18% GST on gateway fees to Input GST ITC (`1200`/`1203` — never expensed when eligible).
   - Settling a `SalesInvoice` MUST atomically create `CustomerPayment` + `PaymentAllocation` (never post an orphaned `RECEIPT` voucher that leaves AR aging unbalanced).
   - Bank payouts settle `1030` → `1010` via a balanced `CONTRA` voucher; service advances u/s 13(2) route to `2220` Customer Advances / Retainer Liability + `2100`/`2103` Output GST; refunds use non-destructive reversal vouchers + Credit Notes.
2. **Online Storefront Commerce (`confirmCommerceOrder`):**
   - Confirming a storefront order MUST atomically post `SalesInvoice` + `StockLedgerEntry` OUT + COGS voucher (`Dr 5000 COGS / Cr 1300 Inventory`) inside a single `$transaction` with CAS claim guards.
3. **Thrive Loyalty & Referrals (Ind AS 115 + CGST Sec 15(3)):**
   - **EARN:** Defer revenue (`Dr 4000 Sales Revenue / Cr 2230 Customer Loyalty Points Liability`).
   - **REDEEM:** Atomic CAS (`pointsBalance >= points`) + CGST Sec 15(3) pre-agreed discount release (`Dr 2230 / Cr 4000`).
   - **EXPIRE_BREAKAGE:** Atomic CAS + recognize breakage (`Dr 2230 / Cr 4210 Loyalty Breakage Income`) — **NEVER** post loyalty breakage to `4300` Scrap Recovery!
4. **Suite Service Billing SAC Codes & FX Fail-Closed Guard:**
   - Use statutory SAC codes: **CA Practice** `998221` / `998222`, **Bookings / CRM Consulting** `998314` (`9983`), **TrainerCentral Academy** `999293`, **Backstage Events & Webinars** `998596` / `9996`.
   - Enforce `resolveDocumentExchangeRate()` (fail closed when document currency differs from `org.baseCurrencyCode` and no explicit positive `exchangeRate` is supplied) before calling `createAndPostSalesInvoice`.
   - Use `decimal.js` (`d`, `mulMoney`, `divMoney`, `roundMoney`, `sumMoney`, `.sqrt()`) for ALL marketing ROI attribution, ticket coupon prorating, NPS/CSAT scoring, and PageSense A/B lift / Z-score statistics.
