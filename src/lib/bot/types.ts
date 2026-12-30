import type { CompanyLifecycleStatus, PermissionAction, SessionPayload } from "@/types/auth";

export const MAX_ATTACHMENT_BYTES = 2_500_000; // 2.5 MB Vercel serverless safe cap

export interface BotAttachment {
  name: string;
  mimeType: string;
  sizeBytes: number;
  textContent?: string;
  base64Data?: string;
}

export interface CompanyCandidate {
  organizationId: string;
  name: string;
  legalName: string | null;
  baseCurrencyCode: string;
  activeTaxRegime: string;
  status?: CompanyLifecycleStatus;
  gstin: string | null;
  pan: string | null;
  ein: string | null;
  vatNumber: string | null;
  role: string;
  isCurrent: boolean;
}

export interface CompanyMatchResult {
  status: "MATCHED_ACTIVE" | "MISMATCH_OTHER_COMPANY" | "AMBIGUOUS" | "NO_SIGNALS";
  activeCompany: CompanyCandidate;
  matchedCompany: CompanyCandidate | null;
  candidates: CompanyCandidate[];
  detectedSignals: {
    gstin?: string | null;
    pan?: string | null;
    ein?: string | null;
    vatNumber?: string | null;
    mentionedName?: string | null;
    mentionedCurrency?: string | null;
  };
  reasons: string[];
  requiresConfirmation: boolean;
}

export interface ExportColumn {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  format?: "text" | "currency" | "number" | "percent" | "date";
}

export interface ExportSheet {
  name: string;
  columns: ExportColumn[];
  rows: Array<Record<string, unknown>>;
}

export interface ExportDataset {
  title: string;
  subtitle?: string;
  companyName?: string;
  companyTaxId?: string | null;
  fiscalYear?: string;
  currencyCode?: string;
  generatedAt?: string;
  kpis?: Array<{ label: string; value: string; tone?: "default" | "success" | "warning" | "destructive" }>;
  sheets: ExportSheet[];
  advisoryNotes?: Array<{ priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW"; title: string; detail: string }>;
}

export type GenerativeBlock =
  | {
      type: "kpi_grid";
      title?: string;
      items: Array<{
        label: string;
        value: string;
        sublabel?: string;
        tone?: "default" | "success" | "warning" | "destructive";
      }>;
    }
  | {
      type: "chart";
      title: string;
      subtitle?: string;
      chartType: "bar" | "area" | "composed";
      currencyCode?: string;
      xKey: string;
      series: Array<{ key: string; label: string; color: string }>;
      data: Array<Record<string, string | number>>;
    }
  | {
      type: "data_table";
      title: string;
      subtitle?: string;
      currencyCode?: string;
      columns: ExportColumn[];
      rows: Array<Record<string, unknown>>;
      totalRowCount?: number;
    }
  | {
      type: "export_bar";
      label?: string;
      dataset: ExportDataset;
    }
  | {
      type: "company_confirm";
      match: CompanyMatchResult;
      originalPrompt: string;
    }
  | {
      type: "follow_up_form";
      formId: string;
      title: string;
      description: string;
      toolName: string;
      prefilledArgs?: Record<string, unknown>;
      fields: Array<{
        name: string;
        label: string;
        type: "text" | "number" | "date" | "select" | "textarea";
        required?: boolean;
        placeholder?: string;
        defaultValue?: string;
        options?: Array<{ value: string; label: string }>;
      }>;
    }
  | {
      type: "pending_action";
      pendingActionId: string;
      toolName: string;
      domain: string;
      status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "FAILED";
      actionSummary: string;
      targetCompanyName: string;
      targetCompanyCurrency: string;
      checks: {
        rbacOk: boolean;
        rbacPermission?: string;
        periodLockOk: boolean;
        tenantOwnershipOk: boolean;
        companyMatched: boolean;
      };
      preview: {
        headline: string;
        warnings?: string[];
        drCrLines?: Array<{
          accountCode?: string;
          accountName: string;
          debit: string;
          credit: string;
        }>;
        totals?: { debit: string; credit: string; balanced: boolean };
        details?: Array<{ label: string; value: string }>;
        sampleRows?: Array<Record<string, unknown>>;
      };
      resultSummary?: string;
      resultHref?: string;
      errorMessage?: string;
    }
  | {
      type: "advisory_panel";
      healthScore: number;
      grade: "EXCELLENT" | "STRONG" | "WATCH" | "CRITICAL";
      pillars: Array<{
        key: string;
        label: string;
        score: number;
        maxScore: number;
        status: "GOOD" | "WARN" | "RISK";
        detail: string;
      }>;
      recommendations: Array<{
        id: string;
        priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
        title: string;
        impact: string;
        actionLabel: string;
        actionPrompt?: string;
        actionHref?: string;
      }>;
    };

export interface ToolDryRunPreview {
  actionSummary: string;
  headline: string;
  warnings?: string[];
  drCrLines?: Array<{
    accountCode?: string;
    accountName: string;
    debit: string;
    credit: string;
  }>;
  totals?: { debit: string; credit: string; balanced: boolean };
  details?: Array<{ label: string; value: string }>;
  sampleRows?: Array<Record<string, unknown>>;
  resolvedArgs: Record<string, unknown>;
  checks: {
    rbacOk: boolean;
    rbacPermission?: string;
    periodLockOk: boolean;
    tenantOwnershipOk: boolean;
    companyMatched: boolean;
  };
}

export interface ToolExecutionResult {
  summary: string;
  data: Record<string, unknown>;
  blocks?: GenerativeBlock[];
  resultHref?: string;
}

export interface BotExecutionContext {
  session: SessionPayload;
  organization: CompanyCandidate;
  companies: CompanyCandidate[];
  fiscalYearCode?: string;
  contextRoute?: string;
  geminiApiKey?: string | null;
  attachments?: BotAttachment[];
  sessionId?: string;
  source: "IN_APP" | "MCP";
}

export interface ToolParameterSpec {
  type: "string" | "number" | "boolean" | "array" | "object";
  description: string;
  required?: boolean;
  enum?: string[];
}

export interface ErpToolDefinition {
  name: string; // strict snake_case Python identifier
  domain: string;
  description: string;
  kind: "READ" | "WRITE";
  requiredPermission?: PermissionAction;
  parameters: Record<string, ToolParameterSpec>;
  executeRead?: (
    args: Record<string, unknown>,
    ctx: BotExecutionContext
  ) => Promise<ToolExecutionResult>;
  dryRun?: (
    args: Record<string, unknown>,
    ctx: BotExecutionContext
  ) => Promise<ToolDryRunPreview>;
  commit?: (
    args: Record<string, unknown>,
    ctx: BotExecutionContext
  ) => Promise<ToolExecutionResult>;
}

export interface BudgetConfig {
  maxModelCalls: number;
  maxToolCalls: number;
  maxTotalTokens: number;
  compactionMessageThreshold: number;
}

export type StopReason =
  | "COMPLETED"
  | "AWAITING_USER_CONFIRMATION"
  | "AWAITING_USER_INPUT"
  | "BUDGET_MODEL_CALLS_EXCEEDED"
  | "BUDGET_TOOL_CALLS_EXCEEDED"
  | "BUDGET_TOKENS_EXCEEDED"
  | "POLICY_DENIED"
  | "ERROR";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  modelCalls: number;
  toolCalls: number;
}

export interface AgentHooks {
  preTurn?: (info: { prompt: string; sessionId: string; mode: "DETERMINISTIC" | "GEMINI_BYOK" }) => Promise<void> | void;
  preToolCallDecide?: (info: {
    toolName: string;
    args: Record<string, unknown>;
    decision: "ALLOW" | "ASK_USER" | "DENY";
    ruleName: string;
  }) => Promise<void> | void;
  postToolCall?: (info: {
    toolName: string;
    durationMs: number;
    ok: boolean;
  }) => Promise<void> | void;
  onToolError?: (info: { toolName: string; error: string }) => Promise<void> | void;
  onStop?: (info: { stopReason: StopReason; tokenUsage: TokenUsage }) => Promise<void> | void;
  onInteraction?: (info: { kind: "PENDING_ACTION" | "COMPANY_CONFIRM" | "FOLLOW_UP"; refId: string }) => Promise<void> | void;
}
