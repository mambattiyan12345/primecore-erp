import { SignJWT, jwtVerify } from "jose";
import { env } from "@/lib/env";
import type { SessionPayload } from "@/types/auth";

function getSecretKey(): Uint8Array {
  return new TextEncoder().encode(env.JWT_SECRET);
}

export async function signSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({
    userId: payload.userId,
    organizationId: payload.organizationId,
    email: payload.email,
    fullName: payload.fullName,
    role: payload.role,
    preferredUxMode: payload.preferredUxMode,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer(env.JWT_ISSUER)
    .setExpirationTime(`${env.SESSION_TTL_SECONDS}s`)
    .sign(getSecretKey());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(), {
      issuer: env.JWT_ISSUER,
    });
    if (
      typeof payload.userId !== "string" ||
      typeof payload.organizationId !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.role !== "string"
    ) {
      return null;
    }
    return {
      userId: payload.userId,
      organizationId: payload.organizationId,
      email: payload.email,
      fullName: typeof payload.fullName === "string" ? payload.fullName : payload.email,
      role: payload.role as SessionPayload["role"],
      preferredUxMode:
        payload.preferredUxMode === "POWER" ? "POWER" : "MODERN",
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}
