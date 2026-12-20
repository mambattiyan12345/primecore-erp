"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  ExternalLink,
  KeyRound,
  MessageSquarePlus,
  Paperclip,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useErp } from "@/components/layout/ErpContext";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { GenerativeBlockRenderer } from "@/components/bot/GenerativeBlocks";
import { InlineMarkdown } from "@/components/bot/InlineMarkdown";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { cn } from "@/lib/utils";
import {
  MAX_ATTACHMENT_BYTES,
  type BotAttachment,
  type GenerativeBlock,
} from "@/lib/bot/types";

interface ChatMessageItem {
  id: string;
  role: "USER" | "ASSISTANT" | "TOOL" | "SYSTEM";
  content: string;
  blocks?: GenerativeBlock[];
  attachments?: Array<{ name: string; mimeType: string; sizeBytes: number }>;
  createdAt?: string;
}

interface SessionListItem {
  id: string;
  title: string;
  mode: string;
  updatedAt: string;
  _count?: { messages: number; pendingActions: number };
}

const SESSION_KEY_STORAGE = "primecore_byok_gemini_key";

function getRouteStarterPrompts(pathname: string): Array<{ label: string; prompt: string }> {
  if (pathname.startsWith("/sales")) {
    return [
      { label: "Overdue Receivables", prompt: "Show overdue sales invoices and receivables" },
      { label: "Create Sales Invoice", prompt: "Create a sales invoice" },
      { label: "CFO Health Brief", prompt: "Generate a CFO executive brief and company health score" },
      { label: "Sales Dashboard", prompt: "Run the sales dashboard report" },
    ];
  }
  if (pathname.startsWith("/purchases") || pathname.startsWith("/spend")) {
    return [
      { label: "Vendor Bills & 3-Way Match", prompt: "List vendor bills and 3-way match status" },
      { label: "Record Vendor Bill", prompt: "Create a vendor bill" },
      { label: "Bills Payable", prompt: "Run bills payable report" },
      { label: "Scan Duplicate Bills", prompt: "Run anomaly scan" },
    ];
  }
  if (pathname.startsWith("/wms") || pathname.startsWith("/manufacturing")) {
    return [
      { label: "Low-Stock & Reorder Risks", prompt: "Show low stock items below reorder point" },
      { label: "Stock Valuation", prompt: "List items and stock valuation" },
      { label: "Manufacturing & BOMs", prompt: "Show manufacturing and production orders overview" },
      { label: "ABC Pareto Report", prompt: "Run ABC analysis report" },
    ];
  }
  if (pathname.startsWith("/payroll")) {
    return [
      { label: "People Directory", prompt: "List all employees and people" },
      { label: "Payroll Runs", prompt: "Show payroll runs register" },
      { label: "Stage Payroll Run", prompt: "Run payroll for this month" },
      { label: "CFO Health Brief", prompt: "Generate a CFO executive brief" },
    ];
  }
  return [
    { label: "CFO Health & Guidance Brief", prompt: "Generate a CFO executive brief and company health score" },
    { label: "P&L & Indirect Cash Flow", prompt: "Show financial statements, P&L, balance sheet and indirect cash flow" },
    { label: "Post Balanced Voucher", prompt: "Post a journal voucher" },
    { label: "Overdue Invoices", prompt: "Show overdue sales invoices" },
    { label: "Low-Stock Risks", prompt: "Show low stock items" },
    { label: "List My Companies", prompt: "List all my companies" },
  ];
}

export function PrimeBotWorkspace({
  mode = "page",
  onCloseDrawer,
}: {
  mode?: "drawer" | "page";
  onCloseDrawer?: () => void;
}) {
  const { organization, fiscalYears, activeFiscalYearId, activeTaxRegime, uxMode } = useErp();
  const pathname = usePathname();
  const activeFy = fiscalYears.find((f) => f.id === activeFiscalYearId);
  const regimeLabel = TAX_REGIMES[activeTaxRegime]?.shortLabel ?? activeTaxRegime;

  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [engineMode, setEngineMode] = useState<"DETERMINISTIC" | "GEMINI_BYOK">("DETERMINISTIC");
  const [error, setError] = useState<string | null>(null);

  const [attachments, setAttachments] = useState<BotAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messageStreamRef = useRef<HTMLDivElement | null>(null);

  // Per-session BYOK Gemini Key (stored in sessionStorage only — never sent to DB)
  const [byokOpen, setByokOpen] = useState(false);
  const [byokKey, setByokKey] = useState("");
  const [byokInput, setByokInput] = useState("");

  const [actionStatuses, setActionStatuses] = useState<
    Record<string, { status: string; summary?: string; error?: string; href?: string; busy?: boolean }>
  >({});

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(SESSION_KEY_STORAGE) ?? "";
      if (saved) {
        setByokKey(saved);
        setByokInput(saved);
        setEngineMode("GEMINI_BYOK");
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const res = await fetch("/api/bot/sessions");
      if (res.ok) {
        const data = await res.json();
        setSessions(data.sessions ?? []);
      }
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const selectSession = useCallback(async (sessionId: string) => {
    setActiveSessionId(sessionId);
    setMessagesLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/bot/sessions?sessionId=${encodeURIComponent(sessionId)}`);
      if (res.ok) {
        const data = await res.json();
        const loaded: ChatMessageItem[] = (data.session?.messages ?? []).map(
          (m: {
            id: string;
            role: ChatMessageItem["role"];
            content: string;
            blocksJson?: GenerativeBlock[];
            attachmentsJson?: ChatMessageItem["attachments"];
            createdAt?: string;
          }) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            blocks: Array.isArray(m.blocksJson) ? m.blocksJson : undefined,
            attachments: Array.isArray(m.attachmentsJson) ? m.attachmentsJson : undefined,
            createdAt: m.createdAt,
          })
        );
        setMessages(loaded);
        if (data.session?.pendingActions) {
          const map: typeof actionStatuses = {};
          for (const pa of data.session.pendingActions) {
            map[pa.id] = {
              status: pa.status,
              summary: pa.resultJson?.summary,
              href: pa.resultJson?.resultHref,
              error: pa.errorMessage ?? undefined,
            };
          }
          setActionStatuses((prev) => ({ ...prev, ...map }));
        }
      }
    } finally {
      setMessagesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (messages.length === 0 && !sending) return;
    const container = messageStreamRef.current;
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  const handleFiles = useCallback(async (fileList: FileList | File[]) => {
    setError(null);
    const files = Array.from(fileList).slice(0, 2);
    const next: BotAttachment[] = [];

    for (const file of files) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError(
          `"${file.name}" (${(file.size / 1_000_000).toFixed(2)} MB) exceeds the 2.5 MB serverless attachment cap.`
        );
        continue;
      }

      const isBinary =
        file.type.startsWith("image/") ||
        file.type === "application/pdf" ||
        /\.(png|jpe?g|webp|pdf)$/i.test(file.name);

      if (isBinary) {
        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result ?? "");
            resolve(res.includes(",") ? res.split(",")[1] : res);
          };
          reader.onerror = () => reject(new Error("Failed to read file"));
          reader.readAsDataURL(file);
        });
        next.push({
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          base64Data,
        });
      } else {
        const textContent = await file.text();
        next.push({
          name: file.name,
          mimeType: file.type || "text/plain",
          sizeBytes: file.size,
          textContent,
        });
      }
    }

    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next].slice(0, 3));
    }
  }, []);

  const sendMessage = useCallback(
    async (
      text: string,
      opts?: {
        confirmedCompanyId?: string;
        structuredToolSubmission?: { toolName: string; args: Record<string, unknown> };
      }
    ) => {
      const trimmed = text.trim();
      if (!trimmed && attachments.length === 0) return;

      const userPrompt = trimmed || `Parse and verify uploaded file: ${attachments.map((a) => a.name).join(", ")}`;
      setSending(true);
      setError(null);

      const optimisticUser: ChatMessageItem = {
        id: `local-${Date.now()}`,
        role: "USER",
        content: userPrompt,
        attachments: attachments.map((a) => ({
          name: a.name,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
        })),
      };
      setMessages((prev) => [...prev, optimisticUser]);
      setPrompt("");
      const sentAttachments = [...attachments];
      setAttachments([]);

      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (byokKey.trim()) {
          headers["x-primecore-gemini-key"] = byokKey.trim();
        }

        const res = await fetch("/api/bot/chat", {
          method: "POST",
          headers,
          body: JSON.stringify({
            sessionId: activeSessionId,
            prompt: userPrompt,
            contextRoute: pathname,
            fiscalYearCode: activeFy?.code,
            confirmedCompanyId: opts?.confirmedCompanyId,
            attachments: sentAttachments.length > 0 ? sentAttachments : undefined,
            structuredToolSubmission: opts?.structuredToolSubmission,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error ?? "PrimeBot request failed");
        }

        setActiveSessionId(data.sessionId);
        setEngineMode(data.mode ?? "DETERMINISTIC");
        setMessages((prev) => [
          ...prev,
          {
            id: data.messageId ?? `assistant-${Date.now()}`,
            role: "ASSISTANT",
            content: data.content,
            blocks: Array.isArray(data.blocks) ? data.blocks : undefined,
          },
        ]);
        loadSessions();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to reach PrimeBot");
      } finally {
        setSending(false);
      }
    },
    [activeFy?.code, activeSessionId, attachments, byokKey, loadSessions, pathname]
  );

  const handleDecideAction = useCallback(
    async (pendingActionId: string, decision: "APPROVE" | "REJECT") => {
      setActionStatuses((prev) => ({
        ...prev,
        [pendingActionId]: { ...(prev[pendingActionId] ?? { status: "PENDING" }), busy: true, error: undefined },
      }));
      try {
        const res = await fetch(`/api/bot/actions/${encodeURIComponent(pendingActionId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error ?? "Action failed");
        }
        setActionStatuses((prev) => ({
          ...prev,
          [pendingActionId]: {
            status: data.status,
            summary: data.summary,
            href: data.resultHref,
            busy: false,
          },
        }));
        if (data.data?.requiresSessionRefresh) {
          setTimeout(() => window.location.reload(), 600);
        }
      } catch (err) {
        setActionStatuses((prev) => ({
          ...prev,
          [pendingActionId]: {
            status: "PENDING",
            error: err instanceof Error ? err.message : "Commit failed",
            busy: false,
          },
        }));
      }
    },
    []
  );

  async function handleDeleteSession(id: string) {
    const res = await fetch(`/api/bot/sessions?sessionId=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      if (activeSessionId === id) {
        setActiveSessionId(null);
        setMessages([]);
      }
      loadSessions();
    }
  }

  function saveByokKey(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = byokInput.trim();
    setByokKey(cleaned);
    try {
      if (cleaned) {
        window.sessionStorage.setItem(SESSION_KEY_STORAGE, cleaned);
        setEngineMode("GEMINI_BYOK");
      } else {
        window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
        setEngineMode("DETERMINISTIC");
      }
    } catch {
      // ignore
    }
    setByokOpen(false);
  }

  const starterPrompts = useMemo(() => getRouteStarterPrompts(pathname), [pathname]);

  const callbacks = useMemo(
    () => ({
      onSendPrompt: (p: string, opts?: { confirmedCompanyId?: string }) => sendMessage(p, opts),
      onSubmitForm: (toolName: string, args: Record<string, unknown>, label: string) =>
        sendMessage(`Submit ${label}`, { structuredToolSubmission: { toolName, args } }),
      onDecideAction: handleDecideAction,
      actionStatuses,
    }),
    [actionStatuses, handleDecideAction, sendMessage]
  );

  return (
    <div
      className={cn(
        "flex min-h-0 overflow-hidden",
        mode === "page"
          ? cn(
              "rounded-xl border border-border bg-card shadow-sm",
              uxMode === "POWER"
                ? "h-[calc(100vh-15.5rem)] min-h-[420px]"
                : "h-[calc(100vh-13.5rem)] min-h-[460px]"
            )
          : "h-full flex-1 flex-col bg-background"
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          handleFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Left Thread History Rail (Page Mode only) */}
      {mode === "page" && (
        <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-sidebar md:flex">
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Sessions
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                setActiveSessionId(null);
                setMessages([]);
                setError(null);
              }}
            >
              <MessageSquarePlus className="mr-1 h-3 w-3" />
              New
            </Button>
          </div>
          <div className="erp-scroll flex-1 space-y-1 overflow-y-auto p-2">
            {sessionsLoading ? (
              <div className="space-y-2 p-1">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : sessions.length === 0 ? (
              <div className="px-2 py-6 text-center text-xs text-muted-foreground">
                Start a conversation to persist threads in Neon Postgres.
              </div>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  className={cn(
                    "group flex items-center justify-between gap-1 rounded-md px-2.5 py-2 text-xs transition-colors",
                    activeSessionId === s.id
                      ? "bg-primary/10 font-medium text-primary dark:bg-primary/15 dark:text-indigo-300"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  <button
                    type="button"
                    onClick={() => selectSession(s.id)}
                    className="min-w-0 flex-1 truncate text-left"
                    title={s.title}
                  >
                    {s.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSession(s.id)}
                    aria-label={`Delete session ${s.title}`}
                    className="opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Main Conversation Column */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Pinned Company / FY / Tax Regime Scope Strip */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <Building2 className="h-3.5 w-3.5 text-primary" />
              <span>{organization.name}</span>
            </span>
            <Badge variant="outline" className="font-mono text-[10px]">
              {organization.baseCurrencyCode}
            </Badge>
            {activeFy && (
              <Badge variant="outline" className="font-mono text-[10px]">
                {activeFy.code}
              </Badge>
            )}
            <Badge variant="outline" className="text-[10px]">
              {regimeLabel}
            </Badge>
            <Badge variant={engineMode === "GEMINI_BYOK" ? "default" : "success"} className="text-[10px]">
              {engineMode === "GEMINI_BYOK" ? "Gemini BYOK" : "Free Zero-Key Engine"}
            </Badge>
          </div>

          <div className="flex items-center gap-1.5">
            {mode === "drawer" && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setActiveSessionId(null);
                  setMessages([]);
                }}
                title="Start new conversation"
              >
                <MessageSquarePlus className="mr-1 h-3.5 w-3.5" />
                New
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant={byokKey ? "default" : "outline"}
              onClick={() => setByokOpen((v) => !v)}
              title="Configure optional session-only BYOK Gemini API key"
            >
              <KeyRound className="mr-1 h-3 w-3" />
              {byokKey ? "BYOK Key Active" : "BYOK Key"}
            </Button>
            {mode === "drawer" && (
              <Link
                href="/intelligence/assistant"
                onClick={onCloseDrawer}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-accent"
              >
                Full View
                <ExternalLink className="h-3 w-3" />
              </Link>
            )}
          </div>
        </div>

        {/* Optional Per-Session BYOK Gemini Key Bar */}
        {byokOpen && (
          <form
            onSubmit={saveByokKey}
            className="shrink-0 space-y-2 border-b border-border bg-card px-4 py-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <Label htmlFor="primebot-byok-key">
                Optional Session-Only Gemini API Key (BYOK)
              </Label>
              <a
                href="https://aistudio.google.com/app/api-keys"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] font-medium text-primary underline"
              >
                Get free key at Google AI Studio
              </a>
            </div>
            <div className="flex items-center gap-2">
              <Input
                id="primebot-byok-key"
                type="password"
                value={byokInput}
                onChange={(e) => setByokInput(e.target.value)}
                placeholder="AIza... (leave blank for 100% free zero-key engine)"
                className="h-8 font-mono text-xs"
              />
              <Button type="submit" size="sm">
                Apply
              </Button>
              {byokKey && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setByokInput("");
                    setByokKey("");
                    setEngineMode("DETERMINISTIC");
                    try {
                      window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
                    } catch {
                      // ignore
                    }
                    setByokOpen(false);
                  }}
                >
                  Clear
                </Button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Sent strictly via request header (<code className="font-mono">x-primecore-gemini-key</code>) for this browser tab only — never logged or persisted to Postgres.
            </p>
          </form>
        )}

        {/* Drag-and-Drop Overlay */}
        {isDragging && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-primary/10 backdrop-blur-[1px]">
            <div className="rounded-xl border-2 border-dashed border-primary bg-card px-6 py-4 text-center shadow-lg">
              <Upload className="mx-auto h-6 w-6 text-primary" />
              <div className="mt-1.5 text-sm font-semibold text-foreground">
                Drop CSV, JSON, Tally XML, Invoice PDF or Receipt Image
              </div>
              <div className="text-xs text-muted-foreground">
                Parsed in memory (up to 2.5 MB) with multi-company verification
              </div>
            </div>
          </div>
        )}

        {/* Message Stream */}
        <div ref={messageStreamRef} className="erp-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {messagesLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-14 w-3/4" />
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-14 w-2/3" />
            </div>
          ) : messages.length === 0 ? (
            <div className="mx-auto max-w-2xl space-y-5 py-6">
              <div className="flex flex-col items-center text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-primary/20 dark:text-indigo-300">
                  <Sparkles className="h-5 w-5" />
                </div>
                <h2 className="mt-3 text-base font-semibold tracking-tight text-foreground">
                  PrimeBot Autonomous ERP Copilot
                </h2>
                <p className="mt-1 max-w-lg text-xs text-muted-foreground">
                  Ask anything across all 14 ERP modules, upload invoices/CSVs/Tally XML for verified ingestion, run CFO analytics &amp; health scoring, or export formatted CSV/Excel/PDF reports. Every write previews Dr/Cr &amp; company scope before posting.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {starterPrompts.map((sp) => (
                  <button
                    key={sp.label}
                    type="button"
                    onClick={() => sendMessage(sp.prompt)}
                    className="flex flex-col items-start rounded-lg border border-border bg-background p-3 text-left transition-colors hover:border-primary/50 hover:bg-accent/60"
                  >
                    <span className="text-xs font-semibold text-foreground">{sp.label}</span>
                    <span className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                      {sp.prompt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={cn(
                  "flex flex-col gap-2",
                  msg.role === "USER" ? "items-end" : "items-start"
                )}
              >
                <div
                  className={cn(
                    "max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-5",
                    msg.role === "USER"
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-background text-foreground"
                  )}
                >
                  <div className="whitespace-pre-wrap">
                    {msg.role === "USER" ? msg.content : <InlineMarkdown text={msg.content} />}
                  </div>
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {msg.attachments.map((att, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 rounded bg-black/15 px-2 py-0.5 text-[10px]"
                        >
                          <Paperclip className="h-3 w-3" />
                          {att.name} ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {msg.blocks && msg.blocks.length > 0 && (
                  <div className="w-full space-y-3">
                    {msg.blocks.map((block, bIdx) => (
                      <GenerativeBlockRenderer
                        key={`${msg.id}-b-${bIdx}`}
                        block={block}
                        callbacks={callbacks}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="space-y-2 rounded-xl border border-border bg-background p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-primary">
                <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                <span>Analyzing {organization.name} ledgers &amp; guardrails...</span>
              </div>
              <Skeleton className="h-3 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="shrink-0 border-t border-border bg-card p-3">
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((att, i) => (
                <span
                  key={`${att.name}-${i}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-0.5 text-[11px] text-foreground"
                >
                  <Paperclip className="h-3 w-3 text-primary" />
                  <span className="max-w-[160px] truncate">{att.name}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {Math.max(1, Math.round(att.sizeBytes / 1024))}KB
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(prompt);
            }}
            className="flex items-end gap-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".csv,.json,.xml,.txt,.pdf,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  handleFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-9 w-9 shrink-0"
              onClick={() => fileInputRef.current?.click()}
              title="Attach CSV, JSON, Tally XML, Invoice PDF or Receipt Image (max 2.5 MB)"
              aria-label="Attach file"
            >
              <Paperclip className="h-4 w-4" />
            </Button>

            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onPaste={(e) => {
                if (e.clipboardData.files?.length) {
                  e.preventDefault();
                  handleFiles(e.clipboardData.files);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage(prompt);
                }
              }}
              aria-label="Ask PrimeBot"
              placeholder={
                mode === "drawer"
                  ? `Ask PrimeBot about ${organization.name}, upload files, or request a CFO brief...`
                  : `Ask PrimeBot about ${organization.name}, post a voucher, upload a CSV/invoice, or request a CFO brief...`
              }
              className="max-h-28 min-h-[52px] flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-xs leading-5 text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />

            <Button
              type="submit"
              size="sm"
              className="h-9 shrink-0 px-3"
              disabled={sending || (!prompt.trim() && attachments.length === 0)}
            >
              <Send className="mr-1.5 h-3.5 w-3.5" />
              Send
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
