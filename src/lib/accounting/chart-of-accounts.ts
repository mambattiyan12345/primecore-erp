import type { AccountNature, BalanceSide, Prisma } from "@prisma/client";

export interface DefaultAccountGroupSpec {
  code: string;
  name: string;
  nature: AccountNature;
  parentCode?: string;
  scheduleIIICode: string;
  accounts?: Array<{
    code: string;
    name: string;
    isBankOrCash?: boolean;
    isControlAccount?: boolean;
    openingSide?: BalanceSide;
    taxCode?: string;
  }>;
}

/**
 * Complete 28 TallyPrime Account Groups (15 Primary + 13 Sub-Groups)
 * mapped to Companies Act 2013 Schedule III Division I/II financial reporting lines,
 * with split Indian GST, Statutory Payroll, Staff Loan, GRNI, and Gratuity ledgers.
 */
export const TALLY_28_GROUPS: DefaultAccountGroupSpec[] = [
  // 1-15 Primary Groups
  {
    code: "GRP-CAP",
    name: "Capital Account",
    nature: "EQUITY",
    scheduleIIICode: "BS_EQ_CAP",
    accounts: [
      { code: "3000", name: "Equity Share Capital", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-LOAN-LIAB",
    name: "Loans (Liability)",
    nature: "LIABILITY",
    scheduleIIICode: "BS_NCL_BORR",
  },
  {
    code: "GRP-CL",
    name: "Current Liabilities",
    nature: "LIABILITY",
    scheduleIIICode: "BS_CL_OTHER",
    accounts: [
      { code: "2200", name: "Unearned / Deferred Subscription Revenue", openingSide: "CR" },
      { code: "2210", name: "Goods Received Not Invoiced (GRNI Clearing)", openingSide: "CR" },
      { code: "2220", name: "Customer Advances / Retainer Liability", openingSide: "CR" },
      { code: "2230", name: "Customer Loyalty Points Liability", openingSide: "CR" },
      { code: "2300", name: "Net Salaries & Contractor Payable", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-FA",
    name: "Fixed Assets",
    nature: "ASSET",
    scheduleIIICode: "BS_NCA_PPE",
    accounts: [
      { code: "1500", name: "Plant & Machinery", openingSide: "DR" },
      { code: "1510", name: "Computer & IT Equipment", openingSide: "DR" },
      { code: "1590", name: "Accumulated Depreciation", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-INV",
    name: "Investments",
    nature: "ASSET",
    scheduleIIICode: "BS_NCA_INV",
  },
  {
    code: "GRP-CA",
    name: "Current Assets",
    nature: "ASSET",
    scheduleIIICode: "BS_CA_OTHER",
    accounts: [
      // Per ICAI Schedule III Guidance Note: Balances with government authorities (GST ITC / TDS Receivable) belong under Other Current Assets (BS_CA_OTHER)
      { code: "1200", name: "Input GST / VAT Credit Receivable", openingSide: "DR", taxCode: "INPUT_TAX" },
      { code: "1201", name: "Input CGST Credit", openingSide: "DR", taxCode: "INPUT_CGST" },
      { code: "1202", name: "Input SGST / UTGST Credit", openingSide: "DR", taxCode: "INPUT_SGST" },
      { code: "1203", name: "Input IGST Credit", openingSide: "DR", taxCode: "INPUT_IGST" },
      { code: "1204", name: "Input GST Cess Credit", openingSide: "DR", taxCode: "INPUT_CESS" },
      { code: "1205", name: "Input GST Credit — RCM", openingSide: "DR", taxCode: "INPUT_RCM" },
      { code: "1210", name: "TDS Receivable & Advance Income Tax", openingSide: "DR", taxCode: "TDS_RECEIVABLE" },
    ],
  },
  {
    code: "GRP-BRANCH",
    name: "Branch / Divisions",
    nature: "ASSET",
    scheduleIIICode: "BS_CA_OTHER",
  },
  {
    code: "GRP-MISC-EXP",
    name: "Misc. Expenses (ASSET)",
    nature: "ASSET",
    scheduleIIICode: "BS_NCA_OTHER",
  },
  {
    code: "GRP-SUSPENSE",
    name: "Suspense A/c",
    nature: "LIABILITY",
    scheduleIIICode: "BS_CL_OTHER",
  },
  {
    code: "GRP-REV",
    name: "Sales Accounts",
    nature: "INCOME",
    scheduleIIICode: "PL_REV_OPS",
    accounts: [
      { code: "4000", name: "Sales Revenue - Domestic", openingSide: "CR" },
      { code: "4010", name: "Sales Revenue - Export", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-PURCH",
    name: "Purchase Accounts",
    nature: "EXPENSE",
    scheduleIIICode: "PL_EXP_COGS",
    accounts: [
      { code: "5000", name: "Cost of Goods Sold / Purchases", openingSide: "DR" },
    ],
  },
  {
    code: "GRP-DIR-INC",
    name: "Direct Incomes",
    nature: "INCOME",
    scheduleIIICode: "PL_REV_OPS",
    accounts: [
      { code: "4300", name: "Scrap & By-Product Recovery Income", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-IND-INC",
    name: "Indirect Incomes",
    nature: "INCOME",
    scheduleIIICode: "PL_REV_OTHER",
    accounts: [
      { code: "4200", name: "Realized / Unrealized Forex Gain", openingSide: "CR" },
      { code: "4210", name: "Loyalty Breakage & Other Operating Income", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-DIR-EXP",
    name: "Direct Expenses",
    nature: "EXPENSE",
    scheduleIIICode: "PL_EXP_COGM",
    accounts: [
      { code: "5100", name: "Manufacturing Overhead Absorption", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-IND-EXP",
    name: "Indirect Expenses",
    nature: "EXPENSE",
    scheduleIIICode: "PL_EXP_OTHER",
    accounts: [
      { code: "6000", name: "Salaries & Wages", openingSide: "DR" },
      { code: "6010", name: "Gratuity & Employee Benefit Expense", openingSide: "DR" },
      { code: "6100", name: "Office Rent & Utilities", openingSide: "DR" },
      { code: "6200", name: "Depreciation Expense", openingSide: "DR" },
      { code: "6300", name: "Realized / Unrealized Forex Loss", openingSide: "DR" },
      { code: "6400", name: "Ineligible Input Tax Expense (Sec 17(5))", openingSide: "DR" },
      { code: "6510", name: "Payment Gateway & Merchant Processing Fees", openingSide: "DR" },
    ],
  },

  // 16-28 Sub-Groups
  {
    code: "GRP-RESERVES",
    name: "Reserves & Surplus",
    nature: "EQUITY",
    parentCode: "GRP-CAP",
    scheduleIIICode: "BS_EQ_RES",
    accounts: [
      { code: "3100", name: "Retained Earnings / Surplus", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-BANK-OD",
    name: "Bank OD A/c",
    nature: "LIABILITY",
    parentCode: "GRP-LOAN-LIAB",
    scheduleIIICode: "BS_CL_BORR",
  },
  {
    code: "GRP-SEC-LOAN",
    name: "Secured Loans",
    nature: "LIABILITY",
    parentCode: "GRP-LOAN-LIAB",
    scheduleIIICode: "BS_NCL_BORR",
  },
  {
    code: "GRP-UNSEC-LOAN",
    name: "Unsecured Loans",
    nature: "LIABILITY",
    parentCode: "GRP-LOAN-LIAB",
    scheduleIIICode: "BS_NCL_BORR",
  },
  {
    code: "GRP-CL-TAX",
    name: "Duties & Taxes",
    nature: "LIABILITY",
    parentCode: "GRP-CL",
    scheduleIIICode: "BS_CL_TAX",
    accounts: [
      { code: "2100", name: "Output GST / Sales Tax / VAT Payable", openingSide: "CR", taxCode: "OUTPUT_TAX" },
      { code: "2101", name: "Output CGST Payable", openingSide: "CR", taxCode: "OUTPUT_CGST" },
      { code: "2102", name: "Output SGST / UTGST Payable", openingSide: "CR", taxCode: "OUTPUT_SGST" },
      { code: "2103", name: "Output IGST Payable", openingSide: "CR", taxCode: "OUTPUT_IGST" },
      { code: "2104", name: "Output GST Cess Payable", openingSide: "CR", taxCode: "OUTPUT_CESS" },
      { code: "2105", name: "RCM GST Liability Payable (Cash)", openingSide: "CR", taxCode: "OUTPUT_RCM" },
      { code: "2150", name: "Statutory Payroll Payables (EPF/ESI/PT/TDS)", openingSide: "CR" },
      { code: "2151", name: "EPF Payable (A/c 1 — EE 12% + ER 3.67%)", openingSide: "CR" },
      { code: "2152", name: "EPS Payable (A/c 10 — ER 8.33%)", openingSide: "CR" },
      { code: "2153", name: "EDLI & EPF Admin Payable (A/c 2 & 21)", openingSide: "CR" },
      { code: "2154", name: "ESI Payable (EE 0.75% + ER 3.25%)", openingSide: "CR" },
      { code: "2155", name: "Professional Tax Payable", openingSide: "CR" },
      { code: "2156", name: "Salary TDS Payable (Sec 192 / Form 24Q)", openingSide: "CR" },
      { code: "2157", name: "Vendor TDS Payable (Sec 194x / Form 26Q)", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-PROVISIONS",
    name: "Provisions",
    nature: "LIABILITY",
    parentCode: "GRP-CL",
    scheduleIIICode: "BS_CL_PROV",
    accounts: [
      { code: "2400", name: "Provision for Gratuity (AS 15 / Ind AS 19)", openingSide: "CR" },
      { code: "2410", name: "Provision for Income Tax (Current Tax)", openingSide: "CR" },
    ],
  },
  {
    code: "GRP-CL-AP",
    name: "Sundry Creditors",
    nature: "LIABILITY",
    parentCode: "GRP-CL",
    scheduleIIICode: "BS_CL_TP",
    accounts: [
      { code: "2000", name: "Accounts Payable Control", isControlAccount: true, openingSide: "CR" },
    ],
  },
  {
    code: "GRP-STOCK",
    name: "Stock-in-Hand",
    nature: "ASSET",
    parentCode: "GRP-CA",
    scheduleIIICode: "BS_CA_INV",
    accounts: [
      { code: "1300", name: "Inventory / Stock-in-Hand", isControlAccount: true, openingSide: "DR" },
      { code: "1400", name: "Work-in-Progress (WIP)", openingSide: "DR" },
    ],
  },
  {
    code: "GRP-DEPOSITS",
    name: "Deposits (Asset)",
    nature: "ASSET",
    parentCode: "GRP-CA",
    scheduleIIICode: "BS_CA_OTHER",
  },
  {
    code: "GRP-LOAN-ADV",
    name: "Loans & Advances (Asset)",
    nature: "ASSET",
    parentCode: "GRP-CA",
    scheduleIIICode: "BS_CA_LOANS",
    accounts: [
      { code: "1250", name: "Employee Loans & Advances", openingSide: "DR" },
    ],
  },
  {
    code: "GRP-CA-AR",
    name: "Sundry Debtors",
    nature: "ASSET",
    parentCode: "GRP-CA",
    scheduleIIICode: "BS_CA_TR",
    accounts: [
      { code: "1100", name: "Accounts Receivable Control", isControlAccount: true, openingSide: "DR" },
    ],
  },
  {
    code: "GRP-CA-CASH",
    name: "Cash-in-Hand",
    nature: "ASSET",
    parentCode: "GRP-CA",
    scheduleIIICode: "BS_CA_CASH",
    accounts: [
      { code: "1000", name: "Cash-in-Hand", isBankOrCash: true, openingSide: "DR" },
      { code: "1020", name: "Petty Cash Account", isBankOrCash: true, openingSide: "DR" },
    ],
  },
  {
    code: "GRP-CA-BANK",
    name: "Bank Accounts",
    nature: "ASSET",
    parentCode: "GRP-CA",
    scheduleIIICode: "BS_CA_CASH",
    accounts: [
      { code: "1010", name: "Primary Operating Bank Account", isBankOrCash: true, openingSide: "DR" },
      { code: "1030", name: "POS Card & UPI Clearing Account", isBankOrCash: true, openingSide: "DR" },
    ],
  },
];

export const DEFAULT_COA_SPEC = TALLY_28_GROUPS;

export async function seedDefaultCoa(
  tx: Prisma.TransactionClient,
  organizationId: string,
  baseCurrencyCode: string
) {
  // Pass 1: Create primary groups in one batch, then sub-groups in one batch
  const primarySpecs = TALLY_28_GROUPS.filter((g) => !g.parentCode);
  const subSpecs = TALLY_28_GROUPS.filter((g) => Boolean(g.parentCode));

  await tx.accountGroup.createMany({
    data: primarySpecs.map((grp) => ({
      organizationId,
      code: grp.code,
      name: grp.name,
      nature: grp.nature,
      parentId: null,
      scheduleIIICode: grp.scheduleIIICode,
      isSystem: true,
    })),
    skipDuplicates: true,
  });

  const primaryGroups = await tx.accountGroup.findMany({
    where: { organizationId },
    select: { id: true, code: true },
  });
  const groupIdByCode = new Map(primaryGroups.map((g) => [g.code, g.id]));

  await tx.accountGroup.createMany({
    data: subSpecs.map((grp) => ({
      organizationId,
      code: grp.code,
      name: grp.name,
      nature: grp.nature,
      parentId: grp.parentCode ? groupIdByCode.get(grp.parentCode) ?? null : null,
      scheduleIIICode: grp.scheduleIIICode,
      isSystem: true,
    })),
    skipDuplicates: true,
  });

  const allGroups = await tx.accountGroup.findMany({
    where: { organizationId },
    select: { id: true, code: true },
  });
  for (const g of allGroups) {
    groupIdByCode.set(g.code, g.id);
  }

  // Pass 2: Batch-create all mandatory ERP system ledgers (idempotent via skipDuplicates)
  const ledgerPayloads: Array<{
    organizationId: string;
    code: string;
    name: string;
    groupId: string;
    currencyCode: string;
    isBankOrCash: boolean;
    isControlAccount: boolean;
    openingSide: BalanceSide;
    taxCode: string | null;
  }> = [];

  for (const grp of TALLY_28_GROUPS) {
    const groupId = groupIdByCode.get(grp.code)!;
    for (const acc of grp.accounts ?? []) {
      ledgerPayloads.push({
        organizationId,
        code: acc.code,
        name: acc.name,
        groupId,
        currencyCode: baseCurrencyCode,
        isBankOrCash: Boolean(acc.isBankOrCash),
        isControlAccount: Boolean(acc.isControlAccount),
        openingSide: acc.openingSide ?? "DR",
        taxCode: acc.taxCode ?? null,
      });
    }
  }

  await tx.ledgerAccount.createMany({
    data: ledgerPayloads,
    skipDuplicates: true,
  });

  const allAccounts = await tx.ledgerAccount.findMany({
    where: { organizationId },
    select: { id: true, code: true },
  });
  return new Map(allAccounts.map((a) => [a.code, a.id]));
}

/**
 * Lazily ensures a system suite ledger account (e.g. 2230 Loyalty Liability,
 * 4210 Loyalty Breakage, 6510 Payment Gateway Fees, 1030 Clearing, 2220 Retainer,
 * 6400 Sec 17(5) Ineligible ITC, 1200 Input Tax) exists for pre-existing organizations.
 */
export async function ensureSuiteLedgerAccount(
  tx: Prisma.TransactionClient,
  organizationId: string,
  code: string
) {
  const existing = await tx.ledgerAccount.findFirst({
    where: { organizationId, code },
  });
  if (existing) return existing;

  let targetGroupSpec: DefaultAccountGroupSpec | undefined;
  let targetAccountSpec: NonNullable<DefaultAccountGroupSpec["accounts"]>[number] | undefined;

  for (const grp of TALLY_28_GROUPS) {
    const found = grp.accounts?.find((a) => a.code === code);
    if (found) {
      targetGroupSpec = grp;
      targetAccountSpec = found;
      break;
    }
  }

  if (!targetGroupSpec || !targetAccountSpec) {
    throw new Error(`Unknown system suite ledger account code: "${code}".`);
  }

  let group = await tx.accountGroup.findFirst({
    where: { organizationId, code: targetGroupSpec.code },
    select: { id: true },
  });

  if (!group) {
    let parentId: string | null = null;
    if (targetGroupSpec.parentCode) {
      const parentSpec = TALLY_28_GROUPS.find((g) => g.code === targetGroupSpec!.parentCode);
      const existingParent = await tx.accountGroup.findFirst({
        where: { organizationId, code: targetGroupSpec.parentCode },
        select: { id: true },
      });
      if (existingParent) {
        parentId = existingParent.id;
      } else if (parentSpec) {
        const createdParent = await tx.accountGroup.upsert({
          where: { organizationId_code: { organizationId, code: parentSpec.code } },
          create: {
            organizationId,
            code: parentSpec.code,
            name: parentSpec.name,
            nature: parentSpec.nature,
            parentId: null,
            scheduleIIICode: parentSpec.scheduleIIICode,
            isSystem: true,
          },
          update: {},
          select: { id: true },
        });
        parentId = createdParent.id;
      }
    }

    group = await tx.accountGroup.upsert({
      where: { organizationId_code: { organizationId, code: targetGroupSpec.code } },
      create: {
        organizationId,
        code: targetGroupSpec.code,
        name: targetGroupSpec.name,
        nature: targetGroupSpec.nature,
        parentId,
        scheduleIIICode: targetGroupSpec.scheduleIIICode,
        isSystem: true,
      },
      update: {},
      select: { id: true },
    });
  }

  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { baseCurrencyCode: true },
  });

  return tx.ledgerAccount.upsert({
    where: { organizationId_code: { organizationId, code: targetAccountSpec.code } },
    create: {
      organizationId,
      code: targetAccountSpec.code,
      name: targetAccountSpec.name,
      groupId: group.id,
      currencyCode: org?.baseCurrencyCode ?? "INR",
      isBankOrCash: Boolean(targetAccountSpec.isBankOrCash),
      isControlAccount: Boolean(targetAccountSpec.isControlAccount),
      openingSide: targetAccountSpec.openingSide ?? "DR",
      taxCode: targetAccountSpec.taxCode ?? null,
    },
    update: {},
  });
}
