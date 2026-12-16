import { describe, expect, it } from "vitest";
import { evaluateThreeWayMatch } from "@/lib/erp/three-way-match";
import { buildDeferredRevenueSlices } from "@/lib/erp/subscription-service";
import { sumMoney, toMoneyString } from "@/lib/decimal";

describe("Phase 2 3-Way Match Engine (PO vs GRN vs Bill)", () => {
  it("returns MATCHED when PO, GRN, and Bill quantities and prices align", () => {
    const res = evaluateThreeWayMatch({
      poLines: [{ itemCode: "SKU-1", description: "Steel Plate", quantity: "10", unitPrice: "1500" }],
      grnLines: [{ itemCode: "SKU-1", description: "Steel Plate", acceptedQty: "10" }],
      billLines: [{ itemCode: "SKU-1", description: "Steel Plate", quantity: "10", unitPrice: "1500" }],
    });
    expect(res.status).toBe("MATCHED");
    expect(res.hasQtyVariance).toBe(false);
    expect(res.hasPriceVariance).toBe(false);
  });

  it("flags QTY_VARIANCE when billed quantity exceeds GRN accepted quantity", () => {
    const res = evaluateThreeWayMatch({
      poLines: [{ itemCode: "SKU-1", description: "Steel Plate", quantity: "10", unitPrice: "1500" }],
      grnLines: [{ itemCode: "SKU-1", description: "Steel Plate", acceptedQty: "8" }],
      billLines: [{ itemCode: "SKU-1", description: "Steel Plate", quantity: "10", unitPrice: "1500" }],
    });
    expect(res.status).toBe("QTY_VARIANCE");
    expect(res.hasQtyVariance).toBe(true);
    expect(res.lineReports[0].qtyVariance).toBe("2.00");
  });

  it("flags PRICE_VARIANCE when billed price exceeds PO price beyond tolerance", () => {
    const res = evaluateThreeWayMatch({
      poLines: [{ description: "Bearing", quantity: "5", unitPrice: "200" }],
      grnLines: [{ description: "Bearing", acceptedQty: "5" }],
      billLines: [{ description: "Bearing", quantity: "5", unitPrice: "225" }],
      priceTolerancePercent: "2",
    });
    expect(res.status).toBe("PRICE_VARIANCE");
    expect(res.hasPriceVariance).toBe(true);
  });
});

describe("Phase 2 Deferred Revenue Schedule Precision", () => {
  it("distributes odd contract values across months with exact penny reconciliation", () => {
    const slices = buildDeferredRevenueSlices("1000.00", 7, new Date("2026-04-01T00:00:00.000Z"));
    expect(slices).toHaveLength(7);
    expect(toMoneyString(sumMoney(slices.map((s) => s.amount)))).toBe("1000.00");
    // 1000 / 7 = 142.86 * 6 = 857.16; final slice = 142.84
    expect(slices[0].amount).toBe("142.86");
    expect(slices[6].amount).toBe("142.84");
  });
});
