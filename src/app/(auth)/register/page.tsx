"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Eye, EyeOff, Landmark, Layers, ShieldCheck } from "lucide-react";
import { Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function RegisterPage() {
  const router = useRouter();
  const [organizationName, setOrganizationName] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [baseCurrencyCode, setBaseCurrencyCode] = useState("INR");
  const [activeTaxRegime, setActiveTaxRegime] = useState("INDIA_GST");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationName,
          fullName,
          email,
          password,
          baseCurrencyCode,
          activeTaxRegime,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Registration failed");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Network error during registration");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-2">
      {/* Left Brand Panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-zinc-800 bg-zinc-950 p-10 text-zinc-50 lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              "radial-gradient(600px circle at 25% 20%, rgba(99, 91, 255, 0.35), transparent 60%), radial-gradient(500px circle at 80% 80%, rgba(16, 185, 129, 0.16), transparent 55%)",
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
              Instant Provisioning
            </p>
            <h2 className="text-3xl font-semibold leading-tight tracking-tight text-white">
              Launch your complete ERP ledger in seconds.
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              Every new workspace initializes with a compliant Chart of Accounts, active Fiscal
              Year, numbering series, and RBAC owner controls.
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {[
              {
                icon: BookOpen,
                title: "Pre-Built Schedule III Chart of Accounts",
                desc: "28 hierarchical accounting groups and core control ledgers ready out of the box.",
              },
              {
                icon: Layers,
                title: "End-to-End Operations Connected",
                desc: "Sales, Procurement, Inventory Valuation, BOM Manufacturing, and Payroll.",
              },
              {
                icon: ShieldCheck,
                title: "Zero Vendor Lock-In",
                desc: "Full JSON/ZIP backup, Tally & Zoho importers, and open audit logs.",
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
          PrimeCore ERP · Ready for Production Accounting
        </div>
      </div>

      {/* Right Registration Panel */}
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
              Create your organization
            </h1>
            <p className="text-xs text-muted-foreground">
              Provisions your company, Schedule III Chart of Accounts, and opening Fiscal Year.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <Field label="Company / Organization Name" htmlFor="reg-org" required>
              <Input
                id="reg-org"
                required
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                placeholder="Acme Manufacturing Pvt. Ltd."
              />
            </Field>

            <Field label="Owner Full Name" htmlFor="reg-name" required>
              <Input
                id="reg-name"
                required
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Aarav Sharma"
              />
            </Field>

            <Field label="Admin Email" htmlFor="reg-email" required>
              <Input
                id="reg-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@company.com"
              />
            </Field>

            <Field label="Password" htmlFor="reg-password" hint="Minimum 8 characters" required>
              <div className="relative">
                <Input
                  id="reg-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={8}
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

            <div className="grid grid-cols-2 gap-3">
              <Field label="Base Currency" htmlFor="reg-curr">
                <Select
                  id="reg-curr"
                  value={baseCurrencyCode}
                  onChange={(e) => setBaseCurrencyCode(e.target.value)}
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                  <option value="GBP">GBP (£)</option>
                  <option value="EUR">EUR (€)</option>
                </Select>
              </Field>

              <Field label="Tax Regime" htmlFor="reg-regime">
                <Select
                  id="reg-regime"
                  value={activeTaxRegime}
                  onChange={(e) => setActiveTaxRegime(e.target.value)}
                >
                  <option value="INDIA_GST">India GST</option>
                  <option value="US_SALES_TAX">US Sales Tax</option>
                  <option value="UK_EU_VAT">UK / EU VAT</option>
                  <option value="GLOBAL_CUSTOM">Global Custom</option>
                </Select>
              </Field>
            </div>

            <Button type="submit" size="lg" className="mt-1 w-full" disabled={loading}>
              {loading ? "Provisioning workspace..." : "Create Workspace"}
            </Button>
          </form>

          <p className="text-center text-xs text-muted-foreground">
            Already registered?{" "}
            <Link href="/login" className="font-medium text-primary hover:underline">
              Sign In
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
