"use client";

import React, { useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Inbox, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function DataGrid<TData>({
  columns,
  data,
  searchPlaceholder = "Filter records...",
  loading = false,
  emptyTitle = "No records found",
  emptyDescription = "Adjust your search or filter, or create a new record to get started.",
  emptyAction,
  toolbarLeft,
  toolbarRight,
}: {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  searchPlaceholder?: string;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  toolbarLeft?: React.ReactNode;
  toolbarRight?: React.ReactNode;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");

  const table = useReactTable({
    data,
    columns,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  const filteredCount = table.getRowModel().rows.length;
  const totalCount = data.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              placeholder={searchPlaceholder}
              className="h-8 pl-8 pr-7 text-xs"
            />
            {globalFilter && (
              <button
                type="button"
                onClick={() => setGlobalFilter("")}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {toolbarLeft}
        </div>

        <div className="flex items-center gap-3">
          {!loading && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {globalFilter
                ? `Showing ${filteredCount} of ${totalCount}`
                : `${totalCount} ${totalCount === 1 ? "record" : "records"}`}
            </span>
          )}
          {toolbarRight}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        {loading ? (
          <TableSkeleton rows={6} cols={Math.min(columns.length, 6)} />
        ) : (
          <div className="erp-scroll overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id}>
                    {hg.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const meta = header.column.columnDef.meta as
                        | { align?: "left" | "right" | "center" }
                        | undefined;
                      const alignClass =
                        meta?.align === "right"
                          ? "text-right justify-end"
                          : meta?.align === "center"
                          ? "text-center justify-center"
                          : "text-left";
                      return (
                        <th
                          key={header.id}
                          onClick={canSort ? header.column.getToggleSortingHandler() : undefined}
                          className={cn(
                            "whitespace-nowrap px-3.5 py-2.5 font-medium select-none",
                            canSort && "cursor-pointer transition-colors hover:text-foreground",
                            meta?.align === "right" && "text-right",
                            meta?.align === "center" && "text-center"
                          )}
                        >
                          <span className={cn("inline-flex items-center gap-1", alignClass)}>
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            {canSort && (
                              <span className="text-muted-foreground/60">
                                {sorted === "asc" ? (
                                  <ArrowUp className="h-3 w-3 text-primary" />
                                ) : sorted === "desc" ? (
                                  <ArrowDown className="h-3 w-3 text-primary" />
                                ) : (
                                  <ArrowUpDown className="h-3 w-3 opacity-40" />
                                )}
                              </span>
                            )}
                          </span>
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-border/70">
                {table.getRowModel().rows.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="px-4 py-12 text-center">
                      <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                          <Inbox className="h-4 w-4" />
                        </div>
                        <div className="text-sm font-medium text-foreground">{emptyTitle}</div>
                        <p className="text-xs text-muted-foreground">{emptyDescription}</p>
                        {emptyAction && <div className="pt-2">{emptyAction}</div>}
                      </div>
                    </td>
                  </tr>
                ) : (
                  table.getRowModel().rows.map((row) => (
                    <tr
                      key={row.id}
                      className="transition-colors duration-100 hover:bg-muted/40"
                    >
                      {row.getVisibleCells().map((cell) => {
                        const meta = cell.column.columnDef.meta as
                          | { align?: "left" | "right" | "center"; className?: string }
                          | undefined;
                        return (
                          <td
                            key={cell.id}
                            className={cn(
                              "px-3.5 py-2.5 text-foreground",
                              meta?.align === "right" && "text-right tabular-nums",
                              meta?.align === "center" && "text-center",
                              meta?.className
                            )}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
