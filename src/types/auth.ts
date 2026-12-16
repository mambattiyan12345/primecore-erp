import type { Role, UxMode } from "@prisma/client";

export type ErpRole = Role;
export type ErpUxMode = UxMode;

export interface SessionPayload {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  role: ErpRole;
  preferredUxMode: ErpUxMode;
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
  | "reports:read";
