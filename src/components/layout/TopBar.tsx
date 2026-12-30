"use client";

import React, { useState, useEffect, useMemo } from "react";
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
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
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
  LogOut,
  MapPin,
  Menu,
  Moon,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Plus,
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
  SlidersHorizontal,
  Sparkles,
  Store,
  Sun,
  Upload,
  UserCheck,
  Users,
  Warehouse,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES, TAX_REGIME_LIST } from "@/lib/tax/regimes";
import type { SupportedTaxRegime } from "@/types/tax";
import { Button } from "@/components/ui/button";
import { isNavItemActive } from "@/lib/ui/nav-utils";
import { useEscapeStack } from "@/lib/ui/escape-stack";
import { humanizeEnum } from "@/lib/ui/formatters";

export { isNavItemActive };

export interface ErpNavItem {
  href: string;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  section: string;
}

export const ERP_NAV_ITEMS: ErpNavItem[] = [
  // Overview
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, section: "Overview" },

  // Accounting & Finance
  { href: "/accounting/coa", label: "Chart of Accounts", icon: BookOpen, section: "Accounting & Finance" },
  { href: "/accounting/vouchers", label: "Day Book & Vouchers", icon: ReceiptText, section: "Accounting & Finance" },
  { href: "/accounting/vouchers/new", label: "Voucher Entry", shortcut: "F7", icon: Calculator, section: "Accounting & Finance" },
  { href: "/accounting/cost-centres", label: "Cost Centres", icon: GitBranch, section: "Accounting & Finance" },
  { href: "/accounting/budgets", label: "Budgets & Variance", icon: PieChart, section: "Accounting & Finance" },
  { href: "/accounting/fixed-assets", label: "Fixed Assets", icon: Building2, section: "Accounting & Finance" },
  { href: "/accounting/forex", label: "Multi-Currency & Forex", shortcut: "Alt+Z", icon: Coins, section: "Accounting & Finance" },
  { href: "/banking/reconciliation", label: "Bank Reconciliation", icon: Scale, section: "Accounting & Finance" },

  // Sales & Revenue
  { href: "/sales/customers", label: "Customers & Vendors", icon: Users, section: "Sales & Revenue" },
  { href: "/sales/invoices", label: "Sales & Order-to-Cash", shortcut: "F8", icon: ShoppingBag, section: "Sales & Revenue" },
  { href: "/sales/subscriptions", label: "Subscriptions & Def. Rev", icon: RefreshCw, section: "Sales & Revenue" },
  { href: "/pos/register", label: "Retail POS Register", shortcut: "F10", icon: Store, section: "Sales & Revenue" },
  { href: "/sales/routes", label: "Field Sales Routes", icon: MapPin, section: "Sales & Revenue" },
  { href: "/store", label: "Storefront Catalog", icon: ShoppingBag, section: "Sales & Revenue" },
  { href: "/contributions", label: "Contributions & Funds", icon: HeartHandshake, section: "Sales & Revenue" },

  // Purchasing & Spend
  { href: "/purchases/bills", label: "Purchases & 3-Way Match", shortcut: "F9", icon: ShoppingCart, section: "Purchasing & Spend" },
  { href: "/spend/expenses", label: "Spend & Expenses", icon: CreditCard, section: "Purchasing & Spend" },

  // Inventory & Warehouse
  { href: "/wms/items", label: "Items & Stock Valuation", icon: Boxes, section: "Inventory & Warehouse" },
  { href: "/wms/godowns", label: "Godowns & Bins", icon: Warehouse, section: "Inventory & Warehouse" },
  { href: "/wms/putaways", label: "Putaways, Pick & Ship", icon: PackageCheck, section: "Inventory & Warehouse" },
  { href: "/wms/stock-counts", label: "Stock Counts & Transfers", icon: ClipboardCheck, section: "Inventory & Warehouse" },
  { href: "/wms/quality", label: "Quality Inspections", icon: ShieldAlert, section: "Inventory & Warehouse" },

  // Manufacturing & Projects
  { href: "/manufacturing/boms", label: "BOMs & Work Centers", icon: Layers, section: "Manufacturing & Projects" },
  { href: "/manufacturing/mrp", label: "MRP Planner", icon: Cog, section: "Manufacturing & Projects" },
  { href: "/manufacturing/production-orders", label: "Production & Job Cards", shortcut: "Alt+F7", icon: Factory, section: "Manufacturing & Projects" },
  { href: "/manufacturing/job-work", label: "Job Work (Subcontract)", icon: Hammer, section: "Manufacturing & Projects" },
  { href: "/projects", label: "Projects & Timesheets", icon: Briefcase, section: "Manufacturing & Projects" },

  // People & Payroll
  { href: "/payroll/people", label: "Employees & Revisions", icon: UserCheck, section: "People & Payroll" },
  { href: "/payroll/attendance", label: "Leave & Attendance", icon: Clock, section: "People & Payroll" },
  { href: "/payroll/poi", label: "Loans & Tax Declarations", icon: FileText, section: "People & Payroll" },
  { href: "/payroll/runs", label: "Payroll Runs", shortcut: "Ctrl+F4", icon: BadgeIndianRupee, section: "People & Payroll" },
  { href: "/payroll/ess", label: "Employee Self-Service", icon: Users, section: "People & Payroll" },

  // Reports & Intelligence
  { href: "/intelligence/assistant", label: "PrimeBot AI Copilot", shortcut: "Alt+A", icon: Sparkles, section: "Reports & Intelligence" },
  { href: "/reports/financials", label: "Financial Statements", icon: FileSpreadsheet, section: "Reports & Intelligence" },
  { href: "/reports/ledger-book", label: "Drill-Down Ledger Book", icon: FileText, section: "Reports & Intelligence" },
  { href: "/reports/suite?report=statistics", label: "Report Suite", shortcut: "Alt+E", icon: FileSpreadsheet, section: "Reports & Intelligence" },
  { href: "/reports/compliance", label: "Compliance & E-Invoice", icon: FileCode2, section: "Reports & Intelligence" },
  { href: "/intelligence/anomalies", label: "Anomaly & Cash Forecast", icon: Activity, section: "Reports & Intelligence" },
  { href: "/intelligence/doc-parser", label: "Document Parser", icon: ScanText, section: "Reports & Intelligence" },
  { href: "/documents", label: "Document Vault", icon: FolderOpen, section: "Reports & Intelligence" },

  // Settings & Governance
  { href: "/settings/companies", label: "Companies & Groups", shortcut: "Alt+K", icon: Building2, section: "Settings & Governance" },
  { href: "/settings/approvals", label: "Approval Workflows", icon: ShieldCheck, section: "Settings & Governance" },
  { href: "/settings/locking-audit", label: "Locks & Audit Log", icon: Lock, section: "Settings & Governance" },
  { href: "/settings/users", label: "Users & RBAC Roles", icon: Users, section: "Settings & Governance" },
  { href: "/settings/numbering", label: "Numbering Series", icon: FileText, section: "Settings & Governance" },
  { href: "/settings/importers", label: "Tally & Zoho Importer", shortcut: "Alt+O", icon: Upload, section: "Settings & Governance" },
  { href: "/settings/customization", label: "Customization", icon: Sliders, section: "Settings & Governance" },
  { href: "/settings/backup", label: "Backup & Restore", shortcut: "Alt+Y", icon: DatabaseBackup, section: "Settings & Governance" },
];

// Backwards-compatible alias for any callers referencing the previous export name
export const PHASE1_NAV_ITEMS = ERP_NAV_ITEMS;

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
    setAltCOpen,
    setCalcOpen,
    setCompanyModalOpen,
    setFeaturesDrawerOpen,
    setFeaturesTab,
    botDrawerOpen,
    setBotDrawerOpen,
    mobileNavOpen,
    setMobileNavOpen,
    sidebarOpen,
    toggleSidebar,
  } = useErp();
  const [dark, setDark] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const router = useRouter();
  const regimeMeta = TAX_REGIMES[activeTaxRegime];

  useEscapeStack(quickCreateOpen, () => setQuickCreateOpen(false), 55);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  function toggleDark() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      window.localStorage.setItem("primecore_theme", next ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const initials =
    user.fullName
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "U";

  return (
    <header className="no-print z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3 sm:px-4">
      {/* Left: Brand, Company & Fiscal Year */}
      <div className="flex min-w-0 shrink items-center gap-1.5 xl:gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={() => setMobileNavOpen(!mobileNavOpen)}
          aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
        >
          {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="hidden h-7 w-7 text-muted-foreground hover:text-foreground md:inline-flex"
          onClick={toggleSidebar}
          title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          aria-pressed={!sidebarOpen}
        >
          {sidebarOpen ? (
            <PanelLeftClose className="h-4 w-4" />
          ) : (
            <PanelLeftOpen className="h-4 w-4" />
          )}
        </Button>

        <Link
          href="/dashboard"
          className="flex shrink-0 items-center gap-2 rounded-md py-1 pr-1 text-sm font-semibold tracking-tight text-foreground transition-opacity hover:opacity-90"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-sm">
            <Landmark className="h-3.5 w-3.5" />
          </span>
          <span className="hidden whitespace-nowrap sm:inline">PrimeCore</span>
        </Link>

        <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setCompanyModalOpen(true)}
          className="hidden h-7 min-w-0 max-w-[130px] items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent md:inline-flex lg:max-w-[155px] xl:max-w-[180px]"
          title={`Company Menu (Alt+K / F3) • Status: ${humanizeEnum(organization.status)} • Base Currency: ${organization.baseCurrencyCode}`}
        >
          <span className="truncate">{organization.name}</span>
          {organization.status !== "ACTIVE" && (
            <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[9px] font-semibold uppercase text-muted-foreground">
              {humanizeEnum(organization.status)}
            </span>
          )}
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
            {organization.baseCurrencyCode}
          </span>
          <kbd className="hidden shrink-0 rounded border border-border bg-muted px-1 font-mono text-[9px] text-muted-foreground 2xl:inline">
            Alt+K
          </kbd>
        </button>

        {fiscalYears.length > 0 && (
          <div className="relative hidden shrink-0 items-center lg:inline-flex">
            <select
              aria-label="Active Financial Year"
              value={activeFiscalYearId}
              onChange={(e) => setActiveFiscalYearId(e.target.value)}
              className="h-7 cursor-pointer appearance-none rounded-md border border-border bg-background pl-2 pr-6 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {fiscalYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.code}
                  {fy.isClosed ? " (Closed)" : ""}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-muted-foreground" />
          </div>
        )}
      </div>

      {/* Center: Command Palette & Quick Find */}
      <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
        <button
          type="button"
          onClick={() => setGoToOpen(true)}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:border-ring/50 hover:bg-accent hover:text-foreground"
          title="Open Go To & Command Palette (Cmd+K or Alt+G)"
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="whitespace-nowrap 2xl:hidden">Go To...</span>
          <span className="hidden whitespace-nowrap 2xl:inline">Go To reports &amp; modules...</span>
          <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground xl:inline">
            Alt+G
          </kbd>
        </button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => setFindOpen(true)}
          className="hidden h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground 2xl:inline-flex"
          title="Find in masters and transactions (Alt+F)"
        >
          <span>Find</span>
          <kbd className="rounded border border-border bg-muted px-1 font-mono text-[9px] text-muted-foreground">
            Alt+F
          </kbd>
        </Button>

        {/* Zoho Books / Zoho ERP Global Quick-Create (+) Popover */}
        <div className="relative">
          <Button
            type="button"
            variant="default"
            size="icon"
            onClick={() => setQuickCreateOpen((p) => !p)}
            className="h-7 w-7 rounded-md"
            title="Quick Create (Zoho-style +)"
            aria-label="Quick Create Menu"
            aria-expanded={quickCreateOpen}
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          {quickCreateOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setQuickCreateOpen(false)}
                aria-hidden="true"
              />
              <div
                role="menu"
                aria-label="Quick Create Menu"
                className="absolute left-0 top-9 z-50 w-72 rounded-xl border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-xl"
              >
                <div className="mb-2 flex items-center justify-between border-b border-border pb-1.5 px-1">
                  <span className="font-semibold text-foreground">Quick Create</span>
                  <span className="text-[10px] text-muted-foreground">Zoho + / Tally Shortcuts</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-0.5">
                    <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Sales &amp; AR
                    </div>
                    {[
                      { label: "Sales Invoice", href: "/sales/invoices", kbd: "F8" },
                      { label: "Retainer Invoice", href: "/sales/invoices?kind=RETAINER" },
                      { label: "POS Retail Sale", href: "/pos/register", kbd: "F10" },
                      { label: "Customer / Vendor", href: "/sales/customers" },
                    ].map((it) => (
                      <button
                        key={it.label}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setQuickCreateOpen(false);
                          router.push(it.href);
                        }}
                        className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
                      >
                        <span>{it.label}</span>
                        {it.kbd && (
                          <kbd className="rounded border border-border bg-muted px-1 font-mono text-[9px] text-muted-foreground">
                            {it.kbd}
                          </kbd>
                        )}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-0.5">
                    <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Accounting &amp; AP
                    </div>
                    {[
                      { label: "Journal Voucher", href: "/accounting/vouchers/new?type=JOURNAL", kbd: "F7" },
                      { label: "Payment / Receipt", href: "/accounting/vouchers/new?type=PAYMENT", kbd: "F5" },
                      { label: "Vendor Bill", href: "/purchases/bills", kbd: "F9" },
                      { label: "Expense Claim", href: "/spend/expenses" },
                    ].map((it) => (
                      <button
                        key={it.label}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setQuickCreateOpen(false);
                          router.push(it.href);
                        }}
                        className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
                      >
                        <span>{it.label}</span>
                        {it.kbd && (
                          <kbd className="rounded border border-border bg-muted px-1 font-mono text-[9px] text-muted-foreground">
                            {it.kbd}
                          </kbd>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setQuickCreateOpen(false);
                      setAltCOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-primary hover:bg-accent"
                  >
                    <span>Inline Master</span>
                    <kbd className="rounded border border-border bg-muted px-1 font-mono text-[9px] text-muted-foreground">
                      Alt+C
                    </kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setQuickCreateOpen(false);
                      router.push("/settings/companies?action=create");
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <span>New Company</span>
                    <kbd className="rounded border border-border bg-muted px-1 font-mono text-[9px] text-muted-foreground">
                      Alt+K
                    </kbd>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Right: Tax Regime, Mode Toggle, Tools & Account */}
      <div className="flex shrink-0 items-center gap-1.5 2xl:gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setGoToOpen(true)}
          className="h-7 w-7 sm:hidden"
          title="Open Go To & Command Palette (Alt+G)"
          aria-label="Open Go To Command Palette"
        >
          <Search className="h-3.5 w-3.5" />
        </Button>

        {/* Live 4-Regime Tax Swapper */}
        <div
          className="relative hidden shrink-0 items-center md:inline-flex"
          title={`${regimeMeta.label} • ID: ${regimeMeta.taxIdLabel} • Code: ${regimeMeta.itemCodeLabel}`}
        >
          <select
            aria-label="Live Tax Regime Swapper"
            value={activeTaxRegime}
            onChange={(e) => setActiveTaxRegime(e.target.value as SupportedTaxRegime)}
            className="h-7 cursor-pointer appearance-none rounded-md border border-border bg-background pl-2.5 pr-6 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {TAX_REGIME_LIST.map((r) => (
              <option key={r.code} value={r.code}>
                {r.shortLabel}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-muted-foreground" />
        </div>

        {/* Dual-Mode UX Toggle: Modern vs Power */}
        <div
          className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-muted p-0.5 text-[11px]"
          role="group"
          aria-label="Interface Mode"
        >
          <button
            type="button"
            onClick={() => setUxMode("MODERN")}
            className={cn(
              "h-full whitespace-nowrap rounded-sm px-2 font-medium transition-colors duration-150",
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
              "h-full whitespace-nowrap rounded-sm px-2 font-medium transition-colors duration-150",
              uxMode === "POWER"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Power
          </button>
        </div>

        <Button
          type="button"
          variant={botDrawerOpen ? "default" : "outline"}
          size="xs"
          onClick={() => setBotDrawerOpen((p) => !p)}
          className="h-7 gap-1.5 whitespace-nowrap px-2.5 text-xs font-medium"
          title="Open PrimeBot AI Copilot (Alt+A)"
          aria-label="Toggle PrimeBot AI Copilot"
          aria-pressed={botDrawerOpen}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden lg:inline">PrimeBot</span>
          <kbd
            className={cn(
              "hidden rounded border px-1 font-mono text-[9px] xl:inline",
              botDrawerOpen
                ? "border-primary-foreground/30 bg-primary-foreground/15 text-primary-foreground"
                : "border-border bg-muted text-muted-foreground"
            )}
          >
            Alt+A
          </kbd>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => {
            setFeaturesTab("F11");
            setFeaturesDrawerOpen(true);
          }}
          className="hidden h-7 w-7 sm:inline-flex"
          title="Company Features (F11) & Configure (F12)"
          aria-label="Open F11 Company Features and F12 Configure"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setCalcOpen((p) => !p)}
          className="hidden h-7 w-7 sm:inline-flex"
          title="Calculator Panel (Ctrl+N)"
          aria-label="Toggle Calculator"
        >
          <Calculator className="h-3.5 w-3.5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleDark}
          className="h-7 w-7"
          title={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          aria-label="Toggle theme"
        >
          {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </Button>

        <span className="hidden h-4 w-px bg-border lg:inline-block" aria-hidden="true" />

        <div
          className="hidden items-center gap-2 lg:flex"
          title={`${user.fullName} (${user.email}) — ${user.role}`}
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary dark:bg-primary/20 dark:text-indigo-300">
            {initials}
          </span>
          <span className="hidden max-w-[96px] truncate text-xs font-medium text-foreground xl:inline 2xl:max-w-[120px]">
            {user.fullName}
          </span>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleLogout}
          className="h-7 w-7 text-muted-foreground hover:text-destructive"
          title="Sign out"
          aria-label="Sign out"
        >
          <LogOut className="h-3.5 w-3.5" />
        </Button>
      </div>
    </header>
  );
}

function SidebarNavContent({
  onNavigate,
  isMobileDrawer = false,
}: {
  onNavigate?: () => void;
  isMobileDrawer?: boolean;
}) {
  const pathname = usePathname();
  const {
    user,
    organization,
    fiscalYears,
    activeFiscalYearId,
    setActiveFiscalYearId,
    activeTaxRegime,
    setActiveTaxRegime,
    setCompanyModalOpen,
  } = useErp();
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const initials =
    user.fullName
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "U";

  const sections = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map<string, ErpNavItem[]>();
    for (const item of ERP_NAV_ITEMS) {
      if (
        q &&
        !item.label.toLowerCase().includes(q) &&
        !item.section.toLowerCase().includes(q)
      ) {
        continue;
      }
      const list = map.get(item.section) ?? [];
      list.push(item);
      map.set(item.section, list);
    }
    return Array.from(map.entries());
  }, [filter]);

  const allCollapsed = useMemo(
    () => sections.length > 0 && sections.every(([section]) => Boolean(collapsed[section])),
    [sections, collapsed]
  );

  function handleToggleAllSections() {
    if (allCollapsed) {
      setCollapsed({});
    } else {
      const next: Record<string, boolean> = {};
      for (const [section] of sections) {
        next[section] = true;
      }
      setCollapsed(next);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sidebar Quick Filter & Expand/Collapse All */}
      <div className="shrink-0 space-y-2 border-b border-border/70 p-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter navigation..."
            aria-label="Filter navigation"
            className="h-7 w-full rounded-md border border-border bg-background pl-8 pr-6 text-xs text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              aria-label="Clear navigation filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        {!filter && sections.length > 0 && (
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Menus ({sections.length})
            </span>
            <button
              type="button"
              onClick={handleToggleAllSections}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title={allCollapsed ? "Expand all sub-menus" : "Collapse all sub-menus"}
            >
              {allCollapsed ? (
                <>
                  <ChevronsUpDown className="h-3 w-3" />
                  <span>Expand All</span>
                </>
              ) : (
                <>
                  <ChevronsDownUp className="h-3 w-3" />
                  <span>Collapse All</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Independently Scrollable Domain Groups */}
      <nav
        aria-label="Primary ERP Navigation"
        className="erp-scroll flex-1 space-y-3 overflow-y-auto px-2.5 py-3"
      >
        {sections.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-muted-foreground">
            No matching modules
          </div>
        ) : (
          sections.map(([section, items]) => {
            const isCollapsed = !filter && Boolean(collapsed[section]);
            return (
              <div key={section} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((prev) => ({ ...prev, [section]: !prev[section] }))
                  }
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>{section}</span>
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3 opacity-60" />
                  ) : (
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  )}
                </button>

                {!isCollapsed &&
                  items.map((item) => {
                    const Icon = item.icon;
                    const active = isNavItemActive(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "group relative flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors duration-150",
                          active
                            ? "bg-primary/10 font-medium text-primary dark:bg-primary/15 dark:text-indigo-300"
                            : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                        )}
                      >
                        {active && (
                          <span
                            className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-primary"
                            aria-hidden="true"
                          />
                        )}
                        <span className="flex min-w-0 items-center gap-2">
                          <Icon
                            className={cn(
                              "h-3.5 w-3.5 shrink-0 transition-colors",
                              active
                                ? "text-primary dark:text-indigo-300"
                                : "text-muted-foreground/80 group-hover:text-foreground"
                            )}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.shortcut && (
                          <kbd className="ml-1.5 shrink-0 rounded border border-border/80 bg-muted/70 px-1 py-0.5 font-mono text-[9px] text-muted-foreground">
                            {item.shortcut}
                          </kbd>
                        )}
                      </Link>
                    );
                  })}
              </div>
            );
          })
        )}
      </nav>

      {/* Workspace Context Switcher for < lg viewports (Company / FY / Tax Regime / User) */}
      <div
        className={cn(
          "shrink-0 space-y-2.5 border-t border-border/70 bg-card/60 p-3 text-xs",
          isMobileDrawer ? "block" : "lg:hidden"
        )}
      >
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Workspace Context
        </div>

        {/* Company Switcher (shown in mobile drawer when TopBar company button is hidden < md) */}
        <button
          type="button"
          onClick={() => {
            onNavigate?.();
            setCompanyModalOpen(true);
          }}
          className={cn(
            "flex w-full items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent",
            !isMobileDrawer && "md:hidden"
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="truncate">{organization.name}</span>
          </span>
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
            {organization.baseCurrencyCode}
          </span>
        </button>

        <div className="grid grid-cols-1 gap-2">
          {fiscalYears.length > 0 && (
            <label className="block space-y-1">
              <span className="text-[10px] font-medium text-muted-foreground">
                Financial Year
              </span>
              <div className="relative">
                <select
                  aria-label="Financial Year"
                  value={activeFiscalYearId}
                  onChange={(e) => setActiveFiscalYearId(e.target.value)}
                  className="h-8 w-full cursor-pointer appearance-none rounded-md border border-border bg-background pl-2.5 pr-7 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {fiscalYears.map((fy) => (
                    <option key={fy.id} value={fy.id}>
                      {fy.code}
                      {fy.isClosed ? " (Closed)" : ""}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              </div>
            </label>
          )}

          <label className={cn("block space-y-1", !isMobileDrawer && "md:hidden")}>
            <span className="text-[10px] font-medium text-muted-foreground">Tax Regime</span>
            <div className="relative">
              <select
                aria-label="Tax Regime"
                value={activeTaxRegime}
                onChange={(e) => setActiveTaxRegime(e.target.value as SupportedTaxRegime)}
                className="h-8 w-full cursor-pointer appearance-none rounded-md border border-border bg-background pl-2.5 pr-7 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {TAX_REGIME_LIST.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.shortLabel}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            </div>
          </label>
        </div>

        <div className="flex items-center gap-2 border-t border-border/60 pt-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary dark:bg-primary/20 dark:text-indigo-300">
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-medium text-foreground">{user.fullName}</div>
            <div className="truncate text-[10px] text-muted-foreground">
              {humanizeEnum(user.role)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ModernSidebar({ mobileOnly = false }: { mobileOnly?: boolean }) {
  const { mobileNavOpen, setMobileNavOpen, sidebarOpen } = useErp();

  useEscapeStack(mobileNavOpen, () => setMobileNavOpen(false), 45);

  return (
    <>
      {/* Desktop Independent-Scroll Sidebar */}
      {!mobileOnly && sidebarOpen && (
        <aside className="no-print hidden h-full w-60 shrink-0 flex-col border-r border-border bg-sidebar md:flex">
          <SidebarNavContent />
        </aside>
      )}

      {/* Mobile Drawer Sidebar (available in both Modern & Power Mode on < md) */}
      {mobileNavOpen && (
        <div
          className="no-print fixed inset-0 z-40 flex bg-black/45 backdrop-blur-[2px] md:hidden"
          onClick={() => setMobileNavOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Navigation Menu"
        >
          <aside
            className="flex h-full w-64 max-w-[82vw] flex-col border-r border-border bg-sidebar shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-12 items-center justify-between border-b border-border px-3">
              <span className="text-xs font-semibold text-foreground">Navigation</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <SidebarNavContent
              isMobileDrawer
              onNavigate={() => setMobileNavOpen(false)}
            />
          </aside>
        </div>
      )}
    </>
  );
}
