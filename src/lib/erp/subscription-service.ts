import { prisma } from "@/lib/db";
import { d, divMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";

/**
 * Pure helper to split a total contract value evenly across N months with
 * exact penny remainder reconciliation on the final slice.
 */
export function buildDeferredRevenueSlices(
  totalAmount: string,
  months: number,
  startDate: Date
): Array<{ recognitionDate: Date; amount: string }> {
  if (months < 1) throw new Error("Months must be >= 1");
  const total = roundMoney(totalAmount, 2);
  const perMonth = roundMoney(divMoney(total, months, 4), 2);
  const slices: Array<{ recognitionDate: Date; amount: string }> = [];

  for (let i = 0; i < months; i++) {
    const dt = new Date(
      Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + i, startDate.getUTCDate())
    );
    if (i === months - 1) {
      const allocatedSoFar = sumMoney(slices.map((s) => s.amount));
      const remainder = roundMoney(total.minus(allocatedSoFar), 2);
      slices.push({ recognitionDate: dt, amount: remainder.toFixed(2) });
    } else {
      slices.push({ recognitionDate: dt, amount: perMonth.toFixed(2) });
    }
  }
  return slices;
}

export async function createCustomerSubscription(params: {
  organizationId: string;
  customerId: string;
  planId: string;
  startDate: string;
  recognitionMonths: number;
  receivableOrBankAccountId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const plan = await tx.subscriptionPlan.findFirstOrThrow({
      where: { id: params.planId, organizationId: params.organizationId },
    });
    const customer = await tx.party.findFirstOrThrow({
      where: { id: params.customerId, organizationId: params.organizationId },
    });

    const startDt = new Date(params.startDate);
    const endDt = new Date(
      Date.UTC(
        startDt.getUTCFullYear(),
        startDt.getUTCMonth() + params.recognitionMonths,
        startDt.getUTCDate()
      )
    );
    const totalContractValue = roundMoney(plan.price.toString(), 2);
    const subNumber = await generateDocumentNumber(params.organizationId, "SUBSCRIPTION", "SUB", tx);

    // Book initial unearned/deferred revenue liability
    await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "SALES",
        postingDate: params.startDate,
        referenceNumber: subNumber,
        currencyCode: plan.currencyCode,
        exchangeRate: "1",
        narration: `Subscription Contract ${subNumber} (Deferred Liability) - ${customer.name}`,
        postImmediately: true,
        sourceEntityType: "CustomerSubscription",
        lines: [
          {
            accountId: customer.receivableAccountId ?? params.receivableOrBankAccountId,
            partyRef: customer.id,
            debitAmount: toDbDecimal(totalContractValue),
            creditAmount: "0.0000",
            narration: `Subscription Receivable (${subNumber})`,
          },
          {
            accountId: plan.deferredAccountId,
            partyRef: customer.id,
            debitAmount: "0.0000",
            creditAmount: toDbDecimal(totalContractValue),
            narration: `Unearned / Deferred Revenue (${plan.name})`,
          },
        ],
      },
      params.actorId,
      tx
    );

    const slices = buildDeferredRevenueSlices(
      totalContractValue.toFixed(2),
      params.recognitionMonths,
      startDt
    );

    const subscription = await tx.customerSubscription.create({
      data: {
        organizationId: params.organizationId,
        subscriptionNumber: subNumber,
        customerId: customer.id,
        planId: plan.id,
        startDate: startDt,
        endDate: endDt,
        totalContractValue: toDbDecimal(totalContractValue),
        schedules: {
          create: {
            recognitionMonths: params.recognitionMonths,
            totalDeferred: toDbDecimal(totalContractValue),
            recognitions: {
              create: slices.map((s) => ({
                recognitionDate: s.recognitionDate,
                recognitionAmount: toDbDecimal(s.amount),
              })),
            },
          },
        },
      },
      include: {
        customer: true,
        plan: true,
        schedules: { include: { recognitions: { orderBy: { recognitionDate: "asc" } } } },
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "CustomerSubscription",
        entityId: subscription.id,
        action: "CREATE",
        nextJson: subscription,
        reason: `Activated subscription ${subNumber} with ${params.recognitionMonths}-month deferred schedule`,
        actorId: params.actorId,
      },
      tx
    );

    return subscription;
  }, { maxWait: 10000, timeout: 30000 });
}

export async function recognizeDueDeferredRevenue(params: {
  organizationId: string;
  asOfDate: string;
  actorId: string;
}) {
  const cutoff = new Date(params.asOfDate);

  return prisma.$transaction(async (tx) => {
    const dueItems = await tx.deferredRevenueRecognition.findMany({
      where: {
        isRecognized: false,
        recognitionDate: { lte: cutoff },
        schedule: {
          subscription: { organizationId: params.organizationId, status: "ACTIVE" },
        },
      },
      include: {
        schedule: {
          include: {
            subscription: {
              include: { plan: true, customer: true },
            },
          },
        },
      },
    });

    if (dueItems.length === 0) {
      return { recognizedCount: 0, voucher: null };
    }

    const voucherLines: Array<{
      accountId: string;
      partyRef: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    for (const item of dueItems) {
      const sub = item.schedule.subscription;
      const amt = toDbDecimal(item.recognitionAmount.toString());
      voucherLines.push(
        {
          accountId: sub.plan.deferredAccountId,
          partyRef: sub.customerId,
          debitAmount: amt,
          creditAmount: "0.0000",
          narration: `Recognize Deferred Revenue (${sub.subscriptionNumber})`,
        },
        {
          accountId: sub.plan.revenueAccountId,
          partyRef: sub.customerId,
          debitAmount: "0.0000",
          creditAmount: amt,
          narration: `Earned Subscription Revenue (${sub.plan.name})`,
        }
      );
    }

    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "DEF_REV",
        postingDate: params.asOfDate,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Deferred Revenue Recognition Batch (${dueItems.length} schedules)`,
        postImmediately: true,
        sourceEntityType: "DeferredRevenueRecognition",
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    for (const item of dueItems) {
      await tx.deferredRevenueRecognition.update({
        where: { id: item.id },
        data: {
          isRecognized: true,
          voucherId: voucher.id,
          recognizedAt: new Date(),
        },
      });
      await tx.deferredRevenueSchedule.update({
        where: { id: item.scheduleId },
        data: {
          recognizedToDate: toDbDecimal(
            d(item.schedule.recognizedToDate.toString()).plus(item.recognitionAmount.toString())
          ),
        },
      });
    }

    return { recognizedCount: dueItems.length, voucher };
  });
}
