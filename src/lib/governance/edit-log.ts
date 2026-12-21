import crypto from "crypto";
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

export interface EditLogIntegrityMeta {
  alg: "SHA-256";
  prevHash: string;
  prevLogId: string | null;
  entryHash: string;
  recordedAt: string;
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

function extractEntryHash(diffJson: unknown): string | null {
  if (!diffJson || typeof diffJson !== "object") return null;
  const meta = (diffJson as Record<string, unknown>)._integrity;
  if (!meta || typeof meta !== "object") return null;
  const hash = (meta as Record<string, unknown>).entryHash;
  return typeof hash === "string" && hash.length === 64 ? hash : null;
}

export function computeEditLogEntryHash(params: {
  prevHash: string;
  organizationId: string;
  entityType: string;
  entityId: string;
  action: string;
  version: number;
  actorId: string | null;
  reason: string | null;
  diff: Record<string, unknown>;
  recordedAt: string;
}): string {
  const canonical = JSON.stringify({
    prevHash: params.prevHash,
    organizationId: params.organizationId,
    entityType: params.entityType,
    entityId: params.entityId,
    action: params.action,
    version: params.version,
    actorId: params.actorId,
    reason: params.reason,
    diff: params.diff,
    recordedAt: params.recordedAt,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

/**
 * Permanent MCA Rule 3(1) tamper-evident audit trail writer.
 * Maintains an append-only SHA-256 hash chain per organization inside `diffJson._integrity`
 * without altering the Prisma schema.
 */
export async function recordEditLog(
  input: EditLogInput,
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;

  const [lastEntityEntry, lastOrgEntry] = await Promise.all([
    client.editLog.findFirst({
      where: {
        organizationId: input.organizationId,
        entityType: input.entityType,
        entityId: input.entityId,
      },
      orderBy: { version: "desc" },
      select: { version: true },
    }),
    client.editLog.findFirst({
      where: { organizationId: input.organizationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, diffJson: true },
    }),
  ]);

  const nextVersion = (lastEntityEntry?.version ?? 0) + 1;
  const prevObj =
    input.previousJson && typeof input.previousJson === "object"
      ? (input.previousJson as Record<string, unknown>)
      : null;
  const nextObj =
    input.nextJson && typeof input.nextJson === "object"
      ? (input.nextJson as Record<string, unknown>)
      : null;

  const fieldDiff = computeJsonDiff(prevObj, nextObj);
  const prevHash = extractEntryHash(lastOrgEntry?.diffJson) ?? "GENESIS";
  const recordedAt = new Date().toISOString();
  const entryHash = computeEditLogEntryHash({
    prevHash,
    organizationId: input.organizationId,
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    version: nextVersion,
    actorId: input.actorId ?? null,
    reason: input.reason ?? null,
    diff: fieldDiff,
    recordedAt,
  });

  const integrity: EditLogIntegrityMeta = {
    alg: "SHA-256",
    prevHash,
    prevLogId: lastOrgEntry?.id ?? null,
    entryHash,
    recordedAt,
  };

  const diffWithChain: Record<string, unknown> = {
    ...fieldDiff,
    _integrity: integrity,
  };

  return client.editLog.create({
    data: {
      organizationId: input.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      version: nextVersion,
      previousJson: (input.previousJson ?? undefined) as Prisma.InputJsonValue | undefined,
      nextJson: (input.nextJson ?? undefined) as Prisma.InputJsonValue | undefined,
      diffJson: diffWithChain as Prisma.InputJsonValue,
      reason: input.reason ?? null,
      actorId: input.actorId ?? null,
    },
  });
}
