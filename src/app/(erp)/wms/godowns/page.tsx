"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Boxes, Grid3x3, MapPin, Plus, Warehouse } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { formatQuantity } from "@/lib/ui/formatters";

interface Godown {
  id: string;
  code: string;
  name: string;
  zones: Array<{ id: string; code: string; name: string }>;
  bins: Array<{ id: string; binCode: string; capacity: string; zone: { name: string } | null }>;
}

interface FlatBinRow {
  id: string;
  binCode: string;
  capacity: string;
  godownCode: string;
  godownName: string;
  zoneName: string;
}

export default function GodownsPage() {
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [godownDrawerOpen, setGodownDrawerOpen] = useState(false);
  const [zoneDrawerOpen, setZoneDrawerOpen] = useState(false);
  const [binDrawerOpen, setBinDrawerOpen] = useState(false);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [selectedGodownId, setSelectedGodownId] = useState("");
  const [zoneCode, setZoneCode] = useState("");
  const [zoneName, setZoneName] = useState("");
  const [selectedZoneId, setSelectedZoneId] = useState("");
  const [binCode, setBinCode] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/wms/godowns");
      if (res.ok) {
        const data = await res.json();
        setGodowns(data.godowns ?? []);
        if (!selectedGodownId && data.godowns?.[0]) setSelectedGodownId(data.godowns[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleAddGodown(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/godowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, name }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to create godown");
        return;
      }
      setCode("");
      setName("");
      setGodownDrawerOpen(false);
      setMessage("Godown created.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddZone(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/godowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ZONE",
          godownId: selectedGodownId,
          code: zoneCode,
          name: zoneName,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to create zone");
        return;
      }
      setZoneCode("");
      setZoneName("");
      setZoneDrawerOpen(false);
      setMessage("Storage zone created.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddBin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/godowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "BIN",
          godownId: selectedGodownId,
          zoneId: selectedZoneId || null,
          binCode,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to add storage bin");
        return;
      }
      setBinCode("");
      setBinDrawerOpen(false);
      setMessage("Storage bin added.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const activeZones = godowns.find((g) => g.id === selectedGodownId)?.zones ?? [];

  const totalZones = useMemo(() => godowns.reduce((sum, g) => sum + g.zones.length, 0), [godowns]);
  const totalBins = useMemo(() => godowns.reduce((sum, g) => sum + g.bins.length, 0), [godowns]);
  const avgBinsPerGodown = godowns.length > 0 ? totalBins / godowns.length : 0;

  const flatBins: FlatBinRow[] = useMemo(
    () =>
      godowns.flatMap((g) =>
        g.bins.map((b) => ({
          id: b.id,
          binCode: b.binCode,
          capacity: b.capacity,
          godownCode: g.code,
          godownName: g.name,
          zoneName: b.zone?.name ?? "Unassigned",
        }))
      ),
    [godowns]
  );

  const binColumns: ColumnDef<FlatBinRow>[] = [
    {
      accessorKey: "binCode",
      header: "Bin Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.binCode}</span>
      ),
    },
    {
      accessorKey: "godownName",
      header: "Godown",
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.godownName}</div>
          <div className="font-mono text-[11px] text-muted-foreground">{row.original.godownCode}</div>
        </div>
      ),
    },
    {
      accessorKey: "zoneName",
      header: "Zone",
      cell: ({ row }) =>
        row.original.zoneName === "Unassigned" ? (
          <span className="text-xs text-muted-foreground">Unassigned</span>
        ) : (
          <Badge variant="secondary">{row.original.zoneName}</Badge>
        ),
    },
    {
      accessorKey: "capacity",
      header: "Capacity",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.capacity || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {row.original.capacity ? formatQuantity(row.original.capacity) : "—"}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Godowns, Zones & Bins"
        description="Configure multi-warehouse hierarchy with storage zones and bin-level locations for putaway and picking."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {godowns.length} {godowns.length === 1 ? "godown" : "godowns"}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={godowns.length === 0}
              onClick={() => {
                setError(null);
                setZoneDrawerOpen(true);
              }}
            >
              <MapPin className="h-3.5 w-3.5" />
              Add Zone
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={godowns.length === 0}
              onClick={() => {
                setError(null);
                setBinDrawerOpen(true);
              }}
            >
              <Grid3x3 className="h-3.5 w-3.5" />
              Add Bin
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setGodownDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Godown
            </Button>
          </>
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
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Godowns</span>
                <Warehouse className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(godowns.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Active warehouses</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Storage Zones</span>
                <MapPin className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(totalZones, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Bulk, cold, and rack zones</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Storage Bins</span>
                <Grid3x3 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(totalBins, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Tracked bin locations</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Avg Bins / Godown</span>
                <Boxes className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(avgBinsPerGodown, 1)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Average location density</p>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 2 }).map((_, idx) => (
            <Card key={idx}>
              <CardHeader>
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-32" />
              </CardHeader>
              <CardContent className="space-y-3">
                <Skeleton className="h-5 w-40" />
                <div className="flex gap-2">
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : godowns.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Warehouse className="h-4 w-4" />
            </div>
            <div className="text-sm font-medium text-foreground">No godowns configured</div>
            <p className="max-w-sm text-xs text-muted-foreground">
              Create your first warehouse to organize storage zones and bin locations.
            </p>
            <Button size="sm" className="mt-2" onClick={() => setGodownDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Godown
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {godowns.map((g) => (
            <Card key={g.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <CardTitle>{g.name}</CardTitle>
                    <CardDescription className="font-mono">{g.code}</CardDescription>
                  </div>
                  <Badge variant="secondary" className="tabular-nums">
                    {g.bins.length} {g.bins.length === 1 ? "bin" : "bins"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Zones ({g.zones.length})
                  </div>
                  {g.zones.length === 0 ? (
                    <p className="text-muted-foreground">No zones configured</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {g.zones.map((z) => (
                        <Badge key={z.id} variant="default">
                          {z.name}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Storage Bins ({g.bins.length})
                  </div>
                  {g.bins.length === 0 ? (
                    <p className="text-muted-foreground">No bins added</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {g.bins.map((b) => (
                        <Badge key={b.id} variant="outline" className="font-mono">
                          {b.binCode}
                          {b.zone ? ` · ${b.zone.name}` : ""}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">All Storage Bins</h2>
        <DataGrid
          columns={binColumns}
          data={flatBins}
          loading={loading}
          searchPlaceholder="Search bins by code, godown, or zone..."
          emptyTitle="No storage bins found"
          emptyDescription="Add a storage bin inside a godown to enable bin-level putaway and picking."
          emptyAction={
            godowns.length > 0 ? (
              <Button size="sm" onClick={() => setBinDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add Bin
              </Button>
            ) : undefined
          }
        />
      </div>

      <SlideOver
        open={godownDrawerOpen}
        onClose={() => setGodownDrawerOpen(false)}
        title="Create Godown"
        description="Register a new warehouse facility for inventory storage and transfers."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setGodownDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-godown-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Create Godown"}
            </Button>
          </>
        }
      >
        <form id="create-godown-form" onSubmit={handleAddGodown} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Godown Code" htmlFor="godown-code" required>
            <Input
              id="godown-code"
              required
              placeholder="e.g. WH-MAIN"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Godown Name" htmlFor="godown-name" required>
            <Input
              id="godown-name"
              required
              placeholder="e.g. Central Distribution Hub"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={zoneDrawerOpen}
        onClose={() => setZoneDrawerOpen(false)}
        title="Create Storage Zone"
        description="Group storage bins inside a godown by temperature, velocity, or material type."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setZoneDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-zone-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Zone"}
            </Button>
          </>
        }
      >
        <form id="create-zone-form" onSubmit={handleAddZone} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Godown" htmlFor="zone-godown" required>
            <Select
              id="zone-godown"
              value={selectedGodownId}
              onChange={(e) => setSelectedGodownId(e.target.value)}
            >
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Zone Code" htmlFor="zone-code" required>
              <Input
                id="zone-code"
                required
                placeholder="e.g. Z-COLD"
                value={zoneCode}
                onChange={(e) => setZoneCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Zone Name" htmlFor="zone-name" required>
              <Input
                id="zone-name"
                required
                placeholder="e.g. Cold / Bulk Zone"
                value={zoneName}
                onChange={(e) => setZoneName(e.target.value)}
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      <SlideOver
        open={binDrawerOpen}
        onClose={() => setBinDrawerOpen(false)}
        title="Add Storage Bin"
        description="Define a rack or floor bin location inside a godown and optional zone."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setBinDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-bin-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Bin"}
            </Button>
          </>
        }
      >
        <form id="create-bin-form" onSubmit={handleAddBin} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <Field label="Godown" htmlFor="bin-godown" required>
            <Select
              id="bin-godown"
              value={selectedGodownId}
              onChange={(e) => {
                setSelectedGodownId(e.target.value);
                setSelectedZoneId("");
              }}
            >
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Storage Zone" htmlFor="bin-zone" hint="Optional zone assignment">
            <Select
              id="bin-zone"
              value={selectedZoneId}
              onChange={(e) => setSelectedZoneId(e.target.value)}
            >
              <option value="">No Zone</option>
              {activeZones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bin Code" htmlFor="bin-code" required>
            <Input
              id="bin-code"
              required
              placeholder="e.g. BIN-C1"
              value={binCode}
              onChange={(e) => setBinCode(e.target.value)}
              className="font-mono"
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
