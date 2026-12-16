import type { Prisma, StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, mulMoney, roundMoney, roundRate, toDbDecimal } from "@/lib/decimal";

export interface FifoLayer {
  id: string;
  remainingQty: string;
  unitCost: string;
}

export interface FifoConsumptionResult {
  totalCost: string;
  effectiveUnitCost: string;
  layerUpdates: Array<{ id: string; nextRemainingQty: string }>;
}

/**
 * Pure FIFO layer consumer using decimal.js.
 */
export function computeFifoConsumption(
  layers: FifoLayer[],
  issueQtyInput: string
): FifoConsumptionResult {
  let needed = d(issueQtyInput);
  if (needed.lte(0)) {
    throw new Error("Issue quantity must be > 0");
  }

  let totalCost = d(0);
  const layerUpdates: Array<{ id: string; nextRemainingQty: string }> = [];

  for (const layer of layers) {
    if (needed.lte(0)) break;
    const avail = d(layer.remainingQty);
    if (avail.lte(0)) continue;

    const take = avail.gte(needed) ? needed : avail;
    totalCost = totalCost.plus(mulMoney(take, layer.unitCost, 6));
    const nextRem = avail.minus(take);
    layerUpdates.push({
      id: layer.id,
      nextRemainingQty: toDbDecimal(nextRem),
    });
    needed = needed.minus(take);
  }

  if (needed.gt(0)) {
    throw new Error(`Insufficient FIFO stock layers: short by ${needed.toFixed(4)} units`);
  }

  const totalRounded = roundMoney(totalCost, 2);
  const effectiveUnitCost = roundRate(divMoney(totalCost, issueQtyInput, 8));

  return {
    totalCost: totalRounded.toFixed(2),
    effectiveUnitCost: effectiveUnitCost.toFixed(8),
    layerUpdates,
  };
}

/**
 * Pure Moving Weighted-Average cost calculator using decimal.js.
 */
export function computeWeightedAverageCost(params: {
  existingQty: string;
  existingValue: string;
  incomingQty: string;
  incomingUnitCost: string;
}): { newQty: string; newValue: string; newUnitCost: string } {
  const curQty = d(params.existingQty);
  const curVal = d(params.existingValue);
  const inQty = d(params.incomingQty);
  const inVal = mulMoney(inQty, params.incomingUnitCost, 4);

  const newQty = curQty.plus(inQty);
  const newVal = curVal.plus(inVal);

  if (newQty.lte(0)) {
    return { newQty: "0.0000", newValue: "0.0000", newUnitCost: "0.00000000" };
  }

  const newUnitCost = divMoney(newVal, newQty, 8);
  return {
    newQty: toDbDecimal(newQty),
    newValue: toDbDecimal(newVal),
    newUnitCost: toDbDecimal(newUnitCost, 8),
  };
}

export async function getItemGodownStock(
  organizationId: string,
  itemId: string,
  godownId: string,
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  const entries = await client.stockLedgerEntry.findMany({
    where: { organizationId, itemId, godownId },
    select: { qtyDelta: true, totalValue: true },
  });

  const qty = entries.reduce((acc, e) => acc.plus(d(e.qtyDelta.toString())), d(0));
  const value = entries.reduce((acc, e) => acc.plus(d(e.totalValue.toString())), d(0));
  const unitCost = qty.gt(0) ? divMoney(value, qty, 8) : d(0);

  return {
    qty: toDbDecimal(qty),
    value: toDbDecimal(value),
    unitCost: toDbDecimal(unitCost, 8),
  };
}

/**
 * Posts an immutable StockLedgerEntry with FIFO or Weighted Average valuation,
 * optional BatchLot / SerialNumber updates, and negative-stock enforcement.
 */
export async function postStockMovement(
  params: {
    organizationId: string;
    itemId: string;
    godownId: string;
    binId?: string | null;
    batchNumber?: string | null;
    serialCodes?: string[];
    movementType: StockMovementType;
    postingDate: string;
    quantity: string;
    unitCost?: string;
    sourceType?: string;
    sourceId?: string;
    notes?: string;
  },
  externalTx?: Prisma.TransactionClient
) {
  const runInTx = async (tx: Prisma.TransactionClient) => {
    const item = await tx.item.findFirstOrThrow({
      where: { id: params.itemId, organizationId: params.organizationId },
    });

    const qtyAbs = d(params.quantity).abs();
    if (qtyAbs.lte(0)) throw new Error("Movement quantity must be > 0");

    const isInbound =
      params.movementType === "IN" ||
      (params.movementType === "ADJUST" && d(params.quantity).gt(0));

    let resolvedUnitCost = d(params.unitCost ?? item.standardCost.toString());
    let totalValue = d(0);
    let remainingLayerQty = d(0);

    const currentStock = await getItemGodownStock(
      params.organizationId,
      item.id,
      params.godownId,
      tx
    );

    if (isInbound) {
      totalValue = roundMoney(mulMoney(qtyAbs, resolvedUnitCost, 4), 2);
      remainingLayerQty = qtyAbs;
    } else {
      if (!item.allowNegativeStock && d(currentStock.qty).lt(qtyAbs)) {
        throw new Error(
          `Negative stock blocked for ${item.sku}: available ${currentStock.qty}, requested ${qtyAbs.toFixed(4)}`
        );
      }

      if (item.valuationMethod === "FIFO") {
        const openLayers = await tx.stockLedgerEntry.findMany({
          where: {
            organizationId: params.organizationId,
            itemId: item.id,
            godownId: params.godownId,
            qtyDelta: { gt: 0 },
            remainingLayerQty: { gt: 0 },
          },
          orderBy: [{ postingDate: "asc" }, { createdAt: "asc" }],
        });

        const fifo = computeFifoConsumption(
          openLayers.map((l) => ({
            id: l.id,
            remainingQty: l.remainingLayerQty.toString(),
            unitCost: l.unitCost.toString(),
          })),
          qtyAbs.toFixed(4)
        );

        for (const upd of fifo.layerUpdates) {
          await tx.stockLedgerEntry.update({
            where: { id: upd.id },
            data: { remainingLayerQty: upd.nextRemainingQty },
          });
        }
        resolvedUnitCost = d(fifo.effectiveUnitCost);
        totalValue = d(fifo.totalCost).negated();
      } else {
        resolvedUnitCost =
          d(currentStock.qty).gt(0)
            ? d(currentStock.unitCost)
            : d(item.standardCost.toString());
        totalValue = roundMoney(mulMoney(qtyAbs, resolvedUnitCost, 4), 2).negated();
      }
    }

    let batchLotId: string | null = null;
    if (params.batchNumber) {
      const existingBatch = await tx.batchLot.findUnique({
        where: {
          organizationId_itemId_batchNumber: {
            organizationId: params.organizationId,
            itemId: item.id,
            batchNumber: params.batchNumber,
          },
        },
      });
      const deltaBatchQty = isInbound ? qtyAbs : qtyAbs.negated();
      if (existingBatch) {
        const nextQty = d(existingBatch.qtyOnHand.toString()).plus(deltaBatchQty);
        if (nextQty.lt(0)) throw new Error(`Insufficient batch ${params.batchNumber} quantity`);
        await tx.batchLot.update({
          where: { id: existingBatch.id },
          data: { qtyOnHand: toDbDecimal(nextQty), binId: params.binId ?? existingBatch.binId },
        });
        batchLotId = existingBatch.id;
      } else {
        if (!isInbound) throw new Error(`Batch ${params.batchNumber} not found`);
        const createdBatch = await tx.batchLot.create({
          data: {
            organizationId: params.organizationId,
            itemId: item.id,
            batchNumber: params.batchNumber,
            binId: params.binId ?? null,
            qtyOnHand: toDbDecimal(qtyAbs),
            unitCost: toDbDecimal(resolvedUnitCost),
          },
        });
        batchLotId = createdBatch.id;
      }
    }

    let firstSerialId: string | null = null;
    if (params.serialCodes && params.serialCodes.length > 0) {
      for (const sCode of params.serialCodes) {
        if (isInbound) {
          const s = await tx.serialNumber.upsert({
            where: {
              organizationId_itemId_serialCode: {
                organizationId: params.organizationId,
                itemId: item.id,
                serialCode: sCode,
              },
            },
            create: {
              organizationId: params.organizationId,
              itemId: item.id,
              serialCode: sCode,
              binId: params.binId ?? null,
              status: "IN_STOCK",
              unitCost: toDbDecimal(resolvedUnitCost),
            },
            update: {
              status: "IN_STOCK",
              binId: params.binId ?? null,
            },
          });
          if (!firstSerialId) firstSerialId = s.id;
        } else {
          const s = await tx.serialNumber.findUniqueOrThrow({
            where: {
              organizationId_itemId_serialCode: {
                organizationId: params.organizationId,
                itemId: item.id,
                serialCode: sCode,
              },
            },
          });
          await tx.serialNumber.update({
            where: { id: s.id },
            data: { status: "DISPATCHED" },
          });
          if (!firstSerialId) firstSerialId = s.id;
        }
      }
    }

    const entry = await tx.stockLedgerEntry.create({
      data: {
        organizationId: params.organizationId,
        itemId: item.id,
        godownId: params.godownId,
        binId: params.binId ?? null,
        batchLotId,
        serialNumberId: firstSerialId,
        movementType: params.movementType,
        postingDate: new Date(params.postingDate),
        qtyDelta: toDbDecimal(isInbound ? qtyAbs : qtyAbs.negated()),
        remainingLayerQty: toDbDecimal(remainingLayerQty),
        unitCost: toDbDecimal(resolvedUnitCost, 8),
        totalValue: toDbDecimal(totalValue),
        sourceType: params.sourceType ?? null,
        sourceId: params.sourceId ?? null,
        notes: params.notes ?? null,
      },
    });

    return entry;
  };

  if (externalTx) return runInTx(externalTx);
  return prisma.$transaction(runInTx);
}
