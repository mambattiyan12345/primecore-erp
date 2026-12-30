import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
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
    const session = await requireSession("accounting:read", { readOnly: true });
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
    return handleApiError(error, "Failed to load accounts", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "GROUP") {
      const input = createGroupSchema.parse(body);
      if (input.parentId) {
        const parentGroup = await prisma.accountGroup.findFirst({
          where: { id: input.parentId, organizationId: session.organizationId },
          select: { id: true },
        });
        if (!parentGroup) {
          throw new TenantOwnershipError("Parent Account Group does not belong to the active organization.");
        }
      }
      const group = await prisma.$transaction(async (tx) => {
        const created = await tx.accountGroup.create({
          data: {
            organizationId: session.organizationId,
            code: input.code.trim(),
            name: input.name.trim(),
            nature: input.nature,
            parentId: input.parentId ?? null,
            scheduleIIICode: input.scheduleIIICode ?? null,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "AccountGroup",
            entityId: created.id,
            action: "CREATE",
            nextJson: created,
            reason: `Created Account Group ${created.code} - ${created.name}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ group }, { status: 201 });
    }

    const input = createAccountSchema.parse(body);
    const targetGroup = await prisma.accountGroup.findFirst({
      where: { id: input.groupId, organizationId: session.organizationId },
      select: { id: true },
    });
    if (!targetGroup) {
      throw new TenantOwnershipError("Account Group does not belong to the active organization.");
    }

    const account = await prisma.$transaction(async (tx) => {
      const created = await tx.ledgerAccount.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          groupId: targetGroup.id,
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
    return handleApiError(error, "Failed to create ledger/group", 500);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();
    const input = patchAccountSchema.parse(body);

    if (input.groupId !== undefined) {
      const ownedGroup = await prisma.accountGroup.findFirst({
        where: { id: input.groupId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!ownedGroup) {
        throw new TenantOwnershipError("Target Account Group does not belong to the active organization.");
      }
    }

    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.groupId !== undefined) data.groupId = input.groupId;
    if (input.currencyCode !== undefined) data.currencyCode = input.currencyCode;
    if (input.isBankOrCash !== undefined) data.isBankOrCash = input.isBankOrCash;
    if (input.isControlAccount !== undefined) data.isControlAccount = input.isControlAccount;
    if (input.taxCode !== undefined) data.taxCode = input.taxCode;
    if (input.isActive !== undefined) data.isActive = input.isActive;

    if (Object.keys(data).length === 0) {
      return NextResponse.json(
        { error: "At least one ledger field must be provided for update." },
        { status: 400 }
      );
    }

    if (input.accountIds && input.accountIds.length > 0) {
      const uniqueIds = Array.from(new Set(input.accountIds));
      const ownedCount = await prisma.ledgerAccount.count({
        where: { organizationId: session.organizationId, id: { in: uniqueIds } },
      });
      if (ownedCount !== uniqueIds.length) {
        throw new TenantOwnershipError(
          "One or more ledger account IDs do not belong to the active organization."
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        const res = await tx.ledgerAccount.updateMany({
          where: { organizationId: session.organizationId, id: { in: uniqueIds } },
          data,
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "LedgerAccount",
            entityId: uniqueIds[0],
            action: "UPDATE",
            nextJson: { count: res.count, accountIds: uniqueIds, data },
            reason: `Bulk updated ${res.count} ledger accounts`,
            actorId: session.userId,
          },
          tx
        );
        return res;
      });
      return NextResponse.json({ updatedCount: updated.count });
    }

    if (!input.accountId) {
      return NextResponse.json({ error: "accountId or accountIds is required" }, { status: 400 });
    }

    const existing = await prisma.ledgerAccount.findFirst({
      where: { id: input.accountId, organizationId: session.organizationId },
      select: {
        id: true,
        code: true,
        name: true,
        groupId: true,
        currencyCode: true,
        isBankOrCash: true,
        isControlAccount: true,
        taxCode: true,
        isActive: true,
      },
    });
    if (!existing) {
      throw new TenantOwnershipError("Ledger account not found in the active organization.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const acc = await tx.ledgerAccount.update({
        where: { id: existing.id },
        data,
        include: { group: true },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "LedgerAccount",
          entityId: acc.id,
          action: "UPDATE",
          previousJson: existing,
          nextJson: data,
          reason: `Updated ledger ${acc.code}`,
          actorId: session.userId,
        },
        tx
      );
      return acc;
    });
    return NextResponse.json({ account: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update ledger", 400);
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
    const existing = await prisma.ledgerAccount.findFirst({
      where: { id: accountId, organizationId: session.organizationId },
      select: { id: true, code: true, name: true },
    });
    if (!existing) {
      throw new TenantOwnershipError("Ledger account not found in the active organization.");
    }
    const lineCount = await prisma.voucherLine.count({ where: { accountId: existing.id } });
    if (lineCount > 0) {
      return NextResponse.json(
        { error: "Cannot delete ledger with posted voucher entries; deactivate instead." },
        { status: 400 }
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.ledgerAccount.delete({
        where: { id: existing.id },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "LedgerAccount",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: existing,
          reason: `Deleted unused ledger ${existing.code} - ${existing.name}`,
          actorId: session.userId,
        },
        tx
      );
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete ledger", 400);
  }
}
