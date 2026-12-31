import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api/error-handler";
import { enrollPublicAcademyCourse } from "@/lib/suites/sales-suite-service";

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const url = new URL(req.url);
    const verifyCode = url.searchParams.get("verify")?.trim();

    const course = await prisma.academyCourse.findUnique({
      where: { slug },
      include: {
        organization: { select: { id: true, name: true, status: true } },
        _count: { select: { enrollments: true } },
      },
    });
    if (!course || !course.isPublished) {
      return NextResponse.json({ error: "Academy course not found or unpublished." }, { status: 404 });
    }

    let verifiedCertificate: {
      certificateCode: string;
      learnerName: string;
      progressPct: number;
      completedAt: string | null;
      enrolledAt: string;
      courseTitle: string;
      organizationName: string;
    } | null = null;

    if (verifyCode) {
      const match = await prisma.courseEnrollment.findFirst({
        where: { courseId: course.id, certificateCode: verifyCode },
        select: {
          certificateCode: true,
          learnerName: true,
          progressPct: true,
          completedAt: true,
          createdAt: true,
        },
      });
      if (match) {
        verifiedCertificate = {
          certificateCode: match.certificateCode,
          learnerName: match.learnerName,
          progressPct: match.progressPct,
          completedAt: match.completedAt ? match.completedAt.toISOString() : null,
          enrolledAt: match.createdAt.toISOString(),
          courseTitle: course.title,
          organizationName: course.organization.name,
        };
      }
    }

    return NextResponse.json({
      course: {
        id: course.id,
        slug: course.slug,
        title: course.title,
        description: course.description,
        price: course.price.toString(),
        currencyCode: course.currencyCode,
        taxRatePct: course.taxRatePct.toString(),
        hsnSacCode: course.hsnSacCode,
        curriculum: Array.isArray(course.curriculumJson) ? course.curriculumJson : [],
        enrollmentCount: course._count.enrollments,
        organizationName: course.organization.name,
        organizationStatus: course.organization.status,
        isLocked: course.organization.status !== "ACTIVE",
      },
      verifiedCertificate,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load public academy course", 500);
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
        learnerName: z.string().min(2, "Please enter your full name"),
        learnerEmail: z.string().email("Please enter a valid email address"),
      })
      .parse(body);

    const result = await enrollPublicAcademyCourse({
      slug,
      learnerName: input.learnerName,
      learnerEmail: input.learnerEmail,
    });

    return NextResponse.json(
      {
        enrollment: {
          id: result.enrollment.id,
          learnerName: result.enrollment.learnerName,
          certificateCode: result.enrollment.certificateCode,
          progressPct: result.enrollment.progressPct,
          verifyUrl: `/p/course/${encodeURIComponent(slug)}?verify=${encodeURIComponent(result.enrollment.certificateCode)}`,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "Failed to enroll in course", 400);
  }
}
