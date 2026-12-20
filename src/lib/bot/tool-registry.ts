import { READ_TOOLS } from "@/lib/bot/tools-read";
import { WRITE_TOOLS } from "@/lib/bot/tools-write";
import { buildDefaultErpPolicyEngine } from "@/lib/bot/safety-policy";
import type { ErpToolDefinition } from "@/lib/bot/types";

export const PYTHON_IDENTIFIER_RE = /^[a-z][a-z0-9_]*$/;

export const ALL_ERP_TOOLS: ErpToolDefinition[] = [...READ_TOOLS, ...WRITE_TOOLS];

const TOOL_MAP = new Map<string, ErpToolDefinition>(ALL_ERP_TOOLS.map((t) => [t.name, t]));

export function getErpTool(name: string): ErpToolDefinition | undefined {
  return TOOL_MAP.get(name);
}

export function getReadToolNames(): string[] {
  return READ_TOOLS.map((t) => t.name);
}

export function getWriteToolNames(): string[] {
  return WRITE_TOOLS.map((t) => t.name);
}

export function createErpSafetyPolicyEngine() {
  return buildDefaultErpPolicyEngine(getReadToolNames(), getWriteToolNames());
}

/**
 * Validates that every registered tool name and parameter name is a strict
 * lowercase Python snake_case identifier (FastMCP / Google Antigravity SDK invariant).
 */
export function validateToolCatalogIdentifiers(): { valid: boolean; violations: string[] } {
  const violations: string[] = [];
  for (const tool of ALL_ERP_TOOLS) {
    if (!PYTHON_IDENTIFIER_RE.test(tool.name)) {
      violations.push(`Tool name "${tool.name}" is not a valid snake_case Python identifier.`);
    }
    for (const paramName of Object.keys(tool.parameters)) {
      if (!PYTHON_IDENTIFIER_RE.test(paramName)) {
        violations.push(
          `Parameter "${paramName}" on tool "${tool.name}" is not a valid snake_case Python identifier.`
        );
      }
    }
  }
  return { valid: violations.length === 0, violations };
}

/**
 * Converts our unified ERP tool catalog into MCP `tools/list` JSON Schema definitions.
 */
export function buildMcpToolDefinitions() {
  return ALL_ERP_TOOLS.map((tool) => {
    const properties: Record<string, Record<string, unknown>> = {};
    const required: string[] = [];
    for (const [paramKey, spec] of Object.entries(tool.parameters)) {
      properties[paramKey] = {
        type: spec.type,
        description: spec.description,
        ...(spec.enum ? { enum: spec.enum } : {}),
      };
      if (spec.required) required.push(paramKey);
    }
    return {
      name: tool.name,
      description: `[${tool.domain.toUpperCase()} • ${tool.kind}] ${tool.description}`,
      inputSchema: {
        type: "object",
        properties,
        required,
      },
    };
  });
}

/**
 * Converts our unified ERP tool catalog into Gemini `functionDeclarations` format.
 */
export function buildGeminiFunctionDeclarations() {
  return ALL_ERP_TOOLS.map((tool) => {
    const properties: Record<string, Record<string, unknown>> = {};
    const required: string[] = [];
    for (const [paramKey, spec] of Object.entries(tool.parameters)) {
      properties[paramKey] = {
        type: spec.type.toUpperCase(),
        description: spec.description,
        ...(spec.enum ? { enum: spec.enum } : {}),
      };
      if (spec.required) required.push(paramKey);
    }
    return {
      name: tool.name,
      description: `[${tool.kind}] ${tool.description}`,
      parameters: {
        type: "OBJECT",
        properties,
        ...(required.length > 0 ? { required } : {}),
      },
    };
  });
}
