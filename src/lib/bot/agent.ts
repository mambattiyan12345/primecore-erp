import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/auth/rbac";
import { AuthError } from "@/lib/auth/session";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  evaluateCompanyMatch,
  loadUserCompanyContext,
  TenantOwnershipError,
} from "@/lib/bot/company-guard";
import { createConnectionStrategy, type ConnectionStrategy } from "@/lib/bot/connections";
import { createErpSafetyPolicyEngine, getErpTool } from "@/lib/bot/tool-registry";
import type { ErpRole } from "@/types/auth";
import type {
  AgentHooks,
  BotAttachment,
  BotExecutionContext,
  BudgetConfig,
  GenerativeBlock,
  StopReason,
  TokenUsage,
  ToolDryRunPreview,
} from "@/lib/bot/types";

export const DEFAULT_SERVERLESS_BUDGET: BudgetConfig = {
  maxModelCalls: 4,
  maxToolCalls: 6,
  maxTotalTokens: 32_000,
  compactionMessageThreshold: 20,
};

const PENDING_ACTION_TTL_MS = 30 * 60 * 1000; // 30 minutes

const LIFECYCLE_NON_ACTIVE_ALLOWED_TOOLS = new Set([
  "reopen_company",
  "switch_company",
  "create_company",
  "delete_company",
]);

export interface AgentTurnResult {
  sessionId: string;
  messageId: string;
  mode: "DETERMINISTIC" | "GEMINI_BYOK";
  content: string;
  blocks: GenerativeBlock[];
  pendingActionIds: string[];
  stopReason: StopReason;
  tokenUsage: TokenUsage;
  fallbackReason?: string;
}

/**
 * Pillar 2: ErpConversation — manages persistent Neon Postgres session history
 * and automatic context compaction when message history grows long.
 */
export class ErpConversation {
  constructor(
    public readonly sessionId: string,
    public readonly organizationId: string,
    public readonly userId: string
  ) {}

  static async getOrCreate(params: {
    sessionId?: string | null;
    organizationId: string;
    userId: string;
    titleHint?: string;
    mode: "DETERMINISTIC" | "GEMINI_BYOK";
    contextRoute?: string;
  }): Promise<ErpConversation> {
    if (params.sessionId) {
      const existing = await prisma.botSession.findFirst({
        where: {
          id: params.sessionId,
          organizationId: params.organizationId,
          userId: params.userId,
        },
        select: { id: true },
      });
      if (existing) {
        return new ErpConversation(existing.id, params.organizationId, params.userId);
      }
    }

    const title = (params.titleHint ?? "PrimeBot Session").replace(/\s+/g, " ").trim().slice(0, 72) || "PrimeBot Session";
    const created = await prisma.botSession.create({
      data: {
        organizationId: params.organizationId,
        userId: params.userId,
        title,
        mode: params.mode,
        contextRoute: params.contextRoute ?? null,
      },
    });
    return new ErpConversation(created.id, params.organizationId, params.userId);
  }

  async loadHistory(threshold = DEFAULT_SERVERLESS_BUDGET.compactionMessageThreshold) {
    const session = await prisma.botSession.findUniqueOrThrow({
      where: { id: this.sessionId },
      select: { summaryText: true, totalTokens: true },
    });

    const messages = await prisma.botMessage.findMany({
      where: { sessionId: this.sessionId, organizationId: this.organizationId },
      orderBy: { createdAt: "asc" },
      select: { id: true, role: true, content: true, createdAt: true },
    });

    let summaryText = session.summaryText ?? "";

    // Context Compaction: condense older turns into summaryText while keeping latest 10 turns fresh
    if (messages.length > threshold) {
      const toCompact = messages.slice(0, messages.length - 10);
      const compactDigest = toCompact
        .map((m) => `${m.role}: ${m.content.replace(/\s+/g, " ").slice(0, 140)}`)
        .join(" | ")
        .slice(0, 1800);
      summaryText = summaryText
        ? `${summaryText.slice(0, 600)} || ${compactDigest}`.slice(0, 2400)
        : compactDigest;

      await prisma.botSession.update({
        where: { id: this.sessionId },
        data: { summaryText },
      });
    }

    const recent = messages.slice(-10).map((m) => ({
      role: (m.role === "USER" ? "USER" : m.role === "TOOL" ? "TOOL" : "ASSISTANT") as
        | "USER"
        | "ASSISTANT"
        | "TOOL",
      content: m.content,
    }));

    return { recent, summaryText };
  }

  async appendMessage(params: {
    role: "USER" | "ASSISTANT" | "TOOL" | "SYSTEM";
    content: string;
    attachments?: BotAttachment[];
    toolCalls?: unknown;
    blocks?: GenerativeBlock[];
    tokenUsage?: TokenUsage;
  }) {
    const safeAttachments = params.attachments?.map((a) => ({
      name: a.name,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
    }));

    const msg = await prisma.botMessage.create({
      data: {
        sessionId: this.sessionId,
        organizationId: this.organizationId,
        role: params.role,
        content: params.content,
        attachmentsJson: safeAttachments ? (safeAttachments as Prisma.InputJsonValue) : undefined,
        toolCallsJson: params.toolCalls ? (params.toolCalls as Prisma.InputJsonValue) : undefined,
        blocksJson: params.blocks ? (params.blocks as unknown as Prisma.InputJsonValue) : undefined,
        tokenUsageJson: params.tokenUsage ? (params.tokenUsage as unknown as Prisma.InputJsonValue) : undefined,
      },
    });

    if (params.tokenUsage && params.tokenUsage.totalTokens > 0) {
      await prisma.botSession.update({
        where: { id: this.sessionId },
        data: {
          totalTokens: { increment: params.tokenUsage.totalTokens },
        },
      });
    }

    return msg;
  }
}

/**
 * Pillar 1: ErpAgent — orchestrates ConnectionStrategy, ErpConversation, 9-level SafetyPolicyEngine,
 * BudgetConfig enforcement, multi-company confirmation guard, and lifecycle hooks.
 */
export class ErpAgent {
  private readonly policyEngine = createErpSafetyPolicyEngine();
  private readonly budget: BudgetConfig;
  private readonly hooks: AgentHooks;
  private readonly connection: ConnectionStrategy;

  constructor(options?: {
    geminiApiKey?: string | null;
    connection?: ConnectionStrategy;
    budget?: Partial<BudgetConfig>;
    hooks?: AgentHooks;
  }) {
    this.connection = options?.connection ?? createConnectionStrategy(options?.geminiApiKey);
    this.budget = { ...DEFAULT_SERVERLESS_BUDGET, ...options?.budget };
    this.hooks = options?.hooks ?? {};
  }

  async runTurn(params: {
    prompt: string;
    ctx: BotExecutionContext;
    sessionId?: string | null;
    attachments?: BotAttachment[];
    structuredToolSubmission?: { toolName: string; args: Record<string, unknown> };
    confirmedCompanyId?: string;
  }): Promise<AgentTurnResult> {
    const { prompt, ctx, attachments, structuredToolSubmission, confirmedCompanyId } = params;

    const conversation = await ErpConversation.getOrCreate({
      sessionId: params.sessionId,
      organizationId: ctx.organization.organizationId,
      userId: ctx.session.userId,
      titleHint: prompt,
      mode: this.connection.mode,
      contextRoute: ctx.contextRoute,
    });

    ctx.sessionId = conversation.sessionId;
    ctx.attachments = attachments;

    await this.hooks.preTurn?.({
      prompt,
      sessionId: conversation.sessionId,
      mode: this.connection.mode,
    });

    // Load PRIOR history BEFORE appending current user prompt so LLMs never receive duplicate consecutive user turns
    const { recent, summaryText } = await conversation.loadHistory(
      this.budget.compactionMessageThreshold
    );

    // Persist user turn
    await conversation.appendMessage({
      role: "USER",
      content: prompt,
      attachments,
    });

    const tokenUsage: TokenUsage = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      modelCalls: 0,
      toolCalls: 0,
    };

    const blocks: GenerativeBlock[] = [];
    const pendingActionIds: string[] = [];
    const toolSummaries: Array<{ toolName: string; summary: string }> = [];
    const executedToolRecords: Array<{ toolName: string; decision: string; ok: boolean }> = [];
    let stopReason: StopReason = "COMPLETED";

    // Check multi-company identity signals across prompt + attachment text BEFORE staging writes
    const signalText = [
      prompt,
      ...(attachments?.map((a) => `${a.name}\n${a.textContent?.slice(0, 4000) ?? ""}`) ?? []),
    ].join("\n");
    const companyMatch = evaluateCompanyMatch({
      text: signalText,
      companies: ctx.companies,
      activeOrganizationId: ctx.organization.organizationId,
      explicitTargetCompanyId: confirmedCompanyId,
    });

    // Resolve effective target company context when user explicitly confirmed a target company
    const confirmedTargetCompany = confirmedCompanyId
      ? ctx.companies.find((c) => c.organizationId === confirmedCompanyId) ?? null
      : null;
    if (confirmedCompanyId && !confirmedTargetCompany) {
      throw new TenantOwnershipError(
        `Confirmed target company "${confirmedCompanyId}" is not in your accessible organizations.`
      );
    }

    // Enforce model call budget BEFORE invoking connection strategy
    if (tokenUsage.modelCalls >= this.budget.maxModelCalls) {
      stopReason = "BUDGET_MODEL_CALLS_EXCEEDED";
      const budgetMsg = "Stopped turn: model call budget limit reached.";
      const savedMsg = await conversation.appendMessage({
        role: "ASSISTANT",
        content: budgetMsg,
        toolCalls: executedToolRecords,
        blocks,
        tokenUsage,
      });
      await this.hooks.onStop?.({ stopReason, tokenUsage });
      return {
        sessionId: conversation.sessionId,
        messageId: savedMsg.id,
        mode: this.connection.mode,
        content: budgetMsg,
        blocks,
        pendingActionIds,
        stopReason,
        tokenUsage,
      };
    }

    const plan = await this.connection.planTurn({
      prompt,
      history: recent,
      summaryText,
      ctx,
      attachments,
      structuredToolSubmission,
    });

    tokenUsage.modelCalls += 1;
    tokenUsage.inputTokens += plan.estimatedInputTokens;
    tokenUsage.outputTokens += plan.estimatedOutputTokens;
    tokenUsage.totalTokens = tokenUsage.inputTokens + tokenUsage.outputTokens;

    if (plan.followUpBlocks && plan.followUpBlocks.length > 0) {
      blocks.push(...plan.followUpBlocks);
      stopReason = "AWAITING_USER_INPUT";
      await this.hooks.onInteraction?.({ kind: "FOLLOW_UP", refId: conversation.sessionId });
    }

    // Execute planned tools through 9-level Safety Policy Engine
    for (const call of plan.toolCalls) {
      if (tokenUsage.toolCalls >= this.budget.maxToolCalls) {
        stopReason = "BUDGET_TOOL_CALLS_EXCEEDED";
        break;
      }
      if (tokenUsage.totalTokens > this.budget.maxTotalTokens) {
        stopReason = "BUDGET_TOKENS_EXCEEDED";
        break;
      }

      const toolDef = getErpTool(call.toolName);
      const decision = this.policyEngine.evaluate(call.toolName, call.args, {
        domain: toolDef?.domain,
      });

      await this.hooks.preToolCallDecide?.({
        toolName: call.toolName,
        args: call.args,
        decision: decision.decision,
        ruleName: decision.matchedRule,
      });

      if (decision.decision === "DENY" || !toolDef) {
        stopReason = "POLICY_DENIED";
        toolSummaries.push({
          toolName: call.toolName,
          summary: `Blocked by safety policy (${decision.matchedRule}): ${decision.reason}`,
        });
        executedToolRecords.push({ toolName: call.toolName, decision: "DENY", ok: false });
        continue;
      }

      // RBAC check (for write tools targeting a confirmed other company, check the user's role in that target company)
      const effectiveRole =
        toolDef.kind === "WRITE" && confirmedTargetCompany
          ? (confirmedTargetCompany.role as ErpRole)
          : ctx.session.role;
      if (toolDef.requiredPermission && !hasPermission(effectiveRole, toolDef.requiredPermission)) {
        stopReason = "POLICY_DENIED";
        toolSummaries.push({
          toolName: call.toolName,
          summary: `Access denied: your role (${effectiveRole}) lacks required permission '${toolDef.requiredPermission}'.`,
        });
        executedToolRecords.push({ toolName: call.toolName, decision: "RBAC_DENY", ok: false });
        continue;
      }

      const startedAt = Date.now();
      tokenUsage.toolCalls += 1;

      // READ TOOL -> direct execution
      if (decision.decision === "ALLOW" && toolDef.kind === "READ" && toolDef.executeRead) {
        try {
          const res = await toolDef.executeRead(call.args, ctx);
          toolSummaries.push({ toolName: call.toolName, summary: res.summary });
          if (res.blocks) blocks.push(...res.blocks);
          executedToolRecords.push({ toolName: call.toolName, decision: "ALLOW", ok: true });
          await this.hooks.postToolCall?.({
            toolName: call.toolName,
            durationMs: Date.now() - startedAt,
            ok: true,
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : "Tool execution failed";
          toolSummaries.push({ toolName: call.toolName, summary: `Error in ${call.toolName}: ${errMsg}` });
          executedToolRecords.push({ toolName: call.toolName, decision: "ALLOW", ok: false });
          await this.hooks.onToolError?.({ toolName: call.toolName, error: errMsg });
        }
        continue;
      }

      // WRITE TOOL -> ASK_USER -> mandatory multi-company guard + dry-run preview + BotPendingAction staging
      if (decision.decision === "ASK_USER" && toolDef.kind === "WRITE" && toolDef.dryRun) {
        // Pause for company confirmation if cross-company mismatch/ambiguity detected and not a company-lifecycle switch/create tool
        if (
          call.toolName !== "switch_company" &&
          call.toolName !== "create_company" &&
          call.toolName !== "reopen_company" &&
          companyMatch.requiresConfirmation &&
          !confirmedCompanyId
        ) {
          blocks.push({
            type: "company_confirm",
            match: companyMatch,
            originalPrompt: prompt,
          });
          toolSummaries.push({
            toolName: call.toolName,
            summary: `Paused before staging write: ${companyMatch.reasons.join(" ")} Please confirm the target company.`,
          });
          stopReason = "AWAITING_USER_CONFIRMATION";
          await this.hooks.onInteraction?.({ kind: "COMPANY_CONFIRM", refId: conversation.sessionId });
          continue;
        }

        try {
          // Bind execution context to the explicitly confirmed target company (never silently fall back to active org!)
          const targetCompany = confirmedTargetCompany ?? ctx.organization;
          if (
            targetCompany.status &&
            targetCompany.status !== "ACTIVE" &&
            !LIFECYCLE_NON_ACTIVE_ALLOWED_TOOLS.has(toolDef.name)
          ) {
            throw new Error(
              `Company "${targetCompany.name}" is currently ${targetCompany.status}. Write actions are locked (423). Re-open or restore the company first.`
            );
          }
          const writeCtx: BotExecutionContext =
            targetCompany.organizationId === ctx.organization.organizationId
              ? ctx
              : {
                  ...ctx,
                  organization: targetCompany,
                  session: {
                    ...ctx.session,
                    organizationId: targetCompany.organizationId,
                    role: targetCompany.role as ErpRole,
                  },
                };

          const preview = await toolDef.dryRun(call.args, writeCtx);
          const guardrailsPassed =
            preview.checks.rbacOk &&
            preview.checks.periodLockOk &&
            preview.checks.tenantOwnershipOk;

          const pending = await prisma.botPendingAction.create({
            data: {
              sessionId: conversation.sessionId,
              organizationId: ctx.organization.organizationId,
              userId: ctx.session.userId,
              toolName: toolDef.name,
              domain: toolDef.domain,
              actionSummary: preview.actionSummary,
              targetCompanyId: targetCompany.organizationId,
              companyMatchJson: companyMatch as unknown as Prisma.InputJsonValue,
              argsJson: preview.resolvedArgs as Prisma.InputJsonValue,
              dryRunPreviewJson: preview as unknown as Prisma.InputJsonValue,
              status: guardrailsPassed ? "PENDING" : "FAILED",
              errorMessage: guardrailsPassed
                ? null
                : preview.warnings?.join(" • ") ||
                  "Blocked by dry-run safety guardrails (RBAC, period lock, or tenant check).",
              expiresAt: new Date(Date.now() + PENDING_ACTION_TTL_MS),
            },
          });

          if (guardrailsPassed) {
            pendingActionIds.push(pending.id);
          }
          blocks.push({
            type: "pending_action",
            pendingActionId: pending.id,
            toolName: toolDef.name,
            domain: toolDef.domain,
            status: guardrailsPassed ? "PENDING" : "FAILED",
            actionSummary: preview.actionSummary,
            targetCompanyName: targetCompany.name,
            targetCompanyCurrency: targetCompany.baseCurrencyCode,
            checks: preview.checks,
            preview: {
              headline: preview.headline,
              warnings: preview.warnings,
              drCrLines: preview.drCrLines,
              totals: preview.totals,
              details: preview.details,
              sampleRows: preview.sampleRows,
            },
            errorMessage: pending.errorMessage ?? undefined,
          });

          toolSummaries.push({
            toolName: call.toolName,
            summary: guardrailsPassed
              ? `Staged dry-run preview for **${targetCompany.name}**: ${preview.actionSummary}. Review and click **Approve & Post** to commit.`
              : `Dry-run blocked for **${targetCompany.name}**: ${pending.errorMessage}`,
          });
          stopReason = guardrailsPassed ? "AWAITING_USER_CONFIRMATION" : "POLICY_DENIED";
          executedToolRecords.push({
            toolName: call.toolName,
            decision: "ASK_USER",
            ok: guardrailsPassed,
          });
          await this.hooks.onInteraction?.({ kind: "PENDING_ACTION", refId: pending.id });
          await this.hooks.postToolCall?.({
            toolName: call.toolName,
            durationMs: Date.now() - startedAt,
            ok: guardrailsPassed,
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : "Dry-run validation failed";
          toolSummaries.push({
            toolName: call.toolName,
            summary: `Dry-run validation blocked ${call.toolName}: ${errMsg}`,
          });
          executedToolRecords.push({ toolName: call.toolName, decision: "ASK_USER", ok: false });
          await this.hooks.onToolError?.({ toolName: call.toolName, error: errMsg });
        }
      }
    }

    // Compose assistant reply
    let finalContent = plan.replyText ?? "";
    if (!finalContent && toolSummaries.length > 0) {
      if (
        this.connection.synthesizeAfterTools &&
        this.connection.mode === "GEMINI_BYOK" &&
        pendingActionIds.length === 0 &&
        tokenUsage.modelCalls < this.budget.maxModelCalls &&
        tokenUsage.totalTokens <= this.budget.maxTotalTokens
      ) {
        const synth = await this.connection.synthesizeAfterTools({
          prompt,
          toolSummaries,
          ctx,
        });
        finalContent = synth.text;
        tokenUsage.modelCalls += 1;
        tokenUsage.inputTokens += synth.inputTokens;
        tokenUsage.outputTokens += synth.outputTokens;
        tokenUsage.totalTokens = tokenUsage.inputTokens + tokenUsage.outputTokens;
      } else {
        finalContent = toolSummaries.map((s) => s.summary).join("\n\n");
      }
    }

    if (!finalContent) {
      finalContent = `Completed request for ${ctx.organization.name}.`;
    }

    if (plan.fallbackReason) {
      finalContent = `${finalContent}\n\n*${plan.fallbackReason}*`;
    }

    const savedMsg = await conversation.appendMessage({
      role: "ASSISTANT",
      content: finalContent,
      toolCalls: executedToolRecords,
      blocks,
      tokenUsage,
    });

    await this.hooks.onStop?.({ stopReason, tokenUsage });

    return {
      sessionId: conversation.sessionId,
      messageId: savedMsg.id,
      mode: plan.mode,
      content: finalContent,
      blocks,
      pendingActionIds,
      stopReason,
      tokenUsage,
      fallbackReason: plan.fallbackReason,
    };
  }
}

/**
 * Approves or rejects a staged BotPendingAction with strict tenant, user, expiry, and RBAC checks.
 */
export async function decidePendingAction(params: {
  pendingActionId: string;
  decision: "APPROVE" | "REJECT";
  session: BotExecutionContext["session"];
}) {
  const pending = await prisma.botPendingAction.findFirst({
    where: {
      id: params.pendingActionId,
      organizationId: params.session.organizationId,
      userId: params.session.userId,
    },
  });

  if (!pending) {
    throw new Error("Pending action not found or does not belong to your active company session.");
  }

  if (pending.status !== "PENDING") {
    throw new Error(`Action has already been decided (${pending.status}).`);
  }

  if (pending.expiresAt.getTime() < Date.now()) {
    await prisma.botPendingAction.updateMany({
      where: { id: pending.id, status: "PENDING" },
      data: { status: "EXPIRED", decidedAt: new Date() },
    });
    throw new Error("Pending action preview expired (30-minute safety window). Please re-run to refresh preview.");
  }

  // Atomic compare-and-swap claim prevents double-click / concurrent replay duplicate postings
  const claimTime = new Date();
  const claimed = await prisma.botPendingAction.updateMany({
    where: {
      id: pending.id,
      organizationId: params.session.organizationId,
      userId: params.session.userId,
      status: "PENDING",
      decidedAt: null,
      expiresAt: { gt: claimTime },
    },
    data: {
      decidedAt: claimTime,
      ...(params.decision === "REJECT" ? { status: "REJECTED" } : {}),
    },
  });

  if (claimed.count === 0) {
    throw new Error("Action has already been decided, expired, or is currently being processed.");
  }

  if (params.decision === "REJECT") {
    const updated = await prisma.botPendingAction.findUnique({ where: { id: pending.id } });
    if (pending.sessionId) {
      await prisma.botMessage.create({
        data: {
          sessionId: pending.sessionId,
          organizationId: pending.organizationId,
          role: "ASSISTANT",
          content: `Cancelled staged action: ${pending.actionSummary}. No company data was modified.`,
        },
      });
    }
    return { status: "REJECTED" as const, pendingAction: updated, summary: "Action rejected. No records modified." };
  }

  const toolDef = getErpTool(pending.toolName);
  if (!toolDef || toolDef.kind !== "WRITE" || !toolDef.commit) {
    await prisma.botPendingAction.update({
      where: { id: pending.id },
      data: { status: "FAILED", errorMessage: `Tool "${pending.toolName}" is not a valid committable write tool.` },
    });
    throw new Error(`Tool "${pending.toolName}" is not a valid committable write tool.`);
  }

  // Re-verify stored dry-run guardrail checks before committing
  const storedPreview = pending.dryRunPreviewJson as Partial<ToolDryRunPreview> | null;
  if (
    storedPreview?.checks &&
    (!storedPreview.checks.rbacOk ||
      !storedPreview.checks.periodLockOk ||
      !storedPreview.checks.tenantOwnershipOk)
  ) {
    const blockReason =
      storedPreview.warnings?.join(" • ") ||
      "Cannot approve: dry-run safety checks (RBAC, period lock, or tenant ownership) did not pass.";
    await prisma.botPendingAction.update({
      where: { id: pending.id },
      data: { status: "FAILED", errorMessage: blockReason },
    });
    throw new Error(blockReason);
  }

  const { companies } = await loadUserCompanyContext(
    params.session.userId,
    params.session.organizationId
  );

  const targetOrgId = pending.targetCompanyId || params.session.organizationId;
  const targetCompany = companies.find((c) => c.organizationId === targetOrgId);
  if (!targetCompany) {
    const errMsg = "Access denied: you are no longer a member of the target company for this staged action.";
    await prisma.botPendingAction.update({
      where: { id: pending.id },
      data: { status: "FAILED", errorMessage: errMsg },
    });
    throw new Error(errMsg);
  }

  const effectiveRole = targetCompany.role as ErpRole;
  if (toolDef.requiredPermission && !hasPermission(effectiveRole, toolDef.requiredPermission)) {
    const errMsg = `Forbidden: role ${effectiveRole} lacks permission '${toolDef.requiredPermission}' in ${targetCompany.name}.`;
    await prisma.botPendingAction.update({
      where: { id: pending.id },
      data: { status: "FAILED", errorMessage: errMsg },
    });
    throw new Error(errMsg);
  }

  // Enforce Organization.status (423 Locked) at commit time so actions staged BEFORE
  // Shut (Ctrl+F3) or Archive cannot commit into a locked company.
  const liveTargetStatus = targetCompany.status ?? "ACTIVE";
  if (
    liveTargetStatus !== "ACTIVE" &&
    !LIFECYCLE_NON_ACTIVE_ALLOWED_TOOLS.has(pending.toolName)
  ) {
    await prisma.botPendingAction
      .update({
        where: { id: pending.id },
        data: { decidedAt: null },
      })
      .catch(() => null);
    throw new AuthError(
      `Company "${targetCompany.name}" is currently ${liveTargetStatus}. Committing writes is locked (423). Re-open or restore the company first.`,
      423
    );
  }

  const ctx: BotExecutionContext = {
    session: {
      ...params.session,
      organizationId: targetCompany.organizationId,
      role: effectiveRole,
    },
    organization: targetCompany,
    companies,
    sessionId: pending.sessionId ?? undefined,
    source: "IN_APP",
  };

  try {
    const result = await toolDef.commit((pending.argsJson ?? {}) as Record<string, unknown>, ctx);

    const deletedOrganizationId =
      result.data && typeof result.data.deletedOrganizationId === "string"
        ? result.data.deletedOrganizationId
        : null;

    // Self-delete guard: when `delete_company` deletes the org that owned this BotPendingAction,
    // Postgres cascade-deletes BotPendingAction/BotSession/BotMessage cleanly and safeDeleteCompany
    // already wrote the permanent tombstone EditLog into the actor's fallback org.
    if (deletedOrganizationId && deletedOrganizationId === pending.organizationId) {
      return {
        status: "APPROVED" as const,
        pendingAction: null,
        summary: result.summary,
        data: result.data,
        resultHref: result.resultHref,
      };
    }

    const updated = await prisma.botPendingAction.update({
      where: { id: pending.id },
      data: {
        status: "APPROVED",
        resultJson: result as unknown as Prisma.InputJsonValue,
        decidedAt: new Date(),
      },
    });

    const editLogOrgId =
      deletedOrganizationId && deletedOrganizationId === targetCompany.organizationId
        ? pending.organizationId
        : targetCompany.organizationId;

    await recordEditLog({
      organizationId: editLogOrgId,
      entityType: "BotPendingAction",
      entityId: pending.id,
      action: "APPROVE",
      nextJson: { toolName: pending.toolName, targetCompanyId: targetCompany.organizationId, summary: result.summary },
      reason: `[PrimeBot] User approved & committed ${pending.toolName}`,
      actorId: params.session.userId,
    });

    if (pending.sessionId) {
      await prisma.botMessage.create({
        data: {
          sessionId: pending.sessionId,
          organizationId: pending.organizationId,
          role: "ASSISTANT",
          content: `Approved & Posted (${targetCompany.name}): ${result.summary}`,
        },
      });
    }

    return {
      status: "APPROVED" as const,
      pendingAction: updated,
      summary: result.summary,
      data: result.data,
      resultHref: result.resultHref,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Commit failed";
    await prisma.botPendingAction
      .update({
        where: { id: pending.id },
        data: {
          status: "FAILED",
          errorMessage: errMsg,
          decidedAt: new Date(),
        },
      })
      .catch(() => null);
    throw new Error(errMsg);
  }
}
