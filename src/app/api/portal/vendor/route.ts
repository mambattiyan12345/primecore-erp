import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";

function extractPortalToken(req: Request, bodyToken?: string): string {
  const headerToken = req.headers.get("x-portal-token")?.trim();
  if (headerToken) return headerToken;
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
  if (bodyToken?.trim()) return bodyToken.trim();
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

    const access = await prisma.portalAccessToken.findUnique({ where: { token } });
    if (!access || !access.isActive || access.portalRole !== "VENDOR") {
      return NextResponse.json({ error: "Invalid or expired vendor portal token" }, { status: 403 });
    }
    if (access.expiresAt && access.expiresAt < new Date()) {
      return NextResponse.json({ error: "Vendor portal token expired" }, { status: 403 });
    }

    const vendor = await prisma.party.findFirst({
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
    if (!vendor) {
      return NextResponse.json({ error: "Invalid or expired vendor portal token" }, { status: 403 });
    }

    const [org, purchaseOrders, bills, rfqs] = await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: access.organizationId },
        select: { name: true, legalName: true, baseCurrencyCode: true },
      }),
      prisma.purchaseOrder.findMany({
        where: {
          organizationId: access.organizationId,
          vendorId: access.partyId,
          status: { notIn: ["DRAFT", "CANCELLED"] },
        },
        select: {
          id: true,
          poNumber: true,
          orderDate: true,
          expectedDate: true,
          currencyCode: true,
          grandTotal: true,
          status: true,
        },
        orderBy: { orderDate: "desc" },
        take: 30,
      }),
      prisma.vendorBill.findMany({
        where: {
          organizationId: access.organizationId,
          vendorId: access.partyId,
          status: { notIn: ["DRAFT", "CANCELLED"] },
        },
        select: {
          id: true,
          billNumber: true,
          billDate: true,
          dueDate: true,
          currencyCode: true,
          grandTotal: true,
          amountPaid: true,
          balanceDue: true,
          status: true,
          matchStatus: true,
        },
        orderBy: { billDate: "desc" },
        take: 30,
      }),
      prisma.requestForQuote.findMany({
        where: {
          organizationId: access.organizationId,
          invites: { some: { vendorId: access.partyId } },
        },
        select: {
          id: true,
          rfqNumber: true,
          title: true,
          requiredByDate: true,
          status: true,
          invites: {
            where: { vendorId: access.partyId },
            select: {
              id: true,
              quotedTotal: true,
              leadTimeDays: true,
              status: true,
            },
          },
          // Strictly isolate quoteLines to this vendor so competitor bids are never leaked
          quoteLines: {
            where: { vendorId: access.partyId },
            select: {
              id: true,
              itemCode: true,
              description: true,
              quantity: true,
              unitPrice: true,
            },
          },
        },
      }),
    ]);

    return NextResponse.json({
      organization: org,
      vendor: {
        ...vendor,
        email: maskEmail(vendor.email),
        phone: maskPhone(vendor.phone),
      },
      purchaseOrders,
      bills,
      rfqs,
    });
  } catch {
    return NextResponse.json({ error: "Failed to load Vendor Portal" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const schema = z.object({
      token: z.string().min(1).optional(),
      rfqId: z.string().min(1),
      quotedTotal: z.string().refine((v) => d(v).gt(0)),
      leadTimeDays: z.coerce.number().int().positive().default(7),
    });
    const input = schema.parse(body);

    const token = extractPortalToken(req, input.token);
    if (!token) {
      return NextResponse.json({ error: "Portal token required" }, { status: 400 });
    }

    const access = await prisma.portalAccessToken.findUnique({ where: { token } });
    if (!access || !access.isActive || access.portalRole !== "VENDOR") {
      return NextResponse.json({ error: "Invalid vendor portal token" }, { status: 403 });
    }
    if (access.expiresAt && access.expiresAt < new Date()) {
      return NextResponse.json({ error: "Vendor portal token expired" }, { status: 403 });
    }

    const rfq = await prisma.requestForQuote.findFirst({
      where: { id: input.rfqId, organizationId: access.organizationId },
      select: { id: true, rfqNumber: true, status: true },
    });
    if (!rfq) {
      return NextResponse.json({ error: "RFQ not found" }, { status: 404 });
    }
    if (rfq.status !== "OPEN") {
      return NextResponse.json(
        { error: `RFQ ${rfq.rfqNumber} is ${rfq.status} and no longer accepts bids.` },
        { status: 409 }
      );
    }

    const invite = await prisma.rfqVendorInvite.findFirst({
      where: { rfqId: rfq.id, vendorId: access.partyId },
    });
    if (!invite) {
      return NextResponse.json({ error: "Vendor is not invited to this RFQ" }, { status: 403 });
    }

    await prisma.$transaction(async (tx) => {
      const updated = await tx.rfqVendorInvite.update({
        where: { id: invite.id },
        data: {
          quotedTotal: toDbDecimal(input.quotedTotal),
          leadTimeDays: input.leadTimeDays,
          status: "QUOTED",
        },
      });
      await recordEditLog(
        {
          organizationId: access.organizationId,
          entityType: "RfqVendorInvite",
          entityId: updated.id,
          action: "UPDATE",
          previousJson: {
            quotedTotal: invite.quotedTotal?.toString() ?? null,
            leadTimeDays: invite.leadTimeDays,
            status: invite.status,
          },
          nextJson: {
            quotedTotal: updated.quotedTotal?.toString() ?? null,
            leadTimeDays: updated.leadTimeDays,
            status: updated.status,
          },
          reason: `Vendor portal bid submitted for RFQ ${rfq.rfqNumber}`,
          actorId: null,
        },
        tx
      );
    });
    return NextResponse.json({ submitted: true });
  } catch {
    return NextResponse.json({ error: "Failed to submit vendor bid" }, { status: 400 });
  }
}
