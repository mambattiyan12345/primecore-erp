---
name: primecore-eng-it-ops
description: >-
  Codifies PrimeCore ERP Software Engineering, QA, and IT Infrastructure
  standards: unified handleApiError error mapping, strict tenant-ID isolation,
  Prisma $transaction + atomic CAS claim patterns, decimal.js precision,
  XXE-safe non-destructive importer rollbacks, in-memory AES-256-GCM
  backup/restore, additive Prisma tenant indexing, Vercel preview DB push
  safety, and zero-disk serverless discipline. Use whenever building, modifying,
  debugging, or reviewing API routes, domain services, Prisma schema changes,
  deployment scripts, or automated tests in PrimeCore ERP.
---

# PrimeCore ERP Engineering & IT Operations Skill (`primecore-eng-it-ops`)

This skill enforces the reliability, data-integrity, financial-precision, and Vercel + Neon Postgres operational invariants across PrimeCore ERP.

---

## 1. Unified API Error Handling (`src/lib/api/error-handler.ts`)

1. **Wrap every route handler in `try/catch`** and delegate errors to `handleApiError(error, fallbackMessage, fallbackStatus)`:
   - `AuthError` → `error.status` (`401`/`403`)
   - `RecordLockError` → `423 Locked`
   - `TenantOwnershipError` → `403 Forbidden`
   - `z.ZodError` → `400 Bad Request` (first formatted issue message — never raw Zod JSON array dumps)
   - Prisma `PrismaClientKnownRequestError`: `P2002` → `409 Conflict`, `P2025` → `404 Not Found`, `P2003`/`P2014` → `409 Conflict`
   - `PrismaClientValidationError` / `SyntaxError` → `400 Bad Request`
2. **Never leak stack traces or internal DB details**:
   - Never return raw Postgres/Prisma `error.message` in `5xx` responses (especially `/api/health`, which must return `503` with `{ status: "degraded", database: "unreachable" }` and `Cache-Control: no-store, max-age=0`).
   - Never catch all errors as `400` without discriminating `ZodError` vs unexpected `500` failures.

---

## 2. Multi-Tenant Ownership & Isolation Invariants

1. **Verify `organizationId: session.organizationId` on EVERY foreign ID** before creating, updating, or linking records across all API routes and domain services (`ledgerAccountId`, `costCentreId`, `partyId`, `personId`, `leaveTypeId`, `leaveRequestId`, `bankAccountId`, `statementLineId`, `voucherLineId`, `projectId`, `entryId`, `bomId`, `recommendationId`, `templateId`, `itemId`, `invoiceId`, `billId`).
2. Throw `TenantOwnershipError` (re-exported from `src/lib/api/error-handler.ts` and `src/lib/bot/company-guard.ts`) whenever a referenced record is missing or belongs to another organization.
3. In `voucher-engine.ts`, always batch-verify `line.accountId` and `line.costCentreId` ownership inside the posting transaction before inserting lines.

---

## 3. Atomic Transactions, Document Numbering & CAS Claims

1. **Mandatory `prisma.$transaction(async (tx) => ...)`**:
   - Any operation writing ≥2 tables, pairing a mutation with `recordEditLog(..., tx)`, or calling `generateDocumentNumber(..., tx)` + `create` MUST execute inside a single transaction passing `tx`. Never burn document sequence numbers in a separate transaction before inserting the document.
   - Always pass `shouldPost && !approvalRequest ? "POST" : "CREATE"` when logging provisional (`OPTIONAL`/`MEMORANDUM`/`POST_DATED`) vouchers so `DRAFT` entries are never recorded as `POST` in `EditLog`.
2. **Concurrent Double-Execution Prevention (Atomic CAS Claim)**:
   - For multi-step workflows that trigger downstream services (e.g., invoicing approved timesheets, executing MRP recommendations, committing staged bot actions), atomically claim the rows first via `updateMany({ where: { id, status: expected }, data: { status: claimed } })`, check `claim.count`, and execute compensating rollback in `catch` if downstream posting fails.
3. **Eliminate N+1 Queries**:
   - Never run `prisma.*` / `tx.*` queries inside `for` loops when a single `findMany({ where: { id: { in: [...] } } })` + `Map` lookup or `createMany` can batch the work (e.g., `forex-engine.ts`, `tally-xml-json.ts`, `zoho-csv.ts`).

---

## 4. Strict `decimal.js` Financial Arithmetic & FX Invariants

1. **Zero raw floating-point arithmetic on money, quantities, taxes, or financial statistics**:
   - Never use `Number()`, `parseFloat()`, or native `+ - * /` on financial amounts, ratios, Pareto values, or statistical thresholds — always use `src/lib/decimal.ts` (`d()`, `roundMoney()`, `sumMoney()`, `mulMoney()`, `divMoney()`, `toDbDecimal()`, `toMoneyString()`).
   - Statistical detectors (e.g., `detectTwoSigmaSpikes`) must use `Decimal.pow(2)` and `Decimal.sqrt()`.
2. **Multi-Currency FX Revaluation Invariant (`src/lib/accounting/forex-engine.ts`)**:
   - `foreignNet` MUST exclude `voucherType === "FOREX_REVAL"` and base-currency adjustment lines (`voucher.currencyCode === org.baseCurrencyCode`) so prior base-currency gain/loss postings never compound into the foreign balance on subsequent revaluation runs.
   - `baseNet` MUST include all posted lines (including prior `FOREX_REVAL` entries) so the incremental revaluation delta equals `(revaluedBase - currentBookBase)`.

---

## 5. Importers, Rollbacks & Encrypted Backup/Restore

1. **XXE-Safe XML Parsing**: Always configure `XMLParser` with `processEntities: false` (`src/lib/importers/tally-xml-json.ts`) and use `crypto.randomBytes` (never `Math.random()`) for generated codes/identifiers.
2. **Non-Destructive Rollbacks**:
   - In CSV/master importers (`zoho-csv.ts`), pre-check existing records and push ONLY genuinely newly created IDs into `createdPartyIds` (track updates separately in `updatedPartyIds`) so rollbacks never delete pre-existing customers/vendors.
   - In `rollbackImportJob`, never hard-delete posted accounting vouchers (`voucher.deleteMany`). Verify `!v.isLocked` and `assertNotLocked(...)`, transition status to `CANCELLED`, and write immutable `EditLog` entries (`action: "CANCEL"`).
3. **In-Memory AES-256-GCM Backup & Restore (`src/lib/erp/backup-restore.ts`)**:
   - Export all critical accounting, governance, payroll, banking, compliance, subscription, project, and document collections (including `editLogs`, `fiscalYears`, `accountingPeriods`).
   - When `BACKUP_ENCRYPTION_KEY` is configured, encrypt/decrypt entirely in memory using `aes-256-gcm` (SHA-256 derived 32-byte key + random 12-byte IV + 16-byte authTag) and persist `isEncrypted: true` on `BackupJob`.
   - Validate restore payloads with Zod, upsert inside a single `$transaction` (including 2-pass `AccountGroup` parent linking + `LedgerAccount` + master collections), and record an `EditLog` audit entry.

---

## 6. Prisma Schema, Vercel Serverless & CI/CD Discipline

1. **Zero Runtime Disk Writes**: Never import `fs` or write files to local disk in runtime `src/` code (Vercel Serverless filesystem is ephemeral/read-only). Generate ZIPs, XLSX, CSVs, PDFs, and encrypted backups strictly in memory.
2. **Additive Prisma Indexing**: Every Prisma model carrying `organizationId` MUST declare a leading `@@index([organizationId])` (or composite `@@index`/`@@unique` starting with `organizationId`). Keep schema changes strictly additive unless a coordinated migration is planned, and always run `npx prisma validate` + `npx prisma generate` after edits.
3. **Preview-Safe Schema Sync (`scripts/vercel-db-push.mjs`)**: Never auto-run `prisma db push` on Vercel Preview deployments unless `ALLOW_PREVIEW_DB_PUSH=true` is explicitly set against an isolated Neon branch; only auto-sync on `production` builds.
4. **UI-to-API Wiring & CI Gate**:
   - Every UI `fetch()` must check `res.ok` and surface `{ error }` feedback; every inline creator (`PowerCommandBar` / `SlideOver`) must match its API route's exact Zod schema and response keys.
   - Every PR/push to `main` must pass `.github/workflows/ci.yml`: `npx prisma validate`, `npx prisma generate`, `npm run typecheck`, `npm test`, and `npm run build`.
