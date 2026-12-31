/**
 * Zero-dependency IANA timezone utilities built on standard Intl.DateTimeFormat.
 * Used by Bookings service validation and the public `/p/book/[slug]` calendar
 * so slot times always align with the service's configured timezone regardless
 * of the visitor's browser timezone.
 */

const HH_MM_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidSlotTime(slot: string): boolean {
  return HH_MM_REGEX.test(slot.trim());
}

export function isValidIanaTimeZone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") {
      map[p.type] = Number(p.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const asUtc = Date.UTC(
    map.year,
    (map.month ?? 1) - 1,
    map.day ?? 1,
    hour ?? 0,
    map.minute ?? 0,
    map.second ?? 0
  );
  return asUtc - utcMs;
}

/**
 * Converts a wall-clock date (`YYYY-MM-DD`) and time (`HH:MM`) interpreted in
 * an IANA timezone (e.g., `"Asia/Kolkata"`, `"America/New_York"`) into an exact
 * UTC ISO-8601 timestamp string. Performs a 2-pass offset refinement to handle
 * Daylight Saving Time transitions accurately.
 */
export function zonedWallTimeToUtcIso(
  dateStr: string,
  timeStr: string,
  timeZone: string
): string | null {
  if (!YYYY_MM_DD_REGEX.test(dateStr) || !HH_MM_REGEX.test(timeStr)) {
    return null;
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour, minute] = timeStr.split(":").map(Number);
  const tz = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";

  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  if (Number.isNaN(naiveUtcMs)) return null;

  // Pass 1: estimate offset at naive UTC timestamp
  const offset1 = getTimeZoneOffsetMs(naiveUtcMs, tz);
  const candidate1 = naiveUtcMs - offset1;
  // Pass 2: refine offset at the shifted UTC timestamp (handles DST boundary shifts)
  const offset2 = getTimeZoneOffsetMs(candidate1, tz);
  const finalUtcMs = naiveUtcMs - offset2;
  return new Date(finalUtcMs).toISOString();
}
