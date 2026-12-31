import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, roundRate, sumMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { recordEditLog } from "@/lib/governance/edit-log";
import { TenantOwnershipError } from "@/lib/bot/company-guard";

export interface SubscriptionAddonInput {
  addonId: string;
  quantity?: number;
}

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
  addonIds?: string[];
  addons?: SubscriptionAddonInput[];
  couponCode?: string | null;
  prorationDays?: number | null;
  cycleDays?: number | null;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, plan, customer, settlementAccount] = await Promise.all([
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
      tx.ledgerAccount.findFirst({
        where: { id: params.receivableOrBankAccountId, organizationId: params.organizationId },
        select: { id: true },
      }),
    ]);

    if (!plan) {
      throw new TenantOwnershipError("Subscription plan does not belong to the active organization.");
    }
    if (!customer) {
      throw new TenantOwnershipError("Customer does not belong to the active organization.");
    }
    if (!settlementAccount) {
      throw new TenantOwnershipError(
        "Receivable or bank ledger account does not belong to the active organization."
      );
    }

    // Verify plan GL accounts belong to the active organization
    const planLedgerIds = Array.from(new Set([plan.revenueAccountId, plan.deferredAccountId]));
    const ownedPlanLedgers = await tx.ledgerAccount.findMany({
      where: { organizationId: params.organizationId, id: { in: planLedgerIds } },
      select: { id: true },
    });
    if (ownedPlanLedgers.length !== planLedgerIds.length) {
      throw new TenantOwnershipError(
        "Subscription plan revenue or deferred ledger account does not belong to the active organization."
      );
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

    // Compute Subscription Addons (strictly tenant-scoped)
    const normalizedAddons: Array<{ addonId: string; quantity: number }> = [];
    for (const id of params.addonIds ?? []) {
      if (id.trim()) normalizedAddons.push({ addonId: id.trim(), quantity: 1 });
    }
    for (const a of params.addons ?? []) {
      if (a.addonId.trim()) {
        const qty = Number.isFinite(a.quantity) && (a.quantity ?? 0) > 0 ? Math.trunc(a.quantity!) : 1;
        normalizedAddons.push({ addonId: a.addonId.trim(), quantity: qty });
      }
    }

    let addonsTotal = d(0);
    const appliedAddonSummaries: Array<{ code: string; name: string; quantity: number; total: string }> = [];
    if (normalizedAddons.length > 0) {
      const uniqueIds = Array.from(new Set(normalizedAddons.map((a) => a.addonId)));
      const dbAddons = await tx.subscriptionAddon.findMany({
        where: { organizationId: params.organizationId, id: { in: uniqueIds } },
      });
      if (dbAddons.length !== uniqueIds.length) {
        throw new TenantOwnershipError(
          "One or more subscription addons do not belong to the active organization."
        );
      }
      const addonById = new Map(dbAddons.map((a) => [a.id, a]));
      for (const reqAddon of normalizedAddons) {
        const dbAddon = addonById.get(reqAddon.addonId)!;
        const lineTotal = roundMoney(mulMoney(dbAddon.unitPrice.toString(), reqAddon.quantity, 4), 2);
        addonsTotal = addonsTotal.plus(lineTotal);
        appliedAddonSummaries.push({
          code: dbAddon.code,
          name: dbAddon.name,
          quantity: reqAddon.quantity,
          total: lineTotal.toFixed(2),
        });
      }
      addonsTotal = roundMoney(addonsTotal, 2);
    }

    const grossSubtotal = roundMoney(d(plan.price.toString()).plus(addonsTotal), 2);

    // Apply optional Coupon discount with atomic redemption limit check
    let discountAmount = d(0);
    let appliedCouponCode: string | null = null;
    if (params.couponCode && params.couponCode.trim()) {
      const normalizedCouponCode = params.couponCode.trim().toUpperCase();
      const coupon = await tx.coupon.findFirst({
        where: { organizationId: params.organizationId, code: normalizedCouponCode },
      });
      if (!coupon || !coupon.isActive) {
        throw new Error(`Coupon "${normalizedCouponCode}" is invalid or inactive.`);
      }
      if (coupon.validUntil && coupon.validUntil.getTime() < startDt.getTime()) {
        throw new Error(`Coupon "${normalizedCouponCode}" has expired.`);
      }
      if (coupon.redemptionCount >= coupon.maxRedemptions) {
        throw new Error(`Coupon "${normalizedCouponCode}" has reached its maximum redemptions.`);
      }

      const claimed = await tx.coupon.updateMany({
        where: {
          id: coupon.id,
          organizationId: params.organizationId,
          isActive: true,
          redemptionCount: { lt: coupon.maxRedemptions },
        },
        data: { redemptionCount: { increment: 1 } },
      });
      if (claimed.count === 0) {
        throw new Error(`Coupon "${normalizedCouponCode}" could not be redeemed.`);
      }

      if (coupon.discountType === "PERCENT") {
        const pct = d(coupon.discountValue.toString());
        discountAmount = roundMoney(mulMoney(grossSubtotal, divMoney(pct, 100, 6), 4), 2);
      } else {
        discountAmount = roundMoney(coupon.discountValue.toString(), 2);
      }
      if (discountAmount.gt(grossSubtotal)) {
        discountAmount = grossSubtotal;
      }
      appliedCouponCode = coupon.code;
    }

    const netAfterDiscount = roundMoney(grossSubtotal.minus(discountAmount), 2);
    let prorationAdjustment = d(0);
    let totalContractValue = netAfterDiscount;
    if (
      params.prorationDays !== undefined &&
      params.prorationDays !== null &&
      params.cycleDays !== undefined &&
      params.cycleDays !== null
    ) {
      const pDays = Math.trunc(params.prorationDays);
      const cDays = Math.trunc(params.cycleDays);
      if (pDays < 1 || cDays < 1 || pDays > cDays) {
        throw new Error("Proration days must be between 1 and cycle days.");
      }
      if (pDays < cDays && netAfterDiscount.gt(0)) {
        const oneCycleValue = divMoney(netAfterDiscount, params.recognitionMonths, 6);
        const proratedFirstCycle = roundMoney(
          mulMoney(oneCycleValue, divMoney(pDays, cDays, 8), 4),
          2
        );
        const fullCycleRounded = roundMoney(oneCycleValue, 2);
        prorationAdjustment = roundMoney(fullCycleRounded.minus(proratedFirstCycle), 2);
        if (prorationAdjustment.lt(0)) prorationAdjustment = d(0);
        totalContractValue = roundMoney(netAfterDiscount.minus(prorationAdjustment), 2);
        if (totalContractValue.lt(0)) totalContractValue = d(0);
      }
    }
    const taxRate = params.taxRatePct ? d(params.taxRatePct) : d(0);
    // GST Section 13 (Time of Supply of Services): upfront output tax is recognized immediately,
    // while net contract value (taxable revenue) is deferred across recognitionMonths.
    const upfrontTaxAmount =
      taxRate.gt(0) && totalContractValue.gt(0)
        ? roundMoney(mulMoney(totalContractValue, divMoney(taxRate, 100, 6), 4), 2)
        : d(0);
    const grossBilledAmount = roundMoney(totalContractValue.plus(upfrontTaxAmount), 2);

    const subNumber = await generateDocumentNumber(params.organizationId, "SUBSCRIPTION", "SUB", tx);

    if (grossBilledAmount.gt(0)) {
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
        if (taxAccountId) {
          const ownedTaxAcc = await tx.ledgerAccount.findFirst({
            where: { id: taxAccountId, organizationId: params.organizationId },
            select: { id: true },
          });
          if (!ownedTaxAcc) {
            throw new TenantOwnershipError(
              "Output tax ledger account does not belong to the active organization."
            );
          }
        } else {
          const defaultOutputTax = await tx.ledgerAccount.findFirst({
            where: {
              organizationId: params.organizationId,
              OR: [
                { code: { startsWith: "210" } },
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
    }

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
        nextJson: {
          ...subscription,
          appliedAddons: appliedAddonSummaries,
          appliedCouponCode,
          discountAmount: discountAmount.toFixed(2),
          prorationAdjustment: prorationAdjustment.toFixed(2),
        },
        reason: `Activated subscription ${subNumber} with ${params.recognitionMonths}-month deferred schedule${appliedCouponCode ? ` (coupon ${appliedCouponCode})` : ""}`,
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
