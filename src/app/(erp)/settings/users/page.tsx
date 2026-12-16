"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("ACCOUNTANT");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/users");
    const d = await res.json();
    if (res.ok) setUsers(d.users ?? []);
    else setError(d.error ?? "Permission denied");
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
    await load();
  }

  async function handleUpdateUser(userId: string, patch: { role?: string; isActive?: boolean }) {
    await fetch("/api/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, ...patch }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Team Users & Role-Based Access Control (RBAC)</h1>

      {error && (
        <div className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Add Organization User</CardTitle>
          <CardDescription>Assign fine-grained 9-role ERP access (Accountant, Warehouse, POS Cashier, Production, HR, etc.)</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateUser} className="grid gap-3 md:grid-cols-5">
            <Input required placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            <Input required type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input required type="password" placeholder="Min 8-char password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
            <Button type="submit">Create User</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Organization Members ({users.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {users.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
              <div>
                <div className="font-semibold">
                  {u.fullName} ({u.email})
                </div>
                <div className="text-muted-foreground">
                  Last Login: {u.lastLoginAt ? u.lastLoginAt.slice(0, 19).replace("T", " ") : "Never"}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  value={u.role}
                  onChange={(e) => handleUpdateUser(u.id, { role: e.target.value })}
                  className="h-8 w-40 text-xs"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
                <Badge variant={u.isActive ? "success" : "destructive"}>
                  {u.isActive ? "ACTIVE" : "DISABLED"}
                </Badge>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleUpdateUser(u.id, { isActive: !u.isActive })}
                >
                  {u.isActive ? "Disable" : "Activate"}
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
