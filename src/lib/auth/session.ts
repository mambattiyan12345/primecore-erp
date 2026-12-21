import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { signSessionToken, verifySessionToken } from "@/lib/auth/jwt";
import { hasPermission } from "@/lib/auth/rbac";
import type { ErpRole, PermissionAction, SessionPayload } from "@/types/auth";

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
    try {
      const membership = await prisma.organizationMembership.findUnique({
        where: {
          userId_organizationId: {
            userId: session.userId,
            organizationId: session.organizationId,
          },
        },
        select: { role: true },
      });
      if (membership) {
        liveRole = membership.role;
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

    return {
      ...session,
      role: liveRole,
      preferredUxMode: dbUser.preferredUxMode === "POWER" ? "POWER" : "MODERN",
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
  requiredPermission?: PermissionAction
): Promise<SessionPayload> {
  const session = await getSessionUser();
  if (!session) {
    throw new AuthError("Authentication required", 401);
  }
  if (requiredPermission && !hasPermission(session.role, requiredPermission)) {
    throw new AuthError(`Forbidden: missing permission '${requiredPermission}'`, 403);
  }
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
