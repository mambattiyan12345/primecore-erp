# TallyPrime (Rel 5.0–7.2.1), Zoho Books (2025–2026) & Zoho ERP (2026) Parity Matrix

This reference matrix tracks exact feature-by-feature parity between our reference peers and **PrimeCore ERP**, guiding continuous reverse-engineering and upgrade waves.

---

## 1. Company Lifecycle & Multi-Entity Architecture

| Capability | TallyPrime (Rel 5.0–7.2.1) | Zoho Books / Zoho ERP (2025–2026) | PrimeCore ERP Implementation |
| :--- | :--- | :--- | :--- |
| **Create Company** | `Alt+K` → Create (FY start, books beginning from, state, GSTIN, base currency) | Manage Organizations → New Organization wizard | `/settings/companies` + `Alt+K` + `POST /api/organization/companies` (`createCompanyWithSetup`: Mod-36 GSTIN/PAN, TAN/CIN, `fyStartMonth`, `booksBeginningFrom`, 28 groups + `2220`) |
| **Alter Company** | `Alt+K` → Alter (edit legal/tax profile, logged in Edit Log) | Organization Profile settings | `/settings/companies` + `PATCH /api/organization/companies` (`ALTER`: blocked on `SHUT`/`ARCHIVED`, logged to `EditLog`) |
| **Switch / Select Company** | `F3` / `Alt+F3` Switch between loaded companies | Top-right Org Switcher dropdown | TopBar switcher + `F3` / `Alt+K` modal + `PATCH` (`SWITCH`) + PrimeBot `switch_company` |
| **Shut Company** | `Ctrl+F3` Unload company from workspace without deleting data; lobby if all shut | Deactivate / mark inactive | `Ctrl+F3` + `/settings/companies` + `shutCompany` (`status: SHUT`, switches to active fallback or shows Tally-style **"Company Shut"** lobby) + `reopenCompany` |
| **Archive / Statutory Vault** | Read-only archived backup folder for MCA 8-year / GST 6-year audits | Mark organization inactive / archive | `archiveCompany` (`status: ARCHIVED`, global `423 Locked` on all writes while keeping reports/EditLog/backups readable) + `restoreArchivedCompany` |
| **Delete Company** | `Alt+K` → Alter → `Alt+D` (dangerous if no retention check) | Manage Orgs → Delete Org (typed confirm; blocks active subscriptions) | `safeDeleteCompany` (Option A: `OWNER`-only, blocks if `postedVouchers > 0` w/ MCA Sec 128(5) & GST Sec 36 citation, atomic cascade-safe `User` reassignment inside `$transaction`, tombstone `EditLog`) |
| **Split Company by FY** | `Alt+Y` → Split → Verify Data (`List of Errors`) → Split Company Data | Manual year-end closing & opening balances | `Alt+Y` + `verifyCompanyDataBeforeSplit` + `splitCompanyByFiscalYear` (folds closing P&L into `3100` Retained Earnings, carries balanced BS opening TB + masters + team memberships) |
| **Group Company Consolidation** | `Alt+K` → Create Group Company; `Alt+N` Auto Column member comparison; Delete Group preserves members | Multi-entity consolidation (Zoho ERP 2026) | `GroupCompany` + `GroupCompanyMember` models + `getConsolidatedGroupFinancials` (FX converted via `decimal.js`, side-by-side member columns, safe group delete preserving members) |
| **Company Features & Configure** | `F11` Company Features (Accounting/Inventory/Tax/Payroll toggles), `F12` Configure | Preferences & Module Toggles | `Organization.featureFlagsJson` (`F11`) & `Organization.uiConfigJson` (`F12`) via `UPDATE_FEATURES` |

---

## 2. Core Accounting, Reporting & Governance

| Capability | TallyPrime | Zoho Books / Zoho ERP | PrimeCore ERP Target |
| :--- | :--- | :--- | :--- |
| **Chart of Accounts** | 28 Primary & Sub-Groups, bulk alter, Schedule III | Account hierarchy + bulk update | 28 Tally groups + statutory split ledgers (`1200–1205`, `2100–2105`, `2150–2157`, `2220`, `2300`, `2400`, `6400`) + bulk COA update |
| **Financial Statements** | Horizontal/Vertical BS & P&L, Schedule III, Ratio Analysis, Cash/Funds Flow | Accrual/Cash BS, P&L, Indirect Cash Flow, Ratios | `financial-reports.ts` (FY-scoped TB, Schedule III BS + P&L + MSME Ageing, AS 3 Indirect Cash Flow w/ CFO/CFI/CFF reconciliation, Quick Ratio/DSO/DPO/Runway, Group Consolidated) |
| **Report Controls** | `Ctrl+B` Basis of Values (Posted vs Optional/Memo), `Alt+F1` Detailed/Condensed, `Alt+F2` Change Period | Date-range presets & custom views | TopBar FY date sync + `Ctrl+B` `basisMode` + `Alt+F1` expand/collapse + Saved Views |
| **Audit Trail & Locks** | MCA Edit Log (Release 2.1–7.2.1), Security Control, Period/Voucher Lock | Audit Trail & Transaction Locking (Accountant/Sales/Purchases/Banking) | SHA-256 hash-chained `EditLog`, `PERIOD`/`MODULE`/`DOCUMENT` locks, FY Close/Reopen, Maker-Checker SoD (no self-approval) |
| **Real-Time Accounting Advisor** | Exception Reports & GST Validation alerts | Validation nudges on bills/invoices | Deterministic `decimal.js` `advisor-engine.ts` + `<AccountingAdvisorBanner />` (What to Do / What NOT to Do + Statutory Citations + 1-click Auto-Fix) |

---

## 3. GST, Direct Tax, O2C, P2P & Banking Parity

| Capability | TallyPrime (Rel 5–7.2.1) | Zoho Books / Zoho ERP | PrimeCore ERP Target |
| :--- | :--- | :--- | :--- |
| **GST Returns & IMS** | Connected GSTR-1/3B/2B, GSTN Invoice Management System (`ACCEPT`/`REJECT`/`PENDING`), HSN B2B/B2C Table 12 | Direct GST filing, GSTR-2B reconciliation, IMS action tracking | `compliance-export.ts` (GSTR-1 incl. B2CL >₹1L, POS B2CS, Table 12 `hsn_b2b`/`hsn_b2c`, GSTR-3B Rule 88A set-off) + persisted `VendorBill.imsAction` |
| **Sales & O2C** | Tax Invoice, Export LUT/Bond, Bill of Supply, Outward RCM, E-Invoice/E-Way Bill | Retainer Invoices & Advance Application, Quotes→SO→Invoice, Automated Payment Reminders (Dunning), Customer Portal | `o2c-service.ts` (`2220` Retainer Liability, `supplyType` `EXPWOP`/`EXEMPT`/`SEZ`, Outward RCM, auto `dueDate` from `Party.paymentTermsDays`, `dunning-engine.ts`, Customer Portal) |
| **Purchases & P2P** | Purchase Voucher w/ Inward RCM, Sec 17(5) Ineligible ITC, TDS deduction, MSME 43B(h) | Bills w/ TDS, 3-Way Match, Landed Cost, Vendor Portal & RFQs | `p2p-service.ts` (`2105` RCM Payable, `2157` Vendor TDS Payable, `6400` Sec 17(5) Expense, MSME 43B(h) 15/45d checks, tenant-scoped RFQ/Landed Cost) |
| **Banking & Reconciliation** | Auto BRS, Cheque Register, Banking Utilities | Bank Feeds + Rules + Quick Categorize bulk voucher creation | `banking/reconciliation` + `BankMatchRule` + Quick Categorize bulk voucher creation |
| **Payroll & Statutory** | Payroll Vouchers, PF/ESI/PT/TDS | Zoho Payroll integration (EPF/ESI/PT/24Q/Gratuity/Payslips) | Regime-aware `payroll-engine.ts` (`INDIA_GST` / `US_SALES_TAX` / `UK_EU_VAT`), `2150` Statutory Payables & `2300` Net Salaries Payable, CSV formula-safe bank/statutory downloads |
| **AI & Automation** | TallyPrime Connected Services & Smart Assist | Zia Insights & Document OCR | Track A Zero-Key + BYOK PrimeBot & Track B Google Antigravity Python Multi-Subagent SDK via `/api/mcp` |
