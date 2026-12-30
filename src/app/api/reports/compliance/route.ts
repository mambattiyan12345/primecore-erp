import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  buildGstr2bImsComparison,
  generateComplianceReturn,
  generateEInvoiceAndEWayJson,
} from "@/lib/erp/compliance-export";

const imsActionPatchSchema = z.object({
  billId: z.string().min(1),
  imsAction: z.enum(["ACCEPT", "REJECT", "PENDING"]),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read", { readOnly: true });
    const { searchParams } = new URL(req.url);
    const periodCode = searchParams.get("periodCode") ?? new Date().toISOString().slice(0, 7);

    const [filings, eInvoices, eWayBills, gstr2bIms] = await Promise.all([
      prisma.taxReturnFiling.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { generatedAt: "desc" },
        take: 25,
      }),
      prisma.eInvoiceRecord.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { ackDate: "desc" },
        take: 20,
      }),
      prisma.eWayBillRecord.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { generatedAt: "desc" },
        take: 20,
      }),
      buildGstr2bImsComparison(session.organizationId, periodCode),
    ]);

    return NextResponse.json({ filings, eInvoices, eWayBills, gstr2bIms });
  } catch (error) {
    return handleApiError(error, "Failed to load compliance records", 500);
  }
}

export async function POST(req: Request) {
  try {
    // Tightened RBAC: persisting compliance filings & e-Invoice IRN records requires accounting:write
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "E_INVOICE") {
      const schema = z.object({
        salesInvoiceId: z.string().min(1),
        vehicleNumber: z.string().optional(),
        distanceKm: z.coerce.number().int().positive().optional(),
      });
      const input = schema.parse(body);
      const res = await generateEInvoiceAndEWayJson({
        organizationId: session.organizationId,
        ...input,
      });
      return NextResponse.json(res, { status: 201 });
    }

    const schema = z.object({
      returnType: z.enum([
        "GSTR1",
        "GSTR3B",
        "GSTR9",
        "INDIA_TDS",
        "US_SALES_TAX",
        "US_1099_NEC",
        "UK_VAT_MTD",
      ]),
      periodCode: z.string().min(3),
    });
    const input = schema.parse(body);
    const filing = await generateComplianceReturn({
      organizationId: session.organizationId,
      ...input,
    });
    return NextResponse.json({ filing }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "Compliance generation failed", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();
    const input = imsActionPatchSchema.parse(body);

    const existing = await prisma.vendorBill.findFirst({
      where: { id: input.billId, organizationId: session.organizationId },
      select: { id: true, billNumber: true, imsAction: true },
    });
    if (!existing) {
      throw new TenantOwnershipError("Vendor bill not found in active organization.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const bill = await tx.vendorBill.update({
        where: { id: existing.id },
        data: { imsAction: input.imsAction },
        select: { id: true, billNumber: true, imsAction: true },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "VendorBill",
          entityId: bill.id,
          action: "UPDATE",
          previousJson: { imsAction: existing.imsAction },
          nextJson: { imsAction: bill.imsAction },
          reason: `Updated GSTR-2B IMS action for ${bill.billNumber} to ${bill.imsAction}`,
          actorId: session.userId,
        },
        tx
      );
      return bill;
    });

    return NextResponse.json({ bill: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update IMS action", 400);
  }
}
