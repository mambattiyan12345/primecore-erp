"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { CheckCircle2, Lock, Send, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { humanizeEnum } from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";
import type { SurveyQuestionDef } from "@/lib/suites/marketing-suite-service";

interface PublicSurveyData {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  questions: SurveyQuestionDef[];
  requireConsent: boolean;
  consentPurposeText: string;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

function checkVisible(
  q: SurveyQuestionDef,
  all: SurveyQuestionDef[],
  answers: Record<string, string | number | string[]>
): boolean {
  if (!q.skipLogic?.dependsOnQuestionId) return true;
  const parent = all.find(
    (p) => p.id === q.skipLogic!.dependsOnQuestionId || p.name === q.skipLogic!.dependsOnQuestionId
  );
  if (!parent) return true;
  const val = answers[parent.name];
  if (Array.isArray(val)) return val.includes(q.skipLogic.equalsValue);
  return String(val ?? "") === q.skipLogic.equalsValue;
}

export default function PublicSurveyPortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [survey, setSurvey] = useState<PublicSurveyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [submitterName, setSubmitterName] = useState("");
  const [submitterEmail, setSubmitterEmail] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | number | string[]>>({});
  const [consentGiven, setConsentGiven] = useState(false);
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thankYou, setThankYou] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/survey/${encodeURIComponent(slug)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Survey not available.");
        return;
      }
      setSurvey(data.survey);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!survey) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/survey/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submitterName: submitterName.trim() || null,
          submitterEmail: submitterEmail.trim() || null,
          answers,
          consentGiven,
          _hp: honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Survey submission failed.");
        return;
      }
      setThankYou(data.thankYouMessage ?? "Thank you for completing our survey!");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-xl">
          <CardContent className="space-y-3 p-6">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !survey) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="py-10 space-y-2">
            <div className="text-base font-semibold">Survey Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Survey not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-12">
      <div className="mx-auto max-w-xl space-y-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Customer Feedback Survey · {survey.organizationName}
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{survey.title}</h1>
        </div>

        {survey.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {survey.organizationName} is currently{" "}
              {humanizeEnum(survey.organizationStatus)} and cannot accept responses.
            </div>
          </div>
        )}

        {thankYou ? (
          <Card>
            <CardContent className="space-y-3 py-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-semibold">Feedback Recorded</h2>
              <p className="text-xs text-muted-foreground">{thankYou}</p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            {survey.description && (
              <CardHeader className="border-b border-border pb-4">
                <CardDescription className="text-xs">{survey.description}</CardDescription>
              </CardHeader>
            )}
            <CardContent className="pt-5">
              {error && (
                <div
                  role="alert"
                  className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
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

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Your Name (Optional)" htmlFor="ps-name">
                    <Input
                      id="ps-name"
                      value={submitterName}
                      onChange={(e) => setSubmitterName(e.target.value)}
                    />
                  </Field>
                  <Field label="Email (Optional)" htmlFor="ps-email">
                    <Input
                      id="ps-email"
                      type="email"
                      value={submitterEmail}
                      onChange={(e) => setSubmitterEmail(e.target.value)}
                    />
                  </Field>
                </div>

                {survey.questions.map((q) => {
                  if (!checkVisible(q, survey.questions, answers)) return null;
                  const val = answers[q.name];

                  if (q.type === "NPS") {
                    return (
                      <div key={q.id} className="space-y-2">
                        <div className="text-xs font-medium text-foreground">
                          {q.label}
                          {q.required ? " *" : ""}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {Array.from({ length: 11 }, (_, i) => i).map((score) => (
                            <button
                              key={score}
                              type="button"
                              onClick={() => setAnswers((p) => ({ ...p, [q.name]: score }))}
                              className={cn(
                                "flex h-9 w-9 items-center justify-center rounded-md border text-xs font-semibold tabular-nums transition-colors",
                                val === score
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-background text-foreground hover:bg-muted"
                              )}
                            >
                              {score}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  }

                  if (q.type === "CSAT") {
                    return (
                      <div key={q.id} className="space-y-2">
                        <div className="text-xs font-medium text-foreground">
                          {q.label}
                          {q.required ? " *" : ""}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {[1, 2, 3, 4, 5].map((score) => (
                            <button
                              key={score}
                              type="button"
                              onClick={() => setAnswers((p) => ({ ...p, [q.name]: score }))}
                              className={cn(
                                "flex h-9 w-11 items-center justify-center rounded-md border text-xs font-semibold tabular-nums transition-colors",
                                val === score
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-background text-foreground hover:bg-muted"
                              )}
                            >
                              {score} ★
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  }

                  if (q.type === "SINGLE_CHOICE") {
                    return (
                      <Field key={q.id} label={q.label} htmlFor={`sq-${q.id}`} required={q.required}>
                        <Select
                          id={`sq-${q.id}`}
                          required={q.required}
                          value={typeof val === "string" ? val : ""}
                          onChange={(e) => setAnswers((p) => ({ ...p, [q.name]: e.target.value }))}
                        >
                          <option value="">Choose one...</option>
                          {(q.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    );
                  }

                  if (q.type === "MULTI_CHOICE") {
                    const selected = Array.isArray(val) ? val : [];
                    return (
                      <div key={q.id} className="space-y-2">
                        <div className="text-xs font-medium text-foreground">
                          {q.label}
                          {q.required ? " *" : ""}
                        </div>
                        <div className="space-y-1.5">
                          {(q.options ?? []).map((opt) => {
                            const checked = selected.includes(opt);
                            return (
                              <label key={opt} className="flex items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setAnswers((p) => ({
                                      ...p,
                                      [q.name]: e.target.checked
                                        ? [...selected, opt]
                                        : selected.filter((x) => x !== opt),
                                    }))
                                  }
                                />
                                <span>{opt}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <Field key={q.id} label={q.label} htmlFor={`sq-${q.id}`} required={q.required}>
                      <Textarea
                        id={`sq-${q.id}`}
                        rows={2}
                        required={q.required}
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) => setAnswers((p) => ({ ...p, [q.name]: e.target.value }))}
                      />
                    </Field>
                  );
                })}

                <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                    DPDP Act 2023 Consent {survey.requireConsent ? "(Required)" : "(Optional)"}
                  </div>
                  <label className="flex items-start gap-2.5 text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={consentGiven}
                      required={survey.requireConsent}
                      onChange={(e) => setConsentGiven(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>{survey.consentPurposeText}</span>
                  </label>
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || survey.isLocked || (survey.requireConsent && !consentGiven)}
                >
                  <Send className="h-4 w-4" />
                  {submitting ? "Submitting..." : "Submit Survey"}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
