import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { d, mulMoney, roundMoney, toMoneyString } from "@/lib/decimal";
import {
  enrollLoyaltyMember,
  parseLoyaltyTiersConfig,
  postLoyaltyPointsEntry,
  upsertLoyaltyProgram,
} from "@/lib/suites/sales-suite-service";

export async function GET() {
  try {
    const session = await requireSession("crm:read", { readOnly: true });
    const [programs, accounts, entries, customers] = await Promise.all([
      prisma.loyaltyProgram.findMany({
        where: { organizationId: session.organizationId },
        include: {
          liabilityAccount: { select: { id: true, code: true, name: true } },
          _count: { select: { accounts: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.loyaltyAccount.findMany({
        where: { organizationId: session.organizationId },
        include: {
          party: { select: { id: true, code: true, name: true, email: true, phone: true } },
          program: { select: { id: true, name: true, redemptionValuePerPoint: true } },
        },
        orderBy: { pointsBalance: "desc" },
        take: 150,
      }),
      prisma.loyaltyLedgerEntry.findMany({
        where: { organizationId: session.organizationId },
        include: {
          account: {
            select: {
              id: true,
              referralCode: true,
              party: { select: { id: true, name: true, code: true } },
            },
          },
          voucher: { select: { id: true, voucherNumber: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.party.findMany({
        where: {
          organizationId: session.organizationId,
          partyType: { in: ["CUSTOMER", "BOTH"] },
          isActive: true,
        },
        select: { id: true, code: true, name: true, email: true },
        orderBy: { name: "asc" },
        take: 150,
      }),
    ]);

    // Compute exact outstanding deferred liability via decimal.js
    let totalOutstandingPoints = 0;
    let totalLiabilityValue = d(0);
    for (const acc of accounts) {
      totalOutstandingPoints += acc.pointsBalance;
      const val = roundMoney(
        mulMoney(acc.pointsBalance, acc.program.redemptionValuePerPoint.toString(), 4),
        2
      );
      totalLiabilityValue = totalLiabilityValue.plus(val);
    }

    let totalBreakageRecognized = d(0);
    let totalRedeemedValue = d(0);
    for (const entry of entries) {
      if (entry.entryType === "EXPIRE_BREAKAGE") {
        totalBreakageRecognized = totalBreakageRecognized.plus(d(entry.monetaryValue.toString()));
      } else if (entry.entryType === "REDEEM") {
        totalRedeemedValue = totalRedeemedValue.plus(d(entry.monetaryValue.toString()));
      }
    }

    return NextResponse.json({
      programs: programs.map((p) => ({
        ...p,
        tiersConfig: parseLoyaltyTiersConfig(p.tiersJson),
      })),
      accounts,
      entries,
      customers,
      summary: {
        totalOutstandingPoints,
        totalLiabilityValue: toMoneyString(totalLiabilityValue),
        totalRedeemedValue: toMoneyString(totalRedeemedValue),
        totalBreakageRecognized: toMoneyString(totalBreakageRecognized),
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load Thrive Loyalty data", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "PROGRAM") {
      const input = z
        .object({
          programId: z.string().optional(),
          name: z.string().min(2),
          earnRatePerCurrency: z.string().min(1),
          redemptionValuePerPoint: z.string().min(1),
          expiryDays: z.coerce.number().int().min(0).default(365),
          referralBonusPoints: z.coerce.number().int().min(0).default(100),
          tiers: z
            .array(
              z.object({
                name: z.string().min(1),
                minLifetimePoints: z.coerce.number().int().min(0),
                earnMultiplier: z.string().default("1.0"),
                perk: z.string().optional(),
              })
            )
            .optional(),
          isActive: z.boolean().optional(),
        })
        .parse(body);

      const program = await upsertLoyaltyProgram({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ program }, { status: 201 });
    }

    if (body.kind === "ENROLL") {
      const input = z
        .object({
          programId: z.string().min(1),
          partyId: z.string().min(1),
          referredByCode: z.string().nullable().optional(),
        })
        .parse(body);
      const result = await enrollLoyaltyMember({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "POINTS_ENTRY") {
      const input = z
        .object({
          accountId: z.string().min(1),
          entryType: z.enum(["EARN", "REDEEM", "EXPIRE_BREAKAGE"]),
          points: z.coerce.number().int().positive(),
          postingDate: z.string().optional(),
          notes: z.string().nullable().optional(),
        })
        .parse(body);

      const result = await postLoyaltyPointsEntry({
        organizationId: session.organizationId,
        ...input,
        sourceType: "THRIVE_LOYALTY",
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported loyalty action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Loyalty operation failed", 400);
  }
}
