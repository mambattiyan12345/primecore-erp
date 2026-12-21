import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, roundRate, sumMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";
import { TenantOwnershipError } from "@/lib/bot/company-guard";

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
  exchangeRate?: string;
  taxRatePct?: string;
  outputTaxAccountId?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, plan, customer] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { baseCurrencyCode: true },
      }),
      tx.subscriptionPlan.findFirst({
        where: { id: params.planId, organizationId: params.organizationId },
      }),
      tx.party.findFirst({
        where: { id: params.customerId, organizationId: params.organizationId },
      }),
    ]);

    if (!plan) {
      throw new TenantOwnershipError("Subscription plan does not belong to the active organization.");
    }
    if (!customer) {
      throw new TenantOwnershipError("Customer does not belong to the active organization.");
    }

    const startDt = new Date(params.startDate);
    const endDt = new Date(
      Date.UTC(
        startDt.getUTCFullYear(),
        startDt.getUTCMonth() + params.recognitionMonths,
        startDt.getUTCDate()
      )
    );

    // Resolve exchange rate for foreign-currency subscription plans (Ind AS 21 / AS 11)
    let resolvedRate = d(1);
    if (params.exchangeRate && d(params.exchangeRate).gt(0)) {
      resolvedRate = roundRate(params.exchangeRate);
    } else if (plan.currencyCode !== org.baseCurrencyCode) {
      const fxRow = await tx.exchangeRate.findFirst({
        where: {
          organizationId: params.organizationId,
          fromCurrency: plan.currencyCode,
          toCurrency: org.baseCurrencyCode,
          effectiveDate: { lte: startDt },
        },
        orderBy: { effectiveDate: "desc" },
      });
      if (fxRow && d(fxRow.rate.toString()).gt(0)) {
        resolvedRate = roundRate(fxRow.rate.toString());
      }
    }

    const totalContractValue = roundMoney(plan.price.toString(), 2);
    const taxRate = params.taxRatePct ? d(params.taxRatePct) : d(0);
    // GST Section 13 (Time of Supply of Services): upfront output tax is recognized immediately,
    // while net contract value (taxable revenue) is deferred across recognitionMonths.
    const upfrontTaxAmount = taxRate.gt(0)
      ? roundMoney(mulMoney(totalContractValue, divMoney(taxRate, 100, 6), 4), 2)
      : d(0);
    const grossBilledAmount = roundMoney(totalContractValue.plus(upfrontTaxAmount), 2);

    const subNumber = await generateDocumentNumber(params.organizationId, "SUBSCRIPTION", "SUB", tx);

    const voucherLines: Array<{
      accountId: string;
      partyRef: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [
      {
        accountId: customer.receivableAccountId ?? params.receivableOrBankAccountId,
        partyRef: customer.id,
        debitAmount: toDbDecimal(grossBilledAmount),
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
    ];

    if (upfrontTaxAmount.gt(0)) {
      let taxAccountId = params.outputTaxAccountId ?? null;
      if (!taxAccountId) {
        const defaultOutputTax = await tx.ledgerAccount.findFirst({
          where: {
            organizationId: params.organizationId,
            OR: [
              { code: { startsWith: "220" } },
              { name: { contains: "Output", mode: "insensitive" } },
              { name: { contains: "Tax Payable", mode: "insensitive" } },
            ],
          },
          orderBy: { code: "asc" },
          select: { id: true },
        });
        taxAccountId = defaultOutputTax?.id ?? null;
      }
      if (!taxAccountId) {
        throw new Error(
          "An output tax ledger account is required when billing a subscription with upfront GST/VAT."
        );
      }
      voucherLines.push({
        accountId: taxAccountId,
        partyRef: customer.id,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(upfrontTaxAmount),
        narration: `Upfront Output Tax @ ${taxRate.toFixed(2)}% (Sec 13 Time of Supply - ${subNumber})`,
      });
    }

    // Book initial unearned/deferred revenue liability (+ upfront GST/VAT if applicable)
    await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "SALES",
        postingDate: params.startDate,
        referenceNumber: subNumber,
        currencyCode: plan.currencyCode,
        exchangeRate: toDbDecimal(resolvedRate, 8),
        narration: `Subscription Contract ${subNumber} (Deferred Liability) - ${customer.name}`,
        postImmediately: true,
        sourceEntityType: "CustomerSubscription",
        lines: voucherLines,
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
    const [org, dueItems] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { baseCurrencyCode: true },
      }),
      tx.deferredRevenueRecognition.findMany({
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
        orderBy: { recognitionDate: "asc" },
      }),
    ]);

    if (dueItems.length === 0) {
      return { recognizedCount: 0, voucher: null };
    }

    // Batch-lookup original booking exchange rates for foreign-currency subscriptions
    const foreignSubNumbers = Array.from(
      new Set(
        dueItems
          .filter((i) => i.schedule.subscription.plan.currencyCode !== org.baseCurrencyCode)
          .map((i) => i.schedule.subscription.subscriptionNumber)
      )
    );
    const foreignCurrencies = Array.from(
      new Set(
        dueItems
          .map((i) => i.schedule.subscription.plan.currencyCode)
          .filter((c) => c !== org.baseCurrencyCode)
      )
    );

    const [bookingVouchers, latestRates] = await Promise.all([
      foreignSubNumbers.length > 0
        ? tx.voucher.findMany({
            where: {
              organizationId: params.organizationId,
              sourceEntityType: "CustomerSubscription",
              referenceNumber: { in: foreignSubNumbers },
            },
            select: { referenceNumber: true, exchangeRate: true },
          })
        : Promise.resolve([]),
      foreignCurrencies.length > 0
        ? tx.exchangeRate.findMany({
            where: {
              organizationId: params.organizationId,
              fromCurrency: { in: foreignCurrencies },
              toCurrency: org.baseCurrencyCode,
              effectiveDate: { lte: cutoff },
            },
            orderBy: { effectiveDate: "desc" },
          })
        : Promise.resolve([]),
    ]);

    const bookingRateBySubNo = new Map<string, ReturnType<typeof d>>();
    for (const bv of bookingVouchers) {
      if (bv.referenceNumber && d(bv.exchangeRate.toString()).gt(0)) {
        bookingRateBySubNo.set(bv.referenceNumber, roundRate(bv.exchangeRate.toString()));
      }
    }
    const latestRateByCurrency = new Map<string, ReturnType<typeof d>>();
    for (const r of latestRates) {
      if (!latestRateByCurrency.has(r.fromCurrency) && d(r.rate.toString()).gt(0)) {
        latestRateByCurrency.set(r.fromCurrency, roundRate(r.rate.toString()));
      }
    }

    const voucherLines: Array<{
      accountId: string;
      partyRef: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    // Accumulate recognizedToDate deltas per scheduleId so multi-month batches never overwrite earlier slices
    const scheduleAccumulator = new Map<
      string,
      { initialRecognized: ReturnType<typeof d>; batchDelta: ReturnType<typeof d> }
    >();

    for (const item of dueItems) {
      const sub = item.schedule.subscription;
      const sliceForeignAmt = d(item.recognitionAmount.toString());
      const rate =
        sub.plan.currencyCode === org.baseCurrencyCode
          ? d(1)
          : bookingRateBySubNo.get(sub.subscriptionNumber) ??
            latestRateByCurrency.get(sub.plan.currencyCode) ??
            d(1);
      const baseRecognitionAmt = roundMoney(mulMoney(sliceForeignAmt, rate, 4), 2);
      const amtStr = toDbDecimal(baseRecognitionAmt);

      voucherLines.push(
        {
          accountId: sub.plan.deferredAccountId,
          partyRef: sub.customerId,
          debitAmount: amtStr,
          creditAmount: "0.0000",
          narration: `Recognize Deferred Revenue (${sub.subscriptionNumber})`,
        },
        {
          accountId: sub.plan.revenueAccountId,
          partyRef: sub.customerId,
          debitAmount: "0.0000",
          creditAmount: amtStr,
          narration: `Earned Subscription Revenue (${sub.plan.name})`,
        }
      );

      const cur = scheduleAccumulator.get(item.scheduleId) ?? {
        initialRecognized: d(item.schedule.recognizedToDate.toString()),
        batchDelta: d(0),
      };
      cur.batchDelta = cur.batchDelta.plus(sliceForeignAmt);
      scheduleAccumulator.set(item.scheduleId, cur);
    }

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

    const now = new Date();
    await tx.deferredRevenueRecognition.updateMany({
      where: { id: { in: dueItems.map((i) => i.id) }, isRecognized: false },
      data: {
        isRecognized: true,
        voucherId: voucher.id,
        recognizedAt: now,
      },
    });

    for (const [scheduleId, acc] of scheduleAccumulator.entries()) {
      await tx.deferredRevenueSchedule.update({
        where: { id: scheduleId },
        data: {
          recognizedToDate: toDbDecimal(roundMoney(acc.initialRecognized.plus(acc.batchDelta), 2)),
        },
      });
    }

    return { recognizedCount: dueItems.length, voucher };
  });
}
