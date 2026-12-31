"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Award,
  BadgeIndianRupee,
  BarChart3,
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  Calculator,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Cog,
  Coins,
  Compass,
  CreditCard,
  DatabaseBackup,
  Factory,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  FolderOpen,
  GitBranch,
  Globe,
  GraduationCap,
  Hammer,
  HeartHandshake,
  Kanban,
  Landmark,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Maximize2,
  Megaphone,
  Menu,
  MessageCircle,
  Minimize2,
  Moon,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  PhoneCall,
  PieChart,
  Plus,
  QrCode,
  ReceiptText,
  RefreshCw,
  ScanText,
  Scale,
  Search,
  Server,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Store,
  Sun,
  Target,
  Ticket,
  Upload,
  UserCheck,
  Users,
  Video,
  Warehouse,
  Webhook,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES, TAX_REGIME_LIST } from "@/lib/tax/regimes";
import type { SupportedTaxRegime } from "@/types/tax";
import type { PermissionAction } from "@/types/auth";
import { hasPermission } from "@/lib/auth/rbac";
import {
  ERP_CORE_SUITE_APPS,
  SUITE_DIRECTORIES,
  ZOHO_41_APPS,
  getAppsForSuite,
  isSuiteAppEnabled,
  type SuiteAppEntry,
  type SuiteLensId,
} from "@/lib/erp/suite-catalog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { isNavItemActive } from "@/lib/ui/nav-utils";
import {
  isFullscreenActive,
  toggleCtrlNFullscreenMode,
} from "@/lib/ui/keyboard-lock";
import { useEscapeStack } from "@/lib/ui/escape-stack";
import { humanizeEnum } from "@/lib/ui/formatters";

export { isNavItemActive };

export interface ErpNavItem {
  href: string;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  section: string;
  suiteLenses: SuiteLensId[];
  suiteFlagKey?: string;
  featureFlagKey?: string;
  requiredPermission?: PermissionAction;
}

const SUITE_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  "book-open": BookOpen,
  receipt: ReceiptText,
  wallet: BadgeIndianRupee,
  boxes: Boxes,
  "shopping-cart": ShoppingCart,
  "refresh-cw": RefreshCw,
  "credit-card": CreditCard,
  "pie-chart": PieChart,
  "pen-tool": PenTool,
  briefcase: Briefcase,
  link: Link2,
  landmark: Landmark,
  sparkles: Sparkles,
  "shopping-bag": ShoppingBag,
  target: Target,
  kanban: Kanban,
  calendar: Calendar,
  "map-pin": MapPin,
  "clipboard-list": ClipboardList,
  "phone-call": PhoneCall,
  "message-circle": MessageCircle,
  award: Award,
  "graduation-cap": GraduationCap,
  globe: Globe,
  compass: Compass,
  workflow: Workflow,
  "qr-code": QrCode,
  store: Store,
  mail: Mail,
  "share-2": Share2,
  ticket: Ticket,
  video: Video,
  "bar-chart": BarChart3,
  zap: Zap,
  webhook: Webhook,
  layout: Layers,
  megaphone: Megaphone,
  "link-2": Link2,
  server: Server,
  flask: FlaskConical,
  users: Users,
  "layout-dashboard": LayoutDashboard,
  factory: Factory,
  "shield-alert": ShieldAlert,
  "heart-handshake": HeartHandshake,
  "file-code": FileCode2,
  "building-2": Building2,
  lock: Lock,
};

export const ERP_NAV_ITEMS: ErpNavItem[] = [
  // Overview
  {
    href: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    section: "Overview",
    suiteLenses: ["ALL", "FINANCE", "SALES", "MARKETING", "COMMERCE_POS", "ERP"],
  },

  // Accounting & Finance
  { href: "/accounting/coa", label: "Chart of Accounts", icon: BookOpen, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },
  { href: "/accounting/vouchers", label: "Day Book & Vouchers", icon: ReceiptText, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },
  { href: "/accounting/vouchers/new", label: "Voucher Entry", shortcut: "F7", icon: Calculator, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:write" },
  { href: "/accounting/cost-centres", label: "Cost Centres", icon: GitBranch, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },
  { href: "/accounting/budgets", label: "Budgets & Variance", icon: PieChart, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },
  { href: "/accounting/fixed-assets", label: "Fixed Assets", icon: Building2, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },
  { href: "/accounting/forex", label: "Multi-Currency & Forex", shortcut: "Alt+Z", icon: Coins, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },
  { href: "/banking/reconciliation", label: "Bank Reconciliation", icon: Scale, section: "Accounting & Finance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },

  // Finance Apps (Zoho Finance Suite Extensions)
  { href: "/finance/spend", label: "Spend Control", icon: PieChart, section: "Finance Apps", suiteLenses: ["ALL", "FINANCE"], requiredPermission: "accounting:read" },
  { href: "/finance/sign", label: "Sign (E-Signatures)", icon: PenTool, section: "Finance Apps", suiteLenses: ["ALL", "FINANCE", "SALES", "MARKETING"], featureFlagKey: "appSign", requiredPermission: "sign:operate" },
  { href: "/finance/practice", label: "Practice (CA Firm Hub)", icon: Briefcase, section: "Finance Apps", suiteLenses: ["ALL", "FINANCE"], suiteFlagKey: "suitePractice", requiredPermission: "practice:manage" },
  { href: "/finance/checkout", label: "Checkout (Pay Pages)", icon: Link2, section: "Finance Apps", suiteLenses: ["ALL", "FINANCE"], featureFlagKey: "appCheckoutPayments", requiredPermission: "sales:read" },
  { href: "/finance/payments", label: "Payments & Clearing", icon: Landmark, section: "Finance Apps", suiteLenses: ["ALL", "FINANCE"], featureFlagKey: "appCheckoutPayments", requiredPermission: "accounting:read" },
  { href: "/finance/solo", label: "Solo (Solopreneur)", icon: Sparkles, section: "Finance Apps", suiteLenses: ["ALL", "FINANCE"], suiteFlagKey: "suiteSolo", requiredPermission: "accounting:read" },

  // Sales & Revenue (Core O2C & Billing)
  { href: "/sales/customers", label: "Customers & Vendors", icon: Users, section: "Sales & Revenue", suiteLenses: ["ALL", "FINANCE", "SALES", "ERP"], requiredPermission: "sales:read" },
  { href: "/sales/invoices", label: "Sales & Order-to-Cash", shortcut: "F8", icon: ShoppingBag, section: "Sales & Revenue", suiteLenses: ["ALL", "FINANCE", "SALES", "ERP"], requiredPermission: "sales:read" },
  { href: "/sales/subscriptions", label: "Billing & Subscriptions", icon: RefreshCw, section: "Sales & Revenue", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "sales:read" },
  { href: "/contributions", label: "Contributions & Funds", icon: HeartHandshake, section: "Sales & Revenue", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "sales:read" },

  // Commerce & POS
  { href: "/pos/register", label: "Retail POS Register", shortcut: "F10", icon: Store, section: "Commerce & POS", suiteLenses: ["ALL", "SALES", "COMMERCE_POS", "ERP"], featureFlagKey: "enablePosRegister", requiredPermission: "pos:operate" },
  { href: "/store", label: "Commerce Storefront", icon: ShoppingBag, section: "Commerce & POS", suiteLenses: ["ALL", "FINANCE", "COMMERCE_POS", "ERP"], suiteFlagKey: "suiteCommerce", requiredPermission: "sales:read" },

  // Sales & CRM Suite
  { href: "/sales/crm", label: "CRM (Leads & Deals)", icon: Target, section: "Sales & CRM", suiteLenses: ["ALL", "SALES"], suiteFlagKey: "suiteSalesCrm", requiredPermission: "crm:read" },
  { href: "/sales/bigin", label: "Bigin (Team Pipelines)", icon: Kanban, section: "Sales & CRM", suiteLenses: ["ALL", "SALES"], suiteFlagKey: "suiteSalesCrm", requiredPermission: "crm:read" },
  { href: "/sales/bookings", label: "Bookings (Appointments)", icon: Calendar, section: "Sales & CRM", suiteLenses: ["ALL", "SALES"], suiteFlagKey: "suiteSalesCrm", featureFlagKey: "appBookings", requiredPermission: "crm:read" },
  { href: "/sales/routes", label: "RouteIQ (Field Sales)", icon: MapPin, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "ERP"], suiteFlagKey: "suiteSalesCrm", requiredPermission: "sales:read" },
  { href: "/sales/forms", label: "Forms (Lead Intake)", icon: ClipboardList, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING"], featureFlagKey: "appFormsSurveys", requiredPermission: "crm:read" },
  { href: "/sales/voice", label: "Voice (Cloud PBX)", icon: PhoneCall, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING"], featureFlagKey: "appVoiceSalesIq", requiredPermission: "crm:read" },
  { href: "/sales/salesiq", label: "SalesIQ (Live Chat)", icon: MessageCircle, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING"], featureFlagKey: "appVoiceSalesIq", requiredPermission: "crm:read" },
  { href: "/sales/thrive", label: "Thrive (Loyalty)", icon: Award, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING", "COMMERCE_POS"], featureFlagKey: "appThriveLoyalty", requiredPermission: "crm:read" },
  { href: "/sales/academy", label: "TrainerCentral Academy", icon: GraduationCap, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING"], featureFlagKey: "appAcademy", requiredPermission: "crm:read" },
  { href: "/sales/publish", label: "Publish (Local Listings)", icon: Globe, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING"], featureFlagKey: "appTouchPointPublish", requiredPermission: "marketing:read" },
  { href: "/sales/dap", label: "DAP (Product Tours)", icon: Compass, section: "Sales & CRM", suiteLenses: ["ALL", "SALES"], suiteFlagKey: "suiteSalesCrm", featureFlagKey: "appDapCommandCenter", requiredPermission: "crm:read" },
  { href: "/sales/command-center", label: "CommandCenter (CX)", icon: Workflow, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING"], featureFlagKey: "appDapCommandCenter", requiredPermission: "crm:read" },
  { href: "/sales/touchpoint", label: "TouchPoint (Cards & QR)", icon: QrCode, section: "Sales & CRM", suiteLenses: ["ALL", "SALES", "MARKETING"], featureFlagKey: "appTouchPointPublish", requiredPermission: "crm:read" },

  // Marketing Suite
  { href: "/marketing/campaigns", label: "Campaigns (Email/SMS)", icon: Mail, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appSocialCampaigns", requiredPermission: "marketing:read" },
  { href: "/marketing/social", label: "Social (Calendar)", icon: Share2, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appSocialCampaigns", requiredPermission: "marketing:read" },
  { href: "/marketing/events", label: "Backstage (Events)", icon: Ticket, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appEventsWebinars", requiredPermission: "marketing:read" },
  { href: "/marketing/webinars", label: "Webinar (Live Sessions)", icon: Video, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appEventsWebinars", requiredPermission: "marketing:read" },
  { href: "/marketing/surveys", label: "Survey (NPS & CSAT)", icon: BarChart3, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appFormsSurveys", requiredPermission: "marketing:read" },
  { href: "/marketing/automation", label: "Marketing Automation", icon: Zap, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", requiredPermission: "marketing:read" },
  { href: "/marketing/leadchain", label: "LeadChain (Ad Sync)", icon: Webhook, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", requiredPermission: "marketing:read" },
  { href: "/marketing/sites", label: "Sites (Web Builder)", icon: Layers, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appSitesLanding", requiredPermission: "marketing:read" },
  { href: "/marketing/landing-pages", label: "LandingPage (Funnels)", icon: Megaphone, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appSitesLanding", requiredPermission: "marketing:read" },
  { href: "/marketing/linkthread", label: "Linkthread (Bio Links)", icon: Link2, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appSitesLanding", requiredPermission: "marketing:read" },
  { href: "/marketing/domains", label: "Domains (DNS & SSL)", icon: Server, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", requiredPermission: "marketing:read" },
  { href: "/marketing/pagesense", label: "PageSense (A/B Tests)", icon: FlaskConical, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", requiredPermission: "marketing:read" },
  { href: "/marketing/community", label: "CommunitySpaces", icon: Users, section: "Marketing Suite", suiteLenses: ["ALL", "MARKETING"], suiteFlagKey: "suiteMarketing", featureFlagKey: "appCommunitySpaces", requiredPermission: "marketing:read" },

  // Purchasing & Spend
  { href: "/purchases/bills", label: "Purchases & 3-Way Match", shortcut: "F9", icon: ShoppingCart, section: "Purchasing & Spend", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "purchases:read" },
  { href: "/spend/expenses", label: "Spend & Expenses", icon: CreditCard, section: "Purchasing & Spend", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },

  // Inventory & Warehouse
  { href: "/wms/items", label: "Items & Stock Valuation", icon: Boxes, section: "Inventory & Warehouse", suiteLenses: ["ALL", "FINANCE", "COMMERCE_POS", "ERP"], requiredPermission: "wms:operate" },
  { href: "/wms/godowns", label: "Godowns & Bins", icon: Warehouse, section: "Inventory & Warehouse", suiteLenses: ["ALL", "ERP"], requiredPermission: "wms:operate" },
  { href: "/wms/putaways", label: "Putaways, Pick & Ship", icon: PackageCheck, section: "Inventory & Warehouse", suiteLenses: ["ALL", "COMMERCE_POS", "ERP"], requiredPermission: "wms:operate" },
  { href: "/wms/stock-counts", label: "Stock Counts & Transfers", icon: ClipboardCheck, section: "Inventory & Warehouse", suiteLenses: ["ALL", "ERP"], requiredPermission: "wms:operate" },
  { href: "/wms/quality", label: "Quality Inspections", icon: ShieldAlert, section: "Inventory & Warehouse", suiteLenses: ["ALL", "ERP"], requiredPermission: "wms:operate" },

  // Manufacturing & Projects
  { href: "/manufacturing/boms", label: "BOMs & Work Centers", icon: Layers, section: "Manufacturing & Projects", suiteLenses: ["ALL", "ERP"], requiredPermission: "manufacturing:operate" },
  { href: "/manufacturing/mrp", label: "MRP Planner", icon: Cog, section: "Manufacturing & Projects", suiteLenses: ["ALL", "ERP"], requiredPermission: "manufacturing:operate" },
  { href: "/manufacturing/production-orders", label: "Production & Job Cards", shortcut: "Alt+F7", icon: Factory, section: "Manufacturing & Projects", suiteLenses: ["ALL", "ERP"], requiredPermission: "manufacturing:operate" },
  { href: "/manufacturing/job-work", label: "Job Work (Subcontract)", icon: Hammer, section: "Manufacturing & Projects", suiteLenses: ["ALL", "ERP"], requiredPermission: "manufacturing:operate" },
  { href: "/projects", label: "Projects & Timesheets", icon: Briefcase, section: "Manufacturing & Projects", suiteLenses: ["ALL", "ERP"], requiredPermission: "sales:read" },

  // People & Payroll
  { href: "/payroll/people", label: "Employees & Revisions", icon: UserCheck, section: "People & Payroll", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "payroll:operate" },
  { href: "/payroll/attendance", label: "Leave & Attendance", icon: Clock, section: "People & Payroll", suiteLenses: ["ALL", "ERP"], requiredPermission: "payroll:operate" },
  { href: "/payroll/poi", label: "Loans & Tax Declarations", icon: FileText, section: "People & Payroll", suiteLenses: ["ALL", "ERP"], requiredPermission: "payroll:operate" },
  { href: "/payroll/runs", label: "Payroll Runs", shortcut: "Ctrl+F4", icon: BadgeIndianRupee, section: "People & Payroll", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "payroll:operate" },
  { href: "/payroll/ess", label: "Employee Self-Service", icon: Users, section: "People & Payroll", suiteLenses: ["ALL", "ERP"] },

  // Reports & Intelligence
  { href: "/intelligence/assistant", label: "PrimeBot AI Copilot", shortcut: "Alt+A", icon: Sparkles, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "SALES", "MARKETING", "COMMERCE_POS", "ERP"], requiredPermission: "reports:read" },
  { href: "/reports/financials", label: "Financial Statements", icon: FileSpreadsheet, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "reports:read" },
  { href: "/reports/ledger-book", label: "Drill-Down Ledger Book", icon: FileText, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "reports:read" },
  { href: "/reports/suite?report=statistics", label: "Report Suite", shortcut: "Alt+E", icon: FileSpreadsheet, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "reports:read" },
  { href: "/reports/compliance", label: "Compliance & E-Invoice", icon: FileCode2, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "reports:read" },
  { href: "/intelligence/anomalies", label: "Anomaly & Cash Forecast", icon: Activity, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "reports:read" },
  { href: "/intelligence/doc-parser", label: "Document Parser", icon: ScanText, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },
  { href: "/documents", label: "Document Vault", icon: FolderOpen, section: "Reports & Intelligence", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "accounting:read" },

  // Settings & Governance
  { href: "/settings/companies", label: "Companies & Groups", shortcut: "Alt+K", icon: Building2, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"] },
  { href: "/settings/approvals", label: "Approval Workflows", icon: ShieldCheck, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"], requiredPermission: "approvals:act" },
  { href: "/settings/locking-audit", label: "Locks & Audit Log", icon: Lock, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"], requiredPermission: "audit:read" },
  { href: "/settings/users", label: "Users & RBAC Roles", icon: Users, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"], requiredPermission: "users:manage" },
  { href: "/settings/numbering", label: "Numbering Series", icon: FileText, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"], requiredPermission: "org:manage" },
  { href: "/settings/importers", label: "Tally & Zoho Importer", shortcut: "Alt+O", icon: Upload, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"], requiredPermission: "accounting:write" },
  { href: "/settings/integrations", label: "Integrations & Sync", icon: RefreshCw, section: "Settings & Governance", suiteLenses: ["ALL", "FINANCE", "ERP"], requiredPermission: "audit:read" },
  { href: "/settings/customization", label: "Customization", icon: Sliders, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"], requiredPermission: "org:manage" },
  { href: "/settings/backup", label: "Backup & Restore", shortcut: "Alt+Y", icon: DatabaseBackup, section: "Settings & Governance", suiteLenses: ["ALL", "ERP"], requiredPermission: "org:manage" },
];

// Backwards-compatible alias for any callers referencing the previous export name
export const PHASE1_NAV_ITEMS = ERP_NAV_ITEMS;

function AppSuiteLauncherModal() {
  const {
    user,
    featureFlags,
    suiteLauncherOpen,
    setSuiteLauncherOpen,
    setFeaturesTab,
    setFeaturesDrawerOpen,
  } = useErp();
  const [suiteTab, setSuiteTab] = useState<
    "ALL" | "FINANCE" | "SALES" | "MARKETING" | "COMMERCE_POS" | "OPERATIONS"
  >("ALL");
  const [search, setSearch] = useState("");
  const router = useRouter();

  const visibleApps = useMemo<SuiteAppEntry[]>(() => {
    const base =
      suiteTab === "ALL"
        ? ZOHO_41_APPS
        : suiteTab === "OPERATIONS"
        ? ERP_CORE_SUITE_APPS
        : getAppsForSuite(suiteTab);
    const q = search.trim().toLowerCase();
    return base.filter((app) => {
      if (app.requiredPermission && !hasPermission(user.role, app.requiredPermission)) {
        return false;
      }
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.zohoEquivalent.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        (app.badge ?? "").toLowerCase().includes(q)
      );
    });
  }, [suiteTab, search, user.role]);

  if (!suiteLauncherOpen) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={() => setSuiteLauncherOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="App Suite Launcher"
    >
      <div
        className="flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary dark:bg-primary/20 dark:text-indigo-300">
              <LayoutGrid className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span>PrimeCore Business Suite Launcher</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Alt+S
                </kbd>
              </div>
              <p className="text-[11px] text-muted-foreground">
                41 unified Finance, Sales, Marketing &amp; Commerce apps connected to one double-entry GL.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                setSuiteLauncherOpen(false);
                setFeaturesTab("F11");
                setFeaturesDrawerOpen(true);
              }}
            >
              <SlidersHorizontal className="mr-1 h-3 w-3" />
              F11 Suite Toggles
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => setSuiteLauncherOpen(false)}
              aria-label="Close App Suite Launcher"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Search & Suite Category Tabs */}
        <div className="shrink-0 space-y-2.5 border-b border-border bg-muted/25 px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search all 41 apps (e.g. CRM, Sign, Checkout, Thrive, Backstage, Campaigns, POS)..."
              aria-label="Search business suite applications"
              className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/25"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear app search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Business Suites">
            {SUITE_DIRECTORIES.map((dir) => {
              const selected = suiteTab === dir.id;
              return (
                <button
                  key={dir.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setSuiteTab(dir.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    selected
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  <span>{dir.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable App Grid */}
        <div className="erp-scroll min-h-0 flex-1 overflow-y-auto p-5">
          {visibleApps.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              No matching apps found for &ldquo;{search}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {visibleApps.map((app) => {
                const Icon = SUITE_ICON_MAP[app.iconKey] ?? LayoutGrid;
                const enabled = isSuiteAppEnabled(featureFlags, app);
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => {
                      setSuiteLauncherOpen(false);
                      setSearch("");
                      router.push(app.href);
                    }}
                    className={cn(
                      "group flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                      enabled
                        ? "border-border bg-card hover:border-primary/50 hover:bg-accent/60"
                        : "border-dashed border-border/70 bg-muted/40 opacity-75 hover:opacity-100"
                    )}
                  >
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground dark:bg-primary/20 dark:text-indigo-300">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">
                          {app.name}
                        </span>
                        <Badge variant={enabled ? "secondary" : "outline"} className="shrink-0 text-[10px]">
                          {enabled ? app.badge ?? "Active" : "Paused"}
                        </Badge>
                      </div>
                      <p className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                        {app.description}
                      </p>
                      <div className="flex items-center justify-between pt-0.5 text-[10px] text-muted-foreground">
                        <span className="truncate font-mono">{app.href}</span>
                        {app.shortcut && (
                          <kbd className="rounded border border-border bg-muted px-1 font-mono text-[9px] text-muted-foreground">
                            {app.shortcut}
                          </kbd>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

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
    suiteLauncherOpen,
    setSuiteLauncherOpen,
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
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const router = useRouter();
  const regimeMeta = TAX_REGIMES[activeTaxRegime];

  useEscapeStack(quickCreateOpen, () => setQuickCreateOpen(false), 55);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
    const syncFullscreen = () => setIsFullscreen(isFullscreenActive());
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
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

  async function handleConfirmLogout() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) {
        throw new Error("Could not sign out cleanly. Please try again.");
      }
      setSignOutConfirmOpen(false);
      router.push("/login");
      router.refresh();
    } catch (err) {
      setSignOutError(err instanceof Error ? err.message : "Failed to sign out");
      setSigningOut(false);
    }
  }

  async function handleToggleFullscreenMode() {
    const result = await toggleCtrlNFullscreenMode();
    setIsFullscreen(result.fullscreen);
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
    <>
    <header className="no-print z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3 sm:px-4">
      {/* Left: Brand, 9-Dot App Suite Launcher, Company & Fiscal Year */}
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

        <Button
          type="button"
          variant={suiteLauncherOpen ? "default" : "ghost"}
          size="icon"
          className="h-7 w-7 shrink-0"
          onClick={() => setSuiteLauncherOpen((prev) => !prev)}
          title="App Suite Launcher — Finance, Sales, Marketing & Commerce (Alt+S)"
          aria-label="Open App Suite Launcher (Alt+S)"
          aria-pressed={suiteLauncherOpen}
        >
          <LayoutGrid className="h-4 w-4" />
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
                className="fixed left-1/2 top-14 z-50 w-[min(92vw,460px)] -translate-x-1/2 rounded-xl border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-xl xl:absolute xl:left-0 xl:top-9 xl:w-[460px] xl:translate-x-0"
              >
                <div className="mb-2 flex items-center justify-between border-b border-border px-1 pb-1.5">
                  <span className="font-semibold text-foreground">Quick Create</span>
                  <span className="text-[10px] text-muted-foreground">Suites + / Tally Shortcuts</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
                        <span className="truncate">{it.label}</span>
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
                        <span className="truncate">{it.label}</span>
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
                      Suites &amp; Growth
                    </div>
                    {[
                      { label: "CRM Lead / Deal", href: "/sales/crm" },
                      { label: "Checkout Link", href: "/finance/checkout" },
                      { label: "Sign Envelope", href: "/finance/sign" },
                      { label: "Campaign", href: "/marketing/campaigns" },
                      { label: "Event / Webinar", href: "/marketing/events" },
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
                        <span className="truncate">{it.label}</span>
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
          title="Calculator Panel (Alt+N, or Ctrl+N in Fullscreen / App Mode)"
          aria-label="Toggle Calculator"
        >
          <Calculator className="h-3.5 w-3.5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleToggleFullscreenMode}
          className={cn(
            "hidden h-7 w-7 sm:inline-flex",
            isFullscreen && "bg-primary/10 text-primary"
          )}
          title={
            isFullscreen
              ? "Exit Fullscreen Tally Mode (releases Ctrl+N lock)"
              : "Enter Fullscreen Tally Mode (locks Ctrl+N to open Calculator instead of a new browser window)"
          }
          aria-label={isFullscreen ? "Exit Fullscreen Mode" : "Enter Fullscreen Ctrl+N Mode"}
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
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
          onClick={() => {
            setSignOutError(null);
            setSignOutConfirmOpen(true);
          }}
          className="h-7 w-7 text-muted-foreground hover:text-destructive"
          title="Sign out"
          aria-label="Sign out"
        >
          <LogOut className="h-3.5 w-3.5" />
        </Button>
      </div>
    </header>
    <AppSuiteLauncherModal />
    <Modal
      open={signOutConfirmOpen}
      onClose={() => {
        if (!signingOut) setSignOutConfirmOpen(false);
      }}
      title="Sign out of PrimeCore ERP?"
      description="Confirm before ending your active workspace session."
      badge={<Badge variant="warning">Confirm Sign Out</Badge>}
      size="sm"
      priority={70}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={signingOut}
            onClick={() => setSignOutConfirmOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={signingOut}
            onClick={handleConfirmLogout}
          >
            <LogOut className="h-3.5 w-3.5" />
            {signingOut ? "Signing out..." : "Sign Out"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3.5">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div className="space-y-1">
            <p className="font-medium text-foreground">
              You are about to sign out as {user.fullName}
            </p>
            <p className="text-xs text-muted-foreground">
              Active company: <strong className="text-foreground">{organization.name}</strong> ({user.email}). Any unsaved vouchers, invoices, or form drafts on this screen will be discarded.
            </p>
          </div>
        </div>
        {signOutError && (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {signOutError}
          </div>
        )}
      </div>
    </Modal>
    </>
  );
}

const SIDEBAR_SUITE_LENSES: Array<{ id: SuiteLensId; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "FINANCE", label: "Finance" },
  { id: "SALES", label: "Sales" },
  { id: "MARKETING", label: "Marketing" },
  { id: "COMMERCE_POS", label: "Commerce" },
  { id: "ERP", label: "ERP" },
];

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
    isSuiteFeatureEnabled,
  } = useErp();
  const [filter, setFilter] = useState("");
  const [activeSuite, setActiveSuite] = useState<SuiteLensId>("ALL");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("primecore_active_suite") as SuiteLensId | null;
      if (saved && SIDEBAR_SUITE_LENSES.some((l) => l.id === saved)) {
        setActiveSuite(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function handleSelectSuite(next: SuiteLensId) {
    setActiveSuite(next);
    try {
      window.localStorage.setItem("primecore_active_suite", next);
    } catch {
      // ignore storage errors
    }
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

  const sections = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map<string, ErpNavItem[]>();
    for (const item of ERP_NAV_ITEMS) {
      if (item.requiredPermission && !hasPermission(user.role, item.requiredPermission)) {
        continue;
      }
      if (!isSuiteFeatureEnabled(item.suiteFlagKey) || !isSuiteFeatureEnabled(item.featureFlagKey)) {
        continue;
      }
      if (!q && activeSuite !== "ALL" && !item.suiteLenses.includes(activeSuite)) {
        continue;
      }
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
  }, [filter, activeSuite, user.role, isSuiteFeatureEnabled]);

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
        {/* Suite Lens Pill Bar */}
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label="Filter Sidebar by Business Suite"
        >
          {SIDEBAR_SUITE_LENSES.map((lens) => {
            const active = activeSuite === lens.id;
            return (
              <button
                key={lens.id}
                type="button"
                onClick={() => handleSelectSuite(lens.id)}
                aria-pressed={active}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                {lens.label}
              </button>
            );
          })}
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
