import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import { DEFAULT_DPDP_CONSENT_TEXT } from "@/lib/suites/sales-suite-service";
import { submitPublicSurvey } from "@/lib/suites/marketing-suite-service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const survey = await prisma.formSurvey.findUnique({
      where: { slug },
      include: { organization: { select: { id: true, name: true, status: true } } },
    });

    if (!survey || survey.kind !== "SURVEY" || !survey.isPublished) {
      return NextResponse.json({ error: "Survey not found or unpublished." }, { status: 404 });
    }

    const settings =
      survey.settingsJson && typeof survey.settingsJson === "object" && !Array.isArray(survey.settingsJson)
        ? (survey.settingsJson as Record<string, unknown>)
        : {};

    return NextResponse.json({
      survey: {
        id: survey.id,
        slug: survey.slug,
        title: survey.title,
        description: survey.description,
        questions: Array.isArray(survey.fieldsJson) ? survey.fieldsJson : [],
        requireConsent: Boolean(settings.requireConsent),
        consentPurposeText:
          typeof settings.consentPurposeText === "string"
            ? settings.consentPurposeText
            : DEFAULT_DPDP_CONSENT_TEXT,
        organizationName: survey.organization.name,
        organizationStatus: survey.organization.status,
        isLocked: survey.organization.status !== "ACTIVE",
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public survey", 500);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const body = await req.json();

    // Anti-spam honeypot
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
          z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()])
        ),
        consentGiven: z.boolean().default(false),
      })
      .parse(body);

    const result = await submitPublicSurvey({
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
          npsScore: result.submission.npsScore,
          consentGiven: result.submission.consentGiven,
          createdAt: result.submission.createdAt.toISOString(),
        },
        thankYouMessage: result.thankYouMessage,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to submit survey response", 400);
  }
}
