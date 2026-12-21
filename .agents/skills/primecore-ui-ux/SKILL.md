---
name: primecore-ui-ux
description: >-
  Enforces the PrimeCore ERP UI/UX design system, 60-30-10 color theory, WCAG AA
  contrast guarantees, financial typography precision, progressive disclosure,
  and smooth modern web patterns across all pages and components. Use this skill
  whenever creating, modifying, reviewing, or auditing any UI page, layout,
  component, chart, form, table, or stylesheet in PrimeCore ERP.
---

# PrimeCore ERP UI/UX Design System Skill

This skill codifies the unified design system of **PrimeCore ERP**, synthesized from
best-in-class enterprise SaaS interfaces (**Linear**, **Vercel Geist**, **shadcn/ui**,
**Stripe**) and practical UI/UX craft principles (**UXPeak** & modern visual hierarchy
principles), paired with PrimeCore's keyboard-first Power Mode.

Always consult [references/design-tokens.md](./references/design-tokens.md) for the exact
HSL token tables, component recipes, and anti-pattern catalog before writing new CSS or
primitives.

---

## 1. Core Design Philosophy (UXPeak + Linear/Stripe Craft)

1. **System Resilience & Guaranteed Contrast**: Every text, icon, badge, and button
   combination MUST meet WCAG AA contrast (`>= 4.5:1` for body/labels, `>= 3:1` for large
   numbers/icons) in **Light Mode**, **Dark Mode**, and **Power Mode**. Never render dark
   text on bright saturated buttons or white text on pale tinted fills.
2. **60-30-10 Color Discipline**:
   - **60% Neutral Canvas**: Crisp cool-zinc shell (`#FAFAFA` light / `#09090B` dark).
   - **30% Elevated Surfaces**: Subtle stepped cards/sidebars (`#FFFFFF` light / `#0F0F12`
     dark) separated by hairline borders (`#E4E4E7` light / `#27272A` dark) — never heavy
     drop shadows or loud card fills.
   - **10% Focused Accent & Semantics**: Single Indigo primary (`#4F46E5` light / `#635BFF`
     dark with pure `#FFFFFF` foreground) plus restrained semantic financial statuses
     (`success` emerald, `warning` amber, `destructive` red).
3. **One Cohesive Visual Dialect**: Modern Mode and Power Mode share the exact same neutral
   palette and Indigo accent. Power Mode adjusts **information density** and surfaces a
   single unobtrusive **bottom keyboard function bar** — never clashing teal banners or
   stacked duplicate headers.
4. **Strict 4pt / 8pt Alignment Grid**: Use consistent spacing (`gap-2`, `gap-3`, `gap-4`,
   `gap-6`, `p-4`, `p-5`, `p-6`) and unified corner radii (`rounded-md` inputs/buttons,
   `rounded-lg` cards/dialogs, `rounded-full` status pills).
5. **Progressive Disclosure**: List views (`/accounting/coa`, `/sales/invoices`,
   `/purchases/bills`, etc.) MUST lead with scannable data, KPIs, and filter pills. Place
   multi-field creation forms inside a `SlideOver` drawer or modal triggered by a clear
   primary CTA in `PageHeader` — never hijack the top of a list page with a wall of
   unlabeled inputs.
6. **Recognition Over Recall**: Show explicit `<Label>` elements above every form input,
   column headers above every line-item grid, human-readable regime/status labels (never
   raw enums like `INDIA_GST` or `SALES/CREDIT_NOTE/RECEIPT`), and live record counts on
   tabs and filter pills.

---

## 2. Typography & Financial Precision Rules

- **Font Stack**: Crisp geometric sans (`Inter`, `Geist`, system sans fallback) for UI copy;
  monospace (`JetBrains Mono`, `Geist Mono`, system mono) strictly for ledger codes, SKUs,
  voucher numbers, tax IDs, and `<kbd>` shortcut badges.
- **Role-Based Scale**:
  - Page `<h1>`: `text-xl font-semibold tracking-tight text-foreground` (auth `h1`: `text-2xl`)
  - Section / Card Title: `text-sm font-semibold tracking-tight`
  - KPI Primary Value: `text-2xl font-semibold tracking-tight tabular-nums`
  - Table Header / Micro-label: `text-[11px] font-medium uppercase tracking-wider text-muted-foreground`
  - Body / Table Cell: `text-xs` or `text-sm` with `leading-5`
- **Mandatory Financial Formatting**:
  - Apply `tabular-nums` on **every** monetary value, quantity, percentage, tax rate, and
    KPI figure.
  - Right-align (`text-right`) all numeric and currency columns and inputs in tables and
    voucher/invoice line grids.
  - Format monetary values using `formatCurrency(value, organization.baseCurrencyCode)` from
    `@/lib/ui/formatters` (re-exported from `@/lib/decimal`). Never render raw unformatted
    strings like `Total 2000`.
  - **No Hardcoded Currency Symbols or Statutory Ceilings**: Never hardcode `₹`, `$`, `£`,
    `€`, or jurisdiction-specific figures (such as `₹25,000`) inside headings, subtitles,
    captions, table headers, or KPI labels. Always derive currency symbols from
    `organization.baseCurrencyCode` and statutory captions/labels from `activeTaxRegime`
    (`TAX_REGIMES[activeTaxRegime]`).
  - Format chart axes using `formatCompactCurrency(value, currencyCode)` (e.g., `₹20L`,
    `₹1.2Cr`, `$40K`) — never raw `6000000` ticks.
  - Pair negative profit/loss or overdue values with semantic color **plus** an explicit
    sign, badge, or icon — never rely on color alone.

---

## 3. Application Shell & Navigation Invariants

1. **Independent-Scroll Split Shell (`AppShell.tsx`)**:
   - Outer shell MUST be `h-screen overflow-hidden flex flex-col`.
   - TopBar MUST be a single non-wrapping `h-12` (`48px`) row (`whitespace-nowrap`).
   - Middle container MUST be `flex flex-1 min-h-0 overflow-hidden`.
   - `ModernSidebar` MUST scroll independently (`overflow-y-auto`) inside its fixed-height
     column; `<main>` MUST scroll independently (`flex-1 min-w-0 overflow-y-auto`).
2. **Clean Business-Domain Sidebar (`TopBar.tsx`)**:
   - NEVER expose internal roadmap labels (`Phase 1`, `Phase 2..8`, `Wave X`) in the UI.
   - Group modules by real business domain (`Overview`, `Accounting & Finance`,
     `Sales & Revenue`, `Purchasing & Spend`, `Inventory & Warehouse`,
     `Manufacturing & Projects`, `People & Payroll`, `Reports & Intelligence`,
     `Settings & Governance`).
   - Exact single active-route matching: compare `pathname` against `item.href.split("?")[0]`
     so sibling or parent routes (`/accounting/vouchers` vs `/accounting/vouchers/new`)
     never highlight simultaneously.
   - Only display real, unique keyboard shortcuts on nav items; never duplicate fake
     single-letter badges across unrelated routes.
3. **Keyboard-First Power Mode (`PowerCommandBar.tsx`)**:
   - Preserve 100% of Tally-inspired shortcuts (`Alt+G`, `Cmd/Ctrl+K`, `Alt+F`, `Alt+C`,
     `Ctrl+N`, `F1`, `F3`, `Alt+F3`, `F4–F10`, `Alt+F5/F6/F7`, `Ctrl+F4/F8/F9`, `Esc`).
   - Render shortcut hints in a single compact bottom status bar (`h-8`) and a clean
     right-hand Gateway Menu styled with the unified neutral/indigo design tokens.

---

## 4. Tables, Forms, Loading & Smooth Motion

- **Zero Premature Empty States**: Always track `loading` state on client fetches and pass
  `loading={loading}` to `DataGrid` (or render `Skeleton` placeholders) so pages never flash
  `"No records found."` or `₹0.00` before data loads.
- **No Floating Status Text**: Never render bare `"Loading..."` strings outside cards or at
  the bottom of pages.
- **Structured Tables Over Pipe Strings**: Replace pipe-delimited summary strings
  (`Total 2000 | Due 0 | Voucher ...`) with aligned columns or structured `DataGrid` tables.
- **Shared Formatters & Status Semantics (§4.2)**:
  - Always import `humanizeEnum`, `statusBadgeVariant`, `formatCurrency`, `formatDateShort`,
    `formatDateTimeShort`, `formatPercent`, and `formatQuantity` from `@/lib/ui/formatters`
    across all ERP pages, self-service portals, and print templates.
  - Never expose raw backend enum tokens (`INDIA_GST`, `SUPER_ADMIN`, `PARTIALLY_PAID`,
    `SALES_INVOICE`, `MATCHED_IN_2B`) in UI copy, dropdown labels, or badges. Always pass
    status strings through `<Badge variant={statusBadgeVariant(status)} dot>{humanizeEnum(status)}</Badge>`.
- **Accessible Dialogs & Drawers (§4.3)**:
  - Use `SlideOver` (`@/components/ui/slide-over`) for create/edit forms and `Modal`
    (`@/components/ui/modal`) for compact multi-section configs and confirmations. Both
    primitives carry `role="dialog"`, `aria-modal="true"`, backdrop click-to-close, and
    layered LIFO `Escape` dismissal via `useEscapeStack` (`@/lib/ui/escape-stack`) so
    closing a nested dialog never discards unsaved state in an underlying drawer.
  - Every centered `Modal` MUST use `flex max-h-[85vh] flex-col overflow-hidden` with a
    `shrink-0` header and a `min-h-0 flex-1 overflow-y-auto` scrollable body so long lists
    never clip off-screen.
  - Reserve `bottom-8` clearance (or `pb-10` on scrollable panes/drawers when Power Mode is
    active) so the `h-8` bottom keyboard function bar never obscures action buttons or
    pagination controls.
- **Tailwind v3.4 Class Discipline (§4.4)**: This repository uses Tailwind CSS v3.4. Never use
  Tailwind v4-only utilities (`shadow-xs`, non-standard `/12` opacity) or typos (`py-0.2`);
  stick to valid v3 utilities (`shadow-sm`, `/10`, `/15`, `/20`, `py-0.5`).
- **Smooth, Subtle Motion (§4.5)**:
  - Use compositor-only properties (`transform`, `opacity`, `color`, `background-color`,
    `border-color`) with `150ms cubic-bezier(0.16, 1, 0.3, 1)`.
  - Always honor `@media (prefers-reduced-motion: reduce)` (already enforced globally in
    `src/app/globals.css`).
- **Print & PDF Standards (§4.6)**:
  - Wrap every route under `src/app/print/**` in `<PrintShell>` (`@/components/shared/PrintShell`)
    with `backHref`, RBAC/tenant authorization check, and org `templatePrefsJson` header/footer/watermark
    support.
  - Use `formatCurrency`, right-aligned `tabular-nums`, `humanizeEnum`, `formatDateShort`, and
    regime-aware `TAX_REGIMES[code].itemCodeLabel` (`HSN / SAC` vs `UNSPSC / Tax Code` vs
    `Commodity / CN Code`).
  - Enforce clean print CSS: `@media print` light-mode override (pure white canvas, crisp dark
    ink regardless of active dark theme), `thead { display: table-header-group; }` so headers
    repeat across pages, and `tr { break-inside: avoid; }` to prevent split line items.
  - Use `landscape={true}` / `@page { size: landscape; }` on wide registers with `>= 7`
    columns (e.g. `payroll-register`), and `size="receipt"` on 80mm thermal POS receipts.
- **Responsive Breakpoint Guardrails (§4.7)**:
  - Verify layouts cleanly across `390px` (mobile), `768px` (tablet), `1024px` (laptop), and
    `1280px` (desktop) with zero horizontal page overflow.
  - **Forbid bare `grid-cols-3+` classes** (`grid-cols-3`, `grid-cols-4`, `grid-cols-5`,
    `grid-cols-6`) on forms, KPI rows, or multi-column layouts. Always start with
    `grid-cols-1` and step up responsively (e.g., `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4`).
  - Wrap every non-`DataGrid` `<table>` in an `overflow-x-auto` (`erp-scroll`) container so
    wide financial tables scroll internally instead of breaking the viewport shell.
  - Maintain mobile drawer parity for Workspace Context selectors (company switcher, fiscal
    year selector, tax regime switcher, theme & Power Mode toggles) so narrow viewports never
    lose navigation or context controls.
- **Dark Mode Persistence**: Always toggle `.dark` on `document.documentElement` with
  `color-scheme: dark` and persist preference in `localStorage`.

---

## 5. Pre-Ship UI/UX Verification Checklist

Before completing any UI task in PrimeCore ERP, verify every item:

1. [ ] No `Phase N` or internal roadmap labels exposed in headings, subtitles, or navigation.
2. [ ] Every form input has a visible `<Label>` and accessible `htmlFor` / `aria-label`.
3. [ ] Every numeric/currency cell and input uses `tabular-nums` and right alignment.
4. [ ] Every async list/KPI renders a `Skeleton` during load (no premature empty state or `₹0.00` flash).
5. [ ] Light Mode, Dark Mode, and Power Mode all maintain WCAG AA contrast with zero hardcoded legacy colors (`#0b4f6c`, `bg-slate-50`, raw `amber-400/20`).
6. [ ] Sidebar scrolls independently without blanking `<main>`, TopBar never wraps, and only one nav item is active at a time.
7. [ ] No hardcoded currency symbols (`₹`/`$`/`£`/`€`) or statutory ceilings (e.g. `₹25,000`) in UI headings/captions; all enums/statuses use `humanizeEnum()` + `statusBadgeVariant()` from `@/lib/ui/formatters`.
8. [ ] No bare `grid-cols-3+` classes; responsive at `390px`/`768px`/`1024px`/`1280px`; non-`DataGrid` tables wrapped in `overflow-x-auto`; Power Mode `bottom-8` clearance respected.
9. [ ] Print routes wrap in `<PrintShell>` with `@media print` light-mode override, `thead` repeat, `tr` break-avoid, and landscape for `>= 7`-column registers.
10. [ ] All checks pass: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.
