"use client";

import React from "react";
import Link from "next/link";
import { useErp } from "@/components/layout/ErpContext";
import { ModernSidebar, TopBar } from "@/components/layout/TopBar";
import { PowerCommandBar } from "@/components/layout/PowerCommandBar";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { GATEWAY_SECTIONS } from "@/lib/erp/report-catalog";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { uxMode, activeTaxRegime, setAltCOpen } = useErp();
  const regimeMeta = TAX_REGIMES[activeTaxRegime];

  return (
    <div className="flex min-h-screen flex-col">
      <TopBar />
      <PowerCommandBar />
      <div className="flex flex-1">
        {uxMode === "MODERN" && <ModernSidebar />}
        <main className="flex-1 overflow-x-auto p-4 md:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card/60 px-3 py-1.5 text-xs text-muted-foreground">
            <span>
              Mode:{" "}
              <strong className="text-foreground">
                {uxMode === "MODERN"
                  ? "Modern Mode (SaaS UX)"
                  : "Power Mode (Keyboard-First UX)"}
              </strong>
            </span>
            <span>
              Active Regime: <strong className="text-foreground">{regimeMeta.label}</strong> | ID:{" "}
              {regimeMeta.taxIdLabel} | Code: {regimeMeta.itemCodeLabel}
            </span>
          </div>
          {children}
        </main>

        {/* Right-Hand Gateway Menu Panel in Power Mode */}
        {uxMode === "POWER" && (
          <aside className="no-print hidden w-60 shrink-0 border-l bg-card lg:block">
            <div className="bg-[#0b4f6c] px-3 py-2 text-center text-xs font-bold tracking-wide text-white">
              Gateway Menu
            </div>
            <div className="space-y-3 p-3 text-xs">
              {GATEWAY_SECTIONS.map((sec) => (
                <div key={sec.heading} className="space-y-1">
                  <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    {sec.heading}
                  </div>
                  {sec.items.map((item) =>
                    "action" in item ? (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => setAltCOpen(true)}
                        className="flex w-full items-center justify-between rounded px-2.5 py-1 text-left font-medium hover:bg-amber-400/20"
                      >
                        <span>{item.label}</span>
                        <span className="font-mono text-[10px] text-primary">{item.keyHint}</span>
                      </button>
                    ) : (
                      <Link
                        key={item.label}
                        href={item.href}
                        className="flex items-center justify-between rounded px-2.5 py-1 font-medium hover:bg-amber-400/20"
                      >
                        <span>{item.label}</span>
                        <span className="font-mono text-[10px] text-primary">{item.keyHint}</span>
                      </Link>
                    )
                  )}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
