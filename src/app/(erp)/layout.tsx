import React from "react";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { ErpProvider } from "@/components/layout/ErpContext";
import { AppShell } from "@/components/layout/AppShell";

export const dynamic = "force-dynamic";

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionUser();
  if (!session) {
    redirect("/login");
  }

  const [org, fiscalYears] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: session.organizationId },
      select: {
        id: true,
        name: true,
        baseCurrencyCode: true,
        activeTaxRegime: true,
        status: true,
        featureFlagsJson: true,
        uiConfigJson: true,
      },
    }),
    prisma.fiscalYear.findMany({
      where: { organizationId: session.organizationId },
      select: { id: true, code: true, isClosed: true, startDate: true, endDate: true },
      orderBy: { startDate: "desc" },
    }),
  ]);

  if (!org) {
    redirect("/login");
  }

  return (
    <ErpProvider
      initialUser={{
        id: session.userId,
        email: session.email,
        fullName: session.fullName,
        role: session.role,
      }}
      initialOrganization={{
        id: org.id,
        name: org.name,
        baseCurrencyCode: org.baseCurrencyCode,
        status: org.status,
      }}
      initialFiscalYears={fiscalYears.map((fy) => ({
        id: fy.id,
        code: fy.code,
        isClosed: fy.isClosed,
        startDate: fy.startDate.toISOString().slice(0, 10),
        endDate: fy.endDate.toISOString().slice(0, 10),
      }))}
      initialUxMode={session.preferredUxMode}
      initialTaxRegime={org.activeTaxRegime}
      initialFeatureFlags={
        org.featureFlagsJson && typeof org.featureFlagsJson === "object" && !Array.isArray(org.featureFlagsJson)
          ? (org.featureFlagsJson as Record<string, unknown>)
          : {}
      }
      initialUiConfig={
        org.uiConfigJson && typeof org.uiConfigJson === "object" && !Array.isArray(org.uiConfigJson)
          ? (org.uiConfigJson as Record<string, unknown>)
          : {}
      }
    >
      <AppShell>{children}</AppShell>
    </ErpProvider>
  );
}
