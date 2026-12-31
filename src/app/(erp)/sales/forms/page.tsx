"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ArrowUpRight,
  ClipboardList,
  Download,
  ExternalLink,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import {
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface FormFieldDraft {
  id: string;
  name: string;
  label: string;
  type: "TEXT" | "EMAIL" | "PHONE" | "TEXTAREA" | "NUMBER" | "SELECT" | "CHECKBOX" | "DATE";
  required: boolean;
  placeholder?: string;
  options?: string[];
}

interface FormRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  isPublished: boolean;
  fieldsJson: FormFieldDraft[];
  settingsJson?: { requireConsent?: boolean; consentPurposeText?: string } | null;
  _count: { submissions: number };
}

interface SubmissionRow {
  id: string;
  submitterName: string | null;
  submitterEmail: string | null;
  consentGiven: boolean;
  convertedLeadId: string | null;
  answersJson: Record<string, unknown>;
  createdAt: string;
  form: { id: string; slug: string; title: string };
}

const DEFAULT_FIELDS: FormFieldDraft[] = [
  { id: "f1", name: "fullName", label: "Full Name", type: "TEXT", required: true, placeholder: "Your full name" },
  { id: "f2", name: "email", label: "Work Email", type: "EMAIL", required: true, placeholder: "you@company.com" },
  { id: "f3", name: "company", label: "Company Name", type: "TEXT", required: false, placeholder: "Organization" },
  { id: "f4", name: "phone", label: "Phone Number", type: "PHONE", required: false, placeholder: "+91 ..." },
  { id: "f5", name: "requirements", label: "Project Requirements", type: "TEXTAREA", required: true, placeholder: "Tell us what you need..." },
];

export default function SalesFormsPage() {
  const [forms, setForms] = useState<FormRow[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"SUBMISSIONS" | "FORMS">("SUBMISSIONS");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Builder state
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [consentText, setConsentText] = useState(
    "I provide explicit consent under Section 6 of the DPDP Act, 2023 for processing my contact details to respond to this inquiry."
  );
  const [fields, setFields] = useState<FormFieldDraft[]>(DEFAULT_FIELDS);
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const [newFieldType, setNewFieldType] = useState<FormFieldDraft["type"]>("TEXT");
  const [newFieldRequired, setNewFieldRequired] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/forms");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Forms workspace." });
        return;
      }
      setForms(data.forms ?? []);
      setSubmissions(data.submissions ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function addField() {
    const label = newFieldLabel.trim();
    if (!label) return;
    const rawName = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const baseName = /^[a-z]/.test(rawName) ? rawName : `field_${rawName || fields.length + 1}`;
    const existingNames = new Set(fields.map((f) => f.name.toLowerCase()));
    let safeName = baseName;
    let suffix = 2;
    while (existingNames.has(safeName.toLowerCase())) {
      safeName = `${baseName}_${suffix++}`;
    }
    setFields((prev) => [
      ...prev,
      {
        id: `f_${Date.now()}`,
        name: safeName,
        label,
        type: newFieldType,
        required: newFieldRequired,
      },
    ]);
    setNewFieldLabel("");
    setNewFieldRequired(false);
  }

  async function handleCreateForm(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/forms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "FORM",
          title,
          slug: slug.trim() || undefined,
          description: description.trim() || null,
          fields,
          settings: {
            requireConsent: true,
            consentPurposeText: consentText,
          },
          isPublished: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to publish form." });
        return;
      }
      setDrawerOpen(false);
      setTitle("");
      setSlug("");
      setDescription("");
      setFields(DEFAULT_FIELDS);
      setFeedback({
        type: "success",
        text: `Published DPDP-compliant form at ${data.publicUrl}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handlePushToLead = useCallback(
    async (sub: SubmissionRow) => {
      setFeedback(null);
      setSubmitting(true);
      try {
        const res = await fetch("/api/suites/forms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "PUSH_TO_LEAD", submissionId: sub.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback({ type: "error", text: data.error ?? "Failed to push submission to CRM." });
          return;
        }
        setFeedback({
          type: "success",
          text: `Created CRM Lead ${data.lead.leadNumber} from form response.`,
        });
        await load();
      } finally {
        setSubmitting(false);
      }
    },
    [load]
  );

  const subColumns = useMemo<ColumnDef<SubmissionRow, unknown>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: "Received",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateTimeShort(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "form",
        header: "Intake Form",
        accessorFn: (r) => r.form.title,
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.form.title}</span>,
      },
      {
        id: "submitter",
        header: "Submitter",
        accessorFn: (r) => `${r.submitterName ?? ""} ${r.submitterEmail ?? ""}`,
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.submitterName ?? "Anonymous"}</div>
            <div className="text-[11px] text-muted-foreground">{row.original.submitterEmail ?? "—"}</div>
          </div>
        ),
      },
      {
        accessorKey: "consentGiven",
        header: "DPDP Consent",
        cell: ({ row }) => (
          <Badge variant={row.original.consentGiven ? "success" : "destructive"} dot>
            {row.original.consentGiven ? "Consent Recorded" : "Missing"}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.convertedLeadId ? (
            <Badge variant="success" dot>
              Pushed to CRM
            </Badge>
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={submitting}
              onClick={() => handlePushToLead(row.original)}
            >
              <UserPlus className="h-3 w-3" />
              Push → CRM Lead
            </Button>
          ),
      },
    ],
    [handlePushToLead, submitting]
  );

  const formColumns = useMemo<ColumnDef<FormRow, unknown>[]>(
    () => [
      {
        accessorKey: "title",
        header: "Form Title",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.title}</div>
            <div className="text-[11px] text-muted-foreground">
              {Array.isArray(row.original.fieldsJson) ? row.original.fieldsJson.length : 0} declarative fields
            </div>
          </div>
        ),
      },
      {
        id: "publicUrl",
        header: "Public URL",
        cell: ({ row }) => (
          <Link
            href={`/p/form/${row.original.slug}`}
            target="_blank"
            className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
          >
            /p/form/{row.original.slug}
            <ExternalLink className="h-3 w-3" />
          </Link>
        ),
      },
      {
        id: "count",
        header: "Submissions",
        meta: { align: "right" },
        accessorFn: (r) => r._count.submissions,
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {row.original._count.submissions}
          </span>
        ),
      },
      {
        accessorKey: "isPublished",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.isPublished ? "PUBLISHED" : "DRAFT")} dot>
            {row.original.isPublished ? "Published" : "Draft"}
          </Badge>
        ),
      },
      {
        id: "export",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <a
            href={`/api/suites/forms?format=csv&formId=${encodeURIComponent(row.original.id)}`}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            <Download className="h-3 w-3" />
            Safe CSV
          </a>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Forms — DPDP-Safe Lead Capture & Intake Builder"
        description="Declarative XSS-free JSON field builder, explicit DPDP Act 2023 consent logging, formula-safe CSV exports, and 1-click CRM Lead handoff."
        actions={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Intake Form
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Published Forms</span>
                <ClipboardList className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {forms.filter((f) => f.isPublished).length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>DPDP Consented Responses</span>
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {submissions.filter((s) => s.consentGiven).length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Pushed to CRM Leads</span>
                <ArrowUpRight className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                {submissions.filter((s) => Boolean(s.convertedLeadId)).length}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "SUBMISSIONS", label: "Submissions & CRM Push", count: submissions.length },
            { id: "FORMS", label: "Intake Forms & CSV Export", count: forms.length },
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

      {activeTab === "SUBMISSIONS" ? (
        <DataGrid
          columns={subColumns}
          data={submissions}
          loading={loading}
          searchPlaceholder="Filter responses by form, submitter, or email..."
          emptyTitle="No form submissions yet"
          emptyDescription="Publish a DPDP-safe intake form and share its /p/form URL to collect consented leads."
          emptyAction={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Build Intake Form
            </Button>
          }
        />
      ) : (
        <DataGrid
          columns={formColumns}
          data={forms}
          loading={loading}
          searchPlaceholder="Filter intake forms by title or slug..."
          emptyTitle="No intake forms created"
          emptyDescription="Build a structured JSON intake form with zero raw HTML and built-in DPDP Act 2023 consent."
          emptyAction={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Intake Form
            </Button>
          }
        />
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Build Declarative Intake Form"
        description="Zero raw HTML — fields are validated strictly against a JSON schema with mandatory DPDP Act 2023 consent."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-form-def" size="sm" disabled={submitting || fields.length === 0}>
              {submitting ? "Publishing..." : "Publish Form"}
            </Button>
          </>
        }
      >
        <form id="create-form-def" onSubmit={handleCreateForm} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Form Title" htmlFor="fm-title" required>
              <Input
                id="fm-title"
                required
                placeholder="e.g. Enterprise Demo Request"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="Public Slug (Optional)" htmlFor="fm-slug">
              <Input
                id="fm-slug"
                placeholder="demo-request"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="font-mono"
              />
            </Field>
          </div>
          <Field label="Description" htmlFor="fm-desc">
            <Input
              id="fm-desc"
              placeholder="Short helper text displayed at top of public form"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>

          <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3.5">
            <div className="text-xs font-semibold text-foreground">
              Form Fields ({fields.length})
            </div>
            <div className="space-y-1.5">
              {fields.map((f, idx) => (
                <div
                  key={f.id}
                  className="flex items-center justify-between rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                >
                  <div>
                    <span className="font-medium text-foreground">{f.label}</span>{" "}
                    <Badge variant="outline" className="text-[10px]">
                      {humanizeEnum(f.type)}
                    </Badge>
                    {f.required && (
                      <Badge variant="secondary" className="ml-1 text-[10px]">
                        Required
                      </Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    aria-label={`Remove ${f.label}`}
                    onClick={() => setFields((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="h-3 w-3 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-2 border-t border-border pt-2.5 sm:grid-cols-2">
              <Field label="Add Field Label" htmlFor="fm-nf-label">
                <Input
                  id="fm-nf-label"
                  placeholder="e.g. Monthly Budget"
                  value={newFieldLabel}
                  onChange={(e) => setNewFieldLabel(e.target.value)}
                />
              </Field>
              <Field label="Field Type" htmlFor="fm-nf-type">
                <Select
                  id="fm-nf-type"
                  value={newFieldType}
                  onChange={(e) => setNewFieldType(e.target.value as FormFieldDraft["type"])}
                >
                  <option value="TEXT">Short Text</option>
                  <option value="EMAIL">Email</option>
                  <option value="PHONE">Phone</option>
                  <option value="NUMBER">Number</option>
                  <option value="DATE">Date</option>
                  <option value="TEXTAREA">Long Text</option>
                  <option value="CHECKBOX">Checkbox</option>
                </Select>
              </Field>
            </div>
            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={newFieldRequired}
                  onChange={(e) => setNewFieldRequired(e.target.checked)}
                />
                Required field
              </label>
              <Button type="button" variant="outline" size="xs" onClick={addField}>
                <Plus className="h-3 w-3" />
                Add Field
              </Button>
            </div>
          </div>

          <Field
            label="DPDP Act 2023 Consent Purpose Notice"
            htmlFor="fm-dpdp"
            required
          >
            <Textarea
              id="fm-dpdp"
              rows={3}
              required
              value={consentText}
              onChange={(e) => setConsentText(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
