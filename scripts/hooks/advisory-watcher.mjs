#!/usr/bin/env node
/**
 * PrimeCore ERP — Two-Stage Proactive Advisory Watcher Hook
 *
 * Stage 1 (`post-tool`): Fired on `PostToolUse` (edit_file | write_file).
 *   Appends edited file paths into a scratch queue file and outputs `{}` so
 *   tool execution results are NEVER clobbered.
 *
 * Stage 2 (`pre-invocation`): Fired on `PreInvocation` (any invocationNum).
 *   Atomically drains the queue and emits strict camelCase protojson
 *   `{"injectSteps": [{"systemMessage": {"systemMessage": "..."}}]}` with
 *   targeted What to Do / What Not to Do reminders & specialist sub-agent names.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const QUEUE_FILENAME = ".primecore_advisory_queue.ndjson";
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const DOMAIN_RULES = [
  {
    id: "prisma_schema",
    label: "Prisma Schema & Database Integrity",
    match: (p) => /(?:^|\/)prisma\/schema\.prisma$/i.test(p),
    agents: [
      "primecore-it-eng-architect",
      "primecore-legal-compliance-counsel",
      "primecore-ca-chief-accountant",
    ],
    doItems: [
      "Keep schema changes strictly additive (zero destructive drops) for safe Vercel production DB push.",
      "Add a leading @@index([organizationId]) on every multi-tenant model.",
      "Run `npx prisma validate && npx prisma generate` after editing.",
    ],
    dontItems: [
      "Do NOT add unguarded onDelete: Cascade paths that can delete User records or Audit/EditLog trails.",
      "Do NOT use Float for currency, tax rates, or quantities — always use @db.Decimal.",
    ],
  },
  {
    id: "accounting_tax_erp",
    label: "Accounting, Tax, ERP & Business Suite Engines",
    match: (p) => /(?:^|\/)src\/lib\/(?:accounting|tax|erp|suites)\//i.test(p),
    agents: [
      "primecore-ca-chief-accountant",
      "primecore-peer-parity-architect",
      "primecore-legal-compliance-counsel",
    ],
    doItems: [
      "Use decimal.js helpers from `src/lib/decimal.ts` for all money, tax, FX, depreciation, ROI, NPS/CSAT, A/B lift, and consolidation math.",
      "Enforce SUM(baseDebit) === SUM(baseCredit), `assertNotLocked(...)`, `assertActiveOrganizationForMutation(...)` (423 Locked), atomic CAS `updateMany`, and `recordEditLog(..., tx)` inside a single `$transaction`.",
      "Route GST/TDS/RCM/Sec 17(5)/Payroll/Suite liabilities to dedicated split GL codes (1030 Clearing, 2105 RCM, 2150/2157 Statutory/TDS, 2220 Retainers, 2230 Loyalty, 2300 Net Salaries, 4210 Breakage, 6400 Sec 17(5), 6510 Gateway Fees).",
    ],
    dontItems: [
      "Do NOT use raw JS Number()/parseFloat() arithmetic on financial amounts or hard-delete posted vouchers/EditLogs.",
      "Do NOT cascade-delete User rows on company deletion or allow hard-delete when postedVouchers > 0 (Companies Act Sec 128(5) & GST Sec 36).",
    ],
  },
  {
    id: "api_auth_governance",
    label: "API Routes, Auth, RBAC & Governance",
    match: (p) =>
      /(?:^|\/)src\/(?:app\/api|lib\/auth|lib\/governance)\//i.test(p),
    agents: [
      "primecore-legal-compliance-counsel",
      "primecore-it-eng-architect",
    ],
    doItems: [
      "Enforce `requireSession(<permission>)`, `Organization.status === 'ACTIVE'` (423 Locked on writes when SHUT/ARCHIVED), and tenant ownership checks on EVERY foreign ID.",
      "Wrap route handlers in `try/catch` delegating to `handleApiError(...)` and query `OrganizationMembership` (not `User.organizationId`) for multi-company user & OWNER checks.",
    ],
    dontItems: [
      "Do NOT leak raw Postgres/Prisma error messages or stack traces on 5xx responses.",
      "Do NOT allow ADMIN to create/modify OWNER accounts, self-approval in Maker-Checker, or raw unverified URLs/uploads (SSRF/XSS).",
    ],
  },
  {
    id: "ui_print",
    label: "UI/UX, Public Portals, Power Mode & Statutory Print Templates",
    match: (p) =>
      /(?:^|\/)src\/(?:app\/\(erp\)(?:\/(?:finance|marketing|sales|store|pos))?|app\/p|app\/print|components)\//i.test(
        p
      ),
    agents: [
      "primecore-ui-ux-advisor",
      "primecore-peer-parity-architect",
      "primecore-legal-compliance-counsel",
    ],
    doItems: [
      "Use WCAG AA semantic tokens, `tabular-nums` + right-aligned numerics, `formatCurrency`, `humanizeEnum`, `statusBadgeVariant`, `<Skeleton>` loading states, and `<SlideOver>` / `<Modal>` with LIFO Escape stack.",
      "Start responsive grids at `grid-cols-1` (no bare `grid-cols-3+`), wrap non-DataGrid tables in `overflow-x-auto`, neutralize CSV formula cells, enforce `423 Locked` + honeypot on `/p/*` portals, and wrap print routes in `<PrintShell>`.",
    ],
    dontItems: [
      "Do NOT expose `Phase N` labels, legacy `#0b4f6c` teal, Tailwind v4-only classes (`shadow-xs`, `/12`), `dangerouslySetInnerHTML`, hardcoded `₹`/`$`/`£` in headings, or premature empty states.",
      "Do NOT break TallyPrime/Zoho keyboard shortcuts (`Alt+K`, `Alt+S`, `F3`, `Ctrl+F3`, `Alt+Y`, `Alt+G`, `Alt+C`, `Alt+A`, `Ctrl+N`) or Power Mode bottom-bar clearance.",
    ],
  },
  {
    id: "primebot_sdk",
    label: "PrimeBot Engine, MCP & Google Antigravity Python SDK",
    match: (p) =>
      /(?:^|\/)(?:src\/lib\/bot\/|src\/app\/api\/mcp\/|scripts\/agy_erp_agent\.py)/i.test(
        p
      ),
    agents: [
      "primecore-it-eng-architect",
      "primecore-legal-compliance-counsel",
    ],
    doItems: [
      "Use strict lowercase `snake_case` tool & parameter names, two-step `dryRun()` + `commit()` gates, and guard `decidePendingAction()` against `deletedOrganizationId`.",
      "Keep `scripts/agy_erp_agent.py` `READ_TOOLS`/`WRITE_TOOLS` 100% synced with TypeScript tool registries and include `policy.allow('start_subagent')` + `policy.allow('finish')` + `skills_paths`.",
    ],
    dontItems: [
      "Do NOT persist BYOK Gemini keys in Postgres, pass API keys in URL query strings, or write files to local disk under `src/`.",
    ],
  },
];

export function normalizeEditedPath(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim();
  if (!trimmed) return "";

  // Prefer portable repo-relative normalization regardless of local clone folder name
  if (path.isAbsolute(trimmed)) {
    const rel = path.relative(REPO_ROOT, trimmed).replace(/\\/g, "/");
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return rel.replace(/^\/+/, "");
    }
  }

  const normalized = trimmed.replace(/\\/g, "/");
  const idx = normalized.toLowerCase().lastIndexOf("primecore erp/");
  if (idx >= 0) {
    return normalized.slice(idx + "primecore erp/".length).replace(/^\/+/, "");
  }
  return normalized.replace(/^\.\//, "");
}

export function resolveQueuePath(payload = {}, env = process.env) {
  if (env.PRIMECORE_ADVISORY_QUEUE_PATH) {
    return env.PRIMECORE_ADVISORY_QUEUE_PATH;
  }
  const artifactDir =
    (typeof payload.artifactDirectoryPath === "string" &&
      payload.artifactDirectoryPath.trim()) ||
    (typeof payload.artifact_directory_path === "string" &&
      payload.artifact_directory_path.trim()) ||
    "";
  if (artifactDir) {
    return path.join(artifactDir, "scratch", QUEUE_FILENAME);
  }
  return path.join(os.tmpdir(), `primecore-erp-${QUEUE_FILENAME}`);
}

export function extractTouchedPath(payload = {}) {
  const input =
    payload.toolInput ??
    payload.tool_input ??
    payload.toolArgs ??
    payload.tool_args ??
    payload.arguments ??
    payload.args ??
    payload.input ??
    {};
  const candidate =
    input.Path ??
    input.path ??
    input.TargetFile ??
    input.target_file ??
    input.filePath ??
    input.file_path ??
    payload.Path ??
    payload.path ??
    "";
  return normalizeEditedPath(typeof candidate === "string" ? candidate : "");
}

export function classifyEditedPaths(paths) {
  const uniquePaths = Array.from(
    new Set(paths.map(normalizeEditedPath).filter(Boolean))
  );
  const matchedRules = [];
  const agents = new Set();

  for (const rule of DOMAIN_RULES) {
    const hits = uniquePaths.filter((p) => rule.match(p));
    if (hits.length > 0) {
      matchedRules.push({ rule, hits });
      for (const ag of rule.agents) agents.add(ag);
    }
  }

  return {
    uniquePaths,
    matchedRules,
    recommendedAgents: Array.from(agents),
  };
}

export function buildAdvisoryMessage(paths) {
  const { uniquePaths, matchedRules, recommendedAgents } =
    classifyEditedPaths(paths);
  if (matchedRules.length === 0) return null;

  const lines = [
    "[PrimeCore Proactive Advisory — What to Do / What Not to Do]",
    `Edited files: ${uniquePaths.join(", ")}`,
    `Consult specialist sub-agent(s): ${recommendedAgents.join(", ")}`,
  ];

  for (const { rule, hits } of matchedRules) {
    lines.push("", `### ${rule.label} (${hits.join(", ")})`);
    lines.push("**What to Do:**");
    for (const item of rule.doItems) {
      lines.push(`- ${item}`);
    }
    lines.push("**What NOT to Do:**");
    for (const item of rule.dontItems) {
      lines.push(`- ${item}`);
    }
  }

  return lines.join("\n");
}

export function handlePostTool(payload = {}, env = process.env) {
  const touchedPath = extractTouchedPath(payload);
  if (!touchedPath) return {};

  const queuePath = resolveQueuePath(payload, env);
  const toolName = String(payload.toolName ?? payload.tool_name ?? "edit");
  fs.mkdirSync(path.dirname(queuePath), { recursive: true });
  // Append-only NDJSON line avoids read-modify-write lost updates under parallel edit_file calls
  const line = `${JSON.stringify({ path: touchedPath, tool: toolName, at: new Date().toISOString() })}\n`;
  fs.appendFileSync(queuePath, line, "utf8");

  // NEVER clobber PostToolUse tool output
  return {};
}

function parseQueuedEntries(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  // Support legacy JSON array format as well as concurrent-safe NDJSON lines
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fall through to NDJSON line parser
    }
  }
  const entries = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    try {
      entries.push(JSON.parse(clean));
    } catch {
      // skip partial/malformed line
    }
  }
  return entries;
}

export function handlePreInvocation(payload = {}, env = process.env) {
  const queuePath = resolveQueuePath(payload, env);
  const drainPath = `${queuePath}.draining.${process.pid}.${Date.now()}`;

  let raw = "";
  try {
    fs.renameSync(queuePath, drainPath);
    try {
      raw = fs.readFileSync(drainPath, "utf8");
    } finally {
      try {
        fs.unlinkSync(drainPath);
      } catch {
        // ignore cleanup error
      }
    }
  } catch (err) {
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
      return {};
    }
    // Windows fallback if rename fails across locks
    try {
      if (!fs.existsSync(queuePath)) return {};
      raw = fs.readFileSync(queuePath, "utf8");
      fs.unlinkSync(queuePath);
    } catch {
      return {};
    }
  }

  const entries = parseQueuedEntries(raw);
  const paths = entries
    .map((e) => (typeof e === "string" ? e : e?.path))
    .filter((p) => typeof p === "string" && p.trim().length > 0);
  if (paths.length === 0) return {};

  const advisoryText = buildAdvisoryMessage(paths);
  if (!advisoryText) return {};

  // Strict camelCase protojson for Antigravity PreInvocation injectSteps
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: advisoryText,
        },
      },
    ],
  };
}

function readStdinSync() {
  try {
    const text = fs.readFileSync(0, "utf8").trim();
    if (!text) return {};
    return JSON.parse(text);
  } catch {
    return {};
  }
}

const isMainModule =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const mode = (process.argv[2] ?? "").trim().toLowerCase();
  const payload = readStdinSync();
  let output = {};
  try {
    if (mode === "post-tool") {
      output = handlePostTool(payload);
    } else if (mode === "pre-invocation") {
      output = handlePreInvocation(payload);
    }
  } catch {
    output = {};
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
}
