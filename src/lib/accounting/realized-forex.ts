import { d, mulMoney, roundMoney } from "@/lib/decimal";

export interface RealizedForexCalcResult {
  bookingBaseTotal: string;
  settlementBaseTotal: string;
  realizedDiff: string; // positive = Gain, negative = Loss
}

/**
 * Pure Realized Forex calculator using decimal.js:
 * - For AR (receivable): Gain when settlementRate > bookingRate (receive more base currency)
 * - For AP (payable): Gain when settlementRate < bookingRate (pay less base currency)
 */
export function computeRealizedForexDiff(params: {
  side: "AR" | "AP";
  foreignAmount: string;
  bookingRate: string;
  settlementRate: string;
}): RealizedForexCalcResult {
  const bookingBase = roundMoney(mulMoney(params.foreignAmount, params.bookingRate, 4), 2);
  const settlementBase = roundMoney(mulMoney(params.foreignAmount, params.settlementRate, 4), 2);

  const diff =
    params.side === "AR"
      ? roundMoney(settlementBase.minus(bookingBase), 2)
      : roundMoney(bookingBase.minus(settlementBase), 2);

  return {
    bookingBaseTotal: bookingBase.toFixed(2),
    settlementBaseTotal: settlementBase.toFixed(2),
    realizedDiff: diff.toFixed(2),
  };
}
