import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { signSessionToken, verifySessionToken } from "@/lib/auth/jwt";
import { hasPermission } from "@/lib/auth/rbac";
import type {
  CompanyLifecycleStatus,
  ErpRole,
  PermissionAction,
  SessionPayload,
} from "@/types/auth";

export const WRITE_PERMISSIONS: ReadonlySet<PermissionAction> = new Set([
  "users:manage",
  "approvals:configure",
  "approvals:act",
  "locks:manage",
  "accounting:write",
  "accounting:post",
  "budgets:manage",
  "assets:manage",
  "forex:revalue",
  "sales:write",
  "purchases:write",
  "pos:operate",
  "wms:operate",
  "manufacturing:operate",
  "payroll:operate",
  "crm:write",
  "marketing:write",
  "commerce:operate",
  "sign:operate",
  "practice:manage",
]);

export function isWritePermission(permission: PermissionAction): boolean {
  return WRITE_PERMISSIONS.has(permission);
}

/**
 * Throws 423 Locked whenever the active organization is SHUT or ARCHIVED.
 * Used both by `assertActiveOrganizationForPermission` and by non-lifecycle `org:manage`
 * write endpoints (e.g., tax-regime updates, backup RESTORE_APPLY, customization, API tokens).
 */
export function assertActiveOrganizationForMutation(
  status: CompanyLifecycleStatus | undefined,
  actionLabel = "Write operations"
): void {
  if (!status || status === "ACTIVE") return;
  if (status === "ARCHIVED") {
    throw new AuthError(
      `Company is ARCHIVED in the Read-Only Statutory Vault. ${actionLabel} are locked (423). Restore the company from Settings -> Companies to resume posting.`,
      423
    );
  }
  throw new AuthError(
    `Company is currently SHUT (Ctrl+F3). ${actionLabel} are locked (423). Re-open the company from Settings -> Companies to resume posting.`,
    423
  );
}

/**
 * Globally enforces Organization.status on write permissions:
 * - ACTIVE: all permitted reads & writes allowed.
 * - ARCHIVED (Read-Only Statutory Vault): read-only (`options.readOnly` or read perms) & org:manage lifecycle endpoints allowed; writes throw 423 Locked.
 * - SHUT (Ctrl+F3): org:manage lifecycle endpoints (REOPEN/SWITCH/DELETE) allowed; writes throw 423 Locked.
 */
export function assertActiveOrganizationForPermission(
  status: CompanyLifecycleStatus | undefined,
  requiredPermission?: PermissionAction,
  options?: { readOnly?: boolean }
): void {
  if (!status || status === "ACTIVE") return;
  if (options?.readOnly) return;
  if (!requiredPermission || !isWritePermission(requiredPermission)) return;
  assertActiveOrganizationForMutation(status);
}

export async function getSessionUser(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(env.SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const session = await verifySessionToken(token);
  if (!session) return null;

  // Explicit non-DB unit test fallback only
  if (process.env.NODE_ENV === "test" && !process.env.DATABASE_URL) {
    return session;
  }

  try {
    const dbUser = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        isActive: true,
        role: true,
        organizationId: true,
        preferredUxMode: true,
      },
    });
    if (!dbUser || !dbUser.isActive) {
      return null;
    }

    let liveRole: ErpRole | null = null;
    let orgStatus: CompanyLifecycleStatus = "ACTIVE";
    let statusLoaded = false;
    try {
      const membership = await prisma.organizationMembership.findUnique({
        where: {
          userId_organizationId: {
            userId: session.userId,
            organizationId: session.organizationId,
          },
        },
        select: {
          role: true,
          organization: { select: { status: true } },
        },
      });
      if (membership) {
        liveRole = membership.role;
        if (membership.organization?.status) {
          orgStatus = membership.organization.status;
          statusLoaded = true;
        }
      } else if (dbUser.organizationId === session.organizationId) {
        liveRole = dbUser.role;
      }
    } catch {
      if (dbUser.organizationId === session.organizationId) {
        liveRole = dbUser.role;
      }
    }

    if (!liveRole) {
      return null;
    }

    // Only run fallback organization lookup when status was not already loaded via membership
    if (!statusLoaded) {
      try {
        const org = await prisma.organization.findUnique({
          where: { id: session.organizationId },
          select: { status: true },
        });
        if (org?.status) {
          orgStatus = org.status;
        }
      } catch {
        // tolerate mocked tests without organization.findUnique
      }
    }

    return {
      ...session,
      role: liveRole,
      preferredUxMode: dbUser.preferredUxMode === "POWER" ? "POWER" : "MODERN",
      organizationStatus: orgStatus,
    };
  } catch {
    return null;
  }
}

export async function setSessionCookie(payload: SessionPayload): Promise<string> {
  const token = await signSessionToken(payload);
  const cookieStore = await cookies();
  cookieStore.set(env.SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: env.SESSION_TTL_SECONDS,
  });
  return token;
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(env.SESSION_COOKIE_NAME);
}

export async function requireSession(
  requiredPermission?: PermissionAction,
  options?: { readOnly?: boolean }
): Promise<SessionPayload> {
  const session = await getSessionUser();
  if (!session) {
    throw new AuthError("Authentication required", 401);
  }
  if (requiredPermission && !hasPermission(session.role, requiredPermission)) {
    throw new AuthError(`Forbidden: missing permission '${requiredPermission}'`, 403);
  }
  assertActiveOrganizationForPermission(session.organizationStatus, requiredPermission, options);
  return session;
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}
