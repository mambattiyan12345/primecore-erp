#!/usr/bin/env python3
"""
PrimeCore ERP — Official Google Antigravity SDK Multi-Subagent Companion (Track B)

Connects a multi-subagent Python `google-antigravity` Agent directly to PrimeCore ERP's
Streamable HTTP MCP server (`/api/mcp`) with:
  - Strict deny-by-default safety policies (`policy.deny_all()`)
  - Explicit built-in allows for subagent delegation (`policy.allow("start_subagent")`, `policy.allow("finish")`)
  - 4 specialist read-only advisory subagents (`ca_chief_accountant`, `peer_parity_analyst`,
    `legal_compliance_auditor`, `it_ops_reviewer`)
  - Filesystem Agent Skills loading from `.agents/skills` (`skills_paths`)
  - Live `@hooks.pre_tool_call_decide` & `@hooks.post_tool_call` What-to-Do / What-Not-to-Do advisory hooks
  - Interactive terminal confirmation gate on every write tool
  - Optional 100% free local model execution (Ollama / Gemma 4) OR hosted Gemini (`GEMINI_API_KEY`)

Setup:
  pip install google-antigravity

Environment Variables:
  PRIMECORE_MCP_URL    Default: https://primecore-erp.vercel.app/api/mcp
  PRIMECORE_API_TOKEN  Scoped token issued in PrimeCore ERP -> Settings -> Customization -> AI & MCP Tokens
  GEMINI_API_KEY       Optional: Hosted Gemini key from https://aistudio.google.com/app/api-keys
  USE_LOCAL_OPENAI     Optional: Set to "1" to run free local models via Ollama (http://localhost:11434/v1)
  LOCAL_MODEL_NAME     Optional: Default "gemma4:latest" (when USE_LOCAL_OPENAI=1)
"""

import asyncio
import os
import sys

try:
    from google.antigravity import Agent, LocalAgentConfig, types
    from google.antigravity.hooks import hooks, policy
except ImportError:
    print(
        "ERROR: 'google-antigravity' package is not installed.\n"
        "Install it with: pip install google-antigravity",
        file=sys.stderr,
    )
    sys.exit(1)

READ_TOOLS = [
    "list_companies",
    "match_company_identity",
    "list_fiscal_years",
    "list_users_and_roles",
    "list_approvals",
    "list_record_locks",
    "query_edit_logs",
    "list_numbering_series",
    "global_erp_search",
    "get_chart_of_accounts",
    "list_vouchers",
    "list_cost_centres",
    "list_budgets",
    "list_fixed_assets",
    "get_bank_reconciliation_status",
    "list_cheques",
    "list_parties",
    "list_sales_documents",
    "list_subscriptions",
    "get_pos_summary",
    "list_sales_routes",
    "list_purchase_documents",
    "list_expense_claims",
    "list_items_and_stock",
    "list_godowns",
    "list_wms_operations",
    "list_manufacturing_overview",
    "list_projects_and_timesheets",
    "list_people",
    "list_payroll_runs",
    "list_contributions_summary",
    "get_compliance_overview",
    "list_backups",
    "list_customization_config",
    "get_financial_statements",
    "run_erp_report",
    "get_cfo_executive_brief",
    "parse_uploaded_document",
    "get_accounting_advisory",
    "list_crm_pipeline",
    "list_commerce_orders",
    "list_payments_and_checkout",
    "list_sign_envelopes",
    "list_marketing_and_events",
]

WRITE_TOOLS = [
    "switch_company",
    "create_company",
    "shut_company",
    "reopen_company",
    "archive_company",
    "split_company_fy",
    "delete_company",
    "switch_tax_regime",
    "toggle_record_lock",
    "act_on_approval",
    "create_ledger_account",
    "post_voucher",
    "create_cost_centre",
    "run_forex_revaluation",
    "create_party",
    "create_sales_invoice",
    "create_sales_quote",
    "record_customer_payment",
    "create_purchase_order",
    "create_vendor_bill",
    "record_vendor_payment",
    "open_pos_shift",
    "close_pos_shift",
    "create_pos_sale",
    "create_expense_claim",
    "create_stock_item",
    "create_stock_transfer",
    "run_mrp_analysis",
    "run_payroll_cycle",
    "generate_compliance_return",
    "scan_anomalies",
    "create_backup_snapshot",
    "stage_bulk_import",
    "create_crm_lead_or_deal",
    "convert_deal_to_invoice",
    "create_payment_link",
    "create_sign_envelope",
    "post_loyalty_points_entry",
    "approve_pending_action",
]

ADVISORY_HINTS = {
    "post_voucher": (
        "DO: Verify Dr === Cr, narration, Sec 40A(3) cash <= INR 10,000, Sec 269ST cash < INR 2,00,000. "
        "DON'T: Never alter posted vouchers directly (use reversal vouchers per MCA Rule 3(1))."
    ),
    "create_vendor_bill": (
        "DO: Check Sec 17(5) blocked ITC, AP TDS u/s 194C/194J/194I/194H/194Q (excl. GST), RCM cash discharge, & MSME 43B(h) 15/45-day cap. "
        "DON'T: Never claim ITC on motor vehicles/food/gifts or deduct TDS on GST component."
    ),
    "create_sales_invoice": (
        "DO: Verify GSTIN Mod-36, Place of Supply (IGST vs CGST+SGST/UTGST), HSN/SAC, B2CL > INR 1L, E-Way > INR 50k goods. "
        "DON'T: Never blend mixed GST rates or issue domestic B2C e-Invoices."
    ),
    "run_payroll_cycle": (
        "DO: Route statutory payables to 2150-2157 and net salaries to 2300; verify PAN (20% TDS if missing), EPF/ESI/PT/Gratuity or US/UK regime rules. "
        "DON'T: Never credit payroll deductions to 2100 Output GST or 1010 Bank directly."
    ),
    "delete_company": (
        "DO: Confirm 0 posted vouchers, OWNER role, exact company name, and fallback ACTIVE company for every user. "
        "DON'T: Never hard-delete companies with posted books — use shut_company (Ctrl+F3) or archive_company (MCA Sec 128(5) & GST Sec 36)."
    ),
    "shut_company": (
        "DO: Unload cleanly without data loss; user switches to another ACTIVE company or enters the Company Shut lobby. "
        "DON'T: Never confuse Shut (Ctrl+F3) with permanent Delete."
    ),
    "archive_company": (
        "DO: Archive live companies with posted books into Read-Only Statutory Vault (423 Locked) for MCA Sec 128(5) 8-yr & GST Sec 36 6-yr retention. "
        "DON'T: Never expect writes or restore-apply operations to succeed while ARCHIVED."
    ),
    "reopen_company": (
        "DO: Re-open SHUT companies or restore ARCHIVED vaults cleanly back to ACTIVE status with EditLog provenance. "
        "DON'T: Never bypass org:manage RBAC checks when reactivating a company."
    ),
    "split_company_fy": (
        "DO: Run pre-split verification, fold prior P&L into Retained Earnings (3100), and verify SUM(Dr) === SUM(Cr) carried forward. "
        "DON'T: Never split while unbalanced vouchers exist."
    ),
    "convert_deal_to_invoice": (
        "DO: Verify explicit exchange_rate for foreign-currency deals and HSN/SAC code before posting AR/Revenue/GST. "
        "DON'T: Never convert an already-invoiced or lost CRM deal."
    ),
    "create_payment_link": (
        "DO: Route service advances u/s 13(2) to GL 2220 (is_retainer_advance=True) and verify UPI VPA format. "
        "DON'T: Never post payment gateway captures without clearing (1030) and fee ITC (6510/1200) splits."
    ),
    "create_sign_envelope": (
        "DO: Include IT Act Sec 3A Simple Electronic Signature disclosure and at least one SIGNER or APPROVER. "
        "DON'T: Never execute Schedule I statutory instruments (POA/conveyance) without licensed Aadhaar eSign / Class-3 DSC."
    ),
    "post_loyalty_points_entry": (
        "DO: Defer earned points to GL 2230 (Ind AS 115), release redeemed points via CGST Sec 15(3) Dr 2230 / Cr 4000, and book breakage to 4210. "
        "DON'T: Never book loyalty breakage to 4300 Scrap Recovery or allow negative point balances."
    ),
}


def build_specialist_subagents():
    """Declares 4 read-only specialist advisory subagents for PrimeBot delegation."""
    read_only_tools = [
        types.BuiltinTools.VIEW_FILE,
        types.BuiltinTools.SEARCH_DIR,
        types.BuiltinTools.FIND_FILE,
        types.BuiltinTools.LIST_DIR,
        types.BuiltinTools.FINISH,
    ]
    return [
        types.SubagentConfig(
            name="ca_chief_accountant",
            description=(
                "Deep Chartered Accountant & Global Tax specialist. Reviews Indian FY 2025-26/2026-27 "
                "(Companies Act Schedule II/III, Ind AS/AS, GST Act 2017, TDS, MSME 43B(h), EPF/ESI/PT/Gratuity) "
                "and US/UK/IFRS accounting with concrete What to Do / What Not to Do guidance."
            ),
            capabilities=types.SubagentCapabilities(
                agent_behavior=types.AgentBehavior.AUTONOMOUS,
                enabled_tools=read_only_tools,
            ),
        ),
        types.SubagentConfig(
            name="peer_parity_analyst",
            description=(
                "TallyPrime (Rel 5.0-7.2.1), Zoho Books (2025-2026), and Zoho ERP (2026) peer-parity analyst. "
                "Benchmarks company lifecycle (Create/Alter/Shut/Archive/Delete/FY Split/Group Consolidation), "
                "reports, shortcuts, retainers, dunning, and UX ergonomics."
            ),
            capabilities=types.SubagentCapabilities(
                agent_behavior=types.AgentBehavior.AUTONOMOUS,
                enabled_tools=read_only_tools,
            ),
        ),
        types.SubagentConfig(
            name="legal_compliance_auditor",
            description=(
                "Corporate Legal, MCA Rule 3(1) EditLog, Companies Act Sec 128(5), CGST Rules 46/48/55, "
                "MSMED Act, DPDP Act 2023, GDPR, RBAC, 423 Locked lifecycle guards, and anti-IDOR security advisor."
            ),
            capabilities=types.SubagentCapabilities(
                agent_behavior=types.AgentBehavior.AUTONOMOUS,
                enabled_tools=read_only_tools,
            ),
        ),
        types.SubagentConfig(
            name="it_ops_reviewer",
            description=(
                "Software Engineering, Prisma transaction/cascade safety, decimal.js precision, "
                "API error handling, Vercel/Neon zero-disk serverless, and MCP/SDK parity reviewer."
            ),
            capabilities=types.SubagentCapabilities(
                agent_behavior=types.AgentBehavior.AUTONOMOUS,
                enabled_tools=read_only_tools,
            ),
        ),
    ]


@hooks.pre_tool_call_decide
async def advisory_pre_tool_hook(data: types.ToolCall) -> types.HookResult:
    """Surfaces live CA / Legal / Lifecycle Do & Don't guidance before ERP tool execution."""
    tool_key = data.name.split("/")[-1]
    hint = ADVISORY_HINTS.get(tool_key)
    if hint:
        print(f"\n[PrimeCore Advisory • Pre-Call • {tool_key}]\n  {hint}")
    return types.HookResult(allow=True)


@hooks.post_tool_call
async def advisory_post_tool_hook(data) -> None:
    """Logs post-execution advisory reminder after mutating or lifecycle tool calls."""
    tool_name = getattr(data, "name", None) or getattr(data, "tool_name", "")
    tool_key = str(tool_name).split("/")[-1]
    if tool_key in WRITE_TOOLS and tool_key != "approve_pending_action":
        print(
            f"[PrimeCore Advisory • Post-Call • {tool_key}] "
            "Dry-run staged. Review preview + CA/Legal Do & Don't checks before calling approve_pending_action."
        )


async def confirm_write_tool(tool_call: types.ToolCall) -> bool:
    """Interactive terminal confirmation gate before staging or approving ERP mutations."""
    print(f"\n[PrimeCore Safety Gate] Agent requested write tool: {tool_call.name}")
    print(f"Arguments: {tool_call.args}")
    answer = input("Allow this ERP action? [y/N]: ").strip().lower()
    return answer in ("y", "yes")


def resolve_skills_path() -> str:
    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    candidate = os.path.join(repo_root, ".agents", "skills")
    if os.path.isdir(candidate):
        return candidate
    return os.path.abspath(".agents/skills")


def build_agent_config(mcp_server: types.McpStreamableHttpServer):
    system_instructions = (
        "You are PrimeBot, an expert autonomous ERP & CFO copilot connected to PrimeCore ERP via MCP, "
        "backed by four specialist read-only advisory subagents: ca_chief_accountant, peer_parity_analyst, "
        "legal_compliance_auditor, and it_ops_reviewer. "
        "Always verify the active company using list_companies or match_company_identity before staging writes. "
        "Consult specialist subagents via start_subagent for complex accounting, GST/TDS, company lifecycle "
        "(Shut/Archive/Delete/FY Split/Group Consolidation), legal/audit, or TallyPrime/Zoho parity decisions, "
        "and clearly state What to Do and What NOT to Do. "
        "Never fabricate accounting numbers; always query live ERP tools. "
        "Every write tool first stages a dry-run preview returning a pending_action_id; only call "
        "approve_pending_action after summarizing the preview and receiving explicit user approval."
    )

    subagents = build_specialist_subagents()
    skills_dir = resolve_skills_path()
    capabilities = types.CapabilitiesConfig(
        enable_subagents=True,
        max_subagent_depth=2,
        allowed_subagents=[
            "ca_chief_accountant",
            "peer_parity_analyst",
            "legal_compliance_auditor",
            "it_ops_reviewer",
        ],
    )

    policies = [
        policy.deny_all(),
        policy.allow("start_subagent"),
        policy.allow("finish"),
        policy.allow(mcp_server, READ_TOOLS),
        policy.ask_user(mcp_server, WRITE_TOOLS, handler=confirm_write_tool),
    ]

    agent_hooks = [advisory_pre_tool_hook, advisory_post_tool_hook]

    if os.environ.get("USE_LOCAL_OPENAI") == "1":
        from google.antigravity import LocalOpenAIAgentConfig

        return LocalOpenAIAgentConfig(
            base_url=os.environ.get("LOCAL_OPENAI_BASE_URL", "http://localhost:11434/v1"),
            model=os.environ.get("LOCAL_MODEL_NAME", "gemma4:latest"),
            system_instructions=system_instructions,
            mcp_servers=[mcp_server],
            subagents=subagents,
            capabilities=capabilities,
            skills_paths=[skills_dir],
            policies=policies,
            hooks=agent_hooks,
        )

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print(
            "Tip: Set GEMINI_API_KEY (https://aistudio.google.com/app/api-keys) or set "
            "USE_LOCAL_OPENAI=1 to run 100% free locally with Ollama/Gemma 4.",
            file=sys.stderr,
        )
        sys.exit(1)

    return LocalAgentConfig(
        api_key=api_key,
        system_instructions=system_instructions,
        mcp_servers=[mcp_server],
        subagents=subagents,
        capabilities=capabilities,
        skills_paths=[skills_dir],
        policies=policies,
        hooks=agent_hooks,
    )


async def main() -> None:
    mcp_url = os.environ.get("PRIMECORE_MCP_URL", "https://primecore-erp.vercel.app/api/mcp")
    api_token = os.environ.get("PRIMECORE_API_TOKEN")
    if not api_token:
        print(
            "ERROR: Set PRIMECORE_API_TOKEN (generate one in PrimeCore ERP -> Settings -> Customization -> AI & MCP Tokens).",
            file=sys.stderr,
        )
        sys.exit(1)

    mcp_server = types.McpStreamableHttpServer(
        name="primecore_erp",
        url=mcp_url,
        headers={"Authorization": f"Bearer {api_token}"},
    )

    config = build_agent_config(mcp_server)

    print(f"Connected to PrimeCore ERP MCP at {mcp_url} (4 specialist subagents enabled). Type 'exit' to quit.\n")
    async with Agent(config) as agent:
        while True:
            try:
                user_prompt = input("PrimeBot> ").strip()
            except (EOFError, KeyboardInterrupt):
                break
            if not user_prompt or user_prompt.lower() in ("exit", "quit"):
                break
            response = await agent.chat(user_prompt)
            print(f"\n{await response.text()}\n")


if __name__ == "__main__":
    asyncio.run(main())
