import { prisma } from "@/lib/db";
import { d, divMoney, roundMoney, toMoneyString } from "@/lib/decimal";
import { evaluateMsme43BhCompliance } from "@/lib/tax/india-gst";
import type { TrialBalanceRow } from "@/types/accounting";

export interface AgingBuckets {
  b0_30: string;
  b31_60: string;
  b61_90: string;
  b90plus: string;
  total: string;
}

export interface ScheduleIIIMsmePayablesDisclosure {
  msmeTotalOutstanding: string;
  msmeOverdueBeyondStatutoryLimit: string;
  msmeOverdueBillCount: number;
  nonMsmeTotalOutstanding: string;
  ageingBuckets: {
    msme: { lt1Yr: string; y1To2: string; y2To3: string; gt3Yr: string };
    others: { lt1Yr: string; y1To2: string; y2To3: string; gt3Yr: string };
  };
}

export interface ScheduleIIIProfitAndLoss {
  revenueFromOperations: string;
  otherIncome: string;
  totalIncome: string;
  costOfGoodsAndMaterials: string;
  employeeBenefitsExpense: string;
  depreciationAndAmortization: string;
  otherExpenses: string;
  totalExpenses: string;
  profitBeforeTax: string;
}

export interface FinancialStatementsResult {
  period?: {
    fromDate: string | null;
    asOfDate: string;
  };
  trialBalance: Awaited<ReturnType<typeof getTrialBalance>>;
  summary: {
    totalIncome: string;
    totalExpense: string;
    netProfit: string;
    totalAssets: string;
    totalLiabilities: string;
    totalEquityIncludingProfit: string;
    currentAssets: string;
    currentLiabilities: string;
    inventoryClosing: string;
    receivablesClosing: string;
    payablesClosing: string;
  };
  cashFlow: {
    operatingCashFlow: string;
    investingCashFlow: string;
    financingCashFlow: string;
    netCashChange: string;
    cashAndBankOpening: string;
    cashAndBankClosing: string;
    reconciledClosingCash: string;
    cashReconciles: boolean;
    indirectBreakdown: {
      netProfit: string;
      depreciationAddBack: string;
      deltaReceivables: string;
      deltaInventory: string;
      deltaPayables: string;
      deltaOtherCurrentAssets: string;
      deltaOtherCurrentLiabilities: string;
      workingCapitalAdjustment: string;
    };
  };
  ratios: {
    currentRatio: string;
    quickRatio: string;
    netMarginPct: string;
    debtToEquity: string;
    dsoDays: string;
    dpoDays: string;
    monthlyBurn: string;
    cashRunwayMonths: string;
  };
  aging: {
    receivables: AgingBuckets;
    payables: AgingBuckets;
  };
  scheduleIII: {
    equityAndLiabilities: Array<{ code: string; label: string; amount: string }>;
    assets: Array<{ code: string; label: string; amount: string }>;
    statementOfProfitAndLoss: ScheduleIIIProfitAndLoss;
    msmePayablesDisclosure?: ScheduleIIIMsmePayablesDisclosure;
  };
}

/**
 * Computes AR/AP aging buckets converted strictly to base currency (balanceDue * exchangeRate).
 */
export function computeAgingBuckets(
  items: Array<{
    dueDate: Date;
    balanceDue: { toString(): string };
    exchangeRate?: { toString(): string } | string | null;
  }>,
  now: Date
): AgingBuckets {
  const buckets = { b0_30: d(0), b31_60: d(0), b61_90: d(0), b90plus: d(0) };
  for (const item of items) {
    const rawBal = d(item.balanceDue.toString());
    if (rawBal.lte(0)) continue;
    const rate = item.exchangeRate ? d(item.exchangeRate.toString()) : d(1);
    const bal = roundMoney(rawBal.times(rate), 2);
    const days = Math.max(
      0,
      Math.floor((now.getTime() - item.dueDate.getTime()) / (1000 * 60 * 60 * 24))
    );
    if (days <= 30) buckets.b0_30 = buckets.b0_30.plus(bal);
    else if (days <= 60) buckets.b31_60 = buckets.b31_60.plus(bal);
    else if (days <= 90) buckets.b61_90 = buckets.b61_90.plus(bal);
    else buckets.b90plus = buckets.b90plus.plus(bal);
  }
  const total = buckets.b0_30.plus(buckets.b31_60).plus(buckets.b61_90).plus(buckets.b90plus);
  return {
    b0_30: toMoneyString(buckets.b0_30),
    b31_60: toMoneyString(buckets.b31_60),
    b61_90: toMoneyString(buckets.b61_90),
    b90plus: toMoneyString(buckets.b90plus),
    total: toMoneyString(total),
  };
}

/**
 * Full AS 3 / Ind AS 7 Indirect Cash Flow (CFO + CFI + CFF + Cash Reconciliation)
 * and Companies Act 2013 Schedule III Division I/II BS & P&L aggregator.
 * Classifies Trade Receivables/Payables strictly by scheduleIIICode (BS_CA_TR / BS_CL_TP),
 * falling back to label heuristics ONLY when scheduleIIICode is absent.
 */
export function computeIndirectCashFlowMetrics(input: {
  tbRows: TrialBalanceRow[];
  openReceivablesTotal: string;
  openPayablesTotal: string;
  depreciationVoucherTotal?: string;
}) {
  let totalIncome = d(0);
  let totalExpense = d(0);
  let totalAssets = d(0);
  let totalLiabilities = d(0);
  let totalEquity = d(0);
  let currentAssets = d(0);
  let currentLiabilities = d(0);
  let cashOpening = d(0);
  let cashClosing = d(0);
  let depreciationExpense = d(input.depreciationVoucherTotal ?? "0");

  // Schedule III P&L lines
  let revFromOps = d(0);
  let otherIncome = d(0);
  let cogsAndMaterials = d(0);
  let employeeBenefits = d(0);
  let depForPnl = d(0);
  let otherExpenses = d(0);

  // Working Capital Opening vs Closing
  let arOpening = d(0);
  let arClosing = d(0);
  let invOpening = d(0);
  let invClosing = d(0);
  let apOpening = d(0);
  let apClosing = d(0);
  let otherCaOpening = d(0);
  let otherCaClosing = d(0);
  let otherClOpening = d(0);
  let otherClClosing = d(0);

  // Investing & Financing Opening vs Closing
  let ncaOpening = d(0);
  let ncaClosing = d(0);
  let financingLiabOpening = d(0);
  let financingLiabClosing = d(0);
  let equityOpening = d(0);
  let equityClosing = d(0);

  const scheduleIIIByCode = new Map<
    string,
    { label: string; amount: ReturnType<typeof d>; side: "ASSET" | "EQ_LIAB" }
  >();

  for (const row of input.tbRows) {
    const openNet = d(row.openingDebit).minus(d(row.openingCredit));
    const closeNet = d(row.closingDebit).minus(d(row.closingCredit));
    const labelKey = `${row.groupName} ${row.name}`.toLowerCase();
    const s3 = (row.scheduleIIICode ?? "").trim();

    if (row.nature === "INCOME") {
      const inc = closeNet.negated();
      totalIncome = totalIncome.plus(inc);
      if (s3 === "PL_REV_OTHER" || (!s3 && labelKey.includes("indirect"))) {
        otherIncome = otherIncome.plus(inc);
      } else {
        revFromOps = revFromOps.plus(inc);
      }
    }

    if (row.nature === "EXPENSE") {
      totalExpense = totalExpense.plus(closeNet);
      const isDep =
        s3 === "PL_DEP" ||
        labelKey.includes("depreciation") ||
        labelKey.includes("amortization");
      if (isDep) {
        depForPnl = depForPnl.plus(closeNet);
        if (!input.depreciationVoucherTotal) {
          depreciationExpense = depreciationExpense.plus(closeNet.gt(0) ? closeNet : d(0));
        }
      } else if (s3 === "PL_EXP_COGS" || s3 === "PL_EXP_COGM") {
        cogsAndMaterials = cogsAndMaterials.plus(closeNet);
      } else if (
        s3 === "PL_EXP_EMP" ||
        labelKey.includes("salar") ||
        labelKey.includes("wage") ||
        labelKey.includes("gratuity") ||
        labelKey.includes("payroll")
      ) {
        employeeBenefits = employeeBenefits.plus(closeNet);
      } else {
        otherExpenses = otherExpenses.plus(closeNet);
      }
    }

    if (row.nature === "ASSET") {
      totalAssets = totalAssets.plus(closeNet);
      const isCash = s3 === "BS_CA_CASH" || (!s3 && (labelKey.includes("cash") || labelKey.includes("bank")));
      const isTr = s3 === "BS_CA_TR" || (!s3 && (labelKey.includes("sundry debtor") || labelKey.includes("accounts receivable")));
      const isInv = s3 === "BS_CA_INV" || (!s3 && (labelKey.includes("inventory") || labelKey.includes("stock-in-hand") || labelKey.includes("stock in hand")));
      const isCurrentAsset =
        s3.startsWith("BS_CA") ||
        isCash ||
        isTr ||
        isInv ||
        (!s3 && labelKey.includes("current asset"));

      if (isCurrentAsset) {
        currentAssets = currentAssets.plus(closeNet);
      }
      if (isCash) {
        cashOpening = cashOpening.plus(openNet);
        cashClosing = cashClosing.plus(closeNet);
      } else if (isTr) {
        arOpening = arOpening.plus(openNet);
        arClosing = arClosing.plus(closeNet);
      } else if (isInv) {
        invOpening = invOpening.plus(openNet);
        invClosing = invClosing.plus(closeNet);
      } else if (isCurrentAsset) {
        otherCaOpening = otherCaOpening.plus(openNet);
        otherCaClosing = otherCaClosing.plus(closeNet);
      } else {
        // Non-Current Asset (PPE, Investments, Other NCA) -> Investing Activities
        ncaOpening = ncaOpening.plus(openNet);
        ncaClosing = ncaClosing.plus(closeNet);
      }

      const code = s3 || "BS_ASSETS_OTHER";
      const cur = scheduleIIIByCode.get(code) ?? {
        label: row.groupName,
        amount: d(0),
        side: "ASSET" as const,
      };
      cur.amount = cur.amount.plus(closeNet);
      scheduleIIIByCode.set(code, cur);
    }

    if (row.nature === "LIABILITY") {
      const liabOpen = openNet.negated();
      const liabClose = closeNet.negated();
      totalLiabilities = totalLiabilities.plus(liabClose);

      const isTp =
        s3 === "BS_CL_TP" ||
        (!s3 && (labelKey.includes("sundry creditor") || labelKey.includes("accounts payable") || labelKey.includes("trade payable")));
      const isBorrowing = s3 === "BS_NCL_BORR" || s3 === "BS_CL_BORR";
      const isCurrentLiab =
        s3.startsWith("BS_CL") ||
        isTp ||
        (!s3 && (labelKey.includes("current liab") || labelKey.includes("duties") || labelKey.includes("tax")));

      if (isCurrentLiab) {
        currentLiabilities = currentLiabilities.plus(liabClose);
      }
      if (isTp) {
        apOpening = apOpening.plus(liabOpen);
        apClosing = apClosing.plus(liabClose);
      } else if (isBorrowing || !isCurrentLiab) {
        // Borrowings & Long-Term Liabilities -> Financing Activities
        financingLiabOpening = financingLiabOpening.plus(liabOpen);
        financingLiabClosing = financingLiabClosing.plus(liabClose);
      } else {
        otherClOpening = otherClOpening.plus(liabOpen);
        otherClClosing = otherClClosing.plus(liabClose);
      }

      const code = s3 || "BS_LIAB_OTHER";
      const cur = scheduleIIIByCode.get(code) ?? {
        label: row.groupName,
        amount: d(0),
        side: "EQ_LIAB" as const,
      };
      cur.amount = cur.amount.plus(liabClose);
      scheduleIIIByCode.set(code, cur);
    }

    if (row.nature === "EQUITY") {
      const eqOpen = openNet.negated();
      const eqClose = closeNet.negated();
      totalEquity = totalEquity.plus(eqClose);
      equityOpening = equityOpening.plus(eqOpen);
      equityClosing = equityClosing.plus(eqClose);

      const code = s3 || "BS_EQ_CAPITAL";
      const cur = scheduleIIIByCode.get(code) ?? {
        label: row.groupName,
        amount: d(0),
        side: "EQ_LIAB" as const,
      };
      cur.amount = cur.amount.plus(eqClose);
      scheduleIIIByCode.set(code, cur);
    }
  }

  const netProfit = totalIncome.minus(totalExpense);
  const totalEquityWithProfit = totalEquity.plus(netProfit);

  // AS 3 / Ind AS 7 Indirect Operating Cash Flow (CFO):
  // Net Profit + Depreciation - ΔAR - ΔInventory - ΔOtherCA + ΔAP + ΔOtherCL
  const deltaAR = arClosing.minus(arOpening);
  const deltaInventory = invClosing.minus(invOpening);
  const deltaAP = apClosing.minus(apOpening);
  const deltaOtherCA = otherCaClosing.minus(otherCaOpening);
  const deltaOtherCL = otherClClosing.minus(otherClOpening);
  const workingCapitalAdjustment = deltaAP
    .plus(deltaOtherCL)
    .minus(deltaAR)
    .minus(deltaInventory)
    .minus(deltaOtherCA);
  const operatingCashFlow = roundMoney(
    netProfit.plus(depreciationExpense).plus(workingCapitalAdjustment),
    2
  );

  // Cash Flow from Investing Activities (CFI):
  // Net PPE & NCA cash purchase = -(ΔNet NCA + Depreciation Add-Back)
  const deltaNca = ncaClosing.minus(ncaOpening);
  const investingCashFlow = roundMoney(deltaNca.plus(depreciationExpense).negated(), 2);

  // Cash Flow from Financing Activities (CFF):
  // ΔBorrowings/NCL + ΔEquity (excluding current period profit)
  const deltaFinancingLiab = financingLiabClosing.minus(financingLiabOpening);
  const deltaEquity = equityClosing.minus(equityOpening);
  const financingCashFlow = roundMoney(deltaFinancingLiab.plus(deltaEquity), 2);

  const netCashChange = roundMoney(
    operatingCashFlow.plus(investingCashFlow).plus(financingCashFlow),
    2
  );
  const reconciledClosingCash = roundMoney(cashOpening.plus(netCashChange), 2);
  const cashReconciles = reconciledClosingCash.minus(roundMoney(cashClosing, 2)).abs().lte("0.05");

  const currentRatio = currentLiabilities.gt(0)
    ? divMoney(currentAssets, currentLiabilities, 2).toFixed(2)
    : "N/A";
  const quickAssets = currentAssets.minus(invClosing.gt(0) ? invClosing : d(0));
  const quickRatio = currentLiabilities.gt(0)
    ? divMoney(quickAssets, currentLiabilities, 2).toFixed(2)
    : "N/A";
  const netMarginPct = totalIncome.gt(0)
    ? divMoney(netProfit.times(100), totalIncome, 2).toFixed(2)
    : "0.00";
  const debtToEquity = totalEquityWithProfit.gt(0)
    ? divMoney(totalLiabilities, totalEquityWithProfit, 2).toFixed(2)
    : "N/A";

  const arForDso = d(input.openReceivablesTotal).gt(0)
    ? d(input.openReceivablesTotal)
    : arClosing.gt(0)
      ? arClosing
      : d(0);
  const apForDpo = d(input.openPayablesTotal).gt(0)
    ? d(input.openPayablesTotal)
    : apClosing.gt(0)
      ? apClosing
      : d(0);

  const dsoBase = revFromOps.gt(0) ? revFromOps : totalIncome;
  const dpoBase = cogsAndMaterials.gt(0) ? cogsAndMaterials : totalExpense;

  const dsoDays = dsoBase.gt(0)
    ? divMoney(arForDso.times(365), dsoBase, 1).toFixed(1)
    : "0.0";
  const dpoDays = dpoBase.gt(0)
    ? divMoney(apForDpo.times(365), dpoBase, 1).toFixed(1)
    : "0.0";

  const monthlyExpenseRunRate = divMoney(totalExpense, 12, 2);
  const netMonthlyBurn = operatingCashFlow.lt(0)
    ? divMoney(operatingCashFlow.abs(), 12, 2)
    : d(0);
  const effectiveMonthlyBurn = netMonthlyBurn.gt(0) ? netMonthlyBurn : monthlyExpenseRunRate;
  const cashRunwayMonths =
    effectiveMonthlyBurn.gt(0) && cashClosing.gt(0)
      ? divMoney(cashClosing, effectiveMonthlyBurn, 1).toFixed(1)
      : cashClosing.gt(0)
        ? "24.0+"
        : "0.0";

  const equityAndLiabilities: Array<{ code: string; label: string; amount: string }> = [];
  const assets: Array<{ code: string; label: string; amount: string }> = [];
  for (const [code, entry] of scheduleIIIByCode.entries()) {
    const item = { code, label: entry.label, amount: toMoneyString(entry.amount) };
    if (entry.side === "ASSET") assets.push(item);
    else equityAndLiabilities.push(item);
  }
  equityAndLiabilities.push({
    code: "BS_EQ_SURPLUS",
    label: "Current Period Profit / (Loss)",
    amount: toMoneyString(netProfit),
  });

  const statementOfProfitAndLoss: ScheduleIIIProfitAndLoss = {
    revenueFromOperations: toMoneyString(revFromOps),
    otherIncome: toMoneyString(otherIncome),
    totalIncome: toMoneyString(totalIncome),
    costOfGoodsAndMaterials: toMoneyString(cogsAndMaterials),
    employeeBenefitsExpense: toMoneyString(employeeBenefits),
    depreciationAndAmortization: toMoneyString(depForPnl),
    otherExpenses: toMoneyString(otherExpenses),
    totalExpenses: toMoneyString(totalExpense),
    profitBeforeTax: toMoneyString(netProfit),
  };

  return {
    summary: {
      totalIncome: toMoneyString(totalIncome),
      totalExpense: toMoneyString(totalExpense),
      netProfit: toMoneyString(netProfit),
      totalAssets: toMoneyString(totalAssets),
      totalLiabilities: toMoneyString(totalLiabilities),
      totalEquityIncludingProfit: toMoneyString(totalEquityWithProfit),
      currentAssets: toMoneyString(currentAssets),
      currentLiabilities: toMoneyString(currentLiabilities),
      inventoryClosing: toMoneyString(invClosing),
      receivablesClosing: toMoneyString(arClosing),
      payablesClosing: toMoneyString(apClosing),
    },
    cashFlow: {
      operatingCashFlow: toMoneyString(operatingCashFlow),
      investingCashFlow: toMoneyString(investingCashFlow),
      financingCashFlow: toMoneyString(financingCashFlow),
      netCashChange: toMoneyString(netCashChange),
      cashAndBankOpening: toMoneyString(cashOpening),
      cashAndBankClosing: toMoneyString(cashClosing),
      reconciledClosingCash: toMoneyString(reconciledClosingCash),
      cashReconciles,
      indirectBreakdown: {
        netProfit: toMoneyString(netProfit),
        depreciationAddBack: toMoneyString(depreciationExpense),
        deltaReceivables: toMoneyString(deltaAR),
        deltaInventory: toMoneyString(deltaInventory),
        deltaPayables: toMoneyString(deltaAP),
        deltaOtherCurrentAssets: toMoneyString(deltaOtherCA),
        deltaOtherCurrentLiabilities: toMoneyString(deltaOtherCL),
        workingCapitalAdjustment: toMoneyString(workingCapitalAdjustment),
      },
    },
    ratios: {
      currentRatio,
      quickRatio,
      netMarginPct,
      debtToEquity,
      dsoDays,
      dpoDays,
      monthlyBurn: toMoneyString(effectiveMonthlyBurn),
      cashRunwayMonths,
    },
    scheduleIII: {
      equityAndLiabilities,
      assets,
      statementOfProfitAndLoss,
    },
  };
}

function buildScheduleIIIMsmeDisclosure(
  openBills: Array<{
    billDate: Date;
    dueDate: Date;
    balanceDue: { toString(): string };
    exchangeRate: { toString(): string };
    vendor: { msmeUdyamNumber: string | null };
  }>,
  now: Date
): ScheduleIIIMsmePayablesDisclosure {
  let msmeTotal = d(0);
  let msmeOverdueAmt = d(0);
  let msmeOverdueCount = 0;
  let nonMsmeTotal = d(0);

  const msmeAge = { lt1Yr: d(0), y1To2: d(0), y2To3: d(0), gt3Yr: d(0) };
  const otherAge = { lt1Yr: d(0), y1To2: d(0), y2To3: d(0), gt3Yr: d(0) };

  for (const b of openBills) {
    const rawBal = d(b.balanceDue.toString());
    if (rawBal.lte(0)) continue;
    const baseBal = roundMoney(rawBal.times(d(b.exchangeRate.toString())), 2);
    const daysFromDue = Math.max(0, Math.floor((now.getTime() - b.dueDate.getTime()) / 86400_000));
    const msme = evaluateMsme43BhCompliance({
      msmeUdyamNumber: b.vendor.msmeUdyamNumber,
      billDate: b.billDate,
      dueDate: b.dueDate,
      asOfDate: now,
      balanceDue: rawBal.toFixed(2),
    });

    const target = msme.applicable ? msmeAge : otherAge;
    if (daysFromDue < 365) target.lt1Yr = target.lt1Yr.plus(baseBal);
    else if (daysFromDue < 730) target.y1To2 = target.y1To2.plus(baseBal);
    else if (daysFromDue < 1095) target.y2To3 = target.y2To3.plus(baseBal);
    else target.gt3Yr = target.gt3Yr.plus(baseBal);

    if (msme.applicable) {
      msmeTotal = msmeTotal.plus(baseBal);
      if (msme.atRiskFor43BhDisallowance) {
        msmeOverdueAmt = msmeOverdueAmt.plus(baseBal);
        msmeOverdueCount += 1;
      }
    } else {
      nonMsmeTotal = nonMsmeTotal.plus(baseBal);
    }
  }

  return {
    msmeTotalOutstanding: toMoneyString(msmeTotal),
    msmeOverdueBeyondStatutoryLimit: toMoneyString(msmeOverdueAmt),
    msmeOverdueBillCount: msmeOverdueCount,
    nonMsmeTotalOutstanding: toMoneyString(nonMsmeTotal),
    ageingBuckets: {
      msme: {
        lt1Yr: toMoneyString(msmeAge.lt1Yr),
        y1To2: toMoneyString(msmeAge.y1To2),
        y2To3: toMoneyString(msmeAge.y2To3),
        gt3Yr: toMoneyString(msmeAge.gt3Yr),
      },
      others: {
        lt1Yr: toMoneyString(otherAge.lt1Yr),
        y1To2: toMoneyString(otherAge.y1To2),
        y2To3: toMoneyString(otherAge.y2To3),
        gt3Yr: toMoneyString(otherAge.gt3Yr),
      },
    },
  };
}

export async function getFinancialStatements(params: {
  organizationId: string;
  fromDate?: Date;
  asOfDate?: Date;
}): Promise<FinancialStatementsResult> {
  const now = params.asOfDate ?? new Date();
  const [tb, openInvoices, openBills, depVouchers] = await Promise.all([
    getTrialBalance({
      organizationId: params.organizationId,
      fromDate: params.fromDate,
      asOfDate: params.asOfDate,
    }),
    prisma.salesInvoice.findMany({
      where: { organizationId: params.organizationId, status: { in: ["POSTED", "PARTIAL"] } },
      select: { dueDate: true, balanceDue: true, exchangeRate: true },
    }),
    prisma.vendorBill.findMany({
      where: { organizationId: params.organizationId, status: { in: ["POSTED", "PARTIAL"] } },
      select: {
        billDate: true,
        dueDate: true,
        balanceDue: true,
        exchangeRate: true,
        vendor: { select: { msmeUdyamNumber: true } },
      },
    }),
    prisma.voucher.aggregate({
      where: {
        organizationId: params.organizationId,
        voucherType: "DEPRECIATION",
        status: "POSTED",
        ...(params.fromDate || params.asOfDate
          ? {
              postingDate: {
                ...(params.fromDate ? { gte: params.fromDate } : {}),
                ...(params.asOfDate ? { lte: params.asOfDate } : {}),
              },
            }
          : {}),
      },
      _sum: { totalBaseDebit: true },
    }),
  ]);

  const receivablesAging = computeAgingBuckets(openInvoices, now);
  const payablesAging = computeAgingBuckets(openBills, now);
  const msmePayablesDisclosure = buildScheduleIIIMsmeDisclosure(openBills, now);
  const depVoucherTotal = depVouchers._sum.totalBaseDebit?.toString() ?? "";

  const computed = computeIndirectCashFlowMetrics({
    tbRows: tb.rows,
    openReceivablesTotal: receivablesAging.total,
    openPayablesTotal: payablesAging.total,
    depreciationVoucherTotal: depVoucherTotal && d(depVoucherTotal).gt(0) ? depVoucherTotal : undefined,
  });

  return {
    period: {
      fromDate: params.fromDate ? params.fromDate.toISOString().slice(0, 10) : null,
      asOfDate: now.toISOString().slice(0, 10),
    },
    trialBalance: tb,
    summary: computed.summary,
    cashFlow: computed.cashFlow,
    ratios: computed.ratios,
    aging: {
      receivables: receivablesAging,
      payables: payablesAging,
    },
    scheduleIII: {
      ...computed.scheduleIII,
      msmePayablesDisclosure,
    },
  };
}

/**
 * Computes Trial Balance with optional Fiscal-Year `fromDate` boundary:
 * - Balance Sheet accounts (ASSET/LIABILITY/EQUITY) carry forward opening balances + prior-period activity.
 * - P&L accounts (INCOME/EXPENSE) isolate `[fromDate, asOfDate]` activity, folding prior-period net P&L
 *   into Retained Earnings (`BS_EQ_RES`) so Trial Balance remains 100% mathematically balanced!
 */
export async function getTrialBalance(params: {
  organizationId: string;
  fromDate?: Date;
  asOfDate?: Date;
}) {
  const accounts = await prisma.ledgerAccount.findMany({
    where: { organizationId: params.organizationId, isActive: true },
    include: { group: true },
    orderBy: { code: "asc" },
  });

  const [priorLines, periodLines] = await Promise.all([
    params.fromDate
      ? prisma.voucherLine.findMany({
          where: {
            voucher: {
              organizationId: params.organizationId,
              status: "POSTED",
              postingDate: { lt: params.fromDate },
            },
          },
          select: { accountId: true, baseDebit: true, baseCredit: true },
        })
      : Promise.resolve([]),
    prisma.voucherLine.findMany({
      where: {
        voucher: {
          organizationId: params.organizationId,
          status: "POSTED",
          ...(params.fromDate || params.asOfDate
            ? {
                postingDate: {
                  ...(params.fromDate ? { gte: params.fromDate } : {}),
                  ...(params.asOfDate ? { lte: params.asOfDate } : {}),
                },
              }
            : {}),
        },
      },
      select: { accountId: true, baseDebit: true, baseCredit: true },
    }),
  ]);

  const priorByAccount = new Map<string, { dr: ReturnType<typeof d>; cr: ReturnType<typeof d> }>();
  for (const line of priorLines) {
    const curr = priorByAccount.get(line.accountId) ?? { dr: d(0), cr: d(0) };
    curr.dr = curr.dr.plus(d(line.baseDebit.toString()));
    curr.cr = curr.cr.plus(d(line.baseCredit.toString()));
    priorByAccount.set(line.accountId, curr);
  }

  const periodByAccount = new Map<string, { dr: ReturnType<typeof d>; cr: ReturnType<typeof d> }>();
  for (const line of periodLines) {
    const curr = periodByAccount.get(line.accountId) ?? { dr: d(0), cr: d(0) };
    curr.dr = curr.dr.plus(d(line.baseDebit.toString()));
    curr.cr = curr.cr.plus(d(line.baseCredit.toString()));
    periodByAccount.set(line.accountId, curr);
  }

  // If fromDate is set, fold prior-period Income/Expense net profit into Retained Earnings opening
  let priorPnlNetCredit = d(0);
  if (params.fromDate) {
    for (const acc of accounts) {
      if (acc.group.nature === "INCOME" || acc.group.nature === "EXPENSE") {
        const openAmt = d(acc.openingBalance.toString());
        const openSigned = acc.openingSide === "DR" ? openAmt : openAmt.negated();
        const prior = priorByAccount.get(acc.id) ?? { dr: d(0), cr: d(0) };
        const priorNetDr = openSigned.plus(prior.dr).minus(prior.cr);
        // Credit excess = profit (negative netDr -> positive credit)
        priorPnlNetCredit = priorPnlNetCredit.minus(priorNetDr);
      }
    }
  }

  const retainedAccountId =
    accounts.find((a) => a.code === "3100")?.id ??
    accounts.find((a) => a.group.scheduleIIICode === "BS_EQ_RES")?.id ??
    null;

  let grandDebit = d(0);
  let grandCredit = d(0);

  const rows: TrialBalanceRow[] = accounts.map((acc) => {
    const isPnl = acc.group.nature === "INCOME" || acc.group.nature === "EXPENSE";
    const openAmt = d(acc.openingBalance.toString());
    const baseOpenSigned = acc.openingSide === "DR" ? openAmt : openAmt.negated();
    const prior = priorByAccount.get(acc.id) ?? { dr: d(0), cr: d(0) };

    let effectiveOpenSigned: ReturnType<typeof d>;
    if (params.fromDate) {
      if (isPnl) {
        effectiveOpenSigned = d(0);
      } else {
        effectiveOpenSigned = baseOpenSigned.plus(prior.dr).minus(prior.cr);
        if (retainedAccountId && acc.id === retainedAccountId && !priorPnlNetCredit.isZero()) {
          effectiveOpenSigned = effectiveOpenSigned.minus(priorPnlNetCredit);
        }
      }
    } else {
      effectiveOpenSigned = baseOpenSigned;
    }

    const openDr = effectiveOpenSigned.gte(0) ? effectiveOpenSigned : d(0);
    const openCr = effectiveOpenSigned.lt(0) ? effectiveOpenSigned.abs() : d(0);
    const period = periodByAccount.get(acc.id) ?? { dr: d(0), cr: d(0) };

    const net = openDr.minus(openCr).plus(period.dr).minus(period.cr);
    const closeDr = net.gte(0) ? net : d(0);
    const closeCr = net.lt(0) ? net.abs() : d(0);

    grandDebit = grandDebit.plus(closeDr);
    grandCredit = grandCredit.plus(closeCr);

    return {
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      nature: acc.group.nature,
      groupName: acc.group.name,
      scheduleIIICode: acc.group.scheduleIIICode,
      openingDebit: toMoneyString(openDr),
      openingCredit: toMoneyString(openCr),
      periodDebit: toMoneyString(period.dr),
      periodCredit: toMoneyString(period.cr),
      closingDebit: toMoneyString(closeDr),
      closingCredit: toMoneyString(closeCr),
      openingSide: acc.openingSide,
    };
  });

  // If fromDate was used and org has no Retained Earnings ledger yet, append synthetic Prior Period Surplus row
  if (params.fromDate && !retainedAccountId && !priorPnlNetCredit.isZero()) {
    const closeDr = priorPnlNetCredit.lt(0) ? priorPnlNetCredit.abs() : d(0);
    const closeCr = priorPnlNetCredit.gte(0) ? priorPnlNetCredit : d(0);
    grandDebit = grandDebit.plus(closeDr);
    grandCredit = grandCredit.plus(closeCr);
    rows.push({
      accountId: "SYNTHETIC_PRIOR_SURPLUS",
      code: "3100",
      name: "Prior Period Retained Surplus / (Deficit)",
      nature: "EQUITY",
      groupName: "Reserves & Surplus",
      scheduleIIICode: "BS_EQ_RES",
      openingDebit: toMoneyString(closeDr),
      openingCredit: toMoneyString(closeCr),
      periodDebit: "0.00",
      periodCredit: "0.00",
      closingDebit: toMoneyString(closeDr),
      closingCredit: toMoneyString(closeCr),
      openingSide: "CR",
    });
  }

  return {
    rows,
    totals: {
      closingDebit: toMoneyString(grandDebit),
      closingCredit: toMoneyString(grandCredit),
      isBalanced: toMoneyString(grandDebit) === toMoneyString(grandCredit),
    },
  };
}
