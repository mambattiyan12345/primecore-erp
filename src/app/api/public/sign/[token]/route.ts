import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import {
  actOnPublicSignEnvelope,
  ELECTRONIC_SIGNATURE_DISCLOSURE,
  isRecipientTurnReady,
  maskEmailForPublic,
} from "@/lib/suites/finance-commerce-service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const recipient = await prisma.signRecipient.findUnique({
      where: { token },
      include: {
        envelope: {
          include: {
            organization: { select: { id: true, name: true, status: true } },
            documentFile: { select: { id: true, fileName: true, mimeType: true } },
            recipients: { orderBy: { routingOrder: "asc" } },
          },
        },
      },
    });

    if (!recipient) {
      return NextResponse.json({ error: "Invalid or expired signature link." }, { status: 404 });
    }

    const env = recipient.envelope;
    const fields =
      env.fieldsJson && typeof env.fieldsJson === "object" && !Array.isArray(env.fieldsJson)
        ? (env.fieldsJson as Record<string, unknown>)
        : {};
    const turnReady = isRecipientTurnReady(env.signingOrder, recipient, env.recipients);

    return NextResponse.json({
      envelope: {
        id: env.id,
        envelopeNumber: env.envelopeNumber,
        title: env.title,
        status: env.status,
        signingOrder: env.signingOrder,
        documentSha256: env.documentSha256,
        documentSummary: typeof fields.documentSummary === "string" ? fields.documentSummary : "",
        documentFileName: env.documentFile?.fileName ?? null,
        sourceEntityType: env.sourceEntityType,
        expiresAt: env.expiresAt,
        completedAt: env.completedAt,
        organizationName: env.organization.name,
        organizationStatus: env.organization.status,
        isLocked: env.organization.status !== "ACTIVE",
        disclosure: ELECTRONIC_SIGNATURE_DISCLOSURE,
        auditTrail: Array.isArray(env.auditTrailJson) ? env.auditTrailJson : [],
      },
      recipient: {
        id: recipient.id,
        name: recipient.name,
        emailMasked: maskEmailForPublic(recipient.email),
        role: recipient.role,
        routingOrder: recipient.routingOrder,
        status: recipient.status,
        signedAt: recipient.signedAt,
        turnReady,
      },
      participants: env.recipients.map((r) => ({
        name: r.name,
        emailMasked: maskEmailForPublic(r.email),
        role: r.role,
        routingOrder: r.routingOrder,
        status: r.status,
        signedAt: r.signedAt,
        isSelf: r.id === recipient.id,
      })),
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public sign envelope", 500);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const body = await req.json();

    const schema = z.object({
      action: z.enum(["VIEWED", "SIGNED", "DECLINED"]),
      signatureText: z.string().optional(),
      signatureStyle: z.enum(["SERIF", "SCRIPT", "MONO"]).default("SERIF"),
      consentAccepted: z.boolean().optional(),
      declineReason: z.string().optional(),
    });
    const input = schema.parse(body);

    const forwardedFor = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null;
    const signerIp = forwardedFor ? forwardedFor.split(",")[0].trim() : null;

    const result = await actOnPublicSignEnvelope({
      token,
      action: input.action,
      signatureText: input.signatureText,
      signatureStyle: input.signatureStyle,
      consentAccepted: input.consentAccepted,
      declineReason: input.declineReason,
      signerIp,
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error, "Electronic signature action failed", 400);
  }
}
