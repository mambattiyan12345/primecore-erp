import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { d, sumMoney, toMoneyString } from "@/lib/decimal";
import { evaluateMsme43BhCompliance } from "@/lib/tax/india-gst";
import {
  evaluateAccountingAdvisory,
  type AdvisoryContext,
  type AdvisoryEvaluationInput,
} from "@/lib/accounting/advisor-engine";

const requestSchema = z.object({
  context: z.enum([
    "VOUCHER",
    "SALES_INVOICE",
    "VENDOR_BILL",
    "POS_SALE",
    "PAYROLL_RUN",
    "COMPANY_LIFECYCLE",
    "FISCAL_YEAR_CLOSE",
  ]),
  payload: z.record(z.unknown()).default({}),
});

export async function POST(req: Request) {
  try {
    // Allow readOnly so even ARCHIVED statutory vaults can inspect CA/Legal advisory guidance
    const session = await requireSession(undefined, { readOnly: true });
    const body = await req.json();
    const { context, payload } = requestSchema.parse(body);
    const orgId = session.organizationId;

    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: {
        id: true,
        name: true,
        baseCurrencyCode: true,
        activeTaxRegime: true,
        status: true,
        gstin: true,
        pan: true,
        tan: true,
        cin: true,
        ein: true,
        vatNumber: true,
        lutNumber: true,
        lutValidUntil: true,
        enableEditLogLocked: true,
      },
    });

    const evalInput: AdvisoryEvaluationInput = {
      context: context as AdvisoryContext,
      regime: org.activeTaxRegime,
      currencyCode: org.baseCurrencyCode,
    };

    const enrichedMeta: Record<string, unknown> = {
      organizationStatus: org.status,
      activeTaxRegime: org.activeTaxRegime,
      baseCurrencyCode: org.baseCurrencyCode,
    };

    if (context === "VOUCHER") {
      const postingDateStr = typeof payload.postingDate === "string" ? payload.postingDate : "";
      let isPeriodLocked = false;
      let lockedPeriodReason: string | undefined;

      if (postingDateStr && /^\d{4}-\d{2}-\d{2}$/.test(postingDateStr)) {
        const dt = new Date(`${postingDateStr}T12:00:00Z`);
        if (!Number.isNaN(dt.getTime())) {
          const [lockedPeriod, activeLock] = await Promise.all([
            prisma.accountingPeriod.findFirst({
              where: {
                fiscalYear: { organizationId: orgId },
                startDate: { lte: dt },
                endDate: { gte: dt },
                status: { in: ["SOFT_LOCKED", "CLOSED"] },
              },
              select: { name: true, status: true },
            }),
            prisma.recordLock.findFirst({
              where: {
                organizationId: orgId,
                isActive: true,
                OR: [
                  { scopeType: "MODULE", moduleKey: "ACCOUNTING" },
                  {
                    scopeType: "PERIOD",
                    period: {
                      fiscalYear: { organizationId: orgId },
                      startDate: { lte: dt },
                      endDate: { gte: dt },
                    },
                  },
                ],
              },
              select: { reason: true, scopeType: true },
            }),
          ]);
          if (lockedPeriod) {
            isPeriodLocked = true;
            lockedPeriodReason = `Accounting period "${lockedPeriod.name}" is ${lockedPeriod.status}.`;
          } else if (activeLock) {
            isPeriodLocked = true;
            lockedPeriodReason = `${activeLock.scopeType} lock active: ${activeLock.reason}`;
          }
        }
      }

      const rawLines = Array.isArray(payload.lines) ? (payload.lines as Array<Record<string, unknown>>) : [];
      const accountIds = Array.from(
        new Set(rawLines.map((l) => String(l.accountId ?? "")).filter(Boolean))
      );
      const dbAccounts =
        accountIds.length > 0
          ? await prisma.ledgerAccount.findMany({
              where: { organizationId: orgId, id: { in: accountIds } },
              include: { group: { select: { nature: true } } },
            })
          : [];
      const accMap = new Map(dbAccounts.map((a) => [a.id, a]));

      evalInput.voucher = {
        voucherType: String(payload.voucherType ?? "JOURNAL"),
        entryMode: typeof payload.entryMode === "string" ? payload.entryMode : undefined,
        postingDate: postingDateStr || undefined,
        narration: typeof payload.narration === "string" ? payload.narration : "",
        voucherStatus: typeof payload.voucherStatus === "string" ? payload.voucherStatus : undefined,
        isEditingExisting: Boolean(payload.isEditingExisting),
        enableEditLogLocked: org.enableEditLogLocked,
        isPeriodLocked,
        lockedPeriodReason,
        lines: rawLines.map((l) => {
          const acc = accMap.get(String(l.accountId ?? ""));
          return {
            accountId: acc?.id ?? String(l.accountId ?? ""),
            accountCode: acc?.code ?? (typeof l.accountCode === "string" ? l.accountCode : undefined),
            accountName: acc?.name ?? (typeof l.accountName === "string" ? l.accountName : undefined),
            nature: acc?.group.nature ?? (typeof l.nature === "string" ? l.nature : undefined),
            isBankOrCash: acc?.isBankOrCash ?? Boolean(l.isBankOrCash),
            debitAmount: String(l.debitAmount ?? "0"),
            creditAmount: String(l.creditAmount ?? "0"),
          };
        }),
      };
    } else if (context === "SALES_INVOICE") {
      const customerId = typeof payload.customerId === "string" ? payload.customerId : "";
      let buyerGstin =
        typeof payload.buyerGstin === "string" && payload.buyerGstin.trim()
          ? payload.buyerGstin.trim()
          : null;
      let buyerName =
        typeof payload.buyerName === "string" && payload.buyerName.trim()
          ? payload.buyerName.trim()
          : null;
      let placeOfSupply =
        typeof payload.placeOfSupply === "string" && payload.placeOfSupply.trim()
          ? payload.placeOfSupply.trim()
          : null;
      let creditLimit = typeof payload.creditLimit === "string" ? payload.creditLimit : "0";
      let existingCustomerOutstanding = "0.00";
      let paymentTermsDays: number | undefined;

      if (customerId) {
        const [customer, openInvs] = await Promise.all([
          prisma.party.findFirst({
            where: { id: customerId, organizationId: orgId },
            select: {
              name: true,
              taxId: true,
              placeOfSupply: true,
              creditLimit: true,
              paymentTermsDays: true,
            },
          }),
          prisma.salesInvoice.findMany({
            where: {
              organizationId: orgId,
              customerId,
              status: { in: ["POSTED", "PARTIAL"] },
            },
            select: { balanceDue: true, exchangeRate: true },
          }),
        ]);
        if (customer) {
          buyerGstin = buyerGstin ?? customer.taxId;
          buyerName = buyerName ?? customer.name;
          placeOfSupply = placeOfSupply ?? customer.placeOfSupply;
          creditLimit = customer.creditLimit.toString();
          paymentTermsDays = customer.paymentTermsDays;
          existingCustomerOutstanding = toMoneyString(
            sumMoney(
              openInvs.map((inv) =>
                d(inv.balanceDue.toString()).times(d(inv.exchangeRate.toString()))
              )
            )
          );
          enrichedMeta.customer = {
            name: customer.name,
            taxId: customer.taxId,
            placeOfSupply: customer.placeOfSupply,
            paymentTermsDays: customer.paymentTermsDays,
            creditLimit: customer.creditLimit.toString(),
            existingOutstanding: existingCustomerOutstanding,
          };
        }
      }

      evalInput.salesInvoice = {
        docKind: typeof payload.docKind === "string" ? payload.docKind : "INVOICE",
        invoiceKind:
          payload.invoiceKind === "RETAINER" || payload.invoiceKind === "PROGRESS"
            ? payload.invoiceKind
            : "STANDARD",
        sellerGstin: org.gstin,
        buyerGstin,
        buyerName,
        placeOfSupply,
        isInterState: typeof payload.isInterState === "boolean" ? payload.isInterState : undefined,
        isReverseCharge: Boolean(payload.isReverseCharge),
        supplyType: typeof payload.supplyType === "string" ? payload.supplyType : undefined,
        lutNumber: org.lutNumber,
        lutValidUntil: org.lutValidUntil ? org.lutValidUntil.toISOString().slice(0, 10) : null,
        invoiceDate: typeof payload.invoiceDate === "string" ? payload.invoiceDate : undefined,
        dueDate: typeof payload.dueDate === "string" ? payload.dueDate : undefined,
        paymentTermsDays,
        creditLimit,
        existingCustomerOutstanding,
        lines: Array.isArray(payload.lines) ? (payload.lines as never) : [],
      };
    } else if (context === "VENDOR_BILL") {
      const vendorId = typeof payload.vendorId === "string" ? payload.vendorId : "";
      const vendorInvoiceRef =
        typeof payload.vendorInvoiceRef === "string" ? payload.vendorInvoiceRef.trim() : "";

      let sellerGstin =
        typeof payload.sellerGstin === "string" && payload.sellerGstin.trim()
          ? payload.sellerGstin.trim()
          : null;
      let vendorName =
        typeof payload.vendorName === "string" && payload.vendorName.trim()
          ? payload.vendorName.trim()
          : null;
      let msmeUdyamNumber =
        typeof payload.msmeUdyamNumber === "string" && payload.msmeUdyamNumber.trim()
          ? payload.msmeUdyamNumber.trim()
          : null;
      let duplicateVendorInvoiceRef = false;
      let duplicateBillNumber: string | null = null;
      let ytdVendorTaxableTotal = "0.00";

      if (vendorId) {
        const now = new Date();
        const fyStartYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
        const fyStart = new Date(Date.UTC(fyStartYear, 3, 1, 0, 0, 0, 0));

        const [vendor, dupBill, ytdBills] = await Promise.all([
          prisma.party.findFirst({
            where: { id: vendorId, organizationId: orgId },
            select: { name: true, taxId: true, msmeUdyamNumber: true, paymentTermsDays: true },
          }),
          vendorInvoiceRef
            ? prisma.vendorBill.findFirst({
                where: {
                  organizationId: orgId,
                  vendorId,
                  vendorInvoiceRef: { equals: vendorInvoiceRef, mode: "insensitive" },
                  status: { not: "CANCELLED" },
                },
                select: { billNumber: true },
              })
            : Promise.resolve(null),
          prisma.vendorBill.findMany({
            where: {
              organizationId: orgId,
              vendorId,
              status: { not: "CANCELLED" },
              billDate: { gte: fyStart },
            },
            select: { subtotal: true },
          }),
        ]);

        if (vendor) {
          sellerGstin = sellerGstin ?? vendor.taxId;
          vendorName = vendorName ?? vendor.name;
          msmeUdyamNumber = msmeUdyamNumber ?? vendor.msmeUdyamNumber;
          ytdVendorTaxableTotal = toMoneyString(sumMoney(ytdBills.map((b) => b.subtotal.toString())));
          enrichedMeta.vendor = {
            name: vendor.name,
            taxId: vendor.taxId,
            msmeUdyamNumber: vendor.msmeUdyamNumber,
            ytdTaxableTotal: ytdVendorTaxableTotal,
          };
        }
        if (dupBill) {
          duplicateVendorInvoiceRef = true;
          duplicateBillNumber = dupBill.billNumber;
        }
      }

      evalInput.vendorBill = {
        docKind: typeof payload.docKind === "string" ? payload.docKind : "BILL",
        sellerGstin,
        buyerGstin: org.gstin,
        vendorName,
        vendorPan: typeof payload.vendorPan === "string" ? payload.vendorPan : null,
        vendorInvoiceRef: vendorInvoiceRef || null,
        duplicateVendorInvoiceRef,
        duplicateBillNumber,
        billDate: typeof payload.billDate === "string" ? payload.billDate : undefined,
        dueDate: typeof payload.dueDate === "string" ? payload.dueDate : undefined,
        isInterState: typeof payload.isInterState === "boolean" ? payload.isInterState : undefined,
        isReverseCharge: Boolean(payload.isReverseCharge),
        isItcBlocked17_5: Boolean(payload.isItcBlocked17_5),
        blockedItcCategory: (typeof payload.blockedItcCategory === "string"
          ? payload.blockedItcCategory
          : null) as never,
        tdsSection: (typeof payload.tdsSection === "string" ? payload.tdsSection : "") as never,
        tdsRatePct: typeof payload.tdsRatePct === "string" ? payload.tdsRatePct : null,
        ytdVendorTaxableTotal,
        msmeUdyamNumber,
        msmeCategory: (typeof payload.msmeCategory === "string"
          ? payload.msmeCategory
          : undefined) as never,
        hasWrittenAgreement: Boolean(payload.hasWrittenAgreement),
        writtenAgreementDays:
          typeof payload.writtenAgreementDays === "number" ? payload.writtenAgreementDays : undefined,
        lines: Array.isArray(payload.lines) ? (payload.lines as never) : [],
      };
    } else if (context === "POS_SALE") {
      const rawLines = Array.isArray(payload.lines) ? (payload.lines as Array<Record<string, unknown>>) : [];
      const skus = Array.from(
        new Set(rawLines.map((l) => String(l.itemCode ?? "").trim()).filter(Boolean))
      );
      const lowStockItems: Array<{
        sku: string;
        name: string;
        availableQty: string;
        requestedQty: string;
      }> = [];

      if (skus.length > 0) {
        const items = await prisma.item.findMany({
          where: { organizationId: orgId, sku: { in: skus } },
          select: { id: true, sku: true, name: true, itemType: true },
        });
        const nonServiceIds = items.filter((i) => i.itemType !== "SERVICE").map((i) => i.id);
        if (nonServiceIds.length > 0) {
          const stockAgg = await prisma.stockLedgerEntry.groupBy({
            by: ["itemId"],
            where: { organizationId: orgId, itemId: { in: nonServiceIds } },
            _sum: { qtyDelta: true },
          });
          const qtyById = new Map(
            stockAgg.map((s) => [s.itemId, d(s._sum.qtyDelta?.toString() ?? "0")])
          );
          for (const it of items) {
            if (it.itemType === "SERVICE") continue;
            const requested = sumMoney(
              rawLines
                .filter((l) => String(l.itemCode ?? "").trim() === it.sku)
                .map((l) => String(l.quantity ?? "0"))
            );
            const available = qtyById.get(it.id) ?? d(0);
            if (requested.gt(0) && available.lt(requested)) {
              lowStockItems.push({
                sku: it.sku,
                name: it.name,
                availableQty: available.toFixed(2),
                requestedQty: requested.toFixed(2),
              });
            }
          }
        }
      }

      evalInput.posSale = {
        grandTotal: typeof payload.grandTotal === "string" ? payload.grandTotal : undefined,
        cashTender: typeof payload.cashTender === "string" ? payload.cashTender : undefined,
        cardTender: typeof payload.cardTender === "string" ? payload.cardTender : undefined,
        upiTender: typeof payload.upiTender === "string" ? payload.upiTender : undefined,
        walletTender: typeof payload.walletTender === "string" ? payload.walletTender : undefined,
        bankTender: typeof payload.bankTender === "string" ? payload.bankTender : undefined,
        expectedCash: typeof payload.expectedCash === "string" ? payload.expectedCash : undefined,
        closingFloat: typeof payload.closingFloat === "string" ? payload.closingFloat : undefined,
        lowStockItems,
        lines: rawLines as never,
      };
    } else if (context === "PAYROLL_RUN") {
      const targetPersonId = typeof payload.personId === "string" ? payload.personId : "";
      const people = await prisma.person.findMany({
        where: {
          organizationId: orgId,
          isActive: true,
          ...(targetPersonId ? { id: targetPersonId } : {}),
        },
        select: {
          employeeCode: true,
          fullName: true,
          workerType: true,
          pan: true,
          uanNumber: true,
          esiNumber: true,
          bankAccountNumber: true,
          ifscCode: true,
          monthlyCtcOrFee: true,
          epfApplicable: true,
          epfWageCeiling: true,
          esiApplicable: true,
          dateOfJoining: true,
        },
        take: 200,
      });

      evalInput.payrollRun = {
        periodMonth: typeof payload.periodMonth === "string" ? payload.periodMonth : undefined,
        runType: typeof payload.runType === "string" ? payload.runType : "REGULAR",
        peopleCount: people.length,
        people: people.map((p) => ({
          employeeCode: p.employeeCode,
          fullName: p.fullName,
          workerType: p.workerType,
          pan: p.pan,
          uanNumber: p.uanNumber,
          esiNumber: p.esiNumber,
          bankAccountNumber: p.bankAccountNumber,
          ifscCode: p.ifscCode,
          monthlyCtcOrFee: p.monthlyCtcOrFee.toString(),
          epfApplicable: p.epfApplicable,
          epfWageCeiling: p.epfWageCeiling.toString(),
          esiApplicable: p.esiApplicable,
          dateOfJoining: p.dateOfJoining.toISOString().slice(0, 10),
        })),
        statutoryPayableCode:
          typeof payload.statutoryPayableCode === "string" ? payload.statutoryPayableCode : "2150",
        salaryPayableCode:
          typeof payload.salaryPayableCode === "string" ? payload.salaryPayableCode : "2300",
      };
    } else if (context === "COMPANY_LIFECYCLE") {
      const postedVouchersCount = await prisma.voucher.count({
        where: { organizationId: orgId, status: "POSTED" },
      });
      evalInput.companyLifecycle = {
        action: (typeof payload.action === "string" ? payload.action : "OVERVIEW") as never,
        name: typeof payload.name === "string" ? payload.name : org.name,
        status: org.status,
        gstin: payload.gstin !== undefined ? (payload.gstin as string | null) : org.gstin,
        pan: payload.pan !== undefined ? (payload.pan as string | null) : org.pan,
        tan: payload.tan !== undefined ? (payload.tan as string | null) : org.tan,
        cin: payload.cin !== undefined ? (payload.cin as string | null) : org.cin,
        ein: payload.ein !== undefined ? (payload.ein as string | null) : org.ein,
        vatNumber: payload.vatNumber !== undefined ? (payload.vatNumber as string | null) : org.vatNumber,
        lutNumber: payload.lutNumber !== undefined ? (payload.lutNumber as string | null) : org.lutNumber,
        lutValidUntil:
          typeof payload.lutValidUntil === "string"
            ? payload.lutValidUntil
            : org.lutValidUntil
              ? org.lutValidUntil.toISOString().slice(0, 10)
              : null,
        postedVouchersCount:
          typeof payload.postedVouchersCount === "number"
            ? payload.postedVouchersCount
            : postedVouchersCount,
        changingTaxRegimeMidFy: Boolean(payload.changingTaxRegimeMidFy),
        strandedUsersCount:
          typeof payload.strandedUsersCount === "number" ? payload.strandedUsersCount : 0,
      };
    } else if (context === "FISCAL_YEAR_CLOSE") {
      const now = new Date();
      const [draftVouchersCount, pendingApprovalsCount, unmatchedBankLinesCount, openBills] =
        await Promise.all([
          prisma.voucher.count({ where: { organizationId: orgId, status: "DRAFT" } }),
          prisma.approvalRequest.count({ where: { organizationId: orgId, status: "PENDING" } }),
          prisma.bankStatementLine.count({
            where: { statementImport: { organizationId: orgId }, matchStatus: "UNMATCHED" },
          }),
          prisma.vendorBill.findMany({
            where: { organizationId: orgId, status: { in: ["POSTED", "PARTIAL"] }, balanceDue: { gt: 0 } },
            select: {
              billDate: true,
              dueDate: true,
              balanceDue: true,
              vendor: { select: { msmeUdyamNumber: true } },
            },
          }),
        ]);

      let overdueMsmeBillsCount = 0;
      for (const b of openBills) {
        const res = evaluateMsme43BhCompliance({
          msmeUdyamNumber: b.vendor.msmeUdyamNumber,
          billDate: b.billDate,
          dueDate: b.dueDate,
          asOfDate: now,
          balanceDue: b.balanceDue.toString(),
        });
        if (res.applicable && (res.atRiskFor43BhDisallowance || res.dueDateExceedsLimit)) {
          overdueMsmeBillsCount += 1;
        }
      }

      evalInput.fiscalYearClose = {
        fiscalYearCode: typeof payload.fiscalYearCode === "string" ? payload.fiscalYearCode : undefined,
        isClosed: typeof payload.isClosed === "boolean" ? payload.isClosed : undefined,
        draftVouchersCount,
        pendingApprovalsCount,
        unmatchedBankLinesCount,
        overdueMsmeBillsCount,
        trialBalanceBalanced:
          typeof payload.trialBalanceBalanced === "boolean" ? payload.trialBalanceBalanced : true,
      };
      enrichedMeta.fyCloseStats = {
        draftVouchersCount,
        pendingApprovalsCount,
        unmatchedBankLinesCount,
        overdueMsmeBillsCount,
      };
    }

    const result = evaluateAccountingAdvisory(evalInput);
    return NextResponse.json({
      items: result.items,
      summary: result.summary,
      context: result.context,
      regime: result.regime,
      enrichedMeta,
    });
  } catch (error) {
    return handleApiError(error, "Failed to evaluate accounting advisory", 400);
  }
}
