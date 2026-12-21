import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireSession } from "@/lib/auth/session";
import {
  exportToCsv,
  exportToExecutiveHtml,
  exportToJson,
  exportToMarkdown,
  exportToXlsx,
} from "@/lib/bot/exporter";
import type { ExportDataset } from "@/lib/bot/types";

const exportRequestSchema = z.object({
  format: z.enum(["csv", "xlsx", "json", "md", "html"]),
  sheetIndex: z.number().int().min(0).optional(),
  dataset: z.object({
    title: z.string().min(1).max(200),
    subtitle: z.string().optional(),
    companyName: z.string().optional(),
    companyTaxId: z.string().nullable().optional(),
    fiscalYear: z.string().optional(),
    currencyCode: z.string().optional(),
    generatedAt: z.string().optional(),
    kpis: z
      .array(
        z.object({
          label: z.string(),
          value: z.string(),
          tone: z.enum(["default", "success", "warning", "destructive"]).optional(),
        })
      )
      .optional(),
    sheets: z.array(
      z.object({
        name: z.string().min(1),
        columns: z.array(
          z.object({
            key: z.string(),
            label: z.string(),
            align: z.enum(["left", "right", "center"]).optional(),
            format: z.enum(["text", "currency", "number", "percent", "date"]).optional(),
          })
        ),
        rows: z.array(z.record(z.unknown())).max(5000),
      })
    ),
    advisoryNotes: z
      .array(
        z.object({
          priority: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]),
          title: z.string(),
          detail: z.string(),
        })
      )
      .optional(),
  }),
});

function slugifyFileName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return slug || "primecore-export";
}

export async function POST(req: Request) {
  try {
    await requireSession("reports:read");
    const body = await req.json();
    const { format, sheetIndex, dataset } = exportRequestSchema.parse(body);
    const baseName = `${slugifyFileName(dataset.title)}-${new Date().toISOString().slice(0, 10)}`;

    if (format === "csv") {
      const csv = exportToCsv(dataset as ExportDataset, sheetIndex ?? 0);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${baseName}.csv"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "xlsx") {
      const bytes = await exportToXlsx(dataset as ExportDataset);
      return new NextResponse(Buffer.from(bytes), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${baseName}.xlsx"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "json") {
      const json = exportToJson(dataset as ExportDataset);
      return new NextResponse(json, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${baseName}.json"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "md") {
      const md = exportToMarkdown(dataset as ExportDataset);
      return new NextResponse(md, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${baseName}.md"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const html = exportToExecutiveHtml(dataset as ExportDataset);
    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `inline; filename="${baseName}.html"`,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to generate export" }, { status: 500 });
  }
}
