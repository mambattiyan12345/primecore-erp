import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { d, roundMoney, sumMoney } from "@/lib/decimal";
import {
  capturePaymentTransaction,
  refundPaymentTransaction,
  settleClearingPayoutBatch,
  SIMULATED_CAPTURE_LABEL,
} from "@/lib/suites/finance-commerce-service";

export async function GET() {
  try {
    const session = await requireSession("accounting:read", { readOnly: true });
    const [transactions, bankAccounts, openInvoices, customers] = await Promise.all([
      prisma.paymentTransaction.findMany({
        where: { organizationId: session.organizationId },
        include: {
          customer: { select: { id: true, name: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true, status: true, balanceDue: true } },
          paymentPage: { select: { id: true, slug: true, title: true } },
          voucher: { select: { id: true, voucherNumber: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.ledgerAccount.findMany({
        where: { organizationId: session.organizationId, isBankOrCash: true, isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      }),
      prisma.salesInvoice.findMany({
        where: {
          organizationId: session.organizationId,
          status: { in: ["POSTED", "PARTIAL"] },
        },
        include: { customer: { select: { id: true, name: true } } },
        orderBy: { invoiceDate: "desc" },
        take: 50,
      }),
      prisma.party.findMany({
        where: { organizationId: session.organizationId, partyType: { in: ["CUSTOMER", "BOTH"] } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
        take: 100,
      }),
    ]);

    const captured = transactions.filter((t) => t.status === "CAPTURED");
    const settled = transactions.filter((t) => t.status === "SETTLED");
    const refunded = transactions.filter((t) => t.status === "REFUNDED");

    const kpis = {
      grossVolume: roundMoney(
        sumMoney(transactions.filter((t) => t.status !== "REFUNDED").map((t) => t.grossAmount.toString())),
        2
      ).toFixed(2),
      gatewayFees: roundMoney(
        sumMoney(transactions.filter((t) => t.status !== "REFUNDED").map((t) => t.gatewayFee.toString())),
        2
      ).toFixed(2),
      feeItcTotal: roundMoney(
        sumMoney(transactions.filter((t) => t.status !== "REFUNDED").map((t) => t.gatewayFeeTax.toString())),
        2
      ).toFixed(2),
      pendingClearingNet: roundMoney(
        sumMoney(captured.map((t) => t.netSettlement.toString())),
        2
      ).toFixed(2),
      settledNetTotal: roundMoney(
        sumMoney(settled.map((t) => t.netSettlement.toString())),
        2
      ).toFixed(2),
      refundedTotal: roundMoney(
        sumMoney(refunded.map((t) => t.grossAmount.toString())),
        2
      ).toFixed(2),
      capturedCount: captured.length,
      settledCount: settled.length,
      refundedCount: refunded.length,
    };

    return NextResponse.json({
      transactions,
      bankAccounts,
      openInvoices,
      customers,
      kpis,
      captureModeLabel: SIMULATED_CAPTURE_LABEL,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load payments ledger", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "CAPTURE") {
      const schema = z.object({
        sourceType: z
          .enum(["CHECKOUT", "INVOICE", "COMMERCE", "RETAINER", "BOOKING", "EVENT", "COURSE", "DONATION", "MANUAL"])
          .default("MANUAL"),
        salesInvoiceId: z.string().nullable().optional(),
        customerId: z.string().nullable().optional(),
        paymentPageId: z.string().nullable().optional(),
        method: z.enum(["UPI", "CARD", "NETBANKING", "WALLET", "BANK_TRANSFER", "CASH"]).default("UPI"),
        grossAmount: z.string().refine((v) => {
          try {
            return d(v).gt(0);
          } catch {
            return false;
          }
        }, "Gross amount must be a valid number > 0"),
        feePct: z
          .string()
          .refine((v) => {
            try {
              return d(v).gte(0) && d(v).lte(100);
            } catch {
              return false;
            }
          }, "Fee % must be between 0 and 100")
          .optional(),
        feeFlat: z
          .string()
          .refine((v) => {
            try {
              return d(v).gte(0);
            } catch {
              return false;
            }
          }, "Flat fee must be >= 0")
          .optional(),
        feeTaxRatePct: z
          .string()
          .refine((v) => {
            try {
              return d(v).gte(0) && d(v).lte(100);
            } catch {
              return false;
            }
          }, "Fee tax rate must be between 0 and 100")
          .optional(),
        isInterStateFee: z.boolean().optional(),
        isInterStateSupply: z.boolean().optional(),
        taxRatePct: z
          .string()
          .refine((v) => {
            try {
              return d(v).gte(0) && d(v).lte(100);
            } catch {
              return false;
            }
          }, "Output tax rate must be between 0 and 100")
          .optional(),
        isRetainerAdvance: z.boolean().optional(),
        currencyCode: z.string().min(3).max(5).optional(),
        gatewayRef: z.string().nullable().optional(),
        payerName: z.string().nullable().optional(),
        payerEmail: z.string().nullable().optional(),
        paymentDate: z.string().optional(),
      });
      const input = schema.parse(body);
      const result = await capturePaymentTransaction({
        organizationId: session.organizationId,
        ...input,
        captureMode: SIMULATED_CAPTURE_LABEL,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "SETTLE_BATCH") {
      const schema = z.object({
        transactionIds: z.array(z.string().min(1)).min(1),
        bankAccountId: z.string().nullable().optional(),
        settlementDate: z.string().optional(),
        batchRef: z.string().optional(),
      });
      const input = schema.parse(body);
      const result = await settleClearingPayoutBatch({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "REFUND") {
      const schema = z.object({
        transactionId: z.string().min(1),
        reason: z.string().optional(),
        refundDate: z.string().optional(),
        refundMode: z.enum(["PAYMENT", "CREDIT_NOTE"]).default("PAYMENT"),
        refundFromAccountId: z.string().nullable().optional(),
      });
      const input = schema.parse(body);
      const result = await refundPaymentTransaction({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported payment action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Payment operation failed", 400);
  }
}
