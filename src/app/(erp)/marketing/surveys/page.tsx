"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BarChart3, Download, ExternalLink, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { formatDateTimeShort, formatPercent } from "@/lib/ui/formatters";
import type { SurveyAnalyticsResult, SurveyQuestionDef } from "@/lib/suites/marketing-suite-service";

interface SurveyRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  isPublished: boolean;
  fieldsJson: SurveyQuestionDef[];
  _count: { submissions: number };
}

interface SurveySubmissionRow {
  id: string;
  submitterName: string | null;
  submitterEmail: string | null;
  npsScore: number | null;
  consentGiven: boolean;
  createdAt: string;
  form: { id: string; slug: string; title: string };
}

const DEFAULT_QUESTIONS: SurveyQuestionDef[] = [
  {
    id: "q_nps",
    name: "nps_likelihood",
    label: "How likely are you to recommend us to a colleague? (0-10)",
    type: "NPS",
    required: true,
  },
  {
    id: "q_csat",
    name: "csat_overall",
    label: "How satisfied are you with our product experience? (1-5)",
    type: "CSAT",
    required: true,
  },
  {
    id: "q_area",
    name: "focus_area",
    label: "Which area mattered most?",
    type: "SINGLE_CHOICE",
    required: false,
    options: ["Support", "Pricing", "Product Speed", "Reliability"],
  },
  {
    id: "q_followup",
    name: "support_notes",
    label: "How can our Support team serve you even better?",
    type: "TEXT",
    required: false,
    skipLogic: { dependsOnQuestionId: "q_area", equalsValue: "Support" },
  },
];

export default function MarketingSurveysPage() {
  const [surveys, setSurveys] = useState<SurveyRow[]>([]);
  const [submissions, setSubmissions] = useState<SurveySubmissionRow[]>([]);
  const [overall, setOverall] = useState<SurveyAnalyticsResult | null>(null);
  const [bySurvey, setBySurvey] = useState<Record<string, SurveyAnalyticsResult>>({});
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Builder state
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [requireConsent, setRequireConsent] = useState(true);
  const [questions, setQuestions] = useState<SurveyQuestionDef[]>(DEFAULT_QUESTIONS);
  const [newQLabel, setNewQLabel] = useState("");
  const [newQType, setNewQType] = useState<SurveyQuestionDef["type"]>("TEXT");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/surveys");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Surveys." });
        return;
      }
      setSurveys(data.surveys ?? []);
      setSubmissions(data.submissions ?? []);
      setOverall(data.overallAnalytics ?? null);
      setBySurvey(data.analyticsBySurvey ?? {});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function addQuestion() {
    const label = newQLabel.trim();
    if (!label) return;
    const rawName = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const safeName = /^[a-z]/.test(rawName) ? rawName : `q_${questions.length + 1}`;
    setQuestions((prev) => [
      ...prev,
      {
        id: `q_${Date.now()}`,
        name: `${safeName}_${prev.length + 1}`,
        label,
        type: newQType,
        required: false,
        options:
          newQType === "SINGLE_CHOICE" || newQType === "MULTI_CHOICE"
            ? ["Option A", "Option B", "Option C"]
            : undefined,
      },
    ]);
    setNewQLabel("");
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/surveys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          slug: slug.trim() || undefined,
          description: description.trim() || null,
          requireConsent,
          questions,
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to publish survey." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setDescription("");
      setQuestions(DEFAULT_QUESTIONS);
      setFeedback({ type: "success", text: `Published survey at ${data.publicUrl}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Survey"
        description="NPS (0–10) & CSAT (1–5) feedback surveys with skip logic, exact decimal.js sentiment metrics, and formula-safe CSV export."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Survey
          </Button>
        }
      />

      {feedback && (
        <div
          role="alert"
          className={
            feedback.type === "success"
              ? "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              : "rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
          }
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Overall NPS Score
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {overall?.npsScore ?? "0.00"}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                Promoters {formatPercent(overall?.promoterPct ?? "0")} · Detractors{" "}
                {formatPercent(overall?.detractorPct ?? "0")}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                CSAT Average (1–5)
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {overall?.csatAvg ?? "0.00"}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                Satisfied (4–5): {formatPercent(overall?.csatSatisfiedPct ?? "0")}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Active Surveys
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{surveys.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Responses
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {overall?.totalResponses ?? 0}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-44 w-full" />
      ) : surveys.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No surveys created yet. Launch an NPS/CSAT survey with skip logic.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {surveys.map((s) => {
            const st = bySurvey[s.id];
            return (
              <Card key={s.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <BarChart3 className="h-4 w-4 text-primary" />
                      {s.title}
                    </CardTitle>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {s.fieldsJson.length} questions · {s._count.submissions} responses
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/p/survey/${s.slug}`}
                      target="_blank"
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-primary hover:bg-muted"
                    >
                      Open
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                    <a
                      href={`/api/suites/surveys?format=csv&surveyId=${encodeURIComponent(s.id)}`}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Safe CSV
                    </a>
                  </div>
                </CardHeader>
                <CardContent className="grid grid-cols-1 gap-3 p-4 text-xs sm:grid-cols-3">
                  <div className="rounded-md border border-border bg-muted/40 p-2.5">
                    <div className="text-[10px] uppercase text-muted-foreground">NPS Score</div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums">
                      {st?.npsScore ?? "0.00"}
                    </div>
                  </div>
                  <div className="rounded-md border border-border bg-muted/40 p-2.5">
                    <div className="text-[10px] uppercase text-muted-foreground">CSAT Avg</div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums">
                      {st?.csatAvg ?? "0.00"} / 5
                    </div>
                  </div>
                  <div className="rounded-md border border-border bg-muted/40 p-2.5">
                    <div className="text-[10px] uppercase text-muted-foreground">Promoters</div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums">
                      {st?.promoters ?? 0} / {st?.npsResponses ?? 0}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {submissions.length > 0 && (
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="text-sm">Recent Survey Responses</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Received</th>
                    <th className="px-4 py-2.5">Survey</th>
                    <th className="px-4 py-2.5">Respondent</th>
                    <th className="px-4 py-2.5 text-right">NPS</th>
                    <th className="px-4 py-2.5">Consent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {submissions.slice(0, 25).map((sub) => (
                    <tr key={sub.id}>
                      <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                        {formatDateTimeShort(sub.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 font-medium">{sub.form.title}</td>
                      <td className="px-4 py-2.5">
                        {sub.submitterName ?? sub.submitterEmail ?? "Anonymous"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        {sub.npsScore ?? "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant={sub.consentGiven ? "success" : "secondary"}>
                          {sub.consentGiven ? "Consented" : "Anonymous"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Build NPS / CSAT Survey"
        description="Configure NPS (0–10), CSAT (1–5), single/multi-choice, and skip-logic questions."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Survey Title" htmlFor="surv-title" required>
            <Input
              id="surv-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Q4 Customer Satisfaction & NPS Pulse"
            />
          </Field>
          <Field label="Public Slug (Optional)" htmlFor="surv-slug">
            <Input id="surv-slug" value={slug} onChange={(e) => setSlug(e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="surv-desc">
            <Textarea
              id="surv-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={requireConsent}
              onChange={(e) => setRequireConsent(e.target.checked)}
            />
            Require explicit DPDP Act 2023 consent checkbox
          </label>

          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="text-xs font-semibold text-foreground">
              Questions ({questions.length})
            </div>
            {questions.map((q) => (
              <div
                key={q.id}
                className="flex items-center justify-between gap-2 rounded border border-border bg-muted/30 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">{q.label}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {q.type}
                    {q.skipLogic ? ` · Skip logic on ${q.skipLogic.equalsValue}` : ""}
                  </div>
                </div>
                {questions.length > 1 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setQuestions((p) => p.filter((x) => x.id !== q.id))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ))}
            <div className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
              <Input
                value={newQLabel}
                onChange={(e) => setNewQLabel(e.target.value)}
                placeholder="New question text..."
                aria-label="New question label"
              />
              <div className="flex gap-2">
                <Select
                  value={newQType}
                  onChange={(e) => setNewQType(e.target.value as SurveyQuestionDef["type"])}
                  aria-label="Question type"
                >
                  <option value="TEXT">Text</option>
                  <option value="NPS">NPS (0–10)</option>
                  <option value="CSAT">CSAT (1–5)</option>
                  <option value="SINGLE_CHOICE">Single Choice</option>
                  <option value="MULTI_CHOICE">Multi Choice</option>
                </Select>
                <Button type="button" size="sm" variant="outline" onClick={addQuestion}>
                  Add
                </Button>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Survey"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
