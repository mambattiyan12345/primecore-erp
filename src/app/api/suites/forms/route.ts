import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  buildFormSubmissionsSafeCsv,
  createFormDefinition,
  DEFAULT_DPDP_CONSENT_TEXT,
  pushFormSubmissionToCrmLead,
  type FormFieldSpec,
} from "@/lib/suites/sales-suite-service";

const formFieldZodSchema = z.object({
  id: z.string().min(1),
  name: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, "Field name must be alphanumeric/underscore"),
  label: z.string().min(1).max(120),
  type: z.enum(["TEXT", "EMAIL", "PHONE", "TEXTAREA", "NUMBER", "SELECT", "CHECKBOX", "DATE"]),
  required: z.boolean().default(false),
  placeholder: z.string().max(160).optional(),
  options: z.array(z.string().min(1)).optional(),
});

const formSettingsZodSchema = z.object({
  requireConsent: z.boolean().default(true),
  consentPurposeText: z.string().min(10).max(1200).default(DEFAULT_DPDP_CONSENT_TEXT),
  submitButtonLabel: z.string().min(1).max(60).default("Submit Form"),
  thankYouMessage: z.string().min(1).max(500).default("Thank you! Your response has been recorded."),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession("crm:read", { readOnly: true });
    const url = new URL(req.url);
    const format = url.searchParams.get("format");
    const formId = url.searchParams.get("formId");

    if (format === "csv" && formId) {
      const form = await prisma.formSurvey.findFirst({
        where: { id: formId, organizationId: session.organizationId, kind: "FORM" },
      });
      if (!form) {
        throw new TenantOwnershipError("Form does not belong to the active organization.");
      }
      const submissions = await prisma.formSubmission.findMany({
        where: { organizationId: session.organizationId, formId: form.id },
        orderBy: { createdAt: "desc" },
        take: 2000,
      });
      const fields = Array.isArray(form.fieldsJson)
        ? (form.fieldsJson as unknown as FormFieldSpec[])
        : [];
      const csv = buildFormSubmissionsSafeCsv({ fields, submissions });
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="form-${form.slug}-submissions.csv"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const [forms, submissions] = await Promise.all([
      prisma.formSurvey.findMany({
        where: { organizationId: session.organizationId, kind: "FORM" },
        include: { _count: { select: { submissions: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.formSubmission.findMany({
        where: {
          organizationId: session.organizationId,
          form: { kind: "FORM" },
          ...(formId ? { formId } : {}),
        },
        include: {
          form: { select: { id: true, slug: true, title: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
    ]);

    return NextResponse.json({ forms, submissions });
  } catch (error) {
    return handleApiError(error, "Failed to load Forms workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "FORM") {
      const input = z
        .object({
          title: z.string().min(2),
          slug: z.string().optional(),
          description: z.string().nullable().optional(),
          fields: z.array(formFieldZodSchema).min(1),
          settings: formSettingsZodSchema.partial().optional(),
          isPublished: z.boolean().optional(),
        })
        .parse(body);

      const form = await createFormDefinition({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(
        { form, publicUrl: `/p/form/${form.slug}` },
        { status: 201 }
      );
    }

    if (body.kind === "PUSH_TO_LEAD") {
      const input = z
        .object({
          submissionId: z.string().min(1),
          estimatedValue: z.string().optional(),
          ownerName: z.string().nullable().optional(),
        })
        .parse(body);
      const result = await pushFormSubmissionToCrmLead({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported Forms action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Forms operation failed", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const input = z
      .object({
        formId: z.string().min(1),
        title: z.string().min(2).optional(),
        description: z.string().nullable().optional(),
        fields: z.array(formFieldZodSchema).min(1).optional(),
        settings: formSettingsZodSchema.partial().optional(),
        isPublished: z.boolean().optional(),
      })
      .parse(await req.json());

    const existing = await prisma.formSurvey.findFirst({
      where: { id: input.formId, organizationId: session.organizationId, kind: "FORM" },
    });
    if (!existing) {
      throw new TenantOwnershipError("Form does not belong to the active organization.");
    }

    if (input.fields !== undefined) {
      const seen = new Set<string>();
      for (const f of input.fields) {
        const key = f.name.trim().toLowerCase();
        if (seen.has(key)) {
          return NextResponse.json(
            { error: `Duplicate form field name "${f.name}".` },
            { status: 400 }
          );
        }
        seen.add(key);
      }
    }

    const prevSettings =
      existing.settingsJson &&
      typeof existing.settingsJson === "object" &&
      !Array.isArray(existing.settingsJson)
        ? (existing.settingsJson as Record<string, unknown>)
        : {};

    const form = await prisma.$transaction(async (tx) => {
      const updated = await tx.formSurvey.update({
        where: { id: existing.id },
        data: {
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.fields !== undefined
            ? { fieldsJson: input.fields as unknown as Prisma.InputJsonValue }
            : {}),
          ...(input.settings !== undefined
            ? {
                settingsJson: {
                  ...prevSettings,
                  ...input.settings,
                } as Prisma.InputJsonValue,
              }
            : {}),
          ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
        },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "FormSurvey",
          entityId: updated.id,
          action: "UPDATE",
          nextJson: { title: updated.title, isPublished: updated.isPublished },
          reason: `Updated intake form "${updated.title}"`,
          actorId: session.userId,
        },
        tx
      );
      return updated;
    });

    return NextResponse.json({ form });
  } catch (error) {
    return handleApiError(error, "Failed to update form", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const id = new URL(req.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id query parameter is required." }, { status: 400 });
    }
    const existing = await prisma.formSurvey.findFirst({
      where: { id, organizationId: session.organizationId, kind: "FORM" },
      include: { _count: { select: { submissions: true } } },
    });
    if (!existing) {
      throw new TenantOwnershipError("Form does not belong to the active organization.");
    }
    if (existing._count.submissions > 0) {
      return NextResponse.json(
        { error: "Forms with recorded submissions cannot be deleted; unpublish instead." },
        { status: 409 }
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.formSurvey.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "FormSurvey",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: { slug: existing.slug, title: existing.title },
          reason: `Deleted intake form "${existing.title}"`,
          actorId: session.userId,
        },
        tx
      );
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete form", 400);
  }
}
