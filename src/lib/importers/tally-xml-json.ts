import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import type { Prisma, VoucherType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";

export interface TallyVoucherDto {
  guid?: string;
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
  stockItems: Array<{ name: string; uom?: string; hsnSacCode?: string }>;
  costCentres: Array<{ name: string }>;
  vouchers: TallyVoucherDto[];
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

const BASIC_XML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

/**
 * Single-pass decoder for ONLY the 5 predefined XML 1.0 entities (immune to double-unescaping)
 * while keeping fast-xml-parser's `processEntities: false` intact for full XXE protection.
 */
function decodeBasicXmlEntities(value: unknown): string {
  return String(value ?? "").replace(
    /&(amp|lt|gt|quot|apos);/g,
    (match) => BASIC_XML_ENTITIES[match] ?? match
  );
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
    stockItems: [],
    costCentres: [],
    vouchers: [],
  };

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : parsed.vouchers ?? [];
    bundle.vouchers = arr.map((v: Record<string, unknown>) => ({
      guid: v.guid ? String(v.guid) : undefined,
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
      if (name) {
        bundle.groups.push({
          name: decodeBasicXmlEntities(name),
          parent: g.PARENT ? decodeBasicXmlEntities(g.PARENT) : undefined,
        });
      }
    }
    for (const l of asArray(msg.LEDGER)) {
      const name = l["@_NAME"] ?? l.NAME;
      if (name) {
        bundle.ledgers.push({
          name: decodeBasicXmlEntities(name),
          group: l.PARENT ? decodeBasicXmlEntities(l.PARENT) : undefined,
          gstin: l.PARTYGSTIN ? decodeBasicXmlEntities(l.PARTYGSTIN) : undefined,
        });
      }
    }
    for (const u of asArray(msg.UNIT)) {
      const code = u["@_NAME"] ?? u.NAME;
      if (code) {
        const cleanCode = decodeBasicXmlEntities(code);
        bundle.units.push({
          code: cleanCode,
          name: u.FORMALNAME ? decodeBasicXmlEntities(u.FORMALNAME) : cleanCode,
        });
      }
    }
    for (const si of asArray(msg.STOCKITEM)) {
      const name = si["@_NAME"] ?? si.NAME;
      if (name) {
        bundle.stockItems.push({
          name: decodeBasicXmlEntities(name),
          uom: si.BASEUNITS ? decodeBasicXmlEntities(si.BASEUNITS) : undefined,
          hsnSacCode: si.HSNCODE ? decodeBasicXmlEntities(si.HSNCODE) : undefined,
        });
      }
    }
    for (const cc of asArray(msg.COSTCENTRE)) {
      const name = cc["@_NAME"] ?? cc.NAME;
      if (name) bundle.costCentres.push({ name: decodeBasicXmlEntities(name) });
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
          if (amtVal.isZero()) return null;
          // In TallyPrime XML, the sign of <AMOUNT> (<0 Debit, >0 Credit) is authoritative,
          // even on contra/discount lines where ISDEEMEDPOSITIVE may remain at the slot default.
          const isDebit = amtVal.lt(0);
          return {
            ledgerName: decodeBasicXmlEntities(e.LEDGERNAME),
            amount: amtVal.abs().toFixed(2),
            isDebit,
          };
        })
        .filter((e): e is { ledgerName: string; amount: string; isDebit: boolean } => e !== null);

      if (entries.length >= 2) {
        const rawGuid = v.GUID ?? v["@_REMOTEID"];
        bundle.vouchers.push({
          guid: rawGuid ? decodeBasicXmlEntities(rawGuid).trim() : undefined,
          voucherType: normalizeTallyVoucherType(
            decodeBasicXmlEntities(v["@_VCHTYPE"] ?? v.VOUCHERTYPENAME ?? "JOURNAL")
          ),
          postingDate: isoDate,
          referenceNumber: v.VOUCHERNUMBER ? decodeBasicXmlEntities(v.VOUCHERNUMBER) : undefined,
          narration: v.NARRATION ? decodeBasicXmlEntities(v.NARRATION) : undefined,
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

  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
    select: { baseCurrencyCode: true, status: true },
  });
  if (!params.dryRun && org.status) {
    assertActiveOrganizationForMutation(org.status, "import Tally vouchers");
  }

  const guids = bundle.vouchers
    .map((v) => v.guid)
    .filter((g): g is string => Boolean(g));
  const existingGuidSet = new Set<string>();
  if (guids.length > 0 && prisma.externalRecordLink) {
    const existingLinks = await prisma.externalRecordLink.findMany({
      where: {
        organizationId: params.organizationId,
        source: "TALLY_PRIME",
        externalId: { in: guids },
      },
      select: { externalId: true },
    });
    for (const l of existingLinks) existingGuidSet.add(l.externalId);
  }

  if (params.dryRun) {
    const errors: Array<{ rowNumber: number; errorMessage: string }> = [];
    let duplicateVouchers = 0;
    const seenInBatch = new Set<string>();
    const checkedDates = new Map<string, string | null>();
    for (let idx = 0; idx < bundle.vouchers.length; idx++) {
      const v = bundle.vouchers[idx];
      if (v.guid && (existingGuidSet.has(v.guid) || seenInBatch.has(v.guid))) {
        duplicateVouchers++;
        continue;
      }
      if (v.guid) seenInBatch.add(v.guid);
      const sumDr = v.entries.filter((e) => e.isDebit).reduce((s, e) => s.plus(d(e.amount)), d(0));
      const sumCr = v.entries.filter((e) => !e.isDebit).reduce((s, e) => s.plus(d(e.amount)), d(0));
      if (sumDr.lte(0) || sumDr.toFixed(2) !== sumCr.toFixed(2)) {
        errors.push({
          rowNumber: idx + 1,
          errorMessage: `Unbalanced voucher (${v.referenceNumber ?? idx + 1}): Dr ${sumDr.toFixed(2)} !== Cr ${sumCr.toFixed(2)}`,
        });
        continue;
      }
      if (typeof assertNotLocked === "function" && prisma.recordLock) {
        let lockErr = checkedDates.get(v.postingDate);
        if (lockErr === undefined) {
          try {
            await assertNotLocked({
              organizationId: params.organizationId,
              postingDate: new Date(`${v.postingDate}T00:00:00.000Z`),
              moduleKey: "ACCOUNTING",
              entityType: "Voucher",
            });
            lockErr = null;
          } catch (err) {
            lockErr = err instanceof Error ? err.message : "Posting date is in a locked period";
          }
          checkedDates.set(v.postingDate, lockErr);
        }
        if (lockErr) {
          errors.push({ rowNumber: idx + 1, errorMessage: lockErr });
        }
      }
    }
    return {
      dryRun: true,
      counts: {
        groups: bundle.groups.length,
        ledgers: bundle.ledgers.length,
        units: bundle.units.length,
        stockItems: bundle.stockItems.length,
        costCentres: bundle.costCentres.length,
        vouchers: bundle.vouchers.length,
        duplicateVouchers,
      },
      validVouchers: Math.max(0, bundle.vouchers.length - errors.length - duplicateVouchers),
      errors,
    };
  }

  const allGroups = prisma.accountGroup.findMany
    ? await prisma.accountGroup.findMany({
        where: { organizationId: params.organizationId },
        select: { id: true, name: true },
      })
    : [];
  const defaultGroup =
    allGroups[0] ??
    (await prisma.accountGroup.findFirstOrThrow({
      where: { organizationId: params.organizationId },
    }));
  const groupIdByNameLower = new Map(allGroups.map((g) => [g.name.toLowerCase(), g.id]));

  const existingLedgers = await prisma.ledgerAccount.findMany({
    where: { organizationId: params.organizationId },
    select: { id: true, name: true },
  });
  const ledgerByNameLower = new Map(existingLedgers.map((l) => [l.name.toLowerCase(), l]));

  const createdLedgerIds: string[] = [];
  const createdVoucherIds: string[] = [];
  const createdGuidPairs: Array<{ guid: string; voucherId: string }> = [];
  let importedRows = 0;
  let skippedDuplicates = 0;
  const errors: Array<{ rowNumber: number; errorMessage: string }> = [];

  for (const l of bundle.ledgers) {
    const key = l.name.toLowerCase();
    if (!ledgerByNameLower.has(key)) {
      const code = `IMP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const matchedGroupId =
        (l.group ? groupIdByNameLower.get(l.group.toLowerCase()) : undefined) ?? defaultGroup.id;
      const created = await prisma.ledgerAccount.create({
        data: {
          organizationId: params.organizationId,
          code,
          name: l.name,
          groupId: matchedGroupId,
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
    if (v.guid && existingGuidSet.has(v.guid)) {
      skippedDuplicates++;
      continue;
    }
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
      if (v.guid) {
        existingGuidSet.add(v.guid);
        createdGuidPairs.push({ guid: v.guid, voucherId: voucher.id });
      }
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
        skippedDuplicates,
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

  if (createdGuidPairs.length > 0 && prisma.externalRecordLink) {
    for (const pair of createdGuidPairs) {
      await prisma.externalRecordLink.upsert({
        where: {
          organizationId_source_externalId: {
            organizationId: params.organizationId,
            source: "TALLY_PRIME",
            externalId: pair.guid,
          },
        },
        create: {
          organizationId: params.organizationId,
          source: "TALLY_PRIME",
          externalId: pair.guid,
          entityType: "VOUCHER",
          entityId: pair.voucherId,
          importJobId: job.id,
        },
        update: {
          entityId: pair.voucherId,
          importJobId: job.id,
        },
      });
    }
  }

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
  return prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.findUnique({
        where: { id: organizationId },
        select: { status: true },
      });
      if (org?.status) {
        assertActiveOrganizationForMutation(org.status, "roll back an import job");
      }

      const job = await tx.importJob.findFirstOrThrow({
        where: { id: importJobId, organizationId },
      });
      if (job.status === "ROLLED_BACK") {
        throw new Error("Import job already rolled back");
      }

      // Atomic CAS claim prevents concurrent double-rollback races
      const claimed = await tx.importJob.updateMany({
        where: {
          id: job.id,
          organizationId,
          status: { not: "ROLLED_BACK" },
        },
        data: { status: "ROLLED_BACK" },
      });
      if (claimed.count === 0) {
        throw new Error("Import job already rolled back");
      }

      const summary = (job.summaryJson ?? {}) as {
        createdVoucherIds?: string[];
        createdLedgerIds?: string[];
        createdPartyIds?: string[];
        createdItemIds?: string[];
        createdInvoiceIds?: string[];
        createdBillIds?: string[];
      };

      // Guard Sales Invoices BEFORE cancelling: block if locked, settled, credited, or live-IRN stamped
      if (summary.createdInvoiceIds?.length) {
        const invoices = await tx.salesInvoice.findMany({
          where: { id: { in: summary.createdInvoiceIds }, organizationId },
          include: {
            allocations: { select: { id: true } },
            creditNotes: { select: { id: true } },
          },
        });
        for (const inv of invoices) {
          if (inv.status === "CANCELLED") continue;
          await assertNotLocked(
            {
              organizationId,
              postingDate: inv.invoiceDate,
              moduleKey: "SALES",
              entityType: "SalesInvoice",
              entityId: inv.id,
            },
            tx
          );
          if (d(inv.amountPaid.toString()).gt(0) || inv.allocations.length > 0) {
            throw new Error(
              `Cannot roll back invoice ${inv.invoiceNumber}: payment allocations exist. Issue a Credit Note instead.`
            );
          }
          if (inv.creditNotes.length > 0) {
            throw new Error(
              `Cannot roll back invoice ${inv.invoiceNumber}: linked Credit Notes exist.`
            );
          }
          if (inv.eInvoiceIrn) {
            throw new Error(
              `Cannot roll back invoice ${inv.invoiceNumber}: live e-Invoice IRN is stamped (CGST Rule 48(4) requires a Credit Note).`
            );
          }
          await tx.salesInvoice.updateMany({
            where: { id: inv.id, organizationId },
            data: { status: "CANCELLED", balanceDue: "0.0000" },
          });
          await recordEditLog(
            {
              organizationId,
              entityType: "SalesInvoice",
              entityId: inv.id,
              action: "CANCEL",
              previousJson: {
                status: inv.status,
                invoiceNumber: inv.invoiceNumber,
                balanceDue: inv.balanceDue.toString(),
              },
              nextJson: { status: "CANCELLED", balanceDue: "0.0000", importJobId },
              reason: `Import job ${importJobId} rolled back`,
              actorId: actorId ?? null,
            },
            tx
          );
        }
      }

      // Guard Vendor Bills BEFORE cancelling: block if locked, paid, or linked to debit notes
      if (summary.createdBillIds?.length) {
        const bills = await tx.vendorBill.findMany({
          where: { id: { in: summary.createdBillIds }, organizationId },
          include: {
            allocations: { select: { id: true } },
            debitNotes: { select: { id: true } },
          },
        });
        for (const bill of bills) {
          if (bill.status === "CANCELLED") continue;
          await assertNotLocked(
            {
              organizationId,
              postingDate: bill.billDate,
              moduleKey: "PURCHASES",
              entityType: "VendorBill",
              entityId: bill.id,
            },
            tx
          );
          if (d(bill.amountPaid.toString()).gt(0) || bill.allocations.length > 0) {
            throw new Error(
              `Cannot roll back vendor bill ${bill.billNumber}: vendor payment allocations exist. Issue a Debit Note instead.`
            );
          }
          if (bill.debitNotes.length > 0) {
            throw new Error(
              `Cannot roll back vendor bill ${bill.billNumber}: linked Debit Notes exist.`
            );
          }
          await tx.vendorBill.updateMany({
            where: { id: bill.id, organizationId },
            data: { status: "CANCELLED", balanceDue: "0.0000" },
          });
          await recordEditLog(
            {
              organizationId,
              entityType: "VendorBill",
              entityId: bill.id,
              action: "CANCEL",
              previousJson: {
                status: bill.status,
                billNumber: bill.billNumber,
                balanceDue: bill.balanceDue.toString(),
              },
              nextJson: { status: "CANCELLED", balanceDue: "0.0000", importJobId },
              reason: `Import job ${importJobId} rolled back`,
              actorId: actorId ?? null,
            },
            tx
          );
        }
      }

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
            await tx.voucher.updateMany({
              where: { id: v.id, organizationId },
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
            salesQuotes: { none: {} },
            salesOrders: { none: {} },
            customerPayments: { none: {} },
            vendorPayments: { none: {} },
          },
        });
      }

      if (summary.createdItemIds?.length) {
        await tx.item.deleteMany({
          where: {
            id: { in: summary.createdItemIds },
            organizationId,
            stockEntries: { none: {} },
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

      if (tx.externalRecordLink) {
        await tx.externalRecordLink.deleteMany({
          where: { organizationId, importJobId: job.id },
        });
      }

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

      return { ...job, status: "ROLLED_BACK" };
    },
    { maxWait: 15000, timeout: 45000 }
  );
}
