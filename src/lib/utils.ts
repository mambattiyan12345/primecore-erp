import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const UPPERCASE_ACRONYMS = new Set([
  "GST",
  "CGST",
  "SGST",
  "IGST",
  "UTGST",
  "VAT",
  "TDS",
  "TCS",
  "HSN",
  "SAC",
  "POS",
  "ERP",
  "MCA",
  "RCM",
  "ITC",
  "SEZ",
  "LUT",
  "DR",
  "CR",
  "INR",
  "USD",
  "GBP",
  "EUR",
  "AED",
  "SAR",
]);

function formatEnumWord(word: string): string {
  if (!word) return "";
  const upper = word.toUpperCase();
  if (UPPERCASE_ACRONYMS.has(upper)) return upper;
  if (/[0-9]/.test(word)) return word;
  return upper.charAt(0) + upper.slice(1).toLowerCase();
}

/**
 * Converts UPPER_SNAKE_CASE enum values (e.g. "INPUT_TAX", "OUTPUT_TAX")
 * into clean human-readable labels ("Input Tax", "Output Tax") while
 * preserving explicit hyphenated/alphanumeric codes (e.g. "GST-18", "TDS-194J", "TDS_194J")
 * and standard accounting/tax acronyms (GST, VAT, TDS, etc.).
 */
export function humanizeEnum(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (!trimmed) return "";

  return trimmed
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => {
      if (/[0-9]/.test(part)) {
        return part;
      }
      if (part.includes("-")) {
        return part
          .split("-")
          .map((sub) => formatEnumWord(sub))
          .join("-");
      }
      return formatEnumWord(part);
    })
    .join(" ");
}
