import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  createAndPostVendorBill,
  createDebitNote,
  createGoodsReceiptNote,
  createPurchaseOrder,
  createPurchaseRequisition,
  recordVendorPayment,
} from "@/lib/erp/p2p-service";

const tdsSectionEnum = z
  .enum([
    "194C_IND",
    "194C_OTH",
    "194J_TECH",
    "194J_PROF",
    "194H",
    "194I_PM",
    "194I_LAND",
    "194Q",
  ])
  .optional();

const blockedItcCategoryEnum = z
  .enum([
    "MOTOR_VEHICLE",
    "FOOD_BEVERAGE_CATERING",
    "CLUB_HEALTH_FITNESS",
    "TRAVEL_BENEFITS_EMPLOYEES",
    "WORKS_CONTRACT_IMMOVABLE",
    "PERSONAL_CONSUMPTION",
    "LOST_STOLEN_WRITTEN_OFF",
    "FREE_SAMPLES_GIFTS",
  ])
  .nullable()
  .optional();

const msmeCategoryEnum = z.enum(["MICRO", "SMALL", "MEDIUM", "TRADER"]).optional();

const lineSchema = z.object({
  itemCode: z.string().nullable().optional(),
  description: z.string().min(1),
  hsnSacCode: z.string().nullable().optional(),
  quantity: z.string().min(1),
  unitPrice: z.string().min(1),
  taxRatePct: z.string().default("18"),
});

export async function GET() {
  try {
    const session = await requireSession("purchases:read", { readOnly: true });
    const [
      requisitions,
      rfqs,
      purchaseOrders,
      goodsReceipts,
      vendorBills,
      debitNotes,
      vendorPayments,
      landedCosts,
    ] = await Promise.all([
      prisma.purchaseRequisition.findMany({
        where: { organizationId: session.organizationId },
        include: { lines: true },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.requestForQuote.findMany({
        where: { organizationId: session.organizationId },
        include: { invites: true, quoteLines: true },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.purchaseOrder.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, lines: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.goodsReceiptNote.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, purchaseOrder: true, lines: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.vendorBill.findMany({
        where: { organizationId: session.organizationId },
        include: {
          vendor: true,
          purchaseOrder: { select: { poNumber: true } },
          grn: { select: { grnNumber: true } },
          voucher: { select: { voucherNumber: true } },
          lines: true,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.debitNote.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, lines: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.vendorPayment.findMany({
        where: { organizationId: session.organizationId },
        include: { vendor: true, allocations: true, voucher: { select: { voucherNumber: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.landedCostAllocation.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({
      requisitions,
      rfqs,
      purchaseOrders,
      goodsReceipts,
      vendorBills,
      debitNotes,
      vendorPayments,
      landedCosts,
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch P2P documents", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("purchases:write");
    const body = await req.json();
    const kind = body.kind as string;

    if (kind === "REQUISITION") {
      const schema = z.object({
        requestDate: z.string().optional(),
        department: z.string().optional(),
        notes: z.string().optional(),
        lines: z
          .array(
            z.object({
              itemCode: z.string().nullable().optional(),
              description: z.string().min(1),
              quantity: z.string().min(1),
              estimatedCost: z.string().optional(),
              estimatedRate: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const requisition = await createPurchaseRequisition({
        organizationId: session.organizationId,
        department: input.department ?? session.email,
        requestDate: input.requestDate,
        notes: input.notes,
        lines: input.lines.map((l) => ({
          itemCode: l.itemCode ?? null,
          description: l.description,
          quantity: l.quantity,
          estimatedRate: l.estimatedRate ?? l.estimatedCost ?? "0",
        })),
        actorId: session.userId,
      });
      return NextResponse.json({ requisition }, { status: 201 });
    }

    if (kind === "RFQ") {
      const schema = z.object({
        title: z.string().min(2),
        requiredByDate: z.string().min(1),
        vendorIds: z.array(z.string().min(1)).min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const uniqueVendorIds = Array.from(new Set(input.vendorIds));
      const ownedVendorsCount = await prisma.party.count({
        where: { organizationId: session.organizationId, id: { in: uniqueVendorIds } },
      });
      if (ownedVendorsCount !== uniqueVendorIds.length) {
        throw new TenantOwnershipError("One or more vendor IDs do not belong to the active organization.");
      }

      const rfq = await prisma.$transaction(async (tx) => {
        const rfqNumber = await generateDocumentNumber(session.organizationId, "RFQ", "RFQ", tx);
        const created = await tx.requestForQuote.create({
          data: {
            organizationId: session.organizationId,
            rfqNumber,
            title: input.title,
            requiredByDate: new Date(input.requiredByDate),
            invites: {
              create: uniqueVendorIds.map((vendorId) => ({ vendorId })),
            },
            quoteLines: {
              create: input.lines.map((l) => ({
                vendorId: uniqueVendorIds[0],
                itemCode: l.itemCode ?? null,
                description: l.description,
                quantity: toDbDecimal(l.quantity),
                unitPrice: toDbDecimal(l.unitPrice),
                taxRatePct: toDbDecimal(l.taxRatePct, 4),
              })),
            },
          },
          include: { invites: true, quoteLines: true },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "RequestForQuote",
            entityId: created.id,
            action: "CREATE",
            nextJson: { rfqNumber: created.rfqNumber, title: created.title, vendorCount: uniqueVendorIds.length },
            reason: `Created RFQ ${created.rfqNumber}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ rfq }, { status: 201 });
    }

    if (kind === "RFQ_BID") {
      const schema = z.object({
        rfqId: z.string().min(1),
        vendorId: z.string().min(1),
        quotedTotal: z.string().refine((v) => d(v).gt(0)),
        score: z.string().default("90"),
        leadTimeDays: z.coerce.number().int().positive().default(7),
      });
      const input = schema.parse(body);
      const [rfq, vendor] = await Promise.all([
        prisma.requestForQuote.findFirst({
          where: { id: input.rfqId, organizationId: session.organizationId },
          select: { id: true, rfqNumber: true },
        }),
        prisma.party.findFirst({
          where: { id: input.vendorId, organizationId: session.organizationId },
          select: { id: true, name: true },
        }),
      ]);
      if (!rfq) {
        throw new TenantOwnershipError("RFQ does not exist in the active organization.");
      }
      if (!vendor) {
        throw new TenantOwnershipError("Vendor does not exist in the active organization.");
      }

      const result = await prisma.$transaction(async (tx) => {
        const updated = await tx.rfqVendorInvite.updateMany({
          where: { rfqId: rfq.id, vendorId: vendor.id },
          data: {
            quotedTotal: toDbDecimal(input.quotedTotal),
            score: toDbDecimal(input.score, 2),
            leadTimeDays: input.leadTimeDays,
            status: "QUOTED",
          },
        });
        if (updated.count === 0) {
          throw new Error("Vendor is not invited to this RFQ.");
        }
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "RequestForQuote",
            entityId: rfq.id,
            action: "UPDATE",
            nextJson: { vendorId: vendor.id, quotedTotal: input.quotedTotal, score: input.score },
            reason: `Recorded RFQ bid for ${rfq.rfqNumber} from ${vendor.name}`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ updated: result.count > 0 });
    }

    if (kind === "RFQ_AWARD") {
      const schema = z.object({ rfqId: z.string().min(1), vendorId: z.string().min(1) });
      const input = schema.parse(body);
      const rfq = await prisma.requestForQuote.findFirst({
        where: { id: input.rfqId, organizationId: session.organizationId },
        include: { invites: true, quoteLines: true },
      });
      if (!rfq) {
        throw new TenantOwnershipError("RFQ does not exist in the active organization.");
      }
      if (rfq.status === "AWARDED") {
        return NextResponse.json({ error: `RFQ ${rfq.rfqNumber} has already been awarded.` }, { status: 409 });
      }
      if (!rfq.invites.some((inv) => inv.vendorId === input.vendorId)) {
        return NextResponse.json({ error: "Selected vendor was not invited to this RFQ." }, { status: 400 });
      }
      const po = await createPurchaseOrder({
        organizationId: session.organizationId,
        vendorId: input.vendorId,
        orderDate: new Date().toISOString().slice(0, 10),
        currencyCode: "INR",
        exchangeRate: "1",
        lines: rfq.quoteLines.map((l) => ({
          itemCode: l.itemCode,
          description: l.description,
          quantity: l.quantity.toString(),
          unitPrice: l.unitPrice.toString(),
          taxRatePct: l.taxRatePct.toString(),
        })),
        actorId: session.userId,
      });
      await prisma.requestForQuote.update({
        where: { id: rfq.id },
        data: { status: "AWARDED", awardedPoId: po.id },
      });
      return NextResponse.json({ po }, { status: 201 });
    }

    if (kind === "LANDED_COST") {
      const schema = z.object({
        grnId: z.string().min(1),
        costLabel: z.string().min(2),
        amount: z.string().refine((v) => d(v).gt(0)),
        allocationMode: z.enum(["VALUE", "QUANTITY"]).default("VALUE"),
      });
      const input = schema.parse(body);
      const grn = await prisma.goodsReceiptNote.findFirst({
        where: { id: input.grnId, organizationId: session.organizationId },
        select: { id: true, grnNumber: true },
      });
      if (!grn) {
        throw new TenantOwnershipError("Goods Receipt Note does not exist in the active organization.");
      }

      const landed = await prisma.$transaction(async (tx) => {
        const created = await tx.landedCostAllocation.create({
          data: {
            organizationId: session.organizationId,
            grnId: grn.id,
            costLabel: input.costLabel,
            amount: toDbDecimal(input.amount),
            allocationMode: input.allocationMode,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "LandedCostAllocation",
            entityId: created.id,
            action: "CREATE",
            nextJson: created,
            reason: `Allocated landed cost "${input.costLabel}" (${input.amount}) on ${grn.grnNumber}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ landedCost: landed }, { status: 201 });
    }

    if (kind === "PO") {
      const schema = z.object({
        vendorId: z.string().min(1),
        orderDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const po = await createPurchaseOrder({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ po }, { status: 201 });
    }

    if (kind === "GRN") {
      const schema = z.object({
        purchaseOrderId: z.string().optional(),
        vendorId: z.string().min(1),
        receiptDate: z.string().min(1),
        notes: z.string().optional(),
        lines: z
          .array(
            z.object({
              itemCode: z.string().nullable().optional(),
              description: z.string().min(1),
              acceptedQty: z.string().min(1),
              rejectedQty: z.string().optional(),
              unitCost: z.string().min(1),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const grn = await createGoodsReceiptNote({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ grn }, { status: 201 });
    }

    if (kind === "BILL") {
      const schema = z.object({
        vendorId: z.string().min(1),
        vendorInvoiceRef: z.string().optional(),
        purchaseOrderId: z.string().nullable().optional(),
        grnId: z.string().nullable().optional(),
        billDate: z.string().min(1),
        dueDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        isInterState: z.boolean().optional(),
        isReverseCharge: z.boolean().optional(),
        isItcBlocked17_5: z.boolean().optional(),
        blockedItcCategory: blockedItcCategoryEnum,
        tdsSection: tdsSectionEnum,
        tdsRatePct: z.string().optional(),
        vendorPan: z.string().optional(),
        msmeCategory: msmeCategoryEnum,
        hasWrittenAgreement: z.boolean().optional(),
        writtenAgreementDays: z.coerce.number().int().min(1).max(180).nullable().optional(),
        overrideVariance: z.boolean().optional(),
        costCentreId: z.string().nullable().optional(),
        expenseAccountId: z.string().min(1),
        inputTaxAccountId: z.string().min(1),
        payableAccountId: z.string().min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const bill = await createAndPostVendorBill({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ bill }, { status: 201 });
    }

    if (kind === "DEBIT_NOTE") {
      const schema = z.object({
        vendorId: z.string().min(1),
        vendorBillId: z.string().optional(),
        noteDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        reason: z.string().optional(),
        expenseAccountId: z.string().min(1),
        inputTaxAccountId: z.string().min(1),
        payableAccountId: z.string().min(1),
        lines: z.array(lineSchema).min(1),
      });
      const input = schema.parse(body);
      const debitNote = await createDebitNote({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ debitNote }, { status: 201 });
    }

    if (kind === "PAYMENT") {
      const schema = z.object({
        vendorId: z.string().min(1),
        paymentDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        exchangeRate: z.string().default("1"),
        bankAccountId: z.string().min(1),
        payableAccountId: z.string().min(1),
        reference: z.string().optional(),
        allocations: z
          .array(z.object({ billId: z.string().min(1), allocatedAmount: z.string().min(1) }))
          .min(1),
      });
      const input = schema.parse(body);
      const payment = await recordVendorPayment({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ payment }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported P2P document kind" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "P2P operation failed", 400);
  }
}
