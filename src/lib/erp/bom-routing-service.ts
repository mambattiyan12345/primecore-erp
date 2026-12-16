import { d, divMoney, mulMoney, round4 } from "@/lib/decimal";

export interface BomNodeComponent {
  itemId: string;
  sku: string;
  name: string;
  itemType: string;
  qtyPerBatch: string;
  scrapPercent: string;
  childBomId?: string | null;
}

export interface BomDefinition {
  id: string;
  outputQty: string;
  components: BomNodeComponent[];
}

export interface ExplodedRequirement {
  itemId: string;
  sku: string;
  name: string;
  itemType: string;
  requiredQty: string;
  level: number;
  hasChildBom: boolean;
}

/**
 * Pure recursive Multi-Level BOM explosion using decimal.js.
 * Guards against circular BOM references and applies scrap% allowance.
 */
export function explodeBomRecursive(params: {
  rootBomId: string;
  targetOutputQty: string;
  bomsById: Map<string, BomDefinition>;
  level?: number;
  visited?: Set<string>;
}): ExplodedRequirement[] {
  const level = params.level ?? 0;
  const visited = params.visited ?? new Set<string>();

  if (visited.has(params.rootBomId)) {
    throw new Error(`Circular BOM reference detected at ${params.rootBomId}`);
  }
  const bom = params.bomsById.get(params.rootBomId);
  if (!bom) {
    throw new Error(`BOM ${params.rootBomId} not found`);
  }

  const nextVisited = new Set(visited);
  nextVisited.add(params.rootBomId);

  const scaleFactor = divMoney(params.targetOutputQty, bom.outputQty, 8);
  const requirements: ExplodedRequirement[] = [];

  for (const comp of bom.components) {
    const baseQty = mulMoney(comp.qtyPerBatch, scaleFactor, 6);
    const scrapFactor = d(1).plus(divMoney(comp.scrapPercent, 100, 6));
    const grossQty = round4(mulMoney(baseQty, scrapFactor, 6));

    const hasChildBom = Boolean(comp.childBomId && params.bomsById.has(comp.childBomId));

    requirements.push({
      itemId: comp.itemId,
      sku: comp.sku,
      name: comp.name,
      itemType: comp.itemType,
      requiredQty: grossQty.toFixed(4),
      level: level + 1,
      hasChildBom,
    });

    if (hasChildBom && comp.childBomId) {
      const subReqs = explodeBomRecursive({
        rootBomId: comp.childBomId,
        targetOutputQty: grossQty.toFixed(4),
        bomsById: params.bomsById,
        level: level + 1,
        visited: nextVisited,
      });
      requirements.push(...subReqs);
    }
  }

  return requirements;
}
