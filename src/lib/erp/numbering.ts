import type { Prisma } from "@prisma/client";

export async function generateDocumentNumber(
  organizationId: string,
  documentType: string,
  prefix: string,
  tx: Prisma.TransactionClient,
  padding = 5
): Promise<string> {
  const series = await tx.numberingSeries.upsert({
    where: {
      organizationId_documentType_prefix: {
        organizationId,
        documentType,
        prefix,
      },
    },
    create: {
      organizationId,
      documentType,
      prefix,
      nextNumber: 2,
      padding,
    },
    update: {
      nextNumber: { increment: 1 },
    },
  });

  const num = series.nextNumber - 1;
  return `${prefix}-${String(num).padStart(series.padding, "0")}`;
}
