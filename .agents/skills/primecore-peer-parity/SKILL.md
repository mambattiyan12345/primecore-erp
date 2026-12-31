---
name: primecore-peer-parity
description: >-
  Permanent peer-benchmark and reverse-engineering blueprint synthesizing
  TallyPrime (Release 5.0-7.2.1), Zoho Books (2025-2026), and Zoho ERP (2026)
  into PrimeCore ERP. Enforces company lifecycle parity (Create, Alter, Shut
  Ctrl+F3, Re-open, Archive Vault, Safe Delete, FY Split Alt+Y, Group Company
  Consolidation), dual-mode keyboard/visual UX, GST/IMS, retainers, dunning,
  and Schedule III reporting. Use whenever designing, building, or auditing
  PrimeCore ERP features, navigation, shortcuts, or workflows.
---

# PrimeCore ERP — TallyPrime, Zoho Books & Zoho ERP Peer Parity Skill

> **Detailed Feature-by-Feature Matrix:** Always consult [references/tally-zoho-parity-matrix.md](./references/tally-zoho-parity-matrix.md) and [references/zoho-4-menu-ecosystem-blueprint.md](./references/zoho-4-menu-ecosystem-blueprint.md) when designing or auditing modules against peer releases.

---

## 1. Strategic Peer Synthesis Philosophy

PrimeCore ERP treats **TallyPrime (Release 5.0–7.2.1)**, **Zoho Books (2025–2026)**, and **Zoho ERP (2026)** as live industry reference peers — combining their strongest capabilities while eliminating their individual limitations:

| Dimension | Take From TallyPrime (Rel 5.0–7.2.1) | Take From Zoho Books / Zoho ERP (2025–2026) | PrimeCore ERP Superpower |
| :--- | :--- | :--- | :--- |
| **Company Lifecycle** | `Alt+K` Company Menu, `F3` Switch, `Ctrl+F3` Shut, `Alt+Y` Split FY w/ Pre-Split Verification, Group Company Consolidation (`Alt+N`), `F11` Features, `F12` Configure | Manage Organizations Hub (`/settings/companies`), status pills (`Active`/`Shut`/`Archived`), guided Create Wizard, safe impact preview before delete | Cascade-safe User reassignment, Option A statutory retention lock (0-voucher hard-delete only), global `423 Locked` guard on `SHUT`/`ARCHIVED` across REST & `/api/mcp` |
| **Navigation & Speed** | `Alt+G` Go To (multi-task mid-entry), `Alt+C` Inline Master Create, `F4–F10` Voucher hotkeys, `Ctrl+N` Calculator, `Ctrl+B` Basis of Values, `Alt+F1` Detailed | Global `+` Quick-Create popover, progressive `SlideOver` drawers, clean domain sidebar, filter pills, self-service Customer & Vendor Portals | Unified Modern + Power Mode visual dialect (zero legacy teal clutter, WCAG AA Light/Dark) |
| **Statutory & Accounting** | 28 Account Groups, Schedule III BS/P&L, MCA Edit Log immutability, Connected GST / GSTR-2B IMS, MSME 43B(h), Inventory Ageing/ABC | Retainer Invoices (`2220`), Export LUT / Bill of Supply / Outward RCM, Automated Payment Reminders (Dunning), Bank Feed Quick-Categorize | Native 4-regime engine (`INDIA_GST`, `US_SALES_TAX`, `UK_EU_VAT`, `GLOBAL_CUSTOM`) + 100% Free Zero-Key Deterministic PrimeBot AI |

---

## 2. Mandatory Company Lifecycle Parity Rules

1. **Create Company Wizard (`Alt+K` → Create / `/settings/companies`):**
   - Must enforce `org:manage`, Mod-36 GSTIN/PAN consistency, TAN/CIN validation, flexible `fyStartMonth` (Apr–Mar India/UK vs Jan–Dec US/Global), `booksBeginningFrom`, seed all 28 Tally groups + `2220` Customer Advances / Retainer Liability, sync `User.role = "OWNER"` on switch, and log `EditLog`.
2. **Shut Company (`Ctrl+F3`) & Re-open:**
   - Unloads a company cleanly without deleting a single byte of data (`status: "SHUT"`, `isOpenInWorkspace: false`).
   - Switches active workspace to another open `ACTIVE` company if available; if ALL companies are shut, renders a clean Tally-style **"Company Shut — Select or Re-open Company"** lobby without forcing logout.
3. **Archive Company (Read-Only Statutory Vault) & Restore:**
   - Locks all writes (`423 Locked`) across `requireSession()` and `/api/mcp` while preserving read-only Financial Statements, Registers, EditLog, and AES-256-GCM Backups for MCA Sec 128(5) (8-year) & GST Sec 36 (6-year) statutory inspections.
4. **Safe Delete Company (Strict Option A CA/Legal Default):**
   - Strictly `OWNER`-only membership check + exact typed company-name confirmation + live Delete Impact summary.
   - **NEVER** hard-delete a company with `postedVouchers > 0` — block with MCA Sec 128(5) & GST Sec 36 statutory guidance directing to **Shut (`Ctrl+F3`)** or **Archive**.
   - **NEVER** cascade-delete any `User` row (`User.organization` cascades in Prisma) — atomically reassign every affected `User` to an active fallback `OrganizationMembership` inside `$transaction`, blocking deletion if any user lacks a fallback active company. Write a permanent tombstone `EditLog` in the actor's fallback org.
5. **Split Company Data by Financial Year (`Alt+Y`):**
   - Mandatory **Pre-Split Verification (`List of Errors`)**: verify zero unbalanced vouchers, surface draft/pending voucher warnings, compute balanced closing TB as of `splitDate - 1ms`.
   - Fold closing P&L into Retained Earnings (`3100`) so carried-forward Balance Sheet opening balances satisfy `SUM(Dr) === SUM(Cr)` to the exact cent/paisa. Preserve team memberships and carry forward masters cleanly.
6. **Group Company Consolidation:**
   - Combine 2+ member companies (with ownership % & reporting currency) into consolidated Trial Balance, P&L, and Balance Sheet with Tally `Alt+N` side-by-side member comparison columns using `decimal.js` FX conversion.
   - Deleting a `GroupCompany` wrapper MUST explicitly preserve all member `Organization` companies intact.

---

## 3. Keyboard Shortcut & Ergonomics Parity Map

| Shortcut | Action | Peer Origin |
| :--- | :--- | :--- |
| `Alt+K` | Company Menu (Create / Alter / Switch / Shut / Archive / Split / Groups) | TallyPrime `Alt+K` |
| `F3` / `Alt+F3` | Select / Switch Company | TallyPrime `F3` |
| `Ctrl+F3` | Shut Active Company (zero data loss) | TallyPrime `Ctrl+F3` |
| `Alt+Y` | Data Menu (FY Split & Backup/Restore) | TallyPrime `Alt+Y` |
| `F11` / `F12` | Company Features / Configure Drawer | TallyPrime `F11` / `F12` |
| `Alt+G` / `Cmd+K` | Go To Reports & Modules (non-destructive jump) | TallyPrime `Alt+G` |
| `Alt+C` | Inline Master Create (Party, Ledger w/ Account Group picker, Item, Godown, UoM, Cost Centre) | TallyPrime `Alt+C` |
| `Alt+A` | PrimeBot AI Copilot Drawer | PrimeCore Native |
| `Ctrl+N` | Inline Calculator Panel | TallyPrime `Ctrl+N` |
| `F4`–`F10` | Contra, Payment, Receipt, Journal, Sales, Purchase, POS | TallyPrime Vouchers |
| `Ctrl+B` / `Alt+F1` | Basis of Values (Posted vs All) / Detailed vs Condensed Report | TallyPrime Reports |
| TopBar `+` | Global Quick-Create Popover | Zoho Books / Zoho ERP |
| `Alt+S` | 9-Dot App Suite Launcher (41 products / 53 placements across Finance, Sales, Marketing, Commerce & POS) | Zoho 4-Menu Ecosystem |

---

## 3.5 Zoho 4-Menu Ecosystem Parity Rules

- Maintain all **41 unique apps / 53 placements** in `src/lib/erp/suite-catalog.ts` (`Finance [14]`, `Sales [15]`, `Marketing [22]`, `Commerce & POS [2]`) with F11 enablement flags (`DEFAULT_SUITE_FEATURE_FLAGS`) defaulting to `true` when unset.
- Preserve **Zero-Key Free Core** across every suite app (Checkout, Sign, CRM, Bookings, Thrive Loyalty, Commerce, Campaigns, Events, Webinars, Surveys, LeadChain, Sites, PageSense, CommunitySpaces) — external dispatch webhooks remain strictly optional and SSRF-guarded.
- Never alter `TALLY_28_GROUPS.length === 28` or `report-catalog.ts` (`COMMON_REPORTS === 13`, `REPORT_CATEGORIES === 20`) when extending suites.

---

## 4. What Not to Do When Reverse-Engineering Peers

- **Do NOT** copy TallyPrime's dated teal/yellow UI chrome or cryptic unlabeled grids — render every Tally capability inside PrimeCore's WCAG AA 60-30-10 design system.
- **Do NOT** copy Zoho's paid feature paywalls or lock core accounting/exports behind third-party API keys — keep 100% Zero-Key Free Core parity.
- **Do NOT** build duplicate backend engines without first checking existing PrimeCore services (`financial-reports.ts`, `india-gst.ts`, `india-tds.ts`, `p2p-service.ts`, `o2c-service.ts`, `dunningRules`, `fixed-assets.ts`).
- **Do NOT** relax MCA Rule 3(1) immutability, multi-tenant isolation, or `decimal.js` precision in the name of convenience.
