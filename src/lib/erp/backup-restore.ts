import crypto from "node:crypto";
import JSZip from "jszip";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";

const ENCRYPTION_ALGORITHM = "aes-256-gcm";

export interface EncryptedBackupEnvelope {
  encrypted: true;
  algorithm: "aes-256-gcm";
  iv: string;
  authTag: string;
  ciphertext: string;
}

function deriveAes256Key(secret: string): Buffer {
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

/**
 * Encrypts a serialized JSON backup string in memory using AES-256-GCM (zero disk writes).
 */
export function encryptBackupPayload(plaintextJson: string, secret: string): EncryptedBackupEnvelope {
  const key = deriveAes256Key(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encrypted: true,
    algorithm: ENCRYPTION_ALGORITHM,
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
  };
}

/**
 * Decrypts an AES-256-GCM backup envelope in memory using the configured secret.
 */
export function decryptBackupPayload(envelope: EncryptedBackupEnvelope, secret: string): string {
  const key = deriveAes256Key(secret);
  const iv = Buffer.from(envelope.iv, "base64");
  const authTag = Buffer.from(envelope.authTag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Invalid encrypted backup envelope: malformed IV or authentication tag length.");
  }

  const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

function isEncryptedEnvelope(value: unknown): value is EncryptedBackupEnvelope {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.encrypted === true &&
    obj.algorithm === ENCRYPTION_ALGORITHM &&
    typeof obj.iv === "string" &&
    typeof obj.authTag === "string" &&
    typeof obj.ciphertext === "string"
  );
}

const restoreDataSchema = z.object({
  accountGroups: z
    .array(
      z.object({
        id: z.string().optional(),
        code: z.string().min(1),
        name: z.string().min(1),
        nature: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]),
        parentId: z.string().nullable().optional(),
        scheduleIIICode: z.string().nullable().optional(),
      })
    )
    .optional(),
  ledgerAccounts: z
    .array(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
        groupId: z.string().optional(),
        currencyCode: z.string().optional(),
        isBankOrCash: z.boolean().optional(),
        isControlAccount: z.boolean().optional(),
        taxCode: z.string().nullable().optional(),
        openingBalance: z.union([z.string(), z.number()]).optional(),
        openingSide: z.enum(["DR", "CR"]).optional(),
        isActive: z.boolean().optional(),
      })
    )
    .optional(),
  costCentres: z
    .array(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
      })
    )
    .optional(),
  parties: z
    .array(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
        partyType: z.enum(["CUSTOMER", "VENDOR", "BOTH"]),
        currencyCode: z.string().optional(),
        taxId: z.string().nullable().optional(),
        email: z.string().nullable().optional(),
      })
    )
    .optional(),
  godowns: z
    .array(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
      })
    )
    .optional(),
  items: z
    .array(
      z.object({
        sku: z.string().min(1),
        name: z.string().min(1),
        itemType: z
          .enum(["FINISHED_GOOD", "RAW_MATERIAL", "SUB_ASSEMBLY", "CONSUMABLE", "SERVICE"])
          .optional(),
        standardCost: z.union([z.string(), z.number()]).optional(),
        sellingPrice: z.union([z.string(), z.number()]).optional(),
      })
    )
    .optional(),
  people: z
    .array(
      z.object({
        employeeCode: z.string().min(1),
        fullName: z.string().min(1),
        email: z.string().nullable().optional(),
        workerType: z.enum(["EMPLOYEE", "CONTRACTOR", "SALESPERSON", "SHOPFLOOR_WORKER"]).optional(),
        dateOfJoining: z.string().optional(),
        monthlyCtcOrFee: z.union([z.string(), z.number()]).optional(),
        isActive: z.boolean().optional(),
      })
    )
    .optional(),
});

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
    editLogs,
    fiscalYears,
    accountingPeriods,
    budgets,
    fixedAssets,
    bankAccounts,
    taxReturnFilings,
    subscriptions,
    erpProjects,
    documentFiles,
    signEnvelopes,
    paymentPages,
    paymentTransactions,
    practiceComplianceTasks,
    commerceOrders,
    crmPipelines,
    crmLeads,
    crmDeals,
    crmActivities,
    bookingServices,
    loyaltyPrograms,
    loyaltyAccounts,
    formSurveys,
    eventWebinars,
    academyCourses,
    marketingCampaigns,
    webPublishAssets,
    socialPosts,
    communitySpaces,
    externalRecordLinks,
    integrationConnections,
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
    prisma.editLog.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" } }),
    prisma.fiscalYear.findMany({ where: { organizationId } }),
    prisma.accountingPeriod.findMany({ where: { fiscalYear: { organizationId } } }),
    prisma.budget.findMany({ where: { organizationId }, include: { lines: true } }),
    prisma.fixedAsset.findMany({ where: { organizationId }, include: { schedules: true } }),
    prisma.bankAccount.findMany({ where: { organizationId } }),
    prisma.taxReturnFiling.findMany({ where: { organizationId } }),
    prisma.customerSubscription.findMany({ where: { organizationId }, include: { plan: true } }),
    prisma.erpProject.findMany({ where: { organizationId }, include: { tasks: true, timesheets: true } }),
    prisma.documentFile.findMany({ where: { organizationId } }),
    prisma.signEnvelope.findMany({ where: { organizationId }, include: { recipients: true } }),
    prisma.paymentPage.findMany({ where: { organizationId } }),
    prisma.paymentTransaction.findMany({ where: { organizationId } }),
    prisma.practiceComplianceTask.findMany({ where: { organizationId } }),
    prisma.commerceOrder.findMany({ where: { organizationId }, include: { lines: true } }),
    prisma.crmPipeline.findMany({ where: { organizationId } }),
    prisma.crmLead.findMany({ where: { organizationId } }),
    prisma.crmDeal.findMany({ where: { organizationId } }),
    prisma.crmActivity.findMany({ where: { organizationId } }),
    prisma.bookingService.findMany({ where: { organizationId }, include: { appointments: true } }),
    prisma.loyaltyProgram.findMany({ where: { organizationId } }),
    prisma.loyaltyAccount.findMany({ where: { organizationId }, include: { entries: true } }),
    prisma.formSurvey.findMany({ where: { organizationId }, include: { submissions: true } }),
    prisma.eventWebinar.findMany({ where: { organizationId }, include: { registrations: true } }),
    prisma.academyCourse.findMany({ where: { organizationId }, include: { enrollments: true } }),
    prisma.marketingCampaign.findMany({ where: { organizationId } }),
    prisma.webPublishAsset.findMany({ where: { organizationId } }),
    prisma.socialPost.findMany({ where: { organizationId } }),
    prisma.communitySpace.findMany({ where: { organizationId }, include: { posts: true } }),
    prisma.externalRecordLink.findMany({ where: { organizationId } }),
    prisma.integrationConnection.findMany({
      where: { organizationId },
      // Security: NEVER export encryptedRefreshToken in backups
      select: {
        id: true,
        provider: true,
        dataCenter: true,
        externalOrgId: true,
        externalOrgName: true,
        scopes: true,
        status: true,
        lastSyncedAt: true,
        createdAt: true,
      },
    }),
  ]);

  const payload = {
    schemaVersion: "2.1.0",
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
      editLogs,
      fiscalYears,
      accountingPeriods,
      budgets,
      fixedAssets,
      bankAccounts,
      taxReturnFilings,
      subscriptions,
      erpProjects,
      documentFiles,
      signEnvelopes,
      paymentPages,
      paymentTransactions,
      practiceComplianceTasks,
      commerceOrders,
      crmPipelines,
      crmLeads,
      crmDeals,
      crmActivities,
      bookingServices,
      loyaltyPrograms,
      loyaltyAccounts,
      formSurveys,
      eventWebinars,
      academyCourses,
      marketingCampaigns,
      webPublishAssets,
      socialPosts,
      communitySpaces,
      externalRecordLinks,
      integrationConnections,
    },
  };

  const plaintextJson = JSON.stringify(payload, null, 2);
  const encryptionKey = (process.env.BACKUP_ENCRYPTION_KEY ?? "").trim();
  const isEncrypted = encryptionKey.length > 0;

  const artifactJsonString = isEncrypted
    ? JSON.stringify(encryptBackupPayload(plaintextJson, encryptionKey), null, 2)
    : plaintextJson;

  const checksumSha256 = crypto.createHash("sha256").update(artifactJsonString).digest("hex");
  const recordCount = Object.values(payload.data).reduce(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  );

  const zip = new JSZip();
  zip.file(isEncrypted ? "backup.enc.json" : "backup.json", artifactJsonString);
  zip.file("checksum.sha256", checksumSha256);
  const zipBase64 = await zip.generateAsync({ type: "base64", compression: "DEFLATE" });

  const job = await prisma.backupJob.create({
    data: {
      organizationId,
      jobType: "EXPORT_ZIP",
      checksumSha256,
      isEncrypted,
      recordCount,
    },
  });

  return {
    job,
    checksumSha256,
    isEncrypted,
    payload: isEncrypted ? JSON.parse(artifactJsonString) : payload,
    zipBase64,
  };
}

export async function verifyAndRecordRestoreCheck(params: {
  organizationId: string;
  backupJsonString: string;
  expectedChecksum?: string;
  applyRestore?: boolean;
  actorId?: string;
}) {
  const actualChecksum = crypto
    .createHash("sha256")
    .update(params.backupJsonString)
    .digest("hex");

  if (params.expectedChecksum && params.expectedChecksum !== actualChecksum) {
    throw new Error("Backup integrity check failed: SHA-256 checksum mismatch");
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(params.backupJsonString);
  } catch {
    throw new Error("Invalid backup JSON payload");
  }

  let isEncrypted = false;
  let parsed: { schemaVersion?: string; data?: Record<string, unknown> };

  if (isEncryptedEnvelope(parsedRaw)) {
    isEncrypted = true;
    const encryptionKey = (process.env.BACKUP_ENCRYPTION_KEY ?? "").trim();
    if (!encryptionKey) {
      throw new Error("Encrypted backup requires BACKUP_ENCRYPTION_KEY to be configured.");
    }
    try {
      const decryptedJson = decryptBackupPayload(parsedRaw, encryptionKey);
      parsed = JSON.parse(decryptedJson);
    } catch {
      throw new Error("Failed to decrypt backup payload: invalid BACKUP_ENCRYPTION_KEY or corrupted ciphertext.");
    }
  } else {
    parsed = parsedRaw as { schemaVersion?: string; data?: Record<string, unknown> };
  }

  if (!parsed?.schemaVersion || !parsed?.data || typeof parsed.data !== "object") {
    throw new Error("Invalid PrimeCore backup payload structure");
  }

  const recordCount = Object.values(parsed.data).reduce<number>(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  );

  const restoredCounts = {
    accountGroups: 0,
    ledgerAccounts: 0,
    costCentres: 0,
    parties: 0,
    godowns: 0,
    items: 0,
    people: 0,
  };

  if (params.applyRestore) {
    const data = restoreDataSchema.parse(parsed.data);

    await prisma.$transaction(async (tx) => {
      // 1) Upsert Account Groups (pass 1: create/update without parent, pass 2: link parents)
      const oldGroupIdToNewId = new Map<string, string>();
      if (data.accountGroups && data.accountGroups.length > 0) {
        for (const g of data.accountGroups) {
          const upserted = await tx.accountGroup.upsert({
            where: {
              organizationId_code: { organizationId: params.organizationId, code: g.code },
            },
            create: {
              organizationId: params.organizationId,
              code: g.code,
              name: g.name,
              nature: g.nature,
              scheduleIIICode: g.scheduleIIICode ?? null,
            },
            update: {
              name: g.name,
              nature: g.nature,
              scheduleIIICode: g.scheduleIIICode ?? null,
            },
          });
          if (g.id) oldGroupIdToNewId.set(g.id, upserted.id);
          restoredCounts.accountGroups += 1;
        }
        for (const g of data.accountGroups) {
          if (g.id && g.parentId) {
            const newId = oldGroupIdToNewId.get(g.id);
            const newParentId = oldGroupIdToNewId.get(g.parentId);
            if (newId && newParentId && newId !== newParentId) {
              await tx.accountGroup.update({
                where: { id: newId },
                data: { parentId: newParentId },
              });
            }
          }
        }
      }

      // 2) Upsert Ledger Accounts
      if (data.ledgerAccounts && data.ledgerAccounts.length > 0) {
        const fallbackGroup = await tx.accountGroup.findFirst({
          where: { organizationId: params.organizationId },
          orderBy: { code: "asc" },
          select: { id: true },
        });
        const fallbackGroupId =
          fallbackGroup?.id ??
          (
            await tx.accountGroup.create({
              data: {
                organizationId: params.organizationId,
                code: "RESTORED-GRP",
                name: "Restored Accounts",
                nature: "ASSET",
              },
              select: { id: true },
            })
          ).id;

        for (const acc of data.ledgerAccounts) {
          const resolvedGroupId =
            (acc.groupId ? oldGroupIdToNewId.get(acc.groupId) : undefined) ?? fallbackGroupId;
          await tx.ledgerAccount.upsert({
            where: {
              organizationId_code: { organizationId: params.organizationId, code: acc.code },
            },
            create: {
              organizationId: params.organizationId,
              code: acc.code,
              name: acc.name,
              groupId: resolvedGroupId,
              currencyCode: acc.currencyCode ?? "INR",
              isBankOrCash: acc.isBankOrCash ?? false,
              isControlAccount: acc.isControlAccount ?? false,
              taxCode: acc.taxCode ?? null,
              openingBalance: toDbDecimal(String(acc.openingBalance ?? "0")),
              openingSide: acc.openingSide ?? "DR",
              isActive: acc.isActive ?? true,
            },
            update: {
              name: acc.name,
              currencyCode: acc.currencyCode ?? "INR",
              isBankOrCash: acc.isBankOrCash ?? false,
              taxCode: acc.taxCode ?? null,
              isActive: acc.isActive ?? true,
            },
          });
          restoredCounts.ledgerAccounts += 1;
        }
      }

      // 3) Upsert Cost Centres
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
          restoredCounts.costCentres += 1;
        }
      }

      // 4) Upsert Parties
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
            email: p.email ?? null,
          },
          update: {
            name: p.name,
            taxId: p.taxId ?? null,
            email: p.email ?? null,
          },
        });
        restoredCounts.parties += 1;
      }

      // 5) Upsert Godowns
      for (const g of data.godowns ?? []) {
        await tx.godown.upsert({
          where: { organizationId_code: { organizationId: params.organizationId, code: g.code } },
          create: { organizationId: params.organizationId, code: g.code, name: g.name },
          update: { name: g.name },
        });
        restoredCounts.godowns += 1;
      }

      // 6) Upsert Items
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
              standardCost: toDbDecimal(String(it.standardCost ?? "0")),
              sellingPrice: toDbDecimal(String(it.sellingPrice ?? "0")),
            },
            update: {
              name: it.name,
              standardCost: toDbDecimal(String(it.standardCost ?? "0")),
              sellingPrice: toDbDecimal(String(it.sellingPrice ?? "0")),
            },
          });
          restoredCounts.items += 1;
        }
      }

      // 7) Upsert People
      for (const person of data.people ?? []) {
        await tx.person.upsert({
          where: {
            organizationId_employeeCode: {
              organizationId: params.organizationId,
              employeeCode: person.employeeCode,
            },
          },
          create: {
            organizationId: params.organizationId,
            employeeCode: person.employeeCode,
            fullName: person.fullName,
            email: person.email ?? null,
            workerType: person.workerType ?? "EMPLOYEE",
            dateOfJoining: person.dateOfJoining ? new Date(person.dateOfJoining) : new Date(),
            monthlyCtcOrFee: toDbDecimal(String(person.monthlyCtcOrFee ?? "0")),
            isActive: person.isActive ?? true,
          },
          update: {
            fullName: person.fullName,
            email: person.email ?? null,
            isActive: person.isActive ?? true,
          },
        });
        restoredCounts.people += 1;
      }

      await recordEditLog(
        {
          organizationId: params.organizationId,
          entityType: "BackupJob",
          entityId: actualChecksum.slice(0, 32),
          action: "CREATE",
          nextJson: { checksumSha256: actualChecksum, isEncrypted, restoredCounts },
          reason: `Applied organization backup restore (${recordCount} snapshot records)`,
          actorId: params.actorId ?? null,
        },
        tx
      );
    });
  }

  const job = await prisma.backupJob.create({
    data: {
      organizationId: params.organizationId,
      jobType: params.applyRestore ? "RESTORE_APPLIED" : "RESTORE_VERIFIED",
      checksumSha256: actualChecksum,
      isEncrypted,
      recordCount,
    },
  });

  return { job, verifiedChecksum: actualChecksum, isEncrypted, recordCount, restoredCounts };
}
