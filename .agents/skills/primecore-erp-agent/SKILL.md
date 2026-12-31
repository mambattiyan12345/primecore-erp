---
name: primecore-erp-agent
description: >-
  Codifies the PrimeCore ERP PrimeBot autonomous agent architecture, Google
  Antigravity SDK 3-pillar & 9-level safety policy patterns, multi-company &
  tenant-ID isolation guardrails, strict two-step write confirmation, decimal.js
  precision, and Python-safe snake_case MCP tool standards. Use whenever
  building, extending, auditing, or debugging PrimeBot tools, ingestion
  pipelines, CFO analytics, or the /api/mcp endpoint.
---

# PrimeCore ERP Agent Architecture Skill (`primecore-erp-agent`)

This skill encodes the production safety, financial precision, and architectural invariants for **PrimeBot** (both Track A in-app Next.js serverless engine and Track B Streamable HTTP `/api/mcp` Python Google Antigravity SDK companion).

Consult [references/tool-safety-matrix.md](./references/tool-safety-matrix.md) for the complete 14-domain tool classification, RBAC permission mapping, and policy precedence table.

---

## 1. Multi-Company & Tenant-ID Isolation First

1. **Always resolve the full company context**: Before staging or executing any write, load the user's active `Organization` and all `OrganizationMembership`s (`legalName`, `gstin`, `pan`, `ein`, `vatNumber`, `baseCurrencyCode`, `activeTaxRegime`, `role`) via `loadUserCompanyContext` in `src/lib/bot/company-guard.ts`.
2. **Verify company identity on prompts & uploads**: Run `evaluateCompanyMatch()` whenever text or files contain Tax IDs, company names, or conflicting currency signals. If `requiresConfirmation` is true (`MISMATCH_OTHER_COMPANY` or `AMBIGUOUS`), pause and render a `company_confirm` card — NEVER silently post into the wrong company.
3. **Explicitly assert `organizationId` on every foreign ID**: Call `assertTenantOwnership(organizationId, checks)` before staging AND before committing any tool that references foreign IDs (`accountIds`, `costCentreIds`, `partyId`, `invoiceId`, `billId`, `itemIds`, `godownIds`, `uomId`, `bankAccountId`, `personId`, `projectId`, `fundId`, `donorId`, `approvalRequestId`, `periodId`, `recordLockId`). Never assume legacy domain services check cross-tenant IDs.

---

## 2. Google Antigravity SDK 3-Pillar & 9-Level Safety Policy

1. **Three-Pillar Separation**:
   - **Agent (`ErpAgent`)**: Orchestrates `BudgetConfig`, `StopReason`, `SafetyPolicyEngine`, and lifecycle hooks (`preTurn`, `preToolCallDecide`, `postToolCall`, `onToolError`, `onStop`, `onInteraction`).
   - **Conversation (`ErpConversation`)**: Persists `BotSession` and `BotMessage` rows in Neon Postgres and compacts older turns into `summaryText` once history crosses `compactionMessageThreshold`.
   - **Connection (`ConnectionStrategy`)**: Pluggable `DeterministicToolConnection` (100% free zero-key default) and `GeminiByokConnection` (optional BYOK Gemini function-calling + multimodal vision/PDF).
2. **9-Level Priority Safety Policy (`src/lib/bot/safety-policy.ts`)**:
   - Baseline MUST start with `policy.denyAll()`.
   - Specific Deny (1) > Specific Ask (2) > Specific Allow (3) > Prefix Deny (4) > Prefix Ask (5) > Prefix Allow (6) > Global Deny (7) > Global Ask (8) > Global Allow (9).
   - Predicates (`when`) MUST **fail closed** on runtime exceptions.
3. **Mandatory Two-Step Write Gate & Self-Delete Guard**:
   - Every mutating tool (`kind: "WRITE"`) MUST implement both `dryRun()` and `commit()`.
   - `dryRun()` verifies RBAC (`hasPermission`), period locks (`assertNotLocked`), `Organization.status === "ACTIVE"` (except explicit lifecycle reopen/switch/delete), tenant IDs, and balanced Dr/Cr preview, then persists a 30-minute expiring `BotPendingAction`.
   - `commit()` runs only after explicit user approval (or MCP `approve_pending_action` with `mcp:commit` scope) and records permanent MCA `EditLog` entries with `[PrimeBot]` provenance.
   - **Self-Delete Guard (`decidePendingAction` in `src/lib/bot/agent.ts`)**: When a committed tool returns `data.deletedOrganizationId`, guard post-commit `BotPendingAction`, `EditLog`, and `BotMessage` writes so deleting an organization via PrimeBot never crashes with `P2025` / FK errors after cascade-deleting the org's rows (the tombstone `EditLog` lives in the actor's fallback org).
   - Never hard-delete posted accounting vouchers or tamper with `EditLog` records.

4. **Python Google Antigravity SDK Multi-Subagent Standards (`scripts/agy_erp_agent.py`)**:
   - When pairing `policy.deny_all()` with `SubagentConfig` specialists (`ca_chief_accountant`, `peer_parity_analyst`, `legal_compliance_auditor`, `it_ops_reviewer`), ALWAYS include `policy.allow("start_subagent")` and `policy.allow("finish")` so subagent spawning and completion are never blocked by the deny-all baseline.
   - Pass `skills_paths=[os.path.abspath(".agents/skills")]` (resolved relative to repo root) so the Python SDK agent auto-discovers all PrimeCore domain skills.
   - Keep `READ_TOOLS` and `WRITE_TOOLS` in `scripts/agy_erp_agent.py` 100% synced with `getReadToolNames()` (`44` read tools including Zoho suite read tools) and `[...getWriteToolNames(), "approve_pending_action"]` (`39` write tools including CRM/Deal/PaymentLink/Sign/Loyalty tools — enforced by `primebot.test.ts`).
   - Attach `@hooks.pre_tool_call_decide` and `@hooks.post_tool_call` advisory hooks to surface live **What to Do / What Not to Do** guidance around sensitive ERP write operations.

---

## 3. Deterministic Zero-Key Parity, `decimal.js`, & Header Auth

1. **Zero LLM Arithmetic**: Never trust an LLM for totals, tax splits, depreciation, DSO/DPO, indirect operating cash flow, or health scoring. Compute everything deterministically via `src/lib/decimal.ts`, `src/lib/accounting/financial-reports.ts`, and `src/lib/bot/analytics-advisor.ts`.
2. **Never pass API keys in URLs or persist BYOK keys**:
   - Always send Gemini keys strictly via the `x-goog-api-key` HTTP header — never `?key=...`.
   - Per-session UI keys travel only in `x-primecore-gemini-key` request headers (kept in browser `sessionStorage` only; never logged or written to Postgres).
   - Validate all Gemini JSON/function-call responses with Zod and fall back cleanly to `DeterministicToolConnection`.
3. **Full Zero-Key Parity**: Every analytics brief, report, file parser, export (`CSV`, `.xlsx`, `JSON`, `MD`, `Print/PDF`), and staged workflow MUST work 100% free with zero API keys configured.

---

## 4. Python-Safe `snake_case` Identifiers & Serverless Hygiene

1. **Strict `snake_case` Tool & Parameter Names**: Every tool name and parameter key MUST match `/^[a-z][a-z0-9_]*$/` (no `:`, `/`, `-`, `.`, or camelCase) so FastMCP / Python `google-antigravity` SDK clients bind cleanly without identifier errors.
2. **In-Memory Serverless Execution**:
   - Never write uploaded files or exported CSV/XLSX/ZIP artifacts to local disk.
   - Enforce `MAX_ATTACHMENT_BYTES = 2_500_000` (2.5 MB) on all chat attachments.
   - Generate multi-sheet `.xlsx` workbooks in memory via `jszip` OOXML (`src/lib/bot/exporter.ts`).
3. **Scoped, Hashed MCP API Tokens**:
   - Store only SHA-256 digests (`ApiToken.tokenHash`) in Postgres; return raw `pc_live_...` secrets once on issuance.
   - Enforce granular scopes (`mcp:read`, `mcp:stage_write`, `mcp:commit`, `mcp:export`) on `/api/mcp`.
