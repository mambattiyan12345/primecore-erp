import { prisma } from "@/lib/db";
import { d, isEqualMoney, toDbDecimal } from "@/lib/decimal";

export interface ParsedBankLine {
  txnDate: string;
  description: string;
  reference?: string;
  debitAmount: string;
  creditAmount: string;
}

/**
 * Parses standard bank statement CSV:
 * Date,Description,Reference,Debit,Credit
 */
export function parseBankStatementCsv(csvText: string): ParsedBankLine[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const startIdx = lines[0].toLowerCase().includes("date") ? 1 : 0;
  const parsed: ParsedBankLine[] = [];

  for (let i = startIdx; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cols.length < 4) continue;
    const [txnDate, description, reference, debitRaw, creditRaw] = cols;
    const debit = d(debitRaw || "0");
    const credit = d(creditRaw || "0");
    if (debit.isZero() && credit.isZero()) continue;

    parsed.push({
      txnDate,
      description,
      reference: reference || undefined,
      debitAmount: toDbDecimal(debit),
      creditAmount: toDbDecimal(credit),
    });
  }

  return parsed;
}

export async function importAndAutoReconcileStatement(params: {
  organizationId: string;
  bankAccountId: string;
  fileName: string;
  csvText: string;
}) {
  const parsedLines = parseBankStatementCsv(params.csvText);
  if (parsedLines.length === 0) {
    throw new Error("No valid bank statement lines found in CSV");
  }

  return prisma.$transaction(async (tx) => {
    const bankAcc = await tx.bankAccount.findFirstOrThrow({
      where: { id: params.bankAccountId, organizationId: params.organizationId },
    });

    const voucherLines = await tx.voucherLine.findMany({
      where: {
        accountId: bankAcc.ledgerAccountId,
        voucher: { organizationId: params.organizationId, status: "POSTED" },
      },
      include: { voucher: { select: { voucherNumber: true, postingDate: true } } },
    });

    const stmtImport = await tx.bankStatementImport.create({
      data: {
        organizationId: params.organizationId,
        bankAccountId: bankAcc.id,
        fileName: params.fileName,
        totalLines: parsedLines.length,
      },
    });

    let autoMatchedCount = 0;

    for (const pl of parsedLines) {
      // Bank statement Credit (deposit) matches Ledger Debit; Bank Debit (withdrawal) matches Ledger Credit
      const match = voucherLines.find((vl) => {
        const stmtCredit = d(pl.creditAmount);
        const stmtDebit = d(pl.debitAmount);
        const ledgerDr = d(vl.baseDebit.toString());
        const ledgerCr = d(vl.baseCredit.toString());

        const amountMatches =
          (stmtCredit.gt(0) && isEqualMoney(stmtCredit, ledgerDr, 2)) ||
          (stmtDebit.gt(0) && isEqualMoney(stmtDebit, ledgerCr, 2));
        if (!amountMatches) return false;

        const diffDays =
          Math.abs(new Date(pl.txnDate).getTime() - vl.voucher.postingDate.getTime()) /
          (1000 * 60 * 60 * 24);
        return diffDays <= 7;
      });

      const createdLine = await tx.bankStatementLine.create({
        data: {
          importId: stmtImport.id,
          txnDate: new Date(pl.txnDate),
          description: pl.description,
          reference: pl.reference ?? null,
          debitAmount: pl.debitAmount,
          creditAmount: pl.creditAmount,
          matchStatus: match ? "MATCHED" : "UNMATCHED",
        },
      });

      if (match) {
        autoMatchedCount++;
        await tx.bankReconciliation.create({
          data: {
            statementLineId: createdLine.id,
            voucherLineId: match.id,
            matchedVoucherNo: match.voucher.voucherNumber,
          },
        });
      }
    }

    return {
      importId: stmtImport.id,
      totalLines: parsedLines.length,
      autoMatchedCount,
    };
  });
}
