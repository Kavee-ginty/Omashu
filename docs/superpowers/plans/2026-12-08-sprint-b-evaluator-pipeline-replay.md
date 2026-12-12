# Sprint B: Evaluator Lab Pipeline Replay & Benchmarks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the 100% browser-side Evaluator Lab (`EvaluatorSimView` & `BenchmarkView`) after Sprint A is verified live so competition judges can watch the full `Conveyor Scan -> Zone Lane Cart Sort -> Batched Putaway -> Order-Based Multi-Stop Retrieval` workflow tick-by-tick and compare Zone-Lane Batched Putaway vs. Unbatched 1-by-1 Putaway, without altering the existing 3 core benchmark tests (`< 5000ms`).

**Architecture:** Add a dedicated `pipelineSim.ts` module in `src/modules/routing/` mirroring Sprint A's conveyor arrival, pending-inbound reservation, 3-zone cart rollover (`25`/cart), multi-stop putaway batching, customer order generation, Fish-schooling yielding, and Mycelium `w_next` learning deterministically via `createRng(seed)`. Wire `Daraz 500-Pkg Night Intake` into `EvaluatorSimView.tsx` (auto-loading `createDaraz500LayoutPreset()`) and add an Inbound Pipeline Comparison card in `BenchmarkView.tsx`.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS, Vitest (100% client-side browser execution, zero backend required).

**Spec:** [2026-12-08-daraz-warehouse-pipeline-design.md](file:///d:/Nexus/docs/superpowers/specs/2026-12-08-daraz-warehouse-pipeline-design.md)

## Global Constraints

- **Execute ONLY after Sprint A is implemented and E2E verified.**
- **Preserve existing benchmark contract:** Do not change `createDefaultLayout()` (18 bins), `BENCHMARK_SCENARIOS` (`normal`, `seasonal_surge`, `aisle_closure_crossing`), or `tests/evaluation.test.ts` assertions (`< 5000ms`).
- **Deterministic PRNG:** Use `createRng(seed)` exclusively; never call `Math.random()`.
- **No fabricated numbers:** Every metric and comparison card in `BenchmarkView.tsx` must execute the real simulation engine.
- **Disclosures & UI copy (`docs/UI_GUIDE.md`):** Keep `Simulated Data · Synthetic Warehouse Profile` visible; zero em/en-dashes; single `<HighlightWord>` per screen; `#1E6A49` contrast on success badges.

## Review Focus

- **Existing 10-seed benchmark stability:** Adding `pipelineSim.ts` and `runNightIntakeComparison` must leave `runBenchmarkSuite` numerical outputs and `< 5000ms` CI duration untouched.
- **Pending-inbound reservation safety in simulation:** Rapid 500-package conveyor arrival ticks must track `pendingInboundByBin` so no bin overflows `maxCapacityUnits` between scan and physical shelf confirmation.
- **Bounded simulation termination:** `maxTicksSec` and infeasible-item handling must prevent infinite loops if all aisles block or all fitting bins saturate during a 500-package intake.
- **Fair baseline comparison:** `Unbatched 1-by-1 Putaway` vs `Zone-Lane Batched Putaway` must run on identical `createRng(seed)` 500-package manifests and layout presets.
- **UI responsiveness on 500 packages:** Stepping/playing `Daraz 500-Pkg Night Intake` in `EvaluatorSimView` and computing `runNightIntakeComparison` in `BenchmarkView` must stay crisp (`< 1s` on mount/button click).

---

### Task 1: Client-Side Conveyor, Zone Cart & Multi-Stop Pipeline Simulator

**Files:**
- Create: `src/modules/routing/pipelineSim.ts`
- Modify: `src/modules/routing/index.ts`
- Test: `tests/pipelineSim.test.ts`

**Interfaces:**
- Produces in `src/modules/routing/pipelineSim.ts`:
  - `PipelineMode = 'zone_lane_batched' | 'unbatched_single'`
  - `PipelineSimState` (tickSec, layout, skus, stock, weights, scannedCount, targetPackages, lastScanDirective, zoneCarts `{ Z1, Z2, Z3 }`, queuedCarts, customerOrders, workers, machines, traces, stats `{ totalPutawayTrips, totalPutawayMeters, meanOrderCompletionSec, aisleWaitingPerOrderSec }`)
  - `createPipelineSimulation(options?: { seed?: number; packageCount?: number; cartCapacity?: number; workerCount?: number; machineCount?: number; mode?: PipelineMode; layout?: WarehouseLayout }): PipelineSimState`
  - `stepPipelineSimulation(state: PipelineSimState): PipelineSimState`
  - `runPipelineSimulation(options): PipelineSimState`

- [ ] **Step 1: Write failing deterministic tests for the 500-package pipeline simulation**

Create `tests/pipelineSim.test.ts`:
- `test_500_package_pipeline_determinism_and_no_bin_overflow`: runs `runPipelineSimulation({ seed: 42, packageCount: 500, mode: 'zone_lane_batched' })` twice and verifies identical `stats`, final `stock`, and `weights`, with `scannedCount === 500`, zero bins exceeding `maxCapacityUnits`, and `weights` updated on picked SKUs.
- `test_zone_lane_batching_cuts_putaway_trips_and_travel_vs_unbatched`: compares `zone_lane_batched` (`cartCapacity: 25`) vs `unbatched_single` on identical `seed: 7, packageCount: 200` and asserts `batched.stats.totalPutawayTrips < unbatched.stats.totalPutawayTrips` (by ~10x+) and `batched.stats.totalPutawayMeters < unbatched.stats.totalPutawayMeters`.
- `test_pipeline_handles_mid_run_aisle_closure`: toggles aisle `A3` closed mid-run and verifies remaining stops reroute cleanly without `NaN` or stalling until `maxTicksSec`.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/pipelineSim.test.ts`
Expected: FAIL (`Cannot find module '../src/modules/routing/pipelineSim'`).

- [ ] **Step 3: Implement `src/modules/routing/pipelineSim.ts` and export from `src/modules/routing/index.ts`**

- Use `createDaraz500LayoutPreset()` by default (48 bins, `7,200` capacity, `XXS`–`XXL` bins), `createSyntheticSKUs(80, seed)`, and `createRng(seed)` to generate a deterministic stream of `packageCount` incoming packages (up to `500`) plus customer pick orders once putaway progresses.
- Each tick (`dtSec = 1`):
  - Scans next batch of incoming conveyor packages (e.g., `2` scans/tick so 500 packages finish intake in ~250 ticks), running `recommendPlacement` with `actual + pendingInbound` occupancy, assigning to `zoneCarts[zoneId]` (or creating an immediate 1-item trip in `unbatched_single` mode), and rolling over when `totalUnits >= cartCapacity`.
  - Dispatches free workers (`1` active batch per worker) FIFO to `READY` putaway carts (Nearest-Neighbour + Dijkstra tour from `RECEIVING`) or `PENDING` customer orders (Nearest-Neighbour + Dijkstra from `DISPATCH`), advancing workers tick-by-tick using `evaluateSegmentEntry` + `SegmentReservationTable` around machines.
  - Confirms each stop into `stock` upon arrival and runs `updateMyceliumWeights` when pick orders complete.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/pipelineSim.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/routing/pipelineSim.ts src/modules/routing/index.ts tests/pipelineSim.test.ts
git commit -m "feat(sim): add deterministic 500-package conveyor-sort-putaway-pick pipeline simulator"
```

---

### Task 2: Wire `Daraz 500-Pkg Night Intake` Replay into `EvaluatorSimView` & `BenchmarkView`

**Files:**
- Modify: `src/modules/evaluation/runner.ts`
- Modify: `src/components/EvaluatorSimView.tsx`
- Modify: `src/components/BenchmarkView.tsx`
- Test: `tests/evaluation.test.ts`

**Interfaces:**
- Produces in `src/modules/evaluation/runner.ts`:
  - `NightIntakeComparison` (`seedsRun`, `packageCount`, `batchedTrips`, `unbatchedTrips`, `batchedPutawayMeters`, `unbatchedPutawayMeters`, `batchedCompletionSec`, `unbatchedCompletionSec`, `tripReductionPct`, `distanceReductionPct`, `durationMs`)
  - `runNightIntakeComparison(options?: { seeds?: readonly number[]; packageCount?: number }): NightIntakeComparison`

- [ ] **Step 1: Write failing test in `tests/evaluation.test.ts` for `runNightIntakeComparison` without weakening existing assertions**

Add a new `it(...)` block in `tests/evaluation.test.ts`:
```ts
it('compares zone-lane batched vs unbatched 1-by-1 putaway deterministically via runNightIntakeComparison', () => {
  const first = runNightIntakeComparison({ seeds: [1, 2, 3], packageCount: 250 });
  const second = runNightIntakeComparison({ seeds: [1, 2, 3], packageCount: 250 });
  const { durationMs: _a, ...detFirst } = first;
  const { durationMs: _b, ...detSecond } = second;
  expect(detFirst).toEqual(detSecond);
  expect(first.tripReductionPct).toBeGreaterThan(75);
  expect(first.distanceReductionPct).toBeGreaterThan(30);
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/evaluation.test.ts`
Expected: FAIL (`runNightIntakeComparison is not a function`).

- [ ] **Step 3: Implement `runNightIntakeComparison`, update `EvaluatorSimView.tsx`, and add comparison card in `BenchmarkView.tsx`**

- In `src/modules/evaluation/runner.ts`: implement `runNightIntakeComparison` calling `runPipelineSimulation` for `zone_lane_batched` vs `unbatched_single` across the supplied seeds and computing mean trips, putaway meters, completion time, and percentage reductions.
- In `src/components/EvaluatorSimView.tsx`: add a **`500-Pkg Night Intake`** scenario toggle alongside `Normal`, `Seasonal Surge (+30%)`, and `Aisle Closure + Crossing`. When selected, render the live **Conveyor Scan Feed** (`lastScanDirective -> LANE Z1/Z2/Z3 · Bin`), **3 Zone Lane Cart Gauges**, **48-bin Warehouse Floor Map** with multi-stop batch workers & machines, **DMN/Mycelium/Fish-Schooling `DecisionTrace`** panel, and **50% Spot Audit** button (`Simulated Data · Synthetic Warehouse Profile` disclosure visible).
- In `src/components/BenchmarkView.tsx`: keep all 3 existing scenario benchmark tables/charts untouched and add an **Inbound Conveyor Sorting Ablation Card** below showing live `runNightIntakeComparison` results (`Zone-Lane Batched vs Unbatched 1-by-1`, trips saved, walking distance reduced).

- [ ] **Step 4: Run full verification suite**

Run: `npm test && npm run build`
Expected: All Vitest tests pass (`tests/evaluation.test.ts` existing `< 5000ms` test still well under `5000ms`), `tsc -b && vite build` exits `0`.

- [ ] **Step 5: Commit & Open PR into `develop`**

```bash
git add src/modules/evaluation/runner.ts src/components/EvaluatorSimView.tsx src/components/BenchmarkView.tsx tests/evaluation.test.ts
git commit -m "feat(eval): add real-time 500-pkg night intake pipeline replay and batched putaway benchmark"
```
