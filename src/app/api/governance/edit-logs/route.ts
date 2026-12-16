import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";

export async function GET(req: Request) {
  try {
    const session = await requireSession("audit:read");
    const { searchParams } = new URL(req.url);
    const entityType = searchParams.get("entityType");

    const logs = await prisma.editLog.findMany({
      where: {
        organizationId: session.organizationId,
        ...(entityType ? { entityType } : {}),
      },
      include: {
        actor: { select: { fullName: true, email: true, role: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 150,
    });

    return NextResponse.json({ logs });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load MCA edit log" }, { status: 500 });
  }
}
