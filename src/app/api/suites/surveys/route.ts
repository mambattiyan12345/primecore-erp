import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  buildSurveySubmissionsSafeCsv,
  computeSurveyAnalytics,
  createSurvey,
  type SurveyQuestionDef,
} from "@/lib/suites/marketing-suite-service";

export async function GET(req: Request) {
  try {
    const session = await requireSession("marketing:read", { readOnly: true });
    const url = new URL(req.url);
    const format = url.searchParams.get("format");
    const surveyId = url.searchParams.get("surveyId");

    if (format === "csv" && surveyId) {
      const survey = await prisma.formSurvey.findFirst({
        where: { id: surveyId, organizationId: session.organizationId, kind: "SURVEY" },
        include: {
          submissions: { orderBy: { createdAt: "desc" }, take: 2000 },
        },
      });
      if (!survey) {
        throw new TenantOwnershipError("Survey does not belong to this organization.");
      }
      const questions = Array.isArray(survey.fieldsJson)
        ? (survey.fieldsJson as unknown as SurveyQuestionDef[])
        : [];
      const csv = buildSurveySubmissionsSafeCsv({
        questions,
        submissions: survey.submissions,
      });
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="survey-${survey.slug}.csv"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const [surveys, submissions] = await Promise.all([
      prisma.formSurvey.findMany({
        where: { organizationId: session.organizationId, kind: "SURVEY" },
        include: { _count: { select: { submissions: true } } },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
      prisma.formSubmission.findMany({
        where: {
          organizationId: session.organizationId,
          form: { kind: "SURVEY" },
          ...(surveyId ? { formId: surveyId } : {}),
        },
        include: { form: { select: { id: true, slug: true, title: true } } },
        orderBy: { createdAt: "desc" },
        take: 500,
      }),
    ]);

    const overallAnalytics = computeSurveyAnalytics(submissions);
    const analyticsBySurvey: Record<string, ReturnType<typeof computeSurveyAnalytics>> = {};
    for (const survey of surveys) {
      analyticsBySurvey[survey.id] = computeSurveyAnalytics(
        submissions.filter((s) => s.formId === survey.id)
      );
    }

    return NextResponse.json({
      surveys,
      submissions,
      overallAnalytics,
      analyticsBySurvey,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load Surveys workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();

    const input = z
      .object({
        title: z.string().min(2).max(160),
        slug: z.string().max(80).optional(),
        description: z.string().max(1000).nullable().optional(),
        requireConsent: z.boolean().default(false),
        consentPurposeText: z.string().max(600).optional(),
        thankYouMessage: z.string().max(400).optional(),
        isPublished: z.boolean().default(true),
        questions: z
          .array(
            z.object({
              id: z.string().min(1),
              name: z.string().min(1).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
              label: z.string().min(2).max(240),
              type: z.enum(["NPS", "CSAT", "SINGLE_CHOICE", "MULTI_CHOICE", "TEXT"]),
              required: z.boolean().default(false),
              options: z.array(z.string().min(1)).optional(),
              skipLogic: z
                .object({
                  dependsOnQuestionId: z.string().min(1),
                  equalsValue: z.string(),
                })
                .nullable()
                .optional(),
            })
          )
          .min(1),
      })
      .parse(body);

    const survey = await createSurvey({
      organizationId: session.organizationId,
      title: input.title,
      slug: input.slug,
      description: input.description ?? null,
      questions: input.questions,
      requireConsent: input.requireConsent,
      consentPurposeText: input.consentPurposeText,
      thankYouMessage: input.thankYouMessage,
      isPublished: input.isPublished,
      actorId: session.userId,
    });

    return NextResponse.json(
      { survey, publicUrl: `/p/survey/${survey.slug}` },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to create survey", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("marketing:write");
    const body = await req.json();
    const input = z
      .object({
        surveyId: z.string().min(1),
        isPublished: z.boolean(),
      })
      .parse(body);

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.formSurvey.findFirst({
        where: { id: input.surveyId, organizationId: session.organizationId, kind: "SURVEY" },
      });
      if (!existing) {
        throw new TenantOwnershipError("Survey does not belong to this organization.");
      }
      const saved = await tx.formSurvey.update({
        where: { id: existing.id },
        data: { isPublished: input.isPublished },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "FormSurvey",
          entityId: existing.id,
          action: "UPDATE",
          previousJson: { isPublished: existing.isPublished },
          nextJson: { isPublished: saved.isPublished },
          reason: `${saved.isPublished ? "Published" : "Paused"} survey "${existing.title}"`,
          actorId: session.userId,
        },
        tx
      );
      return saved;
    });

    return NextResponse.json({ survey: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update survey", 400);
  }
}
