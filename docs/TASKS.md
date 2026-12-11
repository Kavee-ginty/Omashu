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
    T02["T02: Layout Editor & Connectivity (DONE)"]
    T03["T03: Inventory, Fit & 50% Audit (DONE)"]
    T04["T04: Dijkstra, Reservations & Yielding (DONE)"]
    T05["T05: Mycelium Storage & Baselines (DONE)"]

    T06["T06: 01 Floor Worker UI (0.5d)"]
    T07["T07: 02 Supervisor Map + Edit ON (DONE)"]
    T08["T08: 03 Supervisor Inventory UI (DONE)"]
    T09["T09: Simulator & 04 Lab Sim UI (DONE)"]

    T10["T10: 10-Seed Runner & 05 Benchmarks (DONE)"]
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
| **T02** | Layout Editor Engine & Connectivity Check | 0.5d | `DONE` | `T00` | `T07` | `src/modules/layout/*`, `tests/layout.test.ts` | `src/modules/layout/` supports add/move/resize/delete rack, `+ Aisle`, `+ Machine Track`, `Stations` (`Receiving`/`Dispatch`), 24px grid snap, undo/redo history, and `Receiving`-to-`Dispatch` connectivity validator + unit tests pass. |
| **T03** | Inventory Ledger, Barcode Scan, `XXS-XXL` Fit & 50% Audit | 0.5d | `DONE` | `T00` | `T06`, `T08` | `src/modules/inventory/*`, `tests/inventory.test.ts` | Stock CRUD, barcode lookup + camera/`@zxing/browser` helper + auto-tagger for new SKUs (no manual season tags), `XXS-XXL` DMN filter, idempotent `Start/Arrived/Wait/Complete` state machine, 10% error injector (`createRng`), 50% audit (`90% -> >=95%`) + unit tests. |
| **T04** | **Pathfinder, Segment Reservations & Local Yielding** *(CP)* | 1.0d | `DONE` | `T00` | `T09` | `src/modules/routing/pathfinder.ts`, `coordinator.ts`, `tests/routing.test.ts` | Nearest-Neighbour stop sequencing, Dijkstra shortest path, `SegmentReservationTable` with machine timetable + clearance buffer, and fish-schooling local yielding returning `DecisionTrace` + unit tests pass. |
| **T05** | Mycelium Storage, Holiday Uplift & Baseline Policies | 0.75d | `DONE` | `T00` | `T08`, `T10` | `src/modules/storage/*`, `src/modules/evaluation/baselines.ts`, `tests/storage.test.ts` | DMN slot filter, `S(i,l)`, `epsilon=0.05` (`createRng`), `w_next` update + `freezeWeights`, Calendar API holiday fetch (`date.nager.at` + offline fallback) -> DMN holiday-to-SKU `q(i)` uplift, and baseline champion + unit tests. |
| **T06** | `01 Floor Worker` UI | 0.5d | `DONE` | `T01`, `T03` | `T11` | `src/components/FloorWorkerView.tsx` | Unified Pick + Putaway feed (`All/Pick/Putaway`), `Bin` lime highlight, progressive button (`Start pick` -> `I'm at Bin B04` -> `Mark picked`/`Mark put away`), `Wait/Resume` + `Report blocked aisle`, records timestamps (`C` -> `w_next`), sticky mobile dock. |
| **T07** | `02 Supervisor · Floor Map` (Live + `Edit Layout ON`) | 1.0d | `DONE` | `T01`, `T02` | `T11` | `src/components/MapView.tsx` | Interactive map, click-to-close aisle, `Worker Unavailable` toggle, `+ Release Pick Order` form, `Needs Attention` (`Exceptions` & `Suggested moves`), plus `Edit Layout ON` (all 5 dock tools wired to `T02`, `Properties`, connectivity banner). |
| **T08** | `03 Supervisor · Inventory & Receiving` UI | 0.5d | `DONE` | `T01`, `T03`, `T05` | `T11` | `src/components/InventoryView.tsx` | Wire Camera Barcode Scan + `Scan Sample Barcode` button (auto-fill SKU, staff enters Qty), auto holiday demand banner + manual `+ Add High-Demand Event`, `Best Fit / Fast Access / Low Traffic` badges, collapsed `"Why these bins?"`, `Run Spot Audit`. |
| **T09** | **Discrete-Event Simulator & `04 Evaluator Lab · Sim`** *(CP)* | 1.0d | `DONE` | `T01`, `T04` | `T10` | `src/modules/routing/simulator.ts`, `src/components/EvaluatorSimView.tsx` | Tick simulation (`4-6` workers, `1-2` machines, `50-100` SKUs, live `w_next` feedback) + `EvaluatorSimView` (`Play/Pause/Step`, `1x/2x/5x`, 3 scenarios, 4 policies, `workers`/`machines`/`freezeWeights`/`epsilon` controls, `Seed 10% + Audit`). |
| **T10** | **10-Seed Runner, Sensitivity & `05 Benchmarks`** *(CP)* | 1.0d | `DONE` | `T01`, `T05`, `T09` | `T11` | `src/modules/evaluation/runner.ts`, `src/components/BenchmarkView.tsx` | Runs 10 seeds x 3 scenarios x 4 policies + frozen weights + ±25% sensitivity in <5s; renders 4 KPI cards, ablation bar chart, wave learning curve, scenario log table, and CSV/JSON export. |
| **T11** | **E2E Integration, Vercel Deploy & Walkthrough** *(CP)* | 0.5d | `BLOCKED` | `T06`–`T08`, `T10` | `T12`, `T13`, `T15` | `develop` -> `main` | `develop` merged to `main`; deployed live on **Vercel**; incognito smoke test passed; 15-min stakeholder walkthrough notes recorded. |
| **T12** | **5-Page Technical Report PDF** *(CP)* | 0.75d | `BLOCKED` | `T11` | `T14` | `docs/` (Report PDF) | PDF <=5 pages (excl. references) with all 6 NEXUS sections, real numbers/plots from `T10`, walkthrough notes from `T11`, Nature Lens breakdown, and disclosures. |
| **T13** | <=5-Min Demo Video | 0.5d | `BLOCKED` | `T11` | `T14` | Video file | Screen recording + voice covering Problem, Solution, Live Vercel Demo, Normal + Stress Results, Limitations & Rollout. |
| **T14** | **Early Submission (Drive + Portal)** *(CP)* | 0.25d | `BLOCKED` | `T12`, `T13` | - | `README.md` (live URL) | Drive folder (`Anyone with link - Viewer`) with Report PDF, `README` + Vercel URL, and Demo Video; submitted on portal by **Dec 13** (bonus points). |
| **T15** | *(Optional)* Dark Mode Polish | 0.5d | `BLOCKED` | `T11` | - | `src/index.css`, `src/components/*` | Dark section tokens + `#532237` dark alert banner + white logo tile backing across all 7 screens (only if ahead of schedule). |
| **T16** | Daily operations UI redesign | - | `IN PROGRESS` | T06–T08 | - | `src/App.tsx`, `src/api/liveWarehouse.ts`, `src/components/*`, `src/index.css`, `tests/*`, `docs/TASKS.md` | Worker and supervisor browser walkthroughs across three revisions, explicit task and approval actions, working route guidance, and both verification gates passing. |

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

---

## 4. Decision Agent Inputs & Acquisition Methods

| Input | Used By | Acquisition Method |
| :--- | :--- | :--- |
| **Warehouse Map** (racks, aisles, cross-aisles, stations, machine tracks) | `T04` Routing, `T05` Distance `D(l)` | Preloaded default (`defaultWarehouse.ts`) + Supervisor `Edit Layout ON` drag-and-drop (`T02`/`T07`). |
| **Aisle Open/Closed & Worker Availability** | `T04` DMN & Rerouting | 1-click aisle toggle on Floor Map + `Worker Unavailable` toggle (`T07`) + Worker `Report blocked aisle` (`T06`). |
| **Item Identity** (`SKU`, `Name`, `Handling Unit`, `Size Envelope XXS-XXL`) | `T03` Fit Check, `T05` `S(i,l)` | **Barcode Scan** (Camera `BarcodeDetector` / `@zxing/browser` + USB keyboard wedge + 1-click `Scan Sample Barcode` demo button) auto-fills from catalog; staff enters only missing fields if unknown (`T03`/`T08`). |
| **Incoming Quantity & Putaway Confirmation** | `T03` Stock Ledger | Staff types `Quantity` after scan and taps `Mark put away` (`T08`). |
| **Season Tags (`seasonTags[]`)** | `T05` Holiday Uplift | **Never entered by staff.** Pre-populated on 60 synthetic SKUs (`defaultWarehouse.ts`) + auto-inferred via keyword/category classifier (or optional LLM) when a new SKU is added (`T03`). |
| **High-Demand / Holiday Windows (`q(i)` uplift)** | `T05` `S(i,l)` | **Automatic** via public Calendar API (`date.nager.at` with offline LK 2026 JSON fallback) mapped to `seasonTags[]` via DMN rule table + optional manual `+ Add High-Demand Event` (`T05`/`T08`). |
| **Pick Orders** (`SKU`, `Qty`, `Urgency`) | `T04` Sequencing, `T06` Feed | Preloaded sample orders + Supervisor `+ Release Pick Order` form (`T07`) + synthetic order generator in `T09`/`T10`. |
| **Observed Task Cost (`C`) & Waits** | `T05` `w_next` Learning | Floor Worker confirmation timestamps (`Start` -> `Arrived` -> `Wait/Resume` -> `Complete`, `T06`) or simulated tick durations (`T09`). |
| **Stock Accuracy & Discrepancies** | `T03` Audit | Supervisor `Run Spot Audit` (`T08`) + Evaluator `Seed 10% Errors + Run 50% Audit` (`T09`). |
| **Simulation & Sensitivity Parameters** | `T09`, `T10` | Evaluator Lab controls (`workers 4-6`, `machines 1-2`, `freezeWeights`, `epsilon`, `±25%` sensitivity sweeps). |

## T17: Shelf-level warehouse operations

Status: DONE. Depends on the shelf contract foundation PR #21 (merged). Scope: `src/modules/layout/*`, `src/modules/storage/*`, `src/modules/routing/*`, `src/data/*`, `src/api/*`, `src/components/*`, `src/App.tsx`, `src/index.css`, `backend/python/omashu/*`, `backend/tests/*`, `tests/*`, `docs/*`, `README.md`, and existing deployment configuration. Shared types are merged separately before implementation. DoD: bottom-up shelf numbering, explicit legacy reconciliation without stock/capacity inflation, shelf-aware feasibility/scoring and instructions, isolated shelf confirmations/reservations, deterministic simulation and hosted putaway/pick flows verified before production promotion.

T17 release verification (2026-12-10): 91 frontend tests passed, 40 backend tests passed, build passed. Two optional Postgres tests require TEST_DATABASE_URL and remain skipped locally; separate isolated real-Postgres API and browser tests passed with 25 scans, three shelf confirmations, putaway stock 0 -> 25 and pick stock 25 -> 0. Production: 48 racks / 142 shelf locations, 662 stock units and task states unchanged during reconciliation, total rack capacity preserved; full rack A6-B01 retained as Shelf 1. Frontend deployment dpl_2XQR611y7SUoR2NwHKgmgb4SAKrC is live at https://omashu-web.vercel.app. Shelf-aware API and served bundle smoke checks passed. Service times remain synthetic configurable assumptions.

## T18: Tester workflow fixes

Status: DONE. Base: latest develop a8a3332, including the T16 daily operations redesign and T17 shelf support. Scope: worker task discovery/refresh, receiving cart handoff, customer order creation, pick completion, quantity controls, sticky mobile navigation, related regression tests and deployment exclusions. Shared types unchanged.

Verification (2026-12-11): 98 frontend tests passed, production build passed, 40 backend tests passed; two optional Postgres tests skipped without TEST_DATABASE_URL. Browser checks against the demo API confirmed the sole blocked worker task appears in Up next with View task, scanned goods retain shelf instructions, cart release asks for confirmation and distinguishes queued work, customer order creation and quantity +/- work, and mobile navigation stays at top=0 after scrolling the stock list at 390px. A separate isolated API fixture completed Start pick -> rack arrival -> Mark picked -> Complete pick at Goods out -> History, with no browser console errors. Existing shared demo worker has a pre-existing blocked task; new orders/carts remain queued until an available worker can accept them.

Production release (2026-12-11): deployment dpl_F3nyQZvMjx2icQ5GcVsnnXkUtJvX was built from commit 1a2c5da, staged with production environment settings, checked for the current UI/shelf features and correct API URL, then promoted to https://omashu-web.vercel.app. Live browser checks passed for worker sign-in, the blocked task in Up next, supervisor sign-in, customer-order form and quantity controls; no console errors observed. Demo cart and order RETEST-20261211 were left queued; the pre-existing blocked worker task was preserved.

## T19: Multi-zone worker trips

Status: DONE. Branch: task/T19-multizone-trips. Base: T18 commit 7ff8939, including latest develop a8a3332, T16 redesign and T17 shelves. Scope: backend/python/omashu/{trips,warehouse,engine,main}.py, backend/tests/*, src/api/liveWarehouse.ts, src/components/{FloorWorkerView,InventoryView,WarehousePlan}.tsx, src/App.tsx, src/index.css, tests/worker{Feed,Route}.test.ts, README.md and docs/*. Shared types and schema unchanged. DoD: bounded compatible multi-zone putaway trips, all linked carts handled together, continuous route legs, one confirmation per stop, visible assigned and waiting work, complete pick/putaway browser walkthroughs, regression gates and production release checks.

Verification (2026-12-11): 54 backend tests passed; two optional Postgres tests skipped without TEST_DATABASE_URL. Separate isolated Postgres 16 API walkthrough verified six units across three zones/carts/stops, idempotent stop replay without duplicate stock, all linked carts completed, a three-stop pick, shared waiting queue and automatic next assignment. In the existing Edge window, local UI plus that real API completed receiving three two-unit scans, worker Up next with the full checklist, Start loaded trip -> three Mark put away confirmations -> Complete putaway at Goods in. Supervisor created a three-line customer order, quantity +/- worked, and the worker completed Start pick trip -> three Mark picked confirmations -> Complete pick at Goods out -> All tasks finished. These tests used disposable local data. Review found unresolved goods could be closed on partial cancellation; guarded terminal transitions, supervisor reroute recovery and regression tests now cover that case. Native browser access did not expose console logs; no claim is made about a new console or mobile inspection.

Production release (2026-12-11): source commit d3a1b2a; 101 frontend tests and production build passed (existing bundle-size advisory remains). Fly API image deployment-01M9J9CY1H0T6XMQN17Y2EH5GY passed health checks. Vercel production deployment dpl_6RaQG8mwfiCWh7W8r18dzx7NiqZ7 was staged, served bundle checked for trip UI, work-queue endpoint and the production API URL, then promoted to https://omashu-web.vercel.app. Live API checks passed for health, both demo sign-ins, task lists and /api/work-queue. Live Edge checks confirmed worker task/checklist, Up next with one assigned trip plus three waiting orders, supervisor receiving capacity/release guidance and customer-order form quantity controls. Existing production work was preserved. Demo users should refresh and sign in again after the API restart.

T19 worker card follow-up (2026-12-11): remove repeated destination/item copy, hide single-stop trip totals/checklist and stop counter, collapse the multi-stop goods list and shelf diagram, simplify the map key and remove the duplicate stop list from Task details. Frontend regression suite: 102 passed. Scope is presentation only; existing trip execution and shelf confirmations are unchanged.

Worker UI follow-up (2026-12-11): removed the shelf diagram entirely at user request. The destination instruction retains aisle, rack and shelf number.

Readable demo follow-up (2026-12-11): scope includes shared displayText.ts, worker/receiving/attention/global notices, and the explicit backend/python/omashu/demo_names.py label-refresh command with regression tests. Show short task/delivery references, plain collection terminology and real product names. Original IDs, barcodes, task links and quantities are preserved; the refresh uses expected-old-name guards so renamed user products are untouched.
Verification: 104 frontend tests, 55 backend tests and build passed; two optional Postgres tests skipped. Live API confirmed all 22 product names updated with original SKU IDs; the downloadable demo CSV/JSON snapshots were refreshed. The label refresh command reported 22 updates (SSH terminal teardown reported an invalid handle afterward; successful commits were independently verified through the API).

Shelf confirmation follow-up (2026-12-11): scope includes workerShelf.ts, worker view/API mapping, main.py/warehouse.py and regression tests. Current-shelf products and quantities are always visible. A confirmation submits the displayed stop IDs and atomically confirms consecutive pending lines for that exact shelf; stale item lists reject without mutation. Progress counts shelves, current catalog names override stale task labels, and original per-product stock movement records remain. Real isolated Postgres verified rollback when a later product fails, idempotent replay, isolation of the next shelf and final completion. Native Edge walkthrough placed two products with one confirmation, then the next shelf, then final return. No live stock was used for this walkthrough.
Verification: 106 frontend tests, 57 backend tests and build passed; two optional Postgres tests skipped. Same-shelf pick confirmation is also covered. The isolated real-Postgres test and browser walkthrough confirmed grouped putaway end to end.

Worker layout follow-up (2026-12-11): move progress, full trip checklist, task details and wait/blockage controls to a muted secondary card on the right at desktop widths. Stack it below the main card on smaller screens. Keep destination, exact shelf items, route and primary confirmation together. Presentation-only change, covered by a main-card versus sidebar regression test.

Package matching follow-up (2026-12-11): show full product IDs and catalog barcodes beneath each current-shelf product name, with wrapping for long labels. Legacy single-item tasks receive the same labels. IDs remain exact for matching physical labels; barcode is omitted when unavailable or identical to the product ID. Optional display metadata stays outside locked shared types.

Up next layout follow-up (2026-12-11): compact trip summary with shelf progress and remaining quantity, aligned status/action, collapsed shelf/item disclosure, and grouped shelf contents in queue and trip overview. History uses the same compact presentation. No execution or stock changes.

Worker header follow-up (2026-12-11): remove Refresh tasks and Sound controls from My task, Up next and History; delete unused chime implementation. Automatic stream updates and refresh when opening an assignment alert remain.

Approved balanced worker layout (2026-12-11): full-width destination header, shelf items/identifiers and primary action in the left card, larger route map in the right card and quiet trip/support card beneath the map. Single-column stacking below 1000px preserves item/action-first reading order and the existing fixed mobile action. Supervisor navigation proposal remains separate and unchanged.

Supervisor naming follow-up (2026-12-11): user approved Pick up instead of Orders/Customer pick orders. Apply Pick up to navigation, Pick-up orders to the page heading and matching creation/form labels. Existing order assignment and stock rules are unchanged. The broader sidebar grouping and receiving layout proposals are still pending approval.

Route map sizing follow-up (2026-12-11): replace route-dependent cropping with the full warehouse viewBox, declare intrinsic SVG dimensions, and let the worker map height scale naturally with card width. Remove fixed worker map heights and horizontal map padding; retain a padded legend below. This avoids SVG letterboxing and route clipping without distorting warehouse geometry.

Approved receiving scanner rail (2026-12-11): compact delivery strip with one capacity/ready-goods summary, scan controls and conditional latest result on the left, stacked collection lanes on the right. Product contents and completed-cart history are collapsed; queued/assigned carts stay visible. Remove decorative illustration, empty destination card and duplicate release notices. Existing scan/camera, new-product, explicit send/finish and feasibility rules stay wired to their existing handlers.
Native Edge isolated-Postgres receiving walkthrough: scanned Fleece blanket with quantity 2, verified the latest-result rail and updated collection lane, confirmed Send goods and verified queued carts remained visible with the worker unavailable. Live demo data was not mutated.
Receiving layout verified at desktop and 375px mobile widths; scanning controls, latest result, all three lanes and collapsed history remain readable. Final regression gate: 115 frontend tests and build passed.

Viewport layout follow-up (2026-12-11): reviewed landing, My task, Up next, History, Floor map, Needs attention, Pick up, Receiving, Stock, Team availability and Edit floor layout; Evaluator Lab excluded. Remove the three landing footer labels at the user's explicit request, keep Lab disclosures, use compact responsive role cards, reduce daily padding/sidebar excess height, budget map height for aisle controls, use two-column order summaries and a stock ledger/demand split with keyboard-accessible scrolling and sticky table headings. Wide worker screens put the quiet support card beside the task/map to avoid stacking both below the destination. No global overflow hiding; long histories, expanded forms/details and smaller-screen workflows remain scrollable.
Browser verification on the existing Edge tab: landing has scrollHeight equal to viewport height at 1510x674, 375x667 and 834x650. All compact supervisor page states fit at 1510x674, including selected aisle controls and default layout editor. Worker current return task and Up next fit; current History has many records and retains scrolling. Stock search, mobile width and order form controls were checked without stock/order mutations. Worker also fits at 1366x768. Final regression: 115 frontend tests and production build passed.

Supervisor sidebar follow-up (2026-12-11): group Receiving, Stock and Pick up under Operations; Floor map, Alerts & approvals and Team under Oversight; Floor layout under Setup. Rename Needs attention to Alerts & approvals, shorten Team availability and Edit floor layout navigation labels, update matching review/layout page headings, preserve route IDs and pending-review badge. Worker navigation unchanged. Edge verified all seven destinations, current-page indication, sidebar fit and 375px mobile menu selection/closure. Build passed. First parallel test run exceeded timing budgets in three unchanged simulation tests under machine load; full serial rerun passed all 115 tests without changing thresholds.

Supervisor clarity follow-up (2026-12-11), user-approved suggestions 1-5: emphasize barcode entry and scan action, icon-only accessible camera control, sample scanning in a collapsed Demo menu; distinct empty, ready-to-send, waiting and assigned lane states with icons, badges and borders; Active/Completed order tabs and a conditional Cancelled tab preserving cancelled records; focused modal side-panel creation with searchable name/ID/barcode product rows, availability, quantity controls, scrollable form body and anchored action bar; directly selectable keyboard-accessible map aisles, hover/selected highlights and adjacent aisle inspector replacing the long button row. Scope adds OrderProductPicker.tsx, supervisorOrders.ts and tests/supervisorOrders.test.ts. Shared WarehousePlan enhancements are conditional on onSelectAisle and styles are supervisor-scoped; worker render and styling are unchanged. No shared types, backend rules or dependencies changed.
Verification: Edge desktop and 375px mobile; live-backed read-only product search by name/ID, zero-result search, quantity/add/remove controls, order status tabs, map selector/keyboard selection and viewport fit. Isolated browser UI fixture verified scan callback quantity/product, ready-to-waiting release with explicit confirmation, submitted order payload and Active tab update, and reserved stock availability (10 to 8 after a 2-unit order). Fixture callbacks were local UI stubs, not a backend integration test; shared demo stock was preserved. Mobile multi-line panel retains its action bar while body scrolls, picker Escape closes only the picker and selection restores focus. Final gate: all 116 frontend tests and build passed; existing bundle-size advisory remains.

Supervisor polish follow-up (2026-12-11), user-approved suggestions 6-10: group stock by exact product ID with total quantities and expandable shelf rows, stronger name/ID/barcode/bin/location search, contextual Count stock beside the ledger and a muted demand panel. Matching searches total only matching rows and say Matching quantity. Team adds explicit availability badges, adjacent pause/play actions, pending/error handling and confirmation only after the requested availability is observed. Layout tools now have distinct icons, selected styling/cursors, a rack outline linked to its properties panel, bounded desktop properties scrolling, disabled empty undo/redo and a secondary Options menu for the demo preset. Save stays in the editor with confirmation after success, clears the confirmation on edits/retry, and retains the error on failure. Supervisor buttons use shared primary/secondary classes, with local confirmations for count corrections and demand saves. New scope: StockLedger.tsx, stockLedgerGroups.ts, tests/stockLedger.test.ts and InventoryDemand.tsx. Worker root class remains identical; no worker component, route-map rendering or worker CSS changed. No dependencies or backend/shared types changed.
Browser verification used native Edge through the computer-use skill because the browser connector was unavailable. An isolated UI fixture (local callbacks, not backend integration) verified grouped totals (4+6=10), barcode filtering, explicit count review/apply with updated total 11, pause/resume badges, selected rack/property connection, undo, successful save and failed-save feedback, preset disclosure and selected Add rack styling. iPhone SE emulation at 375x667 verified Stock, Team and editor controls without horizontal overflow. Shared live demo records were preserved; fixture files stay ignored and excluded from deployment. All 118 frontend tests and production build passed; existing bundle-size warning remains advisory.

Supervisor entry follow-up (2026-12-11): default supervisor navigation to Receiving on initial load/session restoration and reset it to Receiving when switching accounts, so the next supervisor sign-in also starts there. Worker entry remains My task. All 118 frontend tests and production build passed.

Rack-settings simplification (2026-12-11): remove the shelf-setup paragraph, per-shelf selector, allowed-handling-unit controls and zone selector from the selected-rack panel. Machine tracks are shown only outside rack/aisle selection. Show physical rack reference and aisle/rack location without a redundant shelf. Keep shelf count, service effort, status and item-size controls; service/status/size edits now apply across the physical rack. Existing mixed values display as varying and are preserved until explicitly edited. Capacity becomes Rack capacity (total quantity), summed across shelves and explained as received quantity rather than weight/volume. Capacity changes preserve shelf IDs and allocate the exact total with stock-aware minimums, rejecting totals below existing stock. Hidden handling/zone rules remain intact. Newly added shelves retain a common configured service effort. Shelf setup retains the existing restriction against removing existing shelves.
Scope adds RackSettings.tsx, rackSettingsModel.ts and tests/rackSettings.test.ts. No worker UI, backend or shared-type changes. Native Edge isolated fixture verified the simplified panel, service-effort update/save, rejection and reset of capacity 1 under stored stock, valid total 140, and increasing shelf count from 3 to 4 while retaining effort 6 and total 140. Fixture callbacks are local UI tests; no shared demo records were mutated. All 120 frontend tests and production build passed.


Develop merge gate (2026-12-11): task/T19-multizone-trips includes all T18/T19 release and UI follow-ups and is ahead of the current develop with no incoming commits. Final checks: 120 frontend tests, production build and 57 backend tests passed; two optional Postgres migration tests were skipped without TEST_DATABASE_URL. Generated Python caches are now ignored. No shared types changed.

Merge preview fix (2026-12-11): the Git-linked Vercel preview project skipped installing dependencies and failed with tsc not found. Set installCommand to npm ci in vercel.json while retaining the Vite framework, build command and dist output. GitHub Test & Build passed on the prior head; rerun both local gates and remote checks on the configuration fix before merge.


## T20: Compact pick-up order empty state

Status: DONE. Branch: task/T20-order-empty-state. Base: latest develop 4bf31c9. Scope: src/components/MapView.tsx, src/index.css, docs/TASKS.md. Replace the oversized centered empty-state treatment with a compact left-aligned status row spanning the order list, without changing worker or populated order layouts. DoD: frontend tests and production build pass, then deploy the presentation fix.

T20 verification: production build passed; all 120 tests passed in a full serial run. The first parallel run exceeded two unchanged simulation timing budgets under machine load; no timing thresholds changed.
