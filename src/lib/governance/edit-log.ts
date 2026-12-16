import type { AuditAction, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export interface EditLogInput {
  organizationId: string;
  entityType: string;
  entityId: string;
  action: AuditAction;
  previousJson?: unknown;
  nextJson?: unknown;
  reason?: string;
  actorId?: string | null;
}

function computeJsonDiff(
  prev: Record<string, unknown> | null,
  next: Record<string, unknown> | null
): Record<string, { from: unknown; to: unknown }> {
  if (!prev && !next) return {};
  if (!prev && next) {
    return Object.fromEntries(
      Object.entries(next).map(([k, v]) => [k, { from: null, to: v }])
    );
  }
  if (prev && !next) {
    return Object.fromEntries(
      Object.entries(prev).map(([k, v]) => [k, { from: v, to: null }])
    );
  }
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  const keys = new Set([...Object.keys(prev!), ...Object.keys(next!)]);
  for (const key of keys) {
    const a = prev![key];
    const b = next![key];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      diff[key] = { from: a ?? null, to: b ?? null };
    }
  }
  return diff;
}

/**
 * Permanent MCA-style audit trail writer.
 * Accepts an optional Prisma TransactionClient so audit entries are atomic with domain writes.
 */
export async function recordEditLog(
  input: EditLogInput,
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;

  const lastEntry = await client.editLog.findFirst({
    where: {
      organizationId: input.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
    },
    orderBy: { version: "desc" },
    select: { version: true },
  });

  const nextVersion = (lastEntry?.version ?? 0) + 1;
  const prevObj =
    input.previousJson && typeof input.previousJson === "object"
      ? (input.previousJson as Record<string, unknown>)
      : null;
  const nextObj =
    input.nextJson && typeof input.nextJson === "object"
      ? (input.nextJson as Record<string, unknown>)
      : null;

  const diff = computeJsonDiff(prevObj, nextObj);

  return client.editLog.create({
    data: {
      organizationId: input.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      version: nextVersion,
      previousJson: (input.previousJson ?? undefined) as Prisma.InputJsonValue | undefined,
      nextJson: (input.nextJson ?? undefined) as Prisma.InputJsonValue | undefined,
      diffJson: diff as Prisma.InputJsonValue,
      reason: input.reason ?? null,
      actorId: input.actorId ?? null,
    },
  });
}
