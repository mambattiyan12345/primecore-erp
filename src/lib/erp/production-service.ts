import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { postStockMovement } from "@/lib/erp/inventory-valuation";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { recordEditLog } from "@/lib/governance/edit-log";

export async function createProductionOrder(params: {
  organizationId: string;
  bomId: string;
  godownId: string;
  targetQty: string;
  plannedDate: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const bom = await tx.billOfMaterial.findFirstOrThrow({
      where: { id: params.bomId, organizationId: params.organizationId },
      include: {
        routing: {
          include: { operations: { orderBy: { sequence: "asc" } } },
        },
      },
    });

    const orderNumber = await generateDocumentNumber(
      params.organizationId,
      "PRODUCTION_ORDER",
      "MO",
      tx
    );

    const order = await tx.productionOrder.create({
      data: {
        organizationId: params.organizationId,
        orderNumber,
        itemId: bom.outputItemId,
        bomId: bom.id,
        routingId: bom.routingId,
        godownId: params.godownId,
        targetQty: toDbDecimal(params.targetQty),
        plannedDate: new Date(params.plannedDate),
        status: "RELEASED",
      },
      include: { item: true, bom: true, godown: true },
    });

    if (bom.routing && bom.routing.operations.length > 0) {
      for (const op of bom.routing.operations) {
        const jobCardNumber = await generateDocumentNumber(
          params.organizationId,
          "JOB_CARD",
          "JC",
          tx
        );
        const plannedMinutes = d(op.setupMinutes.toString()).plus(
          mulMoney(op.runMinutesPerUnit.toString(), params.targetQty, 2)
        );
        await tx.jobCard.create({
          data: {
            organizationId: params.organizationId,
            jobCardNumber,
            productionOrderId: order.id,
            workCenterId: op.workCenterId,
            operationName: op.operationName,
            sequence: op.sequence,
            plannedMinutes: toDbDecimal(plannedMinutes, 2),
          },
        });
      }
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "ProductionOrder",
        entityId: order.id,
        action: "CREATE",
        nextJson: order,
        reason: `Released Production Order ${orderNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return order;
  }, { maxWait: 10000, timeout: 30000 });
}

export async function logJobCardTime(params: {
  organizationId: string;
  jobCardId: string;
  workerName: string;
  minutesSpent: string;
  goodQty: string;
  scrapQty?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const jc = await tx.jobCard.findFirstOrThrow({
      where: { id: params.jobCardId, organizationId: params.organizationId },
    });

    const log = await tx.jobCardTimeLog.create({
      data: {
        jobCardId: jc.id,
        workerName: params.workerName,
        minutesSpent: toDbDecimal(params.minutesSpent, 2),
        goodQty: toDbDecimal(params.goodQty),
        scrapQty: toDbDecimal(params.scrapQty ?? "0"),
      },
    });

    const nextMin = d(jc.actualMinutes.toString()).plus(params.minutesSpent);
    const nextGood = d(jc.completedQty.toString()).plus(params.goodQty);
    const nextScrap = d(jc.scrapQty.toString()).plus(params.scrapQty ?? "0");

    await tx.jobCard.update({
      where: { id: jc.id },
      data: {
        actualMinutes: toDbDecimal(nextMin, 2),
        completedQty: toDbDecimal(nextGood),
        scrapQty: toDbDecimal(nextScrap),
        status: "IN_PROGRESS",
      },
    });

    return log;
  });
}

/**
 * Posts a Production Journal:
 * 1) Consumes raw materials (OUT from StockLedgerEntry at FIFO/Weighted-Avg cost)
 * 2) Absorbs Work Center labor + overhead costs
 * 3) Receives Finished Goods (IN to StockLedgerEntry at rolled-up unit cost)
 * 4) Posts balanced MANUFACTURING Voucher:
 *    Dr Finished Goods Inventory (totalFinishedCost)
 *      Cr Raw Materials Inventory (materialCost)
 *      Cr Manufacturing Overhead / Labor Absorption (laborOverheadCost)
 */
export function computeManufacturingUnitCost(params: {
  materialCost: string;
  laborOverheadCost: string;
  scrapRecoveryValue?: string;
  goodOutputQty: string;
}): { netFinishedCost: string; effectiveUnitCost: string } {
  const qty = d(params.goodOutputQty);
  if (qty.lte(0)) throw new Error("Good output quantity must be > 0");
  const grossCost = d(params.materialCost).plus(d(params.laborOverheadCost));
  const scrapCredit = d(params.scrapRecoveryValue ?? "0");
  const netCost = roundMoney(grossCost.minus(scrapCredit), 2);
  const effectiveUnitCost = roundMoney(divMoney(netCost, qty, 6), 4);
  return {
    netFinishedCost: (netCost.lt(0) ? d(0) : netCost).toFixed(2),
    effectiveUnitCost: (effectiveUnitCost.lt(0) ? d(0) : effectiveUnitCost).toFixed(4),
  };
}

export async function postProductionJournal(params: {
  organizationId: string;
  productionOrderId: string;
  producedQty: string;
  scrapRecoveryValue?: string;
  scrapRecoveryAccountId?: string;
  postingDate: string;
  inventoryAccountId: string;
  overheadAbsorptionAccountId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const order = await tx.productionOrder.findFirstOrThrow({
      where: { id: params.productionOrderId, organizationId: params.organizationId },
      include: {
        item: true,
        bom: { include: { components: { include: { item: true } } } },
        jobCards: { include: { workCenter: true } },
      },
    });

    const prodQty = d(params.producedQty);
    if (prodQty.lte(0)) throw new Error("Produced quantity must be > 0");

    const scale = divMoney(prodQty, order.bom.outputQty.toString(), 8);
    const journalNumber = await generateDocumentNumber(
      params.organizationId,
      "PRODUCTION_JOURNAL",
      "MFGJ",
      tx
    );

    const journalLines: Array<{
      itemId: string;
      direction: string;
      quantity: string;
      unitCost: string;
      totalCost: string;
    }> = [];

    let materialCostTotal = d(0);

    for (const comp of order.bom.components) {
      const scrapMult = d(1).plus(divMoney(comp.scrapPercent.toString(), 100, 6));
      const reqQty = mulMoney(mulMoney(comp.qtyPerBatch.toString(), scale, 6), scrapMult, 4);

      const outEntry = await postStockMovement(
        {
          organizationId: params.organizationId,
          itemId: comp.itemId,
          godownId: order.godownId,
          movementType: "OUT",
          postingDate: params.postingDate,
          quantity: reqQty.toFixed(4),
          sourceType: "ProductionJournal",
          sourceId: order.id,
          notes: `Consumed in ${journalNumber} (${order.orderNumber})`,
        },
        tx
      );

      const lineCost = roundMoney(d(outEntry.totalValue.toString()).abs(), 2);
      materialCostTotal = materialCostTotal.plus(lineCost);
      journalLines.push({
        itemId: comp.itemId,
        direction: "CONSUME",
        quantity: toDbDecimal(reqQty),
        unitCost: toDbDecimal(outEntry.unitCost.toString()),
        totalCost: toDbDecimal(lineCost),
      });
    }

    // Calculate labor & overhead absorption from JobCards (or planned routing hours)
    let laborOverheadCost = d(0);
    for (const jc of order.jobCards) {
      const mins = d(jc.actualMinutes.toString()).gt(0)
        ? d(jc.actualMinutes.toString())
        : d(jc.plannedMinutes.toString());
      const hours = divMoney(mins, 60, 6);
      const rate = d(jc.workCenter.hourlyLaborRate.toString()).plus(
        d(jc.workCenter.hourlyOverheadRate.toString())
      );
      laborOverheadCost = laborOverheadCost.plus(mulMoney(hours, rate, 4));
    }
    laborOverheadCost = roundMoney(laborOverheadCost, 2);

    const scrapRecovery = roundMoney(params.scrapRecoveryValue ?? "0", 2);
    const costCalc = computeManufacturingUnitCost({
      materialCost: materialCostTotal.toFixed(2),
      laborOverheadCost: laborOverheadCost.toFixed(2),
      scrapRecoveryValue: scrapRecovery.toFixed(2),
      goodOutputQty: prodQty.toFixed(4),
    });

    const totalFinishedCost = d(costCalc.netFinishedCost);
    const unitFinishedCost = d(costCalc.effectiveUnitCost);

    await postStockMovement(
      {
        organizationId: params.organizationId,
        itemId: order.itemId,
        godownId: order.godownId,
        movementType: "IN",
        postingDate: params.postingDate,
        quantity: prodQty.toFixed(4),
        unitCost: unitFinishedCost.toFixed(4),
        sourceType: "ProductionJournal",
        sourceId: order.id,
        notes: `Finished Goods Receipt (${journalNumber})`,
      },
      tx
    );

    journalLines.push({
      itemId: order.itemId,
      direction: "PRODUCE",
      quantity: toDbDecimal(prodQty),
      unitCost: toDbDecimal(unitFinishedCost),
      totalCost: toDbDecimal(totalFinishedCost),
    });

    const voucherLines: Array<{
      accountId: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    if (totalFinishedCost.gt(0)) {
      voucherLines.push({
        accountId: order.item.inventoryAccountId ?? params.inventoryAccountId,
        debitAmount: toDbDecimal(totalFinishedCost),
        creditAmount: "0.0000",
        narration: `FG Capitalization ${order.item.sku} (${journalNumber})`,
      });
      if (materialCostTotal.gt(0)) {
        voucherLines.push({
          accountId: params.inventoryAccountId,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(materialCostTotal),
          narration: `Raw Material Consumption (${order.orderNumber})`,
        });
      }
      if (laborOverheadCost.gt(0)) {
        voucherLines.push({
          accountId: params.overheadAbsorptionAccountId,
          debitAmount: "0.0000",
          creditAmount: toDbDecimal(laborOverheadCost),
          narration: `Labor & Overhead Absorption (${order.orderNumber})`,
        });
      }
      if (scrapRecovery.gt(0)) {
        const scrapAccId =
          params.scrapRecoveryAccountId ??
          (
            await tx.ledgerAccount.findFirst({
              where: { organizationId: params.organizationId, code: "4300" },
            })
          )?.id ??
          params.inventoryAccountId;
        voucherLines.push({
          accountId: scrapAccId,
          debitAmount: toDbDecimal(scrapRecovery),
          creditAmount: "0.0000",
          narration: `Scrap Recovery Value (${order.orderNumber})`,
        });
      }
    }

    let voucherId: string | null = null;
    if (voucherLines.length >= 2) {
      const { voucher } = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "MANUFACTURING",
          postingDate: params.postingDate,
          referenceNumber: journalNumber,
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          narration: `Manufacturing Production Journal ${journalNumber} (${order.item.name})`,
          postImmediately: true,
          sourceEntityType: "ProductionJournal",
          lines: voucherLines,
        },
        params.actorId,
        tx
      );
      voucherId = voucher.id;
    }

    const journal = await tx.productionJournal.create({
      data: {
        organizationId: params.organizationId,
        journalNumber,
        productionOrderId: order.id,
        postingDate: new Date(params.postingDate),
        producedQty: toDbDecimal(prodQty),
        materialCost: toDbDecimal(materialCostTotal),
        laborOverheadCost: toDbDecimal(laborOverheadCost),
        totalFinishedCost: toDbDecimal(totalFinishedCost),
        unitFinishedCost: toDbDecimal(unitFinishedCost),
        voucherId,
        lines: { create: journalLines },
      },
      include: { lines: { include: { item: true } }, voucher: true },
    });

    const nextCompleted = d(order.completedQty.toString()).plus(prodQty);
    await tx.productionOrder.update({
      where: { id: order.id },
      data: {
        completedQty: toDbDecimal(nextCompleted),
        status: nextCompleted.gte(d(order.targetQty.toString())) ? "COMPLETED" : "IN_PROGRESS",
      },
    });

    return journal;
  }, { maxWait: 10000, timeout: 30000 });
}
