# Omashu - 4-Developer Task Table & Branch Plan

**Team:** Knurdz Tenzr (4 Developers)  
**Target Feature Freeze:** Dec 10, 2026 | **Early Submission Target:** Dec 13, 2026 | **Hard Deadline:** Dec 14, 2026

---

## 1. Branching & Anti-Conflict Rules

1. **`main` is protected:** Never commit directly to `main` after initial setup.
2. **One branch per workstream:**
   - **Dev 1 (W1):** `feat/w1-layout-ui` -> owns `src/modules/layout/`, `src/components/RolePicker.tsx`, `src/components/MapView.tsx` (incl. `Edit Layout ON`), `src/components/NatureLensModal.tsx`
   - **Dev 2 (W2):** `feat/w2-inventory-confirmations` -> owns `src/modules/inventory/`, `src/components/FloorWorkerView.tsx`, `src/components/InventoryView.tsx`
   - **Dev 3 (W3):** `feat/w3-routing-simulation` -> owns `src/modules/routing/`, `src/components/EvaluatorSimView.tsx`, `tests/routing.test.ts`
   - **Dev 4 (W4):** `feat/w4-storage-evaluation` -> owns `src/modules/storage/`, `src/modules/evaluation/`, `src/components/BenchmarkView.tsx`, `tests/storage.test.ts`
3. **Locked Contracts (`src/types/`):** Do not edit `src/types/` on feature branches without syncing with the team first.
4. **Daily Merge Cadence:** Merge working PRs into `main` every evening after `npm test && npm run build` passes.

---

## 2. Workstream Task Breakdown

| ID | Owner | Branch | Task | Files Owned | Target Day |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **W1-1** | Dev 1 | `feat/w1-layout-ui` | 2D grid/graph editor helpers, drag-drop rack/aisle/machine-track state, connectivity check | `src/modules/layout/` | Dec 6 |
| **W1-2** | Dev 1 | `feat/w1-layout-ui` | `00 Role Picker`, `02 Supervisor Floor Map` (+ `Edit Layout ON` & `Needs Attention`), `06 Nature Lens Modal` per [UI_GUIDE.md](UI_GUIDE.md) | `src/components/{RolePicker,MapView,NatureLensModal}.tsx` | Dec 8–9 |
| **W2-1** | Dev 2 | `feat/w2-inventory-confirmations` | Stock ledger CRUD, XXS–XXL envelope validator, receiving & spot audit logic | `src/modules/inventory/` | Dec 6–7 |
| **W2-2** | Dev 2 | `feat/w2-inventory-confirmations` | `01 Floor Worker` (unified Pick/Putaway feed + progressive step button) & `03 Supervisor Inventory & Receiving` | `src/components/{FloorWorkerView,InventoryView}.tsx` | Dec 8–9 |
| **W3-1** | Dev 3 | `feat/w3-routing-simulation` | Graph builder + Dijkstra shortest path + Nearest-Neighbour multi-stop sequencer | `src/modules/routing/pathfinder.ts` | Dec 6 |
| **W3-2** | Dev 3 | `feat/w3-routing-simulation` | Segment reservation table + machine timetable + fish-schooling local yielding rule | `src/modules/routing/coordinator.ts` | Dec 7 |
| **W3-3** | Dev 3 | `feat/w3-routing-simulation` | Discrete-event / tick simulator + `04 Evaluator Lab · Simulation` view | `src/modules/routing/simulator.ts`, `src/components/EvaluatorSimView.tsx` | Dec 8–9 |
| **W4-1** | Dev 4 | `feat/w4-storage-evaluation` | DMN feasibility filter + Mycelium `S(i,l)` scoring + `w_next` update + `epsilon=0.05` + freeze mode | `src/modules/storage/` | Dec 6 |
| **W4-2** | Dev 4 | `feat/w4-storage-evaluation` | Baseline policies (`Random/Nearest-Open/ABC` x `S-Shape/Return`) + champion calibration | `src/modules/evaluation/baselines.ts` | Dec 7 |
| **W4-3** | Dev 4 | `feat/w4-storage-evaluation` | 10-seed runner (Normal, Surge, Closure), sensitivity sweeps (±25%), `05 Evaluator Lab · Benchmarks` + CSV/JSON export | `src/modules/evaluation/runner.ts`, `src/components/BenchmarkView.tsx` | Dec 8–10 |

---

## 3. Team-Wide Milestones (Dec 5 – Dec 13)

- **Dec 5 (Tonight):** Repo synced on GitHub, all 4 devs clone and check out their assigned branches.
- **Dec 6–7:** Core engines (`W3` routing/sim, `W4` storage/baselines, `W2` inventory/confirmations, `W1` layout/map) working independently with unit tests.
- **Dec 8:** Integration milestone — release an order in the browser, watch worker/machine route & yield, confirm pick, and see `w_next` update.
- **Dec 10 (Feature Freeze):** All 4 policies + 10-seed benchmarks + sensitivity sweeps running in browser; deploy live URL (Vercel/Netlify).
- **Dec 11:** 15-min stakeholder walkthrough + draft **5-page Technical Report** (6 required sections).
- **Dec 12:** Record **<=5-min Demo Video** showing live hosted prototype + test results + limitations.
- **Dec 13:** Upload Report PDF, Prototype Link + README, and Video to Google Drive (`Anyone with link - Viewer`) and submit early for **bonus points**.
