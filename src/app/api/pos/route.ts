import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { assertTenantOwnership } from "@/lib/bot/company-guard";
import { d, mulMoney } from "@/lib/decimal";
import { checkoutPosSale, closePosShift, openPosShift } from "@/lib/erp/pos-service";
import {
  parseLoyaltyTiersConfig,
  postLoyaltyPointsEntry,
} from "@/lib/suites/sales-suite-service";

export async function GET() {
  try {
    const session = await requireSession("pos:operate", { readOnly: true });
    const [terminals, shifts, invoices, customers, loyaltyProgram] = await Promise.all([
      prisma.posTerminal.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.posShift.findMany({
        where: { organizationId: session.organizationId },
        include: { terminal: true, cashier: { select: { fullName: true } } },
        orderBy: { openedAt: "desc" },
        take: 25,
      }),
      prisma.posInvoice.findMany({
        where: { organizationId: session.organizationId },
        include: {
          terminal: true,
          lines: true,
          payments: true,
          voucher: { select: { voucherNumber: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.party.findMany({
        where: { organizationId: session.organizationId, partyType: { in: ["CUSTOMER", "BOTH"] } },
        select: { id: true, name: true, phone: true },
        orderBy: { name: "asc" },
        take: 100,
      }),
      prisma.loyaltyProgram.findFirst({
        where: { organizationId: session.organizationId, isActive: true },
        include: {
          accounts: {
            select: { id: true, partyId: true, pointsBalance: true, tierName: true },
          },
        },
      }),
    ]);

    return NextResponse.json({ terminals, shifts, invoices, customers, loyaltyProgram });
  } catch (error) {
    return handleApiError(error, "Failed to load POS data");
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("pos:operate");
    const body = await req.json();

    if (body.kind === "TERMINAL") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        location: z.string().optional(),
        cashAccountId: z.string().min(1),
        bankAccountId: z.string().min(1),
        salesAccountId: z.string().min(1),
        taxAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      await assertTenantOwnership(session.organizationId, {
        accountIds: [
          input.cashAccountId,
          input.bankAccountId,
          input.salesAccountId,
          input.taxAccountId,
        ],
      });
      const terminal = await prisma.posTerminal.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          location: input.location ?? null,
          cashAccountId: input.cashAccountId,
          bankAccountId: input.bankAccountId,
          salesAccountId: input.salesAccountId,
          taxAccountId: input.taxAccountId,
        },
      });
      return NextResponse.json({ terminal }, { status: 201 });
    }

    if (body.kind === "OPEN_SHIFT") {
      const schema = z.object({
        terminalId: z.string().min(1),
        openingFloat: z.string().min(1),
      });
      const input = schema.parse(body);
      const shift = await openPosShift({
        organizationId: session.organizationId,
        terminalId: input.terminalId,
        cashierId: session.userId,
        openingFloat: input.openingFloat,
      });
      return NextResponse.json({ shift }, { status: 201 });
    }

    if (body.kind === "CLOSE_SHIFT") {
      const schema = z.object({
        shiftId: z.string().min(1),
        closingFloat: z.string().min(1),
      });
      const input = schema.parse(body);
      const shift = await closePosShift({
        organizationId: session.organizationId,
        shiftId: input.shiftId,
        closingFloat: input.closingFloat,
        actorId: session.userId,
      });
      return NextResponse.json({ shift });
    }

    if (body.kind === "CHECKOUT") {
      const schema = z.object({
        terminalId: z.string().min(1),
        shiftId: z.string().min(1),
        customerId: z.string().nullable().optional(),
        godownId: z.string().nullable().optional(),
        deductStock: z.boolean().optional(),
        loyaltyRedeemPoints: z.coerce.number().int().min(0).optional(),
        earnLoyalty: z.boolean().optional(),
        lines: z
          .array(
            z.object({
              itemCode: z.string().nullable().optional(),
              hsnSacCode: z.string().nullable().optional(),
              description: z.string().min(1),
              quantity: z.string().min(1),
              unitPrice: z.string().min(1),
              taxRatePct: z.string().default("18"),
            })
          )
          .min(1),
        payments: z
          .array(
            z.object({
              method: z.enum(["CASH", "CARD", "UPI", "WALLET", "BANK_TRANSFER"]),
              amount: z.string().min(1),
              reference: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const invoice = await checkoutPosSale({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });

      // Thrive Loyalty GL Engine hook (Ind AS 115 + CGST Sec 15(3): balanced 2230 / 4000 vouchers)
      let loyaltySummary: {
        earnedPoints: number;
        redeemedPoints: number;
        newBalance: number;
        tierName?: string;
        redeemVoucherNumber?: string | null;
        earnVoucherNumber?: string | null;
        warning?: string;
      } | null = null;
      if (input.customerId && (input.earnLoyalty !== false || (input.loyaltyRedeemPoints ?? 0) > 0)) {
        const [program, ownedCustomer] = await Promise.all([
          prisma.loyaltyProgram.findFirst({
            where: { organizationId: session.organizationId, isActive: true },
          }),
          prisma.party.findFirst({
            where: { id: input.customerId, organizationId: session.organizationId },
            select: { id: true },
          }),
        ]);
        if (program && ownedCustomer) {
          // Race-safe upsert avoids P2002 on concurrent first-time POS loyalty checkouts
          const account = await prisma.loyaltyAccount.upsert({
            where: { programId_partyId: { programId: program.id, partyId: ownedCustomer.id } },
            create: {
              organizationId: session.organizationId,
              programId: program.id,
              partyId: ownedCustomer.id,
              pointsBalance: 0,
              lifetimePoints: 0,
              tierName: "BRONZE",
              referralCode: `THRIVE-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
            },
            update: {},
          });

          let redeemed = 0;
          let redeemedMonetary = d(0);
          let earned = 0;
          let newBalance = account.pointsBalance;
          let tierName = account.tierName;
          let redeemVoucherNumber: string | null = null;
          let earnVoucherNumber: string | null = null;
          const warnings: string[] = [];

          const reqRedeem = input.loyaltyRedeemPoints ?? 0;
          if (reqRedeem > 0) {
            try {
              const redeemRes = await postLoyaltyPointsEntry({
                organizationId: session.organizationId,
                accountId: account.id,
                entryType: "REDEEM",
                points: reqRedeem,
                sourceType: "PosInvoice",
                sourceId: invoice.id,
                notes: `POS Redemption (${invoice.receiptNumber})`,
                actorId: session.userId,
              });
              redeemed = reqRedeem;
              redeemedMonetary = d(redeemRes.monetaryValue);
              newBalance = redeemRes.account.pointsBalance;
              tierName = redeemRes.account.tierName;
              redeemVoucherNumber = redeemRes.voucher?.voucherNumber ?? null;
            } catch (redeemErr) {
              warnings.push(
                redeemErr instanceof Error
                  ? redeemErr.message
                  : `Requested redemption of ${reqRedeem} pts could not be applied.`
              );
            }
          }

          if (input.earnLoyalty !== false) {
            try {
              // Exclude redeemed points value from earnable spend and apply member VIP tier multiplier
              const netEarnableSpend = d(invoice.grandTotal.toString()).minus(redeemedMonetary);
              if (netEarnableSpend.gt(0)) {
                const tiersCfg = parseLoyaltyTiersConfig(program.tiersJson);
                const activeTier = tiersCfg.tiers.find(
                  (t) => t.name.toUpperCase() === tierName.toUpperCase()
                );
                const tierMult = activeTier ? d(activeTier.earnMultiplier || "1") : d(1);
                const rawPts = mulMoney(
                  mulMoney(
                    netEarnableSpend.dividedBy(100),
                    program.earnRatePerCurrency.toString(),
                    4
                  ),
                  tierMult.gt(0) ? tierMult : d(1),
                  2
                );
                const calcPts = Math.max(0, rawPts.floor().toNumber());
                if (calcPts > 0) {
                  const earnRes = await postLoyaltyPointsEntry({
                    organizationId: session.organizationId,
                    accountId: account.id,
                    entryType: "EARN",
                    points: calcPts,
                    sourceType: "PosInvoice",
                    sourceId: invoice.id,
                    notes: `POS Earn (${invoice.receiptNumber})`,
                    actorId: session.userId,
                  });
                  earned = calcPts;
                  newBalance = earnRes.account.pointsBalance;
                  tierName = earnRes.account.tierName;
                  earnVoucherNumber = earnRes.voucher?.voucherNumber ?? null;
                }
              }
            } catch (earnErr) {
              warnings.push(
                earnErr instanceof Error
                  ? earnErr.message
                  : "Loyalty earn points could not be posted after POS checkout."
              );
            }
          }

          const warning = warnings.length > 0 ? warnings.join(" | ") : undefined;
          loyaltySummary = {
            earnedPoints: earned,
            redeemedPoints: redeemed,
            newBalance,
            tierName,
            redeemVoucherNumber,
            earnVoucherNumber,
            ...(warning ? { warning } : {}),
          };
        }
      }

      return NextResponse.json({ invoice, loyaltySummary }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported POS action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "POS operation failed", 400);
  }
}
