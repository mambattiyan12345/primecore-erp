import type { LockScope, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { recordEditLog } from "@/lib/governance/edit-log";

export class RecordLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordLockError";
  }
}

const ENTITY_TO_MODULE_KEY: Record<string, string> = {
  Voucher: "ACCOUNTING",
  LedgerAccount: "ACCOUNTING",
  SalesInvoice: "SALES",
  CreditNote: "SALES",
  CustomerPayment: "SALES",
  VendorBill: "PURCHASES",
  DebitNote: "PURCHASES",
  VendorPayment: "PURCHASES",
  PosInvoice: "POS",
  PayrollRun: "PAYROLL",
  ProductionOrder: "MANUFACTURING",
};

/**
 * Verifies neither the target accounting period, module, nor specific document is locked.
 */
export async function assertNotLocked(
  params: {
    organizationId: string;
    postingDate?: Date;
    entityType?: string;
    entityId?: string;
    moduleKey?: string;
  },
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;

  if (params.postingDate) {
    const lockedPeriod = await client.accountingPeriod.findFirst({
      where: {
        fiscalYear: { organizationId: params.organizationId },
        startDate: { lte: params.postingDate },
        endDate: { gte: params.postingDate },
        status: { in: ["SOFT_LOCKED", "CLOSED"] },
      },
    });
    if (lockedPeriod) {
      throw new RecordLockError(
        `Accounting period "${lockedPeriod.name}" is ${lockedPeriod.status}. Posting or editing is blocked.`
      );
    }

    const activePeriodLock = await client.recordLock.findFirst({
      where: {
        organizationId: params.organizationId,
        scopeType: "PERIOD",
        isActive: true,
        period: {
          fiscalYear: { organizationId: params.organizationId },
          startDate: { lte: params.postingDate },
          endDate: { gte: params.postingDate },
        },
      },
      include: { period: true },
    });
    if (activePeriodLock) {
      throw new RecordLockError(
        `Period lock active (${activePeriodLock.period?.name ?? "Period"}): ${activePeriodLock.reason}`
      );
    }
  }

  const candidateModuleKeys = Array.from(
    new Set(
      [
        params.moduleKey?.trim().toUpperCase(),
        params.entityType ? ENTITY_TO_MODULE_KEY[params.entityType] : undefined,
      ].filter((v): v is string => Boolean(v))
    )
  );
  if (candidateModuleKeys.length > 0) {
    const moduleLock = await client.recordLock.findFirst({
      where: {
        organizationId: params.organizationId,
        scopeType: "MODULE",
        moduleKey: { in: candidateModuleKeys },
        isActive: true,
      },
    });
    if (moduleLock) {
      throw new RecordLockError(
        `Module lock active (${moduleLock.moduleKey}): ${moduleLock.reason}`
      );
    }
  }

  if (params.entityType && params.entityId) {
    const docLock = await client.recordLock.findFirst({
      where: {
        organizationId: params.organizationId,
        scopeType: "DOCUMENT",
        entityType: params.entityType,
        entityId: params.entityId,
        isActive: true,
      },
    });
    if (docLock) {
      throw new RecordLockError(
        `Document ${params.entityType} (${params.entityId}) is locked: ${docLock.reason}`
      );
    }
  }
}

export async function createRecordLock(params: {
  organizationId: string;
  scopeType: LockScope;
  entityType?: string;
  entityId?: string;
  periodId?: string;
  moduleKey?: string;
  reason: string;
  lockedById: string;
}) {
  return prisma.$transaction(async (tx) => {
    let verifiedPeriodId: string | null = null;
    if (params.scopeType === "PERIOD") {
      if (!params.periodId) {
        throw new Error("periodId is required for a PERIOD record lock.");
      }
      const period = await tx.accountingPeriod.findFirst({
        where: {
          id: params.periodId,
          fiscalYear: { organizationId: params.organizationId },
        },
        select: { id: true },
      });
      if (!period) {
        throw new Error("Accounting period not found in active organization.");
      }
      verifiedPeriodId = period.id;
    }

    const normalizedModuleKey =
      params.scopeType === "MODULE"
        ? params.moduleKey?.trim().toUpperCase() || null
        : params.moduleKey ?? null;
    if (params.scopeType === "MODULE" && !normalizedModuleKey) {
      throw new Error("moduleKey is required for a MODULE record lock.");
    }

    const lock = await tx.recordLock.create({
      data: {
        organizationId: params.organizationId,
        scopeType: params.scopeType,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
        periodId: verifiedPeriodId,
        moduleKey: normalizedModuleKey,
        reason: params.reason,
        lockedById: params.lockedById,
        isActive: true,
      },
    });

    if (params.scopeType === "PERIOD" && verifiedPeriodId) {
      await tx.accountingPeriod.update({
        where: { id: verifiedPeriodId },
        data: { status: "CLOSED" },
      });
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: params.entityType ?? "RecordLock",
        entityId: params.entityId ?? lock.id,
        action: "LOCK",
        nextJson: lock,
        reason: params.reason,
        actorId: params.lockedById,
      },
      tx
    );

    return lock;
  });
}

export async function releaseRecordLock(params: {
  organizationId: string;
  lockId: string;
  actorId: string;
  reason: string;
}) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.recordLock.findFirst({
      where: { id: params.lockId, organizationId: params.organizationId },
    });
    if (!existing) {
      throw new Error("Record lock not found");
    }

    const updated = await tx.recordLock.update({
      where: { id: existing.id },
      data: { isActive: false },
    });

    if (existing.scopeType === "PERIOD" && existing.periodId) {
      const ownedPeriod = await tx.accountingPeriod.findFirst({
        where: {
          id: existing.periodId,
          fiscalYear: { organizationId: params.organizationId },
        },
        select: { id: true },
      });
      if (ownedPeriod) {
        await tx.accountingPeriod.update({
          where: { id: ownedPeriod.id },
          data: { status: "OPEN" },
        });
      }
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: existing.entityType ?? "RecordLock",
        entityId: existing.entityId ?? existing.id,
        action: "UNLOCK",
        previousJson: existing,
        nextJson: updated,
        reason: params.reason,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}
