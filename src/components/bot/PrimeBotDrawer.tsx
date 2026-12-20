"use client";

import React from "react";
import { Sparkles, X } from "lucide-react";
import { useErp } from "@/components/layout/ErpContext";
import { Button } from "@/components/ui/button";
import { PrimeBotWorkspace } from "@/components/bot/PrimeBotWorkspace";
import { cn } from "@/lib/utils";

/**
 * Persistent route-aware Slide-Over Copilot Drawer triggered via TopBar PrimeBot button
 * or Alt+A shortcut. Leaves Power Mode's bottom function bar unobstructed.
 */
export function PrimeBotDrawer() {
  const { botDrawerOpen, setBotDrawerOpen, uxMode } = useErp();

  if (!botDrawerOpen) return null;

  return (
    <div
      className={cn(
        "no-print fixed inset-x-0 top-12 z-40 flex justify-end bg-black/35 backdrop-blur-[1px]",
        uxMode === "POWER" ? "bottom-8" : "bottom-0"
      )}
      onClick={() => setBotDrawerOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="PrimeBot AI Copilot Drawer"
    >
      <aside
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-popover text-popover-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border bg-card px-4">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-foreground">
              PrimeBot AI Copilot
            </span>
            <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              Alt+A
            </kbd>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setBotDrawerOpen(false)}
            aria-label="Close PrimeBot drawer"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <PrimeBotWorkspace mode="drawer" onCloseDrawer={() => setBotDrawerOpen(false)} />
        </div>
      </aside>
    </div>
  );
}
