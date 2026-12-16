import { describe, expect, it } from "vitest";
import { explodeBomRecursive, type BomDefinition } from "@/lib/erp/bom-routing-service";

describe("Phase 4 Multi-Level BOM Explosion & Circular Guard", () => {
  it("explodes nested sub-assembly BOMs with scrap% via decimal.js", () => {
    const bomsById = new Map<string, BomDefinition>([
      [
        "bom-sub",
        {
          id: "bom-sub",
          outputQty: "1",
          components: [
            {
              itemId: "rm-wire",
              sku: "RM-WIRE",
              name: "Copper Wire",
              itemType: "RAW_MATERIAL",
              qtyPerBatch: "5",
              scrapPercent: "10",
            },
          ],
        },
      ],
      [
        "bom-fg",
        {
          id: "bom-fg",
          outputQty: "1",
          components: [
            {
              itemId: "sub-coil",
              sku: "SUB-COIL",
              name: "Stator Coil",
              itemType: "SUB_ASSEMBLY",
              qtyPerBatch: "2",
              scrapPercent: "0",
              childBomId: "bom-sub",
            },
          ],
        },
      ],
    ]);

    const reqs = explodeBomRecursive({
      rootBomId: "bom-fg",
      targetOutputQty: "3",
      bomsById,
    });

    // Level 1: 3 * 2 = 6 SUB-COIL
    // Level 2: 6 * 5 * 1.10 = 33.0000 RM-WIRE
    expect(reqs).toHaveLength(2);
    expect(reqs[0].sku).toBe("SUB-COIL");
    expect(reqs[0].requiredQty).toBe("6.0000");
    expect(reqs[0].level).toBe(1);
    expect(reqs[1].sku).toBe("RM-WIRE");
    expect(reqs[1].requiredQty).toBe("33.0000");
    expect(reqs[1].level).toBe(2);
  });

  it("throws on circular BOM references", () => {
    const cyclic = new Map<string, BomDefinition>([
      [
        "bom-a",
        {
          id: "bom-a",
          outputQty: "1",
          components: [
            {
              itemId: "item-b",
              sku: "B",
              name: "B",
              itemType: "SUB_ASSEMBLY",
              qtyPerBatch: "1",
              scrapPercent: "0",
              childBomId: "bom-a",
            },
          ],
        },
      ],
    ]);

    expect(() =>
      explodeBomRecursive({ rootBomId: "bom-a", targetOutputQty: "1", bomsById: cyclic })
    ).toThrow(/Circular BOM reference/);
  });
});
