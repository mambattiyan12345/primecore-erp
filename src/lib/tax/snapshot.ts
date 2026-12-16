import { d, divMoney, mulMoney, roundMoney, sumMoney, toMoneyString } from "@/lib/decimal";
import type { TaxCalculationInput, TaxComponentLine, TaxSnapshot } from "@/types/tax";

/**
 * Computes an immutable tax snapshot using decimal.js across all 4 regimes.
 * Stored as taxSnapshotJson on posted vouchers and documents.
 */
export function buildTaxSnapshot(input: TaxCalculationInput): TaxSnapshot {
  const taxable = roundMoney(input.taxableAmount, 2);
  const rate = d(input.taxRatePercent);
  const isInterState = Boolean(input.isInterState);
  const isReverseCharge = Boolean(input.isReverseCharge);

  const totalTaxRaw = mulMoney(taxable, divMoney(rate, 100, 6), 2);
  const components: TaxComponentLine[] = [];

  if (input.regime === "INDIA_GST") {
    if (isInterState) {
      components.push({
        code: "IGST",
        label: `IGST @ ${rate.toFixed(2)}%`,
        ratePercent: rate.toFixed(2),
        taxAmount: toMoneyString(totalTaxRaw),
      });
    } else {
      const halfRate = divMoney(rate, 2, 4);
      const cgst = roundMoney(divMoney(totalTaxRaw, 2, 4), 2);
      const sgst = roundMoney(totalTaxRaw.minus(cgst), 2);
      components.push(
        {
          code: "CGST",
          label: `CGST @ ${halfRate.toFixed(2)}%`,
          ratePercent: halfRate.toFixed(2),
          taxAmount: toMoneyString(cgst),
        },
        {
          code: "SGST",
          label: `SGST @ ${halfRate.toFixed(2)}%`,
          ratePercent: halfRate.toFixed(2),
          taxAmount: toMoneyString(sgst),
        }
      );
    }
  } else if (input.regime === "US_SALES_TAX") {
    // Standard split heuristic when jurisdiction is composite (75% State / 25% Local)
    const stateRate = mulMoney(rate, 0.75, 4);
    const localRate = rate.minus(stateRate);
    const stateAmt = roundMoney(mulMoney(totalTaxRaw, 0.75, 4), 2);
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

  const totalTax = sumMoney(components.map((c) => c.taxAmount));
  // Under reverse charge, invoice cash total excludes tax payable directly to authority
  const grandTotal = isReverseCharge ? taxable : taxable.plus(totalTax);

  return {
    regime: input.regime,
    snapshotVersion: "1.0.0",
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
