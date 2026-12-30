import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { prisma } from "@/lib/db";
import {
  AuthError,
  assertActiveOrganizationForMutation,
  assertActiveOrganizationForPermission,
} from "@/lib/auth/session";
import { RecordLockError } from "@/lib/governance/record-lock";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import { getErpTool } from "@/lib/bot/tool-registry";
import { POST as mcpPost } from "@/app/api/mcp/route";
import { generateRawApiToken } from "@/lib/bot/api-token";
import { decidePendingAction } from "@/lib/bot/agent";
import { TALLY_28_GROUPS } from "@/lib/accounting/chart-of-accounts";
import {
  archiveCompany,
  buildFiscalYearCalendar,
  consolidateMemberTrialBalances,
  deleteGroupCompany,
  reopenCompany,
  restoreArchivedCompany,
  safeDeleteCompany,
  shutCompany,
  validateCompanyTaxIdentifiers,
} from "@/lib/erp/company-lifecycle";
import {
  computeCarryForwardOpeningBalances,
  splitCompanyByFiscalYear,
  verifyCompanyDataBeforeSplit,
} from "@/lib/accounting/fy-split-service";
import { computeGstinChecksum } from "@/lib/tax/india-gst";
import { GET as usersGet, PATCH as usersPatch } from "@/app/api/users/route";
import * as sessionModule from "@/lib/auth/session";
import type { TrialBalanceRow } from "@/types/accounting";

afterEach(() => {
  vi.restoreAllMocks();
});

function createTrackedDeleteTx(overrides: Record<string, unknown> = {}) {
  const deleteOrder: string[] = [];
  const txProxy = new Proxy(overrides, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return {
        deleteMany: vi.fn().mockImplementation(async () => {
          deleteOrder.push(`${prop}.deleteMany`);
          return { count: 0 };
        }),
      };
    },
  });
  return { txProxy, deleteOrder };
}

describe("Wave 1 — Workspace Sub-Agents, Peer Parity Skill, AGENTS.md, Two-Stage Hook & Python SDK", () => {
  it("ships all 5 read-only specialist sub-agents with verified Antigravity frontmatter", () => {
    const agentFiles = [
      "primecore-ca-chief-accountant.md",
      "primecore-peer-parity-architect.md",
      "primecore-ui-ux-advisor.md",
      "primecore-legal-compliance-counsel.md",
      "primecore-it-eng-architect.md",
    ];
    for (const file of agentFiles) {
      const fullPath = path.resolve(process.cwd(), ".agents/agents", file);
      expect(fs.existsSync(fullPath), `${file} missing`).toBe(true);
      const text = fs.readFileSync(fullPath, "utf8");
      expect(text.startsWith("---")).toBe(true);
      expect(text).toContain("mainAgent: false");
      expect(text).toContain("subagent: true");
      expect(text).toContain("model: inherit");
      expect(text).toContain("commandExecutionPolicy: sandbox");
      expect(text).toContain("inheritMcp: true");
      expect(text).toContain("inheritCustomizations: true");
      expect(text).toContain("  - read_file");
      expect(text).toContain("  - search_web");
      expect(text).toContain("  - run_command");
      expect(text).not.toContain("  - edit_file");
      expect(text).not.toContain("  - write_file");
      expect(text).toMatch(/skills:\r?\n\s+-\s+skills\//);
    }
  });

  it("ships primecore-peer-parity skill, parity matrix, compact AGENTS.md (< 5 KB), and upgraded Python SDK", () => {
    const skillPath = path.resolve(process.cwd(), ".agents/skills/primecore-peer-parity/SKILL.md");
    const matrixPath = path.resolve(
      process.cwd(),
      ".agents/skills/primecore-peer-parity/references/tally-zoho-parity-matrix.md"
    );
    const agentsMdPath = path.resolve(process.cwd(), "AGENTS.md");
    const hooksJsonPath = path.resolve(process.cwd(), ".agents/hooks.json");
    const pyPath = path.resolve(process.cwd(), "scripts/agy_erp_agent.py");

    expect(fs.readFileSync(skillPath, "utf8")).toContain("name: primecore-peer-parity");
    expect(fs.readFileSync(matrixPath, "utf8")).toContain("TallyPrime");
    expect(fs.readFileSync(matrixPath, "utf8")).toContain("Zoho Books");
    expect(fs.readFileSync(matrixPath, "utf8")).toContain("Zoho ERP");

    const agentsBuf = fs.readFileSync(agentsMdPath);
    expect(agentsBuf.byteLength).toBeGreaterThan(500);
    expect(agentsBuf.byteLength).toBeLessThan(5120);

    const hooksConfig = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"));
    expect(hooksConfig["primecore-advisory-watcher"]?.enabled).toBe(true);
    expect(hooksConfig["primecore-advisory-watcher"]?.PostToolUse?.[0]?.matcher).toBe(
      "edit_file|write_file"
    );
    const preInv = hooksConfig["primecore-advisory-watcher"]?.PreInvocation;
    expect(Array.isArray(preInv)).toBe(true);
    expect(preInv?.[0]?.type).toBe("command");
    expect(preInv?.[0]?.command).toBe("node ../scripts/hooks/advisory-watcher.mjs pre-invocation");
    expect(preInv?.[0]?.timeout).toBe(5);
    expect(preInv?.[0]?.hooks).toBeUndefined();

    const pyText = fs.readFileSync(pyPath, "utf8");
    for (const expected of [
      "ca_chief_accountant",
      "peer_parity_analyst",
      "legal_compliance_auditor",
      "it_ops_reviewer",
      'policy.allow("start_subagent")',
      'policy.allow("finish")',
      "skills_paths=",
      "@hooks.pre_tool_call_decide",
      "@hooks.post_tool_call",
      "enabled_tools=read_only_tools",
    ]) {
      expect(pyText, `Missing ${expected} in scripts/agy_erp_agent.py`).toContain(expected);
    }
  });

  it("two-stage advisory hook queues in PostToolUse without clobbering output and drains in PreInvocation with strict camelCase protojson", () => {
    const tmpArtifactDir = fs.mkdtempSync(path.join(os.tmpdir(), "primecore-hook-test-"));
    const scriptPath = path.resolve(process.cwd(), "scripts/hooks/advisory-watcher.mjs");

    try {
      // 1) PostToolUse on prisma/schema.prisma -> outputs {} and queues path
      const post1 = spawnSync(process.execPath, [scriptPath, "post-tool"], {
        input: JSON.stringify({
          artifactDirectoryPath: tmpArtifactDir,
          toolName: "edit_file",
          toolInput: { Path: "d:\\MAIN STORAGE (D) FILES\\YOGESWARAN\\PrimeCore ERP\\prisma\\schema.prisma" },
        }),
        encoding: "utf8",
      });
      expect(post1.status).toBe(0);
      expect(JSON.parse(post1.stdout.trim())).toEqual({});

      // 2) PostToolUse on accounting file -> appends to queue and outputs {}
      const post2 = spawnSync(process.execPath, [scriptPath, "post-tool"], {
        input: JSON.stringify({
          artifactDirectoryPath: tmpArtifactDir,
          toolName: "write_file",
          toolInput: { Path: "src/lib/accounting/fy-split-service.ts" },
        }),
        encoding: "utf8",
      });
      expect(post2.status).toBe(0);
      expect(JSON.parse(post2.stdout.trim())).toEqual({});

      // 2b) PostToolUse with `toolArgs` alternate key + duplicate path -> NDJSON appends safely and deduplicates on drain
      const post3 = spawnSync(process.execPath, [scriptPath, "post-tool"], {
        input: JSON.stringify({
          artifactDirectoryPath: tmpArtifactDir,
          toolName: "edit_file",
          toolArgs: { Path: "src/app/api/users/route.ts" },
        }),
        encoding: "utf8",
      });
      expect(post3.status).toBe(0);
      expect(JSON.parse(post3.stdout.trim())).toEqual({});

      // 3) PreInvocation (on arbitrary invocationNum=7) -> drains queue and emits camelCase protojson injectSteps
      const pre1 = spawnSync(process.execPath, [scriptPath, "pre-invocation"], {
        input: JSON.stringify({
          artifactDirectoryPath: tmpArtifactDir,
          invocationNum: 7,
        }),
        encoding: "utf8",
      });
      expect(pre1.status).toBe(0);
      const parsedPre1 = JSON.parse(pre1.stdout.trim());
      expect(Array.isArray(parsedPre1.injectSteps)).toBe(true);
      const sysMsg = parsedPre1.injectSteps[0]?.systemMessage?.systemMessage;
      expect(typeof sysMsg).toBe("string");
      expect(sysMsg).toContain("primecore-ca-chief-accountant");
      expect(sysMsg).toContain("primecore-it-eng-architect");
      expect(sysMsg).toContain("primecore-legal-compliance-counsel");
      expect(sysMsg).toContain("What to Do:");
      expect(sysMsg).toContain("What NOT to Do:");

      // 4) Immediate second PreInvocation -> queue was drained atomically -> returns {}
      const pre2 = spawnSync(process.execPath, [scriptPath, "pre-invocation"], {
        input: JSON.stringify({
          artifactDirectoryPath: tmpArtifactDir,
          invocationNum: 8,
        }),
        encoding: "utf8",
      });
      expect(pre2.status).toBe(0);
      expect(JSON.parse(pre2.stdout.trim())).toEqual({});

      // 5) Fallback when artifactDirectoryPath is omitted & malformed stdin -> never crashes
      const badStdin = spawnSync(process.execPath, [scriptPath, "pre-invocation"], {
        input: "{invalid json",
        env: { ...process.env, PRIMECORE_ADVISORY_QUEUE_PATH: path.join(tmpArtifactDir, "missing.json") },
        encoding: "utf8",
      });
      expect(badStdin.status).toBe(0);
      expect(JSON.parse(badStdin.stdout.trim())).toEqual({});
    } finally {
      fs.rmSync(tmpArtifactDir, { recursive: true, force: true });
    }
  });
});

describe("Wave 2 — Company Lifecycle, 423 Locks, Cascade-Safe Delete, FY Split & Group Consolidation", () => {
  it("preserves all 28 TallyPrime Account Groups and seeds 2220 Customer Advances / Retainer Liability", () => {
    expect(TALLY_28_GROUPS).toHaveLength(28);
    const allSeededCodes = TALLY_28_GROUPS.flatMap((g) => (g.accounts ?? []).map((a) => a.code));
    expect(allSeededCodes).toContain("2220");
    expect(allSeededCodes).toContain("3100");
  });

  it("validates GSTIN Mod-36 checksum, PAN consistency, TAN, CIN, and builds Apr-Mar & Jan-Dec FY calendars", () => {
    const validGstin = `27AABCU9603R1Z${computeGstinChecksum("27AABCU9603R1Z")}`;
    const ok = validateCompanyTaxIdentifiers({
      gstin: validGstin,
      tan: "MUMA12345B",
      cin: "U72900MH2024PTC123456",
    });
    expect(ok.gstin).toBe(validGstin);
    expect(ok.pan).toBe("AABCU9603R");

    // Invalid GSTIN checksum
    const badCheck = validGstin.endsWith("0") ? "1" : "0";
    expect(() =>
      validateCompanyTaxIdentifiers({ gstin: `27AABCU9603R1Z${badCheck}` })
    ).toThrow(/Invalid GSTIN/);

    // PAN mismatch against embedded GSTIN PAN
    expect(() =>
      validateCompanyTaxIdentifiers({ gstin: validGstin, pan: "ZZZZZ9999Z" })
    ).toThrow(/PAN mismatch/);

    const indiaFy = buildFiscalYearCalendar(4, new Date("2026-06-15T00:00:00Z"));
    expect(indiaFy.code).toBe("FY2026-27");
    expect(indiaFy.periods).toHaveLength(12);
    expect(indiaFy.periods[0]?.name).toBe("Apr 2026");
    expect(indiaFy.periods[11]?.name).toBe("Mar 2027");

    const usFy = buildFiscalYearCalendar(1, new Date("2026-06-15T00:00:00Z"));
    expect(usFy.code).toBe("FY2026");
    expect(usFy.periods).toHaveLength(12);
    expect(usFy.periods[0]?.name).toBe("Jan 2026");
    expect(usFy.periods[11]?.name).toBe("Dec 2026");
  });

  it("enforces 423 Locked globally on SHUT and ARCHIVED companies for write permissions while allowing read-only & org:manage", () => {
    expect(() => assertActiveOrganizationForPermission("ACTIVE", "accounting:post")).not.toThrow();
    expect(() => assertActiveOrganizationForPermission("ARCHIVED", "reports:read")).not.toThrow();
    expect(() => assertActiveOrganizationForPermission("ARCHIVED", "org:manage")).not.toThrow();
    expect(() => assertActiveOrganizationForPermission("SHUT", "org:manage")).not.toThrow();

    for (const status of ["ARCHIVED", "SHUT"] as const) {
      for (const writePerm of [
        "accounting:write",
        "accounting:post",
        "sales:write",
        "purchases:write",
        "payroll:operate",
        "users:manage",
        "locks:manage",
      ] as const) {
        try {
          assertActiveOrganizationForPermission(status, writePerm);
          expect.fail(`Expected 423 AuthError for ${status} + ${writePerm}`);
        } catch (err) {
          expect(err).toBeInstanceOf(AuthError);
          expect((err as AuthError).status).toBe(423);
        }
      }
    }
  });

  it("MCP /api/mcp blocks write staging & commits with HTTP 423 when organization is ARCHIVED", async () => {
    const issued = generateRawApiToken();
    const archivedTokenRecord = {
      id: "tok_arch",
      organizationId: "org_archived",
      userId: "user_1",
      name: "Archived Token",
      tokenPrefix: issued.prefix,
      tokenHash: issued.hash,
      scopesJson: ["mcp:read", "mcp:stage_write", "mcp:commit"],
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: new Date(),
      organization: { status: "ARCHIVED" },
      user: {
        id: "user_1",
        organizationId: "org_archived",
        email: "owner@example.com",
        passwordHash: "x",
        fullName: "Owner",
        role: "OWNER",
        preferredUxMode: "MODERN",
        isActive: true,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };

    vi.spyOn(prisma.apiToken, "findUnique").mockResolvedValue(archivedTokenRecord as never);
    vi.spyOn(prisma.apiToken, "update").mockResolvedValue(archivedTokenRecord as never);
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValue({
      id: "mem_arch",
      userId: "user_1",
      organizationId: "org_archived",
      role: "OWNER",
      isDefault: true,
      createdAt: new Date(),
    } as never);
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValue({
      id: "org_archived",
      name: "Vault Co",
      legalName: "Vault Co Pvt Ltd",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
      status: "ARCHIVED",
      gstin: null,
      pan: null,
      ein: null,
      vatNumber: null,
    } as never);
    vi.spyOn(prisma.organizationMembership, "findMany").mockResolvedValue([
      {
        organizationId: "org_archived",
        role: "OWNER",
        organization: {
          id: "org_archived",
          name: "Vault Co",
          legalName: "Vault Co Pvt Ltd",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          status: "ARCHIVED",
          gstin: null,
          pan: null,
          ein: null,
          vatNumber: null,
        },
      },
    ] as never);

    // 1) Staging a regular write (`post_voucher`) returns HTTP 423 Locked
    const stageRes = await mcpPost(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${issued.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: { name: "post_voucher", arguments: {} },
        }),
      })
    );
    expect(stageRes.status).toBe(423);

    // 2) Committing a regular write via approve_pending_action returns HTTP 423 Locked
    vi.spyOn(prisma.botPendingAction, "findFirst").mockResolvedValueOnce({
      toolName: "post_voucher",
    } as never);
    const commitRes = await mcpPost(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${issued.rawToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 12,
          method: "tools/call",
          params: {
            name: "approve_pending_action",
            arguments: { pending_action_id: "pa_1", decision: "APPROVE" },
          },
        }),
      })
    );
    expect(commitRes.status).toBe(423);
  });

  it("safeDeleteCompany blocks live companies with posted vouchers (MCA Sec 128(5) & GST Sec 36), blocks stranded users, and cascade-safely deletes empty sandbox companies", async () => {
    const mockOrg = {
      id: "org_sandbox",
      name: "Sandbox Test Co",
      status: "ACTIVE",
    };

    const stubCommonCounts = (postedVouchers: number, affectedUsers: unknown[]) => {
      vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValue({
        id: "m1",
        userId: "owner_1",
        organizationId: "org_sandbox",
        role: "OWNER",
        organization: mockOrg,
      } as never);
      vi.spyOn(prisma.voucher, "count")
        .mockResolvedValueOnce(postedVouchers)
        .mockResolvedValueOnce(postedVouchers);
      vi.spyOn(prisma.salesInvoice, "count").mockResolvedValueOnce(0);
      vi.spyOn(prisma.vendorBill, "count").mockResolvedValueOnce(0);
      vi.spyOn(prisma.payrollRun, "count").mockResolvedValueOnce(0);
      vi.spyOn(prisma.taxReturnFiling, "count").mockResolvedValueOnce(0);
      vi.spyOn(prisma.editLog, "count").mockResolvedValueOnce(1);
      vi.spyOn(prisma.party, "count").mockResolvedValueOnce(0);
      vi.spyOn(prisma.item, "count").mockResolvedValueOnce(0);
      vi.spyOn(prisma.user, "findMany").mockResolvedValueOnce(affectedUsers as never);
    };

    // Case 1: Live company with posted vouchers -> BLOCKED with RecordLockError + statutory citations
    stubCommonCounts(3, [
      {
        id: "owner_1",
        email: "owner@co.in",
        fullName: "Owner",
        memberships: [{ organizationId: "org_main", role: "OWNER", organization: { id: "org_main", name: "Main Co", status: "ACTIVE" } }],
      },
    ]);
    await expect(
      safeDeleteCompany({
        actorId: "owner_1",
        currentOrganizationId: "org_sandbox",
        targetOrganizationId: "org_sandbox",
        confirmCompanyName: "Sandbox Test Co",
      })
    ).rejects.toThrow(/128\(5\).*Sec 36/i);

    // Case 2: Empty sandbox company BUT a user has NO fallback ACTIVE membership -> BLOCKED (prevents cascade-deleting User!)
    stubCommonCounts(0, [
      {
        id: "staff_stranded",
        email: "stranded@co.in",
        fullName: "Stranded Staff",
        memberships: [],
      },
    ]);
    await expect(
      safeDeleteCompany({
        actorId: "owner_1",
        currentOrganizationId: "org_sandbox",
        targetOrganizationId: "org_sandbox",
        confirmCompanyName: "Sandbox Test Co",
      })
    ).rejects.toThrow(/cascade-delete/i);

    // Case 3: Empty sandbox company (0 posted vouchers) + every user has fallback ACTIVE org -> SUCCEEDS cleanly!
    stubCommonCounts(0, [
      {
        id: "owner_1",
        email: "owner@co.in",
        fullName: "Owner",
        memberships: [{ organizationId: "org_main", role: "OWNER", organization: { id: "org_main", name: "Main Co", status: "ACTIVE" } }],
      },
    ]);
    vi.spyOn(prisma.organizationMembership, "findFirst").mockResolvedValueOnce({
      organizationId: "org_main",
      role: "OWNER",
      organization: { id: "org_main", name: "Main Co", status: "ACTIVE" },
    } as never);

    const txUserUpdate = vi.fn().mockResolvedValue({});
    const txEditLogCreate = vi.fn().mockResolvedValue({ id: "tombstone_1" });
    const { txProxy, deleteOrder } = createTrackedDeleteTx({
      voucher: {
        count: vi.fn().mockResolvedValue(0),
        deleteMany: vi.fn().mockImplementation(async () => {
          deleteOrder.push("voucher.deleteMany");
          return { count: 0 };
        }),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "owner_1",
            email: "owner@co.in",
            memberships: [{ organizationId: "org_main", role: "OWNER" }],
          },
        ]),
        update: txUserUpdate,
      },
      organization: {
        delete: vi.fn().mockImplementation(async () => {
          deleteOrder.push("organization.delete");
          return {};
        }),
      },
      editLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: txEditLogCreate,
      },
    });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(txProxy)) as never);

    const delRes = await safeDeleteCompany({
      actorId: "owner_1",
      currentOrganizationId: "org_sandbox",
      targetOrganizationId: "org_sandbox",
      confirmCompanyName: "Sandbox Test Co",
    });

    expect(delRes.deletedOrganizationId).toBe("org_sandbox");
    expect(delRes.reassignedUserCount).toBe(1);
    expect(delRes.fallbackOrganizationId).toBe("org_main");
    expect(delRes.switchedSession).toBe(true);
    expect(txUserUpdate).toHaveBeenCalledWith({
      where: { id: "owner_1" },
      data: { organizationId: "org_main", role: "OWNER" },
    });
    // Crucial PostgreSQL FK topological order check:
    // voucher -> ledgerAccount -> accountGroup -> organization (prevents ON DELETE RESTRICT P2003!)
    const voucherIdx = deleteOrder.indexOf("voucher.deleteMany");
    const ledgerIdx = deleteOrder.indexOf("ledgerAccount.deleteMany");
    const groupIdx = deleteOrder.indexOf("accountGroup.deleteMany");
    const orgIdx = deleteOrder.indexOf("organization.delete");
    expect(voucherIdx).toBeGreaterThanOrEqual(0);
    expect(ledgerIdx).toBeGreaterThan(voucherIdx);
    expect(groupIdx).toBeGreaterThan(ledgerIdx);
    expect(orgIdx).toBeGreaterThan(groupIdx);
    // Tombstone EditLog written in fallback org (NEVER the deleted org!)
    expect(txEditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org_main",
          entityType: "Organization",
          entityId: "org_sandbox",
          action: "CANCEL",
        }),
      })
    );
  });

  it("guards decidePendingAction against self-delete crash when delete_company deletes pending.organizationId", async () => {
    const mockPending = {
      id: "pa_del_self",
      sessionId: "sess_del",
      organizationId: "org_sandbox",
      userId: "owner_1",
      toolName: "delete_company",
      domain: "company",
      actionSummary: "Delete sandbox org",
      targetCompanyId: "org_sandbox",
      companyMatchJson: null,
      argsJson: { target_organization_id: "org_sandbox", confirm_company_name: "Sandbox Test Co" },
      dryRunPreviewJson: {
        checks: { rbacOk: true, periodLockOk: true, tenantOwnershipOk: true, companyMatched: true },
      },
      status: "PENDING",
      resultJson: null,
      errorMessage: null,
      expiresAt: new Date(Date.now() + 60_000),
      decidedAt: null,
      createdAt: new Date(),
    };

    vi.spyOn(prisma.botPendingAction, "findFirst").mockResolvedValueOnce(mockPending as never);
    vi.spyOn(prisma.botPendingAction, "updateMany").mockResolvedValueOnce({ count: 1 } as never);
    const pendingUpdateSpy = vi.spyOn(prisma.botPendingAction, "update");
    const botMsgCreateSpy = vi.spyOn(prisma.botMessage, "create");

    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValueOnce({
      id: "org_sandbox",
      name: "Sandbox Test Co",
      legalName: "Sandbox Test Co",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
      status: "ACTIVE",
      gstin: null,
      pan: null,
      ein: null,
      vatNumber: null,
    } as never);
    vi.spyOn(prisma.organizationMembership, "findMany").mockResolvedValueOnce([
      {
        organizationId: "org_sandbox",
        role: "OWNER",
        organization: {
          id: "org_sandbox",
          name: "Sandbox Test Co",
          legalName: "Sandbox Test Co",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          status: "ACTIVE",
          gstin: null,
          pan: null,
          ein: null,
          vatNumber: null,
        },
      },
    ] as never);

    // Stub safeDeleteCompany DB calls inside delete_company.commit
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m1",
      userId: "owner_1",
      organizationId: "org_sandbox",
      role: "OWNER",
      organization: { id: "org_sandbox", name: "Sandbox Test Co", status: "ACTIVE" },
    } as never);
    vi.spyOn(prisma.voucher, "count").mockResolvedValue(0);
    vi.spyOn(prisma.salesInvoice, "count").mockResolvedValue(0);
    vi.spyOn(prisma.vendorBill, "count").mockResolvedValue(0);
    vi.spyOn(prisma.payrollRun, "count").mockResolvedValue(0);
    vi.spyOn(prisma.taxReturnFiling, "count").mockResolvedValue(0);
    vi.spyOn(prisma.editLog, "count").mockResolvedValue(0);
    vi.spyOn(prisma.party, "count").mockResolvedValue(0);
    vi.spyOn(prisma.item, "count").mockResolvedValue(0);
    vi.spyOn(prisma.user, "findMany").mockResolvedValueOnce([] as never);
    vi.spyOn(prisma.organizationMembership, "findFirst").mockResolvedValueOnce({
      organizationId: "org_main",
      role: "OWNER",
      organization: { id: "org_main", name: "Main Co", status: "ACTIVE" },
    } as never);
    const { txProxy: selfDelTx } = createTrackedDeleteTx({
      voucher: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      user: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
      organization: { delete: vi.fn().mockResolvedValue({}) },
      editLog: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
    });
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(selfDelTx)) as never);

    const res = await decidePendingAction({
      pendingActionId: "pa_del_self",
      decision: "APPROVE",
      session: {
        userId: "owner_1",
        organizationId: "org_sandbox",
        email: "owner@co.in",
        fullName: "Owner",
        role: "OWNER",
        preferredUxMode: "MODERN",
      },
    });

    expect(res.status).toBe("APPROVED");
    expect(res.pendingAction).toBeNull();
    expect(res.data?.deletedOrganizationId).toBe("org_sandbox");
    // Crucially: zero post-delete writes attempted on the deleted organization's rows!
    expect(pendingUpdateSpy).not.toHaveBeenCalled();
    expect(botMsgCreateSpy).not.toHaveBeenCalled();
  });

  it("FY split carry-forward closes P&L into Retained Earnings (3100) and guarantees balanced opening Dr === Cr", () => {
    const closingTb: TrialBalanceRow[] = [
      {
        accountId: "a_bank",
        code: "1010",
        name: "Primary Bank",
        nature: "ASSET",
        groupName: "Bank Accounts",
        scheduleIIICode: "BS_CA_CASH",
        openingDebit: "100000.00",
        openingCredit: "0.00",
        periodDebit: "250000.00",
        periodCredit: "0.00",
        closingDebit: "350000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
      {
        accountId: "a_cap",
        code: "3000",
        name: "Share Capital",
        nature: "EQUITY",
        groupName: "Capital Account",
        scheduleIIICode: "BS_EQ_CAP",
        openingDebit: "0.00",
        openingCredit: "100000.00",
        periodDebit: "0.00",
        periodCredit: "0.00",
        closingDebit: "0.00",
        closingCredit: "100000.00",
        openingSide: "CR",
      },
      {
        accountId: "a_ret",
        code: "3100",
        name: "Retained Earnings",
        nature: "EQUITY",
        groupName: "Reserves & Surplus",
        scheduleIIICode: "BS_EQ_RES",
        openingDebit: "0.00",
        openingCredit: "0.00",
        periodDebit: "0.00",
        periodCredit: "0.00",
        closingDebit: "0.00",
        closingCredit: "0.00",
        openingSide: "CR",
      },
      {
        accountId: "a_sales",
        code: "4000",
        name: "Sales Revenue",
        nature: "INCOME",
        groupName: "Sales Accounts",
        scheduleIIICode: "PL_REV_OPS",
        openingDebit: "0.00",
        openingCredit: "0.00",
        periodDebit: "0.00",
        periodCredit: "400000.00",
        closingDebit: "0.00",
        closingCredit: "400000.00",
        openingSide: "CR",
      },
      {
        accountId: "a_exp",
        code: "6000",
        name: "Salaries",
        nature: "EXPENSE",
        groupName: "Indirect Expenses",
        scheduleIIICode: "PL_EXP_OTHER",
        openingDebit: "0.00",
        openingCredit: "0.00",
        periodDebit: "150000.00",
        periodCredit: "0.00",
        closingDebit: "150000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
    ];

    const cf = computeCarryForwardOpeningBalances(closingTb);
    expect(cf.isBalanced).toBe(true);
    expect(cf.netProfitFolded).toBe("250000.00");
    expect(cf.totalOpeningDebit).toBe("350000.00");
    expect(cf.totalOpeningCredit).toBe("350000.00");

    // Retained Earnings 3100 gets +250,000 CR, P&L accounts reset to 0.00
    expect(cf.entries.find((e) => e.code === "3100")).toMatchObject({
      openingBalance: "250000.00",
      openingSide: "CR",
    });
    expect(cf.entries.find((e) => e.code === "4000")?.openingBalance).toBe("0.00");
    expect(cf.entries.find((e) => e.code === "6000")?.openingBalance).toBe("0.00");
  });

  it("consolidates multi-currency Group Company Trial Balances accurately and deletes Group wrappers without touching member companies", async () => {
    const consolidated = consolidateMemberTrialBalances({
      reportingCurrencyCode: "INR",
      members: [
        {
          organizationId: "org_in",
          name: "Apex India",
          baseCurrencyCode: "INR",
          status: "ACTIVE",
          ownershipPct: "100.00",
          fxRateToReporting: "1.000000",
          fxRateMissing: false,
          cashClosing: "500000.00",
          tbRows: [
            {
              accountId: "1",
              code: "1010",
              name: "Bank",
              nature: "ASSET",
              groupName: "Bank Accounts",
              scheduleIIICode: "BS_CA_CASH",
              openingDebit: "0.00",
              openingCredit: "0.00",
              periodDebit: "500000.00",
              periodCredit: "0.00",
              closingDebit: "500000.00",
              closingCredit: "0.00",
              openingSide: "DR",
            },
            {
              accountId: "2",
              code: "4000",
              name: "Sales",
              nature: "INCOME",
              groupName: "Sales Accounts",
              scheduleIIICode: "PL_REV_OPS",
              openingDebit: "0.00",
              openingCredit: "0.00",
              periodDebit: "0.00",
              periodCredit: "500000.00",
              closingDebit: "0.00",
              closingCredit: "500000.00",
              openingSide: "CR",
            },
          ],
        },
        {
          organizationId: "org_us",
          name: "Apex US",
          baseCurrencyCode: "USD",
          status: "ACTIVE",
          ownershipPct: "100.00",
          fxRateToReporting: "84.500000",
          fxRateMissing: false,
          cashClosing: "10000.00",
          tbRows: [
            {
              accountId: "3",
              code: "1010",
              name: "Bank",
              nature: "ASSET",
              groupName: "Bank Accounts",
              scheduleIIICode: "BS_CA_CASH",
              openingDebit: "0.00",
              openingCredit: "0.00",
              periodDebit: "10000.00",
              periodCredit: "0.00",
              closingDebit: "10000.00",
              closingCredit: "0.00",
              openingSide: "DR",
            },
            {
              accountId: "4",
              code: "4000",
              name: "Sales",
              nature: "INCOME",
              groupName: "Sales Accounts",
              scheduleIIICode: "PL_REV_OPS",
              openingDebit: "0.00",
              openingCredit: "0.00",
              periodDebit: "0.00",
              periodCredit: "10000.00",
              closingDebit: "0.00",
              closingCredit: "10000.00",
              openingSide: "CR",
            },
          ],
        },
      ],
    });

    // India 500,000 + US (10,000 * 84.50 = 845,000) = 1,345,000.00
    expect(consolidated.trialBalance.totals.isBalanced).toBe(true);
    expect(consolidated.summary.totalIncome).toBe("1345000.00");
    expect(consolidated.summary.totalAssets).toBe("1345000.00");
    expect(consolidated.summary.cashClosing).toBe("1345000.00");
    expect(consolidated.memberComparisons).toHaveLength(2);
    expect(consolidated.memberComparisons[1]?.totalIncome).toBe("845000.00");

    // Deleting a GroupCompany deletes ONLY the GroupCompany wrapper (never member Organizations)
    vi.spyOn(prisma.groupCompany, "findUnique").mockResolvedValueOnce({
      id: "grp_1",
      organizationId: "org_in",
      name: "Apex Group",
      organization: { id: "org_in", name: "Apex India", status: "ACTIVE" },
      members: [
        { memberOrganization: { id: "org_in", name: "Apex India" } },
        { memberOrganization: { id: "org_us", name: "Apex US" } },
      ],
    } as never);
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "mem_in",
      userId: "owner_1",
      organizationId: "org_in",
      role: "OWNER",
      organization: { id: "org_in", name: "Apex India", status: "ACTIVE" },
    } as never);
    const txGroupDelete = vi.fn().mockResolvedValue({});
    const txOrgDelete = vi.fn();
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        groupCompany: { delete: txGroupDelete },
        organization: { delete: txOrgDelete },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      })) as never);

    const groupDel = await deleteGroupCompany({
      actorId: "owner_1",
      actorRole: "OWNER",
      organizationId: "org_in",
      groupCompanyId: "grp_1",
    });

    expect(txGroupDelete).toHaveBeenCalledWith({ where: { id: "grp_1" } });
    expect(txOrgDelete).not.toHaveBeenCalled();
    expect(groupDel.preservedMemberCompanies).toHaveLength(2);
  });

  it("handles net loss and synthetic 3100 Retained Earnings cleanly in FY split carry-forward", () => {
    const lossTbWithout3100: TrialBalanceRow[] = [
      {
        accountId: "a_bank",
        code: "1010",
        name: "Bank",
        nature: "ASSET",
        groupName: "Bank Accounts",
        scheduleIIICode: "BS_CA_CASH",
        openingDebit: "50000.00",
        openingCredit: "0.00",
        periodDebit: "0.00",
        periodCredit: "20000.00",
        closingDebit: "30000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
      {
        accountId: "a_cap",
        code: "3000",
        name: "Capital",
        nature: "EQUITY",
        groupName: "Capital Account",
        scheduleIIICode: "BS_EQ_CAP",
        openingDebit: "0.00",
        openingCredit: "50000.00",
        periodDebit: "0.00",
        periodCredit: "0.00",
        closingDebit: "0.00",
        closingCredit: "50000.00",
        openingSide: "CR",
      },
      {
        accountId: "a_rent",
        code: "6100",
        name: "Office Rent",
        nature: "EXPENSE",
        groupName: "Indirect Expenses",
        scheduleIIICode: "PL_EXP_OTHER",
        openingDebit: "0.00",
        openingCredit: "0.00",
        periodDebit: "20000.00",
        periodCredit: "0.00",
        closingDebit: "20000.00",
        closingCredit: "0.00",
        openingSide: "DR",
      },
    ];
    const cf = computeCarryForwardOpeningBalances(lossTbWithout3100);
    expect(cf.isBalanced).toBe(true);
    expect(cf.netProfitFolded).toBe("-20000.00");
    expect(cf.totalOpeningDebit).toBe("50000.00");
    expect(cf.totalOpeningCredit).toBe("50000.00");
    expect(cf.entries.find((e) => e.accountId === "SYNTHETIC_3100")).toEqual({
      accountId: "SYNTHETIC_3100",
      code: "3100",
      openingBalance: "20000.00",
      openingSide: "DR",
    });
  });

  it("shutCompany (Ctrl+F3), reopenCompany, archiveCompany, and restoreArchivedCompany enforce state transitions & log EditLog", async () => {
    // 1) shutCompany switches user to another ACTIVE company when available
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m1",
      userId: "u1",
      organizationId: "org_a",
      role: "OWNER",
      organization: { id: "org_a", name: "Company A", status: "ACTIVE" },
    } as never);
    const txOrgUpdate = vi.fn().mockResolvedValue({ id: "org_a", name: "Company A", status: "SHUT" });
    const txUserUpdate = vi.fn().mockResolvedValue({});
    const txEditLogCreate = vi.fn().mockResolvedValue({});
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { update: txOrgUpdate },
        organizationMembership: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findFirst: vi.fn().mockResolvedValue({
            id: "m2",
            organizationId: "org_b",
            role: "ADMIN",
            organization: { id: "org_b", name: "Company B", status: "ACTIVE" },
          }),
          update: vi.fn().mockResolvedValue({}),
        },
        user: { update: txUserUpdate },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: txEditLogCreate },
      })) as never);

    const shutRes = await shutCompany({
      actorId: "u1",
      currentOrganizationId: "org_a",
      targetOrganizationId: "org_a",
      reason: "Closing branch",
    });
    expect(shutRes.allCompaniesShut).toBe(false);
    expect(shutRes.switchedToOrganizationId).toBe("org_b");
    expect(txUserUpdate).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { organizationId: "org_b", role: "ADMIN" },
    });
    expect(txEditLogCreate).toHaveBeenCalledTimes(1);

    // 2) reopenCompany rejects ARCHIVED companies (must use restoreArchivedCompany)
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m_arch",
      userId: "u1",
      organizationId: "org_arch",
      role: "OWNER",
      organization: { id: "org_arch", name: "Vault Co", status: "ARCHIVED" },
    } as never);
    await expect(
      reopenCompany({ actorId: "u1", targetOrganizationId: "org_arch" })
    ).rejects.toThrow(/Restore Archived Company/i);

    // 3) archiveCompany -> ARCHIVED, restoreArchivedCompany -> ACTIVE
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m_act",
      userId: "u1",
      organizationId: "org_a",
      role: "OWNER",
      organization: { id: "org_a", name: "Company A", status: "ACTIVE" },
    } as never);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { update: vi.fn().mockResolvedValue({ id: "org_a", name: "Company A", status: "ARCHIVED" }) },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      })) as never);
    const archRes = await archiveCompany({ actorId: "u1", targetOrganizationId: "org_a" });
    expect(archRes.organization.status).toBe("ARCHIVED");

    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m_act",
      userId: "u1",
      organizationId: "org_a",
      role: "OWNER",
      organization: { id: "org_a", name: "Company A", status: "ARCHIVED" },
    } as never);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { update: vi.fn().mockResolvedValue({ id: "org_a", name: "Company A", status: "ACTIVE" }) },
        user: { update: vi.fn().mockResolvedValue({}) },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      })) as never);
    const restRes = await restoreArchivedCompany({ actorId: "u1", targetOrganizationId: "org_a" });
    expect(restRes.organization.status).toBe("ACTIVE");
  });

  it("queries OrganizationMembership (not User.organizationId) for multi-company user listing and last-OWNER protection in /api/users", async () => {
    vi.spyOn(sessionModule, "requireSession").mockResolvedValue({
      userId: "owner_a",
      organizationId: "org_a",
      email: "owner@a.in",
      fullName: "Owner A",
      role: "OWNER",
      preferredUxMode: "MODERN",
      organizationStatus: "ACTIVE",
    });

    // User `owner_a` switched to `org_b` earlier (so User.organizationId is org_b),
    // yet OrganizationMembership still has them as OWNER of org_a!
    vi.spyOn(prisma.organizationMembership, "findMany").mockResolvedValueOnce([
      {
        role: "OWNER",
        user: {
          id: "owner_a",
          email: "owner@a.in",
          fullName: "Owner A",
          preferredUxMode: "MODERN",
          isActive: true,
          lastLoginAt: null,
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
      },
    ] as never);
    vi.spyOn(prisma.user, "findMany").mockResolvedValueOnce([] as never);

    const getRes = await usersGet();
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.users).toHaveLength(1);
    expect(getJson.users[0]).toMatchObject({ id: "owner_a", role: "OWNER" });

    // Attempting to demote the last active OWNER in org_a via OrganizationMembership -> BLOCKED 400
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      role: "OWNER",
      user: {
        id: "owner_a",
        organizationId: "org_b",
        email: "owner@a.in",
        fullName: "Owner A",
        role: "ADMIN",
        isActive: true,
      },
    } as never);
    vi.spyOn(prisma.organizationMembership, "count").mockResolvedValueOnce(1);

    const patchRes = await usersPatch(
      new Request("http://localhost:3000/api/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: "owner_a", role: "ACCOUNTANT" }),
      })
    );
    expect(patchRes.status).toBe(400);
    const patchJson = await patchRes.json();
    expect(patchJson.error).toContain("at least one active OWNER");
  });

  it("RecordLockError compatibility check for alterCompanyProfile non-active lock", () => {
    const err = new RecordLockError("Company is ARCHIVED");
    expect(err.name).toBe("RecordLockError");
  });

  it("blocks cross-tenant IDOR on verifyCompanyDataBeforeSplit & splitCompanyByFiscalYear when actor is not a member or lacks org:manage in target company", async () => {
    // Non-member attempting to inspect or split another tenant's company
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce(null);
    vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce({
      id: "attacker_1",
      organizationId: "org_attacker",
      role: "OWNER",
    } as never);
    await expect(
      verifyCompanyDataBeforeSplit({
        organizationId: "org_victim",
        splitDate: new Date("2026-04-01T00:00:00Z"),
        actorId: "attacker_1",
      })
    ).rejects.toBeInstanceOf(TenantOwnershipError);

    // VIEWER in target org (even if OWNER in active session) cannot split target org
    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m_viewer",
      userId: "u_mixed",
      organizationId: "org_victim",
      role: "VIEWER",
      organization: { id: "org_victim", name: "Victim Co", status: "ACTIVE" },
    } as never);
    await expect(
      splitCompanyByFiscalYear({
        organizationId: "org_victim",
        actorId: "u_mixed",
        actorRole: "OWNER",
        splitDate: new Date("2026-04-01T00:00:00Z"),
      })
    ).rejects.toMatchObject({ status: 403 });
  });

  it("blocks decidePendingAction with 423 Locked when target company becomes ARCHIVED or SHUT after staging", async () => {
    const pendingStaged = {
      id: "pa_locked_post",
      sessionId: "sess_1",
      organizationId: "org_vault",
      userId: "owner_1",
      toolName: "post_voucher",
      domain: "accounting",
      actionSummary: "Post journal voucher",
      targetCompanyId: "org_vault",
      companyMatchJson: null,
      argsJson: {},
      dryRunPreviewJson: {
        checks: { rbacOk: true, periodLockOk: true, tenantOwnershipOk: true, companyMatched: true },
      },
      status: "PENDING",
      resultJson: null,
      errorMessage: null,
      expiresAt: new Date(Date.now() + 60_000),
      decidedAt: null,
      createdAt: new Date(),
    };

    vi.spyOn(prisma.botPendingAction, "findFirst").mockResolvedValueOnce(pendingStaged as never);
    vi.spyOn(prisma.botPendingAction, "updateMany").mockResolvedValueOnce({ count: 1 } as never);
    const resetClaimSpy = vi.spyOn(prisma.botPendingAction, "update").mockResolvedValueOnce(pendingStaged as never);
    vi.spyOn(prisma.organization, "findUniqueOrThrow").mockResolvedValueOnce({
      id: "org_vault",
      name: "Vault Co",
      legalName: "Vault Co",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
      status: "ARCHIVED",
      gstin: null,
      pan: null,
      ein: null,
      vatNumber: null,
    } as never);
    vi.spyOn(prisma.organizationMembership, "findMany").mockResolvedValueOnce([
      {
        organizationId: "org_vault",
        role: "OWNER",
        organization: {
          id: "org_vault",
          name: "Vault Co",
          legalName: "Vault Co",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          status: "ARCHIVED",
          gstin: null,
          pan: null,
          ein: null,
          vatNumber: null,
        },
      },
    ] as never);

    await expect(
      decidePendingAction({
        pendingActionId: "pa_locked_post",
        decision: "APPROVE",
        session: {
          userId: "owner_1",
          organizationId: "org_vault",
          email: "owner@co.in",
          fullName: "Owner",
          role: "OWNER",
          preferredUxMode: "MODERN",
        },
      })
    ).rejects.toMatchObject({ status: 423 });

    // Claim lock is released (`decidedAt: null`) without mutating accounting books
    expect(resetClaimSpy).toHaveBeenCalledWith({
      where: { id: "pa_locked_post" },
      data: { decidedAt: null },
    });
  });

  it("permits read-only vault browsing (`readOnly: true`) on ARCHIVED companies while blocking mutations via assertActiveOrganizationForMutation", () => {
    expect(() =>
      assertActiveOrganizationForPermission("ARCHIVED", "users:manage", { readOnly: true })
    ).not.toThrow();
    expect(() =>
      assertActiveOrganizationForPermission("ARCHIVED", "payroll:operate", { readOnly: true })
    ).not.toThrow();
    expect(() =>
      assertActiveOrganizationForMutation("ARCHIVED", "Backup restore writes")
    ).toThrow(AuthError);
    try {
      assertActiveOrganizationForMutation("SHUT", "Tax regime changes");
      expect.fail("Expected 423 AuthError");
    } catch (err) {
      expect((err as AuthError).status).toBe(423);
    }
  });

  it("reopen_company PrimeBot tool restores ARCHIVED companies cleanly via restoreArchivedCompany", async () => {
    const reopenTool = getErpTool("reopen_company");
    expect(reopenTool?.commit).toBeDefined();

    vi.spyOn(prisma.organizationMembership, "findUnique").mockResolvedValueOnce({
      id: "m_arch",
      userId: "owner_1",
      organizationId: "org_arch",
      role: "OWNER",
      organization: { id: "org_arch", name: "Vault Co", status: "ARCHIVED" },
    } as never);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        organization: { update: vi.fn().mockResolvedValue({ id: "org_arch", name: "Vault Co", status: "ACTIVE" }) },
        user: { update: vi.fn().mockResolvedValue({}) },
        editLog: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      })) as never);

    const res = await reopenTool!.commit!(
      { target_organization_id: "org_arch", switch_immediately: true },
      {
        session: {
          userId: "owner_1",
          organizationId: "org_arch",
          email: "owner@co.in",
          fullName: "Owner",
          role: "OWNER",
          preferredUxMode: "MODERN",
          organizationStatus: "ARCHIVED",
        },
        organization: {
          organizationId: "org_arch",
          name: "Vault Co",
          legalName: "Vault Co",
          baseCurrencyCode: "INR",
          activeTaxRegime: "INDIA_GST",
          status: "ARCHIVED",
          gstin: null,
          pan: null,
          ein: null,
          vatNumber: null,
          role: "OWNER",
          isCurrent: true,
        },
        companies: [
          {
            organizationId: "org_arch",
            name: "Vault Co",
            legalName: "Vault Co",
            baseCurrencyCode: "INR",
            activeTaxRegime: "INDIA_GST",
            status: "ARCHIVED",
            gstin: null,
            pan: null,
            ein: null,
            vatNumber: null,
            role: "OWNER",
            isCurrent: true,
          },
        ],
        source: "IN_APP",
      }
    );

    expect(res.summary).toContain('Restored "Vault Co"');
    expect(res.data?.switchedOrganizationStatus).toBe("ACTIVE");
  });

  it("posts Ind AS 21 Foreign Currency Translation Reserve (3190 FCTR) when multi-currency FX rounding introduces fractional DR/CR drift", () => {
    // 100.01 * 84.3333 = 8434.17 (x2 = 16868.34 DR) vs 200.02 * 84.3333 = 16868.35 CR -> 0.01 rounding delta!
    const consolidated = consolidateMemberTrialBalances({
      reportingCurrencyCode: "INR",
      members: [
        {
          organizationId: "org_us",
          name: "Apex US",
          baseCurrencyCode: "USD",
          status: "ACTIVE",
          ownershipPct: "100.00",
          fxRateToReporting: "84.333300",
          fxRateMissing: false,
          cashClosing: "200.02",
          tbRows: [
            {
              accountId: "1",
              code: "1000",
              name: "Cash",
              nature: "ASSET",
              groupName: "Cash-in-Hand",
              scheduleIIICode: "BS_CA_CASH",
              openingDebit: "0.00",
              openingCredit: "0.00",
              periodDebit: "100.01",
              periodCredit: "0.00",
              closingDebit: "100.01",
              closingCredit: "0.00",
              openingSide: "DR",
            },
            {
              accountId: "2",
              code: "1010",
              name: "Bank",
              nature: "ASSET",
              groupName: "Bank Accounts",
              scheduleIIICode: "BS_CA_CASH",
              openingDebit: "0.00",
              openingCredit: "0.00",
              periodDebit: "100.01",
              periodCredit: "0.00",
              closingDebit: "100.01",
              closingCredit: "0.00",
              openingSide: "DR",
            },
            {
              accountId: "3",
              code: "3000",
              name: "Capital",
              nature: "EQUITY",
              groupName: "Capital Account",
              scheduleIIICode: "BS_EQ_CAP",
              openingDebit: "0.00",
              openingCredit: "0.00",
              periodDebit: "0.00",
              periodCredit: "200.02",
              closingDebit: "0.00",
              closingCredit: "200.02",
              openingSide: "CR",
            },
          ],
        },
      ],
    });

    expect(consolidated.trialBalance.totals.isBalanced).toBe(true);
    expect(consolidated.trialBalance.totals.closingDebit).toBe("16868.35");
    expect(consolidated.trialBalance.totals.closingCredit).toBe("16868.35");
    const fctrRow = consolidated.trialBalance.rows.find((r) => r.code === "3190");
    expect(fctrRow).toBeDefined();
    expect(fctrRow?.closingDebit).toBe("0.01");
  });
});
