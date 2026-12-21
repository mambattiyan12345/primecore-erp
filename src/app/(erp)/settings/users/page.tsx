"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, Shield, UserCheck, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { formatDateTimeShort, humanizeEnum } from "@/lib/ui/formatters";

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

const ROLES = [
  "OWNER",
  "ADMIN",
  "ACCOUNTANT",
  "HR_PAYROLL",
  "PRODUCTION",
  "WAREHOUSE",
  "CASHIER_POS",
  "STAFF",
  "VIEWER",
];

export default function UsersSettingsPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("ACCOUNTANT");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/users");
      const d = await res.json();
      if (res.ok) setUsers(d.users ?? []);
      else setError(d.error ?? "Permission denied");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, fullName, password, role }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? "Failed to add user");
        return;
      }
      setEmail("");
      setFullName("");
      setPassword("");
      setDrawerOpen(false);
      setMessage("Team member added successfully.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateUser(
    userId: string,
    patch: { role?: string; isActive?: boolean }
  ) {
    setError(null);
    const res = await fetch("/api/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, ...patch }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "Failed to update user");
      return;
    }
    await load();
  }

  const activeCount = useMemo(() => users.filter((u) => u.isActive).length, [users]);
  const adminCount = useMemo(
    () => users.filter((u) => u.role === "OWNER" || u.role === "ADMIN").length,
    [users]
  );

  const columns: ColumnDef<UserRow>[] = [
    {
      accessorKey: "fullName",
      header: "Member",
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.fullName}</div>
          <div className="text-[11px] text-muted-foreground">{row.original.email}</div>
        </div>
      ),
    },
    {
      accessorKey: "role",
      header: "Role",
      cell: ({ row }) => (
        <Select
          aria-label={`Role for ${row.original.fullName}`}
          value={row.original.role}
          onChange={(e) => handleUpdateUser(row.original.id, { role: e.target.value })}
          className="h-8 w-44 text-xs"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {humanizeEnum(r)}
            </option>
          ))}
        </Select>
      ),
    },
    {
      accessorKey: "isActive",
      header: "Status",
      cell: ({ row }) => (
        <Badge variant={row.original.isActive ? "success" : "destructive"} dot>
          {row.original.isActive ? "Active" : "Disabled"}
        </Badge>
      ),
    },
    {
      accessorKey: "lastLoginAt",
      header: "Last Login",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {row.original.lastLoginAt ? formatDateTimeShort(row.original.lastLoginAt) : "Never"}
        </span>
      ),
    },
    {
      id: "action",
      header: "Access",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => (
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            handleUpdateUser(row.original.id, { isActive: !row.original.isActive })
          }
        >
          {row.original.isActive ? "Disable" : "Activate"}
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Team Users & RBAC"
        description="Manage organization members and assign fine-grained 9-role ERP access permissions."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {users.length} members
            </Badge>
          ) : null
        }
        actions={
          <Button type="button" size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add User
          </Button>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Total Members</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {users.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Provisioned accounts</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Active Users</CardTitle>
              <UserCheck className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {activeCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {users.length - activeCount} disabled
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Owners &amp; Admins</CardTitle>
              <Shield className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {adminCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Privileged access holders</p>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={users}
        loading={loading}
        searchPlaceholder="Search members by name, email, or role..."
        emptyTitle="No team members found"
        emptyDescription="Invite accountants, warehouse managers, cashiers, or viewers with role-scoped access."
        emptyAction={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add User
          </Button>
        }
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Add Organization User"
        description="Provision a new member with fine-grained role-based access."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="add-user-form" size="sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create User"}
            </Button>
          </>
        }
      >
        <form id="add-user-form" onSubmit={handleCreateUser} className="space-y-4">
          <Field label="Full Name" htmlFor="usr-name" required>
            <Input
              id="usr-name"
              required
              placeholder="e.g. Priya Nair"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </Field>
          <Field label="Work Email" htmlFor="usr-email" required>
            <Input
              id="usr-email"
              required
              type="email"
              placeholder="priya@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Temporary Password" htmlFor="usr-pass" required hint="Minimum 8 characters">
            <Input
              id="usr-pass"
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label="ERP Role" htmlFor="usr-role">
            <Select id="usr-role" value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {humanizeEnum(r)}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
