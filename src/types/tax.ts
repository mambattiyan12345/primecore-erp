import type { TaxRegime } from "@prisma/client";

export type SupportedTaxRegime = TaxRegime;

export interface TaxCalculationInput {
  regime: SupportedTaxRegime;
  taxableAmount: string;
  taxRatePercent: string;
  isInterState?: boolean;
  isReverseCharge?: boolean;
  hsnSacOrTaxCode?: string;
  placeOfSupply?: string;
  jurisdictionCode?: string;
}

export interface TaxComponentLine {
  code: string;
  label: string;
  ratePercent: string;
  taxAmount: string;
}

export interface TaxSnapshot {
  regime: SupportedTaxRegime;
  snapshotVersion: string;
  calculatedAt: string;
  taxableAmount: string;
  totalTaxAmount: string;
  grandTotal: string;
  isInterState: boolean;
  isReverseCharge: boolean;
  hsnSacOrTaxCode: string | null;
  placeOfSupply: string | null;
  jurisdictionCode: string | null;
  components: TaxComponentLine[];
}
