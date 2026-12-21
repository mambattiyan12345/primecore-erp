# PrimeCore ERP — Indian (FY 2025-26 / FY 2026-27) & Global Tax Reference Matrix

## 1. India Income Tax — New Regime (Sec 115BAC(1A), Finance Act 2025)
- **Standard Deduction (Salaried):** ₹75,000
- **Slabs:**
  | Taxable Income Slab | Rate |
  |---|---|
  | Up to ₹4,00,000 | 0% |
  | ₹4,00,001 – ₹8,00,000 | 5% |
  | ₹8,00,001 – ₹12,00,000 | 10% |
  | ₹12,00,001 – ₹16,00,000 | 15% |
  | ₹16,00,001 – ₹20,00,000 | 20% |
  | ₹20,00,001 – ₹24,00,000 | 25% |
  | Above ₹24,00,000 | 30% |
- **Section 87A Rebate:** Full rebate up to ₹60,000 when taxable income ≤ ₹12,00,000 (effective ₹12,75,000 gross salary tax-free).
- **Section 87A Marginal Relief (Mandatory):** For taxable income > ₹12,00,000 up to ₹12,70,588, tax before cess is capped at `taxableIncome - ₹12,00,000`.
- **Surcharge (New Regime — capped at 25%):** >₹50L: 10% | >₹1Cr: 15% | >₹2Cr: 25% (each with Surcharge Marginal Relief).
- **Health & Education Cess:** 4% on `(taxAfterRebate + surcharge)`.

## 2. India TDS Matrix (Finance Act 2025 — FY 2025-26 / FY 2026-27)
| Section | Nature of Payment | Rate | Threshold | No-PAN (Sec 206AA) |
|---|---|---|---|---|
| `192` | Salaries | Slab Rate | Basic exemption | 20% (or slab) |
| `194C` | Contractors (Ind/HUF / Others) | 1% / 2% | ₹30,000 single / ₹1,00,000 FY | 20% |
| `194J(a)` | Technical Services / Call Centre | 2% | **₹50,000** (revised FY25-26) | 20% |
| `194J(b)` | Professional Services / Royalty | 10% | **₹50,000** (revised FY25-26) | 20% |
| `194H` | Commission / Brokerage | **2%** | **₹20,000** (revised FY25-26) | 20% |
| `194I(a)` | Rent — Plant & Machinery | 2% | **₹50,000 / month** (revised FY25-26) | 20% |
| `194I(b)` | Rent — Land / Building / Furniture | 10% | **₹50,000 / month** (revised FY25-26) | 20% |
| `194Q` | Purchase of Goods (Buyer TO > ₹10Cr) | 0.1% on excess | ₹50,00,000 FY aggregate | 5% |

*Rule (CBDT Circular 23/2017):* Deduct TDS strictly on taxable value **excluding GST** when GST is indicated separately. Round to nearest rupee u/s 288B.

## 3. India GST Key Thresholds & Rules
- **GSTIN:** 15 chars `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$` + Mod-36 checksum.
- **UTGST States (No Legislature):** `04` Chandigarh, `26` DNH&DD, `31` Lakshadweep, `35` A&N, `38` Ladakh.
- **HSN Mandate (Notif 78/2020-CT):** AATO ≤ ₹5Cr → 4 digits (B2B); AATO > ₹5Cr → 6 digits (all).
- **GSTR-1 B2CL Threshold:** Inter-state unregistered > **₹1,00,000** (Notif 12/2024-CT, reduced from ₹2.5L).
- **GSTR-1 Table 12:** Split into `hsn_b2b` and `hsn_b2c` (GSTN May 2025).
- **GSTR-3B Rule 88A Set-Off:** IGST ITC → IGST → CGST → SGST; CGST ITC → CGST → IGST (**never SGST**); SGST ITC → SGST → IGST (**never CGST**); RCM 3.1(d) is **100% cash-only**.
- **E-Invoice IRP v1.1:** Mandatory for AATO ≥ ₹5Cr (B2B, SEZ, Export — NEVER domestic B2C); date format `DD/MM/YYYY`; 30-day reporting cap for AATO ≥ ₹10Cr (effective Apr 1, 2025).
- **E-Way Bill (Rule 138):** Goods > ₹50,000 (not pure services SAC `99xxxx`); validity `ceil(km / 200)` days regular, `ceil(km / 20)` days ODC.

## 4. India Payroll & Labour Law Matrix
- **EPF (EPF & MP Act 1952):** Statutory ceiling **₹15,000** (configurable upward). EE: 12%. ER: **13%** total = EPS A/c 10 `8.33%` (strictly capped on ₹15k = max ₹1,250) + EPF A/c 1 (`12% - EPS`, 3.67% at ₹15k) + EDLI A/c 21 `0.50%` (max ₹75) + Admin A/c 2 `0.50%`.
- **ESI (ESIC Act):** EE `0.75%`, ER `3.25%`, threshold ₹21,000 (₹25,000 disabled) on regular wages excl. OT, 6-month contribution period lock (Apr–Sep / Oct–Mar), **round UP to next whole rupee**.
- **Gratuity (1972 Act):** Accrual `Basic × 15/26 ÷ 12` (~4.81%); Payout `Basic × 15/26 × years` (≥5 yrs / 4y 240d), ₹20,00,000 exempt cap u/s 10(10).
- **MSME Sec 43B(h):** Micro & Small enterprises only — max **15 days** (no written agreement) / **45 days** (with written agreement).

## 5. Fixed Assets — Schedule II vs IT Act Sec 32
| Asset Class | Schedule II Useful Life | Schedule II WDV % | IT Act Sec 32 Block WDV % |
|---|---|---|---|
| Computers & Laptops | 3 yrs (36m) | 63.16% | 40% |
| Servers & Networks | 6 yrs (72m) | 39.30% | 40% |
| Office Equipment | 5 yrs (60m) | 45.07% | 15% |
| Motor Vehicles | 8 yrs (96m) | 31.23% | 15% |
| Furniture & Fixtures | 10 yrs (120m) | 25.89% | 10% |
| Plant & Machinery (General) | 15 yrs (180m) | 18.10% | 15% |
| Factory Buildings | 30 yrs (360m) | 9.50% | 10% |

*Schedule II:* 5% default residual value, day-count pro-rata, Opening-FY WDV (no monthly compounding).
*IT Act Sec 32:* Block WDV, put to use ≥180 days = 100% rate, <180 days = 50% rate; negative block = Sec 50 STCG.

## 6. Global Standards (US & UK — 2025 / 2026)
- **US Payroll:** SS 6.2% EE/ER (wage base $176,100 in 2025 / $184,500 in 2026), Medicare 1.45% EE/ER + 0.9% Addl >$200k, FUTA 0.6% ER on first $7,000, 401(k) pre-tax reduces FITW (not FICA), IRS Pub 15-T FITW.
- **US 1099-NEC:** Cash-paid basis per calendar tax year across Contractors + AP Vendors; $600 threshold.
- **UK MTD VAT:** Boxes 1–5 to 2dp; **Boxes 6–9 whole pounds (integers)**; Reverse Charge / PVA added to BOTH Box 1 & Box 4.
- **UK Payroll (2025-26 / 2026-27):** PAYE `1257L` (£12,570 allowance, tapered >£100k; 20%/40%/45%), Employee Class 1 NI 8% (£12,570–£50,270) + 2% (>£50,270), **Employer Class 1 NI 15% above £5,000 Secondary Threshold**, Workplace Pension 5% EE / 3% ER on £6,240–£50,270 Qualifying Earnings.
