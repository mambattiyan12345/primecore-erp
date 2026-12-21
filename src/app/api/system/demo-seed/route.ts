import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { seedDemoOrganization } from "@/lib/erp/demo-seed";

export async function POST() {
  if (env.ALLOW_PUBLIC_DEMO_SEED === "false") {
    return NextResponse.json(
      { error: "Public demo seeding is disabled in this environment." },
      { status: 403 }
    );
  }

  try {
    // Non-destructive idempotent guard: if demo org & data already exist, return without mutating live records
    const existingOrg = await prisma.organization.findUnique({
      where: { id: "primecore-demo-org" },
      select: { id: true, name: true },
    });
    if (existingOrg) {
      const [existingAdmin, voucherCount] = await Promise.all([
        prisma.user.findUnique({
          where: { email: "admin@primecore.local" },
          select: { id: true, isActive: true },
        }),
        prisma.voucher.count({ where: { organizationId: existingOrg.id } }),
      ]);
      if (existingAdmin?.isActive && voucherCount > 0) {
        return NextResponse.json({
          ok: true,
          orgId: existingOrg.id,
          alreadySeeded: true,
          demoCredentials: {
            email: "admin@primecore.local",
            password: "Admin@1234",
          },
        });
      }
    }

    const result = await seedDemoOrganization(prisma);
    return NextResponse.json({
      ok: true,
      ...result,
      demoCredentials: {
        email: "admin@primecore.local",
        password: "Admin@1234",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to seed demo company" },
      { status: 500 }
    );
  }
}
