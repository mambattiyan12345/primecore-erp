import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import {
  createSignEnvelope,
  ELECTRONIC_SIGNATURE_DISCLOSURE,
  transitionSignEnvelopeStatus,
} from "@/lib/suites/finance-commerce-service";

export async function GET() {
  try {
    const session = await requireSession("sign:operate", { readOnly: true });
    const [envelopes, documents, quotes, invoices, purchaseOrders] = await Promise.all([
      prisma.signEnvelope.findMany({
        where: { organizationId: session.organizationId },
        include: {
          recipients: { orderBy: { routingOrder: "asc" } },
          documentFile: { select: { id: true, fileName: true, mimeType: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.documentFile.findMany({
        where: { organizationId: session.organizationId },
        select: { id: true, fileName: true, folder: true, mimeType: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.salesQuote.findMany({
        where: { organizationId: session.organizationId },
        select: { id: true, quoteNumber: true, customer: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.salesInvoice.findMany({
        where: { organizationId: session.organizationId },
        select: { id: true, invoiceNumber: true, customer: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.purchaseOrder.findMany({
        where: { organizationId: session.organizationId },
        select: { id: true, poNumber: true, vendor: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({
      envelopes,
      documents,
      quotes,
      invoices,
      purchaseOrders,
      disclosure: ELECTRONIC_SIGNATURE_DISCLOSURE,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load sign envelopes", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sign:operate");
    const body = await req.json();

    if (body.kind === "CREATE") {
      const schema = z.object({
        title: z.string().min(2),
        documentFileId: z.string().nullable().optional(),
        sourceEntityType: z
          .enum(["SalesQuote", "SalesInvoice", "PurchaseOrder", "DocumentFile"])
          .nullable()
          .optional(),
        sourceEntityId: z.string().nullable().optional(),
        documentSummary: z.string().nullable().optional(),
        signingOrder: z.enum(["SEQUENTIAL", "PARALLEL"]).default("SEQUENTIAL"),
        expiresAt: z.string().nullable().optional(),
        sendImmediately: z.boolean().default(true),
        recipients: z
          .array(
            z.object({
              name: z.string().min(2),
              email: z.string().email(),
              role: z.enum(["SIGNER", "APPROVER", "CC"]).default("SIGNER"),
              routingOrder: z.coerce.number().int().positive().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const envelope = await createSignEnvelope({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
        actorName: session.fullName,
      });
      return NextResponse.json({ envelope }, { status: 201 });
    }

    if (body.kind === "SEND" || body.kind === "VOID") {
      const schema = z.object({
        envelopeId: z.string().min(1),
        reason: z.string().optional(),
      });
      const input = schema.parse(body);
      const envelope = await transitionSignEnvelopeStatus({
        organizationId: session.organizationId,
        envelopeId: input.envelopeId,
        action: body.kind,
        reason: input.reason,
        actorId: session.userId,
        actorName: session.fullName,
      });
      return NextResponse.json({ envelope });
    }

    return NextResponse.json({ error: "Unsupported sign operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Sign operation failed", 400);
  }
}
