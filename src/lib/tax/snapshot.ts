import { d, divMoney, mulMoney, roundMoney, sumMoney, toMoneyString } from "@/lib/decimal";
import type { TaxCalculationInput, TaxComponentLine, TaxSnapshot } from "@/types/tax";
import {
  computeIndiaGstBreakdown,
  evaluateSection17_5Itc,
  resolveIndiaGstSupply,
  type IndiaGstHsnSummaryRow,
  type IndiaGstLineInput,
  type IndiaGstRateBucket,
  type IndiaGstSupplyType,
  type Section17_5BlockedCategory,
} from "@/lib/tax/india-gst";

export interface ExtendedTaxCalculationInput extends TaxCalculationInput {
  lines?: IndiaGstLineInput[];
  sellerGstin?: string | null;
  sellerStateCode?: string | null;
  buyerGstin?: string | null;
  supplyType?: IndiaGstSupplyType;
  isItcBlocked17_5?: boolean;
  blockedItcCategory?: Section17_5BlockedCategory | null;
  usStateRatePercent?: string;
  usLocalRatePercent?: string;
  usTaxExempt?: boolean;
}

export interface ExtendedTaxSnapshot extends TaxSnapshot {
  isUtgst?: boolean;
  supplyType?: IndiaGstSupplyType;
  sellerStateCode?: string | null;
  placeOfSupplyCode?: string | null;
  rateBuckets?: IndiaGstRateBucket[];
  hsnSummary?: IndiaGstHsnSummaryRow[];
  isItcBlocked17_5?: boolean;
  blockedItcCategory?: Section17_5BlockedCategory | null;
  blockedItcReason?: string | null;
  itcAdvisoryWarnings?: string[];
}

/**
 * Computes an immutable tax snapshot using decimal.js across all 4 regimes.
 * Stored as taxSnapshotJson on posted vouchers and documents.
 * Supports multi-rate per-line India GST (CGST+SGST/UTGST/IGST/Cess), RCM,
 * Place-of-Supply auto-resolution, and Section 17(5) blocked ITC tagging.
 */
export function buildTaxSnapshot(input: ExtendedTaxCalculationInput): ExtendedTaxSnapshot {
  const isReverseCharge = Boolean(input.isReverseCharge);

  if (input.regime === "INDIA_GST") {
    const lineInputs: IndiaGstLineInput[] =
      input.lines && input.lines.length > 0
        ? input.lines
        : [
            {
              taxableAmount: input.taxableAmount,
              taxRatePercent: input.taxRatePercent,
              hsnSacCode: input.hsnSacOrTaxCode ?? undefined,
            },
          ];

    const prelimSubtotal = roundMoney(sumMoney(lineInputs.map((l) => l.taxableAmount)), 2);
    const supply = resolveIndiaGstSupply({
      sellerGstin: input.sellerGstin,
      sellerStateCode: input.sellerStateCode,
      buyerGstin: input.buyerGstin,
      placeOfSupply: input.placeOfSupply,
      explicitInterState: input.isInterState,
      supplyType: input.supplyType,
      invoiceGrandTotal: prelimSubtotal.toFixed(2),
    });

    const isZeroRatedWithoutTax =
      supply.supplyType === "EXPWOP" ||
      supply.supplyType === "SEZWOP" ||
      supply.supplyType === "EXEMPT" ||
      supply.supplyType === "NIL_RATED" ||
      supply.supplyType === "NON_GST";

    const gst = computeIndiaGstBreakdown({
      lines: lineInputs,
      isInterState: supply.isInterState,
      isUtgst: supply.isUtgst,
      isReverseCharge,
      isZeroRatedWithoutTax,
    });

    // Re-evaluate B2CL threshold (>₹1,00,000) using true grandTotal if supplyType was not explicitly pinned
    const finalSupply = !input.supplyType
      ? resolveIndiaGstSupply({
          sellerGstin: input.sellerGstin,
          sellerStateCode: input.sellerStateCode,
          buyerGstin: input.buyerGstin,
          placeOfSupply: input.placeOfSupply,
          explicitInterState: input.isInterState,
          invoiceGrandTotal: gst.totals.grandTotal,
        })
      : supply;

    // Evaluate Section 17(5) ITC eligibility & advisory warnings
    const itcAdvisoryWarnings: string[] = [];
    const docItcCheck = evaluateSection17_5Itc({
      explicitBlocked: input.isItcBlocked17_5,
      blockedCategory: input.blockedItcCategory,
    });
    for (const l of lineInputs) {
      const check = evaluateSection17_5Itc({
        hsnSacCode: l.hsnSacCode,
        description: l.description,
      });
      if (check.isAdvisoryWarning && check.reason) {
        itcAdvisoryWarnings.push(check.reason);
      }
    }

    return {
      regime: input.regime,
      snapshotVersion: "2.0.0",
      calculatedAt: new Date().toISOString(),
      taxableAmount: gst.totals.taxableAmount,
      totalTaxAmount: gst.totals.totalTaxAmount,
      grandTotal: gst.totals.grandTotal,
      isInterState: finalSupply.isInterState,
      isUtgst: finalSupply.isUtgst,
      isReverseCharge,
      supplyType: finalSupply.supplyType,
      sellerStateCode: finalSupply.sellerStateCode,
      placeOfSupplyCode: finalSupply.placeOfSupplyCode,
      hsnSacOrTaxCode: input.hsnSacOrTaxCode ?? gst.hsnSummary[0]?.hsnSacCode ?? null,
      placeOfSupply: finalSupply.placeOfSupplyCode ?? input.placeOfSupply ?? null,
      jurisdictionCode: input.jurisdictionCode ?? finalSupply.placeOfSupplyCode ?? null,
      components: gst.components,
      rateBuckets: gst.rateBuckets,
      hsnSummary: gst.hsnSummary,
      isItcBlocked17_5: docItcCheck.isBlocked,
      blockedItcCategory: docItcCheck.category,
      blockedItcReason: docItcCheck.reason,
      itcAdvisoryWarnings: itcAdvisoryWarnings.length > 0 ? itcAdvisoryWarnings : undefined,
    };
  }

  // Non-India Regimes: aggregate lines if provided, else single taxableAmount
  const taxable =
    input.lines && input.lines.length > 0
      ? roundMoney(sumMoney(input.lines.map((l) => l.taxableAmount)), 2)
      : roundMoney(input.taxableAmount, 2);

  const isInterState = Boolean(input.isInterState);
  const rate = input.usTaxExempt ? d(0) : d(input.taxRatePercent);
  const totalTaxRaw =
    input.lines && input.lines.length > 0 && !input.usTaxExempt
      ? roundMoney(
          sumMoney(
            input.lines.map((l) =>
              roundMoney(mulMoney(l.taxableAmount, divMoney(l.taxRatePercent, 100, 6), 4), 2)
            )
          ),
          2
        )
      : roundMoney(mulMoney(taxable, divMoney(rate, 100, 6), 4), 2);

  const components: TaxComponentLine[] = [];

  if (input.regime === "US_SALES_TAX") {
    if (input.usTaxExempt) {
      components.push({
        code: "EXEMPT",
        label: "Sales Tax Exempt (Resale/Exemption Cert)",
        ratePercent: "0.00",
        taxAmount: "0.00",
      });
    } else if (input.usStateRatePercent !== undefined || input.usLocalRatePercent !== undefined) {
      const stateRate = d(input.usStateRatePercent ?? "0");
      const localRate = d(input.usLocalRatePercent ?? "0");
      const stateAmt = roundMoney(mulMoney(taxable, divMoney(stateRate, 100, 6), 4), 2);
      const localAmt = roundMoney(mulMoney(taxable, divMoney(localRate, 100, 6), 4), 2);
      components.push(
        {
          code: "STATE_TAX",
          label: `State Sales Tax @ ${stateRate.toFixed(2)}%`,
          ratePercent: stateRate.toFixed(2),
          taxAmount: toMoneyString(stateAmt),
        },
        {
          code: "LOCAL_TAX",
          label: `County/City Surtax @ ${localRate.toFixed(2)}%`,
          ratePercent: localRate.toFixed(2),
          taxAmount: toMoneyString(localAmt),
        }
      );
    } else {
      // Legacy fallback when caller supplies a composite rate without jurisdiction breakdown
      const stateRate = mulMoney(rate, "0.75", 4);
      const localRate = rate.minus(stateRate);
      const stateAmt = roundMoney(mulMoney(totalTaxRaw, "0.75", 4), 2);
      const localAmt = roundMoney(totalTaxRaw.minus(stateAmt), 2);
      components.push(
        {
          code: "STATE_TAX",
          label: `State Sales Tax @ ${stateRate.toFixed(2)}%`,
          ratePercent: stateRate.toFixed(2),
          taxAmount: toMoneyString(stateAmt),
        },
        {
          code: "LOCAL_TAX",
          label: `County/City Surtax @ ${localRate.toFixed(2)}%`,
          ratePercent: localRate.toFixed(2),
          taxAmount: toMoneyString(localAmt),
        }
      );
    }
  } else if (input.regime === "UK_EU_VAT") {
    components.push({
      code: isReverseCharge ? "VAT_RC" : "VAT",
      label: isReverseCharge
        ? `Reverse Charge VAT @ ${rate.toFixed(2)}%`
        : `Output/Input VAT @ ${rate.toFixed(2)}%`,
      ratePercent: rate.toFixed(2),
      taxAmount: toMoneyString(totalTaxRaw),
    });
  } else {
    components.push({
      code: "CUSTOM_TAX",
      label: `Custom Indirect Tax @ ${rate.toFixed(2)}%`,
      ratePercent: rate.toFixed(2),
      taxAmount: toMoneyString(totalTaxRaw),
    });
  }

  const totalTax = roundMoney(sumMoney(components.map((c) => c.taxAmount)), 2);
  const grandTotal = isReverseCharge ? taxable : roundMoney(taxable.plus(totalTax), 2);

  return {
    regime: input.regime,
    snapshotVersion: "2.0.0",
    calculatedAt: new Date().toISOString(),
    taxableAmount: toMoneyString(taxable),
    totalTaxAmount: toMoneyString(totalTax),
    grandTotal: toMoneyString(grandTotal),
    isInterState,
    isReverseCharge,
    hsnSacOrTaxCode: input.hsnSacOrTaxCode ?? null,
    placeOfSupply: input.placeOfSupply ?? null,
    jurisdictionCode: input.jurisdictionCode ?? null,
    components,
  };
}
