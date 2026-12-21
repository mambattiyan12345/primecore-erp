import { prisma } from "@/lib/db";
import { d, mulMoney, roundMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";

/**
 * Revalues foreign-currency monetary ledgers against closing exchange rates
 * and posts an unrealized FX Gain/Loss FOREX_REVAL voucher.
 */
export async function runForexRevaluation(params: {
  organizationId: string;
  revalDate: string;
  fxGainLossAccountId: string;
  autoReverseNextMonth?: boolean;
  actorId: string;
}) {
  const revalDt = new Date(params.revalDate);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });

    const foreignAccounts = await tx.ledgerAccount.findMany({
      where: {
        organizationId: params.organizationId,
        currencyCode: { not: org.baseCurrencyCode },
        isActive: true,
      },
    });

    const revalLines: Array<{
      accountId: string;
      currencyCode: string;
      foreignBalance: string;
      previousBase: string;
      closingRate: string;
      revaluedBase: string;
      unrealizedGainLoss: string;
    }> = [];

    const voucherLines: Array<{
      accountId: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    let totalGainLoss = d(0);

    const foreignAccountIds = foreignAccounts.map((a) => a.id);
    const foreignCurrencies = Array.from(new Set(foreignAccounts.map((a) => a.currencyCode)));

    const [allRates, allPostedLines] = await Promise.all([
      foreignCurrencies.length > 0
        ? tx.exchangeRate.findMany({
            where: {
              organizationId: params.organizationId,
              fromCurrency: { in: foreignCurrencies },
              toCurrency: org.baseCurrencyCode,
              effectiveDate: { lte: revalDt },
            },
            orderBy: { effectiveDate: "desc" },
          })
        : Promise.resolve([]),
      foreignAccountIds.length > 0
        ? tx.voucherLine.findMany({
            where: {
              accountId: { in: foreignAccountIds },
              voucher: {
                organizationId: params.organizationId,
                status: "POSTED",
                postingDate: { lte: revalDt },
              },
            },
            include: {
              voucher: {
                select: {
                  voucherType: true,
                  currencyCode: true,
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const latestRateByCurrency = new Map<string, (typeof allRates)[number]>();
    for (const r of allRates) {
      if (!latestRateByCurrency.has(r.fromCurrency)) {
        latestRateByCurrency.set(r.fromCurrency, r);
      }
    }

    const linesByAccount = new Map<string, (typeof allPostedLines)>();
    for (const line of allPostedLines) {
      const bucket = linesByAccount.get(line.accountId) ?? [];
      bucket.push(line);
      linesByAccount.set(line.accountId, bucket);
    }

    for (const acc of foreignAccounts) {
      const latestRate = latestRateByCurrency.get(acc.currencyCode);
      if (!latestRate) continue;

      const postedLines = linesByAccount.get(acc.id) ?? [];

      // Exclude FOREX_REVAL and base-currency adjustment lines from foreignNet so
      // prior base-currency revaluation deltas never compound into the foreign balance.
      const foreignNet = postedLines.reduce((sum, l) => {
        if (
          l.voucher.voucherType === "FOREX_REVAL" ||
          l.voucher.currencyCode === org.baseCurrencyCode
        ) {
          return sum;
        }
        return sum.plus(d(l.debitAmount.toString())).minus(d(l.creditAmount.toString()));
      }, d(0));

      // baseNet includes ALL posted lines (including prior FOREX_REVAL adjustments)
      // so the incremental delta equals (revaluedBase - currentBookBase).
      const baseNet = postedLines.reduce(
        (sum, l) => sum.plus(d(l.baseDebit.toString())).minus(d(l.baseCredit.toString())),
        d(0)
      );

      if (foreignNet.isZero()) continue;

      const closingRate = d(latestRate.rate.toString());
      const revaluedBase = roundMoney(mulMoney(foreignNet, closingRate, 4), 2);
      const diff = roundMoney(revaluedBase.minus(baseNet), 2);

      if (diff.isZero()) continue;

      totalGainLoss = totalGainLoss.plus(diff);

      revalLines.push({
        accountId: acc.id,
        currencyCode: acc.currencyCode,
        foreignBalance: toDbDecimal(foreignNet),
        previousBase: toDbDecimal(baseNet),
        closingRate: toDbDecimal(closingRate, 8),
        revaluedBase: toDbDecimal(revaluedBase),
        unrealizedGainLoss: toDbDecimal(diff),
      });

      const absDiff = toDbDecimal(diff.abs());
      if (diff.gt(0)) {
        // Asset/balance increased in base currency -> Debit Account, Credit FX Gain
        voucherLines.push(
          {
            accountId: acc.id,
            debitAmount: absDiff,
            creditAmount: "0.0000",
            narration: `FX Revaluation Gain (${acc.currencyCode} @ ${closingRate.toFixed(4)})`,
          },
          {
            accountId: params.fxGainLossAccountId,
            debitAmount: "0.0000",
            creditAmount: absDiff,
            narration: `Unrealized FX Gain on ${acc.name}`,
          }
        );
      } else {
        // Balance decreased -> Debit FX Loss, Credit Account
        voucherLines.push(
          {
            accountId: params.fxGainLossAccountId,
            debitAmount: absDiff,
            creditAmount: "0.0000",
            narration: `Unrealized FX Loss on ${acc.name}`,
          },
          {
            accountId: acc.id,
            debitAmount: "0.0000",
            creditAmount: absDiff,
            narration: `FX Revaluation Loss (${acc.currencyCode} @ ${closingRate.toFixed(4)})`,
          }
        );
      }
    }

    if (voucherLines.length === 0) {
      return { run: null, voucher: null };
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "FOREX_REVAL",
        postingDate: revalDt.toISOString(),
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Multi-Currency Forex Revaluation (${revalDt.toISOString().slice(0, 10)})`,
        postImmediately: true,
        sourceEntityType: "ForexRevaluationRun",
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const run = await tx.forexRevaluationRun.create({
      data: {
        organizationId: params.organizationId,
        revalDate: revalDt,
        baseCurrency: org.baseCurrencyCode,
        netGainOrLoss: toDbDecimal(totalGainLoss),
        voucherId: voucher.id,
        lines: {
          create: revalLines,
        },
      },
      include: { lines: true },
    });

    let reversalVoucher = null;
    if (params.autoReverseNextMonth) {
      const nextMonthFirst = new Date(
        Date.UTC(revalDt.getUTCFullYear(), revalDt.getUTCMonth() + 1, 1)
      );
      const reversedLines = voucherLines.map((l) => ({
        accountId: l.accountId,
        debitAmount: l.creditAmount,
        creditAmount: l.debitAmount,
        narration: `Auto-Reversal of ${voucher.voucherNumber}: ${l.narration}`,
      }));

      const revRes = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "FOREX_REVAL",
          postingDate: nextMonthFirst.toISOString(),
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          narration: `Auto-Reversal of Unrealized Forex Revaluation (${voucher.voucherNumber})`,
          postImmediately: true,
          sourceEntityType: "ForexRevaluationReversal",
          sourceEntityId: run.id,
          lines: reversedLines,
        },
        params.actorId,
        tx
      );
      reversalVoucher = revRes.voucher;
    }

    return { run, voucher, reversalVoucher };
  });
}
