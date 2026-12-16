"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BadgeIndianRupee,
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  Calculator,
  ClipboardCheck,
  Clock,
  Cog,
  Coins,
  CreditCard,
  DatabaseBackup,
  Factory,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GitBranch,
  Hammer,
  HeartHandshake,
  Landmark,
  Layers,
  LayoutDashboard,
  Lock,
  MapPin,
  Moon,
  PackageCheck,
  PieChart,
  ReceiptText,
  RefreshCw,
  ScanText,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sliders,
  Store,
  Sun,
  Upload,
  UserCheck,
  Users,
  Warehouse,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIME_LIST } from "@/lib/tax/regimes";
import type { SupportedTaxRegime } from "@/types/tax";
import { Badge, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const PHASE1_NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", shortcut: "Alt+D", icon: LayoutDashboard, section: "Phase 1: Core Financials" },
  { href: "/accounting/coa", label: "Chart of Accounts", shortcut: "C", icon: BookOpen, section: "Phase 1: Core Financials" },
  { href: "/accounting/vouchers", label: "Day Book / Vouchers", shortcut: "K", icon: ReceiptText, section: "Phase 1: Core Financials" },
  { href: "/accounting/vouchers/new", label: "Voucher Entry", shortcut: "F7", icon: Calculator, section: "Phase 1: Core Financials" },
  { href: "/accounting/cost-centres", label: "Cost Centres", shortcut: "O", icon: GitBranch, section: "Phase 1: Core Financials" },
  { href: "/accounting/budgets", label: "Budgets & Variance", shortcut: "B", icon: PieChart, section: "Phase 1: Core Financials" },
  { href: "/accounting/fixed-assets", label: "Fixed Assets", shortcut: "A", icon: Building2, section: "Phase 1: Core Financials" },
  { href: "/accounting/forex", label: "Multi-Currency & Forex", shortcut: "X", icon: Coins, section: "Phase 1: Core Financials" },
  { href: "/reports/financials", label: "Financials & Schedule III", shortcut: "R", icon: FileSpreadsheet, section: "Phase 1: Core Financials" },
  { href: "/reports/suite?report=statistics", label: "Display More Reports", shortcut: "D", icon: FileSpreadsheet, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/settings/approvals", label: "Approval Workflows", shortcut: "W", icon: ShieldCheck, section: "Phase 1: Core Financials" },
  { href: "/settings/locking-audit", label: "Company, Locks & Edit Log", shortcut: "L", icon: Lock, section: "Phase 1: Core Financials" },
  { href: "/settings/users", label: "Users & RBAC Roles", shortcut: "U", icon: Users, section: "Phase 1: Core Financials" },
  { href: "/settings/numbering", label: "Numbering Series", shortcut: "#", icon: FileText, section: "Phase 1: Core Financials" },
  { href: "/sales/customers", label: "Customers & Vendors", shortcut: "P", icon: Users, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/sales/invoices", label: "Order-to-Cash (O2C)", shortcut: "F8", icon: ShoppingBag, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/purchases/bills", label: "Procure-to-Pay (3-Way)", shortcut: "F9", icon: ShoppingCart, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/sales/subscriptions", label: "Subscriptions & Def. Rev", shortcut: "U", icon: RefreshCw, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/spend/expenses", label: "Spend & Expenses", shortcut: "E", icon: CreditCard, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/pos/register", label: "Retail POS Register", shortcut: "F10", icon: Store, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/sales/routes", label: "Field Sales Routes", shortcut: "R", icon: MapPin, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/store", label: "Storefront Catalog", shortcut: "M", icon: ShoppingBag, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/contributions", label: "Contributions & Funds", shortcut: "N", icon: HeartHandshake, section: "Phase 2: O2C, P2P, Spend & POS" },
  { href: "/wms/items", label: "Items & Stock Valuation", shortcut: "I", icon: Boxes, section: "Phase 3: Advanced WMS" },
  { href: "/wms/godowns", label: "Godowns & Bins", shortcut: "G", icon: Warehouse, section: "Phase 3: Advanced WMS" },
  { href: "/wms/putaways", label: "Putaways, Pick & Ship", shortcut: "M", icon: PackageCheck, section: "Phase 3: Advanced WMS" },
  { href: "/wms/stock-counts", label: "Stock Counts & Transfers", shortcut: "T", icon: ClipboardCheck, section: "Phase 3: Advanced WMS" },
  { href: "/wms/quality", label: "Quality Inspections & QC", shortcut: "Q", icon: ShieldAlert, section: "Phase 3: Advanced WMS" },
  { href: "/manufacturing/boms", label: "BOMs & Work Centers", shortcut: "N", icon: Layers, section: "Phase 4: Manufacturing" },
  { href: "/manufacturing/mrp", label: "MRP Planner", shortcut: "Q", icon: Cog, section: "Phase 4: Manufacturing" },
  { href: "/manufacturing/production-orders", label: "Production & Job Cards", shortcut: "J", icon: Factory, section: "Phase 4: Manufacturing" },
  { href: "/manufacturing/job-work", label: "Job Work (Subcontract)", shortcut: "Y", icon: Hammer, section: "Phase 4: Manufacturing" },
  { href: "/projects", label: "Projects & Timesheets", shortcut: "P", icon: Briefcase, section: "Phase 4: Manufacturing" },
  { href: "/payroll/people", label: "People & Revisions", shortcut: "H", icon: UserCheck, section: "Phase 5: People & Payroll" },
  { href: "/payroll/attendance", label: "Leave, Attendance & LOP", shortcut: "A", icon: Clock, section: "Phase 5: People & Payroll" },
  { href: "/payroll/poi", label: "Loans & POI Declarations", shortcut: "D", icon: FileText, section: "Phase 5: People & Payroll" },
  { href: "/payroll/runs", label: "Payroll Runs (₹25k EPF)", shortcut: "Z", icon: BadgeIndianRupee, section: "Phase 5: People & Payroll" },
  { href: "/payroll/ess", label: "Employee Self-Service (ESS)", shortcut: "E", icon: Users, section: "Phase 5: People & Payroll" },
  { href: "/banking/reconciliation", label: "Bank Reconciliation", shortcut: "B", icon: Scale, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/reports/ledger-book", label: "Drill-Down Ledger Book", shortcut: "V", icon: FileText, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/reports/compliance", label: "Compliance & E-Invoice", shortcut: "F11", icon: FileCode2, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/documents", label: "Document Vault", shortcut: "F", icon: FolderOpen, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/settings/importers", label: "Tally & Zoho Importer", shortcut: "Y", icon: Upload, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/intelligence/anomalies", label: "Anomaly & Cash Forecast", shortcut: "F12", icon: Activity, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/intelligence/doc-parser", label: "Doc Parser (Free/BYOK)", shortcut: "S", icon: ScanText, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/settings/customization", label: "Customization & Workflows", shortcut: "C", icon: Sliders, section: "Phase 6–8: Banking, Compliance & AI" },
  { href: "/settings/backup", label: "Backup & Restore", shortcut: "U", icon: DatabaseBackup, section: "Phase 6–8: Banking, Compliance & AI" },
];

export function TopBar() {
  const {
    user,
    organization,
    fiscalYears,
    activeFiscalYearId,
    setActiveFiscalYearId,
    uxMode,
    setUxMode,
    activeTaxRegime,
    setActiveTaxRegime,
    setGoToOpen,
    setFindOpen,
    setCalcOpen,
    setCompanyModalOpen,
  } = useErp();
  const [dark, setDark] = useState(false);
  const router = useRouter();

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-card px-4 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Landmark className="h-5 w-5 text-primary" />
          <span>PrimeCore ERP</span>
        </div>
        <button
          type="button"
          onClick={() => setCompanyModalOpen(true)}
          className="hidden items-center gap-1 rounded border px-2 py-1 text-xs text-muted-foreground hover:bg-accent md:inline-flex"
          title="Switch or Create Company (F3 / Alt+F3)"
        >
          <span>{organization.name} ({organization.baseCurrencyCode})</span>
          <kbd className="rounded bg-muted px-1 text-[10px]">F3</kbd>
        </button>
        {fiscalYears.length > 0 && (
          <Select
            aria-label="Active Financial Year"
            value={activeFiscalYearId}
            onChange={(e) => setActiveFiscalYearId(e.target.value)}
            className="hidden h-8 w-28 text-xs xl:block"
          >
            {fiscalYears.map((fy) => (
              <option key={fy.id} value={fy.id}>
                {fy.code}{fy.isClosed ? " (Closed)" : ""}
              </option>
            ))}
          </Select>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => setGoToOpen(true)}
          className="hidden sm:inline-flex text-xs"
          title="Go To (Alt+G)"
        >
          Go To <kbd className="ml-1 rounded bg-muted px-1 py-0.5 text-[10px]">Alt+G</kbd>
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setFindOpen(true)}
          className="hidden lg:inline-flex items-center gap-1.5 text-xs text-muted-foreground"
          title="Find details entered in masters and transactions (Alt+F)"
        >
          <Search className="h-3.5 w-3.5" />
          <span>Find in masters & transactions</span>
          <kbd className="rounded bg-muted px-1 py-0.5 text-[10px]">Alt+F</kbd>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setCalcOpen((p) => !p)}
          className="hidden md:inline-flex text-xs"
          title="Calculator Panel (Ctrl+N)"
        >
          <Calculator className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="flex items-center gap-3">
        {/* Live 4-Regime Tax Swapper */}
        <div className="flex items-center gap-1.5">
          <span className="hidden text-[11px] font-medium text-muted-foreground lg:inline">
            Tax Regime:
          </span>
          <Select
            aria-label="Live Tax Regime Swapper"
            value={activeTaxRegime}
            onChange={(e) => setActiveTaxRegime(e.target.value as SupportedTaxRegime)}
            className="h-8 w-44 text-xs"
          >
            {TAX_REGIME_LIST.map((r) => (
              <option key={r.code} value={r.code}>
                {r.shortLabel}
              </option>
            ))}
          </Select>
        </div>

        {/* Dual-Mode UX Toggle: Modern vs Power */}
        <div className="flex items-center rounded-md border bg-muted p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setUxMode("MODERN")}
            className={cn(
              "rounded px-2.5 py-1 font-medium transition-colors",
              uxMode === "MODERN"
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Modern
          </button>
          <button
            type="button"
            onClick={() => setUxMode("POWER")}
            className={cn(
              "rounded px-2.5 py-1 font-medium transition-colors",
              uxMode === "POWER"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Power
          </button>
        </div>

        <div className="hidden items-center gap-2 md:flex">
          <Badge variant="outline">{user.role}</Badge>
          <span className="text-xs font-medium">{user.fullName}</span>
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => setDark((d) => !d)}
          title="Toggle Light / Dark Mode"
          aria-label="Toggle theme"
        >
          {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>

        <Button variant="ghost" size="sm" onClick={handleLogout} className="text-xs">
          Sign out
        </Button>
      </div>
    </header>
  );
}

export function ModernSidebar() {
  const pathname = usePathname();
  const sections = Array.from(new Set(PHASE1_NAV_ITEMS.map((i) => i.section)));

  return (
    <aside className="no-print hidden w-60 shrink-0 border-r bg-card md:block">
      <nav className="flex flex-col gap-3 p-3">
        {sections.map((section) => (
          <div key={section} className="flex flex-col gap-1">
            <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {section}
            </div>
            {PHASE1_NAV_ITEMS.filter((i) => i.section === section).map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  <span className="text-[10px] opacity-70">{item.shortcut}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}
