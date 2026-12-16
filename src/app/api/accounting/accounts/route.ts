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
    return NextResponse.json({ error: "Failed to create ledger account" }, { status: 500 });
  }
}
