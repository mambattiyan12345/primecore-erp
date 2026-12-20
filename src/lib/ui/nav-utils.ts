/**
 * Matches a browser pathname against a navigation item's href (stripping query params)
 * using exact matching so parent/sibling routes (e.g. /accounting/vouchers vs
 * /accounting/vouchers/new) are never highlighted simultaneously.
 */
export function isNavItemActive(pathname: string, href: string): boolean {
  const normalizedPath = pathname.endsWith("/") && pathname.length > 1
    ? pathname.slice(0, -1)
    : pathname;
  const cleanHref = href.split("?")[0];
  const normalizedHref = cleanHref.endsWith("/") && cleanHref.length > 1
    ? cleanHref.slice(0, -1)
    : cleanHref;
  return normalizedPath === normalizedHref;
}

/**
 * Matches an `Alt+<letter>` keyboard shortcut reliably across OS keyboard layouts
 * (e.g., macOS Option+A emits `key: "å"` with `code: "KeyA"`, while Windows/Linux emit `key: "a"`).
 * Ignores Ctrl/Meta combos (including AltGr which sets both ctrlKey and altKey).
 */
export function isAltKeyShortcut(
  e: { altKey: boolean; ctrlKey?: boolean; metaKey?: boolean; key?: string; code?: string },
  letter: string
): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey) return false;
  const lower = letter.toLowerCase();
  const expectedCode = `Key${lower.toUpperCase()}`;
  return (e.key ?? "").toLowerCase() === lower || e.code === expectedCode;
}
