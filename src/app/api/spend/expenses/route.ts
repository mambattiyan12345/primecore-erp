import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, roundMoney, toDbDecimal } from "@/lib/decimal";
import { submitExpenseClaim } from "@/lib/erp/spend-service";
import { createAndPostSalesInvoice } from "@/lib/erp/o2c-service";
import { ensureSuiteLedgerAccount } from "@/lib/accounting/chart-of-accounts";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";

export async function GET() {
  try {
    const session = await requireSession("accounting:read", { readOnly: true });
    const [categories, claims, cards, trips] = await Promise.all([
      prisma.expenseCategory.findMany({
        where: { organizationId: session.organizationId },
        include: { account: { select: { code: true, name: true } } },
        orderBy: { code: "asc" },
      }),
      prisma.expenseClaim.findMany({
        where: { organizationId: session.organizationId },
        include: {
          claimant: { select: { fullName: true } },
          lines: { include: { category: true } },
          voucher: {
            select: {
              voucherNumber: true,
              lines: {
                select: {
                  baseDebit: true,
                  account: { select: { code: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.corporateCard.findMany({
        where: { organizationId: session.organizationId },
        include: { transactions: { orderBy: { txnDate: "desc" }, take: 20 } },
      }),
      prisma.travelTrip.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { startDate: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({ categories, claims, cards, trips });
  } catch (error) {
    return handleApiError(error, "Failed to fetch spend data", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "CATEGORY") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        accountId: z.string().min(1),
        policyLimit: z.string().optional(),
      });
      const input = schema.parse(body);
      const ownedAccount = await prisma.ledgerAccount.findFirst({
        where: { id: input.accountId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!ownedAccount) {
        throw new TenantOwnershipError(
          "Ledger account does not belong to the active organization."
        );
      }
      const category = await prisma.expenseCategory.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim(),
          name: input.name.trim(),
          accountId: ownedAccount.id,
          policyLimit: input.policyLimit ? toDbDecimal(input.policyLimit) : null,
        },
      });
      return NextResponse.json({ category }, { status: 201 });
    }

    if (body.kind === "CLAIM") {
      const schema = z.object({
        claimDate: z.string().min(1),
        currencyCode: z.string().default("INR"),
        costCentreId: z.string().nullable().optional(),
        settlementAccountId: z.string().min(1),
        inputTaxAccountId: z.string().nullable().optional(),
        blockedItcAccountId: z.string().nullable().optional(),
        notes: z.string().optional(),
        lines: z
          .array(
            z.object({
              categoryId: z.string().min(1),
              expenseDate: z.string().min(1),
              merchant: z.string().min(1),
              description: z.string().optional(),
              amount: z.string().refine((v) => d(v).gt(0)),
              taxAmount: z.string().optional(),
              isItcBlocked17_5: z.boolean().optional(),
              receiptRef: z.string().optional(),
            })
          )
          .min(1),
      });
      const input = schema.parse(body);
      const claim = await submitExpenseClaim({
        organizationId: session.organizationId,
        claimantId: session.userId,
        ...input,
      });
      return NextResponse.json({ claim }, { status: 201 });
    }

    if (body.kind === "CARD") {
      const schema = z.object({
        cardLabel: z.string().min(2),
        last4: z.string().length(4),
        holderName: z.string().min(2),
        monthlyLimit: z.string().refine((v) => d(v).gt(0)),
      });
      const input = schema.parse(body);
      const card = await prisma.corporateCard.create({
        data: {
          organizationId: session.organizationId,
          cardLabel: input.cardLabel,
          last4: input.last4,
          holderName: input.holderName,
          monthlyLimit: toDbDecimal(input.monthlyLimit),
        },
      });
      return NextResponse.json({ card }, { status: 201 });
    }

    if (body.kind === "CARD_TXN") {
      const schema = z.object({
        cardId: z.string().min(1),
        txnDate: z.string().min(1),
        merchant: z.string().min(1),
        amount: z.string().refine((v) => d(v).gt(0)),
        currencyCode: z.string().default("INR"),
      });
      const input = schema.parse(body);
      const ownedCard = await prisma.corporateCard.findFirst({
        where: { id: input.cardId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!ownedCard) {
        throw new TenantOwnershipError(
          "Corporate card does not belong to the active organization."
        );
      }
      const txn = await prisma.corporateCardTransaction.create({
        data: {
          cardId: ownedCard.id,
          txnDate: new Date(input.txnDate),
          merchant: input.merchant,
          amount: toDbDecimal(input.amount),
          currencyCode: input.currencyCode,
        },
      });
      return NextResponse.json({ transaction: txn }, { status: 201 });
    }

    if (body.kind === "TRIP") {
      const schema = z.object({
        employeeName: z.string().min(2),
        destination: z.string().min(2),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        estimatedBudget: z.string().refine((v) => {
          try {
            return d(v).gte(0);
          } catch {
            return false;
          }
        }, "Estimated budget must be >= 0"),
      });
      const input = schema.parse(body);
      // Single atomic transaction: never burn document sequence numbers outside the insert tx
      const trip = await prisma.$transaction(async (tx) => {
        const tripNumber = await generateDocumentNumber(
          session.organizationId,
          "TRAVEL_TRIP",
          "TRP",
          tx
        );
        const created = await tx.travelTrip.create({
          data: {
            organizationId: session.organizationId,
            tripNumber,
            employeeName: input.employeeName,
            destination: input.destination,
            startDate: new Date(input.startDate),
            endDate: new Date(input.endDate),
            estimatedBudget: toDbDecimal(input.estimatedBudget),
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "TravelTrip",
            entityId: created.id,
            action: "CREATE",
            nextJson: {
              tripNumber: created.tripNumber,
              employeeName: created.employeeName,
              destination: created.destination,
              estimatedBudget: created.estimatedBudget.toString(),
            },
            reason: `Logged travel trip ${created.tripNumber} to ${created.destination}`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ trip }, { status: 201 });
    }

    if (body.kind === "REBILL_CUSTOMER") {
      const schema = z.object({
        claimId: z.string().min(1),
        customerId: z.string().min(1),
        taxRatePct: z
          .string()
          .default("18")
          .refine((v) => {
            try {
              return d(v).gte(0) && d(v).lte(100);
            } catch {
              return false;
            }
          }, "Tax rate must be between 0 and 100"),
        invoiceDate: z.string().optional(),
      });
      const input = schema.parse(body);

      const invoice = await prisma.$transaction(async (tx) => {
        const [org, claim, customer] = await Promise.all([
          tx.organization.findUniqueOrThrow({
            where: { id: session.organizationId },
            select: { baseCurrencyCode: true },
          }),
          tx.expenseClaim.findFirst({
            where: { id: input.claimId, organizationId: session.organizationId },
            include: { lines: { include: { category: true } } },
          }),
          tx.party.findFirst({
            where: { id: input.customerId, organizationId: session.organizationId },
            select: { id: true, name: true, currencyCode: true },
          }),
        ]);
        if (!claim) {
          throw new TenantOwnershipError("Expense claim does not belong to the active organization.");
        }
        if (claim.status === "REJECTED") {
          throw new Error(`Expense claim ${claim.claimNumber} is ${claim.status} and cannot be rebilled.`);
        }
        if (!customer) {
          throw new TenantOwnershipError("Customer does not belong to the active organization.");
        }

        const invDateStr = input.invoiceDate ?? new Date().toISOString().slice(0, 10);
        let exchangeRate = "1";
        if (claim.currencyCode !== org.baseCurrencyCode) {
          const fx = await tx.exchangeRate.findFirst({
            where: {
              organizationId: session.organizationId,
              fromCurrency: claim.currencyCode,
              toCurrency: org.baseCurrencyCode,
              effectiveDate: { lte: new Date(invDateStr) },
            },
            orderBy: { effectiveDate: "desc" },
          });
          if (fx && d(fx.rate.toString()).gt(0)) {
            exchangeRate = fx.rate.toString();
          }
        }

        const [arAcc, revAcc, taxAcc] = await Promise.all([
          ensureSuiteLedgerAccount(tx, session.organizationId, "1100"),
          ensureSuiteLedgerAccount(tx, session.organizationId, "4000"),
          ensureSuiteLedgerAccount(tx, session.organizationId, "2100"),
        ]);

        const lines = claim.lines.map((l) => ({
          itemCode: l.category.code,
          description: `Reimbursable Expense (${claim.claimNumber}): ${l.category.name} — ${l.merchant}`,
          hsnSacCode: "998399",
          quantity: "1",
          unitPrice: roundMoney(l.amount.toString(), 2).toFixed(2),
          taxRatePct: input.taxRatePct,
        }));

        const postedInvoice = await createAndPostSalesInvoice(
          {
            organizationId: session.organizationId,
            customerId: customer.id,
            invoiceDate: invDateStr,
            currencyCode: claim.currencyCode,
            exchangeRate,
            receivableAccountId: arAcc.id,
            revenueAccountId: revAcc.id,
            outputTaxAccountId: taxAcc.id,
            lines,
            actorId: session.userId,
          },
          tx
        );

        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "ExpenseClaim",
            entityId: claim.id,
            action: "UPDATE",
            nextJson: {
              rebilledInvoiceId: postedInvoice.id,
              rebilledInvoiceNumber: postedInvoice.invoiceNumber,
              customerId: customer.id,
              customerName: customer.name,
            },
            reason: `Rebilled expense claim ${claim.claimNumber} to ${customer.name} via ${postedInvoice.invoiceNumber}`,
            actorId: session.userId,
          },
          tx
        );

        return postedInvoice;
      });

      return NextResponse.json({ invoice }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported spend operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Spend operation failed", 400);
  }
}
