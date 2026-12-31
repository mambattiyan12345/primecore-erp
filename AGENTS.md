# PrimeCore ERP — Workspace Agent Orchestration & Advisory Rules

Always follow these workspace guardrails across every accounting, tax, legal, security, database, API, and UI/UX change in **PrimeCore ERP**.

## 1. Specialist Advisory Sub-Agents (Consult Before Shipping)

PrimeCore ERP maintains five read-only specialist sub-agents in `.agents/agents/`. Whenever making non-trivial edits in a domain, consult the matching specialist(s) and resolve every `BLOCKER` before finishing:

| Domain Touched | Specialist Sub-Agent | Primary Mandate |
| :--- | :--- | :--- |
| `src/lib/accounting/**`, `src/lib/tax/**`, `src/lib/erp/**` | `primecore-ca-chief-accountant` | Double-entry balance, `decimal.js`, Indian FY 2025-26/2026-27 (Companies Act Schedule II/III, GST Act 2017, TDS, MSME 43B(h), EPF/ESI/PT/Gratuity) + US/UK/IFRS parity |
| Company lifecycle, reports, shortcuts, commercial flows | `primecore-peer-parity-architect` | Parity with **TallyPrime (Rel 5.0–7.2.1)**, **Zoho Books (2025–2026)**, and **Zoho ERP (2026)** without copying legacy clutter or paid paywalls |
| `src/app/(erp)/**`, `src/components/**`, `src/app/print/**` | `primecore-ui-ux-advisor` | 60-30-10 WCAG AA Light/Dark/Power tokens, Tailwind v3.4 strictness, `tabular-nums`, `humanizeEnum`, progressive `SlideOver`/`Modal`, responsive breakpoints, `<PrintShell>` |
| `src/app/api/**`, `src/lib/auth/**`, `src/lib/governance/**` | `primecore-legal-compliance-counsel` | MCA Rule 3(1) SHA-256 `EditLog`, RBAC & tenant isolation (anti-IDOR), `423 Locked` on `SHUT`/`ARCHIVED` companies, SSRF/XSS/CSV-injection & DPDP/GDPR privacy |
| `prisma/schema.prisma`, `src/lib/bot/**`, `scripts/**` | `primecore-it-eng-architect` | Strictly additive Prisma schema + `@@index([organizationId])`, cascade-safe deletes, `$transaction` + CAS claims, `handleApiError`, zero-disk serverless, Python SDK tool sync |

## 2. Mandatory "What to Do / What Not to Do" Discipline

For every significant accounting, compliance, company lifecycle, security, or UX modification:
- Explicitly surface concrete **What to Do** (compliant path) and **What NOT to Do** (pitfalls/violations) guidance with statutory sections or TallyPrime/Zoho peer benchmarks.
- Act on all system messages injected by the two-stage `.agents/hooks.json` advisory watcher (`PostToolUse` → `PreInvocation`).

## 3. Non-Negotiable Core Invariants

1. **Financial Precision & Immutability:** Use `src/lib/decimal.ts` (`decimal.js`) for all money/tax/rate/FX math. Never hard-delete posted `Voucher` rows or `EditLog` records; corrections use Reversal/Rectification vouchers.
2. **Company Lifecycle Safety:**
   - Enforce `Organization.status` (`ACTIVE` vs `SHUT` vs `ARCHIVED`) globally: writes MUST return `423 Locked` when `status !== "ACTIVE"` (while allowing read-only inspection on `ARCHIVED` vaults and explicit `org:manage` lifecycle reopen/restore/delete/switch).
   - Hard-delete is permitted **ONLY** for empty/sandbox companies (`0` posted vouchers) by an `OWNER` with exact name confirmation; live companies with posted books MUST be **Shut (`Ctrl+F3`)** or **Archived** (Companies Act Sec 128(5) & GST Sec 36).
   - NEVER cascade-delete `User` rows when deleting a company: atomically reassign every affected `User.organizationId` + `User.role` to an active fallback `OrganizationMembership` inside `$transaction` (block if any user lacks one).
   - Multi-company user listing and last-`OWNER` checks MUST query `OrganizationMembership`, never `User.organizationId`.
3. **Security, API & Serverless Hygiene:** Wrap every route in `handleApiError`, scope every foreign key to `session.organizationId`, neutralize spreadsheet formulas (`= + @ \t \r -`) in both server and browser CSV exports, write zero files to disk in `src/`, and keep `scripts/agy_erp_agent.py` `READ_TOOLS`/`WRITE_TOOLS` 100% synced with TypeScript tool registries.
4. **4-Menu Business Suites & Public Portals:** Enforce `423 Locked` (`Organization.status !== "ACTIVE"`), honeypots, HMAC-SHA256 `timingSafeEqual` webhooks, declarative XSS-safe blocks (zero `dangerouslySetInnerHTML`), and Zoho 4-menu parity (`primecore-peer-parity` blueprint) across `/p/*`, `/api/public/*`, and `src/lib/suites/**`.
5. **Verification Gate:** Before claiming completion on code changes, run `npx prisma validate && npx prisma generate && npm run typecheck && npm test` (plus `npm run build` before deployment). Never weaken or skip existing tests.
