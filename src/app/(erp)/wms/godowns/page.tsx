"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface Godown {
  id: string;
  code: string;
  name: string;
  bins: Array<{ id: string; binCode: string; capacity: string }>;
}

export default function GodownsPage() {
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [selectedGodownId, setSelectedGodownId] = useState("");
  const [binCode, setBinCode] = useState("");

  async function load() {
    const res = await fetch("/api/wms/godowns");
    if (res.ok) {
      const data = await res.json();
      setGodowns(data.godowns ?? []);
      if (!selectedGodownId && data.godowns?.[0]) setSelectedGodownId(data.godowns[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleAddGodown(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/wms/godowns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, name }),
    });
    if (res.ok) {
      setCode("");
      setName("");
      await load();
    }
  }

  async function handleAddBin(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/wms/godowns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "BIN", godownId: selectedGodownId, binCode }),
    });
    if (res.ok) {
      setBinCode("");
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Godowns (Warehouses) & Storage Bins</h1>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Create Godown</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddGodown} className="grid gap-3 md:grid-cols-3">
              <Input required placeholder="Code (GDN-BLR)" value={code} onChange={(e) => setCode(e.target.value)} />
              <Input required placeholder="Godown Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Button type="submit">Add Godown</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Add Storage Bin</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddBin} className="grid gap-3 md:grid-cols-3">
              <Select value={selectedGodownId} onChange={(e) => setSelectedGodownId(e.target.value)}>
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>{g.code} — {g.name}</option>
                ))}
              </Select>
              <Input required placeholder="Bin Code (BIN-C1)" value={binCode} onChange={(e) => setBinCode(e.target.value)} />
              <Button type="submit">Add Bin</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {godowns.map((g) => (
          <Card key={g.id}>
            <CardHeader>
              <CardTitle>{g.code} — {g.name}</CardTitle>
              <CardDescription>{g.bins.length} configured bins</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {g.bins.map((b) => (
                <Badge key={b.id} variant="outline">{b.binCode}</Badge>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
