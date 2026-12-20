"use client";

import React from "react";
import Link from "next/link";
import { KeyRound, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PrimeBotWorkspace } from "@/components/bot/PrimeBotWorkspace";

export default function PrimeBotAssistantPage() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="PrimeBot AI ERP Command Center"
        description="Autonomous ERP assistant, universal multi-company data ingestion, CFO health analytics, and multi-format report exports across all 14 PrimeCore modules."
        actions={
          <Link
            href="/settings/customization"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
          >
            <KeyRound className="h-3.5 w-3.5 text-primary" />
            <span>MCP &amp; Python SDK Tokens</span>
          </Link>
        }
        badge={
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary dark:text-indigo-300">
            <Sparkles className="h-3 w-3" />
            Alt+A Quick Drawer
          </span>
        }
      />

      <PrimeBotWorkspace mode="page" />
    </div>
  );
}
