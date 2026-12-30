/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection) across
 * leading '=', '+', '@', '\t', '\r', and non-numeric leading '-' characters
 * while preserving genuine negative numeric literals (e.g. "-123.45", "-12.5%").
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  if (/^[=+@\t\r\n]/.test(raw)) {
    return `'${raw}`;
  }
  const trimmed = raw.trimStart();
  if (/^[=+@]/.test(trimmed)) {
    return `'${raw}`;
  }
  if (trimmed.startsWith("-") && !/^-\d+(?:[.,]\d+)?%?$/.test(raw.trim())) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Sanitizes a cell against spreadsheet formula injection and applies RFC-4180 CSV escaping.
 */
export function escapeCsvField(value: unknown): string {
  const safe = sanitizeCsvCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Builds an RFC-4180 formula-safe CSV string from headers and rows.
 */
export function buildSafeCsv(
  headers: string[],
  rows: Array<Array<unknown>>
): string {
  const lines = [
    headers.map((h) => escapeCsvField(h)).join(","),
    ...rows.map((row) => row.map((cell) => escapeCsvField(cell)).join(",")),
  ];
  return lines.join("\n");
}
