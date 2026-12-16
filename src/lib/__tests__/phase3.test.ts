import { describe, expect, it } from "vitest";
import {
  computeFifoConsumption,
  computeWeightedAverageCost,
} from "@/lib/erp/inventory-valuation";

describe("Phase 3 Inventory Valuation (FIFO & Weighted Average)", () => {
  it("consumes oldest FIFO layers across multiple receipts", () => {
    const res = computeFifoConsumption(
      [
        { id: "layer-1", remainingQty: "10", unitCost: "100.00" },
        { id: "layer-2", remainingQty: "20", unitCost: "120.00" },
      ],
      "15"
    );
    // 10 * 100 + 5 * 120 = 1600.00 -> effective unit cost = 106.66666667
    expect(res.totalCost).toBe("1600.00");
    expect(res.layerUpdates).toEqual([
      { id: "layer-1", nextRemainingQty: "0.0000" },
      { id: "layer-2", nextRemainingQty: "15.0000" },
    ]);
  });

  it("throws when FIFO issue exceeds available layers", () => {
    expect(() =>
      computeFifoConsumption(
        [{ id: "layer-1", remainingQty: "5", unitCost: "100" }],
        "8"
      )
    ).toThrow(/Insufficient FIFO stock layers/);
  });

  it("computes moving weighted-average unit cost accurately", () => {
    const avg = computeWeightedAverageCost({
      existingQty: "10",
      existingValue: "1000.00",
      incomingQty: "10",
      incomingUnitCost: "150.00",
    });
    expect(avg.newQty).toBe("20.0000");
    expect(avg.newValue).toBe("2500.0000");
    expect(avg.newUnitCost).toBe("125.00000000");
  });
});
