import { z } from "zod";
import type { Prisma, VoucherType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, isEqualMoney, mulMoney, round4, roundRate, sumMoney, toDbDecimal } from "@/lib/decimal";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { evaluateAndTriggerApproval } from "@/lib/governance/approval-engine";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import type { CreateVoucherInput } from "@/types/accounting";

export const voucherLineSchema = z
  .object({
    accountId: z.string().min(1),
    costCentreId: z.string().nullable().optional(),
    partyRef: z.string().nullable().optional(),
    debitAmount: z.string().refine((v) => d(v).gte(0), "Debit must be >= 0"),
    creditAmount: z.string().refine((v) => d(v).gte(0), "Credit must be >= 0"),
    taxComponent: z.string().nullable().optional(),
    narration: z.string().nullable().optional(),
  })
  .refine(
    (line) => {
      const dr = d(line.debitAmount);
      const cr = d(line.creditAmount);
      return (dr.gt(0) && cr.isZero()) || (cr.gt(0) && dr.isZero());
    },
    { message: "Each voucher line must have either a positive debit or a positive credit (not both or zero)" }
  );

export const createVoucherSchema = z
  .object({
    organizationId: z.string().min(1),
    voucherType: z.enum([
      "JOURNAL",
      "CONTRA",
      "PAYMENT",
      "RECEIPT",
      "SALES",
      "PURCHASE",
      "DEBIT_NOTE",
      "CREDIT_NOTE",
      "POS",
      "MANUFACTURING",
      "PAYROLL",
      "DEPRECIATION",
      "FOREX_REVAL",
      "DEF_REV",
    ]),
    entryMode: z
      .enum(["STANDARD", "OPTIONAL", "MEMORANDUM", "REVERSING", "POST_DATED"])
      .default("STANDARD"),
    postingDate: z.string().min(1),
    referenceNumber: z.string().nullable().optional(),
    currencyCode: z.string().min(3).max(5).default("INR"),
    exchangeRate: z.string().refine((v) => d(v).gt(0), "Exchange rate must be > 0").default("1"),
    narration: z.string().nullable().optional(),
    postImmediately: z.boolean().default(true),
    sourceEntityType: z.string().nullable().optional(),
    sourceEntityId: z.string().nullable().optional(),
    taxSnapshotJson: z.unknown().optional(),
    lines: z.array(voucherLineSchema).min(2, "At least two lines are required for double-entry"),
  })
  .superRefine((data, ctx) => {
    const rate = roundRate(data.exchangeRate);
    const baseDebits = data.lines.map((l) => mulMoney(l.debitAmount, rate, 4));
    const baseCredits = data.lines.map((l) => mulMoney(l.creditAmount, rate, 4));
    const sumDr = round4(sumMoney(baseDebits));
    const sumCr = round4(sumMoney(baseCredits));

    if (!isEqualMoney(sumDr, sumCr) || sumDr.lte(0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unbalanced voucher: SUM(baseDebits)=${sumDr.toFixed(4)} !== SUM(baseCredits)=${sumCr.toFixed(4)}`,
        path: ["lines"],
      });
    }
  });

const VOUCHER_PREFIX: Record<VoucherType, string> = {
  JOURNAL: "JV",
  CONTRA: "CV",
  PAYMENT: "PV",
  RECEIPT: "RV",
  SALES: "SV",
  PURCHASE: "PUV",
  DEBIT_NOTE: "DN",
  CREDIT_NOTE: "CN",
  POS: "POS",
  MANUFACTURING: "MFG",
  PAYROLL: "PAY",
  DEPRECIATION: "DEP",
  FOREX_REVAL: "FXR",
  DEF_REV: "DFR",
};

export async function generateNextVoucherNumber(
  organizationId: string,
  voucherType: VoucherType,
  tx: Prisma.TransactionClient
): Promise<string> {
  const prefix = VOUCHER_PREFIX[voucherType];
  const series = await tx.numberingSeries.upsert({
    where: {
      organizationId_documentType_prefix: {
        organizationId,
        documentType: `VOUCHER_${voucherType}`,
        prefix,
      },
    },
    create: {
      organizationId,
      documentType: `VOUCHER_${voucherType}`,
      prefix,
      nextNumber: 2,
      padding: 5,
    },
    update: {
      nextNumber: { increment: 1 },
    },
  });

  const numToUse = series.nextNumber - 1;
  return `${prefix}-${String(numToUse).padStart(series.padding, "0")}`;
}

/**
 * Unified Multi-Currency Double-Entry Voucher Engine.
 * Enforces:
 * 1) Zod structural + balanced invariant
 * 2) Period & document lock validation
 * 3) Atomic Prisma $transaction with SUM(baseDebits) === SUM(baseCredits)
 * 4) Multi-step approval workflow evaluation (if configured)
 * 5) Permanent MCA-style EditLog entry
 */
export async function createAndPostVoucher(
  rawInput: CreateVoucherInput,
  actorId: string,
  externalTx?: Prisma.TransactionClient
) {
  const parsed = createVoucherSchema.parse(rawInput);
  const postingDate = new Date(parsed.postingDate);
  const rate = roundRate(parsed.exchangeRate);

  const computedLines = parsed.lines.map((line, index) => {
    const debitAmount = round4(line.debitAmount);
    const creditAmount = round4(line.creditAmount);
    const baseDebit = mulMoney(debitAmount, rate, 4);
    const baseCredit = mulMoney(creditAmount, rate, 4);
    return {
      lineOrder: index + 1,
      accountId: line.accountId,
      costCentreId: line.costCentreId ?? null,
      partyRef: line.partyRef ?? null,
      debitAmount: toDbDecimal(debitAmount),
      creditAmount: toDbDecimal(creditAmount),
      baseDebit: toDbDecimal(baseDebit),
      baseCredit: toDbDecimal(baseCredit),
      taxComponent: line.taxComponent ?? null,
      narration: line.narration ?? null,
    };
  });

  const totalBaseDebit = round4(sumMoney(computedLines.map((l) => l.baseDebit)));
  const totalBaseCredit = round4(sumMoney(computedLines.map((l) => l.baseCredit)));

  if (!isEqualMoney(totalBaseDebit, totalBaseCredit)) {
    throw new Error(
      `Double-entry invariant violated: SUM(baseDebits) ${totalBaseDebit.toFixed(4)} !== SUM(baseCredits) ${totalBaseCredit.toFixed(4)}`
    );
  }

  const runInTx = async (tx: Prisma.TransactionClient) => {
    await assertNotLocked(
      {
        organizationId: parsed.organizationId,
        postingDate,
      },
      tx
    );

    const uniqueAccountIds = Array.from(new Set(computedLines.map((l) => l.accountId)));
    const ownedAccounts = await tx.ledgerAccount.findMany({
      where: {
        id: { in: uniqueAccountIds },
        organizationId: parsed.organizationId,
      },
      select: { id: true },
    });
    if (ownedAccounts.length !== uniqueAccountIds.length) {
      throw new TenantOwnershipError(
        "One or more voucher ledger accounts do not belong to the active organization."
      );
    }

    const uniqueCostCentreIds = Array.from(
      new Set(computedLines.map((l) => l.costCentreId).filter((id): id is string => Boolean(id)))
    );
    if (uniqueCostCentreIds.length > 0) {
      const ownedCostCentres = await tx.costCentre.findMany({
        where: {
          id: { in: uniqueCostCentreIds },
          organizationId: parsed.organizationId,
        },
        select: { id: true },
      });
      if (ownedCostCentres.length !== uniqueCostCentreIds.length) {
        throw new TenantOwnershipError(
          "One or more voucher cost centres do not belong to the active organization."
        );
      }
    }

    const org = await tx.organization.findUniqueOrThrow({
      where: { id: parsed.organizationId },
      select: { activeTaxRegime: true },
    });

    const voucherNumber = await generateNextVoucherNumber(
      parsed.organizationId,
      parsed.voucherType,
      tx
    );

    const isProvisional =
      parsed.entryMode === "OPTIONAL" ||
      parsed.entryMode === "MEMORANDUM" ||
      parsed.entryMode === "POST_DATED";
    const shouldPost = parsed.postImmediately && !isProvisional;

    const voucher = await tx.voucher.create({
      data: {
        organizationId: parsed.organizationId,
        voucherNumber,
        voucherType: parsed.voucherType,
        entryMode: parsed.entryMode,
        postingDate,
        referenceNumber: parsed.referenceNumber ?? null,
        status: shouldPost ? "POSTED" : "DRAFT",
        sourceEntityType: parsed.sourceEntityType ?? null,
        sourceEntityId: parsed.sourceEntityId ?? null,
        currencyCode: parsed.currencyCode,
        exchangeRate: toDbDecimal(rate, 8),
        totalBaseDebit: toDbDecimal(totalBaseDebit),
        totalBaseCredit: toDbDecimal(totalBaseCredit),
        taxRegime: org.activeTaxRegime,
        taxSnapshotJson: (parsed.taxSnapshotJson ?? undefined) as
          | Prisma.InputJsonValue
          | undefined,
        narration: parsed.narration ?? null,
        createdById: actorId,
        postedById: shouldPost ? actorId : null,
        postedAt: shouldPost ? new Date() : null,
        lines: {
          create: computedLines,
        },
      },
      include: {
        lines: {
          include: {
            account: { select: { id: true, code: true, name: true } },
            costCentre: { select: { id: true, code: true, name: true } },
          },
          orderBy: { lineOrder: "asc" },
        },
      },
    });

    let approvalRequest = null;
    if (shouldPost) {
      approvalRequest = await evaluateAndTriggerApproval(
        {
          organizationId: parsed.organizationId,
          entityType: "Voucher",
          entityId: voucher.id,
          amount: totalBaseDebit.toFixed(4),
          requestedById: actorId,
        },
        tx
      );

      if (approvalRequest) {
        await tx.voucher.update({
          where: { id: voucher.id },
          data: {
            status: "PENDING_APPROVAL",
            postedById: null,
            postedAt: null,
          },
        });
      }
    }

    await recordEditLog(
      {
        organizationId: parsed.organizationId,
        entityType: "Voucher",
        entityId: voucher.id,
        action: shouldPost && !approvalRequest ? "POST" : "CREATE",
        nextJson: voucher,
        reason: parsed.narration ?? `Created ${parsed.voucherType} voucher ${voucherNumber}`,
        actorId,
      },
      tx
    );

    return {
      voucher: approvalRequest
        ? { ...voucher, status: "PENDING_APPROVAL" as const }
        : voucher,
      approvalRequest,
    };
  };

  if (externalTx) {
    return runInTx(externalTx);
  }
  return prisma.$transaction(runInTx, { maxWait: 10000, timeout: 30000 });
}
