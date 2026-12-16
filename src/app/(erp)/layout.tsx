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

  const org = await prisma.organization.findUnique({
    where: { id: session.organizationId },
    select: {
      id: true,
      name: true,
      baseCurrencyCode: true,
      activeTaxRegime: true,
    },
  });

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
      }}
      initialUxMode={session.preferredUxMode}
      initialTaxRegime={org.activeTaxRegime}
    >
      <AppShell>{children}</AppShell>
    </ErpProvider>
  );
}
