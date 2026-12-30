import type { BalanceSide, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/auth/rbac";
import { AuthError } from "@/lib/auth/session";
import { RecordLockError } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { getTrialBalance } from "@/lib/accounting/financial-reports";
import { buildFiscalYearCalendar, resolveActorMembership } from "@/lib/erp/company-lifecycle";
import { TenantOwnershipError } from "@/lib/bot/company-guard";
import { d, isEqualMoney, roundMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import type { ErpRole } from "@/types/auth";
import type { TrialBalanceRow } from "@/types/accounting";

export interface SplitVerificationResult {
  canSplit: boolean;
  splitDate: string;
  cutoffAsOfDate: string;
  errors: string[];
  warnings: string[];
  stats: {
    postedVouchersBeforeSplit: number;
    postedVouchersOnOrAfterSplit: number;
    draftVouchersBeforeSplit: number;
    unbalancedVouchersCount: number;
    openInvoicesCount: number;
    openBillsCount: number;
    closingTrialBalanceBalanced: boolean;
    retainedEarningsCarryForward: string;
    accountsWithNonZeroOpening: number;
  };
}

export interface CarryForwardBalanceEntry {
  accountId: string;
  code: string;
  openingBalance: string;
  openingSide: BalanceSide;
}

/**
 * Pure decimal.js opening Trial Balance carry-forward builder for TallyPrime Alt+Y FY Split:
 * - Closes all INCOME & EXPENSE accounts into netProfitFolded and folds that net profit/loss
 *   into Retained Earnings (code "3100" or scheduleIIICode "BS_EQ_RES").
 * - Carries forward all ASSET / LIABILITY / EQUITY closing balances as opening balances.
 * - Guarantees SUM(openingDebit) === SUM(openingCredit) to the exact cent/paisa.
 */
export function computeCarryForwardOpeningBalances(tbRows: TrialBalanceRow[]): {
  entries: CarryForwardBalanceEntry[];
  netProfitFolded: string;
  retainedEarningsAccountId: string | null;
  totalOpeningDebit: string;
  totalOpeningCredit: string;
  isBalanced: boolean;
} {
  let pnlNetCredit = d(0);
  for (const row of tbRows) {
    if (row.nature === "INCOME" || row.nature === "EXPENSE") {
      // Credit excess = profit (+), Debit excess = loss (-)
      pnlNetCredit = pnlNetCredit.plus(d(row.closingCredit)).minus(d(row.closingDebit));
    }
  }

  const retainedRow =
    tbRows.find((r) => r.code === "3100") ??
    tbRows.find((r) => r.scheduleIIICode === "BS_EQ_RES") ??
    null;

  const entries: CarryForwardBalanceEntry[] = [];
  let totalDr = d(0);
  let totalCr = d(0);

  for (const row of tbRows) {
    if (row.nature === "INCOME" || row.nature === "EXPENSE") {
      entries.push({
        accountId: row.accountId,
        code: row.code,
        openingBalance: "0.00",
        openingSide: row.openingSide,
      });
      continue;
    }

    // Signed balance where positive = DR, negative = CR
    let signedDr = d(row.closingDebit).minus(d(row.closingCredit));
    if (retainedRow && row.accountId === retainedRow.accountId && !pnlNetCredit.isZero()) {
      // Profit (positive credit) subtracts from signedDr; Loss (negative credit) adds to signedDr
      signedDr = signedDr.minus(pnlNetCredit);
    }

    const absVal = roundMoney(signedDr.abs(), 2);
    const side: BalanceSide = signedDr.gte(0) ? "DR" : "CR";
    if (side === "DR") totalDr = totalDr.plus(absVal);
    else totalCr = totalCr.plus(absVal);

    entries.push({
      accountId: row.accountId,
      code: row.code,
      openingBalance: toMoneyString(absVal),
      openingSide: absVal.isZero() ? row.openingSide : side,
    });
  }

  // If no Retained Earnings ledger existed, record a synthetic 3100 carry-forward entry
  if (!retainedRow && !pnlNetCredit.isZero()) {
    const absProfit = roundMoney(pnlNetCredit.abs(), 2);
    const side: BalanceSide = pnlNetCredit.gte(0) ? "CR" : "DR";
    if (side === "DR") totalDr = totalDr.plus(absProfit);
    else totalCr = totalCr.plus(absProfit);
    entries.push({
      accountId: "SYNTHETIC_3100",
      code: "3100",
      openingBalance: toMoneyString(absProfit),
      openingSide: side,
    });
  }

  return {
    entries,
    netProfitFolded: toMoneyString(roundMoney(pnlNetCredit, 2)),
    retainedEarningsAccountId: retainedRow?.accountId ?? null,
    totalOpeningDebit: toMoneyString(totalDr),
    totalOpeningCredit: toMoneyString(totalCr),
    isBalanced: isEqualMoney(totalDr, totalCr),
  };
}

/**
 * TallyPrime Alt+Y Pre-Split Data Verification (`List of Errors`):
 * Checks unbalanced vouchers, draft/pending vouchers, and closing TB balance before FY split.
 */
export async function verifyCompanyDataBeforeSplit(params: {
  organizationId: string;
  splitDate: Date;
  actorId?: string;
}): Promise<SplitVerificationResult> {
  if (Number.isNaN(params.splitDate.getTime())) {
    throw new Error("Invalid splitDate provided for FY split verification.");
  }

  if (params.actorId) {
    const membership = await resolveActorMembership(params.actorId, params.organizationId);
    if (!membership) {
      throw new TenantOwnershipError(
        "Access denied: you are not a member of the target company for FY split verification."
      );
    }
    if (!hasPermission(membership.role, "org:manage")) {
      throw new AuthError(
        "Forbidden: missing permission 'org:manage' in target company to verify FY split.",
        403
      );
    }
  }

  const splitStartUtc = new Date(
    Date.UTC(
      params.splitDate.getUTCFullYear(),
      params.splitDate.getUTCMonth(),
      params.splitDate.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
  const cutoffAsOf = new Date(splitStartUtc.getTime() - 1);

  const [
    vouchersBeforeSplit,
    postedOnOrAfterCount,
    draftCount,
    openInvoicesCount,
    openBillsCount,
    closingTb,
  ] = await Promise.all([
    prisma.voucher.findMany({
      where: {
        organizationId: params.organizationId,
        status: "POSTED",
        postingDate: { lte: cutoffAsOf },
      },
      select: { id: true, voucherNumber: true, totalBaseDebit: true, totalBaseCredit: true },
    }),
    prisma.voucher.count({
      where: {
        organizationId: params.organizationId,
        status: "POSTED",
        postingDate: { gte: splitStartUtc },
      },
    }),
    prisma.voucher.count({
      where: {
        organizationId: params.organizationId,
        status: { in: ["DRAFT", "PENDING_APPROVAL"] },
        postingDate: { lte: cutoffAsOf },
      },
    }),
    prisma.salesInvoice.count({
      where: {
        organizationId: params.organizationId,
        status: { in: ["POSTED", "PARTIAL"] },
        invoiceDate: { lte: cutoffAsOf },
      },
    }),
    prisma.vendorBill.count({
      where: {
        organizationId: params.organizationId,
        status: { in: ["POSTED", "PARTIAL"] },
        billDate: { lte: cutoffAsOf },
      },
    }),
    getTrialBalance({
      organizationId: params.organizationId,
      asOfDate: cutoffAsOf,
    }),
  ]);

  const errors: string[] = [];
  const warnings: string[] = [];

  const unbalanced = vouchersBeforeSplit.filter(
    (v) => !isEqualMoney(v.totalBaseDebit.toString(), v.totalBaseCredit.toString())
  );
  if (unbalanced.length > 0) {
    errors.push(
      `Found ${unbalanced.length} unbalanced posted voucher(s) before split date (${unbalanced
        .slice(0, 5)
        .map((v) => v.voucherNumber)
        .join(", ")}). Rectify before splitting.`
    );
  }

  if (!closingTb.totals.isBalanced) {
    errors.push(
      `Closing Trial Balance as of ${cutoffAsOf.toISOString().slice(0, 10)} is out of balance (Dr ${closingTb.totals.closingDebit} vs Cr ${closingTb.totals.closingCredit}).`
    );
  }

  const carryForward = computeCarryForwardOpeningBalances(closingTb.rows);
  if (!carryForward.isBalanced) {
    errors.push(
      `Computed opening carry-forward Trial Balance is out of balance (Dr ${carryForward.totalOpeningDebit} vs Cr ${carryForward.totalOpeningCredit}).`
    );
  }

  if (postedOnOrAfterCount > 0) {
    warnings.push(
      `${postedOnOrAfterCount} posted voucher(s) dated on or after ${splitStartUtc.toISOString().slice(0, 10)} exist in the source company. They will remain in the source company and are NOT included in the opening balances carried into the split child company.`
    );
  }

  if (draftCount > 0) {
    warnings.push(
      `${draftCount} unposted DRAFT / PENDING_APPROVAL voucher(s) exist before ${splitStartUtc.toISOString().slice(0, 10)} and will NOT be included in carried-forward balances.`
    );
  }

  if (openInvoicesCount > 0 || openBillsCount > 0) {
    warnings.push(
      `${openInvoicesCount} open Sales Invoice(s) and ${openBillsCount} open Vendor Bill(s) exist prior to split date; their aggregate AR/AP control balances will carry forward into opening ledgers.`
    );
  }

  if (!carryForward.retainedEarningsAccountId) {
    warnings.push(
      `No Retained Earnings ledger (3100) found; split will auto-create ledger 3100 under Reserves & Surplus to carry forward Net Profit/Loss (${carryForward.netProfitFolded}).`
    );
  }

  const accountsWithNonZeroOpening = carryForward.entries.filter((e) =>
    d(e.openingBalance).gt(0)
  ).length;

  return {
    canSplit: errors.length === 0,
    splitDate: splitStartUtc.toISOString().slice(0, 10),
    cutoffAsOfDate: cutoffAsOf.toISOString().slice(0, 10),
    errors,
    warnings,
    stats: {
      postedVouchersBeforeSplit: vouchersBeforeSplit.length,
      postedVouchersOnOrAfterSplit: postedOnOrAfterCount,
      draftVouchersBeforeSplit: draftCount,
      unbalancedVouchersCount: unbalanced.length,
      openInvoicesCount,
      openBillsCount,
      closingTrialBalanceBalanced: closingTb.totals.isBalanced,
      retainedEarningsCarryForward: carryForward.netProfitFolded,
      accountsWithNonZeroOpening,
    },
  };
}

/**
 * TallyPrime Alt+Y — Split Company Data by Financial Year:
 * 1) Runs mandatory pre-split verification (`List of Errors`).
 * 2) Computes balanced closing TB as of `splitDate - 1ms` and folds prior P&L into Retained Earnings (3100).
 * 3) Atomically creates the split child company with new FY + 12 periods, carried-forward COA & opening balances,
 *    team memberships, and optional masters (Parties, UoMs, Items, Godowns, Cost Centres, Tax Configs).
 * 4) Logs MCA Rule 3(1) EditLogs in both source and split companies.
 */
export async function splitCompanyByFiscalYear(params: {
  organizationId: string;
  actorId: string;
  actorRole: ErpRole;
  splitDate: Date;
  newCompanyName?: string;
  carryForwardMasters?: boolean;
}) {
  if (Number.isNaN(params.splitDate.getTime())) {
    throw new Error("Invalid splitDate provided for FY split.");
  }

  // Anti-IDOR: verify actor's membership and org:manage RBAC specifically in the TARGET organization
  const targetMembership = await resolveActorMembership(params.actorId, params.organizationId);
  if (!targetMembership) {
    throw new TenantOwnershipError(
      "Access denied: you are not a member of the target company to split."
    );
  }
  if (!hasPermission(targetMembership.role, "org:manage")) {
    throw new AuthError(
      "Forbidden: missing permission 'org:manage' in target company to split company data.",
      403
    );
  }

  const sourceOrg = targetMembership.organization;
  if (sourceOrg.status !== "ACTIVE") {
    throw new RecordLockError(
      `Company "${sourceOrg.name}" is ${sourceOrg.status}. Re-open or restore it before splitting.`
    );
  }

  const verification = await verifyCompanyDataBeforeSplit({
    organizationId: sourceOrg.id,
    splitDate: params.splitDate,
    actorId: params.actorId,
  });

  if (!verification.canSplit) {
    throw new Error(`Pre-split verification failed: ${verification.errors.join(" ")}`);
  }

  const splitStartUtc = new Date(`${verification.splitDate}T00:00:00.000Z`);
  const cutoffAsOf = new Date(splitStartUtc.getTime() - 1);
  const closingTb = await getTrialBalance({
    organizationId: params.organizationId,
    asOfDate: cutoffAsOf,
  });
  const carryForward = computeCarryForwardOpeningBalances(closingTb.rows);
  const carryByAccountId = new Map(carryForward.entries.map((e) => [e.accountId, e]));

  const fyStartMonth = splitStartUtc.getUTCMonth() + 1;
  const fyCalendar = buildFiscalYearCalendar(fyStartMonth, splitStartUtc);
  const targetName =
    params.newCompanyName?.trim() || `${sourceOrg.name} (${fyCalendar.code})`;
  const copyMasters = params.carryForwardMasters ?? true;

  const [
    memberships,
    groups,
    ledgers,
    parties,
    uoms,
    itemCategories,
    items,
    godowns,
    ccCategories,
    costCentres,
    taxConfigs,
  ] = await Promise.all([
    prisma.organizationMembership.findMany({ where: { organizationId: sourceOrg.id } }),
    prisma.accountGroup.findMany({ where: { organizationId: sourceOrg.id } }),
    prisma.ledgerAccount.findMany({ where: { organizationId: sourceOrg.id } }),
    copyMasters ? prisma.party.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
    copyMasters ? prisma.unitOfMeasure.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
    copyMasters ? prisma.itemCategory.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
    copyMasters ? prisma.item.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
    copyMasters ? prisma.godown.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
    copyMasters ? prisma.costCentreCategory.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
    copyMasters ? prisma.costCentre.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
    copyMasters ? prisma.taxRegimeConfig.findMany({ where: { organizationId: sourceOrg.id } }) : Promise.resolve([]),
  ]);

  const created = await prisma.$transaction(
    async (tx) => {
      const newOrg = await tx.organization.create({
        data: {
          name: targetName,
          legalName: sourceOrg.legalName,
          baseCurrencyCode: sourceOrg.baseCurrencyCode,
          activeTaxRegime: sourceOrg.activeTaxRegime,
          defaultUxMode: sourceOrg.defaultUxMode,
          status: "ACTIVE",
          gstin: sourceOrg.gstin,
          pan: sourceOrg.pan,
          tan: sourceOrg.tan,
          cin: sourceOrg.cin,
          ein: sourceOrg.ein,
          vatNumber: sourceOrg.vatNumber,
          msmeUdyamNumber: sourceOrg.msmeUdyamNumber,
          lutNumber: sourceOrg.lutNumber,
          lutValidUntil: sourceOrg.lutValidUntil,
          fyStartMonth,
          booksBeginningFrom: splitStartUtc,
          logoUrl: sourceOrg.logoUrl,
          enableEditLogLocked: sourceOrg.enableEditLogLocked,
          featureFlagsJson: (sourceOrg.featureFlagsJson ?? undefined) as Prisma.InputJsonValue | undefined,
          uiConfigJson: (sourceOrg.uiConfigJson ?? undefined) as Prisma.InputJsonValue | undefined,
          templatePrefsJson: (sourceOrg.templatePrefsJson ?? undefined) as Prisma.InputJsonValue | undefined,
          addressJson: (sourceOrg.addressJson ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });

      // Carry over all team memberships (ensuring actor has OWNER/admin access)
      const memberRows =
        memberships.length > 0
          ? memberships.map((m) => ({
              userId: m.userId,
              organizationId: newOrg.id,
              role: m.role,
              isDefault: false,
              isOpenInWorkspace: true,
            }))
          : [
              {
                userId: params.actorId,
                organizationId: newOrg.id,
                role: params.actorRole,
                isDefault: false,
                isOpenInWorkspace: true,
              },
            ];
      await tx.organizationMembership.createMany({
        data: memberRows,
        skipDuplicates: true,
      });

      // Create new Fiscal Year & 12 Accounting Periods starting on splitDate
      const fy = await tx.fiscalYear.create({
        data: {
          organizationId: newOrg.id,
          code: fyCalendar.code,
          startDate: fyCalendar.startDate,
          endDate: fyCalendar.endDate,
        },
      });
      await tx.accountingPeriod.createMany({
        data: fyCalendar.periods.map((p) => ({
          fiscalYearId: fy.id,
          name: p.name,
          periodIndex: p.periodIndex,
          startDate: p.startDate,
          endDate: p.endDate,
        })),
      });

      // Topological multi-level AccountGroup copy preserving arbitrary nesting depth
      const oldGroupIdToNew = new Map<string, string>();
      const remainingGroups = [...groups];
      let madeProgress = true;
      while (remainingGroups.length > 0 && madeProgress) {
        madeProgress = false;
        for (let i = remainingGroups.length - 1; i >= 0; i--) {
          const g = remainingGroups[i];
          if (!g.parentId || oldGroupIdToNew.has(g.parentId)) {
            const ng = await tx.accountGroup.create({
              data: {
                organizationId: newOrg.id,
                code: g.code,
                name: g.name,
                nature: g.nature,
                parentId: g.parentId ? oldGroupIdToNew.get(g.parentId) ?? null : null,
                scheduleIIICode: g.scheduleIIICode,
                isSystem: g.isSystem,
              },
            });
            oldGroupIdToNew.set(g.id, ng.id);
            remainingGroups.splice(i, 1);
            madeProgress = true;
          }
        }
      }
      // Safety fallback if any group has a dangling/cyclic parentId
      for (const g of remainingGroups) {
        const ng = await tx.accountGroup.create({
          data: {
            organizationId: newOrg.id,
            code: g.code,
            name: g.name,
            nature: g.nature,
            parentId: null,
            scheduleIIICode: g.scheduleIIICode,
            isSystem: g.isSystem,
          },
        });
        oldGroupIdToNew.set(g.id, ng.id);
      }

      // Carry forward LedgerAccounts with computed opening balances (P&L zeroed, BS + Retained Earnings carried)
      const oldLedgerIdToNew = new Map<string, string>();
      for (const acc of ledgers) {
        const newGroupId = oldGroupIdToNew.get(acc.groupId);
        if (!newGroupId) continue;
        const cf = carryByAccountId.get(acc.id);
        const createdLedger = await tx.ledgerAccount.create({
          data: {
            organizationId: newOrg.id,
            code: acc.code,
            name: acc.name,
            groupId: newGroupId,
            currencyCode: acc.currencyCode,
            isBankOrCash: acc.isBankOrCash,
            isControlAccount: acc.isControlAccount,
            openingBalance: toDbDecimal(cf?.openingBalance ?? "0.00"),
            openingSide: cf?.openingSide ?? acc.openingSide,
            taxCode: acc.taxCode,
            isActive: acc.isActive,
          },
        });
        oldLedgerIdToNew.set(acc.id, createdLedger.id);
      }

      // If synthetic 3100 Retained Earnings was required, materialize it under Reserves/Capital
      const synthetic3100 = carryForward.entries.find((e) => e.accountId === "SYNTHETIC_3100");
      if (synthetic3100) {
        let reservesGroupId =
          groups.find((g) => g.scheduleIIICode === "BS_EQ_RES" || g.code === "GRP-RESERVES")?.id;
        reservesGroupId = reservesGroupId ? oldGroupIdToNew.get(reservesGroupId) : undefined;
        if (!reservesGroupId) {
          const fallbackGrp = await tx.accountGroup.create({
            data: {
              organizationId: newOrg.id,
              code: "GRP-RESERVES",
              name: "Reserves & Surplus",
              nature: "EQUITY",
              scheduleIIICode: "BS_EQ_RES",
              isSystem: true,
            },
          });
          reservesGroupId = fallbackGrp.id;
        }
        await tx.ledgerAccount.create({
          data: {
            organizationId: newOrg.id,
            code: "3100",
            name: "Retained Earnings / Surplus",
            groupId: reservesGroupId,
            currencyCode: newOrg.baseCurrencyCode,
            openingBalance: toDbDecimal(synthetic3100.openingBalance),
            openingSide: synthetic3100.openingSide,
          },
        });
      }

      let mastersCopied = 0;
      if (copyMasters) {
        if (parties.length > 0) {
          await tx.party.createMany({
            data: parties.map((p) => ({
              organizationId: newOrg.id,
              partyType: p.partyType,
              code: p.code,
              name: p.name,
              email: p.email,
              phone: p.phone,
              taxId: p.taxId,
              placeOfSupply: p.placeOfSupply,
              msmeUdyamNumber: p.msmeUdyamNumber,
              currencyCode: p.currencyCode,
              paymentTermsDays: p.paymentTermsDays,
              creditLimit: p.creditLimit,
              interestRatePct: p.interestRatePct,
              customerGroup: p.customerGroup,
              receivableAccountId: p.receivableAccountId
                ? oldLedgerIdToNew.get(p.receivableAccountId) ?? null
                : null,
              payableAccountId: p.payableAccountId
                ? oldLedgerIdToNew.get(p.payableAccountId) ?? null
                : null,
              salespersonRef: p.salespersonRef,
              isActive: p.isActive,
            })),
            skipDuplicates: true,
          });
          mastersCopied += parties.length;
        }

        const oldUomToNew = new Map<string, string>();
        for (const u of uoms) {
          const nu = await tx.unitOfMeasure.create({
            data: {
              organizationId: newOrg.id,
              code: u.code,
              name: u.name,
            },
          });
          oldUomToNew.set(u.id, nu.id);
          mastersCopied += 1;
        }

        const oldCatToNew = new Map<string, string>();
        for (const c of itemCategories) {
          const nc = await tx.itemCategory.create({
            data: {
              organizationId: newOrg.id,
              code: c.code,
              name: c.name,
            },
          });
          oldCatToNew.set(c.id, nc.id);
          mastersCopied += 1;
        }

        if (items.length > 0) {
          const itemPayloads = items
            .map((it) => {
              const newUomId = oldUomToNew.get(it.uomId);
              if (!newUomId) return null;
              return {
                organizationId: newOrg.id,
                sku: it.sku,
                name: it.name,
                itemType: it.itemType,
                categoryId: it.categoryId ? oldCatToNew.get(it.categoryId) ?? null : null,
                uomId: newUomId,
                hsnSacCode: it.hsnSacCode,
                valuationMethod: it.valuationMethod,
                trackBatch: it.trackBatch,
                trackSerial: it.trackSerial,
                allowNegativeStock: it.allowNegativeStock,
                standardCost: it.standardCost,
                sellingPrice: it.sellingPrice,
                reorderPoint: it.reorderPoint,
                inventoryAccountId: it.inventoryAccountId
                  ? oldLedgerIdToNew.get(it.inventoryAccountId) ?? null
                  : null,
                cogsAccountId: it.cogsAccountId
                  ? oldLedgerIdToNew.get(it.cogsAccountId) ?? null
                  : null,
                salesAccountId: it.salesAccountId
                  ? oldLedgerIdToNew.get(it.salesAccountId) ?? null
                  : null,
                isActive: it.isActive,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          if (itemPayloads.length > 0) {
            await tx.item.createMany({ data: itemPayloads, skipDuplicates: true });
            mastersCopied += itemPayloads.length;
          }
        }

        if (godowns.length > 0) {
          await tx.godown.createMany({
            data: godowns.map((g) => ({
              organizationId: newOrg.id,
              code: g.code,
              name: g.name,
              address: g.address,
              isDefault: g.isDefault,
              isActive: g.isActive,
            })),
            skipDuplicates: true,
          });
          mastersCopied += godowns.length;
        }

        const oldCcCatToNew = new Map<string, string>();
        for (const cat of ccCategories) {
          const ncat = await tx.costCentreCategory.create({
            data: {
              organizationId: newOrg.id,
              name: cat.name,
            },
          });
          oldCcCatToNew.set(cat.id, ncat.id);
        }

        for (const cc of costCentres) {
          const newCatId = oldCcCatToNew.get(cc.categoryId);
          if (!newCatId) continue;
          await tx.costCentre.create({
            data: {
              organizationId: newOrg.id,
              categoryId: newCatId,
              code: cc.code,
              name: cc.name,
              isActive: cc.isActive,
            },
          });
          mastersCopied += 1;
        }

        if (taxConfigs.length > 0) {
          await tx.taxRegimeConfig.createMany({
            data: taxConfigs.map((tc) => ({
              organizationId: newOrg.id,
              regime: tc.regime,
              name: tc.name,
              rulesJson: tc.rulesJson as Prisma.InputJsonValue,
              isDefault: tc.isDefault,
            })),
            skipDuplicates: true,
          });
          mastersCopied += taxConfigs.length;
        }
      }

      await recordEditLog(
        {
          organizationId: sourceOrg.id,
          entityType: "Organization",
          entityId: sourceOrg.id,
          action: "UPDATE",
          nextJson: {
            splitChildOrganizationId: newOrg.id,
            splitChildName: newOrg.name,
            splitDate: verification.splitDate,
            netProfitFolded: carryForward.netProfitFolded,
          },
          reason: `Split company data (Alt+Y) from ${verification.splitDate} into "${newOrg.name}"`,
          actorId: params.actorId,
        },
        tx
      );

      await recordEditLog(
        {
          organizationId: newOrg.id,
          entityType: "Organization",
          entityId: newOrg.id,
          action: "CREATE",
          nextJson: {
            sourceOrganizationId: sourceOrg.id,
            splitDate: verification.splitDate,
            totalOpeningDebit: carryForward.totalOpeningDebit,
            totalOpeningCredit: carryForward.totalOpeningCredit,
            netProfitFoldedIntoRetainedEarnings: carryForward.netProfitFolded,
            mastersCopied,
          },
          reason: `Created FY Split company from "${sourceOrg.name}" with balanced opening Trial Balance`,
          actorId: params.actorId,
        },
        tx
      );

      return { newOrg, mastersCopied };
    },
    { maxWait: 20000, timeout: 45000 }
  );

  return {
    newOrganization: created.newOrg,
    fiscalYearCode: fyCalendar.code,
    verification,
    openingSummary: {
      accountsCarried: ledgers.length,
      totalOpeningDebit: carryForward.totalOpeningDebit,
      totalOpeningCredit: carryForward.totalOpeningCredit,
      isBalanced: carryForward.isBalanced,
      netProfitFoldedIntoRetainedEarnings: carryForward.netProfitFolded,
      mastersCopied: created.mastersCopied,
    },
  };
}
