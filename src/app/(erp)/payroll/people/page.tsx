"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";

interface PersonRow {
  id: string;
  employeeCode: string;
  fullName: string;
  workerType: string;
  monthlyCtcOrFee: string;
  epfApplicable: boolean;
  epfWageCeiling: string;
  contractorTdsRatePct: string;
}

export default function PeoplePage() {
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [employeeCode, setEmployeeCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [workerType, setWorkerType] = useState("EMPLOYEE");
  const [monthlyCtcOrFee, setMonthlyCtcOrFee] = useState("60000");

  async function load() {
    const res = await fetch("/api/payroll/people");
    if (res.ok) {
      const data = await res.json();
      setPeople(data.people ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/payroll/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeCode,
        fullName,
        workerType,
        dateOfJoining: new Date().toISOString().slice(0, 10),
        monthlyCtcOrFee,
        epfWageCeiling: "25000",
      }),
    });
    if (res.ok) {
      setEmployeeCode("");
      setFullName("");
      await load();
    }
  }

  const columns: ColumnDef<PersonRow>[] = [
    { accessorKey: "employeeCode", header: "Code" },
    { accessorKey: "fullName", header: "Name" },
    { accessorKey: "workerType", header: "Category", cell: ({ row }) => <Badge variant="outline">{row.original.workerType}</Badge> },
    { accessorKey: "monthlyCtcOrFee", header: "Monthly CTC / Fee" },
    { accessorKey: "epfWageCeiling", header: "EPF Ceiling" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Unified Workforce (Employees, Contractors, Salespersons & Workers)</h1>
        <p className="text-xs text-muted-foreground">Default India statutory EPF wage ceiling set to ₹25,000</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Onboard Person</CardTitle>
          <CardDescription>Unified directory across payroll, commission, and shopfloor labor</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-5">
            <Input required placeholder="Code (EMP-002)" value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} />
            <Input required placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            <Select value={workerType} onChange={(e) => setWorkerType(e.target.value)}>
              <option value="EMPLOYEE">Employee</option>
              <option value="CONTRACTOR">Contractor</option>
              <option value="SALESPERSON">Salesperson</option>
              <option value="SHOPFLOOR_WORKER">Shopfloor Worker</option>
            </Select>
            <Input required placeholder="Monthly CTC / Fee" value={monthlyCtcOrFee} onChange={(e) => setMonthlyCtcOrFee(e.target.value)} />
            <Button type="submit">Add Person</Button>
          </form>
        </CardContent>
      </Card>

      <DataGrid columns={columns} data={people} searchPlaceholder="Search workforce..." />
    </div>
  );
}
