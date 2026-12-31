import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { d } from "@/lib/decimal";
import {
  createCommerceOrder,
  SIMULATED_CAPTURE_LABEL,
} from "@/lib/suites/finance-commerce-service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const asset = await prisma.webPublishAsset.findUnique({
      where: { slug },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            status: true,
            baseCurrencyCode: true,
            activeTaxRegime: true,
          },
        },
      },
    });

    if (!asset || asset.kind !== "COMMERCE_STOREFRONT" || !asset.isPublished) {
      return NextResponse.json({ error: "Online storefront not found or unpublished." }, { status: 404 });
    }

    const defaultTaxRatePct =
      asset.organization.activeTaxRegime === "INDIA_GST"
        ? "18"
        : asset.organization.activeTaxRegime === "UK_EU_VAT"
        ? "20"
        : "0";

    const rawItems = await prisma.item.findMany({
      where: { organizationId: asset.organizationId, isActive: true },
      select: {
        id: true,
        sku: true,
        name: true,
        itemType: true,
        sellingPrice: true,
        hsnSacCode: true,
        category: { select: { name: true } },
      },
      orderBy: { name: "asc" },
      take: 100,
    });

    const items = rawItems.map((it) => ({
      ...it,
      taxRatePct: defaultTaxRatePct,
    }));

    const content =
      asset.contentJson && typeof asset.contentJson === "object" && !Array.isArray(asset.contentJson)
        ? (asset.contentJson as Record<string, unknown>)
        : {};

    return NextResponse.json({
      storefront: {
        slug: asset.slug,
        title: asset.title,
        organizationName: asset.organization.name,
        organizationStatus: asset.organization.status,
        isLocked: asset.organization.status !== "ACTIVE",
        currencyCode: asset.organization.baseCurrencyCode,
        tagline: typeof content.tagline === "string" ? content.tagline : "",
        themeColor: typeof content.themeColor === "string" ? content.themeColor : "#4F46E5",
        shippingFlatRate: typeof content.shippingFlatRate === "string" ? content.shippingFlatRate : "0.00",
        freeShippingThreshold:
          typeof content.freeShippingThreshold === "string" ? content.freeShippingThreshold : "0.00",
        upiVpa: typeof content.upiVpa === "string" ? content.upiVpa : "",
        enableCoupons: content.enableCoupons !== false,
        captureModeLabel: SIMULATED_CAPTURE_LABEL,
      },
      items,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public storefront", 500);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const body = await req.json();

    // Anti-spam honeypot check
    if (
      (typeof body._hp === "string" && body._hp.trim() !== "") ||
      (typeof body.website === "string" && body.website.trim() !== "")
    ) {
      return NextResponse.json({ error: "Spam check rejected." }, { status: 400 });
    }

    const asset = await prisma.webPublishAsset.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, status: true } },
      },
    });

    if (!asset || asset.kind !== "COMMERCE_STOREFRONT" || !asset.isPublished) {
      return NextResponse.json({ error: "Online storefront not found or unpublished." }, { status: 404 });
    }

    // Explicitly enforce 423 Locked when organization is SHUT or ARCHIVED
    assertActiveOrganizationForMutation(
      asset.organization.status,
      "Public storefront order checkout"
    );

    const schema = z.object({
      customerName: z.string().min(2, "Full name is required"),
      customerEmail: z.string().email("Valid email address is required"),
      customerPhone: z.string().nullable().optional(),
      shippingAddress: z
        .object({
          line1: z.string().min(2),
          city: z.string().min(2),
          state: z.string().optional(),
          postalCode: z.string().optional(),
          country: z.string().default("IN"),
        })
        .nullable()
        .optional(),
      couponCode: z.string().nullable().optional(),
      payNow: z.boolean().default(false),
      paymentMethod: z.enum(["UPI", "CARD", "NETBANKING", "WALLET", "BANK_TRANSFER"]).default("UPI"),
      lines: z
        .array(
          z.object({
            itemId: z.string().min(1),
            quantity: z.string().refine((v) => {
              try {
                return d(v).gt(0);
              } catch {
                return false;
              }
            }, "Quantity must be a valid number > 0"),
          })
        )
        .min(1, "Cart cannot be empty"),
    });
    const input = schema.parse(body);

    const order = await createCommerceOrder({
      organizationId: asset.organizationId,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerPhone: input.customerPhone,
      shippingAddress: input.shippingAddress ?? null,
      couponCode: input.couponCode,
      paymentStatus: input.payNow ? "PAID" : "PENDING",
      paymentMethod: input.paymentMethod,
      lines: input.lines,
    });

    return NextResponse.json(
      {
        order: {
          id: order.id,
          orderNumber: order.orderNumber,
          subtotal: order.subtotal.toString(),
          discountTotal: order.discountTotal.toString(),
          shippingTotal: order.shippingTotal.toString(),
          taxTotal: order.taxTotal.toString(),
          grandTotal: order.grandTotal.toString(),
          currencyCode: order.currencyCode,
          paymentStatus: order.paymentStatus,
          fulfillmentStatus: order.fulfillmentStatus,
          captureMode: input.payNow ? SIMULATED_CAPTURE_LABEL : null,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Storefront checkout failed", 400);
  }
}
