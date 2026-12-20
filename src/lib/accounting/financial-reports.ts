import { prisma } from "@/lib/db";
import { d, divMoney, roundMoney, toMoneyString } from "@/lib/decimal";
import type { TrialBalanceRow } from "@/types/accounting";

export interface AgingBuckets {
  b0_30: string;
  b31_60: string;
  b61_90: string;
  b90plus: string;
  total: string;
}

export interface FinancialStatementsResult {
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
    cashAndBankClosing: string;
    indirectBreakdown: {
      netProfit: string;
      depreciationAddBack: string;
      deltaReceivables: string;
      deltaInventory: string;
      deltaPayables: string;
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
  };
}

export function computeAgingBuckets(
  items: Array<{ dueDate: Date; balanceDue: { toString(): string } }>,
  now: Date
): AgingBuckets {
  const buckets = { b0_30: d(0), b31_60: d(0), b61_90: d(0), b90plus: d(0) };
  for (const item of items) {
    const bal = d(item.balanceDue.toString());
    if (bal.lte(0)) continue;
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
  let cashEquivalents = d(0);
  let depreciationExpense = d(input.depreciationVoucherTotal ?? "0");

  let arOpening = d(0);
  let arClosing = d(0);
  let invOpening = d(0);
  let invClosing = d(0);
  let apOpening = d(0);
  let apClosing = d(0);

  const scheduleIIIByCode = new Map<string, { label: string; amount: ReturnType<typeof d>; side: "ASSET" | "EQ_LIAB" }>();

  for (const row of input.tbRows) {
    const openNet = d(row.openingDebit).minus(d(row.openingCredit));
    const closeNet = d(row.closingDebit).minus(d(row.closingCredit));
    const labelKey = `${row.groupName} ${row.name}`.toLowerCase();
    const s3 = row.scheduleIIICode ?? "";

    if (row.nature === "INCOME") {
      totalIncome = totalIncome.plus(closeNet.negated());
    }
    if (row.nature === "EXPENSE") {
      totalExpense = totalExpense.plus(closeNet);
      if (
        !input.depreciationVoucherTotal &&
        (labelKey.includes("depreciation") || labelKey.includes("amortization"))
      ) {
        depreciationExpense = depreciationExpense.plus(closeNet.gt(0) ? closeNet : d(0));
      }
    }
    if (row.nature === "ASSET") {
      totalAssets = totalAssets.plus(closeNet);
      const isCurrentAsset =
        s3.startsWith("BS_CA") ||
        labelKey.includes("current asset") ||
        labelKey.includes("receivable") ||
        labelKey.includes("debtor") ||
        labelKey.includes("inventory") ||
        labelKey.includes("stock") ||
        labelKey.includes("cash") ||
        labelKey.includes("bank");
      if (isCurrentAsset) {
        currentAssets = currentAssets.plus(closeNet);
      }
      if (s3 === "BS_CA_CASH" || labelKey.includes("cash") || labelKey.includes("bank")) {
        cashEquivalents = cashEquivalents.plus(closeNet);
      }
      if (s3 === "BS_CA_TR" || labelKey.includes("receivable") || labelKey.includes("debtor")) {
        arOpening = arOpening.plus(openNet);
        arClosing = arClosing.plus(closeNet);
      }
      if (s3 === "BS_CA_INV" || labelKey.includes("inventory") || labelKey.includes("stock in hand")) {
        invOpening = invOpening.plus(openNet);
        invClosing = invClosing.plus(closeNet);
      }
      const code = s3 || "BS_ASSETS_OTHER";
      const cur = scheduleIIIByCode.get(code) ?? { label: row.groupName, amount: d(0), side: "ASSET" as const };
      cur.amount = cur.amount.plus(closeNet);
      scheduleIIIByCode.set(code, cur);
    }
    if (row.nature === "LIABILITY") {
      const liabOpen = openNet.negated();
      const liabClose = closeNet.negated();
      totalLiabilities = totalLiabilities.plus(liabClose);
      const isCurrentLiab =
        s3.startsWith("BS_CL") ||
        labelKey.includes("current liab") ||
        labelKey.includes("payable") ||
        labelKey.includes("creditor") ||
        labelKey.includes("duties") ||
        labelKey.includes("tax");
      if (isCurrentLiab) {
        currentLiabilities = currentLiabilities.plus(liabClose);
      }
      if (s3 === "BS_CL_TP" || labelKey.includes("payable") || labelKey.includes("creditor")) {
        apOpening = apOpening.plus(liabOpen);
        apClosing = apClosing.plus(liabClose);
      }
      const code = s3 || "BS_LIAB_OTHER";
      const cur = scheduleIIIByCode.get(code) ?? { label: row.groupName, amount: d(0), side: "EQ_LIAB" as const };
      cur.amount = cur.amount.plus(liabClose);
      scheduleIIIByCode.set(code, cur);
    }
    if (row.nature === "EQUITY") {
      const eq = closeNet.negated();
      totalEquity = totalEquity.plus(eq);
      const code = s3 || "BS_EQ_CAPITAL";
      const cur = scheduleIIIByCode.get(code) ?? { label: row.groupName, amount: d(0), side: "EQ_LIAB" as const };
      cur.amount = cur.amount.plus(eq);
      scheduleIIIByCode.set(code, cur);
    }
  }

  const netProfit = totalIncome.minus(totalExpense);
  const totalEquityWithProfit = totalEquity.plus(netProfit);

  // Indirect Operating Cash Flow:
  // Net Profit + Non-Cash Depreciation - ΔAR - ΔInventory + ΔAP
  const deltaAR = arClosing.minus(arOpening);
  const deltaInventory = invClosing.minus(invOpening);
  const deltaAP = apClosing.minus(apOpening);
  const workingCapitalAdjustment = deltaAP.minus(deltaAR).minus(deltaInventory);
  const operatingCashFlow = roundMoney(
    netProfit.plus(depreciationExpense).plus(workingCapitalAdjustment),
    2
  );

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

  const dsoDays = totalIncome.gt(0)
    ? divMoney(arForDso.times(365), totalIncome, 1).toFixed(1)
    : "0.0";
  const dpoDays = totalExpense.gt(0)
    ? divMoney(apForDpo.times(365), totalExpense, 1).toFixed(1)
    : "0.0";

  // Monthly burn = positive cash outflow when net operating cash flow or profit is negative,
  // or monthly operating expense run-rate when estimating burn
  const monthlyExpenseRunRate = divMoney(totalExpense, 12, 2);
  const netMonthlyBurn = operatingCashFlow.lt(0)
    ? divMoney(operatingCashFlow.abs(), 12, 2)
    : d(0);
  const effectiveMonthlyBurn = netMonthlyBurn.gt(0) ? netMonthlyBurn : monthlyExpenseRunRate;
  const cashRunwayMonths =
    effectiveMonthlyBurn.gt(0) && cashEquivalents.gt(0)
      ? divMoney(cashEquivalents, effectiveMonthlyBurn, 1).toFixed(1)
      : cashEquivalents.gt(0)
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
      cashAndBankClosing: toMoneyString(cashEquivalents),
      indirectBreakdown: {
        netProfit: toMoneyString(netProfit),
        depreciationAddBack: toMoneyString(depreciationExpense),
        deltaReceivables: toMoneyString(deltaAR),
        deltaInventory: toMoneyString(deltaInventory),
        deltaPayables: toMoneyString(deltaAP),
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
    },
  };
}

export async function getFinancialStatements(params: {
  organizationId: string;
  asOfDate?: Date;
}): Promise<FinancialStatementsResult> {
  const now = params.asOfDate ?? new Date();
  const [tb, openInvoices, openBills, depVouchers] = await Promise.all([
    getTrialBalance({ organizationId: params.organizationId, asOfDate: params.asOfDate }),
    prisma.salesInvoice.findMany({
      where: { organizationId: params.organizationId, status: { in: ["POSTED", "PARTIAL"] } },
      select: { dueDate: true, balanceDue: true },
    }),
    prisma.vendorBill.findMany({
      where: { organizationId: params.organizationId, status: { in: ["POSTED", "PARTIAL"] } },
      select: { dueDate: true, balanceDue: true },
    }),
    prisma.voucher.aggregate({
      where: {
        organizationId: params.organizationId,
        voucherType: "DEPRECIATION",
        status: "POSTED",
        ...(params.asOfDate ? { postingDate: { lte: params.asOfDate } } : {}),
      },
      _sum: { totalBaseDebit: true },
    }),
  ]);

  const receivablesAging = computeAgingBuckets(openInvoices, now);
  const payablesAging = computeAgingBuckets(openBills, now);
  const depVoucherTotal = depVouchers._sum.totalBaseDebit?.toString() ?? "";

  const computed = computeIndirectCashFlowMetrics({
    tbRows: tb.rows,
    openReceivablesTotal: receivablesAging.total,
    openPayablesTotal: payablesAging.total,
    depreciationVoucherTotal: depVoucherTotal && d(depVoucherTotal).gt(0) ? depVoucherTotal : undefined,
  });

  return {
    trialBalance: tb,
    summary: computed.summary,
    cashFlow: computed.cashFlow,
    ratios: computed.ratios,
    aging: {
      receivables: receivablesAging,
      payables: payablesAging,
    },
    scheduleIII: computed.scheduleIII,
  };
}

export async function getTrialBalance(params: {
  organizationId: string;
  asOfDate?: Date;
}) {
  const accounts = await prisma.ledgerAccount.findMany({
    where: { organizationId: params.organizationId, isActive: true },
    include: { group: true },
    orderBy: { code: "asc" },
  });

  const postedLines = await prisma.voucherLine.findMany({
    where: {
      voucher: {
        organizationId: params.organizationId,
        status: "POSTED",
        ...(params.asOfDate ? { postingDate: { lte: params.asOfDate } } : {}),
      },
    },
    select: {
      accountId: true,
      baseDebit: true,
      baseCredit: true,
    },
  });

  const byAccount = new Map<string, { dr: ReturnType<typeof d>; cr: ReturnType<typeof d> }>();
  for (const line of postedLines) {
    const curr = byAccount.get(line.accountId) ?? { dr: d(0), cr: d(0) };
    curr.dr = curr.dr.plus(d(line.baseDebit.toString()));
    curr.cr = curr.cr.plus(d(line.baseCredit.toString()));
    byAccount.set(line.accountId, curr);
  }

  let grandDebit = d(0);
  let grandCredit = d(0);

  const rows: TrialBalanceRow[] = accounts.map((acc) => {
    const openAmt = d(acc.openingBalance.toString());
    const openDr = acc.openingSide === "DR" ? openAmt : d(0);
    const openCr = acc.openingSide === "CR" ? openAmt : d(0);
    const period = byAccount.get(acc.id) ?? { dr: d(0), cr: d(0) };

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

  return {
    rows,
    totals: {
      closingDebit: toMoneyString(grandDebit),
      closingCredit: toMoneyString(grandCredit),
      isBalanced: toMoneyString(grandDebit) === toMoneyString(grandCredit),
    },
  };
}
