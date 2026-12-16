import type { SupportedTaxRegime } from "@/types/tax";

export interface TaxRegimeMeta {
  code: SupportedTaxRegime;
  label: string;
  shortLabel: string;
  defaultCurrency: string;
  taxIdLabel: string;
  itemCodeLabel: string;
  defaultRates: number[];
  supportsInterStateSplit: boolean;
  supportsReverseCharge: boolean;
}

export const TAX_REGIMES: Record<SupportedTaxRegime, TaxRegimeMeta> = {
  INDIA_GST: {
    code: "INDIA_GST",
    label: "India GST (CGST / SGST / IGST)",
    shortLabel: "India GST",
    defaultCurrency: "INR",
    taxIdLabel: "GSTIN",
    itemCodeLabel: "HSN / SAC",
    defaultRates: [0, 5, 12, 18, 28],
    supportsInterStateSplit: true,
    supportsReverseCharge: true,
  },
  US_SALES_TAX: {
    code: "US_SALES_TAX",
    label: "US Sales & Use Tax (State / County / City)",
    shortLabel: "US Sales Tax",
    defaultCurrency: "USD",
    taxIdLabel: "EIN / State Tax ID",
    itemCodeLabel: "UNSPSC / Tax Code",
    defaultRates: [0, 4, 6, 7.25, 8.875, 10.25],
    supportsInterStateSplit: false,
    supportsReverseCharge: false,
  },
  UK_EU_VAT: {
    code: "UK_EU_VAT",
    label: "UK & EU VAT (Standard / Reduced / Zero)",
    shortLabel: "UK / EU VAT",
    defaultCurrency: "GBP",
    taxIdLabel: "VAT Registration No.",
    itemCodeLabel: "Commodity / CN Code",
    defaultRates: [0, 5, 20, 21, 23],
    supportsInterStateSplit: false,
    supportsReverseCharge: true,
  },
  GLOBAL_CUSTOM: {
    code: "GLOBAL_CUSTOM",
    label: "Global Custom Indirect Tax",
    shortLabel: "Global Custom",
    defaultCurrency: "USD",
    taxIdLabel: "Tax Registration ID",
    itemCodeLabel: "Tax Classification Code",
    defaultRates: [0, 5, 10, 15, 18],
    supportsInterStateSplit: false,
    supportsReverseCharge: true,
  },
};

export const TAX_REGIME_LIST: TaxRegimeMeta[] = Object.values(TAX_REGIMES);
