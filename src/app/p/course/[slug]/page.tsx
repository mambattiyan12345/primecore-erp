"use client";

import React, { Suspense, use, useCallback, useEffect, useState } from "react";
import Decimal from "decimal.js";
import { useSearchParams } from "next/navigation";
import {
  Award,
  BookOpen,
  CheckCircle2,
  GraduationCap,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Badge, Field, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { QrMatrixSvg } from "@/components/suites/QrMatrixSvg";
import { formatCurrency, formatDateShort, humanizeEnum } from "@/lib/ui/formatters";

interface PublicCourseData {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  price: string;
  currencyCode: string;
  hsnSacCode: string;
  enrollmentCount: number;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
  curriculum: Array<{
    id: string;
    title: string;
    lessons: Array<{ id: string; title: string; type: string; durationMinutes: number }>;
  }>;
}

interface VerifiedCertData {
  certificateCode: string;
  learnerName: string;
  progressPct: number;
  completedAt: string | null;
  enrolledAt: string;
  courseTitle: string;
  organizationName: string;
}

function PublicCoursePortalContent({ slug }: { slug: string }) {
  const searchParams = useSearchParams();
  const verifyCode = searchParams.get("verify");

  const [course, setCourse] = useState<PublicCourseData | null>(null);
  const [verifiedCert, setVerifiedCert] = useState<VerifiedCertData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [learnerName, setLearnerName] = useState("");
  const [learnerEmail, setLearnerEmail] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enrolled, setEnrolled] = useState<{
    learnerName: string;
    certificateCode: string;
    verifyUrl: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = verifyCode ? `?verify=${encodeURIComponent(verifyCode)}` : "";
      const res = await fetch(`/api/public/course/${encodeURIComponent(slug)}${qs}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Course page unavailable.");
        return;
      }
      setCourse(data.course);
      setVerifiedCert(data.verifiedCertificate ?? null);
    } finally {
      setLoading(false);
    }
  }, [slug, verifyCode]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleEnroll(e: React.FormEvent) {
    e.preventDefault();
    if (!course) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/course/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learnerName,
          learnerEmail,
          _hp: honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Failed to complete enrollment.");
        return;
      }
      setEnrolled(data.enrollment);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-2xl">
          <CardHeader className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-7 w-72" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !course) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">Course Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Course not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "https://primecore.erp";

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-12">
      <div className="mx-auto max-w-2xl space-y-5">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Academy Portal · {course.organizationName}
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{course.title}</h1>
        </div>

        {/* Certificate Verification Banner when ?verify=CERT-... is supplied */}
        {verifyCode && (
          <Card className="border-emerald-600/30">
            <CardContent className="flex flex-col items-center gap-4 p-5 sm:flex-row">
              {verifiedCert ? (
                <>
                  <QrMatrixSvg
                    value={`${origin}/p/course/${course.slug}?verify=${encodeURIComponent(verifiedCert.certificateCode)}`}
                    label="Verified certificate QR"
                    className="h-28 w-28"
                  />
                  <div className="space-y-1 text-center sm:text-left">
                    <Badge variant="success" dot>
                      <Award className="mr-1 h-3 w-3" />
                      Authentic Certificate Verified
                    </Badge>
                    <div className="text-base font-semibold text-foreground">
                      {verifiedCert.learnerName}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {verifiedCert.courseTitle} · Progress: {verifiedCert.progressPct}%
                    </div>
                    <div className="font-mono text-xs text-primary">
                      {verifiedCert.certificateCode}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Issued by {verifiedCert.organizationName} ·{" "}
                      {verifiedCert.completedAt
                        ? `Completed ${formatDateShort(verifiedCert.completedAt)}`
                        : `Enrolled ${formatDateShort(verifiedCert.enrolledAt)}`}
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-xs text-destructive">
                  No certificate matching <span className="font-mono">{verifyCode}</span> was found
                  for this course.
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {course.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {course.organizationName} is currently{" "}
              {humanizeEnum(course.organizationStatus)} and cannot accept new enrollments.
            </div>
          </div>
        )}

        <Card>
          <CardHeader className="border-b border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="font-mono">
                  SAC {course.hsnSacCode}
                </Badge>
                <Badge variant="secondary" className="tabular-nums">
                  {course.enrollmentCount} learners enrolled
                </Badge>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-foreground">
                {new Decimal(course.price || "0").gt(0)
                  ? formatCurrency(course.price, course.currencyCode)
                  : "Free Course"}
              </div>
            </div>
            {course.description && (
              <CardDescription className="pt-2 text-xs">{course.description}</CardDescription>
            )}
          </CardHeader>

          <CardContent className="space-y-5 pt-5">
            {/* Syllabus Preview */}
            {course.curriculum.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <BookOpen className="h-3.5 w-3.5 text-primary" />
                  Course Curriculum
                </div>
                {course.curriculum.map((mod) => (
                  <div
                    key={mod.id}
                    className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3.5"
                  >
                    <div className="text-xs font-semibold text-foreground">{mod.title}</div>
                    <ul className="space-y-1 text-xs text-muted-foreground">
                      {mod.lessons.map((l, idx) => (
                        <li key={l.id} className="flex items-center justify-between gap-2">
                          <span>
                            {idx + 1}. {l.title}
                          </span>
                          <Badge variant="outline" className="font-mono text-[10px] tabular-nums">
                            {humanizeEnum(l.type)} · {l.durationMinutes}m
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}

            {/* Enrollment Form or Receipt */}
            {enrolled ? (
              <div className="flex flex-col items-center gap-4 rounded-lg border border-emerald-600/25 bg-emerald-500/10 p-5 text-center sm:flex-row sm:text-left">
                <QrMatrixSvg
                  value={`${origin}${enrolled.verifyUrl}`}
                  label="Learner certificate QR"
                  className="h-28 w-28"
                />
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    Enrollment Confirmed!
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Welcome, {enrolled.learnerName}. Your verifiable Certificate ID is:
                  </p>
                  <div className="font-mono text-sm font-bold text-primary">
                    {enrolled.certificateCode}
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleEnroll} className="space-y-4 border-t border-border pt-4">
                <div className="text-xs font-semibold text-foreground">Enroll in This Course</div>
                {error && (
                  <div
                    role="alert"
                    className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                  >
                    {error}
                  </div>
                )}
                <input
                  type="text"
                  name="website"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="hidden"
                />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Learner Full Name" htmlFor="ac-pub-name" required>
                    <Input
                      id="ac-pub-name"
                      required
                      value={learnerName}
                      onChange={(e) => setLearnerName(e.target.value)}
                    />
                  </Field>
                  <Field label="Email Address" htmlFor="ac-pub-email" required>
                    <Input
                      id="ac-pub-email"
                      type="email"
                      required
                      value={learnerEmail}
                      onChange={(e) => setLearnerEmail(e.target.value)}
                    />
                  </Field>
                </div>
                <Button type="submit" className="w-full" disabled={submitting || course.isLocked}>
                  <GraduationCap className="h-4 w-4" />
                  {submitting ? "Enrolling..." : "Enroll Now & Generate Certificate ID"}
                </Button>
                <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>QR-verifiable completion credential backed by {course.organizationName}</span>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function PublicCoursePortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background p-4">
          <Card className="w-full max-w-2xl">
            <CardHeader className="space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-7 w-72" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-24 w-full" />
            </CardContent>
          </Card>
        </div>
      }
    >
      <PublicCoursePortalContent slug={slug} />
    </Suspense>
  );
}
