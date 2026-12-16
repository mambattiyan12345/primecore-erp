import type { ThreeWayMatchStatus } from "@prisma/client";
import { d, toMoneyString } from "@/lib/decimal";

export interface MatchComparisonLine {
  itemCode?: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
}

export interface ThreeWayMatchLineReport {
  description: string;
  poQty: string;
  grnAcceptedQty: string;
  billedQty: string;
  poUnitPrice: string;
  billedUnitPrice: string;
  qtyVariance: string;
  priceVariance: string;
  status: "OK" | "QTY_VARIANCE" | "PRICE_VARIANCE";
}

export interface ThreeWayMatchResult {
  status: ThreeWayMatchStatus;
  lineReports: ThreeWayMatchLineReport[];
  hasQtyVariance: boolean;
  hasPriceVariance: boolean;
}

/**
 * Pure deterministic 3-Way Match evaluator:
 * Compares Purchase Order (PO) vs Goods Receipt Note (GRN) vs Vendor Bill lines
 * using decimal.js without floating-point drift.
 */
export function evaluateThreeWayMatch(params: {
  poLines?: MatchComparisonLine[] | null;
  grnLines?: Array<{ itemCode?: string | null; description: string; acceptedQty: string }> | null;
  billLines: MatchComparisonLine[];
  priceTolerancePercent?: string;
}): ThreeWayMatchResult {
  if (!params.poLines || !params.grnLines) {
    return {
      status: "NO_PO_OR_GRN",
      lineReports: [],
      hasQtyVariance: false,
      hasPriceVariance: false,
    };
  }

  const tolerancePct = d(params.priceTolerancePercent ?? "0");
  let hasQtyVariance = false;
  let hasPriceVariance = false;

  const lineReports: ThreeWayMatchLineReport[] = params.billLines.map((billLine, idx) => {
    const poMatch =
      params.poLines!.find(
        (p) =>
          (billLine.itemCode && p.itemCode === billLine.itemCode) ||
          p.description.toLowerCase() === billLine.description.toLowerCase()
      ) ?? params.poLines![idx];

    const grnMatch =
      params.grnLines!.find(
        (g) =>
          (billLine.itemCode && g.itemCode === billLine.itemCode) ||
          g.description.toLowerCase() === billLine.description.toLowerCase()
      ) ?? params.grnLines![idx];

    const poQty = d(poMatch?.quantity ?? 0);
    const grnQty = d(grnMatch?.acceptedQty ?? 0);
    const billedQty = d(billLine.quantity);

    const poPrice = d(poMatch?.unitPrice ?? 0);
    const billedPrice = d(billLine.unitPrice);

    // Billed qty must not exceed GRN accepted qty or PO qty
    const qtyVariance = billedQty.minus(grnQty);
    const qtyMismatch = billedQty.gt(grnQty) || billedQty.gt(poQty);

    const priceVariance = billedPrice.minus(poPrice);
    const allowedDelta = poPrice.times(tolerancePct).dividedBy(100);
    const priceMismatch = priceVariance.abs().gt(allowedDelta);

    if (qtyMismatch) hasQtyVariance = true;
    if (priceMismatch) hasPriceVariance = true;

    const lineStatus = qtyMismatch
      ? "QTY_VARIANCE"
      : priceMismatch
      ? "PRICE_VARIANCE"
      : "OK";

    return {
      description: billLine.description,
      poQty: toMoneyString(poQty),
      grnAcceptedQty: toMoneyString(grnQty),
      billedQty: toMoneyString(billedQty),
      poUnitPrice: toMoneyString(poPrice),
      billedUnitPrice: toMoneyString(billedPrice),
      qtyVariance: toMoneyString(qtyVariance),
      priceVariance: toMoneyString(priceVariance),
      status: lineStatus,
    };
  });

  const status: ThreeWayMatchStatus = hasQtyVariance
    ? "QTY_VARIANCE"
    : hasPriceVariance
    ? "PRICE_VARIANCE"
    : "MATCHED";

  return {
    status,
    lineReports,
    hasQtyVariance,
    hasPriceVariance,
  };
}
