import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const token = (searchParams.get("token") ?? "").trim();
    if (!token) {
      return NextResponse.json({ error: "Portal token required" }, { status: 400 });
    }

    const access = await prisma.portalAccessToken.findUnique({ where: { token } });
    if (!access || !access.isActive || access.portalRole !== "VENDOR") {
      return NextResponse.json({ error: "Invalid or expired vendor portal token" }, { status: 403 });
    }

    const [org, vendor, purchaseOrders, bills, rfqs] = await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: access.organizationId },
        select: { name: true, baseCurrencyCode: true },
      }),
      prisma.party.findUniqueOrThrow({
        where: { id: access.partyId },
        include: { addresses: true },
      }),
      prisma.purchaseOrder.findMany({
        where: { organizationId: access.organizationId, vendorId: access.partyId },
        orderBy: { orderDate: "desc" },
        take: 30,
      }),
      prisma.vendorBill.findMany({
        where: { organizationId: access.organizationId, vendorId: access.partyId },
        orderBy: { billDate: "desc" },
        take: 30,
      }),
      prisma.requestForQuote.findMany({
        where: {
          organizationId: access.organizationId,
          invites: { some: { vendorId: access.partyId } },
        },
        include: {
          invites: { where: { vendorId: access.partyId } },
          quoteLines: true,
        },
      }),
    ]);

    return NextResponse.json({ organization: org, vendor, purchaseOrders, bills, rfqs });
  } catch {
    return NextResponse.json({ error: "Failed to load Vendor Portal" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const schema = z.object({
      token: z.string().min(1),
      rfqId: z.string().min(1),
      quotedTotal: z.string().refine((v) => d(v).gt(0)),
      leadTimeDays: z.coerce.number().int().positive().default(7),
    });
    const input = schema.parse(body);

    const access = await prisma.portalAccessToken.findUnique({ where: { token: input.token } });
    if (!access || !access.isActive || access.portalRole !== "VENDOR") {
      return NextResponse.json({ error: "Invalid vendor portal token" }, { status: 403 });
    }

    await prisma.rfqVendorInvite.updateMany({
      where: { rfqId: input.rfqId, vendorId: access.partyId },
      data: {
        quotedTotal: toDbDecimal(input.quotedTotal),
        leadTimeDays: input.leadTimeDays,
        status: "QUOTED",
      },
    });
    return NextResponse.json({ submitted: true });
  } catch {
    return NextResponse.json({ error: "Failed to submit vendor bid" }, { status: 400 });
  }
}
