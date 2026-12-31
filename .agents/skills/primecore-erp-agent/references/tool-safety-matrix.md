# PrimeCore ERP Agent Tool & Safety Policy Matrix

## 9-Level Safety Policy Precedence

| Priority | Scope | Action | PrimeCore ERP Usage |
| :--- | :--- | :--- | :--- |
| 1 | Specific Tool | `DENY` | Permanently blocks `hard_delete_posted_voucher`, `delete_edit_log`, `bypass_period_lock`, `drop_table`, `run_raw_sql` |
| 2 | Specific Tool | `ASK_USER` | Enforced on **all** mutating write tools (`post_voucher`, `create_sales_invoice`, `run_payroll_cycle`, `switch_company`, `stage_bulk_import`, etc.) |
| 3 | Specific Tool | `ALLOW` | Explicitly granted to registered read-only ERP tools (`get_financial_statements`, `get_cfo_executive_brief`, `list_*`, `run_erp_report`, etc.) |
| 4 | Prefix Wildcard | `DENY` | Domain-wide emergency freeze (e.g., `payroll/*` during audit) |
| 5 | Prefix Wildcard | `ASK_USER` | Domain-wide confirmation fallback |
| 6 | Prefix Wildcard | `ALLOW` | Domain-wide read allowlist |
| 7 | Global Wildcard | `DENY` | Production baseline: `policy.denyAll()` |
| 8 | Global Wildcard | `ASK_USER` | Interactive fallback |
| 9 | Global Wildcard | `ALLOW` | Development-only override (never used in production) |

## Tool Classification Across All 14 ERP Domains

| Domain | Read Tools (`ALLOW` + RBAC) | Write Tools (`ASK_USER` Dry-Run → Approve & Post) | Required RBAC / Scopes |
| :--- | :--- | :--- | :--- |
| Company & Governance | `list_companies`, `match_company_identity`, `list_fiscal_years`, `list_users_and_roles`, `list_approvals`, `list_record_locks`, `query_edit_logs`, `list_numbering_series`, `global_erp_search`, `list_backups` | `switch_company`, `create_company`, `shut_company`, `reopen_company`, `archive_company`, `split_company_fy`, `delete_company`, `switch_tax_regime`, `toggle_record_lock`, `act_on_approval`, `create_backup_snapshot` | `org:manage`, `locks:manage`, `approvals:act`, `audit:read` |
| Accounting & Banking | `get_chart_of_accounts`, `list_vouchers`, `list_cost_centres`, `list_budgets`, `list_fixed_assets`, `get_bank_reconciliation_status`, `list_cheques` | `create_ledger_account`, `post_voucher`, `create_cost_centre`, `run_forex_revaluation` | `accounting:read`, `accounting:write`, `accounting:post`, `forex:revalue` |
| Sales, O2C & Retail POS | `list_parties`, `list_sales_documents`, `list_subscriptions`, `get_pos_summary`, `list_sales_routes` | `create_party`, `create_sales_quote`, `create_sales_invoice`, `record_customer_payment`, `open_pos_shift`, `close_pos_shift`, `create_pos_sale` | `sales:read`, `sales:write`, `pos:operate` |
| Purchases, P2P & Spend | `list_purchase_documents`, `list_expense_claims` | `create_purchase_order`, `create_vendor_bill`, `record_vendor_payment`, `create_expense_claim` | `purchases:read`, `purchases:write` |
| Inventory, WMS & Quality | `list_items_and_stock`, `list_godowns`, `list_wms_operations` | `create_stock_item`, `create_stock_transfer` | `wms:operate` |
| Manufacturing & Projects | `list_manufacturing_overview`, `list_projects_and_timesheets` | `run_mrp_analysis` | `manufacturing:operate` |
| People & Payroll | `list_people`, `list_payroll_runs` | `run_payroll_cycle` | `payroll:operate`, `reports:read` |
| Contributions & Customization | `list_contributions_summary`, `list_customization_config` | — (extensible via standard dry-run template) | Authenticated org scope |
| Compliance, Reports, CFO & Ingestion | `get_compliance_overview`, `get_financial_statements`, `run_erp_report` (27 suite reports), `get_cfo_executive_brief`, `parse_uploaded_document` (+ `get_accounting_advisory` in Live Advisory engine) | `generate_compliance_return`, `scan_anomalies`, `stage_bulk_import` | `reports:read`, `accounting:write`, `accounting:post` |
| Zoho 4-Menu Business Suites (CRM, Commerce, Payments, Sign, Marketing & Loyalty) | `list_crm_pipeline`, `list_commerce_orders`, `list_payments_and_checkout`, `list_sign_envelopes`, `list_marketing_and_events` | `create_crm_lead_or_deal`, `convert_deal_to_invoice`, `create_payment_link`, `create_sign_envelope`, `post_loyalty_points_entry` | `crm:read`, `crm:write`, `sales:read`, `sales:write`, `accounting:read`, `sign:operate`, `marketing:read` |

> **Python SDK Parity Count:** `44` `READ_TOOLS` + `39` `WRITE_TOOLS` (38 write tools + `approve_pending_action`), enforced 100% in lockstep by `primebot.test.ts`.

## Python SDK Multi-Subagent Built-in Allows (`scripts/agy_erp_agent.py`)

When running with `policy.deny_all()` and specialist `SubagentConfig` definitions (`ca_chief_accountant`, `peer_parity_analyst`, `legal_compliance_auditor`, `it_ops_reviewer`):

- `policy.allow("start_subagent")` — permits root PrimeBot to delegate read-only advisory checks to specialists.
- `policy.allow("finish")` — permits sub-agents and root agent to conclude turns cleanly.
- `skills_paths` — loads `.agents/skills` from the workspace filesystem.

## MCP API Token Scopes (`/api/mcp`)

| Scope | Capability |
| :--- | :--- |
| `mcp:read` | Invoke read-only tools & read `primecore://company/context` |
| `mcp:stage_write` | Run dry-run validation & create `BotPendingAction` previews (cannot commit) |
| `mcp:commit` | Invoke `approve_pending_action` to commit a staged `BotPendingAction` |
| `mcp:export` | Request formatted exports via companion pipelines |
