"use client";

import React from "react";
import { useErp } from "@/components/layout/ErpContext";
import { ModernSidebar, TopBar } from "@/components/layout/TopBar";
import { PowerCommandBar } from "@/components/layout/PowerCommandBar";
import { TAX_REGIMES } from "@/lib/tax/regimes";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { uxMode, activeTaxRegime } = useErp();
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
                  ? "Modern Mode (Zoho ERP UX)"
                  : "Power Mode (TallyPrime Keyboard UX)"}
              </strong>
            </span>
            <span>
              Active Regime: <strong className="text-foreground">{regimeMeta.label}</strong> | ID:{" "}
              {regimeMeta.taxIdLabel} | Code: {regimeMeta.itemCodeLabel}
            </span>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
