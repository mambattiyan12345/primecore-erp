import crypto from "crypto";
import JSZip from "jszip";
import { prisma } from "@/lib/db";

export async function exportOrganizationBackup(organizationId: string) {
  const [
    organization,
    accountGroups,
    ledgerAccounts,
    costCentres,
    vouchers,
    parties,
    salesInvoices,
    vendorBills,
    items,
    godowns,
    boms,
    people,
  ] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    prisma.accountGroup.findMany({ where: { organizationId } }),
    prisma.ledgerAccount.findMany({ where: { organizationId } }),
    prisma.costCentre.findMany({ where: { organizationId } }),
    prisma.voucher.findMany({ where: { organizationId }, include: { lines: true } }),
    prisma.party.findMany({ where: { organizationId } }),
    prisma.salesInvoice.findMany({ where: { organizationId }, include: { lines: true } }),
    prisma.vendorBill.findMany({ where: { organizationId }, include: { lines: true } }),
    prisma.item.findMany({ where: { organizationId } }),
    prisma.godown.findMany({ where: { organizationId }, include: { bins: true } }),
    prisma.billOfMaterial.findMany({ where: { organizationId }, include: { components: true } }),
    prisma.person.findMany({ where: { organizationId } }),
  ]);

  const payload = {
    schemaVersion: "1.0.0",
    exportedAt: new Date().toISOString(),
    organization,
    data: {
      accountGroups,
      ledgerAccounts,
      costCentres,
      vouchers,
      parties,
      salesInvoices,
      vendorBills,
      items,
      godowns,
      boms,
      people,
    },
  };

  const jsonString = JSON.stringify(payload, null, 2);
  const checksumSha256 = crypto.createHash("sha256").update(jsonString).digest("hex");
  const recordCount =
    accountGroups.length +
    ledgerAccounts.length +
    vouchers.length +
    parties.length +
    salesInvoices.length +
    vendorBills.length +
    items.length +
    people.length;

  const zip = new JSZip();
  zip.file("backup.json", jsonString);
  zip.file("checksum.sha256", checksumSha256);
  const zipBase64 = await zip.generateAsync({ type: "base64", compression: "DEFLATE" });

  const job = await prisma.backupJob.create({
    data: {
      organizationId,
      jobType: "EXPORT_ZIP",
      checksumSha256,
      isEncrypted: false,
      recordCount,
    },
  });

  return { job, checksumSha256, payload, zipBase64 };
}

export async function verifyAndRecordRestoreCheck(params: {
  organizationId: string;
  backupJsonString: string;
  expectedChecksum?: string;
  applyRestore?: boolean;
}) {
  const actualChecksum = crypto
    .createHash("sha256")
    .update(params.backupJsonString)
    .digest("hex");

  if (params.expectedChecksum && params.expectedChecksum !== actualChecksum) {
    throw new Error("Backup integrity check failed: SHA-256 checksum mismatch");
  }

  const parsed = JSON.parse(params.backupJsonString);
  if (!parsed?.schemaVersion || !parsed?.data) {
    throw new Error("Invalid PrimeCore backup payload structure");
  }

  const recordCount = Object.values(parsed.data as Record<string, unknown[]>).reduce(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  );

  if (params.applyRestore) {
    // Upsert master collections cleanly inside a transaction without wiping current session/users
    const data = parsed.data as {
      costCentres?: Array<{ code: string; name: string }>;
      parties?: Array<{
        code: string;
        name: string;
        partyType: "CUSTOMER" | "VENDOR" | "BOTH";
        currencyCode?: string;
        taxId?: string | null;
      }>;
      items?: Array<{
        sku: string;
        name: string;
        itemType?: "FINISHED_GOOD" | "RAW_MATERIAL" | "SUB_ASSEMBLY" | "CONSUMABLE" | "SERVICE";
        standardCost?: string;
        sellingPrice?: string;
      }>;
      godowns?: Array<{ code: string; name: string }>;
    };
    await prisma.$transaction(async (tx) => {
      if (data.costCentres && data.costCentres.length > 0) {
        const cat = await tx.costCentreCategory.upsert({
          where: { organizationId_name: { organizationId: params.organizationId, name: "Restored" } },
          create: { organizationId: params.organizationId, name: "Restored" },
          update: {},
        });
        for (const cc of data.costCentres) {
          await tx.costCentre.upsert({
            where: { organizationId_code: { organizationId: params.organizationId, code: cc.code } },
            create: { organizationId: params.organizationId, categoryId: cat.id, code: cc.code, name: cc.name },
            update: { name: cc.name },
          });
        }
      }

      for (const p of data.parties ?? []) {
        await tx.party.upsert({
          where: {
            organizationId_code: { organizationId: params.organizationId, code: p.code },
          },
          create: {
            organizationId: params.organizationId,
            code: p.code,
            name: p.name,
            partyType: p.partyType,
            currencyCode: p.currencyCode ?? "INR",
            taxId: p.taxId ?? null,
          },
          update: {
            name: p.name,
            taxId: p.taxId ?? null,
          },
        });
      }

      for (const g of data.godowns ?? []) {
        await tx.godown.upsert({
          where: { organizationId_code: { organizationId: params.organizationId, code: g.code } },
          create: { organizationId: params.organizationId, code: g.code, name: g.name },
          update: { name: g.name },
        });
      }

      if (data.items && data.items.length > 0) {
        const uom = await tx.unitOfMeasure.upsert({
          where: { organizationId_code: { organizationId: params.organizationId, code: "PCS" } },
          create: { organizationId: params.organizationId, code: "PCS", name: "Pieces" },
          update: {},
        });
        for (const it of data.items) {
          await tx.item.upsert({
            where: { organizationId_sku: { organizationId: params.organizationId, sku: it.sku } },
            create: {
              organizationId: params.organizationId,
              sku: it.sku,
              name: it.name,
              itemType: it.itemType ?? "FINISHED_GOOD",
              uomId: uom.id,
            },
            update: { name: it.name },
          });
        }
      }
    });
  }

  const job = await prisma.backupJob.create({
    data: {
      organizationId: params.organizationId,
      jobType: params.applyRestore ? "RESTORE_APPLIED" : "RESTORE_VERIFIED",
      checksumSha256: actualChecksum,
      isEncrypted: false,
      recordCount,
    },
  });

  return { job, verifiedChecksum: actualChecksum, recordCount };
}
