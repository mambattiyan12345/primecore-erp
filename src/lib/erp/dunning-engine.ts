import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, formatCurrency, mulMoney, roundMoney, sumMoney } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";

export interface DunningRuleInput {
  id: string;
  name: string;
  daysAfterDue: number;
  actionType: string;
  retryPayment: boolean;
}

export interface OverdueInvoiceCandidate {
  id: string;
  invoiceNumber: string;
  invoiceKind?: string;
  customerId: string;
  customerName: string;
  customerEmail?: string | null;
  invoiceDate: string | Date;
  dueDate: string | Date;
  currencyCode: string;
  exchangeRate: string | number;
  grandTotal: string | number;
  balanceDue: string | number;
  status: string;
  reminderCount?: number;
  lastRemindedAt?: string | null;
}

export interface EvaluatedDunningItem {
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  dueDate: string;
  daysOverdue: number;
  agingBucket: "1-15" | "16-30" | "31-60" | "60+";
  currencyCode: string;
  balanceDue: string;
  baseExposure: string;
  matchedRuleName: string;
  matchedActionType: string;
  reminderCount: number;
  lastRemindedAt: string | null;
  subject: string;
  messageBody: string;
}

export const DEFAULT_DUNNING_RULES: DunningRuleInput[] = [
  { id: "default-7", name: "Gentle Reminder (7 Days)", daysAfterDue: 7, actionType: "EMAIL_REMINDER", retryPayment: false },
  { id: "default-15", name: "Second Notice (15 Days)", daysAfterDue: 15, actionType: "EMAIL_REMINDER", retryPayment: false },
  { id: "default-30", name: "Final Overdue Notice (30 Days)", daysAfterDue: 30, actionType: "FINAL_NOTICE", retryPayment: false },
  { id: "default-60", name: "Account Escalation (60 Days)", daysAfterDue: 60, actionType: "ESCALATE", retryPayment: false },
];

export function evaluateOverdueInvoicesForDunning(params: {
  companyName: string;
  baseCurrencyCode: string;
  invoices: OverdueInvoiceCandidate[];
  rules?: DunningRuleInput[];
  asOfDate?: Date;
}): {
  items: EvaluatedDunningItem[];
  totalOverdueBase: string;
  bucketCounts: Record<"1-15" | "16-30" | "31-60" | "60+", number>;
} {
  const asOf = params.asOfDate ?? new Date();
  const asOfUtc = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  const activeRules = (params.rules && params.rules.length > 0 ? params.rules : DEFAULT_DUNNING_RULES)
    .slice()
    .sort((a, b) => a.daysAfterDue - b.daysAfterDue);

  const items: EvaluatedDunningItem[] = [];
  const bucketCounts: Record<"1-15" | "16-30" | "31-60" | "60+", number> = {
    "1-15": 0,
    "16-30": 0,
    "31-60": 0,
    "60+": 0,
  };

  for (const inv of params.invoices) {
    if (inv.invoiceKind === "RETAINER") continue;
    if (!["POSTED", "PARTIAL", "OVERDUE"].includes(inv.status)) continue;
    const balance = roundMoney(d(inv.balanceDue), 2);
    if (balance.lte(0)) continue;

    const dueObj = inv.dueDate instanceof Date ? inv.dueDate : new Date(inv.dueDate);
    if (Number.isNaN(dueObj.getTime())) continue;
    const dueUtc = Date.UTC(dueObj.getUTCFullYear(), dueObj.getUTCMonth(), dueObj.getUTCDate());
    const daysOverdue = Math.floor((asOfUtc - dueUtc) / 86_400_000);
    if (daysOverdue <= 0) continue;

    const agingBucket: "1-15" | "16-30" | "31-60" | "60+" =
      daysOverdue <= 15 ? "1-15" : daysOverdue <= 30 ? "16-30" : daysOverdue <= 60 ? "31-60" : "60+";
    bucketCounts[agingBucket] += 1;

    let matchedRule = activeRules[0];
    for (const r of activeRules) {
      if (daysOverdue >= r.daysAfterDue) {
        matchedRule = r;
      }
    }
    const ruleLabel =
      daysOverdue >= (matchedRule?.daysAfterDue ?? 1)
        ? matchedRule.name
        : `Early Overdue (${daysOverdue}d)`;
    const actionType =
      daysOverdue >= (matchedRule?.daysAfterDue ?? 1) ? matchedRule.actionType : "EMAIL_REMINDER";

    const baseExposure = roundMoney(mulMoney(balance, d(inv.exchangeRate || "1"), 4), 2);
    const dueIso = dueObj.toISOString().slice(0, 10);
    const formattedDue = formatCurrency(balance, inv.currencyCode);
    const subject = `[${params.companyName}] Payment Reminder: Invoice ${inv.invoiceNumber} (${daysOverdue} day${daysOverdue === 1 ? "" : "s"} overdue)`;
    const messageBody =
      `Dear ${inv.customerName},\n\n` +
      `This is a reminder (${ruleLabel}) regarding Invoice ${inv.invoiceNumber} due on ${dueIso}. ` +
      `The outstanding balance is ${formattedDue} (${daysOverdue} day${daysOverdue === 1 ? "" : "s"} past due).\n\n` +
      `Please remit payment at your earliest convenience and share the UTR / payment reference.\n\n` +
      `Regards,\nAccounts Receivable — ${params.companyName}`;

    items.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerId: inv.customerId,
      customerName: inv.customerName,
      customerEmail: inv.customerEmail ?? null,
      dueDate: dueIso,
      daysOverdue,
      agingBucket,
      currencyCode: inv.currencyCode,
      balanceDue: balance.toFixed(2),
      baseExposure: baseExposure.toFixed(2),
      matchedRuleName: ruleLabel,
      matchedActionType: actionType,
      reminderCount: inv.reminderCount ?? 0,
      lastRemindedAt: inv.lastRemindedAt ?? null,
      subject,
      messageBody,
    });
  }

  items.sort((a, b) => b.daysOverdue - a.daysOverdue);
  const totalOverdueBase = roundMoney(sumMoney(items.map((i) => i.baseExposure)), 2).toFixed(2);

  return { items, totalOverdueBase, bucketCounts };
}

export async function getOrganizationDunningQueue(organizationId: string, asOfDate = new Date()) {
  const [org, rules, openInvoices] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, baseCurrencyCode: true },
    }),
    prisma.dunningRule.findMany({
      where: { organizationId },
      orderBy: { daysAfterDue: "asc" },
    }),
    prisma.salesInvoice.findMany({
      where: {
        organizationId,
        status: { in: ["POSTED", "PARTIAL"] },
        balanceDue: { gt: 0 },
      },
      include: { customer: { select: { id: true, name: true, email: true } } },
      orderBy: { dueDate: "asc" },
      take: 250,
    }),
  ]);

  const candidates: OverdueInvoiceCandidate[] = openInvoices.map((inv) => {
    const snap = (inv.taxSnapshotJson ?? {}) as Record<string, unknown>;
    const history = Array.isArray(snap.dunningHistory)
      ? (snap.dunningHistory as Array<{ sentAt?: string }>)
      : [];
    return {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      invoiceKind: inv.invoiceKind,
      customerId: inv.customerId,
      customerName: inv.customer.name,
      customerEmail: inv.customer.email,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate,
      currencyCode: inv.currencyCode,
      exchangeRate: inv.exchangeRate.toString(),
      grandTotal: inv.grandTotal.toString(),
      balanceDue: inv.balanceDue.toString(),
      status: inv.status,
      reminderCount: history.length,
      lastRemindedAt: history.length > 0 ? (history[history.length - 1]?.sentAt ?? null) : null,
    };
  });

  const evaluated = evaluateOverdueInvoicesForDunning({
    companyName: org.name,
    baseCurrencyCode: org.baseCurrencyCode,
    invoices: candidates,
    rules,
    asOfDate,
  });

  return {
    ...evaluated,
    rules: rules.length > 0 ? rules : DEFAULT_DUNNING_RULES,
    hasCustomRules: rules.length > 0,
  };
}

export async function sendPaymentReminder(params: {
  organizationId: string;
  invoiceId: string;
  actorId: string;
  customNote?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [org, invoice, rules] = await Promise.all([
      tx.organization.findUniqueOrThrow({
        where: { id: params.organizationId },
        select: { name: true, baseCurrencyCode: true },
      }),
      tx.salesInvoice.findFirstOrThrow({
        where: { id: params.invoiceId, organizationId: params.organizationId },
        include: { customer: { select: { id: true, name: true, email: true } } },
      }),
      tx.dunningRule.findMany({
        where: { organizationId: params.organizationId },
        orderBy: { daysAfterDue: "asc" },
      }),
    ]);

    if (invoice.invoiceKind === "RETAINER") {
      throw new Error(`Payment reminders cannot be sent for Retainer Invoice ${invoice.invoiceNumber}.`);
    }
    if (!["POSTED", "PARTIAL", "OVERDUE"].includes(invoice.status)) {
      throw new Error(
        `Cannot send payment reminder for invoice ${invoice.invoiceNumber} while in ${invoice.status} status.`
      );
    }

    const balance = roundMoney(d(invoice.balanceDue.toString()), 2);
    if (balance.lte(0)) {
      throw new Error(`Invoice ${invoice.invoiceNumber} has no remaining balance due.`);
    }

    const now = new Date();
    const dueUtc = Date.UTC(
      invoice.dueDate.getUTCFullYear(),
      invoice.dueDate.getUTCMonth(),
      invoice.dueDate.getUTCDate()
    );
    const nowUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const daysOverdue = Math.max(0, Math.floor((nowUtc - dueUtc) / 86_400_000));

    const activeRules = rules.length > 0 ? rules : DEFAULT_DUNNING_RULES;
    let matchedRule = activeRules[0];
    for (const r of activeRules) {
      if (daysOverdue >= r.daysAfterDue) matchedRule = r;
    }

    const formattedBalance = formatCurrency(balance, invoice.currencyCode);
    const subject = `[${org.name}] Payment Reminder: Invoice ${invoice.invoiceNumber}${daysOverdue > 0 ? ` (${daysOverdue}d overdue)` : ""}`;
    const body =
      params.customNote?.trim() ||
      `Payment reminder for Invoice ${invoice.invoiceNumber} (Due ${invoice.dueDate.toISOString().slice(0, 10)}) — Balance Due: ${formattedBalance}.`;

    const existingSnap =
      invoice.taxSnapshotJson && typeof invoice.taxSnapshotJson === "object" && !Array.isArray(invoice.taxSnapshotJson)
        ? (invoice.taxSnapshotJson as Record<string, unknown>)
        : {};
    const prevHistory = Array.isArray(existingSnap.dunningHistory)
      ? (existingSnap.dunningHistory as Array<Record<string, unknown>>)
      : [];
    const entry = {
      sentAt: now.toISOString(),
      actorId: params.actorId,
      channel: invoice.customer.email ? "EMAIL_LOGGED" : "MANUAL_REMINDER",
      recipientEmail: invoice.customer.email ?? null,
      ruleName: matchedRule?.name ?? "Manual Reminder",
      daysOverdue,
      balanceDue: balance.toFixed(2),
      subject,
    };
    const nextHistory = [...prevHistory, entry];

    await tx.salesInvoice.update({
      where: { id: invoice.id },
      data: {
        taxSnapshotJson: {
          ...existingSnap,
          dunningHistory: nextHistory,
          lastRemindedAt: now.toISOString(),
        } as unknown as Prisma.InputJsonValue,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "SalesInvoice",
        entityId: invoice.id,
        action: "UPDATE",
        previousJson: { reminderCount: prevHistory.length },
        nextJson: { reminderCount: nextHistory.length, lastReminder: entry },
        reason: `Sent payment reminder #${nextHistory.length} for ${invoice.invoiceNumber} to ${invoice.customer.name}`,
        actorId: params.actorId,
      },
      tx
    );

    return {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerName: invoice.customer.name,
      recipientEmail: invoice.customer.email ?? null,
      reminderCount: nextHistory.length,
      subject,
      body,
      sentAt: now.toISOString(),
    };
  });
}
