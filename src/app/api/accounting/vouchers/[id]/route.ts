import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { assertNotLocked, RecordLockError } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { createAndPostVoucher, voucherLineSchema } from "@/lib/accounting/voucher-engine";
import { d, isEqualMoney, mulMoney, round4, roundRate, sumMoney, toDbDecimal } from "@/lib/decimal";

const patchVoucherSchema = z.object({
  action: z.enum(["ALTER", "POST", "CANCEL"]).default("ALTER"),
  postingDate: z.string().optional(),
  narration: z.string().nullable().optional(),
  entryMode: z
    .enum(["STANDARD", "OPTIONAL", "MEMORANDUM", "REVERSING", "POST_DATED"])
    .optional(),
  reason: z.string().optional(),
  lines: z.array(voucherLineSchema).min(2).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession("accounting:read");
    const { id } = await context.params;
    const voucher = await prisma.voucher.findFirst({
      where: { id, organizationId: session.organizationId },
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
    if (!voucher) {
      return NextResponse.json({ error: "Voucher not found" }, { status: 404 });
    }
    const editLogs = await prisma.editLog.findMany({
      where: {
        organizationId: session.organizationId,
        entityType: "Voucher",
        entityId: id,
      },
      include: { actor: { select: { fullName: true, role: true } } },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ voucher, editLogs });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load voucher" }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession("accounting:post");
    const { id } = await context.params;
    const body = await req.json();
    const input = patchVoucherSchema.parse(body);

    const updated = await prisma.$transaction(async (tx) => {
      const [existing, org] = await Promise.all([
        tx.voucher.findFirst({
          where: { id, organizationId: session.organizationId },
          include: { lines: { orderBy: { lineOrder: "asc" } } },
        }),
        tx.organization.findUnique({
          where: { id: session.organizationId },
          select: { enableEditLogLocked: true },
        }),
      ]);
      if (!existing) throw new Error("Voucher not found");
      if (existing.isLocked) throw new RecordLockError("Voucher is permanently locked");
      if (existing.status === "CANCELLED") {
        throw new RecordLockError("Cancelled vouchers are immutable and cannot be altered or posted.");
      }

      if (
        input.action === "ALTER" &&
        existing.status === "POSTED" &&
        (org?.enableEditLogLocked ?? true)
      ) {
        throw new RecordLockError(
          "MCA Rule 3(1) Edit Log Lock: POSTED vouchers cannot be directly altered. Post a reversal voucher or credit/debit note instead."
        );
      }

      const effectiveDate = input.postingDate ? new Date(input.postingDate) : existing.postingDate;
      // Enforce locks on BOTH the original posting date AND the target posting date
      await assertNotLocked(
        {
          organizationId: session.organizationId,
          postingDate: existing.postingDate,
          entityType: "Voucher",
          entityId: id,
          moduleKey: "ACCOUNTING",
        },
        tx
      );
      if (effectiveDate.getTime() !== existing.postingDate.getTime()) {
        await assertNotLocked(
          {
            organizationId: session.organizationId,
            postingDate: effectiveDate,
            entityType: "Voucher",
            entityId: id,
            moduleKey: "ACCOUNTING",
          },
          tx
        );
      }

      const serializeLines = (
        rows: Array<{
          lineOrder: number;
          accountId: string;
          costCentreId: string | null;
          partyRef: string | null;
          debitAmount: { toString(): string };
          creditAmount: { toString(): string };
          baseDebit: { toString(): string };
          baseCredit: { toString(): string };
          taxComponent: string | null;
          narration: string | null;
        }>
      ) =>
        rows.map((l) => ({
          lineOrder: l.lineOrder,
          accountId: l.accountId,
          costCentreId: l.costCentreId,
          partyRef: l.partyRef,
          debitAmount: l.debitAmount.toString(),
          creditAmount: l.creditAmount.toString(),
          baseDebit: l.baseDebit.toString(),
          baseCredit: l.baseCredit.toString(),
          taxComponent: l.taxComponent,
          narration: l.narration,
        }));

      const previousSnapshot = {
        postingDate: existing.postingDate.toISOString(),
        status: existing.status,
        entryMode: existing.entryMode,
        narration: existing.narration,
        totalBaseDebit: existing.totalBaseDebit.toString(),
        totalBaseCredit: existing.totalBaseCredit.toString(),
        lines: serializeLines(existing.lines),
      };

      if (input.action === "CANCEL") {
        const cancelled = await tx.voucher.update({
          where: { id },
          data: { status: "CANCELLED", narration: input.narration ?? existing.narration },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "Voucher",
            entityId: id,
            action: "CANCEL",
            previousJson: previousSnapshot,
            nextJson: {
              ...previousSnapshot,
              status: "CANCELLED",
              narration: cancelled.narration,
            },
            reason: input.reason ?? "Cancelled voucher (Alt+X)",
            actorId: session.userId,
          },
          tx
        );
        return cancelled;
      }

      if (input.lines) {
        // Verify every referenced ledger account & cost centre belongs to this organization
        const uniqueAccountIds = Array.from(new Set(input.lines.map((l) => l.accountId)));
        const ownedAccountCount = await tx.ledgerAccount.count({
          where: { organizationId: session.organizationId, id: { in: uniqueAccountIds } },
        });
        if (ownedAccountCount !== uniqueAccountIds.length) {
          throw new Error("One or more Ledger Account IDs do not belong to the active organization.");
        }

        const uniqueCostCentreIds = Array.from(
          new Set(input.lines.map((l) => l.costCentreId).filter((v): v is string => Boolean(v)))
        );
        if (uniqueCostCentreIds.length > 0) {
          const ownedCcCount = await tx.costCentre.count({
            where: { organizationId: session.organizationId, id: { in: uniqueCostCentreIds } },
          });
          if (ownedCcCount !== uniqueCostCentreIds.length) {
            throw new Error("One or more Cost Centre IDs do not belong to the active organization.");
          }
        }

        const rate = roundRate(existing.exchangeRate.toString());
        const computedLines = input.lines.map((line, index) => {
          const debitAmount = round4(line.debitAmount);
          const creditAmount = round4(line.creditAmount);
          return {
            voucherId: id,
            lineOrder: index + 1,
            accountId: line.accountId,
            costCentreId: line.costCentreId ?? null,
            partyRef: line.partyRef ?? null,
            debitAmount: toDbDecimal(debitAmount),
            creditAmount: toDbDecimal(creditAmount),
            baseDebit: toDbDecimal(mulMoney(debitAmount, rate, 4)),
            baseCredit: toDbDecimal(mulMoney(creditAmount, rate, 4)),
            taxComponent: line.taxComponent ?? null,
            narration: line.narration ?? null,
          };
        });
        const totalDr = round4(sumMoney(computedLines.map((l) => l.baseDebit)));
        const totalCr = round4(sumMoney(computedLines.map((l) => l.baseCredit)));
        if (!isEqualMoney(totalDr, totalCr) || totalDr.lte(0)) {
          throw new Error("Altered voucher lines must remain balanced");
        }
        await tx.voucherLine.deleteMany({ where: { voucherId: id } });
        await tx.voucherLine.createMany({ data: computedLines });
        await tx.voucher.update({
          where: { id },
          data: {
            totalBaseDebit: toDbDecimal(totalDr),
            totalBaseCredit: toDbDecimal(totalCr),
          },
        });
      }

      const nextStatus = input.action === "POST" ? "POSTED" : existing.status;
      const voucher = await tx.voucher.update({
        where: { id },
        data: {
          postingDate: effectiveDate,
          narration: input.narration !== undefined ? input.narration : existing.narration,
          entryMode: input.entryMode ?? existing.entryMode,
          status: nextStatus,
          ...(input.action === "POST" ? { postedById: session.userId, postedAt: new Date() } : {}),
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

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "Voucher",
          entityId: id,
          action: input.action === "POST" ? "POST" : "UPDATE",
          previousJson: previousSnapshot,
          nextJson: {
            postingDate: voucher.postingDate.toISOString(),
            status: voucher.status,
            entryMode: voucher.entryMode,
            narration: voucher.narration,
            totalBaseDebit: voucher.totalBaseDebit.toString(),
            totalBaseCredit: voucher.totalBaseCredit.toString(),
            lines: serializeLines(voucher.lines),
          },
          reason: input.reason ?? (input.action === "POST" ? "Posted draft/optional voucher" : "Altered voucher"),
          actorId: session.userId,
        },
        tx
      );

      return voucher;
    });

    return NextResponse.json({ voucher: updated });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof RecordLockError) {
      return NextResponse.json({ error: error.message }, { status: 423 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Voucher update failed" },
      { status: 400 }
    );
  }
}

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession("accounting:post");
    const { id } = await context.params;
    const source = await prisma.voucher.findFirst({
      where: { id, organizationId: session.organizationId },
      include: { lines: { orderBy: { lineOrder: "asc" } } },
    });
    if (!source) {
      return NextResponse.json({ error: "Voucher not found" }, { status: 404 });
    }
    const duplicated = await createAndPostVoucher(
      {
        organizationId: session.organizationId,
        voucherType: source.voucherType,
        entryMode: source.entryMode,
        postingDate: new Date().toISOString().slice(0, 10),
        currencyCode: source.currencyCode,
        exchangeRate: source.exchangeRate.toString(),
        narration: `Duplicate of ${source.voucherNumber}: ${source.narration ?? ""}`.trim(),
        postImmediately: true,
        lines: source.lines.map((l) => ({
          accountId: l.accountId,
          costCentreId: l.costCentreId,
          partyRef: l.partyRef,
          debitAmount: l.debitAmount.toString(),
          creditAmount: l.creditAmount.toString(),
          taxComponent: l.taxComponent,
          narration: l.narration,
        })),
      },
      session.userId
    );
    return NextResponse.json(duplicated, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to duplicate voucher" },
      { status: 400 }
    );
  }
}
