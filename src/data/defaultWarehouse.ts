import type {
  GraphNode,
  GraphSegment,
  MyceliumWeights,
  RackBin,
  SKU,
  SizeEnvelope,
  StockRecord,
  WarehouseLayout,
  ZoneId,
} from '../types';

/** Deterministic seeded PRNG (Mulberry32) for reproducible experiments. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Default Round 2 test layout:
 * 1 warehouse zone, 6 aisles grouped into 3 zones (Z1, Z2, Z3),
 * 2 cross-aisles (top & bottom), Receiving & Dispatch stations,
 * and 1 line-following machine sharing the bottom cross-aisle.
 */
export function createDefaultLayout(): WarehouseLayout {
  const nodes: GraphNode[] = [
    { id: 'RECEIVING', x: 60, y: 420, kind: 'receiving', label: 'Receiving' },
    { id: 'DISPATCH', x: 740, y: 420, kind: 'dispatch', label: 'Dispatch' },
  ];

  const segments: GraphSegment[] = [];
  const bins: RackBin[] = [];

  const aisleX = [140, 250, 360, 470, 580, 690];
  const zoneForAisle = (idx: number): ZoneId => (idx < 2 ? 'Z1' : idx < 4 ? 'Z2' : 'Z3');
  const envelopes: SizeEnvelope[] = ['S', 'M', 'L', 'XL'];

  aisleX.forEach((x, idx) => {
    const aisleId = `A${idx + 1}`;
    const zoneId = zoneForAisle(idx);
    const topId = `TOP_${aisleId}`;
    const midId = `MID_${aisleId}`;
    const botId = `BOT_${aisleId}`;

    nodes.push(
      { id: topId, x, y: 90, kind: 'intersection', zoneId },
      { id: midId, x, y: 240, kind: 'rack_access', zoneId, label: aisleId },
      { id: botId, x, y: 380, kind: 'intersection', zoneId },
    );

    segments.push(
      {
        id: `SEG_${topId}_${midId}`,
        from: topId,
        to: midId,
        lengthMeters: 12,
        aisleId,
        zoneId,
        isSharedCrossing: false,
        status: 'OPEN',
      },
      {
        id: `SEG_${midId}_${botId}`,
        from: midId,
        to: botId,
        lengthMeters: 12,
        aisleId,
        zoneId,
        isSharedCrossing: false,
        status: 'OPEN',
      },
    );

    for (let b = 1; b <= 3; b++) {
      bins.push({
        id: `${aisleId}-B0${b}`,
        zoneId,
        aisleId,
        accessNodeId: midId,
        x,
        y: 120 + b * 55,
        maxEnvelope: envelopes[(idx + b) % envelopes.length],
        maxCapacityUnits: 120,
        status: 'OPEN',
      });
    }
  });

  // Top and bottom cross-aisles connecting A1..A6
  for (let i = 0; i < aisleX.length - 1; i++) {
    const aCurr = `A${i + 1}`;
    const aNext = `A${i + 2}`;
    segments.push(
      {
        id: `SEG_TOP_${aCurr}_${aNext}`,
        from: `TOP_${aCurr}`,
        to: `TOP_${aNext}`,
        lengthMeters: 10,
        isSharedCrossing: false,
        status: 'OPEN',
      },
      {
        id: `SEG_BOT_${aCurr}_${aNext}`,
        from: `BOT_${aCurr}`,
        to: `BOT_${aNext}`,
        lengthMeters: 10,
        isSharedCrossing: true, // shared with line-following machine
        status: 'OPEN',
      },
    );
  }

  // Connect Receiving & Dispatch to bottom cross-aisle
  segments.push(
    {
      id: 'SEG_REC_BOT_A1',
      from: 'RECEIVING',
      to: 'BOT_A1',
      lengthMeters: 8,
      isSharedCrossing: true,
      status: 'OPEN',
    },
    {
      id: 'SEG_BOT_A6_DISP',
      from: 'BOT_A6',
      to: 'DISPATCH',
      lengthMeters: 8,
      isSharedCrossing: true,
      status: 'OPEN',
    },
  );

  return {
    id: 'slimline-synth-z1',
    name: 'Synthesized 6-Aisle / 3-Zone Warehouse',
    width: 800,
    height: 480,
    zones: ['Z1', 'Z2', 'Z3'],
    nodes,
    segments,
    bins,
    machines: [
      {
        id: 'M1',
        name: 'Line-Following Tugger M1',
        segmentIds: [
          'SEG_REC_BOT_A1',
          'SEG_BOT_A1_A2',
          'SEG_BOT_A2_A3',
          'SEG_BOT_A3_A4',
          'SEG_BOT_A4_A5',
          'SEG_BOT_A5_A6',
          'SEG_BOT_A6_DISP',
        ],
        cycleSeconds: 42,
        clearanceBufferSeconds: 4,
      },
    ],
  };
}

/** Generate 60 synthetic SKUs with ABC demand distribution. */
export function createSyntheticSKUs(count = 60, seed = 42): SKU[] {
  const rng = createRng(seed);
  const envelopes: SizeEnvelope[] = ['XS', 'S', 'M', 'L', 'XL'];
  const units: SKU['handlingUnit'][] = ['roll', 'carton', 'item', 'pallet'];

  const seasonPool = [
    ['festive'],
    ['school_term'],
    ['monsoon'],
    ['year_end', 'festive'],
    ['general'],
  ];

  return Array.from({ length: count }, (_, idx) => {
    const rank = idx + 1;
    const abcClass: SKU['abcClass'] = rank <= count * 0.2 ? 'A' : rank <= count * 0.5 ? 'B' : 'C';
    const baseDemand = abcClass === 'A' ? 0.75 : abcClass === 'B' ? 0.4 : 0.15;
    return {
      id: `SKU-${String(rank).padStart(3, '0')}`,
      barcode: `8901000${String(rank).padStart(5, '0')}1`,
      name: `Fabric Lot ${rank}`,
      handlingUnit: units[idx % units.length],
      sizeEnvelope: envelopes[Math.floor(rng() * envelopes.length)],
      expectedDemand: Number(Math.min(1, baseDemand + rng() * 0.2).toFixed(2)),
      abcClass,
      seasonTags: seasonPool[idx % seasonPool.length],
    };
  });
}

export function createInitialStock(skus: SKU[], layout: WarehouseLayout, seed = 42): StockRecord[] {
  const rng = createRng(seed + 1);
  return skus.map((sku, idx) => {
    const bin = layout.bins[idx % layout.bins.length];
    return {
      skuId: sku.id,
      binId: bin.id,
      quantity: 20 + Math.floor(rng() * 40),
      confirmed: true,
    };
  });
}

export function createInitialWeights(skus: SKU[]): MyceliumWeights {
  const weights: MyceliumWeights = {};
  for (const sku of skus) {
    weights[sku.id] = { Z1: 0.5, Z2: 0.5, Z3: 0.5 };
  }
  return weights;
}
