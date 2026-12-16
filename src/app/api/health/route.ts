import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      status: "ok",
      service: "primecore-erp",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        status: "degraded",
        service: "primecore-erp",
        database: "unreachable",
        error: error instanceof Error ? error.message : "Unknown DB error",
      },
      { status: 503 }
    );
  }
}
