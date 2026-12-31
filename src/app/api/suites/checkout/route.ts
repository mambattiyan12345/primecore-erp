import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { d, roundMoney, sumMoney } from "@/lib/decimal";
import {
  createPaymentPage,
  deletePaymentPage,
  PAYMENT_PAGE_TYPES,
  SIMULATED_CAPTURE_LABEL,
  updatePaymentPage,
} from "@/lib/suites/finance-commerce-service";

function isValidDecimal(v: string, opts?: { min?: number; max?: number }): boolean {
  try {
    const val = d(v);
    if (!val.isFinite()) return false;
    if (opts?.min !== undefined && val.lt(opts.min)) return false;
    if (opts?.max !== undefined && val.gt(opts.max)) return false;
    return true;
  } catch {
    return false;
  }
}

export async function GET() {
  try {
    const session = await requireSession("sales:read", { readOnly: true });
    const [pages, openInvoices, plans, funds] = await Promise.all([
      prisma.paymentPage.findMany({
        where: { organizationId: session.organizationId },
        include: {
          salesInvoice: { select: { id: true, invoiceNumber: true, balanceDue: true } },
          subscriptionPlan: { select: { id: true, code: true, name: true, price: true } },
          fund: { select: { id: true, code: true, name: true } },
          transactions: {
            select: { id: true, grossAmount: true, status: true },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.salesInvoice.findMany({
        where: {
          organizationId: session.organizationId,
          status: { in: ["POSTED", "PARTIAL"] },
        },
        include: { customer: { select: { name: true } } },
        orderBy: { invoiceDate: "desc" },
        take: 50,
      }),
      prisma.subscriptionPlan.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.contributionFund.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
    ]);

    const enrichedPages = pages.map((p) => {
      const validTxns = p.transactions.filter((t) => t.status !== "REFUNDED");
      return {
        ...p,
        txnCount: validTxns.length,
        totalCollected: roundMoney(
          sumMoney(validTxns.map((t) => t.grossAmount.toString())),
          2
        ).toFixed(2),
      };
    });

    return NextResponse.json({
      pages: enrichedPages,
      openInvoices,
      plans,
      funds,
      captureModeLabel: SIMULATED_CAPTURE_LABEL,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load checkout payment pages", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();

    const schema = z.object({
      title: z.string().min(2),
      slug: z.string().optional(),
      description: z.string().nullable().optional(),
      pageType: z.enum(PAYMENT_PAGE_TYPES).default("ONE_TIME"),
      amount: z
        .string()
        .default("0")
        .refine((v) => isValidDecimal(v, { min: 0 }), "Amount must be a valid non-negative number"),
      currencyCode: z.string().min(3).max(5).optional(),
      allowCustomAmount: z.boolean().default(false),
      taxRatePct: z
        .string()
        .default("0")
        .refine((v) => isValidDecimal(v, { min: 0, max: 100 }), "Tax rate must be between 0 and 100"),
      hsnSacCode: z.string().nullable().optional(),
      salesInvoiceId: z.string().nullable().optional(),
      subscriptionPlanId: z.string().nullable().optional(),
      fundId: z.string().nullable().optional(),
      upiVpa: z.string().nullable().optional(),
      brandColor: z.string().nullable().optional(),
      thankYouMessage: z.string().nullable().optional(),
      webhookUrl: z.string().nullable().optional(),
      isRetainerAdvance: z.boolean().optional(),
    });
    const input = schema.parse(body);

    const page = await createPaymentPage({
      organizationId: session.organizationId,
      ...input,
      actorId: session.userId,
    });

    return NextResponse.json({ page, publicUrl: `/p/pay/${page.slug}` }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "Failed to create payment page", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("sales:write");

    const schema = z.object({
      id: z.string().min(1),
      isActive: z.boolean().optional(),
      title: z.string().min(2).optional(),
      description: z.string().nullable().optional(),
      amount: z
        .string()
        .refine((v) => isValidDecimal(v, { min: 0 }), "Amount must be a valid non-negative number")
        .optional(),
      allowCustomAmount: z.boolean().optional(),
      taxRatePct: z
        .string()
        .refine((v) => isValidDecimal(v, { min: 0, max: 100 }), "Tax rate must be between 0 and 100")
        .optional(),
      hsnSacCode: z.string().nullable().optional(),
      upiVpa: z.string().nullable().optional(),
      brandColor: z.string().nullable().optional(),
      thankYouMessage: z.string().nullable().optional(),
      webhookUrl: z.string().nullable().optional(),
      isRetainerAdvance: z.boolean().optional(),
    });
    const input = schema.parse(await req.json());

    const updated = await updatePaymentPage({
      organizationId: session.organizationId,
      ...input,
      actorId: session.userId,
    });
    return NextResponse.json({ page: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update payment page", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const url = new URL(req.url);
    let id = url.searchParams.get("id") ?? "";
    if (!id) {
      const body = await req.json().catch(() => ({}));
      if (typeof body?.id === "string") id = body.id;
    }
    const schema = z.object({ id: z.string().min(1, "Payment page ID is required") });
    const parsed = schema.parse({ id });

    const result = await deletePaymentPage({
      organizationId: session.organizationId,
      id: parsed.id,
      actorId: session.userId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error, "Failed to delete payment page", 400);
  }
}
