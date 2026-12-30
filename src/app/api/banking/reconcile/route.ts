import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, roundMoney, toDbDecimal } from "@/lib/decimal";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { assertNotLocked } from "@/lib/governance/record-lock";
import { recordEditLog } from "@/lib/governance/edit-log";
import { importAndAutoReconcileStatement } from "@/lib/erp/banking-reconciliation";

export async function GET() {
  try {
    const session = await requireSession("accounting:read", { readOnly: true });
    const [bankAccounts, imports, rules, voucherLines] = await Promise.all([
      prisma.bankAccount.findMany({
        where: { organizationId: session.organizationId },
        include: { ledgerAccount: { select: { code: true, name: true } } },
        orderBy: { bankName: "asc" },
      }),
      prisma.bankStatementImport.findMany({
        where: { organizationId: session.organizationId },
        include: {
          bankAccount: { select: { bankName: true, accountNumberMasked: true } },
          lines: {
            include: { reconciliation: true },
            orderBy: { txnDate: "desc" },
            take: 100,
          },
        },
        orderBy: { importedAt: "desc" },
        take: 10,
      }),
      prisma.bankMatchRule.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.voucherLine.findMany({
        where: {
          account: { organizationId: session.organizationId, isBankOrCash: true },
          voucher: { organizationId: session.organizationId, status: "POSTED" },
        },
        include: { voucher: { select: { id: true, voucherNumber: true, postingDate: true, narration: true } } },
        orderBy: { voucher: { postingDate: "desc" } },
        take: 60,
      }),
    ]);

    return NextResponse.json({ bankAccounts, imports, rules, voucherLines });
  } catch (error) {
    return handleApiError(error, "Failed to load banking data", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "BANK_ACCOUNT") {
      const schema = z.object({
        ledgerAccountId: z.string().min(1),
        bankName: z.string().min(2),
        accountNumberMasked: z.string().min(4),
        ifscOrRouting: z.string().optional(),
      });
      const input = schema.parse(body);
      const ledger = await prisma.ledgerAccount.findFirst({
        where: { id: input.ledgerAccountId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!ledger) {
        throw new TenantOwnershipError("Ledger account does not belong to the active organization.");
      }
      const bankAccount = await prisma.bankAccount.create({
        data: {
          organizationId: session.organizationId,
          ledgerAccountId: input.ledgerAccountId,
          bankName: input.bankName,
          accountNumberMasked: input.accountNumberMasked,
          ifscOrRouting: input.ifscOrRouting ?? null,
        },
      });
      return NextResponse.json({ bankAccount }, { status: 201 });
    }

    if (body.kind === "IMPORT_CSV") {
      const schema = z.object({
        bankAccountId: z.string().min(1),
        fileName: z.string().default("statement.csv"),
        csvText: z.string().min(5),
      });
      const input = schema.parse(body);
      const bankAccount = await prisma.bankAccount.findFirst({
        where: { id: input.bankAccountId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!bankAccount) {
        throw new TenantOwnershipError("Bank account does not belong to the active organization.");
      }
      const result = await importAndAutoReconcileStatement({
        organizationId: session.organizationId,
        ...input,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "CREATE_RULE") {
      const schema = z.object({
        name: z.string().min(2),
        pattern: z.string().min(2),
        targetAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const targetAccount = await prisma.ledgerAccount.findFirst({
        where: { id: input.targetAccountId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!targetAccount) {
        throw new TenantOwnershipError("Target account does not belong to the active organization.");
      }
      const rule = await prisma.bankMatchRule.create({
        data: {
          organizationId: session.organizationId,
          name: input.name,
          pattern: input.pattern,
          targetAccountId: input.targetAccountId,
        },
      });
      return NextResponse.json({ rule }, { status: 201 });
    }

    if (body.kind === "QUICK_CATEGORIZE" || body.kind === "BULK_CATEGORIZE_BY_RULES") {
      const schema = z.object({
        kind: z.enum(["QUICK_CATEGORIZE", "BULK_CATEGORIZE_BY_RULES"]),
        statementLineId: z.string().min(1).optional(),
        statementLineIds: z.array(z.string().min(1)).optional(),
        targetAccountId: z.string().min(1).optional(),
        narrationOverride: z.string().max(300).optional(),
      });
      const input = schema.parse(body);

      if (
        input.kind === "QUICK_CATEGORIZE" &&
        !input.statementLineId &&
        (!input.statementLineIds || input.statementLineIds.length === 0)
      ) {
        return NextResponse.json(
          { error: "statementLineId or statementLineIds is required for QUICK_CATEGORIZE." },
          { status: 400 }
        );
      }

      const createdSummary = await prisma.$transaction(
        async (tx) => {
          const [org, rules] = await Promise.all([
            tx.organization.findUnique({
              where: { id: session.organizationId },
              select: { baseCurrencyCode: true },
            }),
            tx.bankMatchRule.findMany({
              where: { organizationId: session.organizationId },
              orderBy: { createdAt: "desc" },
            }),
          ]);

          if (input.targetAccountId) {
            const targetAcc = await tx.ledgerAccount.findFirst({
              where: { id: input.targetAccountId, organizationId: session.organizationId },
              select: { id: true },
            });
            if (!targetAcc) {
              throw new TenantOwnershipError(
                "Target ledger account does not belong to the active organization."
              );
            }
          }

          const requestedIds = input.statementLineIds
            ? input.statementLineIds
            : input.statementLineId
              ? [input.statementLineId]
              : undefined;

          const candidateLines = await tx.bankStatementLine.findMany({
            where: {
              ...(requestedIds ? { id: { in: requestedIds } } : {}),
              matchStatus: "UNMATCHED",
              statementImport: { organizationId: session.organizationId },
            },
            include: {
              statementImport: {
                include: {
                  bankAccount: {
                    select: {
                      id: true,
                      bankName: true,
                      ledgerAccountId: true,
                      currencyCode: true,
                    },
                  },
                },
              },
            },
            orderBy: { txnDate: "asc" },
            take: 100,
          });

          if (requestedIds && candidateLines.length === 0) {
            throw new TenantOwnershipError(
              "No unmatched bank statement lines found in the active organization."
            );
          }

          const categorized: Array<{
            statementLineId: string;
            voucherNumber: string;
            voucherId: string;
            voucherType: "PAYMENT" | "RECEIPT";
            amount: string;
            matchedRuleName: string | null;
          }> = [];

          for (const line of candidateLines) {
            const matchedRule =
              rules.find((r) =>
                line.description.toLowerCase().includes(r.pattern.toLowerCase())
              ) ?? null;

            const counterAccountId = input.targetAccountId ?? matchedRule?.targetAccountId ?? null;
            if (!counterAccountId) {
              if (input.kind === "QUICK_CATEGORIZE") {
                throw new Error(
                  `No target ledger account or matching BankMatchRule found for "${line.description}".`
                );
              }
              continue;
            }

            const debitAmt = roundMoney(d(line.debitAmount.toString()), 2);
            const creditAmt = roundMoney(d(line.creditAmount.toString()), 2);
            const isBankOutflow = debitAmt.gt(0);
            const amount = isBankOutflow ? debitAmt : creditAmt;
            if (amount.lte(0)) continue;

            // Enforce active period & banking module locks inside transaction
            await assertNotLocked(
              {
                organizationId: session.organizationId,
                postingDate: line.txnDate,
                moduleKey: "BANKING",
              },
              tx
            );

            const bankLedgerId = line.statementImport.bankAccount.ledgerAccountId;
            if (counterAccountId === bankLedgerId) {
              if (input.kind === "BULK_CATEGORIZE_BY_RULES") continue;
              throw new Error("Counter ledger account cannot be the same as the Bank ledger.");
            }

            // Resolve exchange rate for foreign-currency bank accounts instead of silently booking 1:1
            const lineCurrency = line.statementImport.bankAccount.currencyCode;
            let exchangeRate = "1";
            if (org?.baseCurrencyCode && lineCurrency !== org.baseCurrencyCode) {
              const fx = await tx.exchangeRate.findFirst({
                where: {
                  organizationId: session.organizationId,
                  fromCurrency: lineCurrency,
                  toCurrency: org.baseCurrencyCode,
                  effectiveDate: { lte: line.txnDate },
                },
                orderBy: { effectiveDate: "desc" },
                select: { rate: true },
              });
              if (!fx) {
                throw new Error(
                  `No exchange rate configured for ${lineCurrency} -> ${org.baseCurrencyCode} on or before ${line.txnDate.toISOString().slice(0, 10)}.`
                );
              }
              exchangeRate = fx.rate.toString();
            }

            // Atomic CAS claim prevents concurrent requests from double-posting vouchers for the same line
            const claim = await tx.bankStatementLine.updateMany({
              where: { id: line.id, matchStatus: "UNMATCHED" },
              data: { matchStatus: "RECONCILED" },
            });
            if (claim.count === 0) {
              if (input.kind === "QUICK_CATEGORIZE") {
                throw new Error(`Statement line "${line.description}" has already been reconciled.`);
              }
              continue;
            }

            const voucherType: "PAYMENT" | "RECEIPT" = isBankOutflow ? "PAYMENT" : "RECEIPT";
            const narration =
              input.narrationOverride?.trim() ||
              `Bank Feed Categorize (${line.statementImport.bankAccount.bankName}): ${line.description}`;

            const { voucher } = await createAndPostVoucher(
              {
                organizationId: session.organizationId,
                voucherType,
                postingDate: line.txnDate.toISOString().slice(0, 10),
                referenceNumber: line.reference ?? undefined,
                currencyCode: lineCurrency,
                exchangeRate,
                narration,
                postImmediately: true,
                sourceEntityType: "BankStatementLine",
                sourceEntityId: line.id,
                lines: isBankOutflow
                  ? [
                      {
                        accountId: counterAccountId,
                        debitAmount: toDbDecimal(amount),
                        creditAmount: "0.0000",
                        narration,
                      },
                      {
                        accountId: bankLedgerId,
                        debitAmount: "0.0000",
                        creditAmount: toDbDecimal(amount),
                        narration: `Bank Outflow — ${line.description}`,
                      },
                    ]
                  : [
                      {
                        accountId: bankLedgerId,
                        debitAmount: toDbDecimal(amount),
                        creditAmount: "0.0000",
                        narration: `Bank Inflow — ${line.description}`,
                      },
                      {
                        accountId: counterAccountId,
                        debitAmount: "0.0000",
                        creditAmount: toDbDecimal(amount),
                        narration,
                      },
                    ],
              },
              session.userId,
              tx
            );

            if (voucher.status && voucher.status !== "POSTED") {
              throw new Error(
                `Voucher ${voucher.voucherNumber} is ${voucher.status} (pending approval); bank line cannot be reconciled until posted.`
              );
            }

            const bankVLine = await tx.voucherLine.findFirst({
              where: { voucherId: voucher.id, accountId: bankLedgerId },
              select: { id: true },
            });

            await tx.bankReconciliation.upsert({
              where: { statementLineId: line.id },
              create: {
                statementLineId: line.id,
                voucherLineId: bankVLine?.id ?? null,
                matchedVoucherNo: voucher.voucherNumber,
              },
              update: {
                voucherLineId: bankVLine?.id ?? null,
                matchedVoucherNo: voucher.voucherNumber,
              },
            });

            await recordEditLog(
              {
                organizationId: session.organizationId,
                entityType: "BankReconciliation",
                entityId: line.id,
                action: "POST",
                previousJson: { matchStatus: "UNMATCHED" },
                nextJson: {
                  matchStatus: "RECONCILED",
                  voucherId: voucher.id,
                  voucherNumber: voucher.voucherNumber,
                  counterAccountId,
                  matchedRuleName: matchedRule?.name ?? null,
                },
                reason: `Quick-categorized bank feed line "${line.description}" into ${voucher.voucherNumber}`,
                actorId: session.userId,
              },
              tx
            );

            categorized.push({
              statementLineId: line.id,
              voucherNumber: voucher.voucherNumber,
              voucherId: voucher.id,
              voucherType,
              amount: amount.toFixed(2),
              matchedRuleName: matchedRule?.name ?? null,
            });
          }

          return categorized;
        },
        { maxWait: 10000, timeout: 30000 }
      );

      return NextResponse.json(
        { categorizedCount: createdSummary.length, categorized: createdSummary },
        { status: 201 }
      );
    }

    if (body.kind === "MANUAL_MATCH") {
      const schema = z.object({
        statementLineId: z.string().min(1),
        voucherLineId: z.string().nullable().optional(),
        matchedVoucherNo: z.string().nullable().optional(),
        unmatch: z.boolean().default(false),
      });
      const input = schema.parse(body);

      const matched = await prisma.$transaction(async (tx) => {
        const statementLine = await tx.bankStatementLine.findFirst({
          where: {
            id: input.statementLineId,
            statementImport: { organizationId: session.organizationId },
          },
          select: { id: true },
        });
        if (!statementLine) {
          throw new TenantOwnershipError("Bank statement line does not belong to the active organization.");
        }

        if (input.unmatch) {
          await tx.bankReconciliation.deleteMany({
            where: { statementLineId: statementLine.id },
          });
          await tx.bankStatementLine.update({
            where: { id: statementLine.id },
            data: { matchStatus: "UNMATCHED" },
          });
          return false;
        }

        if (input.voucherLineId) {
          const voucherLine = await tx.voucherLine.findFirst({
            where: {
              id: input.voucherLineId,
              voucher: { organizationId: session.organizationId },
            },
            select: { id: true },
          });
          if (!voucherLine) {
            throw new TenantOwnershipError("Voucher line does not belong to the active organization.");
          }
        }

        await tx.bankReconciliation.upsert({
          where: { statementLineId: statementLine.id },
          create: {
            statementLineId: statementLine.id,
            voucherLineId: input.voucherLineId ?? null,
            matchedVoucherNo: input.matchedVoucherNo ?? "MANUAL",
          },
          update: {
            voucherLineId: input.voucherLineId ?? null,
            matchedVoucherNo: input.matchedVoucherNo ?? "MANUAL",
          },
        });
        await tx.bankStatementLine.update({
          where: { id: statementLine.id },
          data: { matchStatus: "RECONCILED" },
        });
        return true;
      });

      return NextResponse.json({ matched });
    }

    return NextResponse.json({ error: "Unsupported banking operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Banking operation failed", 400);
  }
}
