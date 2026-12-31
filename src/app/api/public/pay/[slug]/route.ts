import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { d } from "@/lib/decimal";
import {
  capturePaymentTransaction,
  generateUpiPaymentUri,
  SIMULATED_CAPTURE_LABEL,
} from "@/lib/suites/finance-commerce-service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const page = await prisma.paymentPage.findUnique({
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
        salesInvoice: {
          select: { invoiceNumber: true, balanceDue: true, status: true },
        },
        subscriptionPlan: {
          select: { code: true, name: true, billingInterval: true, price: true },
        },
        fund: {
          select: { code: true, name: true },
        },
      },
    });

    if (!page || !page.isActive) {
      return NextResponse.json({ error: "Payment page not found or inactive." }, { status: 404 });
    }

    const branding =
      page.brandingJson && typeof page.brandingJson === "object" && !Array.isArray(page.brandingJson)
        ? (page.brandingJson as Record<string, unknown>)
        : {};

    const upiVpa = typeof branding.upiVpa === "string" ? branding.upiVpa : null;
    const isAlreadySettled = Boolean(
      page.salesInvoice &&
        (page.salesInvoice.status === "PAID" ||
          page.salesInvoice.status === "CANCELLED" ||
          d(page.salesInvoice.balanceDue.toString()).lte(0))
    );
    const effectiveAmount = page.salesInvoice
      ? isAlreadySettled
        ? "0.00"
        : page.salesInvoice.balanceDue.toString()
      : page.amount.toString();

    const upiUri = isAlreadySettled
      ? null
      : generateUpiPaymentUri({
          vpa: upiVpa,
          payeeName: page.organization.name,
          amount: d(effectiveAmount).gt(0) ? effectiveAmount : null,
          currencyCode: page.currencyCode,
          note: page.title,
        });

    return NextResponse.json({
      page: {
        id: page.id,
        slug: page.slug,
        title: page.title,
        description: page.description,
        pageType: page.pageType,
        amount: effectiveAmount,
        currencyCode: page.currencyCode,
        allowCustomAmount: page.allowCustomAmount && !page.salesInvoice,
        taxRatePct: page.taxRatePct.toString(),
        hsnSacCode: page.hsnSacCode,
        organizationName: page.organization.name,
        organizationStatus: page.organization.status,
        isLocked: page.organization.status !== "ACTIVE",
        isAlreadySettled,
        invoiceStatus: page.salesInvoice?.status ?? null,
        invoiceNumber: page.salesInvoice?.invoiceNumber ?? null,
        planName: page.subscriptionPlan?.name ?? null,
        fundName: page.fund?.name ?? null,
        upiVpa,
        upiUri,
        brandColor: typeof branding.brandColor === "string" ? branding.brandColor : "#4F46E5",
        thankYouMessage:
          typeof branding.thankYouMessage === "string"
            ? branding.thankYouMessage
            : "Thank you for your payment!",
        captureModeLabel: SIMULATED_CAPTURE_LABEL,
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load payment page", 500);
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

    const schema = z.object({
      payerName: z.string().min(2, "Please enter your name"),
      payerEmail: z.string().email("Please enter a valid email"),
      amount: z.string().optional(),
      method: z.enum(["UPI", "CARD", "NETBANKING", "WALLET", "BANK_TRANSFER"]).default("UPI"),
      gatewayRef: z.string().optional(),
    });
    const input = schema.parse(body);

    const page = await prisma.paymentPage.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, status: true } },
        salesInvoice: { select: { id: true, invoiceNumber: true, balanceDue: true, status: true } },
      },
    });

    if (!page || !page.isActive) {
      return NextResponse.json({ error: "Payment page not found or inactive." }, { status: 404 });
    }

    // Explicitly enforce 423 Locked when organization is SHUT or ARCHIVED
    assertActiveOrganizationForMutation(
      page.organization.status,
      "Public hosted payment capture"
    );

    if (page.salesInvoice) {
      if (
        page.salesInvoice.status === "CANCELLED" ||
        page.salesInvoice.status === "PAID" ||
        d(page.salesInvoice.balanceDue.toString()).lte(0)
      ) {
        return NextResponse.json(
          {
            error: `Invoice ${page.salesInvoice.invoiceNumber ?? ""} is already ${page.salesInvoice.status === "CANCELLED" ? "cancelled" : "fully settled"}.`,
          },
          { status: 400 }
        );
      }
    }

    const grossAmount =
      page.allowCustomAmount && !page.salesInvoice
        ? input.amount ?? page.amount.toString()
        : page.salesInvoice
        ? page.salesInvoice.balanceDue.toString()
        : page.amount.toString();

    let parsedGross: ReturnType<typeof d>;
    try {
      parsedGross = d(grossAmount);
    } catch {
      return NextResponse.json({ error: "Payment amount must be a valid number." }, { status: 400 });
    }
    if (parsedGross.lte(0)) {
      return NextResponse.json({ error: "Payment amount must be greater than zero." }, { status: 400 });
    }

    const sourceType =
      page.pageType === "INVOICE_SETTLEMENT"
        ? "INVOICE"
        : page.pageType === "DONATION"
        ? "DONATION"
        : "CHECKOUT";

    const result = await capturePaymentTransaction({
      organizationId: page.organizationId,
      sourceType,
      sourceId: page.id,
      paymentPageId: page.id,
      salesInvoiceId: page.salesInvoiceId,
      method: input.method,
      grossAmount,
      currencyCode: page.currencyCode,
      taxRatePct: page.taxRatePct.toString(),
      payerName: input.payerName,
      payerEmail: input.payerEmail,
      gatewayRef: input.gatewayRef,
      captureMode: SIMULATED_CAPTURE_LABEL,
    });

    return NextResponse.json(
      {
        receipt: {
          txnNumber: result.transaction.txnNumber,
          gatewayRef: result.transaction.gatewayRef,
          grossAmount: result.transaction.grossAmount.toString(),
          currencyCode: result.transaction.currencyCode,
          method: result.transaction.method,
          status: result.transaction.status,
          captureMode: SIMULATED_CAPTURE_LABEL,
          voucherNumber: result.voucher.voucherNumber,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Public payment capture failed", 400);
  }
}
