"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Globe2,
  Keyboard,
  Landmark,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Field, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("admin@primecore.local");
  const [password, setPassword] = useState("Admin@1234");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  async function handleLoadDemo() {
    setError(null);
    setInfo(null);
    setDemoLoading(true);
    try {
      const res = await fetch("/api/system/demo-seed", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Demo load failed");
      } else {
        setEmail(data.demoCredentials.email);
        setPassword(data.demoCredentials.password);
        setInfo("Demo company Apex Precision Industries loaded. Click Sign In to enter.");
      }
    } catch {
      setError("Failed to connect to database");
    } finally {
      setDemoLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Login failed");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Network error while signing in");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-2">
      {/* Left Brand & Value Panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-zinc-800 bg-zinc-950 p-10 text-zinc-50 lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              "radial-gradient(600px circle at 20% 15%, rgba(99, 91, 255, 0.35), transparent 60%), radial-gradient(500px circle at 85% 85%, rgba(16, 185, 129, 0.16), transparent 55%)",
          }}
        />
        <div className="relative z-10 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500 text-white shadow-sm">
            <Landmark className="h-4 w-4" />
          </div>
          <span className="text-base font-semibold tracking-tight">PrimeCore ERP</span>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <div className="space-y-2.5">
            <p className="text-xs font-medium uppercase tracking-widest text-indigo-400">
              Enterprise Cloud Ledger
            </p>
            <h2 className="text-3xl font-semibold leading-tight tracking-tight text-white">
              Precision double-entry accounting at keyboard speed.
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              Unified financials, Order-to-Cash, Procure-to-Pay, WMS, Manufacturing, and
              Payroll engineered on deterministic decimal precision.
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {[
              {
                icon: ShieldCheck,
                title: "Strict Double-Entry & MCA Audit Trail",
                desc: "Balanced base-currency ledgers, period locks, and immutable edit logs.",
              },
              {
                icon: Globe2,
                title: "Live 4-Regime Tax Architecture",
                desc: "Instant switching across India GST, US Sales Tax, UK/EU VAT, and Custom.",
              },
              {
                icon: Keyboard,
                title: "Modern SaaS + Power Keyboard Mode",
                desc: "Switch seamlessly between spacious modern workflows and F4–F10 speed.",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="flex items-start gap-3 rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3.5"
                >
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-500/15 text-indigo-400">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-zinc-100">{item.title}</div>
                    <div className="text-xs text-zinc-400">{item.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="relative z-10 text-xs text-zinc-500">
          PrimeCore ERP · Multi-Currency · Schedule III Compliant
        </div>
      </div>

      {/* Right Sign-In Panel */}
      <div className="flex flex-col items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 lg:hidden">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Landmark className="h-4 w-4" />
              </div>
              <span className="text-sm font-semibold tracking-tight text-foreground">
                PrimeCore ERP
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Sign in to your workspace
            </h1>
            <p className="text-xs text-muted-foreground">
              Enter your organization credentials to access your ledger and operations.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
              >
                {error}
              </div>
            )}
            {info && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{info}</span>
              </div>
            )}

            <Field label="Work Email" htmlFor="login-email" required>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@primecore.local"
              />
            </Field>

            <Field label="Password" htmlFor="login-password" required>
              <div className="relative">
                <Input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>

            <Button type="submit" size="lg" className="w-full" disabled={loading || demoLoading}>
              {loading ? "Signing in..." : "Sign In"}
            </Button>
          </form>

          <div className="relative">
            <div className="absolute inset-0 flex items-center" aria-hidden="true">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
              <span className="bg-background px-2 text-muted-foreground">Or explore demo data</span>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={loading || demoLoading}
            onClick={handleLoadDemo}
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            {demoLoading ? "Seeding demo workspace..." : "Load Demo Company (Apex Precision)"}
          </Button>

          <p className="text-center text-xs text-muted-foreground">
            New organization?{" "}
            <Link href="/register" className="font-medium text-primary hover:underline">
              Create Workspace
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
