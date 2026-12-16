"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface Godown {
  id: string;
  code: string;
  name: string;
  zones: Array<{ id: string; code: string; name: string }>;
  bins: Array<{ id: string; binCode: string; capacity: string; zone: { name: string } | null }>;
}

export default function GodownsPage() {
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [selectedGodownId, setSelectedGodownId] = useState("");
  const [zoneCode, setZoneCode] = useState("");
  const [zoneName, setZoneName] = useState("");
  const [selectedZoneId, setSelectedZoneId] = useState("");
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

  async function handleAddZone(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/wms/godowns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "ZONE", godownId: selectedGodownId, code: zoneCode, name: zoneName }),
    });
    if (res.ok) {
      setZoneCode("");
      setZoneName("");
      await load();
    }
  }

  async function handleAddBin(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/wms/godowns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "BIN", godownId: selectedGodownId, zoneId: selectedZoneId || null, binCode }),
    });
    if (res.ok) {
      setBinCode("");
      await load();
    }
  }

  const activeZones = godowns.find((g) => g.id === selectedGodownId)?.zones ?? [];

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Godowns (Warehouses), Zones &amp; Storage Bins</h1>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Create Godown</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleAddGodown} className="grid gap-2 grid-cols-3 text-xs">
              <Input required placeholder="Code" value={code} onChange={(e) => setCode(e.target.value)} />
              <Input required placeholder="Godown Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Button type="submit">Add</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Create Storage Zone</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleAddZone} className="grid gap-2 grid-cols-4 text-xs">
              <Select value={selectedGodownId} onChange={(e) => setSelectedGodownId(e.target.value)}>
                {godowns.map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
              </Select>
              <Input required placeholder="Z-COLD" value={zoneCode} onChange={(e) => setZoneCode(e.target.value)} />
              <Input required placeholder="Cold / Bulk Zone" value={zoneName} onChange={(e) => setZoneName(e.target.value)} />
              <Button type="submit" variant="outline">Add Zone</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Add Storage Bin</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleAddBin} className="grid gap-2 grid-cols-4 text-xs">
              <Select value={selectedGodownId} onChange={(e) => setSelectedGodownId(e.target.value)}>
                {godowns.map((g) => <option key={g.id} value={g.id}>{g.code}</option>)}
              </Select>
              <Select value={selectedZoneId} onChange={(e) => setSelectedZoneId(e.target.value)}>
                <option value="">No Zone</option>
                {activeZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
              </Select>
              <Input required placeholder="BIN-C1" value={binCode} onChange={(e) => setBinCode(e.target.value)} />
              <Button type="submit">Add Bin</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {godowns.map((g) => (
          <Card key={g.id}>
            <CardHeader>
              <CardTitle className="text-sm">{g.code} — {g.name}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div>Zones: {g.zones.map((z) => z.name).join(", ") || "None"}</div>
              <div className="flex flex-wrap gap-1.5">
                {g.bins.map((b) => (
                  <Badge key={b.id} variant="outline">
                    {b.binCode}{b.zone ? ` (${b.zone.name})` : ""}
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
