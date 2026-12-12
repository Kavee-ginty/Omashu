// Verification inputs use the same seeded workload builder as the Lab UI.
import { writeFileSync } from 'node:fs';
import { LAB_LAYOUTS, LAB_LOADS, labWorkload } from '../src/data/evaluatorWorkloads';

const workloads = LAB_LAYOUTS.flatMap(([layout]) => LAB_LOADS.flatMap(([load]) =>
  Array.from({ length: 8 }, (_, flags) => labWorkload(layout, load, 'normal', 42, {
    blockedAisle: !!(flags & 1), machineCrossing: !!(flags & 2), christmasNextWeek: !!(flags & 4),
  }))));
writeFileSync(process.argv[2], JSON.stringify(workloads));
