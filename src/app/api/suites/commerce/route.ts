import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertActiveOrganizationForMutation, requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  confirmCommerceOrder,
  createCommerceOrder,
  getOrDefaultStorefrontConfig,
  upsertStorefrontConfig,
} from "@/lib/suites/finance-commerce-service";

export async function GET() {
  try {
    const session = await requireSession("sales:read", { readOnly: true });
    const [org, { config: storefront }, orders, rawItems, coupons, godowns] = await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: session.organizationId },
        select: { activeTaxRegime: true },
      }),
      getOrDefaultStorefrontConfig(session.organizationId),
      prisma.commerceOrder.findMany({
        where: { organizationId: session.organizationId },
        include: {
          lines: true,
          customer: { select: { id: true, name: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true, status: true } },
          paymentTxn: { select: { id: true, txnNumber: true, status: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.item.findMany({
        where: { organizationId: session.organizationId, isActive: true },
        include: { category: { select: { name: true } } },
        orderBy: { name: "asc" },
      }),
      prisma.coupon.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.godown.findMany({
        where: { organizationId: session.organizationId, isActive: true },
        select: { id: true, code: true, name: true, isDefault: true },
        orderBy: [{ isDefault: "desc" }, { code: "asc" }],
      }),
    ]);

    const defaultTaxRatePct =
      org.activeTaxRegime === "INDIA_GST"
        ? "18"
        : org.activeTaxRegime === "UK_EU_VAT"
        ? "20"
        : "0";
    const items = rawItems.map((it) => ({
      ...it,
      taxRatePct: defaultTaxRatePct,
    }));

    const confirmedOrders = orders.filter((o) => o.fulfillmentStatus !== "CANCELLED");
    const kpis = {
      orderCount: orders.length,
      pendingConfirmCount: orders.filter((o) => o.fulfillmentStatus === "NEW").length,
      confirmedCount: orders.filter((o) => o.fulfillmentStatus === "CONFIRMED" || o.fulfillmentStatus === "SHIPPED" || o.fulfillmentStatus === "DELIVERED").length,
      gmvTotal: roundMoney(
        sumMoney(confirmedOrders.map((o) => o.grandTotal.toString())),
        2
      ).toFixed(2),
      activeSkuCount: items.length,
      activeCouponCount: coupons.filter((c) => c.isActive).length,
    };

    return NextResponse.json({
      storefront,
      orders,
      items,
      coupons,
      godowns,
      kpis,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load commerce hub", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("commerce:operate");
    const body = await req.json();

    if (body.kind === "SAVE_STOREFRONT") {
      const schema = z.object({
        slug: z.string().min(2),
        title: z.string().min(2),
        isPublished: z.boolean().default(true),
        tagline: z.string().optional(),
        themeColor: z.string().optional(),
        seoTitle: z.string().optional(),
        seoDescription: z.string().optional(),
        shippingFlatRate: z.string().optional(),
        freeShippingThreshold: z.string().optional(),
        upiVpa: z.string().optional(),
        supportEmail: z.string().optional(),
        enableCoupons: z.boolean().default(true),
        webhookUrl: z.string().nullable().optional(),
      });
      const input = schema.parse(body);
      const asset = await upsertStorefrontConfig({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({
        asset,
        publicUrl: `/p/store/${asset.slug}`,
      });
    }

    if (body.kind === "CREATE_ORDER") {
      const schema = z.object({
        customerId: z.string().nullable().optional(),
        customerName: z.string().min(2),
        customerEmail: z.string().email(),
        customerPhone: z.string().nullable().optional(),
        shippingAddress: z.record(z.unknown()).nullable().optional(),
        couponCode: z.string().nullable().optional(),
        paymentStatus: z.enum(["PENDING", "PAID"]).default("PENDING"),
        paymentMethod: z
          .enum(["UPI", "CARD", "NETBANKING", "WALLET", "BANK_TRANSFER", "CASH"])
          .default("UPI"),
        lines: z
          .array(
            z.object({
              itemId: z.string().nullable().optional(),
              sku: z.string().optional(),
              name: z.string().optional(),
              quantity: z.string().refine((v) => {
                try {
                  return d(v).gt(0);
                } catch {
                  return false;
                }
              }, "Quantity must be a valid number > 0"),
              unitPrice: z.string().optional(),
              taxRatePct: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const order = await createCommerceOrder({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ order }, { status: 201 });
    }

    if (body.kind === "CONFIRM_ORDER") {
      const schema = z.object({
        orderId: z.string().min(1),
        godownId: z.string().nullable().optional(),
        confirmDate: z.string().optional(),
      });
      const input = schema.parse(body);
      const result = await confirmCommerceOrder({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "UPDATE_FULFILLMENT") {
      assertActiveOrganizationForMutation(session.organizationStatus, "Order fulfillment update");
      const schema = z.object({
        orderId: z.string().min(1),
        fulfillmentStatus: z.enum(["SHIPPED", "DELIVERED", "CANCELLED"]),
      });
      const input = schema.parse(body);
      const order = await prisma.$transaction(async (tx) => {
        const existing = await tx.commerceOrder.findFirst({
          where: { id: input.orderId, organizationId: session.organizationId },
          select: {
            id: true,
            orderNumber: true,
            fulfillmentStatus: true,
            salesInvoiceId: true,
          },
        });
        if (!existing) {
          throw new TenantOwnershipError(
            "Commerce order does not belong to the active organization."
          );
        }
        if (input.fulfillmentStatus === "CANCELLED") {
          if (existing.salesInvoiceId || existing.fulfillmentStatus !== "NEW") {
            throw new Error(
              "Cannot cancel a confirmed/invoiced commerce order directly; issue a Credit Note instead."
            );
          }
        } else if (input.fulfillmentStatus === "SHIPPED") {
          if (existing.fulfillmentStatus !== "CONFIRMED" || !existing.salesInvoiceId) {
            throw new Error(
              "Order must be confirmed via CONFIRM_ORDER (with posted invoice & stock OUT) before marking SHIPPED."
            );
          }
        } else if (input.fulfillmentStatus === "DELIVERED") {
          if (
            (existing.fulfillmentStatus !== "CONFIRMED" && existing.fulfillmentStatus !== "SHIPPED") ||
            !existing.salesInvoiceId
          ) {
            throw new Error(
              "Order must be confirmed or shipped (with posted invoice) before marking DELIVERED."
            );
          }
        }

        const updated = await tx.commerceOrder.update({
          where: { id: existing.id },
          data: { fulfillmentStatus: input.fulfillmentStatus },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "CommerceOrder",
            entityId: existing.id,
            action: input.fulfillmentStatus === "CANCELLED" ? "CANCEL" : "UPDATE",
            previousJson: { fulfillmentStatus: existing.fulfillmentStatus },
            nextJson: { fulfillmentStatus: input.fulfillmentStatus },
            reason: `Updated commerce order ${existing.orderNumber} fulfillment to ${input.fulfillmentStatus}`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ order });
    }

    if (body.kind === "CREATE_COUPON") {
      assertActiveOrganizationForMutation(session.organizationStatus, "Coupon creation");
      const schema = z
        .object({
          code: z.string().min(2),
          discountType: z.enum(["PERCENT", "FIXED"]).default("PERCENT"),
          discountValue: z.string().refine((v) => {
            try {
              return d(v).gt(0);
            } catch {
              return false;
            }
          }, "Discount value must be > 0"),
          maxRedemptions: z.coerce.number().int().positive().default(100),
          validUntil: z.string().nullable().optional(),
        })
        .refine(
          (v) => v.discountType !== "PERCENT" || d(v.discountValue).lte(100),
          { message: "Percentage coupon discount cannot exceed 100%", path: ["discountValue"] }
        );
      const input = schema.parse(body);
      const coupon = await prisma.$transaction(async (tx) => {
        const created = await tx.coupon.create({
          data: {
            organizationId: session.organizationId,
            code: input.code.trim().toUpperCase(),
            discountType: input.discountType,
            discountValue: toDbDecimal(input.discountValue),
            maxRedemptions: input.maxRedemptions,
            validUntil: input.validUntil ? new Date(input.validUntil) : null,
            isActive: true,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "Coupon",
            entityId: created.id,
            action: "CREATE",
            nextJson: {
              code: created.code,
              discountType: created.discountType,
              discountValue: created.discountValue.toString(),
              maxRedemptions: created.maxRedemptions,
            },
            reason: `Created storefront coupon ${created.code}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ coupon }, { status: 201 });
    }

    if (body.kind === "TOGGLE_COUPON") {
      assertActiveOrganizationForMutation(session.organizationStatus, "Coupon update");
      const schema = z.object({
        couponId: z.string().min(1),
        isActive: z.boolean(),
      });
      const input = schema.parse(body);
      const coupon = await prisma.$transaction(async (tx) => {
        const existing = await tx.coupon.findFirst({
          where: { id: input.couponId, organizationId: session.organizationId },
          select: { id: true, code: true, isActive: true },
        });
        if (!existing) {
          throw new TenantOwnershipError("Coupon does not belong to the active organization.");
        }
        const updated = await tx.coupon.update({
          where: { id: existing.id },
          data: { isActive: input.isActive },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "Coupon",
            entityId: existing.id,
            action: "UPDATE",
            previousJson: { isActive: existing.isActive },
            nextJson: { isActive: input.isActive },
            reason: `${input.isActive ? "Activated" : "Paused"} storefront coupon ${existing.code}`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ coupon });
    }

    return NextResponse.json({ error: "Unsupported commerce operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Commerce operation failed", 400);
  }
}
