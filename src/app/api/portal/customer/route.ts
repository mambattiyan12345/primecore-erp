import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

function extractPortalToken(req: Request): string {
  const headerToken = req.headers.get("x-portal-token")?.trim();
  if (headerToken) return headerToken;
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
  const { searchParams } = new URL(req.url);
  return (searchParams.get("token") ?? "").trim();
}

function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "****";
  return `${"*".repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

export async function GET(req: Request) {
  try {
    const token = extractPortalToken(req);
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

    const party = await prisma.party.findFirst({
      where: { id: access.partyId, organizationId: access.organizationId },
      select: {
        id: true,
        code: true,
        name: true,
        email: true,
        phone: true,
        taxId: true,
        placeOfSupply: true,
        currencyCode: true,
        addresses: {
          select: {
            id: true,
            label: true,
            addressLine1: true,
            city: true,
            state: true,
            postalCode: true,
            country: true,
            isDefault: true,
          },
        },
      },
    });
    if (!party) {
      return NextResponse.json({ error: "Invalid or expired portal token" }, { status: 403 });
    }

    const [org, quotes, orders, invoices, subscriptions] = await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: access.organizationId },
        select: { name: true, legalName: true, baseCurrencyCode: true, gstin: true },
      }),
      prisma.salesQuote.findMany({
        where: {
          organizationId: access.organizationId,
          customerId: access.partyId,
          status: { notIn: ["DRAFT", "CANCELLED"] },
        },
        select: {
          id: true,
          quoteNumber: true,
          quoteDate: true,
          validUntil: true,
          currencyCode: true,
          grandTotal: true,
          status: true,
        },
        orderBy: { quoteDate: "desc" },
        take: 25,
      }),
      prisma.salesOrder.findMany({
        where: {
          organizationId: access.organizationId,
          customerId: access.partyId,
          status: { notIn: ["DRAFT", "CANCELLED"] },
        },
        select: {
          id: true,
          orderNumber: true,
          orderDate: true,
          currencyCode: true,
          grandTotal: true,
          status: true,
        },
        orderBy: { orderDate: "desc" },
        take: 25,
      }),
      prisma.salesInvoice.findMany({
        where: {
          organizationId: access.organizationId,
          customerId: access.partyId,
          status: { notIn: ["DRAFT", "CANCELLED"] },
        },
        select: {
          id: true,
          invoiceNumber: true,
          invoiceDate: true,
          dueDate: true,
          currencyCode: true,
          grandTotal: true,
          amountPaid: true,
          balanceDue: true,
          status: true,
        },
        orderBy: { invoiceDate: "desc" },
        take: 50,
      }),
      prisma.customerSubscription.findMany({
        where: {
          organizationId: access.organizationId,
          customerId: access.partyId,
          status: { not: "CANCELLED" },
        },
        select: {
          id: true,
          subscriptionNumber: true,
          startDate: true,
          endDate: true,
          status: true,
          plan: { select: { name: true, billingInterval: true, price: true, currencyCode: true } },
        },
      }),
    ]);

    return NextResponse.json({
      organization: org,
      customer: {
        ...party,
        email: maskEmail(party.email),
        phone: maskPhone(party.phone),
      },
      quotes,
      orders,
      invoices,
      subscriptions,
    });
  } catch {
    return NextResponse.json({ error: "Failed to load Customer Portal" }, { status: 500 });
  }
}
