import { cookies } from "next/headers";
import { env } from "@/lib/env";
import { signSessionToken, verifySessionToken } from "@/lib/auth/jwt";
import { hasPermission } from "@/lib/auth/rbac";
import type { PermissionAction, SessionPayload } from "@/types/auth";

export async function getSessionUser(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(env.SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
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
