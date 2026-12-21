import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";

export async function GET() {
  try {
    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ user: null }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        preferredUxMode: true,
        organization: {
          select: {
            id: true,
            name: true,
            baseCurrencyCode: true,
            activeTaxRegime: true,
            defaultUxMode: true,
          },
        },
      },
    });

    if (!user) {
      return NextResponse.json({ user: null }, { status: 401 });
    }

    return NextResponse.json({ user });
  } catch (error) {
    return handleApiError(error, "Failed to resolve active session");
  }
}
