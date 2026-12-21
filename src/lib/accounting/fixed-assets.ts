import type { DepreciationMethod } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";

export type AssetShiftMode = "SINGLE" | "DOUBLE" | "TRIPLE";

export const SCHEDULE_II_RESIDUAL_PCT = "5.00";

/**
 * Companies Act 2013 Schedule II Part C standard useful lives & indicative WDV rates
 * (assuming 5% residual value).
 */
export const SCHEDULE_II_USEFUL_LIVES = {
  COMPUTERS_END_USER: { label: "Computers & Laptops", usefulLifeMonths: 36, wdvRatePct: "63.16" },
  SERVERS_NETWORKS: { label: "Servers & Networks", usefulLifeMonths: 72, wdvRatePct: "39.30" },
  OFFICE_EQUIPMENT: { label: "Office Equipment", usefulLifeMonths: 60, wdvRatePct: "45.07" },
  MOTOR_VEHICLES: { label: "Motor Vehicles", usefulLifeMonths: 96, wdvRatePct: "31.23" },
  FURNITURE_FIXTURES: { label: "Furniture & Fittings", usefulLifeMonths: 120, wdvRatePct: "25.89" },
  PLANT_MACHINERY_GENERAL: { label: "Plant & Machinery (General)", usefulLifeMonths: 180, wdvRatePct: "18.10" },
  BUILDING_FACTORY: { label: "Factory Buildings", usefulLifeMonths: 360, wdvRatePct: "9.50" },
  BUILDING_RCC: { label: "RCC Frame Buildings", usefulLifeMonths: 720, wdvRatePct: "4.87" },
} as const;

/**
 * Income Tax Act 1961 Section 32 Block-of-Assets WDV Rates (Appendix I).
 */
export const INCOME_TAX_SEC32_BLOCKS = {
  BUILDING_RESIDENTIAL_5: { label: "Residential Buildings", ratePct: "5.00" },
  BUILDING_COMMERCIAL_10: { label: "Non-Residential / Factory Buildings", ratePct: "10.00" },
  FURNITURE_10: { label: "Furniture & Fittings", ratePct: "10.00" },
  PLANT_MACHINERY_15: { label: "Plant & Machinery (General)", ratePct: "15.00" },
  INTANGIBLES_25: { label: "Intangible Assets (Patents/Licences/Goodwill excl.)", ratePct: "25.00" },
  COMPUTERS_SOFTWARE_40: { label: "Computers & Computer Software", ratePct: "40.00" },
} as const;

export type IncomeTaxBlockCode = keyof typeof INCOME_TAX_SEC32_BLOCKS;

/**
 * Computes Companies Act 2013 Schedule II default 5% residual (salvage) value.
 */
export function computeDefaultScheduleIISalvage(acquisitionCost: string): string {
  return toMoneyString(roundMoney(mulMoney(acquisitionCost, "0.05", 4), 2));
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Returns Indian Financial Year (Apr 1 – Mar 31) boundaries & exact days in that FY (365 or 366).
 */
export function getIndianFyBounds(dt: Date): { fyStart: Date; fyEnd: Date; daysInFy: number } {
  const fyStartYear = dt.getUTCMonth() >= 3 ? dt.getUTCFullYear() : dt.getUTCFullYear() - 1;
  const fyStart = new Date(Date.UTC(fyStartYear, 3, 1, 0, 0, 0, 0));
  const fyEnd = new Date(Date.UTC(fyStartYear + 1, 2, 31, 23, 59, 59, 999));
  const daysInFy = isLeapYear(fyStartYear + 1) ? 366 : 365;
  return { fyStart, fyEnd, daysInFy };
}

function inclusiveDayCount(startDt: Date, endDt: Date): number {
  const s = Date.UTC(startDt.getUTCFullYear(), startDt.getUTCMonth(), startDt.getUTCDate());
  const e = Date.UTC(endDt.getUTCFullYear(), endDt.getUTCMonth(), endDt.getUTCDate());
  if (e < s) return 0;
  return Math.floor((e - s) / 86400_000) + 1;
}

/**
 * Pure Companies Act 2013 Schedule II pro-rata day-count depreciation calculator:
 * - SLM: ((cost - salvage) / usefulLifeYears) * (activeDays / daysInFy) * shiftMultiplier
 * - WDV: openingFyWdv * (annualRate / 100) * (activeDays / daysInFy) * shiftMultiplier
 *   (Uses Opening Financial Year WDV — eliminates the monthly compounding distortion!)
 * - Respects salvage value floor strictly (never depreciates below salvageValue).
 */
export function computeProRataDepreciation(params: {
  method: DepreciationMethod;
  acquisitionCost: string;
  salvageValue: string;
  currentBookValue: string;
  openingFyWdv: string;
  ratePercent: string;
  usefulLifeMonths: number;
  periodStart: Date;
  periodEnd: Date;
  putToUseDate: Date;
  shiftMode?: AssetShiftMode;
}): { depreciationAmount: string; activeDays: number; daysInFy: number } {
  const cost = d(params.acquisitionCost);
  const salvage = d(params.salvageValue);
  const bookVal = d(params.currentBookValue);
  const maxDepreciable = bookVal.minus(salvage);

  if (maxDepreciable.lte(0)) {
    return { depreciationAmount: "0.00", activeDays: 0, daysInFy: 365 };
  }

  const effectiveStart =
    params.putToUseDate.getTime() > params.periodStart.getTime()
      ? params.putToUseDate
      : params.periodStart;
  const activeDays = inclusiveDayCount(effectiveStart, params.periodEnd);
  const { daysInFy } = getIndianFyBounds(params.periodEnd);

  if (activeDays <= 0) {
    return { depreciationAmount: "0.00", activeDays: 0, daysInFy };
  }

  const shiftMultiplier =
    params.shiftMode === "TRIPLE" ? d("2.0") : params.shiftMode === "DOUBLE" ? d("1.5") : d("1.0");
  const dayFraction = divMoney(activeDays, daysInFy, 8);

  let annualDepr = d(0);
  if (params.method === "SLM") {
    const depreciableBase = cost.minus(salvage);
    const usefulLifeYears = divMoney(params.usefulLifeMonths, 12, 6);
    annualDepr = divMoney(depreciableBase, usefulLifeYears, 4);
  } else {
    // WDV applied on Opening FY WDV (NOT monthly compounding!)
    const annualRate = divMoney(params.ratePercent, 100, 6);
    annualDepr = mulMoney(params.openingFyWdv, annualRate, 4);
  }

  let periodDepr = roundMoney(mulMoney(mulMoney(annualDepr, dayFraction, 6), shiftMultiplier, 4), 2);
  if (periodDepr.gt(maxDepreciable)) {
    periodDepr = roundMoney(maxDepreciable, 2);
  }
  if (periodDepr.lt(0)) {
    periodDepr = d(0);
  }

  return {
    depreciationAmount: toMoneyString(periodDepr),
    activeDays,
    daysInFy,
  };
}

/**
 * Pure Income Tax Act 1961 Section 32 Block-of-Assets WDV Depreciation Calculator.
 * Enforces the statutory 180-day Put-to-Use rule:
 * - Additions put to use >= 180 days in FY -> 100% of block WDV rate
 * - Additions put to use < 180 days in FY  -> 50% of block WDV rate
 * - Disposals reduce block WDV; negative balance triggers Sec 50 Short-Term Capital Gain.
 */
export function computeIncomeTaxBlockDepreciation(params: {
  blockCode: IncomeTaxBlockCode;
  fyStartDate: Date;
  fyEndDate: Date;
  openingBlockWdv: string;
  additions: Array<{ putToUseDate: Date; cost: string }>;
  disposalProceeds?: string;
}) {
  const blockMeta = INCOME_TAX_SEC32_BLOCKS[params.blockCode];
  const fullRate = divMoney(blockMeta.ratePct, 100, 6);
  const halfRate = divMoney(fullRate, 2, 6);

  let openingWdv = roundMoney(params.openingBlockWdv, 2);
  let additionsGte180 = d(0);
  let additionsLt180 = d(0);

  for (const add of params.additions) {
    const daysUsed = inclusiveDayCount(add.putToUseDate, params.fyEndDate);
    if (daysUsed >= 180) {
      additionsGte180 = additionsGte180.plus(roundMoney(add.cost, 2));
    } else if (daysUsed > 0) {
      additionsLt180 = additionsLt180.plus(roundMoney(add.cost, 2));
    }
  }

  const proceeds = roundMoney(params.disposalProceeds ?? "0", 2);
  const grossBlockBeforeDisposals = openingWdv.plus(additionsGte180).plus(additionsLt180);
  const netBlockBeforeDepr = grossBlockBeforeDisposals.minus(proceeds);

  if (netBlockBeforeDepr.lte(0)) {
    return {
      blockCode: params.blockCode,
      blockLabel: blockMeta.label,
      ratePercent: blockMeta.ratePct,
      openingBlockWdv: toMoneyString(openingWdv),
      additionsGte180Days: toMoneyString(additionsGte180),
      additionsLt180Days: toMoneyString(additionsLt180),
      disposalProceeds: toMoneyString(proceeds),
      depreciationFullRate: "0.00",
      depreciationHalfRate: "0.00",
      totalTaxDepreciation: "0.00",
      closingBlockWdv: "0.00",
      section50ShortTermCapitalGain: toMoneyString(netBlockBeforeDepr.abs()),
    };
  }

  // Per IT Act Sec 32: if netBlockBeforeDepr < additionsLt180, half-rate applies on netBlockBeforeDepr;
  // otherwise half-rate applies on additionsLt180 and full-rate on (netBlockBeforeDepr - additionsLt180).
  const halfRateBase = netBlockBeforeDepr.lt(additionsLt180) ? netBlockBeforeDepr : additionsLt180;
  const fullRateBase = netBlockBeforeDepr.minus(halfRateBase);

  const depreciationFullRate = roundMoney(mulMoney(fullRateBase, fullRate, 4), 2);
  const depreciationHalfRate = roundMoney(mulMoney(halfRateBase, halfRate, 4), 2);
  const totalTaxDepreciation = roundMoney(depreciationFullRate.plus(depreciationHalfRate), 2);
  const closingBlockWdv = roundMoney(netBlockBeforeDepr.minus(totalTaxDepreciation), 2);

  return {
    blockCode: params.blockCode,
    blockLabel: blockMeta.label,
    ratePercent: blockMeta.ratePct,
    openingBlockWdv: toMoneyString(openingWdv),
    additionsGte180Days: toMoneyString(additionsGte180),
    additionsLt180Days: toMoneyString(additionsLt180),
    disposalProceeds: toMoneyString(proceeds),
    depreciationFullRate: toMoneyString(depreciationFullRate),
    depreciationHalfRate: toMoneyString(depreciationHalfRate),
    totalTaxDepreciation: toMoneyString(totalTaxDepreciation),
    closingBlockWdv: toMoneyString(closingBlockWdv),
    section50ShortTermCapitalGain: "0.00",
  };
}

/**
 * Runs monthly depreciation for all ACTIVE FixedAssets using Companies Act 2013 Schedule II
 * day-count pro-rata SLM or Opening-FY WDV (zero monthly compounding error) via decimal.js
 * and posts a balanced DEPRECIATION Voucher.
 */
export async function runMonthlyDepreciation(params: {
  organizationId: string;
  periodDate: string;
  shiftMode?: AssetShiftMode;
  actorId: string;
}) {
  const periodDt = new Date(params.periodDate);
  const monthStart = new Date(Date.UTC(periodDt.getUTCFullYear(), periodDt.getUTCMonth(), 1, 0, 0, 0, 0));
  const monthEnd = new Date(Date.UTC(periodDt.getUTCFullYear(), periodDt.getUTCMonth() + 1, 0, 23, 59, 59, 999));
  const { fyStart, fyEnd } = getIndianFyBounds(periodDt);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });

    const assets = await tx.fixedAsset.findMany({
      where: {
        organizationId: params.organizationId,
        status: "ACTIVE",
        acquisitionDate: { lte: monthEnd },
      },
      include: {
        category: true,
        schedules: {
          where: { periodDate: { gte: fyStart, lte: fyEnd } },
          select: { periodDate: true, depreciationAmount: true },
        },
      },
    });

    const results: Array<{
      assetId: string;
      assetCode: string;
      depreciationAmount: string;
      closingBookValue: string;
      activeDays: number;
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

      // Reconstruct Opening FY WDV = currentBookValue + depreciation already posted in this FY
      const fyDeprSoFar = sumMoney(asset.schedules.map((s) => s.depreciationAmount.toString()));
      const bookVal = d(asset.currentBookValue.toString());
      const openingFyWdv = roundMoney(bookVal.plus(fyDeprSoFar), 2);

      const calc = computeProRataDepreciation({
        method: asset.category.method,
        acquisitionCost: asset.acquisitionCost.toString(),
        salvageValue: asset.salvageValue.toString(),
        currentBookValue: bookVal.toFixed(2),
        openingFyWdv: openingFyWdv.toFixed(2),
        ratePercent: asset.category.ratePercent.toString(),
        usefulLifeMonths: asset.category.usefulLifeMonths,
        periodStart: monthStart,
        periodEnd: periodDt < monthEnd ? periodDt : monthEnd,
        putToUseDate: asset.acquisitionDate,
        shiftMode: params.shiftMode,
      });

      const monthlyDep = d(calc.depreciationAmount);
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
          narration: `Depreciation (${asset.category.method}, ${calc.activeDays}d) for ${asset.assetCode} (${asset.name})`,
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
        activeDays: calc.activeDays,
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
        narration: `Monthly Depreciation Run (${periodDt.toISOString().slice(0, 7)}) — Schedule II Pro-Rata`,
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
 * Disposes an ACTIVE FixedAsset:
 * 1) Charges pro-rata depreciation from last schedule date (or put-to-use date) up to disposalDate
 * 2) Computes exact Gain/Loss vs updated Book Value at disposal
 * 3) Posts a balanced disposal Journal Voucher & records AssetDisposal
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
  const disposalDt = new Date(params.disposalDate);
  const { fyStart, fyEnd } = getIndianFyBounds(disposalDt);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const asset = await tx.fixedAsset.findFirstOrThrow({
      where: { id: params.assetId, organizationId: params.organizationId },
      include: {
        category: true,
        schedules: { orderBy: { periodDate: "desc" } },
      },
    });
    if (asset.status === "DISPOSED") {
      throw new Error("Asset is already disposed");
    }

    // Step 1: Charge pro-rata depreciation up to disposalDate if any un-depreciated days remain
    let currentBook = roundMoney(asset.currentBookValue.toString(), 2);
    let currentAccum = roundMoney(asset.accumulatedDepr.toString(), 2);
    let disposalProRataDepr = d(0);

    const lastSchedule = asset.schedules[0];
    const proRataStart = lastSchedule
      ? new Date(lastSchedule.periodDate.getTime() + 86400_000)
      : asset.acquisitionDate;

    if (disposalDt.getTime() >= proRataStart.getTime()) {
      const fyDeprSoFar = sumMoney(
        asset.schedules
          .filter((s) => s.periodDate >= fyStart && s.periodDate <= fyEnd)
          .map((s) => s.depreciationAmount.toString())
      );
      const openingFyWdv = roundMoney(currentBook.plus(fyDeprSoFar), 2);
      const calc = computeProRataDepreciation({
        method: asset.category.method,
        acquisitionCost: asset.acquisitionCost.toString(),
        salvageValue: asset.salvageValue.toString(),
        currentBookValue: currentBook.toFixed(2),
        openingFyWdv: openingFyWdv.toFixed(2),
        ratePercent: asset.category.ratePercent.toString(),
        usefulLifeMonths: asset.category.usefulLifeMonths,
        periodStart: proRataStart,
        periodEnd: disposalDt,
        putToUseDate: asset.acquisitionDate,
      });
      disposalProRataDepr = d(calc.depreciationAmount);
      if (disposalProRataDepr.gt(0)) {
        currentBook = roundMoney(currentBook.minus(disposalProRataDepr), 2);
        currentAccum = roundMoney(currentAccum.plus(disposalProRataDepr), 2);
      }
    }

    const proceeds = roundMoney(params.saleProceeds, 2);
    const cost = roundMoney(asset.acquisitionCost.toString(), 2);
    const bookVal = currentBook;
    const accum = currentAccum;
    const gainOrLoss = roundMoney(proceeds.minus(bookVal), 2);

    const lines: Array<{
      accountId: string;
      costCentreId: string | null;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    if (disposalProRataDepr.gt(0)) {
      lines.push(
        {
          accountId: asset.category.deprExpenseAccountId,
          costCentreId: asset.costCentreId,
          debitAmount: toDbDecimal(disposalProRataDepr),
          creditAmount: "0.0000",
          narration: `Pro-rata depreciation up to disposal date (${asset.assetCode})`,
        },
        {
          accountId: asset.category.accumDeprAccountId,
          costCentreId: asset.costCentreId,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(disposalProRataDepr),
          narration: `Accumulated depreciation up to disposal (${asset.assetCode})`,
        }
      );
    }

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
        disposalDate: disposalDt,
        proceedsAmount: toDbDecimal(proceeds),
        bookValueAtSale: toDbDecimal(bookVal),
        gainOrLoss: toDbDecimal(gainOrLoss),
        voucherId: voucher.id,
      },
    });

    await tx.fixedAsset.update({
      where: { id: asset.id },
      data: {
        status: "DISPOSED",
        accumulatedDepr: toDbDecimal(accum),
        currentBookValue: "0.0000",
      },
    });

    return { disposal, voucher, disposalProRataDepr: toMoneyString(disposalProRataDepr) };
  });
}
