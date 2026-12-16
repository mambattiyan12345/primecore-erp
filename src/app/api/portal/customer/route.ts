import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const token = (searchParams.get("token") ?? "").trim();
    if (!token) {
      return NextResponse.json({ error: "Portal token required" }, { status: 400 });
    }

    const access = await prisma.portalAccessToken.findUnique({
      where: { token },
    });
    if (!access || !access.isActive || access.portalRole !== "CUSTOMER") {
      return NextResponse.json({ error: "Invalid or expired portal token" }, { status: 403 });
    }
    if (access.expiresAt && access.expiresAt < new Date()) {
      return NextResponse.json({ error: "Portal token expired" }, { status: 403 });
    }

    const [org, party, quotes, orders, invoices, subscriptions] = await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: access.organizationId },
        select: { name: true, baseCurrencyCode: true, gstin: true },
      }),
      prisma.party.findUniqueOrThrow({
        where: { id: access.partyId },
        include: { addresses: true },
      }),
      prisma.salesQuote.findMany({
        where: { organizationId: access.organizationId, customerId: access.partyId },
        orderBy: { quoteDate: "desc" },
        take: 25,
      }),
      prisma.salesOrder.findMany({
        where: { organizationId: access.organizationId, customerId: access.partyId },
        orderBy: { orderDate: "desc" },
        take: 25,
      }),
      prisma.salesInvoice.findMany({
        where: { organizationId: access.organizationId, customerId: access.partyId },
        orderBy: { invoiceDate: "desc" },
        take: 50,
      }),
      prisma.customerSubscription.findMany({
        where: { organizationId: access.organizationId, customerId: access.partyId },
        include: { plan: true },
      }),
    ]);

    return NextResponse.json({
      organization: org,
      customer: party,
      quotes,
      orders,
      invoices,
      subscriptions,
    });
  } catch {
    return NextResponse.json({ error: "Failed to load Customer Portal" }, { status: 500 });
  }
}
