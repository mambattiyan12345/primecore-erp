import { describe, expect, it } from "vitest";
import { d, divMoney, isEqualMoney, mulMoney, sumMoney, toMoneyString } from "@/lib/decimal";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";
import { createVoucherSchema } from "@/lib/accounting/voucher-engine";
import { hasPermission } from "@/lib/auth/rbac";

describe("Phase 1 Financial Precision (decimal.js)", () => {
  it("avoids binary float drift on 0.1 + 0.2", () => {
    expect(toMoneyString(sumMoney(["0.1", "0.2"]))).toBe("0.30");
    expect(isEqualMoney(d("0.1").plus("0.2"), "0.3")).toBe(true);
  });

  it("handles currency multiplication and division safely", () => {
    expect(toMoneyString(mulMoney("199.99", "83.4525", 4))).toBe("16689.67");
    expect(toMoneyString(divMoney("1000", "3", 4))).toBe("333.33");
    expect(() => divMoney("100", "0")).toThrow();
  });
});

describe("Phase 1 4-Regime Tax Snapshot Engine", () => {
  it("computes intra-state CGST + SGST for INDIA_GST", () => {
    const snap = buildTaxSnapshot({
      regime: "INDIA_GST",
      taxableAmount: "1000.00",
      taxRatePercent: "18",
      isInterState: false,
    });
    expect(snap.totalTaxAmount).toBe("180.00");
    expect(snap.grandTotal).toBe("1180.00");
    expect(snap.components.map((c) => c.code)).toEqual(["CGST", "SGST"]);
    expect(snap.components[0].taxAmount).toBe("90.00");
  });

  it("computes inter-state IGST for INDIA_GST", () => {
    const snap = buildTaxSnapshot({
      regime: "INDIA_GST",
      taxableAmount: "1000.00",
      taxRatePercent: "18",
      isInterState: true,
    });
    expect(snap.components.map((c) => c.code)).toEqual(["IGST"]);
    expect(snap.components[0].taxAmount).toBe("180.00");
  });

  it("computes US_SALES_TAX state/local split and UK_EU_VAT reverse charge", () => {
    const usSnap = buildTaxSnapshot({
      regime: "US_SALES_TAX",
      taxableAmount: "500.00",
      taxRatePercent: "8.00",
    });
    expect(usSnap.totalTaxAmount).toBe("40.00");
    expect(usSnap.components).toHaveLength(2);

    const ukSnap = buildTaxSnapshot({
      regime: "UK_EU_VAT",
      taxableAmount: "1000.00",
      taxRatePercent: "20",
      isReverseCharge: true,
    });
    expect(ukSnap.totalTaxAmount).toBe("200.00");
    expect(ukSnap.grandTotal).toBe("1000.00");
  });
});

describe("Phase 1 Double-Entry Voucher Zod Invariant & RBAC", () => {
  it("accepts balanced multi-currency voucher and rejects unbalanced voucher", () => {
    const valid = createVoucherSchema.safeParse({
      organizationId: "org_1",
      voucherType: "JOURNAL",
      postingDate: "2026-12-16",
      currencyCode: "USD",
      exchangeRate: "84.50",
      lines: [
        { accountId: "acc_1", debitAmount: "100.00", creditAmount: "0" },
        { accountId: "acc_2", debitAmount: "0", creditAmount: "100.00" },
      ],
    });
    expect(valid.success).toBe(true);

    const invalid = createVoucherSchema.safeParse({
      organizationId: "org_1",
      voucherType: "JOURNAL",
      postingDate: "2026-12-16",
      currencyCode: "INR",
      exchangeRate: "1",
      lines: [
        { accountId: "acc_1", debitAmount: "100.00", creditAmount: "0" },
        { accountId: "acc_2", debitAmount: "0", creditAmount: "99.00" },
      ],
    });
    expect(invalid.success).toBe(false);
  });

  it("enforces RBAC permissions accurately", () => {
    expect(hasPermission("OWNER", "org:manage")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "accounting:post")).toBe(true);
    expect(hasPermission("ACCOUNTANT", "users:manage")).toBe(false);
    expect(hasPermission("VIEWER", "accounting:write")).toBe(false);
    expect(hasPermission("CASHIER_POS", "pos:operate")).toBe(true);
  });
});
