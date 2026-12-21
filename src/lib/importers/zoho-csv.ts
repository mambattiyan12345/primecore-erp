import Papa from "papaparse";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export interface ZohoPartyCsvRow {
  code: string;
  name: string;
  partyType: "CUSTOMER" | "VENDOR";
  email?: string;
  taxId?: string;
  currencyCode?: string;
}

/**
 * Uses papaparse to cleanly parse Zoho Books / Zoho ERP Contacts CSV exports.
 */
export function parseZohoPartiesCsv(csvText: string): ZohoPartyCsvRow[] {
  const parsed = Papa.parse<Record<string, string>>(csvText.trim(), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase(),
  });

  if (parsed.data.length === 0) return [];

  return parsed.data
    .map((row, idx) => {
      const name = row.name ?? row["contact name"] ?? row["display name"] ?? Object.values(row)[0];
      if (!name) return null;
      const typeRaw = row.type ?? row["contact type"] ?? "CUSTOMER";
      const partyType: "CUSTOMER" | "VENDOR" = typeRaw.toUpperCase().includes("VEND")
        ? "VENDOR"
        : "CUSTOMER";

      return {
        code: row.code?.trim() || `ZHO-${String(idx + 1).padStart(4, "0")}`,
        name: name.trim(),
        partyType,
        email: row.email?.trim() || undefined,
        taxId: (row.taxid ?? row["gstin"] ?? row["tax id"])?.trim() || undefined,
        currencyCode: (row.currency ?? row["currency code"])?.trim() || "INR",
      };
    })
    .filter(Boolean) as ZohoPartyCsvRow[];
}

export async function importZohoCsvParties(params: {
  organizationId: string;
  fileName: string;
  csvText: string;
  dryRun?: boolean;
}) {
  const rows = parseZohoPartiesCsv(params.csvText);
  if (params.dryRun) {
    const errors = rows
      .map((r, i) => (!r.name ? { rowNumber: i + 1, errorMessage: "Missing party name" } : null))
      .filter(Boolean) as Array<{ rowNumber: number; errorMessage: string }>;
    return {
      dryRun: true as const,
      counts: { parties: rows.length },
      validVouchers: rows.length - errors.length,
      errors,
    };
  }

  let importedRows = 0;
  const createdPartyIds: string[] = [];
  const updatedPartyIds: string[] = [];
  const errors: Array<{ rowNumber: number; errorMessage: string }> = [];

  const existingParties = await prisma.party.findMany({
    where: {
      organizationId: params.organizationId,
      code: { in: rows.map((r) => r.code) },
    },
    select: { id: true, code: true },
  });
  const existingByCode = new Map(existingParties.map((p) => [p.code, p.id]));

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      const existingId = existingByCode.get(row.code);
      if (existingId) {
        await prisma.party.update({
          where: { id: existingId },
          data: {
            name: row.name,
            email: row.email ?? null,
            taxId: row.taxId ?? null,
          },
        });
        updatedPartyIds.push(existingId);
      } else {
        const party = await prisma.party.create({
          data: {
            organizationId: params.organizationId,
            code: row.code,
            name: row.name,
            partyType: row.partyType,
            email: row.email ?? null,
            taxId: row.taxId ?? null,
            currencyCode: row.currencyCode ?? "INR",
          },
        });
        existingByCode.set(row.code, party.id);
        createdPartyIds.push(party.id);
      }
      importedRows++;
    } catch (err) {
      errors.push({
        rowNumber: i + 1,
        errorMessage: err instanceof Error ? err.message : "Failed row",
      });
    }
  }

  const job = await prisma.importJob.create({
    data: {
      organizationId: params.organizationId,
      sourceType: "ZOHO_CSV",
      fileName: params.fileName,
      totalRows: rows.length,
      importedRows,
      failedRows: errors.length,
      summaryJson: { createdPartyIds, updatedPartyIds } as Prisma.InputJsonValue,
      errors: {
        create: errors.map((e) => ({
          rowNumber: e.rowNumber,
          errorMessage: e.errorMessage,
        })),
      },
    },
    include: { errors: true },
  });
  return { dryRun: false as const, job };
}
