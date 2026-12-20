import { prisma } from "@/lib/db";
import { getFinancialStatements } from "@/lib/accounting/financial-reports";
import { d, formatCurrency, roundMoney, sumMoney } from "@/lib/decimal";
import type { ExportDataset, GenerativeBlock } from "@/lib/bot/types";

export interface HealthScoreInputs {
  currentRatio: string;
  cashRunwayMonths: string;
  cashAndBankClosing: string;
  netMarginPct: string;
  operatingCashFlow: string;
  dsoDays: string;
  dpoDays: string;
  overdueReceivables: string;
  totalReceivables: string;
  lowStockCount: number;
  negativeStockCount: number;
  totalItemsCount: number;
  criticalAnomalyCount: number;
  highAnomalyCount: number;
  trialBalanceBalanced: boolean;
  lockedPeriodsCount: number;
}

export interface CfoHealthScoreResult {
  healthScore: number;
  grade: "EXCELLENT" | "STRONG" | "WATCH" | "CRITICAL";
  pillars: Array<{
    key: string;
    label: string;
    score: number;
    maxScore: number;
    status: "GOOD" | "WARN" | "RISK";
    detail: string;
  }>;
}

/**
 * Pure deterministic 0–100 Company Financial & Operational Health Score across 5 pillars:
 * 1. Liquidity (25 pts)
 * 2. Profitability (25 pts)
 * 3. Working Capital (20 pts)
 * 4. Inventory Efficiency (15 pts)
 * 5. Compliance & Control Hygiene (15 pts)
 */
export function computeCfoHealthScore(input: HealthScoreInputs): CfoHealthScoreResult {
  // 1) Liquidity (25 pts)
  let liqScore = 0;
  const cr = input.currentRatio === "N/A" ? (d(input.cashAndBankClosing).gt(0) ? 2.0 : 1.0) : Number(input.currentRatio);
  const runway = input.cashRunwayMonths.includes("+") ? 24 : Number(input.cashRunwayMonths);
  const cashPositive = d(input.cashAndBankClosing).gt(0);

  if (cr >= 1.5) liqScore += 13;
  else if (cr >= 1.0) liqScore += 9;
  else if (cr >= 0.7) liqScore += 4;

  if (runway >= 6) liqScore += 10;
  else if (runway >= 3) liqScore += 6;
  else if (runway >= 1) liqScore += 3;

  if (cashPositive) liqScore += 2;
  liqScore = Math.min(25, Math.max(0, liqScore));

  // 2) Profitability (25 pts)
  let profScore = 0;
  const margin = Number(input.netMarginPct);
  const ocf = d(input.operatingCashFlow);

  if (margin >= 20) profScore += 15;
  else if (margin >= 10) profScore += 12;
  else if (margin >= 3) profScore += 8;
  else if (margin >= 0) profScore += 4;

  if (ocf.gt(0)) profScore += 10;
  else if (ocf.eq(0)) profScore += 5;
  else profScore += 1;
  profScore = Math.min(25, Math.max(0, profScore));

  // 3) Working Capital (20 pts)
  let wcScore = 0;
  const dso = Number(input.dsoDays);
  const totalAr = d(input.totalReceivables);
  const overdueAr = d(input.overdueReceivables);
  const overduePct = totalAr.gt(0) ? overdueAr.dividedBy(totalAr).times(100).toNumber() : 0;

  if (dso <= 35) wcScore += 10;
  else if (dso <= 60) wcScore += 7;
  else if (dso <= 90) wcScore += 4;
  else wcScore += 1;

  if (overduePct <= 10) wcScore += 10;
  else if (overduePct <= 25) wcScore += 7;
  else if (overduePct <= 50) wcScore += 4;
  else wcScore += 1;
  wcScore = Math.min(20, Math.max(0, wcScore));

  // 4) Inventory Efficiency (15 pts)
  let invScore = 15;
  if (input.negativeStockCount > 0) invScore -= Math.min(9, input.negativeStockCount * 4);
  if (input.lowStockCount > 0) invScore -= Math.min(6, input.lowStockCount * 2);
  invScore = Math.min(15, Math.max(0, invScore));

  // 5) Compliance & Control Hygiene (15 pts)
  let compScore = 15;
  if (!input.trialBalanceBalanced) compScore -= 8;
  if (input.criticalAnomalyCount > 0) compScore -= Math.min(6, input.criticalAnomalyCount * 3);
  if (input.highAnomalyCount > 0) compScore -= Math.min(4, input.highAnomalyCount);
  if (input.lockedPeriodsCount === 0 && input.criticalAnomalyCount > 0) compScore -= 1;
  compScore = Math.min(15, Math.max(0, compScore));

  const total = Math.min(100, Math.max(0, liqScore + profScore + wcScore + invScore + compScore));
  const grade: CfoHealthScoreResult["grade"] =
    total >= 82 ? "EXCELLENT" : total >= 65 ? "STRONG" : total >= 45 ? "WATCH" : "CRITICAL";

  const statusFor = (score: number, max: number): "GOOD" | "WARN" | "RISK" => {
    const ratio = score / max;
    return ratio >= 0.75 ? "GOOD" : ratio >= 0.45 ? "WARN" : "RISK";
  };

  return {
    healthScore: total,
    grade,
    pillars: [
      {
        key: "liquidity",
        label: "Liquidity & Cash Runway",
        score: liqScore,
        maxScore: 25,
        status: statusFor(liqScore, 25),
        detail: `Current Ratio ${input.currentRatio}, Runway ${input.cashRunwayMonths} mo`,
      },
      {
        key: "profitability",
        label: "Profitability & Cash Conversion",
        score: profScore,
        maxScore: 25,
        status: statusFor(profScore, 25),
        detail: `Net Margin ${input.netMarginPct}%, Operating CF ${input.operatingCashFlow}`,
      },
      {
        key: "working_capital",
        label: "Working Capital & AR Velocity",
        score: wcScore,
        maxScore: 20,
        status: statusFor(wcScore, 20),
        detail: `DSO ${input.dsoDays}d, DPO ${input.dpoDays}d, Overdue AR ${overduePct.toFixed(0)}%`,
      },
      {
        key: "inventory",
        label: "Inventory & Stock Health",
        score: invScore,
        maxScore: 15,
        status: statusFor(invScore, 15),
        detail:
          input.totalItemsCount === 0
            ? "Service / zero-inventory org"
            : `${input.lowStockCount} low-stock, ${input.negativeStockCount} negative-stock across ${input.totalItemsCount} SKUs`,
      },
      {
        key: "compliance",
        label: "Controls & Compliance Hygiene",
        score: compScore,
        maxScore: 15,
        status: statusFor(compScore, 15),
        detail: `TB ${input.trialBalanceBalanced ? "Balanced" : "UNBALANCED"}, ${input.criticalAnomalyCount} critical & ${input.highAnomalyCount} high alerts`,
      },
    ],
  };
}

export function compute90DayCashflowBuckets(params: {
  openInvoices: Array<{ dueDate: Date; balanceDue: { toString(): string } }>;
  openBills: Array<{ dueDate: Date; balanceDue: { toString(): string } }>;
  avgMonthlyPayroll: ReturnType<typeof d>;
  now: Date;
}) {
  const { openInvoices, openBills, avgMonthlyPayroll, now } = params;
  return [
    { label: "0–30 Days", min: -Infinity, max: 30 },
    { label: "31–60 Days", min: 31, max: 60 },
    { label: "61–90 Days", min: 61, max: 90 },
  ].map((b) => {
    const inflow = sumMoney(
      openInvoices
        .filter((inv) => {
          const days = Math.ceil((inv.dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
          return days >= b.min && days <= b.max;
        })
        .map((i) => i.balanceDue.toString())
    );
    const apOut = sumMoney(
      openBills
        .filter((bill) => {
          const days = Math.ceil((bill.dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
          return days >= b.min && days <= b.max;
        })
        .map((b2) => b2.balanceDue.toString())
    );
    const outflow = roundMoney(apOut.plus(avgMonthlyPayroll), 2);
    const net = roundMoney(inflow.minus(outflow), 2);
    return {
      bucket: b.label,
      inflow: Number(inflow.toFixed(2)),
      outflow: Number(outflow.toFixed(2)),
      net: Number(net.toFixed(2)),
    };
  });
}

export async function generateCfoExecutiveBrief(params: {
  organizationId: string;
  companyName: string;
  companyTaxId?: string | null;
  currencyCode: string;
  fiscalYear?: string;
}) {
  const now = new Date();
  const [
    statements,
    openInvoices,
    openBills,
    items,
    stockEntries,
    anomalies,
    pendingApprovals,
    lockedPeriods,
    payrollRuns,
    taxFilings,
  ] = await Promise.all([
    getFinancialStatements({ organizationId: params.organizationId }),
    prisma.salesInvoice.findMany({
      where: {
        organizationId: params.organizationId,
        status: { in: ["POSTED", "PARTIAL"] },
        balanceDue: { gt: 0 },
      },
      include: { customer: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
    }),
    prisma.vendorBill.findMany({
      where: {
        organizationId: params.organizationId,
        status: { in: ["POSTED", "PARTIAL"] },
        balanceDue: { gt: 0 },
      },
      include: { vendor: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
    }),
    prisma.item.findMany({
      where: { organizationId: params.organizationId, isActive: true },
      select: { id: true, sku: true, name: true, reorderPoint: true, standardCost: true },
    }),
    prisma.stockLedgerEntry.findMany({
      where: { organizationId: params.organizationId },
      select: { itemId: true, qtyDelta: true },
    }),
    prisma.anomalyAlert.findMany({
      where: { organizationId: params.organizationId, isResolved: false },
      orderBy: { detectedAt: "desc" },
      take: 30,
    }),
    prisma.approvalRequest.count({
      where: { organizationId: params.organizationId, status: "PENDING" },
    }),
    prisma.recordLock.count({
      where: { organizationId: params.organizationId, isActive: true },
    }),
    prisma.payrollRun.findMany({
      where: { organizationId: params.organizationId },
      orderBy: { payDate: "desc" },
      take: 3,
      select: { totalNetPay: true },
    }),
    prisma.taxReturnFiling.count({
      where: { organizationId: params.organizationId },
    }),
  ]);

  const qtyByItem = new Map<string, ReturnType<typeof d>>();
  for (const e of stockEntries) {
    qtyByItem.set(e.itemId, (qtyByItem.get(e.itemId) ?? d(0)).plus(d(e.qtyDelta.toString())));
  }

  const lowStockItems: Array<{ sku: string; name: string; onHand: string; reorderPoint: string }> = [];
  let negativeStockCount = 0;
  for (const item of items) {
    const onHand = qtyByItem.get(item.id) ?? d(0);
    const reorder = d(item.reorderPoint.toString());
    if (onHand.lt(0)) negativeStockCount++;
    if (reorder.gt(0) && onHand.lt(reorder)) {
      lowStockItems.push({
        sku: item.sku,
        name: item.name,
        onHand: onHand.toFixed(2),
        reorderPoint: reorder.toFixed(2),
      });
    }
  }

  const overdueInvoices = openInvoices.filter((inv) => inv.dueDate < now);
  const overdueTotal = roundMoney(
    sumMoney(overdueInvoices.map((i) => i.balanceDue.toString())),
    2
  );
  const criticalAnomalyCount = anomalies.filter((a) => a.severity === "CRITICAL").length;
  const highAnomalyCount = anomalies.filter((a) => a.severity === "HIGH").length;

  const health = computeCfoHealthScore({
    currentRatio: statements.ratios.currentRatio,
    cashRunwayMonths: statements.ratios.cashRunwayMonths,
    cashAndBankClosing: statements.cashFlow.cashAndBankClosing,
    netMarginPct: statements.ratios.netMarginPct,
    operatingCashFlow: statements.cashFlow.operatingCashFlow,
    dsoDays: statements.ratios.dsoDays,
    dpoDays: statements.ratios.dpoDays,
    overdueReceivables: overdueTotal.toFixed(2),
    totalReceivables: statements.aging.receivables.total,
    lowStockCount: lowStockItems.length,
    negativeStockCount,
    totalItemsCount: items.length,
    criticalAnomalyCount,
    highAnomalyCount,
    trialBalanceBalanced: statements.trialBalance.totals.isBalanced,
    lockedPeriodsCount: lockedPeriods,
  });

  // Read-only 90-day cashflow projection buckets across ALL open invoices & bills
  const avgPayroll =
    payrollRuns.length > 0
      ? sumMoney(payrollRuns.map((p) => p.totalNetPay.toString())).dividedBy(payrollRuns.length)
      : d(0);

  const forecastBuckets = compute90DayCashflowBuckets({
    openInvoices,
    openBills,
    avgMonthlyPayroll: avgPayroll,
    now,
  });

  // Prioritized executable recommendations
  const recommendations: Array<{
    id: string;
    priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
    title: string;
    impact: string;
    actionLabel: string;
    actionPrompt?: string;
    actionHref?: string;
  }> = [];

  if (!statements.trialBalance.totals.isBalanced) {
    recommendations.push({
      id: "tb-imbalance",
      priority: "CRITICAL",
      title: "Resolve Trial Balance Imbalance",
      impact: `Dr ${statements.trialBalance.totals.closingDebit} vs Cr ${statements.trialBalance.totals.closingCredit}`,
      actionLabel: "Inspect Financial Statements",
      actionHref: "/reports/financials?tab=trial-balance",
    });
  }

  if (overdueTotal.gt(0)) {
    recommendations.push({
      id: "collect-overdue-ar",
      priority: overdueTotal.gt(d(statements.cashFlow.cashAndBankClosing).times(0.25)) ? "CRITICAL" : "HIGH",
      title: `Accelerate Collection on ${overdueInvoices.length} Overdue Invoices`,
      impact: `${formatCurrency(overdueTotal, params.currencyCode)} trapped in overdue AR (DSO ${statements.ratios.dsoDays} days)`,
      actionLabel: "View Bills Receivable",
      actionPrompt: "Run the bills-receivable report and list top overdue customers",
      actionHref: "/reports/suite?report=bills-receivable",
    });
  }

  if (lowStockItems.length > 0 || negativeStockCount > 0) {
    recommendations.push({
      id: "reorder-stock",
      priority: negativeStockCount > 0 ? "CRITICAL" : "HIGH",
      title: `Replenish ${lowStockItems.length} Low-Stock SKUs${negativeStockCount > 0 ? ` & Fix ${negativeStockCount} Negative Stock` : ""}`,
      impact: `Top at-risk SKUs: ${lowStockItems.slice(0, 3).map((s) => s.sku).join(", ") || "See Stock Summary"}`,
      actionLabel: "Run MRP Shortage Plan",
      actionPrompt: "Show MRP material requirements and stock summary",
      actionHref: "/manufacturing/mrp",
    });
  }

  if (criticalAnomalyCount > 0 || highAnomalyCount > 0) {
    recommendations.push({
      id: "triage-anomalies",
      priority: criticalAnomalyCount > 0 ? "CRITICAL" : "HIGH",
      title: `Triage ${criticalAnomalyCount + highAnomalyCount} High/Critical Control Alerts`,
      impact: anomalies[0]?.message ?? "Duplicate vendor refs, 3-way variances, or >2σ expense spikes detected",
      actionLabel: "Run Fresh Anomaly Scan",
      actionPrompt: "Run anomaly scan and explain every high-severity finding",
      actionHref: "/intelligence/anomalies",
    });
  }

  if (pendingApprovals > 0) {
    recommendations.push({
      id: "clear-approvals",
      priority: "MEDIUM",
      title: `Clear ${pendingApprovals} Pending Approval Request(s)`,
      impact: "Unblocks staged financial postings and procurement workflows",
      actionLabel: "Review Pending Approvals",
      actionPrompt: "List all pending approvals",
      actionHref: "/settings/approvals",
    });
  }

  if (taxFilings === 0) {
    recommendations.push({
      id: "compliance-readiness",
      priority: "MEDIUM",
      title: "Generate Statutory Tax Filing Draft",
      impact: "No compliance return drafts generated yet for this company",
      actionLabel: "Open Compliance Center",
      actionPrompt: "Show statutory compliance overview",
      actionHref: "/reports/compliance",
    });
  }

  if (recommendations.length === 0) {
    recommendations.push({
      id: "healthy-ops",
      priority: "LOW",
      title: "Maintain Monthly Close & Backup Cadence",
      impact: "Books are balanced with no overdue AR or critical control anomalies",
      actionLabel: "Lock Closed Period",
      actionHref: "/settings/locking-audit",
    });
  }

  const agingChartData = [
    {
      bucket: "0-30d",
      receivables: Number(statements.aging.receivables.b0_30),
      payables: Number(statements.aging.payables.b0_30),
    },
    {
      bucket: "31-60d",
      receivables: Number(statements.aging.receivables.b31_60),
      payables: Number(statements.aging.payables.b31_60),
    },
    {
      bucket: "61-90d",
      receivables: Number(statements.aging.receivables.b61_90),
      payables: Number(statements.aging.payables.b61_90),
    },
    {
      bucket: "90+d",
      receivables: Number(statements.aging.receivables.b90plus),
      payables: Number(statements.aging.payables.b90plus),
    },
  ];

  const kpis = [
    {
      label: "Company Health Score",
      value: `${health.healthScore}/100`,
      sublabel: health.grade,
      tone:
        health.grade === "EXCELLENT" || health.grade === "STRONG"
          ? ("success" as const)
          : health.grade === "WATCH"
            ? ("warning" as const)
            : ("destructive" as const),
    },
    {
      label: "Total Revenue",
      value: formatCurrency(statements.summary.totalIncome, params.currencyCode),
      sublabel: `Net Margin ${statements.ratios.netMarginPct}%`,
      tone: "default" as const,
    },
    {
      label: "Net Profit",
      value: formatCurrency(statements.summary.netProfit, params.currencyCode),
      sublabel: `Op. Cash Flow ${formatCurrency(statements.cashFlow.operatingCashFlow, params.currencyCode)}`,
      tone: d(statements.summary.netProfit).gte(0) ? ("success" as const) : ("destructive" as const),
    },
    {
      label: "Cash & Bank",
      value: formatCurrency(statements.cashFlow.cashAndBankClosing, params.currencyCode),
      sublabel: `Runway ${statements.ratios.cashRunwayMonths} mo`,
      tone: "default" as const,
    },
    {
      label: "Current Ratio",
      value: statements.ratios.currentRatio,
      sublabel: `DSO ${statements.ratios.dsoDays}d • DPO ${statements.ratios.dpoDays}d`,
      tone: "default" as const,
    },
    {
      label: "Overdue Receivables",
      value: formatCurrency(overdueTotal, params.currencyCode),
      sublabel: `${overdueInvoices.length} overdue invoice(s)`,
      tone: overdueTotal.gt(0) ? ("warning" as const) : ("success" as const),
    },
  ];

  const exportDataset: ExportDataset = {
    title: "Executive CFO Health & Financial Analytics Brief",
    subtitle: `Health Score ${health.healthScore}/100 (${health.grade}) — Indirect Cash Flow, Ratios, Aging & Guidance`,
    companyName: params.companyName,
    companyTaxId: params.companyTaxId,
    fiscalYear: params.fiscalYear,
    currencyCode: params.currencyCode,
    generatedAt: now.toISOString(),
    kpis: kpis.map((k) => ({ label: k.label, value: k.value, tone: k.tone })),
    sheets: [
      {
        name: "Executive KPIs & Cash Flow",
        columns: [
          { key: "metric", label: "Metric", align: "left", format: "text" },
          { key: "value", label: "Value", align: "right", format: "text" },
          { key: "notes", label: "Notes", align: "left", format: "text" },
        ],
        rows: [
          { metric: "Total Income", value: statements.summary.totalIncome, notes: params.currencyCode },
          { metric: "Total Expense", value: statements.summary.totalExpense, notes: params.currencyCode },
          { metric: "Net Profit / (Loss)", value: statements.summary.netProfit, notes: `Margin ${statements.ratios.netMarginPct}%` },
          { metric: "Depreciation Add-Back", value: statements.cashFlow.indirectBreakdown.depreciationAddBack, notes: "Non-cash expense" },
          { metric: "Working Capital Adjustment", value: statements.cashFlow.indirectBreakdown.workingCapitalAdjustment, notes: "ΔAP - ΔAR - ΔInventory" },
          { metric: "Indirect Operating Cash Flow", value: statements.cashFlow.operatingCashFlow, notes: "Net Profit + Dep + WC Adj" },
          { metric: "Cash & Bank Closing", value: statements.cashFlow.cashAndBankClosing, notes: `Runway ${statements.ratios.cashRunwayMonths} months` },
          { metric: "Current Ratio / Quick Ratio", value: `${statements.ratios.currentRatio} / ${statements.ratios.quickRatio}`, notes: `Debt/Equity ${statements.ratios.debtToEquity}` },
          { metric: "DSO / DPO (Days)", value: `${statements.ratios.dsoDays}d / ${statements.ratios.dpoDays}d`, notes: `Monthly Burn ${statements.ratios.monthlyBurn}` },
        ],
      },
      {
        name: "Health Pillars",
        columns: [
          { key: "label", label: "Pillar", align: "left", format: "text" },
          { key: "score", label: "Score", align: "right", format: "number" },
          { key: "maxScore", label: "Max", align: "right", format: "number" },
          { key: "status", label: "Status", align: "left", format: "text" },
          { key: "detail", label: "Assessment", align: "left", format: "text" },
        ],
        rows: health.pillars.map((p) => ({ ...p })),
      },
      {
        name: "AR vs AP Aging",
        columns: [
          { key: "bucket", label: "Aging Bucket", align: "left", format: "text" },
          { key: "receivables", label: "Receivables", align: "right", format: "currency" },
          { key: "payables", label: "Payables", align: "right", format: "currency" },
        ],
        rows: agingChartData,
      },
      {
        name: "90-Day Cashflow Projection",
        columns: [
          { key: "bucket", label: "Horizon", align: "left", format: "text" },
          { key: "inflow", label: "Expected Inflow", align: "right", format: "currency" },
          { key: "outflow", label: "Expected Outflow", align: "right", format: "currency" },
          { key: "net", label: "Net Cashflow", align: "right", format: "currency" },
        ],
        rows: forecastBuckets,
      },
    ],
    advisoryNotes: recommendations.map((r) => ({
      priority: r.priority,
      title: r.title,
      detail: r.impact,
    })),
  };

  const blocks: GenerativeBlock[] = [
    { type: "kpi_grid", title: "Executive Financial Snapshot", items: kpis },
    {
      type: "advisory_panel",
      healthScore: health.healthScore,
      grade: health.grade,
      pillars: health.pillars,
      recommendations,
    },
    {
      type: "chart",
      title: "Receivables vs Payables Aging Profile",
      subtitle: `Base currency: ${params.currencyCode}`,
      chartType: "bar",
      currencyCode: params.currencyCode,
      xKey: "bucket",
      series: [
        { key: "receivables", label: "Receivables (AR)", color: "#4F46E5" },
        { key: "payables", label: "Payables (AP)", color: "#F59E0B" },
      ],
      data: agingChartData,
    },
    {
      type: "chart",
      title: "90-Day Projected Cash Inflow vs Outflow",
      subtitle: "Includes open invoices, vendor bills & rolling payroll run-rate",
      chartType: "composed",
      currencyCode: params.currencyCode,
      xKey: "bucket",
      series: [
        { key: "inflow", label: "Inflow", color: "#10B981" },
        { key: "outflow", label: "Outflow", color: "#EF4444" },
        { key: "net", label: "Net Cashflow", color: "#4F46E5" },
      ],
      data: forecastBuckets,
    },
    {
      type: "export_bar",
      label: "Download Executive CFO Brief",
      dataset: exportDataset,
    },
  ];

  return {
    health,
    statements,
    recommendations,
    overdueCount: overdueInvoices.length,
    overdueTotal: overdueTotal.toFixed(2),
    lowStockCount: lowStockItems.length,
    blocks,
    exportDataset,
  };
}
