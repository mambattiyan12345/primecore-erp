# PrimeCore ERP Design Tokens & Component Reference

## 1. Color Token Matrix (60-30-10 HSL System)

Defined in `src/app/globals.css` and mapped in `tailwind.config.ts`.

| Semantic Role | CSS Variable | Light Mode (HSL / Hex) | Dark Mode (HSL / Hex) | Usage |
| :--- | :--- | :--- | :--- | :--- |
| Shell Canvas (60%) | `--background` | `240 5% 98%` (`#FAFAFA`) | `240 10% 3.9%` (`#09090B`) | Main viewport background |
| Sidebar Canvas | `--sidebar` | `0 0% 100%` (`#FFFFFF`) | `240 10% 5.2%` (`#0C0C0F`) | Left nav & right Gateway panel |
| Card Surface (30%) | `--card` | `0 0% 100%` (`#FFFFFF`) | `240 9% 6.8%` (`#0F0F13`) | Cards, tables, header |
| Elevated Popover | `--popover` | `0 0% 100%` (`#FFFFFF`) | `240 8% 9.5%` (`#16161B`) | Modals, Drawers, Tooltips |
| Primary Text | `--foreground` | `240 10% 3.9%` (`#09090B`) | `0 0% 98%` (`#FAFAFA`) | Headings, KPI figures, table cells |
| Muted Text | `--muted-foreground` | `240 3.8% 42%` (`#676771`) | `240 5% 65%` (`#A1A1AA`) | Subtitles, micro-labels, metadata |
| Hairline Border | `--border` | `240 5.9% 89.8%` (`#E4E4E7`) | `240 4% 16%` (`#27272A`) | Dividers, card & table outlines |
| Primary Accent (10%) | `--primary` | `243 75% 59%` (`#5048E5`) | `243 75% 63%` (`#615AE7`) | Primary CTAs, focus rings, active bar |
| Primary Foreground | `--primary-foreground` | `0 0% 100%` (`#FFFFFF`) | `0 0% 100%` (`#FFFFFF`) | Guaranteed >= 5.0:1 on primary fills |
| Primary Link / Text | `--primary-text` | `243 75% 52%` (`#3F37D8`) | `239 84% 76%` (`#9097F9`) | Links & active labels (>= 6.5:1 on cards/muted) |
| Success | `--success` | `152 69% 31%` (`#198653`) | `152 62% 52%` (`#39D08A`) | Positive profit, Posted, Paid, Balanced |
| Warning | `--warning` | `32 95% 34%` (`#A95C04`) | `38 92% 55%` (`#F6A823`) | Draft, Pending Approval, Variance (>= 4.9:1) |
| Danger | `--destructive` | `0 72% 51%` (`#DC2828`) | `0 72% 48%` (`#D22222`) | Net Loss, Cancelled, Unbalanced (>= 4.8:1) |

### Contrast Guardrails
- Always pair `--primary` fills with `--primary-foreground` (`#FFFFFF`).
- In Dark Mode, `.dark .text-primary` automatically resolves to `hsl(var(--primary-text))` (`#9097F9`, **7.64:1** on dark cards) so links and active nav states never fall below WCAG AA.
- Never use Tailwind v4-only classes (`shadow-xs`, `/12` opacity) in this Tailwind v3.4 codebase — use `shadow-sm` and standard opacity steps (`/10`, `/15`, `/20`).
- Never use light-mode-only status colors like `text-emerald-700` without dark counterparts (`dark:text-emerald-400`). Use `<Badge variant="success | warning | destructive | default | outline">` which encodes both light and dark contrast tokens.
- For chart grids in Recharts, use `stroke="hsl(var(--border))" strokeOpacity={0.6} vertical={false}` instead of default grey dashed grids.

---

## 2. Standard Component Recipes

### Page Header (`@/components/shared/PageHeader`)
Use at the top of every ERP page:
```tsx
<PageHeader
  title="Chart of Accounts"
  description="Multi-currency ledgers & hierarchical groups mapped to Schedule III."
  actions={
    <>
      <Button variant="outline" size="sm" onClick={() => setGroupDrawerOpen(true)}>
        + New Group
      </Button>
      <Button size="sm" onClick={() => setLedgerDrawerOpen(true)}>
        + New Ledger
      </Button>
    </>
  }
/>
```

### Progressive Disclosure Drawer (`@/components/ui/slide-over`)
Use for create/edit forms on list views so the data table stays above the fold:
```tsx
<SlideOver
  open={open}
  onClose={() => setOpen(false)}
  title="Create Ledger Account"
  description="Configure group, opening balance, and bank/tax flags."
>
  <form onSubmit={handleSubmit} className="space-y-4">
    <Field label="Account Code" htmlFor="ledger-code" required>
      <Input id="ledger-code" value={code} onChange={...} />
    </Field>
    ...
  </form>
</SlideOver>
```

### Data Table with Skeletons (`@/components/shared/DataGrid`)
Always pass `loading` and optional `filterPills` / `toolbarRight`:
```tsx
<DataGrid
  columns={columns}
  data={filteredRows}
  loading={loading}
  searchPlaceholder="Search accounts by code, name, or group..."
  emptyTitle="No accounts match your filter"
  emptyDescription="Try clearing the search query or create a new ledger account."
/>
```

---

## 3. Anti-Patterns ("Never Do This")

- **Never** hardcode `#0b4f6c`, `bg-slate-50`, or `amber-400/20` in components — always use semantic Tailwind tokens (`bg-background`, `bg-card`, `bg-accent`, `text-primary`).
- **Never** expose `Phase 1`, `Phase 2..8`, or internal development milestones in user-facing labels.
- **Never** render raw backend enum values (`INDIA_GST`, `SALES/CREDIT_NOTE/RECEIPT`, `POST_DATED`) without human-friendly labels (`TAX_REGIMES[code].label`, `Post-Dated`).
- **Never** leave numeric columns left-aligned or without `tabular-nums`.
- **Never** use placeholders as substitutes for visible `<Label>` elements.
- **Never** place multi-card inline creation forms above primary data grids on list views.
- **Never** wrap the outer ERP layout in `min-h-screen` without fixed independent scroll panes (causes blank viewport when sidebar is taller than page content).
