# Omashu - CPM Task Table & Network Plan

**Team:** Knurdz Tenzr (4 Developers)  
**Workflow:** Pick any `READY` task -> branch `task/TXX-short-name` off `develop` -> merge PR into `develop` -> mark `DONE` and unblock downstream tasks.  
**Scope:** Light Mode first (`T01`-`T10`) to hit Dec 10 feature freeze; Dark Mode is an optional polish task (`T15`).  
**Target Feature Freeze:** Dec 10, 2026 | **Early Submission Target:** Dec 13, 2026 | **Hard Deadline:** Dec 14, 2026

---

## 1. Critical Path Method (CPM) Network Diagram

Critical Path (**~5.0 dev-days**): **`T00` ==> `T04` ==> `T09` ==> `T10` ==> `T11` ==> `T12` ==> `T14`**

```mermaid
flowchart LR
    T00["T00: Foundation & Types (DONE)"]

    T01["T01: Shell, Light Tokens, Role Picker & Modal (DONE)"]
    T02["T02: Layout Editor & Connectivity (0.5d)"]
    T03["T03: Inventory, Fit & 50% Audit (0.5d)"]
    T04["T04: Dijkstra, Reservations & Yielding (1.0d)"]
    T05["T05: Mycelium Storage & Baselines (0.75d)"]

    T06["T06: 01 Floor Worker UI (0.5d)"]
    T07["T07: 02 Supervisor Map + Edit ON (1.0d)"]
    T08["T08: 03 Supervisor Inventory UI (0.5d)"]
    T09["T09: Simulator & 04 Lab Sim UI (1.0d)"]

    T10["T10: 10-Seed Runner & 05 Benchmarks (1.0d)"]
    T11["T11: E2E Integration, Vercel & Walkthrough (0.5d)"]
    T12["T12: 5-Page Technical Report PDF (0.75d)"]
    T13["T13: <=5-Min Demo Video (0.5d)"]
    T14["T14: Early Submission by Dec 13 (0.25d)"]
    T15["T15: Optional Dark Mode Polish (0.5d)"]

    T00 --> T01
    T00 --> T02
    T00 --> T03
    T00 ==> T04
    T00 --> T05

    T01 --> T06
    T03 --> T06

    T01 --> T07
    T02 --> T07

    T01 --> T08
    T03 --> T08
    T05 --> T08

    T01 --> T09
    T04 ==> T09

    T01 --> T10
    T05 --> T10
    T09 ==> T10

    T06 --> T11
    T07 --> T11
    T08 --> T11
    T10 ==> T11

    T11 ==> T12
    T11 --> T13
    T11 -.-> T15

    T12 ==> T14
    T13 --> T14
```

---

## 2. Task Table

| ID | Task | Est. | Status | Depends On | Unblocks | Files Touched | Definition of Done (DoD) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :--- |
| **T00** | Repo, `src/types/`, `defaultWarehouse`, `UI_GUIDE` | - | `DONE` | - | `T01`–`T05` | `src/types/*`, `src/data/*`, `docs/*` | `main` & `develop` build (`tsc -b && vite build`) and pass `npm test` (`3/3`). |
| **T01** | App Shell, Light Tokens, `00 Role Picker` & `06 Nature Lens Modal` (+ all 7 UI shells) | 0.5d | `DONE` | `T00` | `T06`–`T10` | `src/App.tsx`, `src/components/*`, `public/assets/*` | All 7 Figma Light-Mode UI shells (`RolePicker`, `FloorWorkerView`, `MapView`, `InventoryView`, `EvaluatorSimView`, `BenchmarkView`, `NatureLensModal`) built & clickable; devs now wire `T02`-`T05` logic into them. |
| **T02** | Layout Editor Engine & Connectivity Check | 0.5d | `READY` | `T00` | `T07` | `src/modules/layout/*`, `tests/layout.test.ts` | `src/modules/layout/` supports add/move/resize/delete rack, add/toggle aisle & machine track, 24px grid snap, undo/redo history, and `Receiving`-to-`Dispatch` connectivity validator + unit tests pass. |
| **T03** | Inventory Ledger, Barcode Scan, `XXS-XXL` Fit & 50% Audit | 0.5d | `READY` | `T00` | `T06`, `T08` | `src/modules/inventory/*`, `tests/inventory.test.ts` | Stock CRUD, barcode lookup + camera/`@zxing/browser` helper + auto-tagger for new SKUs (no manual season tags), `XXS-XXL` DMN filter, idempotent `Start/Arrived/Wait/Complete` state machine, 10% error injector (`createRng`), 50% audit (`90% -> >=95%`) + unit tests. |
| **T04** | **Pathfinder, Segment Reservations & Local Yielding** *(CP)* | 1.0d | `READY` | `T00` | `T09` | `src/modules/routing/pathfinder.ts`, `coordinator.ts`, `tests/routing.test.ts` | Nearest-Neighbour stop sequencing, Dijkstra shortest path, `SegmentReservationTable` with machine timetable + clearance buffer, and fish-schooling local yielding returning `DecisionTrace` + unit tests pass. |
| **T05** | Mycelium Storage, Holiday Uplift & Baseline Policies | 0.75d | `READY` | `T00` | `T08`, `T10` | `src/modules/storage/*`, `src/modules/evaluation/baselines.ts`, `tests/storage.test.ts` | DMN slot filter, `S(i,l)`, `epsilon=0.05` (`createRng`), `w_next` update + `freezeWeights`, Calendar API holiday fetch (`date.nager.at` + offline fallback) -> DMN holiday-to-SKU `q(i)` uplift, and baseline champion + unit tests. |
| **T06** | `01 Floor Worker` UI | 0.5d | `BLOCKED` | `T01`, `T03` | `T11` | `src/components/FloorWorkerView.tsx` | Unified Pick + Putaway feed (`All/Pick/Putaway`), plain-English card with `Bin` lime highlight, progressive button (`Start pick` -> `I'm at Bin B04` -> `Mark picked`/`Mark put away`), `Report blocked aisle`, sticky mobile dock, zero sim/math clutter. |
| **T07** | `02 Supervisor · Floor Map` (Live + `Edit Layout ON`) | 1.0d | `BLOCKED` | `T01`, `T02` | `T11` | `src/components/MapView.tsx` | Interactive 6-aisle/3-zone map, click-to-close aisle, `Needs Attention` (`Exceptions` & `Suggested Moves`), plus `Edit Layout ON` (draggable tool dock + custom icons, 24px snap ghost, `Properties` inspector, connectivity warning). |
| **T08** | `03 Supervisor · Inventory & Receiving` UI | 0.5d | `BLOCKED` | `T01`, `T03`, `T05` | `T11` | `src/components/InventoryView.tsx` | Wire Camera Barcode Scan + `Scan Sample Barcode` button (auto-fill SKU, staff enters Qty), auto holiday demand banner + manual `+ Add High-Demand Event`, `Best Fit / Fast Access / Low Traffic` badges, collapsed `"Why these bins?"`, `Run Spot Audit`. |
| **T09** | **Discrete-Event Simulator & `04 Evaluator Lab · Sim`** *(CP)* | 1.0d | `BLOCKED` | `T01`, `T04` | `T10` | `src/modules/routing/simulator.ts`, `src/components/EvaluatorSimView.tsx` | Tick simulation (`4-6` workers, `1-2` machines, `50-100` SKUs, live `w_next` feedback) + `EvaluatorSimView` (`Play/Pause/Step`, `1x/2x/5x`, 3 scenarios, 4 policies, `Seed 10% Errors + Run 50% Audit`, `Simulated Data` badge). |
| **T10** | **10-Seed Runner, Sensitivity & `05 Benchmarks`** *(CP)* | 1.0d | `BLOCKED` | `T01`, `T05`, `T09` | `T11` | `src/modules/evaluation/runner.ts`, `src/components/BenchmarkView.tsx` | Runs 10 seeds x 3 scenarios x 4 policies + frozen weights + ±25% sensitivity in <5s; renders 4 KPI cards, ablation bar chart, wave learning curve, scenario log table, and CSV/JSON export. |
| **T11** | **E2E Integration, Vercel Deploy & Walkthrough** *(CP)* | 0.5d | `BLOCKED` | `T06`–`T08`, `T10` | `T12`, `T13`, `T15` | `develop` -> `main` | `develop` merged to `main`; deployed live on **Vercel**; incognito smoke test passed; 15-min stakeholder walkthrough notes recorded. |
| **T12** | **5-Page Technical Report PDF** *(CP)* | 0.75d | `BLOCKED` | `T11` | `T14` | `docs/` (Report PDF) | PDF <=5 pages (excl. references) with all 6 NEXUS sections, real numbers/plots from `T10`, walkthrough notes from `T11`, Nature Lens breakdown, and disclosures. |
| **T13** | <=5-Min Demo Video | 0.5d | `BLOCKED` | `T11` | `T14` | Video file | Screen recording + voice covering Problem, Solution, Live Vercel Demo, Normal + Stress Results, Limitations & Rollout. |
| **T14** | **Early Submission (Drive + Portal)** *(CP)* | 0.25d | `BLOCKED` | `T12`, `T13` | - | `README.md` (live URL) | Drive folder (`Anyone with link - Viewer`) with Report PDF, `README` + Vercel URL, and Demo Video; submitted on portal by **Dec 13** (bonus points). |
| **T15** | *(Optional)* Dark Mode Polish | 0.5d | `BLOCKED` | `T11` | - | `src/index.css`, `src/components/*` | Dark section tokens + `#532237` dark alert banner + white logo tile backing across all 7 screens (only if ahead of schedule). |

---

## 3. Git Workflow for Every Task

```bash
git checkout develop
git pull origin develop
git checkout -b task/T04-pathfinder-yielding
# ...implement, test, build...
npm test && npm run build
git push -u origin task/T04-pathfinder-yielding
# Open PR -> develop, update Status in docs/TASKS.md to DONE, merge!
```
