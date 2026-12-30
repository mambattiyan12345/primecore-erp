import type { Prisma, TenderMethod } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, isEqualMoney, mulMoney, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { getItemGodownStock, postStockMovement } from "@/lib/erp/inventory-valuation";
import { recordEditLog } from "@/lib/governance/edit-log";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { TenantOwnershipError } from "@/lib/bot/company-guard";

export async function openPosShift(params: {
  organizationId: string;
  terminalId: string;
  cashierId: string;
  openingFloat: string;
}) {
  const terminal = await prisma.posTerminal.findFirst({
    where: { id: params.terminalId, organizationId: params.organizationId, isActive: true },
  });
  if (!terminal) {
    throw new TenantOwnershipError("POS terminal does not exist or does not belong to the active company.");
  }

  const opening = roundMoney(params.openingFloat, 2);
  if (opening.lt(0)) {
    throw new Error("Opening float cannot be negative.");
  }

  const existingOpen = await prisma.posShift.findFirst({
    where: {
      organizationId: params.organizationId,
      terminalId: params.terminalId,
      status: "OPEN",
    },
  });
  if (existingOpen) {
    throw new Error("Terminal already has an open POS shift. Close it before opening a new one.");
  }

  return prisma.$transaction(async (tx) => {
    const shift = await tx.posShift.create({
      data: {
        organizationId: params.organizationId,
        terminalId: params.terminalId,
        cashierId: params.cashierId,
        openingFloat: toDbDecimal(opening),
        status: "OPEN",
      },
      include: { terminal: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PosShift",
        entityId: shift.id,
        action: "CREATE",
        nextJson: {
          terminalCode: terminal.code,
          terminalName: terminal.name,
          openingFloat: opening.toFixed(2),
          status: shift.status,
        },
        reason: `Opened POS shift on ${terminal.name} (${terminal.code})`,
        actorId: params.cashierId,
      },
      tx
    );

    return shift;
  });
}

export async function closePosShift(params: {
  organizationId: string;
  shiftId: string;
  closingFloat: string;
  actorId?: string;
}) {
  const shift = await prisma.posShift.findFirst({
    where: { id: params.shiftId, organizationId: params.organizationId, status: "OPEN" },
    include: {
      terminal: true,
      invoices: {
        include: { payments: true },
      },
    },
  });
  if (!shift) {
    throw new TenantOwnershipError("Open POS shift not found in the active company.");
  }

  const closing = roundMoney(params.closingFloat, 2);
  if (closing.lt(0)) {
    throw new Error("Closing float cannot be negative.");
  }

  const cashSales = shift.invoices.reduce((sum, inv) => {
    const cashTender = inv.payments
      .filter((p) => p.method === "CASH")
      .reduce((s, p) => s.plus(d(p.amount.toString())), d(0));
    return sum.plus(cashTender);
  }, d(0));

  const expectedCash = roundMoney(d(shift.openingFloat.toString()).plus(cashSales), 2);
  const variance = roundMoney(closing.minus(expectedCash), 2);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.posShift.update({
      where: { id: shift.id },
      data: {
        status: "CLOSED",
        closedAt: new Date(),
        closingFloat: toDbDecimal(closing),
        expectedCash: toDbDecimal(expectedCash),
        varianceAmount: toDbDecimal(variance),
      },
      include: { terminal: true },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PosShift",
        entityId: shift.id,
        action: "POST",
        previousJson: { status: "OPEN", openingFloat: shift.openingFloat.toString() },
        nextJson: {
          status: "CLOSED",
          closingFloat: closing.toFixed(2),
          expectedCash: expectedCash.toFixed(2),
          varianceAmount: variance.toFixed(2),
          receiptCount: shift.invoices.length,
        },
        reason: `Closed POS shift on ${shift.terminal.name} (Variance: ${variance.toFixed(2)})`,
        actorId: params.actorId ?? shift.cashierId,
      },
      tx
    );

    return updated;
  });
}

/**
 * Checks out a Retail POS sale with split tenders (CASH/CARD/UPI/WALLET/BANK_TRANSFER),
 * validates SUM(splits) === grandTotal via decimal.js, freezes multi-rate taxSnapshotJson,
 * posts a balanced POS Voucher, and deducts stocked SKU quantities from the Store/default Godown.
 */
export async function checkoutPosSale(params: {
  organizationId: string;
  terminalId: string;
  shiftId: string;
  customerId?: string | null;
  godownId?: string | null;
  deductStock?: boolean;
  saleDate?: string;
  lines: Array<{
    itemCode?: string | null;
    hsnSacCode?: string | null;
    description: string;
    quantity: string;
    unitPrice: string;
    taxRatePct: string;
  }>;
  payments: Array<{
    method: TenderMethod;
    amount: string;
    reference?: string;
  }>;
  actorId: string;
}) {
  if (!params.lines.length) {
    throw new Error("POS checkout requires at least one line item.");
  }
  if (!params.payments.length) {
    throw new Error("POS checkout requires at least one tender payment.");
  }

  const postingDateStr = params.saleDate ?? new Date().toISOString().slice(0, 10);
  await assertNotLocked({
    organizationId: params.organizationId,
    postingDate: new Date(postingDateStr),
    moduleKey: "SALES",
  });

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { activeTaxRegime: true, baseCurrencyCode: true, gstin: true },
    });
    const terminal = await tx.posTerminal.findFirst({
      where: { id: params.terminalId, organizationId: params.organizationId },
    });
    if (!terminal) {
      throw new TenantOwnershipError("POS terminal does not belong to the active company.");
    }
    const shift = await tx.posShift.findFirst({
      where: {
        id: params.shiftId,
        organizationId: params.organizationId,
        terminalId: terminal.id,
        status: "OPEN",
      },
    });
    if (!shift) {
      throw new Error("No open POS shift found for this terminal. Open a shift before checkout.");
    }

    let customerGstin: string | null = null;
    if (params.customerId) {
      const customer = await tx.party.findFirst({
        where: { id: params.customerId, organizationId: params.organizationId },
        select: { id: true, taxId: true },
      });
      if (!customer) {
        throw new TenantOwnershipError("Customer does not belong to the active company.");
      }
      customerGstin = customer.taxId;
    }

    if (params.godownId) {
      const godown = await tx.godown.findFirst({
        where: { id: params.godownId, organizationId: params.organizationId },
        select: { id: true },
      });
      if (!godown) {
        throw new TenantOwnershipError("Godown does not belong to the active company.");
      }
    }

    const computedLines = params.lines.map((l) => {
      const qty = d(l.quantity);
      const price = d(l.unitPrice);
      const rate = d(l.taxRatePct);
      if (qty.lte(0) || price.lt(0) || rate.lt(0)) {
        throw new Error(`Invalid quantity, unit price, or tax rate on POS line "${l.description}".`);
      }
      const lineSub = roundMoney(mulMoney(qty, price, 4), 2);
      const taxAmt = roundMoney(mulMoney(lineSub, divMoney(rate, 100, 6), 4), 2);
      const lineTot = roundMoney(lineSub.plus(taxAmt), 2);
      return {
        itemCode: l.itemCode?.trim() || null,
        hsnSacCode: l.hsnSacCode?.trim() || null,
        description: l.description.trim(),
        quantity: toDbDecimal(qty),
        unitPrice: toDbDecimal(price),
        taxRatePct: toDbDecimal(rate, 4),
        lineSub,
        taxAmount: toDbDecimal(taxAmt),
        lineTotal: toDbDecimal(lineTot),
      };
    });

    const subtotal = roundMoney(sumMoney(computedLines.map((l) => l.lineSub)), 2);
    const taxTotal = roundMoney(sumMoney(computedLines.map((l) => l.taxAmount)), 2);
    const grandTotal = roundMoney(subtotal.plus(taxTotal), 2);
    const tenderTotal = roundMoney(sumMoney(params.payments.map((p) => p.amount)), 2);

    if (grandTotal.lte(0)) {
      throw new Error("POS sale grand total must be greater than zero.");
    }
    if (!isEqualMoney(grandTotal, tenderTotal, 2)) {
      throw new Error(
        `POS tender mismatch: Split total (${tenderTotal.toFixed(2)}) !== Grand Total (${grandTotal.toFixed(2)})`
      );
    }

    const effectiveRate = subtotal.gt(0)
      ? divMoney(taxTotal.times(100), subtotal, 4).toFixed(4)
      : "0";
    const snapshot = buildTaxSnapshot({
      regime: org.activeTaxRegime,
      taxableAmount: subtotal.toFixed(2),
      taxRatePercent: effectiveRate,
      sellerGstin: org.gstin ?? undefined,
      buyerGstin: customerGstin ?? undefined,
      lines: computedLines.map((l) => ({
        hsnSacCode: l.hsnSacCode ?? undefined,
        description: l.description,
        quantity: l.quantity,
        taxableAmount: l.lineSub.toFixed(2),
        taxRatePercent: l.taxRatePct,
      })),
    });

    const receiptNumber = await generateDocumentNumber(params.organizationId, "POS_INVOICE", "POS", tx);

    const voucherLines: Array<{
      accountId: string;
      debitAmount: string;
      creditAmount: string;
      narration: string;
    }> = params.payments.map((p) => ({
      accountId: p.method === "CASH" ? terminal.cashAccountId : terminal.bankAccountId,
      debitAmount: toDbDecimal(p.amount),
      creditAmount: "0.0000",
      narration: `POS ${p.method} Tender (${receiptNumber})`,
    }));

    voucherLines.push({
      accountId: terminal.salesAccountId,
      debitAmount: "0.0000",
      creditAmount: toDbDecimal(subtotal),
      narration: `POS Retail Sales (${receiptNumber})`,
    });

    if (taxTotal.gt(0)) {
      voucherLines.push({
        accountId: terminal.taxAccountId,
        debitAmount: "0.0000",
        creditAmount: toDbDecimal(taxTotal),
        narration: `POS Output Tax (${org.activeTaxRegime})`,
      });
    }

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "POS",
        postingDate: postingDateStr,
        referenceNumber: receiptNumber,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `POS Sale ${receiptNumber} (${terminal.name})`,
        postImmediately: true,
        sourceEntityType: "PosInvoice",
        taxSnapshotJson: snapshot,
        lines: voucherLines,
      },
      params.actorId,
      tx
    );

    const posInvoice = await tx.posInvoice.create({
      data: {
        organizationId: params.organizationId,
        receiptNumber,
        terminalId: terminal.id,
        shiftId: shift.id,
        customerId: params.customerId ?? null,
        saleDate: new Date(postingDateStr),
        subtotal: toDbDecimal(subtotal),
        taxTotal: toDbDecimal(taxTotal),
        grandTotal: toDbDecimal(grandTotal),
        taxRegime: org.activeTaxRegime,
        taxSnapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        voucherId: voucher.id,
        lines: {
          create: computedLines.map((l) => ({
            itemCode: l.itemCode,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePct: l.taxRatePct,
            taxAmount: l.taxAmount,
            lineTotal: l.lineTotal,
          })),
        },
        payments: {
          create: params.payments.map((p) => ({
            method: p.method,
            amount: toDbDecimal(p.amount),
            reference: p.reference ?? null,
          })),
        },
      },
      include: { lines: true, payments: true, voucher: true },
    });

    // Deduct stock atomically from Store / specified godown for matching non-SERVICE SKUs
    const stockDeductions: Array<{ sku: string; godownCode: string; quantity: string; totalCost: string }> = [];
    const stockWarnings: string[] = [];

    if (params.deductStock !== false) {
      const godowns = await tx.godown.findMany({
        where: { organizationId: params.organizationId, isActive: true },
        orderBy: [{ isDefault: "desc" }, { code: "asc" }],
      });
      const storeGodown =
        (params.godownId ? godowns.find((g) => g.id === params.godownId) : null) ??
        godowns.find((g) => /store|retail|pos/i.test(`${g.code} ${g.name}`)) ??
        godowns[0] ??
        null;

      if (storeGodown) {
        const skuCodes = Array.from(
          new Set(computedLines.map((l) => l.itemCode).filter((c): c is string => Boolean(c)))
        );
        if (skuCodes.length > 0) {
          const matchedItems = await tx.item.findMany({
            where: {
              organizationId: params.organizationId,
              isActive: true,
              OR: skuCodes.map((sku) => ({ sku: { equals: sku, mode: "insensitive" } })),
            },
          });

          for (const line of computedLines) {
            if (!line.itemCode) continue;
            const item = matchedItems.find(
              (it) => it.sku.toLowerCase() === line.itemCode!.toLowerCase()
            );
            if (!item || item.itemType === "SERVICE") continue;

            let targetGodown = storeGodown;
            if (!params.godownId && !item.allowNegativeStock) {
              const primaryStock = await getItemGodownStock(
                params.organizationId,
                item.id,
                storeGodown.id,
                tx
              );
              if (d(primaryStock.qty).lt(d(line.quantity))) {
                let fallbackFound = false;
                for (const alt of godowns) {
                  if (alt.id === storeGodown.id) continue;
                  const altStock = await getItemGodownStock(
                    params.organizationId,
                    item.id,
                    alt.id,
                    tx
                  );
                  if (d(altStock.qty).gte(d(line.quantity))) {
                    targetGodown = alt;
                    fallbackFound = true;
                    break;
                  }
                }
                if (!fallbackFound) {
                  stockWarnings.push(
                    `Skipped auto stock deduction for ${item.sku} (available ${primaryStock.qty}, sold ${line.quantity}).`
                  );
                  continue;
                }
              }
            }

            const move = await postStockMovement(
              {
                organizationId: params.organizationId,
                itemId: item.id,
                godownId: targetGodown.id,
                movementType: "OUT",
                postingDate: postingDateStr,
                quantity: line.quantity,
                sourceType: "PosInvoice",
                sourceId: posInvoice.id,
                notes: `POS Sale ${receiptNumber} (${terminal.code})`,
              },
              tx
            );
            stockDeductions.push({
              sku: item.sku,
              godownCode: targetGodown.code,
              quantity: line.quantity,
              totalCost: d(move.totalValue.toString()).abs().toFixed(2),
            });
          }
        }
      }
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "PosInvoice",
        entityId: posInvoice.id,
        action: "POST",
        nextJson: {
          receiptNumber: posInvoice.receiptNumber,
          subtotal: posInvoice.subtotal.toString(),
          taxTotal: posInvoice.taxTotal.toString(),
          grandTotal: posInvoice.grandTotal.toString(),
          voucherNumber: voucher.voucherNumber,
          stockDeductions,
          stockWarnings,
        },
        reason: `POS Checkout ${receiptNumber}`,
        actorId: params.actorId,
      },
      tx
    );

    return Object.assign(posInvoice, { stockDeductions, stockWarnings });
  }, { maxWait: 10000, timeout: 30000 });
}
