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
