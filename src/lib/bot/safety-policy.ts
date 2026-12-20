/**
 * Google Antigravity SDK 9-Level Priority Safety Policy Engine (TypeScript port).
 *
 * Resolution Order (highest to lowest):
 * 1. Specific Deny:         deny("tool_name")
 * 2. Specific Ask:          ask_user("tool_name")
 * 3. Specific Allow:        allow("tool_name")
 * 4. Prefix Wildcard Deny:  deny("prefix/*")
 * 5. Prefix Wildcard Ask:   ask_user("prefix/*")
 * 6. Prefix Wildcard Allow: allow("prefix/*")
 * 7. Global Wildcard Deny:  deny("*") / deny_all()
 * 8. Global Wildcard Ask:   ask_user("*")
 * 9. Global Wildcard Allow: allow("*") / allow_all()
 *
 * Within each priority level, first matching rule wins (short-circuit).
 * Fail-closed predicate rule: if a `when` predicate throws an error, it is treated
 * as a match so conservative restrictions cannot be bypassed by runtime exceptions.
 */

export type PolicyAction = "DENY" | "ASK_USER" | "ALLOW";

export interface PolicyRule {
  action: PolicyAction;
  pattern: string; // exact tool name, "prefix/*", or "*"
  name?: string;
  reason?: string;
  when?: (args: Record<string, unknown>, context?: { domain?: string }) => boolean;
}

export interface PolicyDecision {
  decision: PolicyAction;
  priorityLevel: number; // 1..9 (or 7 for implicit default deny)
  matchedRule: string;
  reason: string;
  failedClosed?: boolean;
}

export const policy = {
  deny(
    pattern: string,
    opts?: { name?: string; reason?: string; when?: PolicyRule["when"] }
  ): PolicyRule {
    return {
      action: "DENY",
      pattern,
      name: opts?.name ?? `deny:${pattern}`,
      reason: opts?.reason ?? `Tool '${pattern}' is blocked by safety policy.`,
      when: opts?.when,
    };
  },
  askUser(
    pattern: string,
    opts?: { name?: string; reason?: string; when?: PolicyRule["when"] }
  ): PolicyRule {
    return {
      action: "ASK_USER",
      pattern,
      name: opts?.name ?? `ask_user:${pattern}`,
      reason: opts?.reason ?? `Tool '${pattern}' requires explicit user preview & confirmation.`,
      when: opts?.when,
    };
  },
  allow(
    pattern: string,
    opts?: { name?: string; reason?: string; when?: PolicyRule["when"] }
  ): PolicyRule {
    return {
      action: "ALLOW",
      pattern,
      name: opts?.name ?? `allow:${pattern}`,
      reason: opts?.reason ?? `Tool '${pattern}' is explicitly allowed.`,
      when: opts?.when,
    };
  },
  denyAll(reason = "Default deny-all safety baseline."): PolicyRule {
    return {
      action: "DENY",
      pattern: "*",
      name: "deny_all",
      reason,
    };
  },
  allowAll(reason = "Allow-all development override."): PolicyRule {
    return {
      action: "ALLOW",
      pattern: "*",
      name: "allow_all",
      reason,
    };
  },
};

function getRulePriority(rule: PolicyRule): number {
  const isGlobal = rule.pattern === "*";
  const isPrefix = !isGlobal && rule.pattern.endsWith("/*");

  if (!isGlobal && !isPrefix) {
    if (rule.action === "DENY") return 1;
    if (rule.action === "ASK_USER") return 2;
    return 3;
  }
  if (isPrefix) {
    if (rule.action === "DENY") return 4;
    if (rule.action === "ASK_USER") return 5;
    return 6;
  }
  if (rule.action === "DENY") return 7;
  if (rule.action === "ASK_USER") return 8;
  return 9;
}

function matchesPattern(pattern: string, toolName: string, domain?: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -2);
    return (
      toolName.startsWith(`${prefix}_`) ||
      toolName.startsWith(`${prefix}/`) ||
      (domain !== undefined && domain === prefix)
    );
  }
  return pattern === toolName || (domain !== undefined && pattern === `${domain}/${toolName}`);
}

export class SafetyPolicyEngine {
  private readonly rules: PolicyRule[];

  constructor(rules: PolicyRule[]) {
    this.rules = [...rules];
  }

  evaluate(
    toolName: string,
    args: Record<string, unknown> = {},
    context?: { domain?: string }
  ): PolicyDecision {
    // Group rules by 1..9 priority while preserving insertion order within each level
    for (let level = 1; level <= 9; level++) {
      for (const rule of this.rules) {
        if (getRulePriority(rule) !== level) continue;
        if (!matchesPattern(rule.pattern, toolName, context?.domain)) continue;

        let failedClosed = false;
        if (rule.when) {
          try {
            const matched = rule.when(args, context);
            if (!matched) continue;
          } catch {
            // AGY SDK Fail-Closed semantics: predicate exception triggers rule match
            failedClosed = true;
          }
        }

        return {
          decision: rule.action,
          priorityLevel: level,
          matchedRule: rule.name ?? `${rule.action.toLowerCase()}:${rule.pattern}`,
          reason: failedClosed
            ? `Predicate threw during evaluation; failed closed on ${rule.name ?? rule.pattern}.`
            : rule.reason ?? `Matched policy rule ${rule.name ?? rule.pattern}.`,
          failedClosed,
        };
      }
    }

    // Implicit deny-by-default fallback if no wildcard rule was configured
    return {
      decision: "DENY",
      priorityLevel: 7,
      matchedRule: "implicit_deny_all",
      reason: `No policy matched tool '${toolName}'; blocked by deny-by-default baseline.`,
    };
  }
}

export const FORBIDDEN_ERP_TOOLS = [
  "hard_delete_posted_voucher",
  "delete_edit_log",
  "bypass_period_lock",
  "drop_table",
  "run_raw_sql",
] as const;

/**
 * Production PrimeCore ERP policy stack:
 * - Starts with deny_all() baseline
 * - Explicitly denies destructive / audit-tampering operations (Level 1)
 * - Explicitly enforces ask_user() on every mutating ERP write tool (Level 2)
 * - Explicitly allows registered read-only ERP tools (Level 3)
 */
export function buildDefaultErpPolicyEngine(
  readToolNames: string[],
  writeToolNames: string[]
): SafetyPolicyEngine {
  const rules: PolicyRule[] = [
    policy.denyAll("PrimeCore ERP enforces deny-by-default tool execution."),
    ...FORBIDDEN_ERP_TOOLS.map((name) =>
      policy.deny(name, {
        name: `forbidden:${name}`,
        reason: "Destructive or audit-tampering operations are permanently forbidden.",
      })
    ),
    ...writeToolNames.map((name) =>
      policy.askUser(name, {
        name: `confirm_write:${name}`,
        reason:
          "All mutating ERP actions require a dry-run preview and 1-click Approve & Post confirmation.",
      })
    ),
    ...readToolNames.map((name) =>
      policy.allow(name, {
        name: `allow_read:${name}`,
        reason: "Read-only ERP query permitted within active company and RBAC scope.",
      })
    ),
  ];

  return new SafetyPolicyEngine(rules);
}
