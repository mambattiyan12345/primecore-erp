import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { seedDemoOrganization } from "@/lib/erp/demo-seed";

export async function POST() {
  try {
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
