import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";

const createAccountSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(120),
  groupId: z.string().min(1),
  currencyCode: z.string().min(3).max(5).default("INR"),
  isBankOrCash: z.boolean().default(false),
  isControlAccount: z.boolean().default(false),
  taxCode: z.string().nullable().optional(),
  openingBalance: z.string().refine((v) => d(v).gte(0), "Opening balance >= 0").default("0"),
  openingSide: z.enum(["DR", "CR"]).default("DR"),
});

const createGroupSchema = z.object({
  kind: z.literal("GROUP"),
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(120),
  nature: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]),
  parentId: z.string().nullable().optional(),
  scheduleIIICode: z.string().nullable().optional(),
});

const patchAccountSchema = z.object({
  accountId: z.string().min(1).optional(),
  accountIds: z.array(z.string()).optional(),
  name: z.string().min(2).max(120).optional(),
  groupId: z.string().optional(),
  currencyCode: z.string().min(3).max(5).optional(),
  isBankOrCash: z.boolean().optional(),
  isControlAccount: z.boolean().optional(),
  taxCode: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [groups, accounts] = await Promise.all([
      prisma.accountGroup.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.ledgerAccount.findMany({
        where: { organizationId: session.organizationId },
        include: { group: true },
        orderBy: { code: "asc" },
      }),
    ]);

    return NextResponse.json({ groups, accounts });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load accounts" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "GROUP") {
      const input = createGroupSchema.parse(body);
      const group = await prisma.accountGroup.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          nature: input.nature,
          parentId: input.parentId ?? null,
          scheduleIIICode: input.scheduleIIICode ?? null,
        },
      });
      await recordEditLog({
        organizationId: session.organizationId,
        entityType: "AccountGroup",
        entityId: group.id,
        action: "CREATE",
        nextJson: group,
        reason: `Created Account Group ${group.code} - ${group.name}`,
        actorId: session.userId,
      });
      return NextResponse.json({ group }, { status: 201 });
    }

    const input = createAccountSchema.parse(body);
    const account = await prisma.$transaction(async (tx) => {
      const created = await tx.ledgerAccount.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          groupId: input.groupId,
          currencyCode: input.currencyCode,
          isBankOrCash: input.isBankOrCash,
          isControlAccount: input.isControlAccount,
          taxCode: input.taxCode ?? null,
          openingBalance: toDbDecimal(input.openingBalance),
          openingSide: input.openingSide,
        },
        include: { group: true },
      });

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "LedgerAccount",
          entityId: created.id,
          action: "CREATE",
          nextJson: created,
          reason: `Created ledger ${created.code} - ${created.name}`,
          actorId: session.userId,
        },
        tx
      );

      return created;
    });

    return NextResponse.json({ account }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create ledger/group" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();
    const input = patchAccountSchema.parse(body);

    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.groupId !== undefined) data.groupId = input.groupId;
    if (input.currencyCode !== undefined) data.currencyCode = input.currencyCode;
    if (input.isBankOrCash !== undefined) data.isBankOrCash = input.isBankOrCash;
    if (input.isControlAccount !== undefined) data.isControlAccount = input.isControlAccount;
    if (input.taxCode !== undefined) data.taxCode = input.taxCode;
    if (input.isActive !== undefined) data.isActive = input.isActive;

    if (input.accountIds && input.accountIds.length > 0) {
      const updated = await prisma.ledgerAccount.updateMany({
        where: { organizationId: session.organizationId, id: { in: input.accountIds } },
        data,
      });
      await recordEditLog({
        organizationId: session.organizationId,
        entityType: "LedgerAccount",
        entityId: input.accountIds[0],
        action: "UPDATE",
        nextJson: { count: updated.count, data },
        reason: `Bulk updated ${updated.count} ledger accounts`,
        actorId: session.userId,
      });
      return NextResponse.json({ updatedCount: updated.count });
    }

    if (!input.accountId) {
      return NextResponse.json({ error: "accountId or accountIds is required" }, { status: 400 });
    }

    const updated = await prisma.ledgerAccount.update({
      where: { id: input.accountId, organizationId: session.organizationId },
      data,
      include: { group: true },
    });
    await recordEditLog({
      organizationId: session.organizationId,
      entityType: "LedgerAccount",
      entityId: updated.id,
      action: "UPDATE",
      nextJson: data,
      reason: `Updated ledger ${updated.code}`,
      actorId: session.userId,
    });
    return NextResponse.json({ account: updated });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update ledger" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const { searchParams } = new URL(req.url);
    const accountId = searchParams.get("accountId");
    if (!accountId) {
      return NextResponse.json({ error: "accountId is required" }, { status: 400 });
    }
    const lineCount = await prisma.voucherLine.count({ where: { accountId } });
    if (lineCount > 0) {
      return NextResponse.json(
        { error: "Cannot delete ledger with posted voucher entries; deactivate instead." },
        { status: 400 }
      );
    }
    await prisma.ledgerAccount.delete({
      where: { id: accountId, organizationId: session.organizationId },
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to delete ledger" }, { status: 400 });
  }
}
