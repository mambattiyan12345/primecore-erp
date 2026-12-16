import { describe, expect, it } from "vitest";
import {
  COMMON_REPORTS,
  GATEWAY_SECTIONS,
  GO_TO_QUICK_ACTIONS,
  PREDEFINED_SAVED_VIEWS,
  REPORT_CATEGORIES,
} from "@/lib/erp/report-catalog";

describe("Report Catalog & Gateway Menu completeness", () => {
  it("contains predefined Sales and Purchase Dashboards in Saved Views", () => {
    const labels = PREDEFINED_SAVED_VIEWS.map((v) => v.label);
    expect(labels).toContain("Purchase Dashboard");
    expect(labels).toContain("Sales Dashboard");
  });

  it("contains all 13 Common Reports", () => {
    expect(COMMON_REPORTS).toHaveLength(13);
    const labels = COMMON_REPORTS.map((r) => r.label);
    for (const expected of [
      "Dashboard",
      "Balance Sheet",
      "Profit & Loss A/c",
      "Cash/Bank Book",
      "Ratio Analysis",
      "Day Book",
      "Ledger Vouchers",
      "Stock Summary",
      "Trial Balance",
      "Master and Voucher Statistics",
      "Stock Query",
      "Stock Ageing Analysis",
      "Chart of Accounts",
    ]) {
      expect(labels).toContain(expected);
    }
  });

  it("contains all 20 expandable Report Categories with valid hrefs", () => {
    expect(REPORT_CATEGORIES).toHaveLength(20);
    for (const cat of REPORT_CATEGORIES) {
      expect(cat.items.length).toBeGreaterThan(0);
      for (const item of cat.items) {
        expect(item.href.startsWith("/")).toBe(true);
      }
    }
  });

  it("includes Gateway Menu sections and quick actions", () => {
    expect(GO_TO_QUICK_ACTIONS.map((a) => a.label)).toEqual([
      "Create Voucher",
      "Create Master",
      "Alter Master",
    ]);
    expect(GATEWAY_SECTIONS.map((s) => s.heading)).toEqual([
      "MASTERS",
      "TRANSACTIONS",
      "UTILITIES",
      "REPORTS",
    ]);
  });
});
