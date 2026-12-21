import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import type { Prisma, VoucherType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";

export interface TallyVoucherDto {
  voucherType: VoucherType;
  postingDate: string;
  referenceNumber?: string;
  narration?: string;
  entries: Array<{
    ledgerName: string;
    amount: string;
    isDebit: boolean;
  }>;
}

export interface TallyParsedBundle {
  groups: Array<{ name: string; parent?: string }>;
  ledgers: Array<{ name: string; group?: string; gstin?: string }>;
  units: Array<{ code: string; name: string }>;
  costCentres: Array<{ name: string }>;
  vouchers: TallyVoucherDto[];
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function normalizeTallyVoucherType(raw: string): VoucherType {
  const upper = raw.toUpperCase();
  if (upper.includes("SALES")) return "SALES";
  if (upper.includes("PURCH")) return "PURCHASE";
  if (upper.includes("PAY")) return "PAYMENT";
  if (upper.includes("REC")) return "RECEIPT";
  if (upper.includes("CONTRA")) return "CONTRA";
  if (upper.includes("DEBIT")) return "DEBIT_NOTE";
  if (upper.includes("CREDIT")) return "CREDIT_NOTE";
  return "JOURNAL";
}

/**
 * Uses fast-xml-parser to parse TallyPrime XML (<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>)
 * or Tally JSON exports, extracting GROUP, LEDGER, UNIT, COSTCENTRE, and VOUCHER records.
 */
export function parseTallyBundle(rawContent: string): TallyParsedBundle {
  const trimmed = rawContent.trim();
  const bundle: TallyParsedBundle = {
    groups: [],
    ledgers: [],
    units: [],
    costCentres: [],
    vouchers: [],
  };

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : parsed.vouchers ?? [];
    bundle.vouchers = arr.map((v: Record<string, unknown>) => ({
      voucherType: normalizeTallyVoucherType(String(v.voucherType ?? "JOURNAL")),
      postingDate: String(v.postingDate ?? new Date().toISOString().slice(0, 10)),
      referenceNumber: v.referenceNumber ? String(v.referenceNumber) : undefined,
      narration: v.narration ? String(v.narration) : undefined,
      entries: Array.isArray(v.entries)
        ? v.entries.map((e: Record<string, unknown>) => ({
            ledgerName: String(e.ledgerName ?? "Suspense Account"),
            amount: d(String(e.amount ?? 0)).abs().toFixed(2),
            isDebit: Boolean(e.isDebit),
          }))
        : [],
    }));
    return bundle;
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    parseTagValue: false,
    trimValues: true,
    processEntities: false,
  });
  const doc = parser.parse(trimmed);
  const messages = asArray(
    doc?.ENVELOPE?.BODY?.IMPORTDATA?.REQUESTDATA?.TALLYMESSAGE ??
      doc?.TALLYMESSAGE ??
      []
  );

  for (const msg of messages) {
    for (const g of asArray(msg.GROUP)) {
      const name = g["@_NAME"] ?? g.NAME;
      if (name) bundle.groups.push({ name: String(name), parent: g.PARENT ? String(g.PARENT) : undefined });
    }
    for (const l of asArray(msg.LEDGER)) {
      const name = l["@_NAME"] ?? l.NAME;
      if (name) {
        bundle.ledgers.push({
          name: String(name),
          group: l.PARENT ? String(l.PARENT) : undefined,
          gstin: l.PARTYGSTIN ? String(l.PARTYGSTIN) : undefined,
        });
      }
    }
    for (const u of asArray(msg.UNIT)) {
      const code = u["@_NAME"] ?? u.NAME;
      if (code) bundle.units.push({ code: String(code), name: String(u.FORMALNAME ?? code) });
    }
    for (const cc of asArray(msg.COSTCENTRE)) {
      const name = cc["@_NAME"] ?? cc.NAME;
      if (name) bundle.costCentres.push({ name: String(name) });
    }
    for (const v of asArray(msg.VOUCHER)) {
      const rawDate = v.DATE ? String(v.DATE) : "";
      const isoDate =
        rawDate.length === 8
          ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
          : new Date().toISOString().slice(0, 10);

      const rawEntries = asArray(v["ALLLEDGERENTRIES.LIST"] ?? v["LEDGERENTRIES.LIST"]);
      const entries = rawEntries
        .filter((e) => e.LEDGERNAME && e.AMOUNT !== undefined)
        .map((e) => {
          const amtVal = d(String(e.AMOUNT));
          const isDeemedPos =
            e.ISDEEMEDPOSITIVE !== undefined
              ? String(e.ISDEEMEDPOSITIVE).toLowerCase() === "yes"
              : amtVal.lt(0);
          return {
            ledgerName: String(e.LEDGERNAME),
            amount: amtVal.abs().toFixed(2),
            isDebit: isDeemedPos,
          };
        });

      if (entries.length >= 2) {
        bundle.vouchers.push({
          voucherType: normalizeTallyVoucherType(
            String(v["@_VCHTYPE"] ?? v.VOUCHERTYPENAME ?? "JOURNAL")
          ),
          postingDate: isoDate,
          referenceNumber: v.VOUCHERNUMBER ? String(v.VOUCHERNUMBER) : undefined,
          narration: v.NARRATION ? String(v.NARRATION) : undefined,
          entries,
        });
      }
    }
  }

  return bundle;
}

export function parseTallyExport(rawContent: string): TallyVoucherDto[] {
  return parseTallyBundle(rawContent).vouchers;
}

export async function dryRunOrImportTally(params: {
  organizationId: string;
  fileName: string;
  rawContent: string;
  sourceType: "TALLY_XML" | "TALLY_JSON";
  dryRun?: boolean;
  actorId: string;
}) {
  const bundle = parseTallyBundle(params.rawContent);

  if (params.dryRun) {
    const errors: Array<{ rowNumber: number; errorMessage: string }> = [];
    bundle.vouchers.forEach((v, idx) => {
      const sumDr = v.entries.filter((e) => e.isDebit).reduce((s, e) => s.plus(d(e.amount)), d(0));
      const sumCr = v.entries.filter((e) => !e.isDebit).reduce((s, e) => s.plus(d(e.amount)), d(0));
      if (sumDr.toFixed(2) !== sumCr.toFixed(2)) {
        errors.push({
          rowNumber: idx + 1,
          errorMessage: `Unbalanced voucher (${v.referenceNumber ?? idx + 1}): Dr ${sumDr.toFixed(2)} !== Cr ${sumCr.toFixed(2)}`,
        });
      }
    });
    return {
      dryRun: true,
      counts: {
        groups: bundle.groups.length,
        ledgers: bundle.ledgers.length,
        units: bundle.units.length,
        costCentres: bundle.costCentres.length,
        vouchers: bundle.vouchers.length,
      },
      validVouchers: bundle.vouchers.length - errors.length,
      errors,
    };
  }

  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
    select: { baseCurrencyCode: true },
  });
  const defaultGroup = await prisma.accountGroup.findFirstOrThrow({
    where: { organizationId: params.organizationId },
  });

  const existingLedgers = await prisma.ledgerAccount.findMany({
    where: { organizationId: params.organizationId },
    select: { id: true, name: true },
  });
  const ledgerByNameLower = new Map(existingLedgers.map((l) => [l.name.toLowerCase(), l]));

  const createdLedgerIds: string[] = [];
  const createdVoucherIds: string[] = [];
  let importedRows = 0;
  const errors: Array<{ rowNumber: number; errorMessage: string }> = [];

  for (const l of bundle.ledgers) {
    const key = l.name.toLowerCase();
    if (!ledgerByNameLower.has(key)) {
      const code = `IMP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const created = await prisma.ledgerAccount.create({
        data: {
          organizationId: params.organizationId,
          code,
          name: l.name,
          groupId: defaultGroup.id,
          currencyCode: org.baseCurrencyCode,
        },
        select: { id: true, name: true },
      });
      ledgerByNameLower.set(key, created);
      createdLedgerIds.push(created.id);
    }
  }

  for (let i = 0; i < bundle.vouchers.length; i++) {
    const v = bundle.vouchers[i];
    try {
      const lineInputs = [];
      for (const entry of v.entries) {
        const key = entry.ledgerName.toLowerCase();
        let ledger = ledgerByNameLower.get(key);
        if (!ledger) {
          const code = `IMP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
          ledger = await prisma.ledgerAccount.create({
            data: {
              organizationId: params.organizationId,
              code,
              name: entry.ledgerName,
              groupId: defaultGroup.id,
              currencyCode: org.baseCurrencyCode,
            },
            select: { id: true, name: true },
          });
          ledgerByNameLower.set(key, ledger);
          createdLedgerIds.push(ledger.id);
        }
        lineInputs.push({
          accountId: ledger.id,
          debitAmount: entry.isDebit ? toDbDecimal(entry.amount) : "0.0000",
          creditAmount: entry.isDebit ? "0.0000" : toDbDecimal(entry.amount),
          narration: v.narration ?? `Imported from Tally (${params.fileName})`,
        });
      }

      const { voucher } = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: v.voucherType,
          postingDate: v.postingDate,
          referenceNumber: v.referenceNumber ?? null,
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          narration: v.narration ?? `Tally Migration Import (${params.fileName})`,
          postImmediately: true,
          sourceEntityType: "TallyImport",
          lines: lineInputs,
        },
        params.actorId
      );
      createdVoucherIds.push(voucher.id);
      importedRows++;
    } catch (err) {
      errors.push({
        rowNumber: i + 1,
        errorMessage: err instanceof Error ? err.message : "Failed to import voucher",
      });
    }
  }

  const job = await prisma.importJob.create({
    data: {
      organizationId: params.organizationId,
      sourceType: params.sourceType,
      fileName: params.fileName,
      totalRows: bundle.vouchers.length,
      importedRows,
      failedRows: errors.length,
      status: errors.length > 0 && importedRows === 0 ? "FAILED" : "COMPLETED",
      summaryJson: {
        createdVoucherIds,
        createdLedgerIds,
      } as Prisma.InputJsonValue,
      errors: {
        create: errors.map((e) => ({
          rowNumber: e.rowNumber,
          errorMessage: e.errorMessage,
        })),
      },
    },
    include: { errors: true },
  });

  return { dryRun: false, job };
}

export async function importTallyVouchers(params: {
  organizationId: string;
  fileName: string;
  rawContent: string;
  sourceType: "TALLY_XML" | "TALLY_JSON";
  actorId: string;
}) {
  const res = await dryRunOrImportTally({ ...params, dryRun: false });
  return res.job!;
}

export async function rollbackImportJob(
  organizationId: string,
  importJobId: string,
  actorId?: string
) {
  return prisma.$transaction(async (tx) => {
    const job = await tx.importJob.findFirstOrThrow({
      where: { id: importJobId, organizationId },
    });
    if (job.status === "ROLLED_BACK") {
      throw new Error("Import job already rolled back");
    }
    const summary = (job.summaryJson ?? {}) as {
      createdVoucherIds?: string[];
      createdLedgerIds?: string[];
      createdPartyIds?: string[];
    };

    if (summary.createdVoucherIds?.length) {
      const vouchers = await tx.voucher.findMany({
        where: { id: { in: summary.createdVoucherIds }, organizationId },
        select: { id: true, voucherNumber: true, postingDate: true, status: true, isLocked: true },
      });

      // Enforce period/document lock checks and preserve MCA audit trail:
      // never hard-delete posted vouchers; mark them CANCELLED with immutable EditLog entries.
      for (const v of vouchers) {
        if (v.isLocked) {
          throw new Error(`Cannot roll back locked voucher ${v.voucherNumber}`);
        }
        await assertNotLocked(
          {
            organizationId,
            postingDate: v.postingDate,
            entityType: "Voucher",
            entityId: v.id,
          },
          tx
        );
        if (v.status !== "CANCELLED") {
          await tx.voucher.update({
            where: { id: v.id },
            data: { status: "CANCELLED" },
          });
          await recordEditLog(
            {
              organizationId,
              entityType: "Voucher",
              entityId: v.id,
              action: "CANCEL",
              previousJson: { status: v.status, voucherNumber: v.voucherNumber },
              nextJson: { status: "CANCELLED", importJobId },
              reason: `Import job ${importJobId} rolled back`,
              actorId: actorId ?? null,
            },
            tx
          );
        }
      }
    }

    if (summary.createdPartyIds?.length) {
      await tx.party.deleteMany({
        where: {
          id: { in: summary.createdPartyIds },
          organizationId,
          salesInvoices: { none: {} },
          vendorBills: { none: {} },
        },
      });
    }

    if (summary.createdLedgerIds?.length) {
      await tx.ledgerAccount.deleteMany({
        where: {
          id: { in: summary.createdLedgerIds },
          organizationId,
          voucherLines: { none: {} },
        },
      });
    }

    const updatedJob = await tx.importJob.update({
      where: { id: job.id },
      data: { status: "ROLLED_BACK" },
    });

    await recordEditLog(
      {
        organizationId,
        entityType: "ImportJob",
        entityId: job.id,
        action: "CANCEL",
        previousJson: { status: job.status },
        nextJson: { status: "ROLLED_BACK" },
        reason: `Rolled back import job ${job.fileName}`,
        actorId: actorId ?? null,
      },
      tx
    );

    return updatedJob;
  });
}
