"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useErp } from "@/components/layout/ErpContext";
import { ModernSidebar, TopBar, isNavItemActive } from "@/components/layout/TopBar";
import { PowerCommandBar } from "@/components/layout/PowerCommandBar";
import { PrimeBotDrawer } from "@/components/bot/PrimeBotDrawer";
import { CompanyShutLobby } from "@/components/layout/CompanyShutLobby";
import { DapTourOverlay } from "@/components/suites/DapTourOverlay";
import { GATEWAY_SECTIONS } from "@/lib/erp/report-catalog";
import { cn } from "@/lib/utils";
import { Archive } from "lucide-react";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { uxMode, setAltCOpen, sidebarOpen, organization } = useErp();
  const pathname = usePathname();
  const isCompaniesManager = pathname === "/settings/companies";
  const showShutLobby = organization.status === "SHUT" && !isCompaniesManager;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <TopBar />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ModernSidebar mobileOnly={uxMode === "POWER"} />

        <main
          className={cn(
            "erp-scroll min-w-0 flex-1 overflow-y-auto",
            uxMode === "POWER" ? "p-3.5 pb-12 md:p-5 md:pb-12" : "p-4 md:p-6"
          )}
        >
          <div className="mx-auto w-full max-w-[1440px]">
            {organization.status === "ARCHIVED" && (
              <div
                role="status"
                className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/60 px-3.5 py-2 text-xs text-foreground"
              >
                <div className="flex items-center gap-2">
                  <Archive className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>
                    <strong>Read-Only Statutory Vault:</strong> &ldquo;{organization.name}&rdquo; is archived. Financial reports, audit logs, and backups remain accessible; all write operations are locked (423).
                  </span>
                </div>
                <Link
                  href="/settings/companies"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  Manage / Restore →
                </Link>
              </div>
            )}
            {showShutLobby ? <CompanyShutLobby /> : children}
          </div>
        </main>

        {/* Right-Hand Gateway Panel in Power Mode (Unified Design Dialect, Independent Scroll) */}
        {uxMode === "POWER" && sidebarOpen && (
          <aside className="no-print hidden h-full w-60 shrink-0 flex-col border-l border-border bg-sidebar lg:flex">
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground">
                Gateway Menu
              </span>
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                Power
              </kbd>
            </div>
            <div className="erp-scroll flex-1 space-y-3.5 overflow-y-auto p-2.5 text-xs">
              {GATEWAY_SECTIONS.map((sec) => (
                <div key={sec.heading} className="space-y-0.5">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {sec.heading}
                  </div>
                  {sec.items.map((item) =>
                    "action" in item ? (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => setAltCOpen(true)}
                        className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <span className="truncate font-medium">{item.label}</span>
                        <kbd className="ml-2 shrink-0 rounded border border-border bg-muted px-1 py-0.5 font-mono text-[9px] text-primary dark:text-indigo-300">
                          {item.keyHint}
                        </kbd>
                      </button>
                    ) : (
                      <Link
                        key={item.label}
                        href={item.href}
                        className={cn(
                          "flex items-center justify-between rounded-md px-2.5 py-1.5 transition-colors",
                          isNavItemActive(pathname, item.href)
                            ? "bg-primary/10 font-medium text-primary dark:bg-primary/15 dark:text-indigo-300"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground"
                        )}
                      >
                        <span className="truncate">{item.label}</span>
                        <kbd className="ml-2 shrink-0 rounded border border-border bg-muted px-1 py-0.5 font-mono text-[9px] text-muted-foreground">
                          {item.keyHint}
                        </kbd>
                      </Link>
                    )
                  )}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Persistent Slide-Over PrimeBot AI Copilot Drawer (Alt+A) */}
      <PrimeBotDrawer />

      {/* Live DAP Interactive Product Tour Walkthrough Overlay */}
      <DapTourOverlay />

      {/* Modals + Unobtrusive Bottom Keyboard Status Bar in Power Mode */}
      <PowerCommandBar />
    </div>
  );
}
