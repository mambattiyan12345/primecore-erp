---
name: primecore-legal-security
description: >-
  Enforces PrimeCore ERP's corporate legal, statutory, privacy, and application
  security invariants across Indian (Companies Act 2013 Rule 3(1), CGST Rules 46/48/55,
  MSMED Act 2006, DPDP Act 2023, IT Act 2000) and Global (GDPR, OWASP) standards.
  Use whenever creating, modifying, reviewing, or auditing API routes, authentication,
  RBAC, governance locks/approvals/EditLog, portals, webhooks, file uploads, exports,
  backups, or statutory print documents.
---

# PrimeCore ERP Legal, Regulatory & Security Skill (`primecore-legal-security`)

This skill codifies the mandatory security, tenant-isolation, MCA audit-trail, statutory disclosure, and data-privacy invariants for **PrimeCore ERP**. Every API route, server component, domain service, and print template MUST obey these rules without exception.

---

## 1. Secrets, Sessions & RBAC (Fail-Closed Authentication)

1. **No Production Secret Fallbacks (`src/lib/env.ts`)**:
   - Production runtime (`NODE_ENV === "production" && NEXT_PHASE !== "phase-production-build"`) MUST throw fatally if neither `JWT_SECRET` nor `AUTH_SECRET` is configured, if it is `< 16` characters, or if it matches the development fallback string.
   - Public demo seeding (`/api/system/demo-seed`) MUST be gated by `ALLOW_PUBLIC_DEMO_SEED !== "false"`, MUST NEVER leak credentials when disabled (`403`), and MUST include a non-destructive idempotent guard so repeated calls never duplicate live records.
2. **Live Session Re-Validation (`src/lib/auth/session.ts`)**:
   - `getSessionUser()` MUST verify the JWT signature AND re-check live `User.isActive`, `OrganizationMembership.role`, and organization membership in PostgreSQL (skipping DB only in explicit `NODE_ENV === "test" && !DATABASE_URL` unit tests). Deactivated or demoted users MUST lose access immediately rather than waiting for JWT expiry.
   - Never fail open to `"OWNER"` when a membership lookup fails or returns empty (`src/lib/bot/company-guard.ts` must fall back to verified active `User.role` for the active org, or least-privilege `"VIEWER"`).
3. **Explicit RBAC & Privilege Hierarchy**:
   - Every API route handler AND every SSR print page (`src/app/print/**`) MUST enforce explicit permission checks (`requireSession("<permission>")` or `hasPermission(session.role, "<permission>")`). In particular, payroll prints (`payslip`, `payroll-register`) require `payroll:operate`; tax-regime and company-profile changes (`activeTaxRegime`, `UPDATE_PROFILE`) require `org:manage`; anomaly resolution/scans require `accounting:write`.
   - Role hierarchy (`src/app/api/users/route.ts`): `ADMIN` MUST NEVER create, promote to, deactivate, or modify an `OWNER` account. Prevent self-deactivation and demoting/deactivating the last active `OWNER`. Always sync `OrganizationMembership.role` atomically inside `$transaction` when updating `User.role`.
4. **Company Lifecycle Safety (§1.5 — `SHUT`, `ARCHIVED`, Cascade-Safe Delete & Multi-Company Users)**:
   - **`423 Locked` Enforcement on Non-Active Companies**: `requireSession()` (`src/lib/auth/session.ts`) AND `/api/mcp` (`src/app/api/mcp/route.ts`) MUST enforce `Organization.status` globally — throwing `423 Locked` on all write permissions (`*:write`, `*:post`, `*:operate`, `locks:manage`, `users:manage`, `approvals:*`, `budgets:manage`, `assets:manage`, `forex:revalue`, `mcp:stage_write`, `mcp:commit`) whenever `status !== "ACTIVE"`, while permitting read-only access on `ARCHIVED` statutory vaults and explicit `org:manage` lifecycle actions (`REOPEN`, `RESTORE`, `SWITCH`, `DELETE`).
   - **Cascade-Safe Company Deletion**: Because `User.organization` uses `onDelete: Cascade` in Prisma, `safeDeleteCompany()` MUST:
     1. Require `OWNER`-only membership and exact typed company-name confirmation.
     2. Block permanent hard-delete whenever `postedVouchers > 0` (Companies Act 2013 Sec 128(5) 8-year & GST Act Sec 36 6-year statutory retention — direct owners to **Shut (`Ctrl+F3`)** or **Archive**).
     3. Atomically reassign EVERY `User` whose `User.organizationId === targetOrganizationId` to another `ACTIVE` `OrganizationMembership` inside the same `$transaction` (blocking deletion if ANY affected user has no fallback active company so ZERO users are ever cascade-deleted).
     4. Record a permanent tombstone `EditLog` in the actor's fallback organization.
   - **Multi-Company Source of Truth**: User listings, membership lookups, and last-`OWNER` checks (`/api/users`) MUST query `OrganizationMembership` (NOT `User.organizationId`), because a user's `User.organizationId` moves whenever they switch companies.

---

## 2. Zero-Trust Multi-Tenant Isolation (Anti-IDOR Invariant)

1. **Scope Primary Entities AND Every Foreign Key**:
   - NEVER call `findUnique`, `findUniqueOrThrow`, `update`, `updateMany`, `delete`, or `deleteMany` on a bare client-supplied `id` without verifying `organizationId: session.organizationId` (or relational ownership such as `fiscalYear: { organizationId }` / `person: { organizationId }`).
   - Before writing child or cross-referenced records, explicitly verify tenant ownership for EVERY foreign key: `accountId`, `costCentreId`, `partyId`, `personId`, `leaveTypeId`, `leaveRequestId`, `periodId`, `fiscalYearId`, `billId`, `invoiceId`, `statementLineId`, `rfqId`, `bankAccountId`, `itemId`, `godownId`.
   - Prefer `assertTenantOwnership()` (`src/lib/bot/company-guard.ts`) or scoped `findFirst` checks inside the same `prisma.$transaction`.

---

## 3. Companies Act 2013 — MCA Rule 3(1) Audit Trail, Period Locks & SoD

1. **Tamper-Evident Append-Only `EditLog` (`src/lib/governance/edit-log.ts`)**:
   - Every financial posting, governance state change, user/RBAC change, period/FY lock change, document upload/delete, webhook registration, portal token issuance, vendor portal bid, and anomaly resolution MUST write an `EditLog` inside the same database transaction.
   - `recordEditLog` maintains a per-organization SHA-256 hash chain (`diffJson._integrity = { alg: "SHA-256", prevHash, prevLogId, entryHash, recordedAt }`).
   - NEVER hard-delete posted `Voucher` rows or `EditLog` entries (including on import rollbacks — cancel/reverse instead).
   - Backups (`src/lib/erp/backup-restore.ts`) MUST include `editLogs` to satisfy 8-year statutory preservation (Companies Act Sec 128(5) & GST Sec 36).
2. **Immutable Posted Vouchers (`src/app/api/accounting/vouchers/[id]/route.ts`)**:
   - `CANCELLED` vouchers are permanently immutable (reject `ALTER` and `POST`).
   - When `Organization.enableEditLogLocked` is true (default), reject direct `ALTER` of `POSTED` vouchers — require a reversal voucher or Credit/Debit Note.
   - Voucher `EditLog` entries MUST snapshot full line-level `previousJson` and `nextJson` (account, cost centre, debit, credit, base amounts, narration), never header-only summaries.
3. **Uniform Lock Enforcement (`src/lib/governance/record-lock.ts`)**:
   - `assertNotLocked()` MUST enforce `PERIOD` (including `AccountingPeriod.status`), `MODULE` (`LockScope.MODULE`), and `DOCUMENT` (`LockScope.DOCUMENT`) locks.
   - When changing a voucher's `postingDate`, check `assertNotLocked()` on BOTH the original `existing.postingDate` AND the target `effectiveDate` so entries cannot be moved out of a closed period.
4. **Maker-Checker Segregation of Duties (`src/lib/governance/approval-engine.ts`)**:
   - `processApprovalDecision()` MUST reject self-approval (`request.requestedById === params.actorId`).
   - Before transitioning an approved voucher to `POSTED`, re-verify tenant ownership, non-`CANCELLED` status, and `assertNotLocked()`.

---

## 4. External Surfaces, Webhooks, Uploads, Exports & Portals

1. **Webhook SSRF Defense (`src/app/api/customization/route.ts`)**:
   - `WebhookEndpoint.targetUrl` MUST be `https://`-only, reject embedded credentials, and block `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.home.arpa`, cloud metadata (`169.254.169.254`, `metadata.google.internal`, `instance-data`), all IPv4 loopback/RFC1918/CGNAT/link-local/multicast/reserved CIDRs, and IPv6 `::`, `::1`, ULA (`fc00::/7`), link-local (`fe80::/10`), multicast (`ff00::/8`), and IPv4-mapped `::ffff:*`.
2. **Upload & URL XSS Defense (`src/app/api/documents/route.ts`, `src/app/api/organization/companies/route.ts`)**:
   - Enforce an explicit safe MIME allowlist (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/csv`, `text/plain`, `application/json`, `application/xml`, Office docs). Strictly reject `text/html`, `image/svg+xml`, JavaScript MIME types, `javascript:`/`vbscript:` URLs, and `.svg` logos.
   - Require `https://`-only for `externalUrl` and `logoUrl` (blocking localhost/private/metadata hosts) and validate `dataUrl` base64 MIME matches declared `mimeType`.
3. **Spreadsheet Formula Injection & Export Headers (`src/lib/bot/exporter.ts`, `src/app/api/bot/export/route.ts`, client-side CSV exports)**:
   - Neutralize leading `=`, `+`, `@`, `\t`, `\r`, and non-numeric leading `-` (prefixing `'`) across **BOTH** server-side exports (CSV headers, CSV cells, XLSX inline strings/banners/headers in `exporter.ts`) **AND** client-side browser CSV downloads (e.g., `reports/suite`, `payroll/runs` Bank/ESIC/24Q files).
   - Set `X-Content-Type-Options: nosniff` on all file downloads, and attach strict sandbox `Content-Security-Policy` (`default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; frame-ancestors 'none'`) + `X-Frame-Options: DENY` + `Referrer-Policy: no-referrer` on inline HTML exports.
   - Disable XML external entity expansion (`processEntities: false`) in XML importers.
4. **Security Headers (`next.config.ts`, `src/middleware.ts`)**:
   - Always send `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and a `Content-Security-Policy` with `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.
5. **Customer & Vendor Portal Isolation (`src/app/api/sales/parties/route.ts`, `src/app/api/portal/*`)**:
   - Verify `party.organizationId` AND match `portalRole` against `partyType` before minting 32-byte `base64url` tokens; log token issuance to `EditLog` without logging the raw token.
   - Enforce `access.isActive`, `access.portalRole`, AND `access.expiresAt` on EVERY `GET` and `POST` portal route; accept header tokens (`x-portal-token` / `Authorization: Bearer`) in addition to query params.
   - Never leak internal `DRAFT`/`CANCELLED` documents, internal credit/GL fields, or competitor vendors' RFQ `quoteLines` (`quoteLines` MUST filter `where: { vendorId: access.partyId }`). Verify `rfq.organizationId`, `rfq.status === "OPEN"`, and vendor invite before accepting bids.

---

## 5. Statutory Disclosures & Data Privacy (CGST, MSMED, DPDP Act 2023, GDPR)

1. **Statutory Print Disclosures (`src/app/print/**`)**:
   - **India GST Tax Invoices (CGST Rule 46 + MSMED Act 2006 Sec 15/16/22)**: Must include Supplier Legal Name, GSTIN, Registered Address; Recipient Name, GSTIN/Unregistered, Address, Place of Supply + State Code; Reverse Charge (`Yes`/`No`); per-line HSN/SAC, Taxable Value, Discount, CGST/SGST/IGST split & HSN summary; Due Date; Amount in Words; Authorized Signatory; full 64-char IRN + QR slot (when applicable); and MSME UDYAM + 45-day delayed payment interest clause.
   - **Simulated e-Invoice / e-Way Bill Guard (`src/lib/erp/compliance-export.ts`)**: Locally generated IRN/EWB hashes MUST be clearly flagged `isSimulated: true` / `DRAFT IRP PAYLOAD` and NEVER printed as live NIC-registered IRNs without real GSP/IRP transmission (CGST Act Sec 122 / Sec 129 liability).
2. **PII Protection, Encryption & Zero Secret Logging (DPDP Act 2023 / IT Act Sec 43A / GDPR)**:
   - Mask sensitive contact/identity fields (`email`, `phone`, `pan`, `uanNumber`, `esiNumber`, `bankAccountNumber`) on external portals and non-HR views.
   - Encrypt full organization backups with AES-256-GCM when `BACKUP_ENCRYPTION_KEY` is configured, validate `organizationId` and schema on restore, and log restore actions to `EditLog`.
   - BYOK AI keys (`x-primecore-gemini-key`, `GEMINI_API_KEY`) MUST remain header-only (`x-goog-api-key`), NEVER persisted in PostgreSQL, NEVER logged in `EditLog` or error responses, and outbound AI requests must respect external data-transfer disclosures.
   - NEVER log passwords, raw API/portal tokens, JWT secrets, or raw credentials in `EditLog`, console output, or API error payloads.

---

## 6. Public Portals (`/p/*`, `/api/public/*`) & Inbound Webhooks (`/api/webhooks/leadchain/*`)

1. **Mandatory `423 Locked` Enforcement on Unauthenticated Public & Webhook Writes:**
   - Every public portal mutation (`/api/public/pay`, `/store`, `/sign`, `/book`, `/form`, `/course`, `/touchpoint`, `/event`, `/survey`, `/web`, `/community`) AND `/api/webhooks/leadchain/[token]` MUST call `assertActiveOrganizationForMutation(org.status)` and return **HTTP `423 Locked`** whenever `Organization.status !== "ACTIVE"` (`SHUT` or `ARCHIVED`).
   - All public form/booking/registration/survey/community/web lead routes MUST enforce an anti-spam honeypot check (`_hp` / `website`) and strict Zod validation.
2. **Declarative XSS-Safe Web Builders & URL Allowlists:**
   - Sites, LandingPage, and Linkthread MUST be strictly scoped to `WebPublishAsset.kind IN ("SITE", "LANDING_PAGE", "LINKTHREAD")` (isolated from `COMMERCE_STOREFRONT` and Sales Ops assets), store strictly Zod-validated declarative JSON blocks, and render with **ZERO `dangerouslySetInnerHTML`**!
   - Validate all user-supplied redirect/CTA/replay/media URLs via `assertSafePublicRedirectUrl` / `assertSafeBlockUrl` (allowing only safe `https://`/`http://` public hosts or single-slash internal paths `^/(?!/)`; blocking `javascript:`, `data:`, `vbscript:`, protocol-relative `//`, localhost, RFC1918/link-local IPs, and cloud metadata).
3. **Cryptographic Inbound Webhook Verification (LeadChain):**
   - `/api/webhooks/leadchain/[token]` MUST verify `x-leadchain-signature` (or `x-hub-signature-256`) HMAC-SHA256 over the **raw request body** via `crypto.timingSafeEqual` and fail closed with **HTTP `401`** if missing or invalid.
4. **IT Act Sec 3A E-Sign Disclosure & DPDP Act 2023 Consent:**
   - Sign (`/p/sign/[token]` & `/print/sign/[id]`) MUST display the Simple Electronic Signature disclosure (IT Act, 2000 Sec 3A / US ESIGN) clarifying that Schedule I statutory instruments require licensed Aadhaar eSign / Class-3 DSC.
   - Forms, Surveys, Web lead-capture blocks, and Broadcast Campaigns MUST capture explicit DPDP Act 2023 `consentGiven` records and exclude non-consented contacts from broadcast audiences.
   - All suite CSV exports (Forms, Surveys, Reports) MUST use `buildSafeCsv` (`src/lib/ui/csv-safety.ts`) neutralizing `=`, `+`, `@`, `\t`, `\r`, and non-numeric leading `-` with `X-Content-Type-Options: nosniff`.
