import type {
  AccountNature,
  BalanceSide,
  VoucherEntryMode,
  VoucherStatus,
  VoucherType,
} from "@prisma/client";

export interface VoucherLineInput {
  accountId: string;
  costCentreId?: string | null;
  partyRef?: string | null;
  debitAmount: string;
  creditAmount: string;
  taxComponent?: string | null;
  narration?: string | null;
}

export interface CreateVoucherInput {
  organizationId: string;
  voucherType: VoucherType;
  entryMode?: VoucherEntryMode;
  postingDate: string;
  referenceNumber?: string | null;
  currencyCode: string;
  exchangeRate: string;
  narration?: string | null;
  postImmediately?: boolean;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
  taxSnapshotJson?: unknown;
  lines: VoucherLineInput[];
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  nature: AccountNature;
  groupName: string;
  scheduleIIICode: string | null;
  openingDebit: string;
  openingCredit: string;
  periodDebit: string;
  periodCredit: string;
  closingDebit: string;
  closingCredit: string;
  openingSide: BalanceSide;
}

export interface VoucherSummary {
  id: string;
  voucherNumber: string;
  voucherType: VoucherType;
  postingDate: string;
  status: VoucherStatus;
  currencyCode: string;
  totalBaseDebit: string;
  totalBaseCredit: string;
  narration: string | null;
}
