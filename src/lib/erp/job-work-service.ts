import { prisma } from "@/lib/db";
import { d, divMoney, roundMoney, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";
import { postStockMovement } from "@/lib/erp/inventory-valuation";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";

export async function createAndIssueJobWork(params: {
  organizationId: string;
  subcontractorId: string;
  outputItemId: string;
  godownId: string;
  expectedQty: string;
  conversionFee: string;
  issueDate: string;
  itc04Ref?: string;
  materials: Array<{ itemId: string; issuedQty: string }>;
}) {
  return prisma.$transaction(async (tx) => {
    const jobWorkNumber = await generateDocumentNumber(params.organizationId, "JOB_WORK", "JW", tx);
    const challanNumber = await generateDocumentNumber(params.organizationId, "JW_CHALLAN", "JWC", tx);

    const order = await tx.jobWorkOrder.create({
      data: {
        organizationId: params.organizationId,
        jobWorkNumber,
        subcontractorId: params.subcontractorId,
        outputItemId: params.outputItemId,
        godownId: params.godownId,
        expectedQty: toDbDecimal(params.expectedQty),
        conversionFee: toDbDecimal(params.conversionFee),
        status: "MATERIAL_ISSUED",
        challans: {
          create: {
            challanNumber,
            direction: "OUT",
            itc04Ref: params.itc04Ref ?? `ITC04-${challanNumber}`,
          },
        },
        lines: {
          create: params.materials.map((m) => ({
            itemId: m.itemId,
            issuedQty: toDbDecimal(m.issuedQty),
          })),
        },
      },
      include: { subcontractor: true, outputItem: true, challans: true, lines: true },
    });

    for (const mat of params.materials) {
      await postStockMovement(
        {
          organizationId: params.organizationId,
          itemId: mat.itemId,
          godownId: params.godownId,
          movementType: "OUT",
          postingDate: params.issueDate,
          quantity: mat.issuedQty,
          sourceType: "JobWorkOrder",
          sourceId: order.id,
          notes: `Job Work Material Out (${challanNumber})`,
        },
        tx
      );
    }

    return order;
  });
}

export async function receiveJobWorkOutput(params: {
  organizationId: string;
  jobWorkOrderId: string;
  receivedQty: string;
  receiptDate: string;
  inventoryAccountId: string;
  payableAccountId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const jw = await tx.jobWorkOrder.findFirstOrThrow({
      where: { id: params.jobWorkOrderId, organizationId: params.organizationId },
      include: { outputItem: true, subcontractor: true },
    });

    const recQty = d(params.receivedQty);
    const fee = roundMoney(jw.conversionFee.toString(), 2);
    const unitFee = recQty.gt(0) ? divMoney(fee, recQty, 4) : d(0);
    const unitCost = d(jw.outputItem.standardCost.toString()).plus(unitFee);

    await postStockMovement(
      {
        organizationId: params.organizationId,
        itemId: jw.outputItemId,
        godownId: jw.godownId,
        movementType: "IN",
        postingDate: params.receiptDate,
        quantity: recQty.toFixed(4),
        unitCost: unitCost.toFixed(4),
        sourceType: "JobWorkOrder",
        sourceId: jw.id,
        notes: `Job Work Finished Receipt (${jw.jobWorkNumber})`,
      },
      tx
    );

    const challanNumber = await generateDocumentNumber(params.organizationId, "JW_CHALLAN_IN", "JWCI", tx);
    await tx.jobWorkChallan.create({
      data: {
        jobWorkOrderId: jw.id,
        challanNumber,
        direction: "IN",
      },
    });

    let voucherId: string | null = null;
    if (fee.gt(0)) {
      const { voucher } = await createAndPostVoucher(
        {
          organizationId: params.organizationId,
          voucherType: "MANUFACTURING",
          postingDate: params.receiptDate,
          referenceNumber: jw.jobWorkNumber,
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          narration: `Job Work Subcontracting Fee (${jw.jobWorkNumber} - ${jw.subcontractor.name})`,
          postImmediately: true,
          sourceEntityType: "JobWorkOrder",
          lines: [
            {
              accountId: jw.outputItem.inventoryAccountId ?? params.inventoryAccountId,
              partyRef: jw.subcontractorId,
              debitAmount: toDbDecimal(fee),
              creditAmount: "0.0000",
              narration: `Job Work Conversion Capitalized`,
            },
            {
              accountId: jw.subcontractor.payableAccountId ?? params.payableAccountId,
              partyRef: jw.subcontractorId,
              debitAmount: "0.0000",
              creditAmount: toDbDecimal(fee),
              narration: `Subcontractor Payable (${jw.subcontractor.name})`,
            },
          ],
        },
        params.actorId,
        tx
      );
      voucherId = voucher.id;
    }

    const totalRec = d(jw.receivedQty.toString()).plus(recQty);
    return tx.jobWorkOrder.update({
      where: { id: jw.id },
      data: {
        receivedQty: toDbDecimal(totalRec),
        status: totalRec.gte(d(jw.expectedQty.toString())) ? "COMPLETED" : "PARTIAL_RECEIVED",
        voucherId,
      },
      include: { voucher: true, challans: true },
    });
  });
}

/**
 * Job Work IN: Customer supplies raw material for processing;
 * bills conversion service revenue without inflating own inventory.
 */
export async function billCustomerJobWorkIn(params: {
  organizationId: string;
  customerId: string;
  serviceDescription: string;
  conversionFee: string;
  billingDate: string;
  receivableAccountId: string;
  serviceRevenueAccountId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { baseCurrencyCode: true },
    });
    const customer = await tx.party.findFirstOrThrow({
      where: { id: params.customerId, organizationId: params.organizationId },
    });
    const fee = roundMoney(params.conversionFee, 2);
    const jwNumber = await generateDocumentNumber(params.organizationId, "JOB_WORK_IN", "JWI", tx);

    const { voucher } = await createAndPostVoucher(
      {
        organizationId: params.organizationId,
        voucherType: "SALES",
        postingDate: params.billingDate,
        referenceNumber: jwNumber,
        currencyCode: org.baseCurrencyCode,
        exchangeRate: "1",
        narration: `Customer Job Work In ${jwNumber} - ${params.serviceDescription}`,
        postImmediately: true,
        sourceEntityType: "JobWorkIn",
        lines: [
          {
            accountId: customer.receivableAccountId ?? params.receivableAccountId,
            partyRef: customer.id,
            debitAmount: toDbDecimal(fee),
            creditAmount: "0.0000",
            narration: `Job Work In Receivable (${customer.name})`,
          },
          {
            accountId: params.serviceRevenueAccountId,
            partyRef: customer.id,
            debitAmount: "0.0000",
            creditAmount: toDbDecimal(fee),
            narration: `Job Work Conversion Service Revenue (${jwNumber})`,
          },
        ],
      },
      params.actorId,
      tx
    );

    return { jobWorkInNumber: jwNumber, voucher };
  });
}
