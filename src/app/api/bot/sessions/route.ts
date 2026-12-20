import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";

const createSessionSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  contextRoute: z.string().max(200).optional(),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const sessionId = searchParams.get("sessionId");

    if (sessionId) {
      const botSession = await prisma.botSession.findFirst({
        where: {
          id: sessionId,
          organizationId: session.organizationId,
          userId: session.userId,
        },
        include: {
          messages: { orderBy: { createdAt: "asc" }, take: 80 },
          pendingActions: { orderBy: { createdAt: "desc" }, take: 20 },
        },
      });
      if (!botSession) {
        return NextResponse.json({ error: "Bot session not found" }, { status: 404 });
      }
      return NextResponse.json({ session: botSession });
    }

    const sessions = await prisma.botSession.findMany({
      where: {
        organizationId: session.organizationId,
        userId: session.userId,
      },
      orderBy: { updatedAt: "desc" },
      take: 30,
      select: {
        id: true,
        title: true,
        mode: true,
        contextRoute: true,
        totalTokens: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { messages: true, pendingActions: true } },
      },
    });

    return NextResponse.json({ sessions });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load PrimeBot sessions" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = await req.json().catch(() => ({}));
    const input = createSessionSchema.parse(body);

    const created = await prisma.botSession.create({
      data: {
        organizationId: session.organizationId,
        userId: session.userId,
        title: input.title ?? "New PrimeBot Session",
        contextRoute: input.contextRoute ?? null,
      },
    });
    return NextResponse.json({ session: created }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create session" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const sessionId = searchParams.get("sessionId");
    if (!sessionId) {
      return NextResponse.json({ error: "sessionId query parameter is required" }, { status: 400 });
    }

    const deleted = await prisma.botSession.deleteMany({
      where: {
        id: sessionId,
        organizationId: session.organizationId,
        userId: session.userId,
      },
    });

    if (deleted.count === 0) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to delete session" }, { status: 500 });
  }
}
