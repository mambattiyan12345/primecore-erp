import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import {
  buildGstr2bImsComparison,
  generateComplianceReturn,
  generateEInvoiceAndEWayJson,
} from "@/lib/erp/compliance-export";

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read");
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
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load compliance records" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("reports:read");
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
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Compliance generation failed" },
      { status: 400 }
    );
  }
}
