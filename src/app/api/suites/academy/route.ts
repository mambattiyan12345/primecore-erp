import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  billCourseEnrollment,
  createAcademyCourse,
  parseSafeDecimal,
  updateCourseEnrollmentProgress,
} from "@/lib/suites/sales-suite-service";

const lessonSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(160),
  type: z.enum(["VIDEO", "READING", "QUIZ"]).default("VIDEO"),
  durationMinutes: z.coerce.number().int().min(1).max(600).default(15),
  quizQuestionCount: z.coerce.number().int().min(0).max(200).optional(),
});

const moduleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(160),
  lessons: z.array(lessonSchema),
});

export async function GET() {
  try {
    const session = await requireSession("crm:read", { readOnly: true });
    const [courses, enrollments] = await Promise.all([
      prisma.academyCourse.findMany({
        where: { organizationId: session.organizationId },
        include: { _count: { select: { enrollments: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.courseEnrollment.findMany({
        where: { organizationId: session.organizationId },
        include: {
          course: {
            select: {
              id: true,
              slug: true,
              title: true,
              price: true,
              currencyCode: true,
              hsnSacCode: true,
            },
          },
          party: { select: { id: true, code: true, name: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
    ]);

    return NextResponse.json({ courses, enrollments });
  } catch (error) {
    return handleApiError(error, "Failed to load TrainerCentral Academy workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "COURSE") {
      const input = z
        .object({
          title: z.string().min(2),
          slug: z.string().optional(),
          description: z.string().nullable().optional(),
          price: z.string().default("0"),
          currencyCode: z.string().optional(),
          taxRatePct: z.string().default("18"),
          hsnSacCode: z.string().default("999293"),
          curriculum: z.array(moduleSchema).optional(),
          isPublished: z.boolean().optional(),
        })
        .parse(body);

      const course = await createAcademyCourse({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(
        { course, publicUrl: `/p/course/${course.slug}` },
        { status: 201 }
      );
    }

    if (body.kind === "ENROLL") {
      const input = z
        .object({
          courseId: z.string().min(1),
          learnerName: z.string().min(2),
          learnerEmail: z.string().email(),
        })
        .parse(body);
      const email = input.learnerEmail.trim().toLowerCase();
      const enrollment = await prisma.$transaction(async (tx) => {
        const course = await tx.academyCourse.findFirst({
          where: { id: input.courseId, organizationId: session.organizationId },
          select: { id: true, title: true },
        });
        if (!course) {
          throw new TenantOwnershipError("Course does not belong to the active organization.");
        }
        const matchingParty = await tx.party.findFirst({
          where: {
            organizationId: session.organizationId,
            email: { equals: email, mode: "insensitive" },
            partyType: { in: ["CUSTOMER", "BOTH"] },
          },
          select: { id: true },
        });
        const created = await tx.courseEnrollment.create({
          data: {
            organizationId: session.organizationId,
            courseId: course.id,
            learnerName: input.learnerName.trim(),
            learnerEmail: email,
            partyId: matchingParty?.id ?? null,
            progressPct: 0,
            certificateCode: `CERT-${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
          },
          include: { course: true },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "CourseEnrollment",
            entityId: created.id,
            action: "CREATE",
            nextJson: {
              courseTitle: course.title,
              learnerName: created.learnerName,
              certificateCode: created.certificateCode,
            },
            reason: `Enrolled learner ${created.learnerName} in "${course.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ enrollment }, { status: 201 });
    }

    if (body.kind === "BILL_ENROLLMENT") {
      const input = z
        .object({
          enrollmentId: z.string().min(1),
          feeOverride: z.string().optional(),
          exchangeRate: z.string().nullable().optional(),
        })
        .parse(body);
      const result = await billCourseEnrollment({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported Academy action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Academy operation failed", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "COURSE") {
      const input = z
        .object({
          courseId: z.string().min(1),
          title: z.string().min(2).optional(),
          description: z.string().nullable().optional(),
          price: z.string().optional(),
          taxRatePct: z.string().optional(),
          hsnSacCode: z.string().optional(),
          curriculum: z.array(moduleSchema).optional(),
          isPublished: z.boolean().optional(),
        })
        .parse(body);
      const existing = await prisma.academyCourse.findFirst({
        where: { id: input.courseId, organizationId: session.organizationId },
      });
      if (!existing) {
        throw new TenantOwnershipError("Course does not belong to the active organization.");
      }

      let validatedPrice: string | undefined;
      if (input.price !== undefined) {
        const priceDec = parseSafeDecimal(input.price, "Course price");
        if (priceDec.lt(0)) {
          return NextResponse.json({ error: "Course price cannot be negative." }, { status: 400 });
        }
        validatedPrice = toDbDecimal(priceDec);
      }
      let validatedTax: string | undefined;
      if (input.taxRatePct !== undefined) {
        const taxDec = parseSafeDecimal(input.taxRatePct, "Tax rate");
        if (taxDec.lt(0) || taxDec.gt(100)) {
          return NextResponse.json({ error: "Tax rate must be between 0 and 100." }, { status: 400 });
        }
        validatedTax = toDbDecimal(taxDec, 4);
      }

      const course = await prisma.$transaction(async (tx) => {
        const updated = await tx.academyCourse.update({
          where: { id: existing.id },
          data: {
            ...(input.title !== undefined ? { title: input.title.trim() } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(validatedPrice !== undefined ? { price: validatedPrice } : {}),
            ...(validatedTax !== undefined ? { taxRatePct: validatedTax } : {}),
            ...(input.hsnSacCode !== undefined ? { hsnSacCode: input.hsnSacCode.trim() } : {}),
            ...(input.curriculum !== undefined
              ? { curriculumJson: input.curriculum as unknown as Prisma.InputJsonValue }
              : {}),
            ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "AcademyCourse",
            entityId: existing.id,
            action: "UPDATE",
            previousJson: { title: existing.title, price: existing.price.toString(), isPublished: existing.isPublished },
            nextJson: { title: updated.title, price: updated.price.toString(), isPublished: updated.isPublished },
            reason: `Updated Academy Course "${updated.title}"`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ course });
    }

    if (body.kind === "PROGRESS") {
      const input = z
        .object({
          enrollmentId: z.string().min(1),
          progressPct: z.coerce.number().int().min(0).max(100),
        })
        .parse(body);
      const enrollment = await updateCourseEnrollmentProgress({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ enrollment });
    }

    return NextResponse.json({ error: "Unsupported Academy update kind" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Academy update failed", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const id = new URL(req.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id query parameter is required." }, { status: 400 });
    }
    const existing = await prisma.academyCourse.findFirst({
      where: { id, organizationId: session.organizationId },
      include: { _count: { select: { enrollments: true } } },
    });
    if (!existing) {
      throw new TenantOwnershipError("Course does not belong to the active organization.");
    }
    if (existing._count.enrollments > 0) {
      return NextResponse.json(
        { error: "Cannot delete a course with learner enrollments; unpublish instead." },
        { status: 409 }
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.academyCourse.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "AcademyCourse",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: { slug: existing.slug, title: existing.title },
          reason: `Deleted Academy Course "${existing.title}"`,
          actorId: session.userId,
        },
        tx
      );
    });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete academy course", 400);
  }
}
