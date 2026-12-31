"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { CheckCircle2, Lock, Send, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { humanizeEnum } from "@/lib/ui/formatters";

interface PublicFormField {
  id: string;
  name: string;
  label: string;
  type: "TEXT" | "EMAIL" | "PHONE" | "TEXTAREA" | "NUMBER" | "SELECT" | "CHECKBOX" | "DATE";
  required: boolean;
  placeholder?: string;
  options?: string[];
}

interface PublicFormDef {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  fields: PublicFormField[];
  requireConsent: boolean;
  consentPurposeText: string;
  submitButtonLabel: string;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

export default function PublicFormPortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [form, setForm] = useState<PublicFormDef | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [consentGiven, setConsentGiven] = useState(false);
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thankYou, setThankYou] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/form/${encodeURIComponent(slug)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Form not available.");
        return;
      }
      setForm(data.form);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/form/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers,
          consentGiven,
          _hp: honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Submission failed.");
        return;
      }
      setThankYou(data.thankYouMessage ?? "Thank you! Your response has been recorded.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-xl">
          <CardHeader className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-7 w-64" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !form) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">Form Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Form not found."}</p>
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
            Secure Intake Form · {form.organizationName}
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{form.title}</h1>
        </div>

        {form.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {form.organizationName} is currently{" "}
              {humanizeEnum(form.organizationStatus)} and cannot accept new submissions.
            </div>
          </div>
        )}

        {thankYou ? (
          <Card>
            <CardContent className="space-y-3 py-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-semibold text-foreground">Response Submitted</h2>
              <p className="text-xs text-muted-foreground">{thankYou}</p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            {form.description && (
              <CardHeader className="border-b border-border pb-4">
                <CardDescription className="text-xs">{form.description}</CardDescription>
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

              <form onSubmit={handleSubmit} className="space-y-4">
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

                {form.fields.map((field) => {
                  const id = `pf-${field.id}`;
                  const val = answers[field.name];

                  if (field.type === "CHECKBOX") {
                    return (
                      <label
                        key={field.id}
                        htmlFor={id}
                        className="flex items-start gap-2 text-xs text-foreground"
                      >
                        <input
                          id={id}
                          type="checkbox"
                          checked={Boolean(val)}
                          required={field.required}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [field.name]: e.target.checked }))
                          }
                          className="mt-0.5"
                        />
                        <span>
                          {field.label}
                          {field.required ? " *" : ""}
                        </span>
                      </label>
                    );
                  }

                  if (field.type === "TEXTAREA") {
                    return (
                      <Field key={field.id} label={field.label} htmlFor={id} required={field.required}>
                        <Textarea
                          id={id}
                          rows={3}
                          required={field.required}
                          placeholder={field.placeholder}
                          value={typeof val === "string" ? val : ""}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                        />
                      </Field>
                    );
                  }

                  if (field.type === "SELECT") {
                    return (
                      <Field key={field.id} label={field.label} htmlFor={id} required={field.required}>
                        <Select
                          id={id}
                          required={field.required}
                          value={typeof val === "string" ? val : ""}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                        >
                          <option value="">Select an option...</option>
                          {(field.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    );
                  }

                  const inputType =
                    field.type === "EMAIL"
                      ? "email"
                      : field.type === "NUMBER"
                      ? "number"
                      : field.type === "DATE"
                      ? "date"
                      : field.type === "PHONE"
                      ? "tel"
                      : "text";

                  return (
                    <Field key={field.id} label={field.label} htmlFor={id} required={field.required}>
                      <Input
                        id={id}
                        type={inputType}
                        required={field.required}
                        placeholder={field.placeholder}
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                        }
                      />
                    </Field>
                  );
                })}

                {/* Mandatory DPDP Act 2023 Consent Notice */}
                <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                    DPDP Act 2023 Data Processing Consent
                  </div>
                  <label className="flex items-start gap-2.5 text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={consentGiven}
                      required={form.requireConsent}
                      onChange={(e) => setConsentGiven(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>{form.consentPurposeText}</span>
                  </label>
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || form.isLocked || (form.requireConsent && !consentGiven)}
                >
                  <Send className="h-4 w-4" />
                  {submitting ? "Submitting..." : form.submitButtonLabel}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
