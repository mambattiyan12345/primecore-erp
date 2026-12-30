import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { authenticateBearerApiToken, hasTokenScope } from "@/lib/bot/api-token";
import { loadUserCompanyContext } from "@/lib/bot/company-guard";
import { decidePendingAction } from "@/lib/bot/agent";
import {
  buildMcpToolDefinitions,
  createErpSafetyPolicyEngine,
  getErpTool,
} from "@/lib/bot/tool-registry";
import type { BotExecutionContext } from "@/lib/bot/types";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = {
  name: "primecore-erp-mcp",
  version: "1.0.0",
};

// Lifecycle tools permitted even when the active company is SHUT or ARCHIVED
const LIFECYCLE_NON_ACTIVE_ALLOWED_TOOLS = new Set([
  "reopen_company",
  "switch_company",
  "create_company",
  "delete_company",
]);

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcOk(id: string | number | null | undefined, result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, result });
}

function rpcErr(id: string | number | null | undefined, code: number, message: string, status = 200) {
  return NextResponse.json(
    { jsonrpc: "2.0", id: id ?? null, error: { code, message } },
    { status }
  );
}

async function resolveMcpAuth(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const tokenAuth = await authenticateBearerApiToken(authHeader);
    if (!tokenAuth) return null;
    return {
      session: tokenAuth.session,
      scopes: tokenAuth.scopes,
      authKind: "API_TOKEN" as const,
    };
  }
  const cookieSession = await getSessionUser();
  if (!cookieSession) return null;
  return {
    session: cookieSession,
    scopes: ["mcp:read", "mcp:stage_write", "mcp:commit", "mcp:export"],
    authKind: "COOKIE" as const,
  };
}

export async function GET(req: Request) {
  const auth = await resolveMcpAuth(req);
  if (!auth) {
    return NextResponse.json({ error: "Unauthorized MCP request" }, { status: 401 });
  }
  return NextResponse.json({
    server: SERVER_INFO,
    protocolVersion: MCP_PROTOCOL_VERSION,
    transport: "streamable-http",
    toolsCount: buildMcpToolDefinitions().length + 1,
    organizationId: auth.session.organizationId,
    scopes: auth.scopes,
  });
}

export async function POST(req: Request) {
  const auth = await resolveMcpAuth(req);
  if (!auth) {
    return rpcErr(null, -32001, "Unauthorized: provide a valid Bearer ApiToken or active ERP session.", 401);
  }

  let rpc: JsonRpcRequest;
  try {
    rpc = (await req.json()) as JsonRpcRequest;
  } catch {
    return rpcErr(null, -32700, "Parse error: invalid JSON-RPC payload", 400);
  }

  const method = rpc.method;
  const id = rpc.id;

  if (method === "initialize") {
    return rpcOk(id, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      serverInfo: SERVER_INFO,
      capabilities: {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false },
      },
    });
  }

  // Streamable HTTP MCP 2025-03-26: JSON-RPC notifications have no `id` and expect HTTP 202 Accepted
  if (method?.startsWith("notifications/")) {
    return new NextResponse(null, { status: 202 });
  }

  if (method === "ping") {
    return rpcOk(id, {});
  }

  if (method === "resources/list") {
    if (!hasTokenScope(auth.scopes, "mcp:read")) {
      return rpcErr(id, -32003, "Forbidden: API token lacks 'mcp:read' scope.");
    }
    return rpcOk(id, {
      resources: [
        {
          uri: "primecore://company/context",
          name: "Active Company & Memberships Context",
          mimeType: "application/json",
        },
      ],
    });
  }

  if (method === "resources/read") {
    if (!hasTokenScope(auth.scopes, "mcp:read")) {
      return rpcErr(id, -32003, "Forbidden: API token lacks 'mcp:read' scope.");
    }
    const uri = String(rpc.params?.uri ?? "");
    if (uri === "primecore://company/context") {
      const companyCtx = await loadUserCompanyContext(
        auth.session.userId,
        auth.session.organizationId
      );
      return rpcOk(id, {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(companyCtx, null, 2),
          },
        ],
      });
    }
    return rpcErr(id, -32602, `Unknown resource URI: ${uri}`);
  }

  if (method === "tools/list") {
    const tools = [
      ...buildMcpToolDefinitions(),
      {
        name: "approve_pending_action",
        description:
          "[GOVERNANCE • COMMIT] Approve or reject a staged dry-run BotPendingAction by ID (requires mcp:commit scope).",
        inputSchema: {
          type: "object",
          properties: {
            pending_action_id: {
              type: "string",
              description: "ID of the staged BotPendingAction returned by a write tool dry-run",
            },
            decision: {
              type: "string",
              enum: ["APPROVE", "REJECT"],
              description: "APPROVE to post/commit or REJECT to cancel",
            },
          },
          required: ["pending_action_id", "decision"],
        },
      },
    ];
    return rpcOk(id, { tools });
  }

  if (method === "tools/call") {
    const toolName = String(rpc.params?.name ?? "");
    const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;

    // Explicit second-step commit tool for MCP clients with mcp:commit scope
    if (toolName === "approve_pending_action") {
      if (!hasTokenScope(auth.scopes, "mcp:commit")) {
        return rpcErr(id, -32003, "Forbidden: API token lacks 'mcp:commit' scope.");
      }
      const pendingActionId = String(args.pending_action_id ?? "");
      const decisionUpper = String(args.decision ?? "REJECT").toUpperCase() as
        | "APPROVE"
        | "REJECT";
      const activeOrgStatus = auth.session.organizationStatus ?? "ACTIVE";
      if (decisionUpper === "APPROVE") {
        const pendingRow = await prisma.botPendingAction.findFirst({
          where: {
            id: pendingActionId,
            organizationId: auth.session.organizationId,
          },
          select: { toolName: true, targetCompanyId: true },
        });
        const isLifecycleAllowed =
          pendingRow && LIFECYCLE_NON_ACTIVE_ALLOWED_TOOLS.has(pendingRow.toolName);
        if (!isLifecycleAllowed) {
          let effectiveTargetStatus = activeOrgStatus;
          if (
            pendingRow?.targetCompanyId &&
            pendingRow.targetCompanyId !== auth.session.organizationId
          ) {
            const targetOrg = await prisma.organization.findUnique({
              where: { id: pendingRow.targetCompanyId },
              select: { status: true },
            });
            if (targetOrg?.status) {
              effectiveTargetStatus = targetOrg.status;
            }
          }
          if (effectiveTargetStatus !== "ACTIVE") {
            return rpcErr(
              id,
              -32023,
              `Company is ${effectiveTargetStatus}. Committing writes is locked (423 Locked). Re-open or restore the company first.`,
              423
            );
          }
        }
      }
      try {
        const res = await decidePendingAction({
          pendingActionId,
          decision: decisionUpper,
          session: auth.session,
        });
        return rpcOk(id, {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          isError: false,
        });
      } catch (err) {
        return rpcOk(id, {
          content: [
            {
              type: "text",
              text: JSON.stringify({ error: err instanceof Error ? err.message : "Approval failed" }),
            },
          ],
          isError: true,
        });
      }
    }

    const toolDef = getErpTool(toolName);
    const policyEngine = createErpSafetyPolicyEngine();
    const decision = policyEngine.evaluate(toolName, args, { domain: toolDef?.domain });

    if (decision.decision === "DENY" || !toolDef) {
      return rpcErr(id, -32003, `Policy denied tool '${toolName}': ${decision.reason}`);
    }

    if (toolDef.requiredPermission && !hasPermission(auth.session.role, toolDef.requiredPermission)) {
      return rpcErr(
        id,
        -32003,
        `RBAC denied: role ${auth.session.role} lacks '${toolDef.requiredPermission}'.`
      );
    }

    const { activeCompany, companies } = await loadUserCompanyContext(
      auth.session.userId,
      auth.session.organizationId
    );
    const ctx: BotExecutionContext = {
      session: auth.session,
      organization: activeCompany,
      companies,
      source: "MCP",
    };

    try {
      if (toolDef.kind === "READ" && toolDef.executeRead) {
        if (!hasTokenScope(auth.scopes, "mcp:read")) {
          return rpcErr(id, -32003, "Forbidden: API token lacks 'mcp:read' scope.");
        }
        const res = await toolDef.executeRead(args, ctx);
        return rpcOk(id, {
          content: [
            {
              type: "text",
              text: JSON.stringify({ summary: res.summary, data: res.data }, null, 2),
            },
          ],
          isError: false,
        });
      }

      if (toolDef.kind === "WRITE" && toolDef.dryRun) {
        if (!hasTokenScope(auth.scopes, "mcp:stage_write")) {
          return rpcErr(id, -32003, "Forbidden: API token lacks 'mcp:stage_write' scope.");
        }
        const effectiveStatus = activeCompany.status ?? auth.session.organizationStatus ?? "ACTIVE";
        if (effectiveStatus !== "ACTIVE" && !LIFECYCLE_NON_ACTIVE_ALLOWED_TOOLS.has(toolName)) {
          return rpcErr(
            id,
            -32023,
            `Company "${activeCompany.name}" is ${effectiveStatus}. Staging writes is locked (423 Locked). Re-open or restore the company first.`,
            423
          );
        }
        const preview = await toolDef.dryRun(args, ctx);
        const guardrailsPassed =
          preview.checks.rbacOk &&
          preview.checks.periodLockOk &&
          preview.checks.tenantOwnershipOk;

        if (!guardrailsPassed) {
          return rpcOk(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    staged: false,
                    blocked: true,
                    company: activeCompany.name,
                    reason:
                      preview.warnings?.join(" • ") ||
                      "Blocked by dry-run safety guardrails (RBAC, period lock, or tenant ownership).",
                    preview,
                  },
                  null,
                  2
                ),
              },
            ],
            isError: true,
          });
        }

        const pending = await prisma.botPendingAction.create({
          data: {
            organizationId: activeCompany.organizationId,
            userId: auth.session.userId,
            toolName: toolDef.name,
            domain: toolDef.domain,
            actionSummary: preview.actionSummary,
            targetCompanyId: activeCompany.organizationId,
            argsJson: preview.resolvedArgs as Prisma.InputJsonValue,
            dryRunPreviewJson: preview as unknown as Prisma.InputJsonValue,
            status: "PENDING",
            expiresAt: new Date(Date.now() + 30 * 60 * 1000),
          },
        });

        return rpcOk(id, {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  staged: true,
                  pending_action_id: pending.id,
                  company: activeCompany.name,
                  action_summary: preview.actionSummary,
                  preview,
                  next_step:
                    "Review preview carefully. Call approve_pending_action(pending_action_id, decision='APPROVE') or approve inside PrimeCore ERP UI.",
                },
                null,
                2
              ),
            },
          ],
          isError: false,
        });
      }

      return rpcErr(id, -32601, `Tool '${toolName}' has no executable handler.`);
    } catch (err) {
      return rpcOk(id, {
        content: [
          {
            type: "text",
            text: JSON.stringify({ error: err instanceof Error ? err.message : "Tool execution error" }),
          },
        ],
        isError: true,
      });
    }
  }

  return rpcErr(id, -32601, `Method not found: ${String(method)}`);
}
