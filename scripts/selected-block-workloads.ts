import { writeFileSync } from 'node:fs';
import { LAB_LAYOUTS, labWorkload } from '../src/data/evaluatorWorkloads';

// Exercise real full-size UI loads with four blocks and the other situations combined.
const workloads = LAB_LAYOUTS.flatMap(([layout]) => [1, 2, 3].map(cartCount => labWorkload(layout, 'mixed', 'normal', 42, {
  blockedAisle: true, blockedAisles: ['A1', 'A4', 'A7', 'A10'], machineCrossing: true, christmasNextWeek: true,
}, cartCount)));
writeFileSync(process.argv[2], JSON.stringify(workloads));
