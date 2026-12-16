import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";

/**
 * Runs monthly depreciation for all ACTIVE FixedAssets using SLM or WDV via decimal.js
 * and posts a balanced DEPRECIATION Voucher.
 */
export async function runMonthlyDepreciation(params: {
  organizationId: string;
  periodDate: string;
  actorId: string;
}) {
  const periodDt = new Date(params.periodDate);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });

    const assets = await tx.fixedAsset.findMany({
      where: {
        organizationId: params.organizationId,
        status: "ACTIVE",
        acquisitionDate: { lte: periodDt },
      },
      include: { category: true },
    });

    const results: Array<{
      assetId: string;
      assetCode: string;
      depreciationAmount: string;
      closingBookValue: string;
    }> = [];

    const voucherLines: Array<{
      accountId: string;
      costCentreId: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    for (const asset of assets) {
      const existing = await tx.depreciationSchedule.findUnique({
        where: {
          assetId_periodDate: {
            assetId: asset.id,
            periodDate: periodDt,
          },
        },
      });
      if (existing) continue;

      const cost = d(asset.acquisitionCost.toString());
      const salvage = d(asset.salvageValue.toString());
      const bookVal = d(asset.currentBookValue.toString());
      const maxDepreciable = bookVal.minus(salvage);

      if (maxDepreciable.lte(0)) continue;

      let monthlyDep = d(0);
      if (asset.category.method === "SLM") {
        const depreciableBase = cost.minus(salvage);
        monthlyDep = divMoney(depreciableBase, asset.category.usefulLifeMonths, 2);
      } else {
        // WDV annual rate / 12 applied on current book value
        const annualRate = divMoney(asset.category.ratePercent.toString(), 100, 6);
        monthlyDep = roundMoney(divMoney(mulMoney(bookVal, annualRate, 4), 12, 4), 2);
      }

      if (monthlyDep.gt(maxDepreciable)) {
        monthlyDep = roundMoney(maxDepreciable, 2);
      }
      if (monthlyDep.lte(0)) continue;

      const closingBook = roundMoney(bookVal.minus(monthlyDep), 2);
      const newAccum = roundMoney(d(asset.accumulatedDepr.toString()).plus(monthlyDep), 2);

      await tx.fixedAsset.update({
        where: { id: asset.id },
        data: {
          accumulatedDepr: toDbDecimal(newAccum),
          currentBookValue: toDbDecimal(closingBook),
        },
      });

      voucherLines.push(
        {
          accountId: asset.category.deprExpenseAccountId,
          costCentreId: asset.costCentreId,
          debitAmount: toDbDecimal(monthlyDep),
          creditAmount: "0.0000",
          narration: `Depreciation for ${asset.assetCode} (${asset.name})`,
        },
        {
          accountId: asset.category.accumDeprAccountId,
          costCentreId: asset.costCentreId,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(monthlyDep),
          narration: `Accumulated Depreciation for ${asset.assetCode}`,
        }
      );

      results.push({
        assetId: asset.id,
        assetCode: asset.assetCode,
        depreciationAmount: toDbDecimal(monthlyDep, 2),
        closingBookValue: toDbDecimal(closingBook, 2),
      });
    }

    if (voucherLines.length === 0) {
      return { postedVoucher: null, schedulesCreated: [] };
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "DEPRECIATION",
        postingDate: periodDt.toISOString(),
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Monthly Depreciation Run (${periodDt.toISOString().slice(0, 7)})`,
        postImmediately: true,
        sourceEntityType: "DepreciationRun",
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    for (const item of results) {
      await tx.depreciationSchedule.create({
        data: {
          assetId: item.assetId,
          periodDate: periodDt,
          depreciationAmount: item.depreciationAmount,
          closingBookValue: item.closingBookValue,
          voucherId: voucher.id,
        },
      });
    }

    return { postedVoucher: voucher, schedulesCreated: results };
  });
}

/**
 * Disposes an ACTIVE FixedAsset, computes exact Gain/Loss vs. Book Value,
 * posts a balanced disposal Journal Voucher, and records AssetDisposal.
 */
export async function disposeFixedAsset(params: {
  organizationId: string;
  assetId: string;
  disposalDate: string;
  saleProceeds: string;
  bankOrDebtorAccountId: string;
  gainLossAccountId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const asset = await tx.fixedAsset.findFirstOrThrow({
      where: { id: params.assetId, organizationId: params.organizationId },
      include: { category: true },
    });
    if (asset.status === "DISPOSED") {
      throw new Error("Asset is already disposed");
    }

    const proceeds = roundMoney(params.saleProceeds, 2);
    const cost = roundMoney(asset.acquisitionCost.toString(), 2);
    const accum = roundMoney(asset.accumulatedDepr.toString(), 2);
    const bookVal = roundMoney(asset.currentBookValue.toString(), 2);
    const gainOrLoss = roundMoney(proceeds.minus(bookVal), 2);

    const lines: Array<{
      accountId: string;
      costCentreId: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    if (proceeds.gt(0)) {
      lines.push({
        accountId: params.bankOrDebtorAccountId,
        costCentreId: asset.costCentreId,
        debitAmount: toDbDecimal(proceeds),
        creditAmount: "0.0000",
        narration: `Disposal proceeds for ${asset.assetCode}`,
      });
    }
    if (accum.gt(0)) {
      lines.push({
        accountId: asset.category.accumDeprAccountId,
        costCentreId: asset.costCentreId,
        debitAmount: toDbDecimal(accum),
        creditAmount: "0.0000",
        narration: `Reverse accumulated depreciation ${asset.assetCode}`,
      });
    }
    lines.push({
      accountId: asset.category.assetAccountId,
      costCentreId: asset.costCentreId,
      debitAmount: "0.0000",
      creditAmount: toDbDecimal(cost),
      narration: `Derecognize gross cost ${asset.assetCode}`,
    });

    if (gainOrLoss.gt(0)) {
      lines.push({
        accountId: params.gainLossAccountId,
        costCentreId: asset.costCentreId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(gainOrLoss),
        narration: `Gain on disposal of ${asset.assetCode}`,
      });
    } else if (gainOrLoss.lt(0)) {
      lines.push({
        accountId: params.gainLossAccountId,
        costCentreId: asset.costCentreId,
        debitAmount: toDbDecimal(gainOrLoss.abs()),
        creditAmount: "0.0000",
        narration: `Loss on disposal of ${asset.assetCode}`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "JOURNAL",
        postingDate: params.disposalDate,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Asset Disposal ${asset.assetCode} (${asset.name})`,
        postImmediately: true,
        sourceEntityType: "AssetDisposal",
        sourceEntityId: asset.id,
        lines,
      },
      params.actorId,
      tx
    );

    const disposal = await tx.assetDisposal.create({
      data: {
        assetId: asset.id,
        disposalDate: new Date(params.disposalDate),
        proceedsAmount: toDbDecimal(proceeds),
        bookValueAtSale: toDbDecimal(bookVal),
        gainOrLoss: toDbDecimal(gainOrLoss),
        voucherId: voucher.id,
      },
    });

    await tx.fixedAsset.update({
      where: { id: asset.id },
      data: { status: "DISPOSED", currentBookValue: "0.0000" },
    });

    return { disposal, voucher };
  });
}
