import type { ErpRole, PermissionAction } from "@/types/auth";

const ROLE_PERMISSIONS: Record<ErpRole, PermissionAction[]> = {
  OWNER: [
    "org:manage",
    "users:manage",
    "approvals:configure",
    "approvals:act",
    "locks:manage",
    "audit:read",
    "accounting:read",
    "accounting:write",
    "accounting:post",
    "budgets:manage",
    "assets:manage",
    "forex:revalue",
    "sales:read",
    "sales:write",
    "purchases:read",
    "purchases:write",
    "pos:operate",
    "wms:operate",
    "manufacturing:operate",
    "payroll:operate",
    "reports:read",
  ],
  ADMIN: [
    "org:manage",
    "users:manage",
    "approvals:configure",
    "approvals:act",
    "locks:manage",
    "audit:read",
    "accounting:read",
    "accounting:write",
    "accounting:post",
    "budgets:manage",
    "assets:manage",
    "forex:revalue",
    "sales:read",
    "sales:write",
    "purchases:read",
    "purchases:write",
    "pos:operate",
    "wms:operate",
    "manufacturing:operate",
    "payroll:operate",
    "reports:read",
  ],
  ACCOUNTANT: [
    "approvals:act",
    "locks:manage",
    "audit:read",
    "accounting:read",
    "accounting:write",
    "accounting:post",
    "budgets:manage",
    "assets:manage",
    "forex:revalue",
    "sales:read",
    "sales:write",
    "purchases:read",
    "purchases:write",
    "reports:read",
  ],
  HR_PAYROLL: [
    "approvals:act",
    "accounting:read",
    "payroll:operate",
    "reports:read",
  ],
  PRODUCTION: [
    "accounting:read",
    "wms:operate",
    "manufacturing:operate",
    "reports:read",
  ],
  WAREHOUSE: [
    "sales:read",
    "purchases:read",
    "wms:operate",
    "reports:read",
  ],
  CASHIER_POS: [
    "sales:read",
    "sales:write",
    "pos:operate",
  ],
  STAFF: [
    "accounting:read",
    "sales:read",
    "purchases:read",
  ],
  VIEWER: [
    "audit:read",
    "accounting:read",
    "sales:read",
    "purchases:read",
    "reports:read",
  ],
};

export function hasPermission(role: ErpRole, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false;
}

export function getRolePermissions(role: ErpRole): PermissionAction[] {
  return ROLE_PERMISSIONS[role] ?? [];
}
