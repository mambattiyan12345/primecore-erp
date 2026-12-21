import { NextResponse } from "next/server";
import crypto from "crypto";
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
  msmeUdyamNumber: z.string().optional(),
  interestRatePct: z.string().refine((v) => d(v).gte(0)).default("0"),
  customerGroup: z.string().optional(),
  salespersonRef: z.string().optional(),
});

const addressSchema = z.object({
  kind: z.literal("ADDRESS"),
  partyId: z.string().min(1),
  label: z.string().default("Billing"),
  addressLine1: z.string().min(2),
  city: z.string().min(1),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().default("IN"),
  isDefault: z.boolean().default(false),
});

const portalTokenSchema = z.object({
  kind: z.literal("PORTAL_TOKEN"),
  partyId: z.string().min(1),
  portalRole: z.enum(["CUSTOMER", "VENDOR"]),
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
      include: { addresses: true },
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

    if (body.kind === "ADDRESS") {
      const input = addressSchema.parse(body);
      const ownedParty = await prisma.party.findFirst({
        where: { id: input.partyId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!ownedParty) {
        return NextResponse.json({ error: "Party not found" }, { status: 404 });
      }
      const address = await prisma.partyAddress.create({
        data: {
          partyId: ownedParty.id,
          label: input.label,
          addressLine1: input.addressLine1,
          city: input.city,
          state: input.state ?? null,
          postalCode: input.postalCode ?? null,
          country: input.country,
          isDefault: input.isDefault,
        },
      });
      return NextResponse.json({ address }, { status: 201 });
    }

    if (body.kind === "PORTAL_TOKEN") {
      const input = portalTokenSchema.parse(body);
      const ownedParty = await prisma.party.findFirst({
        where: { id: input.partyId, organizationId: session.organizationId },
        select: { id: true, code: true, name: true, partyType: true },
      });
      if (!ownedParty) {
        return NextResponse.json({ error: "Party not found" }, { status: 404 });
      }
      if (
        (input.portalRole === "CUSTOMER" && ownedParty.partyType === "VENDOR") ||
        (input.portalRole === "VENDOR" && ownedParty.partyType === "CUSTOMER")
      ) {
        return NextResponse.json(
          { error: `Cannot issue a ${input.portalRole} portal token for party type ${ownedParty.partyType}.` },
          { status: 400 }
        );
      }

      const token = crypto.randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const record = await prisma.$transaction(async (tx) => {
        const created = await tx.portalAccessToken.create({
          data: {
            organizationId: session.organizationId,
            partyId: ownedParty.id,
            portalRole: input.portalRole,
            token,
            expiresAt,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "PortalAccessToken",
            entityId: created.id,
            action: "CREATE",
            nextJson: {
              partyId: ownedParty.id,
              partyCode: ownedParty.code,
              portalRole: input.portalRole,
              expiresAt: expiresAt.toISOString(),
            },
            reason: `Issued ${input.portalRole} portal token for ${ownedParty.code}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ portalToken: record }, { status: 201 });
    }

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
          msmeUdyamNumber: input.msmeUdyamNumber || null,
          interestRatePct: toDbDecimal(input.interestRatePct, 2),
          customerGroup: input.customerGroup || null,
          salespersonRef: input.salespersonRef || null,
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
