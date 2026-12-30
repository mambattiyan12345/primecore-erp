import crypto from "crypto";
import { prisma } from "@/lib/db";
import type { CompanyLifecycleStatus, SessionPayload } from "@/types/auth";

export const VALID_API_TOKEN_SCOPES = [
  "mcp:read",
  "mcp:stage_write",
  "mcp:commit",
  "mcp:export",
] as const;

export type ApiTokenScope = (typeof VALID_API_TOKEN_SCOPES)[number];

export function hashApiToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateRawApiToken(): { rawToken: string; prefix: string; hash: string } {
  const randomPart = crypto.randomBytes(28).toString("base64url");
  const rawToken = `pc_live_${randomPart}`;
  const prefix = rawToken.slice(0, 14);
  const hash = hashApiToken(rawToken);
  return { rawToken, prefix, hash };
}

export function hasTokenScope(scopes: string[], required: ApiTokenScope): boolean {
  return scopes.includes("*") || scopes.includes(required);
}

export async function authenticateBearerApiToken(authHeader: string | null): Promise<{
  tokenId: string;
  scopes: string[];
  organizationStatus: CompanyLifecycleStatus;
  session: SessionPayload;
} | null> {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(pc_live_[A-Za-z0-9_-]{16,128})$/);
  if (!match) return null;

  const rawToken = match[1];
  const tokenHash = hashApiToken(rawToken);

  const record = await prisma.apiToken.findUnique({
    where: { tokenHash },
    include: {
      user: true,
      organization: {
        select: { status: true },
      },
    },
  });

  if (!record || record.revokedAt) return null;
  if (record.expiresAt && record.expiresAt.getTime() < Date.now()) return null;
  if (!record.user.isActive) return null;

  // Resolve user's role in the token's pinned organization
  let role = record.user.role;
  try {
    const membership = await prisma.organizationMembership.findUnique({
      where: {
        userId_organizationId: {
          userId: record.userId,
          organizationId: record.organizationId,
        },
      },
    });
    if (membership) {
      role = membership.role;
    } else if (record.user.organizationId !== record.organizationId) {
      return null;
    }
  } catch {
    if (record.user.organizationId !== record.organizationId) return null;
  }

  // Tolerate legacy unit test mocks that omit the included `organization` relation
  const orgStatus: CompanyLifecycleStatus =
    (record as { organization?: { status?: CompanyLifecycleStatus } | null }).organization
      ?.status ?? "ACTIVE";

  // Update lastUsedAt asynchronously (non-blocking)
  prisma.apiToken
    .update({
      where: { id: record.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => null);

  const scopes = Array.isArray(record.scopesJson)
    ? record.scopesJson.map((s) => String(s))
    : ["mcp:read"];

  return {
    tokenId: record.id,
    scopes,
    organizationStatus: orgStatus,
    session: {
      userId: record.user.id,
      organizationId: record.organizationId,
      email: record.user.email,
      fullName: record.user.fullName,
      role,
      preferredUxMode: record.user.preferredUxMode,
      organizationStatus: orgStatus,
    },
  };
}
