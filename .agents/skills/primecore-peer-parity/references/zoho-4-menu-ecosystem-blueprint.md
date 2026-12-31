# PrimeCore ERP — Zoho 4-Menu Ecosystem Blueprint (41 Products / 53 Placements)

This reference codifies the complete reverse-engineered parity matrix for Zoho's 4 business menus inside **PrimeCore ERP** (`src/lib/erp/suite-catalog.ts`), preserving a 100% Zero-Key Free Core with unified double-entry GL, GST/TDS/VAT compliance, and `423 Locked` lifecycle enforcement.

---

## 1. Navigation & Workspace Architecture

- **9-Dot App Suite Launcher (`Alt+S`):** Opens a categorized launcher across `All (41)`, `Finance (14)`, `Sales (15)`, `Marketing (22)`, `Commerce & POS (2)`, and `Operations & ERP`.
- **Suite-Filtered Sidebar Lens:** Allows users to focus the left navigation sidebar on a single business suite (`All`, `Finance`, `Sales`, `Marketing`, `Commerce & POS`, `ERP Core`) without losing keyboard shortcuts (`Alt+K`, `F3`, `Ctrl+F3`, `Alt+Y`, `Alt+G`, `Alt+A`, `F4–F10`).
- **F11 Suite & Granular App Flags (`DEFAULT_SUITE_FEATURE_FLAGS`):** 18 feature flags (`suite*` + `app*`) that default to `true` when unset so legacy organizations require zero backfill.
- **Invariant Preservation:** `TALLY_28_GROUPS.length === 28` (suite ledgers `2230`, `4210`, `6510` sit inside existing Schedule III groups) and `report-catalog.ts` (`COMMON_REPORTS === 13`, `REPORT_CATEGORIES === 20`) remain untouched.

---

## 2. Complete 41-Product Matrix Across 4 Menus

### A. Finance Suite (14 Menu Placements)
| Product | Zoho Peer | PrimeCore Route | Core Accounting / Statutory Engine |
| :--- | :--- | :--- | :--- |
| Books & General Ledger | Zoho Books | `/accounting/coa` | 28 Tally groups, double-entry vouchers, BRS, Schedule III |
| Invoice & O2C | Zoho Invoice | `/sales/invoices` | Quotes, orders, retainers (`2220`), e-Invoice IRP, dunning |
| Payroll & Statutory | Zoho Payroll | `/payroll/runs` | India EPF/ESI/PT/24Q, US FICA/1099-NEC, UK PAYE/NI |
| Inventory & WMS | Zoho Inventory | `/wms/items` | FIFO/WAvg, multi-godown bins, batches, serials, fulfillment |
| Procurement & P2P | Zoho Procurement | `/purchases/bills` | RFQs, POs, GRNs, 3-way match, AP TDS (26Q), MSME 43B(h) |
| Billing & Subscriptions | Zoho Billing | `/sales/subscriptions` | Plans, addons, coupons, Ind AS 115 deferred revenue (`2200`) |
| Expense Management | Zoho Expense | `/spend/expenses` | Claims, corporate cards, Input GST (`1200`) vs Sec 17(5) (`6400`) |
| Spend Control | Zoho Spend | `/finance/spend` | Unified spend vs budgets, card limits, AP & travel overview |
| Sign (E-Signatures) | Zoho Sign | `/finance/sign` | SHA-256 tamper-evident envelopes, `/p/sign/[token]`, `/print/sign/[id]`, IT Act Sec 3A |
| Practice (CA Firm Hub) | Zoho Practice | `/finance/practice` | Multi-client filing calendar (GSTR/TDS/ROC/ITR) & SAC `998221`/`998222` billing |
| Checkout (Payment Pages) | Zoho Checkout | `/finance/checkout` | Hosted `/p/pay/[slug]` links, ISO/IEC 18004 UPI QR, Sec 13(2) retainers |
| Payments & Settlements | Zoho Payments | `/finance/payments` | Gateway clearing (`1030`), fees (`6510`), 18% fee ITC (`1200`/`1203`), `CONTRA` payouts |
| Solo (Solopreneur Hub) | Zoho Solo | `/finance/solo` | Unified freelancer cockpit for leads, invoices, pay links & cash |
| Commerce (Online Store) | Zoho Commerce | `/store` | Public `/p/store/[slug]`, coupons, atomic Invoice + Stock OUT + COGS (`5000`/`1300`) |

### B. Sales Suite (15 Menu Placements: 13 Primary + POS + Sign)
| Product | Zoho Peer | PrimeCore Route | Key Capability & Public Surface |
| :--- | :--- | :--- | :--- |
| CRM (Leads & Deals) | Zoho CRM | `/sales/crm` | Deterministic lead scoring, Kanban deals, weighted forecast, CAS Quote/Invoice conversion |
| Bigin (Team Pipelines) | Bigin by Zoho CRM | `/sales/bigin` | Multi-team SMB pipelines (Sales, Onboarding, Renewals, Support) |
| Bookings (Appointments) | Zoho Bookings | `/sales/bookings` | `/p/book/[slug]` IANA timezone slots, HMAC-signed `.ics`, SAC `998314` billing |
| RouteIQ (Field Sales) | Zoho RouteIQ | `/sales/routes` | Haversine stop optimization, atomic CAS field `CustomerPayment` receipts |
| Forms (Lead Intake) | Zoho Forms | `/sales/forms` | `/p/form/[slug]` DPDP Act 2023 consent intake, CRM lead push, formula-safe CSV |
| Voice (Cloud Telephony) | Zoho Voice | `/sales/voice` | PBX queues, IVR routing, CRM-linked Call Detail Records (CDR) |
| SalesIQ (Live Chat) | Zoho SalesIQ | `/sales/salesiq` | Chat widget config, visitor intent scoring, 1-click chat-to-lead conversion |
| Thrive (Loyalty & Referrals) | Zoho Thrive | `/sales/thrive` | Earn (`Dr 4000 / Cr 2230`), Redeem (`Dr 2230 / Cr 4000`), Breakage (`Dr 2230 / Cr 4210`), POS integration |
| TrainerCentral (Academy) | TrainerCentral | `/sales/academy` | `/p/course/[slug]` curriculum enrollment, progress tracking, SAC `999293` billing |
| Publish (Local Listings) | Zoho Publish | `/sales/publish` | Branch directory listings, NAP consistency score, review replies |
| DAP (Product Tours) | Zoho DAP | `/sales/dap` | In-app interactive onboarding tours with strict single-slash route validation |
| CommandCenter (Journeys) | Zoho CommandCenter | `/sales/command-center` | Omnichannel CX journey blueprints & branch nodes |
| TouchPoint (Cards & QR) | Zoho TouchPoint | `/sales/touchpoint` | `/p/card/[slug]` `.vcf` digital cards & SSRF-guarded `/p/qr/[slug]` dynamic QR |

### C. Marketing Suite (22 Menu Placements: 13 Primary + 9 Shared Above)
| Product | Zoho Peer | PrimeCore Route | Key Capability & Public Surface |
| :--- | :--- | :--- | :--- |
| Campaigns | Zoho Campaigns | `/marketing/campaigns` | DPDP-consented Email/SMS/WhatsApp broadcasts & closed-loop `SalesInvoice` ROI |
| Social | Zoho Social | `/marketing/social` | Multi-channel calendar (`DRAFT→IN_REVIEW→APPROVED→SCHEDULED→PUBLISHED`), Linkthread CTA |
| Backstage Events | Zoho Backstage | `/marketing/events` | `/p/event/[slug]`, coupons, capacity CAS, HID/QR check-in, `/print/ticket/[id]`, SAC `998596`/`9996` |
| Webinar | Zoho Webinar | `/marketing/webinars` | `/p/webinar/[slug]`, live Q&A, polls, HTTPS replay URL, attendance check-in |
| Survey | Zoho Survey | `/marketing/surveys` | `/p/survey/[slug]`, NPS (0–10) & CSAT (1–5) `decimal.js` engine, skip logic, safe CSV |
| Marketing Automation | Zoho Marketing Automation | `/marketing/automation` | Timed drip step canvas & closed-loop invoice ROI / ROAS |
| LeadChain | Zoho LeadChain | `/marketing/leadchain` | `/api/webhooks/leadchain/[token]` HMAC-SHA256 (`timingSafeEqual`) deduped CRM lead sync |
| Sites | Zoho Sites | `/marketing/sites` | `/p/site/[slug]` XSS-safe declarative JSON blocks (zero raw HTML) |
| LandingPage | Zoho LandingPage | `/marketing/landing-pages` | `/p/lp/[slug]` UTM funnels + DPDP lead capture |
| Linkthread | Zoho Linkthread | `/marketing/linkthread` | `/p/link/[slug]` mobile bio link hub + per-link click analytics |
| Domains | Zoho Domains | `/marketing/domains` | Custom domain CNAME/TXT, SSL, SPF/DKIM/DMARC verification registry |
| PageSense | Zoho PageSense | `/marketing/pagesense` | `decimal.js` A/B split lift, pooled two-proportion Z-score & conversion funnels |
| CommunitySpaces | Zoho CommunitySpaces | `/marketing/community` | `/p/community/[slug]` forums, moderation, upvotes, optional `SubscriptionPlan` paid tier |

### D. Commerce & POS Suite (2 Menu Placements)
- **Commerce (`/store`, `/p/store/[slug]`):** Catalog synced from live `Item` inventory, coupons, atomic invoicing + COGS.
- **POS Register (`/pos/register`):** Multi-tender retail checkout, Thrive Loyalty earn/redeem inside checkout `$transaction`, 80mm thermal receipts.
