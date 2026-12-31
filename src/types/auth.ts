import type { CompanyStatus, Role, UxMode } from "@prisma/client";

export type ErpRole = Role;
export type ErpUxMode = UxMode;
export type CompanyLifecycleStatus = CompanyStatus;

export interface SessionPayload {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  role: ErpRole;
  preferredUxMode: ErpUxMode;
  organizationStatus?: CompanyLifecycleStatus;
  iat?: number;
  exp?: number;
}

export type PermissionAction =
  | "org:manage"
  | "users:manage"
  | "approvals:configure"
  | "approvals:act"
  | "locks:manage"
  | "audit:read"
  | "accounting:read"
  | "accounting:write"
  | "accounting:post"
  | "budgets:manage"
  | "assets:manage"
  | "forex:revalue"
  | "sales:read"
  | "sales:write"
  | "purchases:read"
  | "purchases:write"
  | "pos:operate"
  | "wms:operate"
  | "manufacturing:operate"
  | "payroll:operate"
  | "reports:read"
  | "crm:read"
  | "crm:write"
  | "marketing:read"
  | "marketing:write"
  | "commerce:operate"
  | "sign:operate"
  | "practice:manage";
