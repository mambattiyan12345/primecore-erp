"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Award,
  BookOpen,
  ExternalLink,
  GraduationCap,
  Plus,
  QrCode,
  Receipt,
  Users,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { QrMatrixSvg } from "@/components/suites/QrMatrixSvg";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  formatPercent,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface CourseModule {
  id: string;
  title: string;
  lessons: Array<{
    id: string;
    title: string;
    type: "VIDEO" | "READING" | "QUIZ";
    durationMinutes: number;
  }>;
}

interface AcademyCourseRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  price: string;
  currencyCode: string;
  taxRatePct: string;
  hsnSacCode: string;
  curriculumJson?: CourseModule[] | null;
  isPublished: boolean;
  _count: { enrollments: number };
}

interface EnrollmentRow {
  id: string;
  learnerName: string;
  learnerEmail: string;
  progressPct: number;
  certificateCode: string;
  completedAt: string | null;
  salesInvoiceId: string | null;
  createdAt: string;
  course: {
    id: string;
    slug: string;
    title: string;
    price: string;
    currencyCode: string;
    hsnSacCode: string;
  };
  salesInvoice?: { id: string; invoiceNumber: string; grandTotal: string } | null;
}

export default function SalesAcademyPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [courses, setCourses] = useState<AcademyCourseRow[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"ENROLLMENTS" | "COURSES">("ENROLLMENTS");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [certEnrollment, setCertEnrollment] = useState<EnrollmentRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Course Builder State
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("4999");
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [hsnSacCode, setHsnSacCode] = useState("999293");
  const [moduleTitle, setModuleTitle] = useState("Module 1: Core Foundations");
  const [lessonListText, setLessonListText] = useState(
    "Welcome & Course Architecture\nHands-On Case Study\nCertification Assessment Quiz"
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/academy");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Academy workspace." });
        return;
      }
      setCourses(data.courses ?? []);
      setEnrollments(data.enrollments ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateCourse(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const lessons = lessonListText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((lTitle, idx) => ({
          id: `lsn_${idx + 1}`,
          title: lTitle,
          type: lTitle.toLowerCase().includes("quiz")
            ? ("QUIZ" as const)
            : idx % 2 === 0
            ? ("VIDEO" as const)
            : ("READING" as const),
          durationMinutes: 20,
        }));
      const curriculum: CourseModule[] = [
        {
          id: "mod_1",
          title: moduleTitle.trim() || "Module 1",
          lessons,
        },
      ];

      const res = await fetch("/api/suites/academy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "COURSE",
          title,
          slug: slug.trim() || undefined,
          description: description.trim() || null,
          price,
          currencyCode,
          taxRatePct,
          hsnSacCode,
          curriculum,
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create course." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setDescription("");
      setFeedback({
        type: "success",
        text: `Published course ${data.publicUrl} (SAC ${data.course.hsnSacCode}).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleProgressChange = useCallback(
    async (enr: EnrollmentRow, progressPct: number) => {
      const res = await fetch("/api/suites/academy", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "PROGRESS", enrollmentId: enr.id, progressPct }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to update learner progress." });
        return;
      }
      setFeedback({
        type: "success",
        text: `Updated ${enr.learnerName}'s progress to ${progressPct}%.`,
      });
      await load();
    },
    [load]
  );

  const handleBillEnrollment = useCallback(
    async (enr: EnrollmentRow) => {
      setFeedback(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/academy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "BILL_ENROLLMENT", enrollmentId: enr.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to bill course fee." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Posted Course Fee Invoice ${data.invoice.invoiceNumber} (SAC ${enr.course.hsnSacCode}).`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const kpis = useMemo(() => {
    const completed = enrollments.filter((e) => e.progressPct === 100).length;
    const billedTotal = enrollments
      .filter((e) => Boolean(e.salesInvoice))
      .reduce(
        (acc, e) => acc.plus(new Decimal(e.salesInvoice?.grandTotal ?? "0")),
        new Decimal(0)
      )
      .toDecimalPlaces(2)
      .toFixed(2);
    return { completed, billedTotal };
  }, [enrollments]);

  const enrollmentColumns = useMemo<ColumnDef<EnrollmentRow, unknown>[]>(
    () => [
      {
        accessorKey: "learnerName",
        header: "Learner",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.learnerName}</div>
            <div className="text-[11px] text-muted-foreground">{row.original.learnerEmail}</div>
          </div>
        ),
      },
      {
        id: "course",
        header: "Course",
        accessorFn: (r) => r.course.title,
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.course.title}</div>
            <div className="font-mono text-[10px] text-muted-foreground">
              SAC {row.original.course.hsnSacCode} · {row.original.certificateCode}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "progressPct",
        header: "Progress",
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <Select
              aria-label={`Progress for ${row.original.learnerName}`}
              value={String(row.original.progressPct)}
              onChange={(e) => handleProgressChange(row.original, Number(e.target.value))}
              className="h-7 w-24 font-mono text-xs tabular-nums"
            >
              {[0, 25, 50, 75, 100].map((pct) => (
                <option key={pct} value={pct}>
                  {formatPercent(pct, 0)}
                </option>
              ))}
            </Select>
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => {
          const enr = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <Button size="xs" variant="outline" onClick={() => setCertEnrollment(enr)}>
                <QrCode className="h-3 w-3" />
                Certificate
              </Button>
              {enr.salesInvoice ? (
                <Badge variant="success" className="font-mono text-[10px]">
                  {enr.salesInvoice.invoiceNumber}
                </Badge>
              ) : new Decimal(enr.course.price || "0").gt(0) ? (
                <Button
                  size="xs"
                  disabled={submitting}
                  onClick={() => handleBillEnrollment(enr)}
                >
                  <Receipt className="h-3 w-3" />
                  Bill SAC 999293
                </Button>
              ) : (
                <Badge variant="secondary">Free</Badge>
              )}
            </div>
          );
        },
      },
    ],
    [handleBillEnrollment, handleProgressChange, submitting]
  );

  const courseColumns = useMemo<ColumnDef<AcademyCourseRow, unknown>[]>(
    () => [
      {
        accessorKey: "title",
        header: "Course & Syllabus",
        cell: ({ row }) => {
          const mods = Array.isArray(row.original.curriculumJson)
            ? row.original.curriculumJson
            : [];
          const lessonCount = mods.reduce((sum, m) => sum + (m.lessons?.length ?? 0), 0);
          return (
            <div>
              <div className="font-medium text-foreground">{row.original.title}</div>
              <div className="text-[11px] text-muted-foreground">
                {mods.length} module(s) · {lessonCount} lessons · SAC {row.original.hsnSacCode}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "price",
        header: "Course Fee",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.price, row.original.currencyCode || currencyCode)}
          </span>
        ),
      },
      {
        id: "enrollments",
        header: "Learners",
        meta: { align: "right" },
        accessorFn: (r) => r._count.enrollments,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">{row.original._count.enrollments}</span>
        ),
      },
      {
        accessorKey: "isPublished",
        header: "Public Portal",
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <Badge variant={statusBadgeVariant(row.original.isPublished ? "PUBLISHED" : "DRAFT")} dot>
              {row.original.isPublished ? "Published" : "Draft"}
            </Badge>
            <Link
              href={`/p/course/${row.original.slug}`}
              target="_blank"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
            >
              /p/course/{row.original.slug}
              <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
        ),
      },
    ],
    [currencyCode]
  );

  const verifyUrl = certEnrollment
    ? `${typeof window !== "undefined" ? window.location.origin : "https://primecore.erp"}/p/course/${certEnrollment.course.slug}?verify=${encodeURIComponent(certEnrollment.certificateCode)}`
    : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="TrainerCentral — Academy Courses & Verifiable Certificates"
        description="Curriculum builder, public /p/course enrollment portals, ISO/IEC 18004 QR certificates, and 1-click SAC 999293 course fee invoicing."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Academy Course
          </Button>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            feedback.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Published Courses</span>
                <BookOpen className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {courses.filter((c) => c.isPublished).length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Learners</span>
                <Users className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {enrollments.length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Certificates Earned</span>
                <Award className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {kpis.completed}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Academy Billed Revenue</span>
                <GraduationCap className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(kpis.billedTotal, currencyCode)}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "ENROLLMENTS", label: "Learner Enrollments & Progress", count: enrollments.length },
            { id: "COURSES", label: "Courses & Curricula", count: courses.length },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{tab.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "ENROLLMENTS" ? (
        <DataGrid
          columns={enrollmentColumns}
          data={enrollments}
          loading={loading}
          searchPlaceholder="Filter enrollments by learner, course, or certificate ID..."
          emptyTitle="No learners enrolled yet"
          emptyDescription="Publish a course and share its public /p/course URL to enroll learners and issue QR-verified certificates."
          emptyAction={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Create Course
            </Button>
          }
        />
      ) : (
        <DataGrid
          columns={courseColumns}
          data={courses}
          loading={loading}
          searchPlaceholder="Filter courses by title, slug, or SAC code..."
          emptyTitle="No courses created yet"
          emptyDescription="Build your first Academy course with structured modules, lessons, and SAC 999293 training tax code."
          emptyAction={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Academy Course
            </Button>
          }
        />
      )}

      {/* Course Creation SlideOver */}
      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Academy Course"
        description="Generates a public /p/course/[slug] enrollment page with SAC 999293 billing."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="academy-course-form" size="sm" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Course"}
            </Button>
          </>
        }
      >
        <form id="academy-course-form" onSubmit={handleCreateCourse} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Course Title" htmlFor="ac-title" required>
              <Input
                id="ac-title"
                required
                placeholder="e.g. Indian GST & Schedule III Mastery"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="Public URL Slug (Optional)" htmlFor="ac-slug">
              <Input
                id="ac-slug"
                placeholder="gst-mastery"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="font-mono"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label={`Price (${currencyCode})`} htmlFor="ac-price" required>
              <Input
                id="ac-price"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Tax Rate (%)" htmlFor="ac-tax">
              <Input
                id="ac-tax"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="SAC Code" htmlFor="ac-sac" required>
              <Input
                id="ac-sac"
                required
                value={hsnSacCode}
                onChange={(e) => setHsnSacCode(e.target.value)}
                className="font-mono"
              />
            </Field>
          </div>
          <Field label="Course Overview" htmlFor="ac-desc">
            <Textarea
              id="ac-desc"
              rows={2}
              placeholder="What learners will master in this training program..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label="Primary Module Title" htmlFor="ac-mod" required>
            <Input
              id="ac-mod"
              required
              value={moduleTitle}
              onChange={(e) => setModuleTitle(e.target.value)}
            />
          </Field>
          <Field
            label="Lessons / Quizzes (one per line)"
            htmlFor="ac-lessons"
            required
          >
            <Textarea
              id="ac-lessons"
              rows={4}
              required
              value={lessonListText}
              onChange={(e) => setLessonListText(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      {/* Verifiable QR Certificate Modal */}
      <Modal
        open={Boolean(certEnrollment)}
        onClose={() => setCertEnrollment(null)}
        title="Verifiable Course Certificate"
        description="Scan the ISO/IEC 18004 QR code to verify completion status publicly."
        size="md"
      >
        {certEnrollment && (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-4 rounded-lg border border-border bg-muted/30 p-5 sm:flex-row">
              <QrMatrixSvg
                value={verifyUrl}
                label={`Verification QR for ${certEnrollment.certificateCode}`}
              />
              <div className="space-y-1.5 text-center sm:text-left">
                <Badge
                  variant={certEnrollment.progressPct === 100 ? "success" : "warning"}
                  dot
                >
                  {certEnrollment.progressPct === 100
                    ? "Verified Completion"
                    : `In Progress (${certEnrollment.progressPct}%)`}
                </Badge>
                <div className="text-base font-semibold text-foreground">
                  {certEnrollment.learnerName}
                </div>
                <div className="text-xs text-muted-foreground">
                  {certEnrollment.course.title}
                </div>
                <div className="font-mono text-xs font-semibold text-primary">
                  {certEnrollment.certificateCode}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Issued by {organization.name} ·{" "}
                  {certEnrollment.completedAt
                    ? `Completed ${formatDateShort(certEnrollment.completedAt)}`
                    : `Enrolled ${formatDateShort(certEnrollment.createdAt)}`}
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <Link
                href={`/p/course/${certEnrollment.course.slug}?verify=${encodeURIComponent(certEnrollment.certificateCode)}`}
                target="_blank"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
              >
                Open Public Verification Page
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
