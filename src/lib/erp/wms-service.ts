import { prisma } from "@/lib/db";
import { d, mulMoney, roundMoney, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { getItemGodownStock, postStockMovement } from "@/lib/erp/inventory-valuation";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { recordEditLog } from "@/lib/governance/edit-log";

export async function createPutawayTask(params: {
  organizationId: string;
  godownId: string;
  grnRef?: string;
  completeImmediately?: boolean;
  lines: Array<{
    itemId: string;
    targetBinId: string;
    quantity: string;
    unitCost: string;
    batchNumber?: string;
  }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const taskNumber = await generateDocumentNumber(params.organizationId, "PUTAWAY", "PUT", tx);

    const task = await tx.putawayTask.create({
      data: {
        organizationId: params.organizationId,
        taskNumber,
        godownId: params.godownId,
        grnRef: params.grnRef ?? null,
        status: params.completeImmediately ? "COMPLETED" : "PENDING",
        lines: {
          create: params.lines.map((l) => ({
            itemId: l.itemId,
            targetBinId: l.targetBinId,
            quantity: toDbDecimal(l.quantity),
            putawayQty: params.completeImmediately ? toDbDecimal(l.quantity) : "0.0000",
          })),
        },
      },
      include: { lines: { include: { item: true, targetBin: true } }, godown: true },
    });

    if (params.completeImmediately) {
      const today = new Date().toISOString().slice(0, 10);
      for (const l of params.lines) {
        await postStockMovement(
          {
            organizationId: params.organizationId,
            itemId: l.itemId,
            godownId: params.godownId,
            binId: l.targetBinId,
            batchNumber: l.batchNumber ?? null,
            movementType: "IN",
            postingDate: today,
            quantity: l.quantity,
            unitCost: l.unitCost,
            sourceType: "PutawayTask",
            sourceId: task.id,
            notes: `Putaway ${taskNumber}`,
          },
          tx
        );
      }
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PutawayTask",
        entityId: task.id,
        action: "CREATE",
        nextJson: task,
        reason: `Putaway task ${taskNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return task;
  });
}

export async function createPickPackAndShip(params: {
  organizationId: string;
  godownId: string;
  salesOrderRef?: string;
  carrierName: string;
  trackingNumber?: string;
  lines: Array<{
    itemId: string;
    sourceBinId: string;
    quantity: string;
    batchNumber?: string;
  }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const picklistNumber = await generateDocumentNumber(params.organizationId, "PICKLIST", "PICK", tx);
    const packageNumber = await generateDocumentNumber(params.organizationId, "PACKAGE", "PKG", tx);
    const shipmentNumber = await generateDocumentNumber(params.organizationId, "SHIPMENT", "SHP", tx);
    const today = new Date().toISOString().slice(0, 10);

    const picklist = await tx.picklist.create({
      data: {
        organizationId: params.organizationId,
        picklistNumber,
        godownId: params.godownId,
        salesOrderRef: params.salesOrderRef ?? null,
        status: "COMPLETED",
        lines: {
          create: params.lines.map((l) => ({
            itemId: l.itemId,
            sourceBinId: l.sourceBinId,
            requestedQty: toDbDecimal(l.quantity),
            pickedQty: toDbDecimal(l.quantity),
          })),
        },
      },
    });

    for (const l of params.lines) {
      await postStockMovement(
        {
          organizationId: params.organizationId,
          itemId: l.itemId,
          godownId: params.godownId,
          binId: l.sourceBinId,
          batchNumber: l.batchNumber ?? null,
          movementType: "OUT",
          postingDate: today,
          quantity: l.quantity,
          sourceType: "Picklist",
          sourceId: picklist.id,
          notes: `Picked & Dispatched (${shipmentNumber})`,
        },
        tx
      );
    }

    const pkg = await tx.package.create({
      data: {
        organizationId: params.organizationId,
        packageNumber,
        picklistId: picklist.id,
        lines: {
          create: params.lines.map((l) => ({
            itemId: l.itemId,
            quantity: toDbDecimal(l.quantity),
          })),
        },
      },
    });

    const shipment = await tx.shipment.create({
      data: {
        organizationId: params.organizationId,
        shipmentNumber,
        packageId: pkg.id,
        carrierName: params.carrierName,
        trackingNumber: params.trackingNumber ?? null,
        status: "DISPATCHED",
      },
      include: { pkg: true },
    });

    return { picklist, pkg, shipment };
  });
}

export async function executeStockTransfer(params: {
  organizationId: string;
  fromGodownId: string;
  toGodownId: string;
  transferDate: string;
  lines: Array<{ itemId: string; quantity: string }>;
  actorId: string;
}) {
  if (params.fromGodownId === params.toGodownId) {
    throw new Error("Source and destination godowns must differ");
  }

  return prisma.$transaction(async (tx) => {
    const transferNumber = await generateDocumentNumber(params.organizationId, "STOCK_TRANSFER", "TRF", tx);

    const transfer = await tx.stockTransfer.create({
      data: {
        organizationId: params.organizationId,
        transferNumber,
        fromGodownId: params.fromGodownId,
        toGodownId: params.toGodownId,
        transferDate: new Date(params.transferDate),
        lines: {
          create: params.lines.map((l) => ({
            itemId: l.itemId,
            quantity: toDbDecimal(l.quantity),
          })),
        },
      },
    });

    for (const line of params.lines) {
      const outEntry = await postStockMovement(
        {
          organizationId: params.organizationId,
          itemId: line.itemId,
          godownId: params.fromGodownId,
          movementType: "OUT",
          postingDate: params.transferDate,
          quantity: line.quantity,
          sourceType: "StockTransfer",
          sourceId: transfer.id,
          notes: `Transfer Out ${transferNumber}`,
        },
        tx
      );

      await postStockMovement(
        {
          organizationId: params.organizationId,
          itemId: line.itemId,
          godownId: params.toGodownId,
          movementType: "IN",
          postingDate: params.transferDate,
          quantity: line.quantity,
          unitCost: outEntry.unitCost.toString(),
          sourceType: "StockTransfer",
          sourceId: transfer.id,
          notes: `Transfer In ${transferNumber}`,
        },
        tx
      );
    }

    return transfer;
  });
}

/**
 * Performs a Physical Stock Count reconciliation, recording ADJUST movements
 * and posting a balanced Inventory Shrinkage/Surplus JOURNAL Voucher.
 */
export async function reconcileStockCount(params: {
  organizationId: string;
  godownId: string;
  countDate: string;
  inventoryAccountId: string;
  adjustmentAccountId: string;
  lines: Array<{ itemId: string; binId?: string | null; countedQty: string }>;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });

    const countNumber = await generateDocumentNumber(params.organizationId, "STOCK_COUNT", "CNT", tx);

    const linePayloads: Array<{
      itemId: string;
      binId: string | null;
      systemQty: string;
      countedQty: string;
      varianceQty: string;
      unitCost: string;
      varianceVal: string;
    }> = [];

    const voucherLines: Array<{
      accountId: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = [];

    for (const line of params.lines) {
      const item = await tx.item.findUniqueOrThrow({ where: { id: line.itemId } });
      const stock = await getItemGodownStock(params.organizationId, item.id, params.godownId, tx);
      const sysQty = d(stock.qty);
      const cntQty = d(line.countedQty);
      const varianceQty = cntQty.minus(sysQty);
      const unitCost = d(stock.unitCost).gt(0)
        ? d(stock.unitCost)
        : d(item.standardCost.toString());
      const varianceVal = roundMoney(mulMoney(varianceQty, unitCost, 4), 2);

      linePayloads.push({
        itemId: item.id,
        binId: line.binId ?? null,
        systemQty: toDbDecimal(sysQty),
        countedQty: toDbDecimal(cntQty),
        varianceQty: toDbDecimal(varianceQty),
        unitCost: toDbDecimal(unitCost),
        varianceVal: toDbDecimal(varianceVal),
      });

      if (!varianceQty.isZero()) {
        await postStockMovement(
          {
            organizationId: params.organizationId,
            itemId: item.id,
            godownId: params.godownId,
            binId: line.binId ?? null,
            movementType: "ADJUST",
            postingDate: params.countDate,
            quantity: varianceQty.toFixed(4),
            unitCost: unitCost.toFixed(4),
            sourceType: "StockCount",
            notes: `Stock Count ${countNumber} variance`,
          },
          tx
        );

        const absVal = toDbDecimal(varianceVal.abs());
        if (varianceVal.gt(0)) {
          voucherLines.push(
            {
              accountId: item.inventoryAccountId ?? params.inventoryAccountId,
              debitAmount: absVal,
              creditAmount: "0.0000",
              narration: `Inventory Surplus (${item.sku})`,
            },
            {
              accountId: params.adjustmentAccountId,
              debitAmount: "0.0000",
              creditAmount: absVal,
              narration: `Stock Count Gain (${countNumber})`,
            }
          );
        } else if (varianceVal.lt(0)) {
          voucherLines.push(
            {
              accountId: params.adjustmentAccountId,
              debitAmount: absVal,
              creditAmount: "0.0000",
              narration: `Inventory Shrinkage (${item.sku})`,
            },
            {
              accountId: item.inventoryAccountId ?? params.inventoryAccountId,
              debitAmount: "0.0000",
              creditAmount: absVal,
              narration: `Stock Count Loss (${countNumber})`,
            }
          );
        }
      }
    }

    let voucherId: string | null = null;
    if (voucherLines.length > 0) {
      const { voucher } = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "JOURNAL",
          postingDate: params.countDate,
          referenceNumber: countNumber,
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          narration: `Physical Stock Count Adjustment (${countNumber})`,
          postImmediately: true,
          sourceEntityType: "StockCount",
          lines: voucherLines,
        },
        params.actorId,
        tx
      );
      voucherId = voucher.id;
    }

    const stockCount = await tx.stockCount.create({
      data: {
        organizationId: params.organizationId,
        countNumber,
        godownId: params.godownId,
        countDate: new Date(params.countDate),
        voucherId,
        lines: { create: linePayloads },
      },
      include: { lines: { include: { item: true } }, godown: true, voucher: true },
    });

    return stockCount;
  });
}
