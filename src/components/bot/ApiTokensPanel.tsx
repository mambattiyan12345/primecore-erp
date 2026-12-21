"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Plus, ShieldCheck, Terminal, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

interface ApiTokenEntry {
  id: string;
  name: string;
  tokenPrefix: string;
  scopesJson: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  user?: { fullName: string; email: string };
}

const ALL_SCOPES = [
  { id: "mcp:read", label: "Read ERP & Analytics (mcp:read)" },
  { id: "mcp:stage_write", label: "Stage Dry-Run Previews (mcp:stage_write)" },
  { id: "mcp:commit", label: "Approve & Commit Actions (mcp:commit)" },
  { id: "mcp:export", label: "Export Reports (mcp:export)" },
] as const;

export function ApiTokensPanel() {
  const [tokens, setTokens] = useState<ApiTokenEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>(["mcp:read", "mcp:stage_write"]);
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [creating, setCreating] = useState(false);
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/api-tokens");
      if (res.ok) {
        const data = await res.json();
        setTokens(data.tokens ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTokens();
  }, [loadTokens]);

  function toggleScope(scopeId: string) {
    setSelectedScopes((prev) =>
      prev.includes(scopeId) ? prev.filter((s) => s !== scopeId) : [...prev, scopeId]
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNewRawToken(null);
    if (selectedScopes.length === 0) {
      setError("Select at least one token scope.");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/settings/api-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          scopes: selectedScopes,
          expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to create API token");
      }
      setNewRawToken(data.rawToken);
      setName("");
      await loadTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create API token");
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id: string) {
    const res = await fetch(`/api/settings/api-tokens?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await loadTokens();
    }
  }

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://primecore-erp.vercel.app";
  const companionCmd = `PRIMECORE_MCP_URL="${origin}/api/mcp" PRIMECORE_API_TOKEN="${newRawToken ?? "<YOUR_TOKEN>"}" python scripts/agy_erp_agent.py`;

  async function copyText(val: string) {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-primary" />
              <span>AI &amp; MCP API Tokens (Google Antigravity SDK Companion)</span>
            </CardTitle>
            <CardDescription>
              Issue SHA-256 hashed, scoped Bearer tokens to connect external Python Google Antigravity SDK agents to <code className="font-mono">/api/mcp</code>.
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-[10px]">
            Streamable HTTP MCP
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        {newRawToken && (
          <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
            <div className="flex items-center justify-between gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4" />
                Copy your new API token now — it will never be shown again!
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => copyText(newRawToken)}
              >
                {copied ? <Check className="mr-1 h-3 w-3" /> : <Copy className="mr-1 h-3 w-3" />}
                {copied ? "Copied" : "Copy Token"}
              </Button>
            </div>
            <code className="block break-all rounded bg-background px-2.5 py-1.5 font-mono text-[11px] text-foreground">
              {newRawToken}
            </code>
          </div>
        )}

        <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/25 p-3.5 md:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="mcp-token-name">Token Label</Label>
            <Input
              id="mcp-token-name"
              required
              placeholder="e.g. CFO Python Antigravity Agent"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="mcp-token-days">Expiry (Days)</Label>
            <Input
              id="mcp-token-days"
              type="number"
              min={1}
              max={365}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
              className="text-right tabular-nums"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" size="sm" className="w-full" disabled={creating}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {creating ? "Generating..." : "Generate Scoped Token"}
            </Button>
          </div>
          <div className="space-y-1.5 md:col-span-3">
            <Label>Allowed MCP Scopes</Label>
            <div className="flex flex-wrap gap-2">
              {ALL_SCOPES.map((s) => {
                const active = selectedScopes.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleScope(s.id)}
                    className={
                      active
                        ? "rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary dark:text-indigo-300"
                        : "rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
                    }
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>
        </form>

        {/* Active & Revoked Tokens Table */}
        <div className="overflow-hidden rounded-lg border border-border">
          {loading ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : tokens.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-muted-foreground">
              No MCP API tokens issued yet for this company.
            </div>
          ) : (
            <div className="erp-scroll overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead className="border-b border-border bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2">Label</th>
                    <th className="whitespace-nowrap px-3 py-2">Prefix</th>
                    <th className="whitespace-nowrap px-3 py-2">Scopes</th>
                    <th className="whitespace-nowrap px-3 py-2">Status</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {tokens.map((t) => (
                    <tr key={t.id}>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-foreground">{t.name}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted-foreground">
                        {t.tokenPrefix}••••
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {(Array.isArray(t.scopesJson) ? t.scopesJson : []).map((sc) => (
                            <Badge key={sc} variant="outline" className="font-mono text-[10px]">
                              {sc}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant={t.revokedAt ? "destructive" : "success"} dot>
                          {t.revokedAt ? "Revoked" : "Active"}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {!t.revokedAt && (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            onClick={() => handleRevoke(t.id)}
                          >
                            <Trash2 className="mr-1 h-3 w-3" />
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Ready-to-run Python Google Antigravity SDK Companion snippet */}
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-foreground">
              <Terminal className="h-3.5 w-3.5 text-primary" />
              Run Python Google Antigravity SDK Companion
            </span>
            <Button type="button" size="xs" variant="outline" onClick={() => copyText(companionCmd)}>
              <Copy className="mr-1 h-3 w-3" />
              Copy Command
            </Button>
          </div>
          <code className="erp-scroll block max-w-full overflow-x-auto whitespace-nowrap rounded bg-background px-2.5 py-2 font-mono text-[11px] text-foreground">
            {companionCmd}
          </code>
          <p className="text-[11px] text-muted-foreground">
            Supports hosted Gemini (<code className="font-mono">GEMINI_API_KEY</code>) or 100% free local Ollama/Gemma 4 (<code className="font-mono">USE_LOCAL_OPENAI=1</code>) with deny-by-default safety policies.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
