import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";

const createPartySchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(160),
  partyType: z.enum(["CUSTOMER", "VENDOR", "BOTH"]),
  currencyCode: z.string().default("INR"),
  taxId: z.string().optional(),
  placeOfSupply: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  creditLimit: z.string().refine((v) => d(v).gte(0)).default("0"),
  paymentTermsDays: z.coerce.number().int().min(0).default(30),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession("sales:read");
    const { searchParams } = new URL(req.url);
    const type = searchParams.get("type");

    const parties = await prisma.party.findMany({
      where: {
        organizationId: session.organizationId,
        ...(type === "CUSTOMER"
          ? { partyType: { in: ["CUSTOMER", "BOTH"] } }
          : type === "VENDOR"
          ? { partyType: { in: ["VENDOR", "BOTH"] } }
          : {}),
      },
      orderBy: { code: "asc" },
    });

    return NextResponse.json({ parties });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load parties" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();
    const input = createPartySchema.parse(body);

    const party = await prisma.$transaction(async (tx) => {
      const created = await tx.party.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          partyType: input.partyType,
          currencyCode: input.currencyCode,
          taxId: input.taxId || null,
          placeOfSupply: input.placeOfSupply || null,
          email: input.email || null,
          phone: input.phone || null,
          creditLimit: toDbDecimal(input.creditLimit),
          paymentTermsDays: input.paymentTermsDays,
        },
      });

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "Party",
          entityId: created.id,
          action: "CREATE",
          nextJson: created,
          reason: `Created ${created.partyType} ${created.code}`,
          actorId: session.userId,
        },
        tx
      );
      return created;
    });

    return NextResponse.json({ party }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create party" }, { status: 500 });
  }
}
