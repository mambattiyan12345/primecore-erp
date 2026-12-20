import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { ErpAgent } from "@/lib/bot/agent";
import { loadUserCompanyContext } from "@/lib/bot/company-guard";
import { validateAttachmentSize } from "@/lib/bot/ingestion";
import { MAX_ATTACHMENT_BYTES, type BotExecutionContext } from "@/lib/bot/types";

const attachmentSchema = z.object({
  name: z.string().min(1).max(180),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().min(0).max(MAX_ATTACHMENT_BYTES),
  textContent: z.string().optional(),
  base64Data: z.string().optional(),
});

const chatRequestSchema = z.object({
  sessionId: z.string().nullable().optional(),
  prompt: z.string().min(1).max(20_000),
  contextRoute: z.string().max(200).optional(),
  fiscalYearCode: z.string().max(40).optional(),
  confirmedCompanyId: z.string().optional(),
  attachments: z.array(attachmentSchema).max(3).optional(),
  structuredToolSubmission: z
    .object({
      toolName: z.string().min(1),
      args: z.record(z.unknown()),
    })
    .optional(),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = await req.json();
    const input = chatRequestSchema.parse(body);

    if (input.attachments) {
      for (const att of input.attachments) {
        validateAttachmentSize(att);
      }
    }

    // Optional per-session BYOK Gemini API key from request header ONLY (never persisted or logged)
    const headerGeminiKey = req.headers.get("x-primecore-gemini-key")?.trim() || null;

    const [{ activeCompany, companies }, latestFy] = await Promise.all([
      loadUserCompanyContext(session.userId, session.organizationId),
      prisma.fiscalYear.findFirst({
        where: { organizationId: session.organizationId },
        orderBy: { startDate: "desc" },
        select: { code: true },
      }),
    ]);

    const ctx: BotExecutionContext = {
      session,
      organization: activeCompany,
      companies,
      fiscalYearCode: input.fiscalYearCode ?? latestFy?.code,
      contextRoute: input.contextRoute,
      geminiApiKey: headerGeminiKey,
      attachments: input.attachments,
      source: "IN_APP",
    };

    const agent = new ErpAgent({ geminiApiKey: headerGeminiKey });
    const result = await agent.runTurn({
      prompt: input.prompt,
      ctx,
      sessionId: input.sessionId,
      attachments: input.attachments,
      structuredToolSubmission: input.structuredToolSubmission,
      confirmedCompanyId: input.confirmedCompanyId,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.errors[0]?.message ?? "Invalid chat request payload" },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "PrimeBot request failed" },
      { status: 400 }
    );
  }
}
