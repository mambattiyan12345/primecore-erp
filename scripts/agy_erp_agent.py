#!/usr/bin/env python3
"""
PrimeCore ERP — Official Google Antigravity SDK Companion (Track B)

Connects a real Python `google-antigravity` Agent directly to PrimeCore ERP's
Streamable HTTP MCP server (`/api/mcp`) with strict deny-by-default safety
policies (`policy.deny_all()`), interactive confirmation on every write tool,
and optional 100% free local model execution (Ollama / LiteRT Gemma 4) OR
hosted Gemini (`GEMINI_API_KEY`).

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
    from google.antigravity.hooks import policy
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
]

WRITE_TOOLS = [
    "switch_company",
    "create_company",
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
    "approve_pending_action",
]


async def confirm_write_tool(tool_call: types.ToolCall) -> bool:
    """Interactive terminal confirmation gate before staging or approving ERP mutations."""
    print(f"\n[PrimeCore Safety Gate] Agent requested write tool: {tool_call.name}")
    print(f"Arguments: {tool_call.args}")
    answer = input("Allow this ERP action? [y/N]: ").strip().lower()
    return answer in ("y", "yes")


def build_agent_config(mcp_server: types.McpStreamableHttpServer):
    system_instructions = (
        "You are PrimeBot, an expert autonomous ERP & CFO copilot connected to PrimeCore ERP via MCP. "
        "Always verify the active company using list_companies or match_company_identity before staging writes. "
        "Never fabricate accounting numbers; always query live ERP tools. "
        "Every write tool first stages a dry-run preview returning a pending_action_id; only call "
        "approve_pending_action after summarizing the preview and receiving explicit user approval."
    )

    policies = [
        policy.deny_all(),
        policy.allow(mcp_server, READ_TOOLS),
        policy.ask_user(mcp_server, WRITE_TOOLS, handler=confirm_write_tool),
    ]

    if os.environ.get("USE_LOCAL_OPENAI") == "1":
        from google.antigravity import LocalOpenAIAgentConfig

        return LocalOpenAIAgentConfig(
            base_url=os.environ.get("LOCAL_OPENAI_BASE_URL", "http://localhost:11434/v1"),
            model=os.environ.get("LOCAL_MODEL_NAME", "gemma4:latest"),
            system_instructions=system_instructions,
            mcp_servers=[mcp_server],
            policies=policies,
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
        policies=policies,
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

    print(f"Connected to PrimeCore ERP MCP at {mcp_url}. Type 'exit' to quit.\n")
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
