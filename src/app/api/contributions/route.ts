import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";

export async function GET() {
  try {
    const session = await requireSession("sales:read");
    const [funds, donors, donations] = await Promise.all([
      prisma.contributionFund.findMany({ where: { organizationId: session.organizationId }, orderBy: { code: "asc" } }),
      prisma.donor.findMany({ where: { organizationId: session.organizationId }, orderBy: { createdAt: "desc" } }),
      prisma.donation.findMany({
        where: { organizationId: session.organizationId },
        include: { fund: true, donor: true },
        orderBy: { donationDate: "desc" },
        take: 60,
      }),
    ]);
    return NextResponse.json({ funds, donors, donations });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load contributions" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();

    if (body.kind === "FUND") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        targetAmount: z.string().default("100000"),
        isRestricted: z.boolean().default(false),
      });
      const input = schema.parse(body);
      const fund = await prisma.contributionFund.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          targetAmount: toDbDecimal(input.targetAmount),
          isRestricted: input.isRestricted,
        },
      });
      return NextResponse.json({ fund }, { status: 201 });
    }

    if (body.kind === "DONOR") {
      const schema = z.object({
        name: z.string().min(2),
        email: z.string().email().optional().or(z.literal("")),
        panOrTaxId: z.string().optional(),
        donorType: z.enum(["INDIVIDUAL", "CORPORATE", "FOUNDATION"]).default("INDIVIDUAL"),
        isForeign: z.boolean().default(false),
      });
      const input = schema.parse(body);
      const donor = await prisma.donor.create({
        data: {
          organizationId: session.organizationId,
          name: input.name.trim(),
          email: input.email || null,
          panOrTaxId: input.panOrTaxId ?? null,
          donorType: input.donorType,
          isForeign: input.isForeign,
        },
      });
      return NextResponse.json({ donor }, { status: 201 });
    }

    if (body.kind === "DONATION") {
      const schema = z.object({
        fundId: z.string().min(1),
        donorId: z.string().min(1),
        donationDate: z.string().min(1),
        amount: z.string().refine((v) => d(v).gt(0)),
        currencyCode: z.string().default("INR"),
        form10bdRef: z.string().optional(),
      });
      const input = schema.parse(body);
      const receiptNumber = `DON-${Date.now().toString().slice(-6)}`;
      const donation = await prisma.$transaction(async (tx) => {
        const created = await tx.donation.create({
          data: {
            organizationId: session.organizationId,
            receiptNumber,
            fundId: input.fundId,
            donorId: input.donorId,
            donationDate: new Date(input.donationDate),
            amount: toDbDecimal(input.amount),
            currencyCode: input.currencyCode,
            form10bdRef: input.form10bdRef ?? `10BD-${receiptNumber}`,
          },
          include: { fund: true, donor: true },
        });
        const fund = await tx.contributionFund.findFirstOrThrow({
          where: { id: input.fundId, organizationId: session.organizationId },
        });
        const nextTotal = d(fund.collectedTotal.toString()).plus(d(input.amount));
        await tx.contributionFund.update({
          where: { id: fund.id },
          data: { collectedTotal: toDbDecimal(nextTotal) },
        });
        return created;
      });
      return NextResponse.json({ donation }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported contribution action" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Contribution operation failed" }, { status: 400 });
  }
}
