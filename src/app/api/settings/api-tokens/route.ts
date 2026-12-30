import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertActiveOrganizationForMutation, AuthError, requireSession } from "@/lib/auth/session";
import { recordEditLog } from "@/lib/governance/edit-log";
import { generateRawApiToken, VALID_API_TOKEN_SCOPES } from "@/lib/bot/api-token";

const createTokenSchema = z.object({
  name: z.string().min(2).max(80),
  scopes: z.array(z.enum(VALID_API_TOKEN_SCOPES)).min(1),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export async function GET() {
  try {
    const session = await requireSession("org:manage");
    const tokens = await prisma.apiToken.findMany({
      where: { organizationId: session.organizationId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        scopesJson: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
        user: { select: { fullName: true, email: true } },
      },
    });

    return NextResponse.json({ tokens });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to list API tokens" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("org:manage");
    assertActiveOrganizationForMutation(session.organizationStatus, "API token issuance");
    const body = await req.json();
    const input = createTokenSchema.parse(body);

    const { rawToken, prefix, hash } = generateRawApiToken();
    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const created = await prisma.apiToken.create({
      data: {
        organizationId: session.organizationId,
        userId: session.userId,
        name: input.name,
        tokenPrefix: prefix,
        tokenHash: hash,
        scopesJson: input.scopes as Prisma.InputJsonValue,
        expiresAt,
      },
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        scopesJson: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    await recordEditLog({
      organizationId: session.organizationId,
      entityType: "ApiToken",
      entityId: created.id,
      action: "CREATE",
      nextJson: { name: created.name, tokenPrefix: created.tokenPrefix, scopes: input.scopes },
      reason: `Issued scoped MCP API token "${created.name}"`,
      actorId: session.userId,
    });

    // Raw token is returned ONCE on creation and never stored in plaintext
    return NextResponse.json({ token: created, rawToken }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create API token" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("org:manage");
    assertActiveOrganizationForMutation(session.organizationStatus, "API token revocation");
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Token id is required" }, { status: 400 });
    }

    const existing = await prisma.apiToken.findFirst({
      where: { id, organizationId: session.organizationId },
    });
    if (!existing) {
      return NextResponse.json({ error: "API token not found" }, { status: 404 });
    }

    await prisma.apiToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });

    await recordEditLog({
      organizationId: session.organizationId,
      entityType: "ApiToken",
      entityId: existing.id,
      action: "CANCEL",
      nextJson: { revokedAt: new Date().toISOString() },
      reason: `Revoked MCP API token "${existing.name}"`,
      actorId: session.userId,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to revoke API token" }, { status: 500 });
  }
}
