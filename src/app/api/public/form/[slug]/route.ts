import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import {
  DEFAULT_DPDP_CONSENT_TEXT,
  submitPublicForm,
} from "@/lib/suites/sales-suite-service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const form = await prisma.formSurvey.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
      },
    });
    if (!form || form.kind !== "FORM" || !form.isPublished) {
      return NextResponse.json({ error: "Form not found or unpublished." }, { status: 404 });
    }

    const settings =
      form.settingsJson && typeof form.settingsJson === "object" && !Array.isArray(form.settingsJson)
        ? (form.settingsJson as Record<string, unknown>)
        : {};

    return NextResponse.json({
      form: {
        id: form.id,
        slug: form.slug,
        title: form.title,
        description: form.description,
        fields: Array.isArray(form.fieldsJson) ? form.fieldsJson : [],
        requireConsent: settings.requireConsent !== false,
        consentPurposeText:
          typeof settings.consentPurposeText === "string"
            ? settings.consentPurposeText
            : DEFAULT_DPDP_CONSENT_TEXT,
        submitButtonLabel:
          typeof settings.submitButtonLabel === "string"
            ? settings.submitButtonLabel
            : "Submit Form",
        organizationName: form.organization.name,
        organizationStatus: form.organization.status,
        isLocked: form.organization.status !== "ACTIVE",
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public form", 500);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const body = await req.json();

    // Anti-spam honeypot check
    if (
      (typeof body._hp === "string" && body._hp.trim() !== "") ||
      (typeof body.website === "string" && body.website.trim() !== "")
    ) {
      return NextResponse.json({ error: "Spam check rejected." }, { status: 400 });
    }

    const input = z
      .object({
        submitterName: z.string().max(140).nullable().optional(),
        submitterEmail: z.string().email().or(z.literal("")).nullable().optional(),
        answers: z.record(
          z.string(),
          z.union([z.string(), z.number(), z.boolean(), z.null()])
        ),
        consentGiven: z.boolean().default(false),
      })
      .parse(body);

    const result = await submitPublicForm({
      slug,
      submitterName: input.submitterName ?? null,
      submitterEmail: input.submitterEmail || null,
      answers: input.answers,
      consentGiven: input.consentGiven,
    });

    return NextResponse.json(
      {
        submission: {
          id: result.submission.id,
          consentGiven: result.submission.consentGiven,
          createdAt: result.submission.createdAt.toISOString(),
        },
        thankYouMessage: result.thankYouMessage,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to submit form", 400);
  }
}
