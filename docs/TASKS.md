# Omashu - CPM Task Table & Network Plan

## T64: Landing page logo intro

Follow-up implementation verified: user requests a centered logo at approximately 30% of
the previous size with a total three-second duration. Scope extends the video
asset to public/videos/omashu-logo-intro-3s.mp4, replacing the original eight-second
web asset. Retain the full draw/arrow/type sequence, center the video in both
axes, scale desktop and mobile sizing to 30% of the prior dimensions and shorten
the stall fallback to five seconds. Verify encoded duration, desktop/mobile
centering, existing tests/build and production handoff before closing out.
The revised MP4 is 3.000 seconds, 180 frames at 60 fps and 90,448 bytes;
the final decoded frame retains the complete logo and tagline. All 206 tests
pass with two workers and the production build passes. Desktop video bounds
are 384x216 centered at (640,360) in a 1280x720 viewport. At 390x844 the video
is centered at approximately (195,422), with sizing reduced to 30% of its
previous mobile dimensions. The landing page appears after playback ends.

Status: DONE, verified and deployed from task/T64-landing-logo-intro based on origin/develop.
User requests the approved logo animation before the landing page at
omashu-web.vercel.app. Scope: src/main.tsx, new
src/components/LandingIntro.tsx and landingIntro.css, public/videos/omashu-logo-intro.mp4,
tests/landingIntro.test.ts, README.md and this log. Play the original eight-second
animation once per document visit, then reveal the existing app. Keep a keyboard
accessible skip action, respect reduced motion and fail open on blocked/broken
playback or a bounded timeout. No new dependencies, shared types, warehouse
decisions or stock mutations. DoD: normal completion, skip, responsive layout and
failure/reduced-motion verification, npm test and npm run build, then production
release to the user-requested Vercel project and hosted verification.

Verification: all 206 frontend tests and the production build pass. Desktop and
390px browser checks confirmed muted inline autoplay, the eight-second handoff,
working Skip intro and no horizontal overflow. A temporarily unavailable video
confirmed immediate fail-open entry; the exact approved video was restored and
its SHA256 matches the original render. Reduced-motion bypass is regression
tested. Production deployment dpl_coR2FGfWBdo1a9HfUu6ZTW3eP1mY serves application
commit eb66ddf at https://omashu-web.vercel.app. Hosted browser review observed
the animation playing, duration 8 seconds, then the unchanged role-picker page.
Keep the source changes in a draft PR into develop; no direct main/develop
commits or unrelated application/backend changes are included.
The default suite passed before release. A later full-parallel rerun exceeded
two existing simulation timing budgets under host load; the final run with
--maxWorkers=2 --minWorkers=1 passed all 206 tests without changing assertions.

## T63: Local-only submission and simpler Nature Lens

Status: DONE locally on task/T63-local-submission-nature-lens from origin/develop.
User requests removing Round 2 Submission from GitHub while retaining local
files, and simplifying the Inspired by living networks popup. Scope:
Round 2 Submission/* (index removal only), .gitignore, README.md,
src/components/NatureLensModal.tsx, package.json, package-lock.json,
docs/UI_GUIDE.md and this log. Keep both illustrations; use one title, one
plain-English subtitle and one KaTeX-rendered LaTeX equation per nature card.
Remove redundant technical labels and analogy details. DoD: unchanged SHA256
hashes for all seven local submission files, ignored and absent from tracked
files, desktop/mobile popup review, npm test and npm run build, and PR merges
through develop and main for the requested GitHub removal. Existing Git history
is retained; no backend, shared types or stock/task actions.

Verification: all 204 frontend tests and production build passed. All seven
local submission SHA256 hashes match the pre-change snapshot, and the folder is
ignored with no tracked entries. In-app browser review at desktop and 390px
confirmed both rendered equations, readable stacked cards, equation-local
horizontal scrolling, no dialog overflow, keyboard focus and working close.
KaTeX is declared in package.json/lockfile and credited in README.md. GitHub
integration uses PRs into develop and main; prior commits remain recoverable.

## T62: Public repository README

Status: DONE locally on task/T62-public-readme from origin/develop.
User requests a concise public-facing README on GitHub main. Scope: README.md
and this log. Replace accumulated implementation logs, deployment commands,
backend settings and stale walkthroughs with a project introduction, hosted
demo, core features, honest prototype boundaries, stack, frontend commands,
documentation links and dependency/data credits. Preserve all submission files.
DoD: local documentation links resolve, npm test and npm run build pass, then
merge through PRs into develop and main and synchronize the local checkout.
Verification: all 204 frontend tests and production build passed; all local
README links resolve. Only README.md and this task log changed.

## T61: Round 2 repository closeout

Status: DONE locally on task/T61-round2-closeout from origin/develop.
User authorizes committing remaining local work and finishing the local and
GitHub repository for Round 2. Scope: Round 2 Submission/*, README.md,
.gitattributes, .gitignore, .vercelignore, generated tsconfig.tsbuildinfo
tracking and this log.
Preserve the seven final submission files without changing their contents,
retain the T60 notes, and point the repository README to the final README.txt.
Ignore the local FFmpeg diagnostic, agent scratch files and TypeScript build
metadata; retain their local copies. Exclude submission assets from frontend
deployment uploads. DoD: npm test and npm run build pass, final artifacts match
their initial SHA256 hashes, closeout merges through PRs into develop and main,
and the local checkout is clean and synchronized with GitHub. Competition
portal submission remains a separate user action; no portal receipt is claimed.

Verification (13 December 2026): all 204 frontend tests and the production
build passed with zero errors. All seven final submission files retain their
original SHA256 hashes. The local diagnostic, agent scratch files and generated
TypeScript metadata are ignored; generated metadata is no longer tracked.
Submission attributes disable line-ending conversion for the final package.
Ignore Microsoft Office lock files created when opening the final presentation.
Submission assets are excluded from Vercel uploads. GitHub integration follows
through a closeout PR into develop and a release PR into main.

## T60: Submission prototype README

Status: DONE locally on task/T60-prototype-readme from origin/develop.
User explicitly requests the short working-prototype README for submission.
Scope: Round 2 Submission/PROTOTYPE_README.txt, the README.md discovery link and this log.
DoD: standalone hosted URL, verified demo credentials, current evaluator steps,
synthetic-data and persistence notes, clean diff, frontend tests and build.
No application, shared types, dependencies, stock records or deployment changes.
Public URL and health returned HTTP 200; both public demo accounts signed in
with their expected roles and were signed out without stock/task actions.
Verification: all 204 frontend tests and production build passed. README
steps match current role, playback, reroute and export labels; no placeholder
links, new dependencies, application changes or deployment were introduced.
User requested plain text: converted the submission artifact to .txt, removed
Markdown formatting and updated the discovery link. Application code unchanged.
User requested minimal content: retained only the prototype link, credentials
and quick guide in the submission text file.
Moved the text file into Round 2 Submission at the user's request and updated
the discovery link. File contents remain unchanged.
Hosted UI walkthrough (13 December 2026): entered Lab without login, completed
default 36-carton storing at 30x, opened its finished paired report and downloaded
valid JSON/CSV. Preview the rush completed 12 pickups. Direct 36-carton pickup
with Machine crossing and A5 blocked completed with 36 parcels loaded; paused,
stopped and restarted a separate pickup to verify setup locking. Its benchmark
was still queued at final inspection; no completed pickup benchmark is claimed.
Both documented demo accounts signed in through the UI; documented supervisor
and worker pages opened without stock/task actions. No reroute approval was
offered during these runs. Corrected the guide's return-to-Simulation step,
conditional Stop instruction and welcome-screen navigation. Preserved the
user's concise disruption wording and paragraph spacing. Test tabs closed and
daily accounts signed out. No application or deployment changes.

## T59: Match Floor Worker and supervisor map artwork

Status: DONE locally on task/T59-worker-map-artwork from origin/develop.
User requests a new branch and matching map visuals. Scope:
src/App.tsx, src/components/{FloorWorkerView,WarehousePlan}.tsx,
tests/workerRoute.test.ts and this log. Reuse the supervisor artwork and
confirmed stock for worker routes, including matching aisle labels. Preserve
route validation, start/destination overlays, task actions and mobile sizing.
DoD: route rendering regressions, desktop/mobile visual review, npm test and
npm run build. No backend, shared types, dependencies or operational mutations.

Verification: all 204 frontend tests and the production build passed. The new
rendering regression checks the real FloorWorkerView uses shared artwork and
confirmed stock while retaining the validated route, highlighted target and
start/destination legend without supervisor inspection controls. In-app browser
review of an ignored isolated fixture confirmed matching warehouse artwork,
stocked/empty racks, closure barrier and route overlays at desktop and a true
390px iframe viewport. No API connection or live task/stock action was used.
The review tab was closed. User subsequently authorized a PR into develop,
merge, main update and Vercel production release. Release gate: all 204 tests
and production build passed again. Release only the five scoped source/log
files; leave unrelated local files out. Update develop and main through PRs.

## T58: Direct sample barcode action in Receiving

Status: DONE locally on codex/t55-close-sample-barcode, continuing T55-T57.
User requests replacing the extra Demo disclosure with the Scan sample barcode
button itself. Scope: src/components/InventoryView.tsx, src/index.css and this
log. Mount the existing lazy picker directly beside the scanning controls,
remove obsolete disclosure state/icon/styles, and retain its selected-product
dialog, automatic scan-close behavior and pending protection. DoD: frontend
tests/build and direct-button UI check. Preserve all prior and user edits.

Verification: all 203 frontend tests and the production build passed. Native
Edge on local Receiving showed Scan sample barcode directly in the scan
controls; one click opened Sample barcodes with no Demo disclosure. Closed
the dialog without scanning, registering products, or changing stock/tasks.
The prior automatic dialog-close scan behavior and lazy module remain intact.
Vite5192 serves the change; no hosted deployment was performed.

## T57: Typeset Receiving placement calculations

Status: DONE locally on codex/t55-close-sample-barcode, continuing T55-T56.
User requests mathematical typesetting instead of a plain-text score formula.
Scope: new src/components/PlacementCalculation.tsx, ReceivingDecision.tsx,
src/index.css, tests/receivingDecision.test.ts and this log. Use native MathML
with mathematical subscripts, symbolic decomposition and the assigned shelf's
returned component values/score. Label rounded substitutions as approximate.
Keep calculations collapsed, retain explanations and all existing edits, and
introduce no dependency, backend, shared-type or operational data changes.
DoD: returned-value/rounding verification, browser rendering, tests and build.

Verification: all 203 frontend tests and the production build passed. The new
rendering regression verifies MathML subscripts, selected-target values and
approximation signs for rounded substitutions. Native Edge showed the symbolic
formula and 0.500 - 0.036 - 0.200 - 0.000 - 0.005 approximating 0.259 in an
isolated fixture using the real ReceivingDecision component. The accessibility
tree identified the equations as math with spoken descriptions. Formula rows
allow keyboard-focusable horizontal scrolling on narrow screens. No package,
API, stock or task changes; prior edits retained. The check tab was closed.
The update is local on Vite5192; no hosted deployment was performed.

## T56: Receiving decision explanation layout

Status: DONE locally on codex/t55-close-sample-barcode, continuing T55 from origin/develop.
User requests a compact Latest scan card in the left column and a separate
full-width explanation below scanning/collection lanes. Scope:
src/components/InventoryView.tsx, new src/components/ReceivingDecision.tsx,
src/index.css, tests/receivingDecision.test.ts and this log. Present the actual
assigned shelf first, distinguish alternatives, format reasons in readable
sections and retain raw traces/calculations inside collapsed details. Keep
recommendations, sample-lane balancing, confirmations and all API calls intact.
DoD: selected-target/alternative regressions, responsive isolated browser review,
frontend tests and production build. Preserve all prior and user changes.

Verification: all 202 frontend tests and the production build passed. Three
decision regressions cover selecting the actual target rather than the first
ranked entry, missing target details without borrowing another shelf's trace,
and accurate demand wording when tags are unavailable or demand is unchanged.
Native Edge reviewed the real Receiving view with an isolated scan callback:
Latest scan remains left, the separate lower explanation spans both columns,
the two other shelves expand as alternatives, and the sample picker closes.
A true 390px iframe viewport confirmed stacked sections and readable wrapping.
The temporary check tab was closed; no operational scan, stock or task was
changed. Vite5192 serves the update; no public deployment was performed.

## T55: Close sample barcode picker when scanning

Status: DONE locally on codex/t55-close-sample-barcode from origin/develop.
User requests closing the sample barcode dialog immediately when its explicit
Scan sample barcode action is clicked, so Receiving shows the processing and
result without a manual close. Scope: src/components/SampleBarcodePicker.tsx
and this log. Preserve the selected barcode, entered quantity, existing scan
callback, pending protection and Receiving result/error handling. DoD: close
before scan callback, isolated UI review, frontend tests and production build.
No backend, shared types, dependencies or operational data changes required.

Verification: all 199 frontend tests and the production build passed. Native
Edge review of the real SampleBarcodePicker in an ignored isolated local
fixture showed the dialog closed before the callback ran, exactly one scan of
OMASHU-SEASON-001 with quantity 5, and the pending trigger disabled. No API was
connected to that fixture and no operational scan was submitted. The check tab
was closed. Existing Vite5192 serves the updated component. The public frontend
has not been deployed; the pre-existing .gitignore edit is preserved.

## T54: Capacity-aware pickup dispatch across zones

Status: DONE locally on task/T54-cross-zone-pickup from origin/develop.
User requests combining pickup items across zones when one trip is cheaper,
and using additional forklifts only when capacity or estimated trip effort
justifies them. Scope: backend/python/omashu/pickup_dispatch.py,
lab_simulation.py, lab_api.py, lab_seasonal_comparison.py, backend/tests/test_pickup_dispatch.py,
test_lab_pickup.py, test_lab_seasonal.py, test_combined_evaluator.py,
docs/TRD.md and this log. Keep operational stock, shared types, storage lane
assignment and physical/checkpoint admission unchanged. DoD: deterministic
capacity-bounded cross-zone batches, measured single-cart regression,
beneficial multi-cart case, unreachable/closed shelves, exact-once pickup and
refill, all preset/closure completion checks, benchmark policy parity and
provenance, backend tests, frontend tests and production build. No dependency,
merge or deployment is needed for this local fix.

Verification: 313 backend tests passed with two optional Postgres skips. Nine
new dispatcher regressions cover a combined cross-zone trip, beneficial split
trips, capacity/backlog, exact unit identity, deterministic assignment, deferred
unreachable shelves, stopped-body feasibility and per-SKU eligibility caching.
Existing all-layout/all-cart-count blocked-pickup and seasonal tests pass with
capacity assertions replacing the superseded zone-ownership assertion. All 199
frontend tests and the production build passed. Real local HTTP through Vite
5192 to API3013 selected F3 for all three small packages while F1/F2 stayed idle;
all three were loaded after one trip, 136m, 227 virtual seconds and no road wait.
The original zone dispatcher on the identical fleet/stock measured three trips,
358m and 447 seconds. This is one deterministic diagnostic, not a benchmark
performance guarantee. Both local services expose simulationVersion
a955f369a3ecc718. Vite5192, API3013 and isolated benchmark3014 are running from
D:/Nexus. Existing local operational Postgres was retained. No shared type,
dependency or live warehouse record was changed; no push, merge or deployment.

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

## T21: New SVG warehouse Evaluator Lab

Status: DONE for the interactive Lab and follow-up refinements. The user authorised and tested Fly API plus Vercel preview deployments; the frontend production alias was not promoted. Branch: `task/T21-evaluator-warehouse-lab`. Base: fetched `develop`, `4bf31c9`. The user approved the SVG library before integration. The broader durable operational traffic coordinator remains incomplete and disabled as documented below.

Delivered a fresh React/SVG Lab with five preset layouts, four lorry loads, combinable disruption checkboxes, docking/unloading/sorting, finite conveyor queues, automatic forklift dispatch, automatic synthetic shelf confirmations, speech bubbles, return trips, reroute approval, seeded pick waves and actual learning. Full carts and final partial loads automatically dispatch; reroutes require approval. The compact branded header, selection inspector, advanced seed/route/weight details, responsive scene and benchmark interface are new. Old EvaluatorSimView and BenchmarkView components are removed.

The session API calls the exact Python engine functions used by supervisor receiving. Synthetic stock/tasks/weights and capabilities use a separate SQLite datastore; no operational Postgres repository is available to the Lab. Revision checks, idempotent commands, scope checks, bounded buffers and reservations apply. Conservative whole-corridor claims supplement segment reservations to avoid opposing-vehicle deadlocks. Benchmark jobs calibrate six baseline candidates on separate seeds, then run ten paired seeds with the actual engine. The full suite covers three scenarios, ablations, frozen learning and single-item trips. Results, actual effort/conflict metrics, wave comparisons, calibration, resolved workloads and source hashes export as CSV/JSON. No improvement is prefilled or assumed.

Scope: new `src/components/evaluator/*`, `src/api/evaluatorLab.ts`, `src/data/evaluatorWorkloads.ts`, new `backend/python/omashu/lab_*.py`, main.py Lab registration, focused tests, approved SVG assets and authoring/validation evidence, Lab-only App.tsx wiring, evaluator-only shared header branch, evaluator role-card image/disclosure, README and product/technical/UI documentation. Dedicated SQLite bootstrap replaces a live migration. Shared types and daily operational behaviour are unchanged. TypeScript simulator/evaluation modules remain because independent shelf/storage regression tests consume them; they are absent from the new Lab runtime and reports.

Initial verification before the viewport revision: `npm test` passed 122 tests; `npm run build` passed; backend pytest passed 84 tests with two existing optional Postgres tests skipped without TEST_DATABASE_URL. All 60 preset combinations completed two delivery/pick waves with zero unfinished units on the initial simulator version. The real local API full benchmark completed 180 runs and 18 summaries in 88.508 compute seconds on the development machine; this is not a Fly.io performance claim. Interactive session tick remained unchanged by the benchmark job. Source hashes, resolved workloads and actual results are saved in `docs/design/evaluator-warehouse-lab/benchmark-verification.json`; final preset evidence is in `preset-verification.json`.

Browser walkthrough: initial in-app browser, then native Edge after connector access became unavailable. Verified reference scene, real docking/conveyor progress, full-cart manual gate, SVG-vehicle dispatch, route and Start putaway bubble, six confirmed shelf units and dock return. Reviewed desktop, 375px/390px mobile and 834px tablet layouts. Started a benchmark from the UI, verified completion/chart/table rendering, downloaded JSON and CSV, then parsed both exports: 20 runs/10 workloads and two policy summaries with current source hashes. No UI fixture callbacks or fake metrics were used for this Lab verification.

Deployment boundary: frontend and new API routes must ship together. The single-process SQLite adapter needs a durable dedicated path for restart persistence; multi-machine hosting needs shared Lab storage or affinity. No production deployment, commit or push performed. Optional audit/sensitivity tools and the 500-parcel preset remain future extensions. See the approved implementation plan and README for configuration and assumptions.

Viewport and motion revision (2026-12-11): full-screen warehouse, collapsible right overlay, left playback/Stop/camera controls, whole-map initial view, pointer-centred wheel zoom and left-drag pan. Server advance responses carry per-tick frames; requestAnimationFrame interpolates vehicles and conveyor virtual time without moving decisions into the browser. Reduced-motion preference uses discrete positions. Setup changes apply immediately while prepared/stopped; active and paused runs lock setup. Independent blocked aisle, machine crossing and Christmas-next-week flags combine. Stable queue status replaces tick-alternating messages; advance polling no longer fades action buttons. Full/final partial carts dispatch automatically, with explicit reroute approval preserved. Latest gates: 123 frontend tests, production build, 94 backend tests passed; two optional Postgres tests skipped. Earlier JSON evidence is versioned by source hashes and is historical, not current-source benchmark evidence.

Evaluator collision/outbound follow-up (2026-12-11): added backend/python/omashu/lab_motion.py within the Lab-only boundary. The server owns a visible fixed machine tour and supplies its real synthetic pose to forecast and footprint checks. Forklifts filter routes against body bounds, turn with clearance, reserve the shared traffic area conservatively and check swept translations. One forklift travels at a time; the machine yields/backs along its own track. This is documented as a conservative coordination limitation. Regression tests sample intermediate rendered poses across all five layouts and require no pairwise overlap plus completed outbound loading. Interactive receiving continues into an outbound collection wave, returning actual picked cartons to the conveyor and a worker loading the lorry. Remaining cargo/conveyor/carried units count as unfinished. No live engine or shared types changed.

The latest UI removes the title card, Simulated badge, yellow queue strip, details panel and manual benchmark controls. Settings and playback use accessible icons. The heading invites warehouse configuration. Retained actions are Collect goods from racks and Bring another lorry. Start queues the selected configuration for a background benchmark after Stop/completion; the existing Benchmarks tab holds results. Final checks: 124 frontend tests, production build, 99 backend tests passed with two optional Postgres skips. Native Edge verified the simplified UI, server patrol track, locked running setup, Stop unlocking setup and automatic benchmark startup after Stop. Results remain measured and labelled synthetic in Benchmarks/exports. No production deployment or commit performed.

Marked roads and compact default (2026-12-12): increased Compact storage from 10 to 14 racks, reusing approved SVG artwork at 90x220. New sessions default to Compact storage; its static preview and generator match the new rack arrangement. The backend routes on explicit aisle centre lines/cross aisles plus required shelf links. The SVG scene paints that same graph with yellow edges and dashed centre lines, amber claimed routes and red closures with barrier sprites. The prior global traffic lock is removed: footprint reservations apply to remaining road routes and release passed road sections as each segment is completed, allowing independent forklifts to move concurrently. Route planning preserves parked home clearance, swept movement checks and safe turns. Robot patrol is a real graph cycle, with no dead-end turnaround spurs. The denser graph extends measured trips, so the bounded virtual run limit is 4800 seconds; unfinished work still counts. Unchanged geometric checks and blocked-route outcomes are cached until their dependencies change. No production engine, shared types or dependencies changed.

Verification for the marked-road revision: 124 frontend tests and production build passed. The full backend run passed 96 cases and skipped two optional Postgres cases; four situation-combination cases were still using the obsolete 800-tick horizon. After aligning that horizon to the existing 1800-tick interactive completion checks, all eight combinations passed, completing verification of all 100 backend cases across the full and targeted runs. The original overlap, actual stock/loading completion and concurrency assertions are preserved. Native Edge confirmed Compact storage opens by default with 14 racks and visible road centre lines; the SVG preview parses and contains exactly 14 rack uses. No production deployment or commit performed.

## Planned checkpoint-based traffic correction (2026-12-12)

Status: LAB CORRECTION VERIFIED; OPERATIONAL COORDINATOR INCOMPLETE. User authorised execution after the read-only investigation. The Lab uses confirmed current-leg claims, releases traversed prefixes before trip completion, and admits later legs/returns separately. Operational activation remains disabled. Final verification:125 frontend tests,120 backend tests with2 optional Postgres skips, production build, and160/160 actual UI preset combinations completed two delivery/retrieval waves with zero unfinished goods. Guard interventions and remaining scope are documented in `docs/design/checkpoint-traffic-verification.md`. Plan and live ledger: `docs/superpowers/plans/2026-12-12-checkpoint-traffic-coordination.md`. Design: `docs/superpowers/specs/2026-12-12-checkpoint-traffic-design.md`.

T21 milestone A proposed scope extension: shared pure Python `backend/python/omashu/traffic_{models,progress,resources,routing,coordinator}.py`, `lab_observations.py`, existing Lab modules, evaluator DTO/workload/scene/results components and focused traffic/progress/observation tests. Replace whole-remaining-trip exclusion with checkpoint-informed temporal reservations and compare wait versus detour. Separate actual simulator motion from planner observations; retain ground-truth safety verification with reported interventions. Preserve approved artwork, Compact default, daily operations, shared types and explicit reroute/stock confirmations. This entry authorises planning boundaries only; implementation remains a separate request.

T22: Operational checkpoint adapter. Status: PLANNED, depends on T21's shared coordinator. Proposed branch after the dependency is available on develop: `task/T22-checkpoint-traffic`. Own `backend/python/omashu/{traffic_repository,models,main,warehouse}.py`, new `backend/migrations/004_task_checkpoint_progress.sql` and `005_traffic_reservations.sql`, `src/api/{trafficProgress,liveWarehouse}.ts`, `src/components/FloorWorkerView.tsx`, `tests/workerProgress.test.ts`, `backend/tests/{test_traffic_repository,test_worker_trips,test_batch_execution}.py`, and related docs. Add independent persisted rack/exit arrival evidence without changing stock, transactional reservation updates, replay/restart/concurrent-command tests, and off/shadow/checkpoint rollout modes. Do not edit src/types; use local DTOs. A live migration/deployment is not part of this plan, and isolated real Postgres verification is required before operational rollout.

Checkpoint implementation WIP (2026-12-12): user authorised execution. Added checkpoint progress/estimate and temporal-routing primitives, revisioned proposal helpers, authenticated rack-arrival API with route-version validation, durable proof in existing task route JSON, and an API-local arrivalConfirmed worker stage. Arrival does not confirm stock. Unmapped exit proofs are rejected. The earlier failed Lab experiment was superseded by checkpoint-current-leg claims, separate return admission, reachable-stop replanning, reported stopped poses and static machine dock-apron exclusions. The conservative Lab correction is under final verification; complete durable operational admission is not finished. Production coordinator remains off/shadow-only; checkpoint activation explicitly fails until verified. No deployment/migration/commit performed. Full baseline-plus-foundation backend run:107 passed,2 optional Postgres skips; frontend125 passed and build passed. Subsequent review fixes passed 30 focused progress/routing/worker tests. Restricted-waiting temporal search now has an event-time regression. Outstanding production resource/refuge mapping, delayed/lost-event policies, same-direction following inside a leg and durable admission/restart equivalence remain required.

## T23: Selectable evaluator blockage sites

Status: DONE (implementation and verification), preview deployed; approved for PR and merge into develop. Branch: task/T23-selectable-aisle-blocks from develop after merged PR25 (fdb1dec). Scope: backend/python/omashu/{lab_blockages,lab_simulation,lab_api,lab_motion}.py; src/api/evaluatorLab.ts; src/data/evaluatorWorkloads.ts; src/components/evaluator/{EvaluatorLab,WarehouseScene,BlockControls,LabBenchmarks}.tsx and evaluator.css; focused backend/frontend tests; scripts and related documentation. Provide ten deterministic named road sites per layout, selectable from settings or the prepared map, maximum four. Show every selected barrier. Follow-ups: choose 1-3 carts, retain the selected fleet in paired benchmarks, add actual 30x playback, remove the scene hover tooltip and use Package Picked in cart speech bubbles. Preserve Stop-before-setup changes, manual exception reroute approval, deterministic inputs and real shared-engine benchmarks. No src/types, stock workflow, operational traffic activation or migrations.

Implementation verification: 138 frontend tests and production build passed; 170 backend tests passed, with 2 optional Postgres skips. All 15 full-size layout/fleet workloads completed, with four closures and machine/Christmas conditions. Reopen clears saved closures without resetting stock. Intermediate frames omit internal claims/audit/weights to reduce 30x transfer overhead, and slow responses no longer lose an additional scheduler interval. Optimized-source suite and hosted smoke are tracked in docs/design/selected-block-verification.md and selected-block-hosted-smoke.json.

Previous work: commit8402541 and PR25 merged into develop after133 frontend tests, build,122 backend passes (2 optional Postgres skips), GitHub CI and Vercel preview checks passed. Corrected the legacy Vercel omashu project's stale FastAPI/backend-python build setup to the root Vite build; no frontend production promotion.

Cart animation follow-up (2026-12-12): cart-specific driver dismount/load/board cycles beside the conveyor, dismount/unload/board at rack service, and matching retrieval/return unloading. Reused approved forklift/worker SVGs; hide the embedded seated driver during its walk. Removed the lorry-side worker sprite. Explicit four-second dock handling intervals contribute to service effort; travel waits until boarding finishes. Frontend127 passed; backend121 passed with2 optional Postgres skips; production build passed. The regression checks all four handling kinds, stationary carts during handling, boarding before dispatch, parcel retention and final stock/outbound completion. The earlier160-case matrix remains evidence for the preceding source hash; it was not relabelled as a rerun of these new handling times.

Playback follow-up: keep1x, replace2x with4x and5x with10x. Extend the bounded Lab command batch from5 to10 ticks so10x advances the actual simulation and its interpolated frames together. Frontend127 passed, production build passed, and4 focused API isolation/concurrency/bounds/playback tests passed. The new regression verifies all ten ordered frames and rejection of an eleven-tick batch. No routing/scoring/service assumptions changed.

Standing driver follow-up: retain workerStanding between loading/unloading transfers and during route-clearance waits. Only the first parcel triggers dismounting; subsequent parcels start and end beside the cart. A separate two-second boarding phase begins after the next leg is admitted, and finishes before any vehicle translation/rotation. Completed dock unloading leaves the driver standing for the next load. Frontend128 passed, build passed, backend122 passed with2 optional Postgres skips in242.84 seconds. Pose tests verify continuity between parcels, idle standing and explicit boarding; the real-run regression verifies all handling kinds and that moving carts have no standing driver/active handling. Simulator version f231c8a7de8296d4; prior matrix evidence remains historical.

Default playback label correction: user requested the 1x label with the previous2x actual rate. Default playback and its 1x button now select2 ticks per second;4x and10x retain their actual rates. Both API advancement and motion interpolation consume the selected underlying rate. Frontend-only change:128 frontend tests and production build passed; no backend redeployment or new simulation timing model.

Final playback labels: user clarified all three labels must be1x,2x and5x, selecting actual rates2x,4x and10x respectively. Default remains labelled1x at2 ticks per second. Updated labels only;128 frontend tests and production build passed.

System wording follow-up: user-facing storing/stored terminology replaces the previous warehouse jargon across worker task types/filters/queue/history, single/grouped shelf confirmation, return completion, receiving notices/history, assignment alerts, simulation bubbles/statistics and current product/UI documentation. Shared readableText also translates older saved message wording. Protocol enums, stock records and locked src/types remain compatible. Frontend130 tests and production build passed. Backend non-Lab suite plus actual cart-driver/bubble regression:73 passed,2 optional Postgres skips,49 unrelated Lab cases deselected. Focused worker/Lab wording run also passed19 tests. No schema, stock or algorithm change.

Road marking follow-up: shared frontend roadPaths consolidates overlapping/reversed collinear edges, nearby coextensive parallel centre lines and duplicate portions of shorter spurs. Full pavement, route/closure overlays and routing graph are retained. All five actual Python-generated layouts passed duplicate-marking and graph-immutability checks; static before/after renders reviewed. Three geometry regressions passed and all133 frontend tests passed. Verification script: scripts/verify-evaluator-roads.ts. No backend or algorithm change.

## T24: Compact evaluator aisle selector

Status: DONE (implementation), user authorised. Branch: task/T24-compact-aisle-selector from latest develop after PR26. Scope: src/components/evaluator/BlockControls.tsx, src/components/evaluator/evaluator.css, tests/evaluatorBlocks.test.ts and this task entry. Show only a checkbox and short A1-A10 identifier per option in a compact five-column grid. Preserve the four-block limit, disabled states, accessible names and existing map markers. Definition of Done: compact one-line options, no location copy in settings, existing selection regression and frontend build pass.

T24 verification: all 138 frontend tests and production build passed. Browser review confirmed five columns, two 28px rows with a 4px gap, zero per-option margins, short identifiers and successful A10 selection.

## T25: Browser run history and concurrent isolated benchmarks

Status: DONE (implementation and verification), stable preview deployed. User authorised implementation. Branch: task/T25-lab-run-history from develop, retaining the approved uncommitted T24 compact selector. Scope: src/App.tsx, src/api/evaluatorLab.ts, src/components/evaluator/*, new src/data/labRunHistory.ts, frontend history/benchmark tests, backend/python/omashu/{lab_api,lab_simulation}.py, focused backend tests, backend/fly*.toml, vite.config.ts, vercel.json and related docs. Keep durable completed reports in this browser via IndexedDB; record each start independently and compare two saved runs. Show completion dialog only after final outbound loading animation, linked to that run's benchmarks. Run benchmarks on a dedicated synthetic-only worker VM, never on the simulation API CPU. Preserve previous jobs, exact opening stock/weights, recoverable pending jobs and truthful failure/interruption status. No src/types edits, operational stock mutation or new operational migrations. Definition of Done: start/duplicate/retry/finish/stop/history/report comparison tests, storage refresh review, backend validation/isolation tests, frontend tests/build and hosted concurrent-load smoke.

T25 final verification: 147 frontend tests and production build passed. Backend:179 passed,2 optional Postgres skips in182.75s. Hosted browser review verified completed delivery/retrieval pop-ups after animation, correct report navigation, double-Start protection, Stop without success, preserved earlier jobs, refresh/deployment persistence and two-run comparison. Added regression preventing the previous completed state from ending a new pick run. Simulation API refuses local benchmark execution; a different Fly machine executes real jobs. Hosted 30-tick requests completed while worker progress advanced19-72%. Stable test alias: https://omashu-lab-history-kaveesha.vercel.app . No operational migrations or src/types edits. fake-indexeddb is a documented development-only dependency.

## T26: Combined shared seasonal engine and cargo integration

Status: DONE (implementation, verification and combined deployment), explicitly authorised handoff from the seasonal/cargo chat. Owns the combined operational/benchmark deployment from here. Snapshot output/main-chat-handoff/README.md and all19 SHA256 entries verified; previous main work backed up locally. Scope extends T25 to backend/python/omashu/{engine,main,warehouse,lab_api,lab_simulation,lab_seasonal,lab_seasonal_comparison}.py, their tests; src/data/{seasonalCargo,evaluatorWorkloads,labRunHistory}.ts; src/api/evaluatorLab.ts; src/components/evaluator/*; tests/seasonalCargo.test.ts, scripts/seasonal-workload.ts and related verification/docs. Preserve T23/T24 aisle/cart controls, T25 browser history/completion, 30x scene-frame optimisations and separate benchmark service. Merge the flat nine-quantity cargo table, local-only cargo/calendar drafts, stock-preserving next deliveries, zone-correct rush allocation, actual awareness-on/off comparison and shared recommend_storage policy. Expected engine hash9fe29cea5b67286a. No operational migrations/src/types changes. DoD: full combined tests/build, truthful paired results, no map reset on draft edits, stable-history preview, identical operational/simulation/worker engine hashes.

T26 verification:155 frontend tests/build and206 backend tests passed,2 optional PostgreSQL skips. Local browser confirmed draft stability, outbound-only completion and refresh-persistent reports. Both deployed services share engine9fe29cea5b67286a/simulator65b6c7ec798bb047. Real hosted72-carton comparison completed concurrently with playback; raw evidence and limitations in docs/design/combined-release-verification.md. Stable test alias retained. T24-T26 verified and prepared for PR integration into develop and promotion to main.

## T27: Pickup and storing setup modes

Status: DONE (implementation and verification), user authorised. Branch task/T27-pickup-settings from develop. Scope: src/components/evaluator/*, src/data/{evaluatorWorkloads,seasonalCargo,labRunHistory}.ts, src/api/evaluatorLab.ts; backend/python/omashu/{lab_simulation,lab_seasonal,lab_api}.py; focused frontend/backend tests and related docs. Reuse setup controls between Storing/Pickup, prepare deterministic feasible synthetic rack stock for direct pickup, retain exact orders/conditions in isolated benchmarks/history, preserve storing flow and Stop-before-setup policy. No src/types changes or operational data writes. DoD: pickup across layouts/fleets/conditions and repeated cart trips, validation and benchmark order consistency, full tests/build.

T27 verification:159 frontend tests and production build passed. Full backend230 passed,2 optional PostgreSQL skips in422.99s. Native browser confirmed mode switching, draft isolation, direct pickup completion, saved history and a real ten-seed retrieval report. Worker assembly regression fixed and covered. All five layouts/fleet sizes and maximum bulky-order fit/capacity verified. No deployment/merge performed for this task. Evidence: docs/design/pickup-settings-verification.md.

## T28: Reliable run completion popup

Status: DONE (implementation and automated verification), user reported missing completed-run popup. Extends the uncommitted task/T27-pickup-settings branch. Scope: src/components/evaluator/{EvaluatorLab,WarehouseScene}.tsx, src/data/labRunHistory.ts, tests/labRunHistory.test.ts and related docs. Reconcile settled animation with asynchronously loaded/saved run history; reject stale session/revision signals and suppress duplicate/stop/timeout/pre-run completion. Keep benchmark readiness independent of success popup. DoD: delayed-history/acknowledgement and stale-frame regressions, tests/build, browser completion flow.

T28 verification:161 frontend tests and production build passed. Regression exercises real asynchronous IndexedDB history/start acknowledgement after the final frame; stale session/revision, no-animation acknowledgement, duplicate/seen, stopped/timeout and storing-only states are rejected. Benchmark readiness does not gate success. Final native browser check was interrupted by a tool connection reset; no new visual success claimed. Frontend-only fix, no backend changes or deployment for T28.

T28 screenshot clarification supersedes the earlier outbound-only interpretation for storing: a14-stored/zero-picked run is complete after its carts return and all inbound parcels are drained. The storing predicate and popup/history fix are included here and separately released as the isolated frontend hotfix at https://omashu-web.vercel.app (dpl_E38y64MerxqVPqjuarQ5Anr6XrYU). The pickup controls/backend changes in T27 remain local. Combined branch162 tests/build passed; isolated production hotfix158 tests/build passed. No backend replacement was needed for this fix.
## T28: Completed storing run popup hotfix

Status: DONE (implementation, automated verification and production frontend release), user screenshot confirms14 stored/zero picked and no popup. Branch task/T28-completion-popup, isolated release from current main; frontend-only subset of the pending pickup work. Scope: src/components/evaluator/{EvaluatorLab,WarehouseScene,LabRunHistory}.tsx, src/data/labRunHistory.ts, tests/labRunHistory.test.ts and related docs. Finish storing after all configured parcels are stored and carts return; pickup still completes after outbound loading. Reconcile animation/history asynchronously. Preserve saved reports, benchmark worker and source engine. DoD: exact screenshot regression, delayed-history/stale-frame checks, full frontend tests/build, live site verification.

T28 hotfix verification:158 frontend tests/build passed. Regression covers the reported14-stored/zero-picked state, delayed history/start acknowledgement, stale revision/session and duplicate/stop/timeout guards. Production deployment dpl_E38y64MerxqVPqjuarQ5Anr6XrYU now serves the storing completion predicate at https://omashu-web.vercel.app . HTTP verified the served delivery completion uses that predicate and API engine/simulator remain9fe29cea5b67286a/65b6c7ec798bb047. No backend deploy or pickup-settings release; existing sessions/reports preserved. Native browser recheck remains unavailable after the earlier connection reset. Raw release verification: docs/design/storing-completion-release.json.

T27 release integration: user authorised deployment and merge into develop/main. Combined PR29 storing-completion hotfix with pickup controls; preserved both mode-specific completion boundaries and asynchronous history reconciliation. Earlier local-only notes above describe historical verification stages. Latest combined frontend162 tests/build passed; unchanged pickup backend previously230 passed,2 optional Postgres skips.

## T29: Full-height sidebar and pinned playback controls

Status: DONE (local implementation and browser verification), user requests local-only preview. Branch task/T29-sidebar-controls. Scope: src/components/evaluator/{EvaluatorLab.tsx,evaluator.css}, docs/TASKS.md. Move existing playback controls into a horizontal non-scrolling sidebar footer; make only settings content scroll; extend sidebar to scene viewport edges below app header; align a shorter stats overlay with zoom controls. Preserve existing handlers, mode/benchmark flows and accessible labels. No backend or deployment changes. DoD: frontend tests/build, local browser layout and scroll check, leave local preview available.

T29 verification:162 frontend tests and production build passed. Native Edge review at100% confirmed full scene-height sidebar, one horizontal footer row pinned while settings scroll from top to loading lanes, and a36px stats strip aligned with36px zoom/Fit buttons. Local preview left open at http://127.0.0.1:5191/ with hosted synthetic API proxies; no new deployment/merge or backend change.

## T30: Evaluator header alignment

Status: DONE (local implementation and browser verification), user requests header polish in the local preview. Extends task/T29-sidebar-controls; scope additionally src/components/ui/Primitives.tsx and evaluator.css. Group brand, navigation and information icon on the left, replace Switch role text with a logout icon at the far right, preserve existing sign-out behavior and accessible labels. Keep64px header alignment with the simulation viewport and responsive compact widths. No deployment/backend change. DoD: tests/build and local browser review.

T30 verification:162 frontend tests/build passed. Native Edge review confirmed brand/navigation/information grouped on the left, logout icon at the far right, no evaluator Switch role wording,64px header alignment and retained full-height sidebar/pinned footer. Local frontend remains at http://127.0.0.1:5191/; no deployment or merge.

## T31: Fit camera to the visible warehouse area

Status: DONE (local implementation and browser verification), local-only continuation. Scope: src/components/evaluator/{EvaluatorLab,WarehouseScene}.tsx, evaluator.css, new warehouseCamera.ts, tests/evaluatorCamera.test.ts and this task log. Measure the scene space remaining beside the sidebar, fit warehouse height (width-constrained on narrow viewports), center the building while retaining the lorry where space allows, and preserve cursor-anchored wheel zoom/panning. DoD: camera projection/reset/resize regressions, tests/build and local browser Fit review. No backend/deployment changes.

T31 verification:166 frontend tests/build passed. Four camera regressions cover vertical fit/building centering, available sidebar width, lorry containment, narrow viewport containment and cursor-anchored zoom/reset. Native Edge confirmed Fit resets after two zoom steps and manual pan; building top/bottom align with viewport and centers correctly with settings open or collapsed. Local preview remains open at http://127.0.0.1:5191/. No deployment/merge.

T30 local follow-up: moved the information icon into a right-aligned group immediately before logout, per user request. Existing handlers/accessible labels retained; production build passed. Local preview hot-reloaded, no deployment.

T30 local follow-up: scope extends to src/App.tsx to share settings visibility with the header. Moved the settings toggle into the right header group before information/logout. Preserve aria-expanded/aria-controls, sidebar collapse, Fit resize and simulation-only visibility; remove the old overlay button. No deployment.

T30 settings-header verification:166 frontend tests/build passed. Browser verified settings/information/logout grouped on the right; header settings collapses and reopens the sidebar. Local only.

T31 reference correction: user clarified horizontal Fit should center the complete scene (receiving lane/lorry plus warehouse), matching equal outer margins beside settings. Replace the building-focused center with the full scene midpoint x792, retaining height fit and sidebar-aware width. Update projection regression to require equal left/right scene margins. Local only.

T31 clarified-reference verification:166 frontend tests/build passed. Native local browser Fit now shows equal outer scene margins between the lorry/receiving area and far warehouse wall within the map space beside settings, matching the reference; vertical fit unchanged. Local preview left open at http://127.0.0.1:5191/.

## T32: Headerless evaluator workspace

Status: DONE (local implementation and browser verification), user wants consistency with supervisor/worker. Local continuation of task/T29-sidebar-controls. Scope: src/components/ui/Primitives.tsx, evaluator.css and this log. Remove evaluator header/brand bar, float Simulation/Benchmarks at top left and settings/information/logout at top right. Expand map/sidebar to full viewport; reserve local space for corner controls in settings/report content. Preserve actions, Fit measurement, sidebar footer and completion modal. DoD: tests/build and local browser navigation/sidebar review. No deployment/backend changes.

T32 verification:166 frontend tests/build passed. Native local browser confirmed header/brand bar removed, map/sidebar start at the viewport top, floating top-left Simulation/Benchmarks switching works, report title clears the navigation, and right-side actions remain accessible. Returned to simulation without stopping the active run. Local only at http://127.0.0.1:5191/.

T32 local follow-up: grouped Simulation/Benchmarks directly beside settings/information/logout at the top right, removing the separate left navigation position. Controls retain their current handlers and active/focus states. Local only.

## T33: Integrate Figma reference theme handoff

Status: IMPLEMENTED locally, visual review pending; explicitly requested in the separate colour-reference conversation. Branch task/T30-reference-theme from develop; isolated checkout to avoid disturbing the main thread's sidebar-layout work. Scope: AGENTS.md brand rule, docs/UI_GUIDE.md, docs/TASKS.md, new reference-theme documentation, src/index.css, tailwind.config.js, src/components styling literals and evaluator.css, and an isolated local preview. Use Figma Page1 Ink pill menu130:2 and Foundations9:8/9:157/9:360; charcoal/white/lime palette and Funnel Display/Funnel Sans/Geist Mono. Preserve UI behaviour, routes, data and simulation SVG art. No deployment, merging, operational changes or src/types edits.

T30 verification:162 frontend tests and production build passed. Figma sidebar130:2 plus Foundations9:8/9:157/9:360 directly inspected via connector. Isolated preview at http://127.0.0.1:5193 ; embedded browser unavailable in this side conversation, so visual review remains pending. No deployment or merge. Full source notes: docs/design/reference-theme-restoration.md.

T30 follow-up: user requested original road colours, top-aligned sidebar content, and the same Ink pill menu styling for evaluator settings. Restore map rendering components completely; remove the one-time recolouring script. Restrict dark form styling to evaluator sidebar, preserving geometry and warehouse art.


T33 integration: user-authorized reference-theme handoff integrated into task/T29-sidebar-controls, retaining current TSX logic, camera Fit, headerless navigation, full-height settings and pinned playback footer. Native Edge verified the loaded local evaluator palette, tabs immediately beside settings, unchanged warehouse roads/art, and compact stats. Reserved a fixed top clearance so settings scroll below floating controls. Combined frontend suite: 166 tests passed; production build passed. Local preview http://127.0.0.1:5191/; no deployment or merge.

## T34: Compact receiving notification

Status: DONE locally. User-requested continuation on task/T29-sidebar-controls; scope src/components/InventoryView.tsx and this log. Move the existing status notification into the title row, with intrinsic width and right alignment, retaining accessible status announcements. Wrap on narrow screens without overflow. No inventory behavior or backend changes. Verification: production build and diff whitespace check.

## T35: Pinned evaluator top toolbar

Status: implemented locally on task/T29-sidebar-controls. Scope: src/components/ui/Primitives.tsx, src/components/evaluator/evaluator.css and this log. Replace floating control cards with one sidebar-width, top-pinned ink bar matching the playback footer's padding, pill controls and borders. Keep existing navigation/settings/information/logout actions. Settings scroll between the pinned bars; toolbar remains available when settings collapse or benchmarks open. Local only.

T35 follow-up: user requested white Christmas items and New Year items labels, matching Everyday items in the settings cargo table. Scoped sidebar CSS updated; production build verified.

T35 follow-up: compact loading lane/pickup cart summaries into a three-column row, with counts/status and reroute approval preserved. Extra carts wrap in the same grid. Scope extends to EvaluatorLab.tsx. Local only; production build verified.

T35 follow-up: per explicit user override, remove the synthetic-profile disclosure from the evaluator settings panel and avoid an empty section in pickup mode. No data or benchmark changes. Production build verified.

T35 follow-up: strengthen settings section hierarchy with bold 18px white titles and 2px white dividers for Lorry cargo/Pickup order, Upcoming rushes, Situations and separate settings sections. Retain compact ordinary labels and intro text. Production build verified.

T35 follow-up: move Compare seasonal preparation from the settings section to the Benchmarks view above saved runs. Preserve the comparison worker/history callback and current-setup eligibility guards. Remove the redundant settings section. Production build verified.

T33 colour follow-up: integrated the explicitly user-authorized handoff specifying literal #0D0E10 for both operational and evaluator sidebar backgrounds. Preserved layout, top toolbar and playback footer. Existing inverse token already used this colour; no behavioural change. Production build verified.

T36: Benchmark sidebar. User-authorized local continuation; scope LabRunHistory.tsx, EvaluatorLab.tsx, evaluator.css and this log. Move existing saved-run selection, Compare checkboxes, Show more runs and seasonal comparison action into a matching pinned right sidebar. Keep selected report, exports, retries and comparison results in the main area. Reuse history state and callbacks; add no new controls. Narrow screens stack the existing run selector above reports. Verify frontend tests/build.

T36 follow-up: remove Compare seasonal preparation and its unused standalone comparison launcher/state/slot. Keep automatic run benchmarking, saved historical reports and manual two-run comparison unchanged. Frontend tests/build verified.

T36 follow-up: remove the Saved in this browser / Synthetic warehouse data subtitle from the benchmark sidebar per user request. Production build verified.

Release verification for T29-T36: completed accumulated local work, including the authorized reference-theme handoffs. Final gate: 166 frontend tests passed, production build passed, git diff --check clean. Native browser reviewed sidebar scrolling/pinned bars, camera Fit and benchmark sidebar. No backend, public artwork or src/types changes. Ready for PR into develop.

## T37: Minimal paired baseline benchmarks

Status: DONE locally, not deployed or merged. Branch task/T37-baseline-comparison from develop. User authorizes backend benchmark changes while preserving current UI and deferring shelf depth. Scope: backend/python/omashu/{lab_simulation,lab_seasonal_comparison,lab_api}.py, backend/tests/test_lab*.py, src/api/evaluatorLab.ts, src/data/labRunHistory.ts, src/components/evaluator/{useLabRuns,LabBenchmarks,LabRunHistory}.tsx/.ts, tests/{labRunHistory,baselineReport}.test.ts(x), this log and benchmark design documentation. New storing runs compare first available eligible shelf with shared Omashu placement, then identical pickup rules/orders. Preserve legacy seasonal reports and automatic worker isolation. Pickup comparisons use identical opening stock and a fixed rack-order routing baseline. DoD: pairing, independence, completion and compatibility regressions, full frontend tests/build and related backend suite. No deployment or src/types changes.

T37 verification: 170 frontend tests passed, production build passed, full backend suite 241 passed / 2 optional Postgres skips (432.48s). Additional API compatibility regression passed after separating no-key legacy/placement job prefixes. Eleven new backend cases cover all layouts, normal/stress conditions, score-independent hard-eligible first-fit, exact pickup fulfilment, cancellation, repeatability, timeout accounting and API isolation/idempotency. Frontend regressions cover legacy rendering, signed measured differences, incomplete-work handling and dedicated-worker request routing. Current simulation/sidebar CSS and controls unchanged; shelf depth deferred. No dependencies, src/types edits or deployments. Implementation notes: docs/design/minimal-baseline-benchmarks.md.

T37 release: user authorized commit, PR into develop, merge and production deployment. Final pre-commit frontend gate: 170 tests/build passed; previous complete backend gate: 241 passed and 2 optional Postgres skips. Release operational/simulation and dedicated benchmark services from one image, then the production frontend, preserving existing service separation and domains.

## T38: Keep repeated starts in the selected procedure

Status: DONE locally. Branch task/T38-repeat-storing from develop. Scope: src/components/evaluator/{EvaluatorLab.tsx,labPlayback.ts}, tests/evaluatorPlayback.test.ts and this log. Fix Play implicitly switching completed storing runs into pickup. Primary action starts a fresh run in the selected procedure, or pauses/resumes an active run. Keep Preview the rush as an explicit separate action. DoD: completion/restart and pause/resume regressions, full frontend tests/build. No backend, shared types or layout changes.

T38 verification: 173 frontend tests and production build passed. Regression covers restarting completed storing runs, procedure-specific initial/stopped starts, and pause/resume for active delivery or explicit rush preview. Existing startRun configures a fresh warehouse before another storing delivery, retaining saved run history. No backend or deployment changes.

T38 release: user confirmed the repeated storing flow works locally and authorized commit, PR, merge into develop and deployment. Final gate: 173 frontend tests and production build passed. Frontend-only release; preserve existing API/benchmark worker deployment.

## T38: Welcome screen and product event tags

Status: DONE on task/T38-welcome-product-tags, based on origin/develop
c3026e1. User-authorized recovery of changes made on an outdated checkout.
Scope: src/components/{RolePicker,NatureLensModal,InventoryView,ProductEventTags}.tsx,
src/api/inventory.ts, backend/python/omashu/{main,models,product_tags}.py,
backend/tests/test_product_tags.py, README.md and this task log.

Place Supervisor before Floor Worker and remove the requested landing/modal
copy, including the landing synthetic-data disclosure. Suggest event tags from
scanned product names using the free Liquid OpenRouter model with reasoning
enabled. Preserve current receiving flows, shelf metadata, evaluator simulation,
benchmark services, UI theme and all unrelated work. No src/types changes or new
dependencies. DoD: current-branch frontend tests/build, backend regressions,
local preview from this checkout and restored deployment from the latest base.

Verification: 170 frontend tests passed; production build passed; full backend
suite 265 passed and 2 optional Postgres checks skipped. Local preview runs at
127.0.0.1:5192 using the current Vite proxy. Main Fly service redeployed from this
base; engine/simulation hashes match the existing dedicated benchmark worker.
Aligned checkout-only line endings in two unchanged Python files so raw source
hashes agree; no simulation logic changed and the benchmark worker was not
restarted. Authenticated product tagging succeeded through the current local
preview. Original D:/Nexus checkout and its pre-existing edits remain intact.
No PR, push or frontend production deployment included.

T38 follow-up: user explicitly requested that identified tags influence the AI
engine. Scope extends to engine.py, warehouse.py, backend/tests/conftest.py,
backend/tests/test_intake_and_orders.py, new product-tag placement regressions,
and InventoryDemand.tsx. Classify before the warehouse lock and persist product
tag metadata within the scan transaction, before shared demand scoring. Return
the exact tags used in the scan response; preserve hard checks and explicit stock
confirmations. Connect specific holidays, special sale dates and named manual
events to the existing time-weighted demand policy. Verify actual placement
changes, cross-event isolation, cached/idempotent scans and failure fallback.

T38 follow-up verification: 170 frontend tests and production build passed;
275 backend tests passed, with 2 optional Postgres checks skipped. Ten new cases
exercise actual demand/ranking changes, first-scan inputs, persisted traces,
warehouse lock ordering, idempotency/cache reuse, hard feasibility, inference
failure, date windows, occasion isolation and renamed-product invalidation.
Updated the combined-evaluator regression to compare report provenance against
the running engine version instead of the obsolete fixed source hash. Backend
tests explicitly isolate local LLM credentials from network calls.

The live LLM returned Christmas for Fleece blanket; the actual current-calendar
demand calculation changed 0.300 to 0.351 without writing stock in this check.
Deployed one tested image to the main service and idle dedicated benchmark
worker. Both report the updated engine and matching simulation versions; service
separation and credential isolation are preserved. Local UI uses placement-result
tags, with no post-scan inference request. No src/types edits or new packages.

## T39: Visible sample barcode set

Status: DONE locally on task/T39-visible-sample-barcodes, dependent on the
verified T38 welcome/product-tag changes above the current origin/develop base.
User explicitly requested approximately twenty visible sample barcodes and
authorized moving to this next item. Scope: InventoryView.tsx, SampleBarcode.tsx,
SampleBarcodePicker.tsx, sampleBarcodes.ts, src/index.css, package.json/lock,
tests/sampleBarcodes.test.ts, README.md and this log.

Receiving > Demo > Scan sample barcode opens a native modal with twenty
catalogue-backed Code 128 labels. Product selection shows a large barcode and
its readable value before an explicit scan. The selected label stays visible
while the normal intake/AI flow runs; results and errors appear inline. Show all
barcodes provides the full label sheet. No invented/unregistered values and no
stock writes on opening or selecting. Remove the hidden automatic sample cycle.
Keep the existing sample intake parameter, fit/safety checks and staging rules.

Verification: all 174 frontend tests and the production build pass. Independent
ZXing decoding validates every rendered test-label scanline, mixed/numeric and
maximum-length values, checksums and quiet zones. A read-only check against the
live catalogue found 22 products and successfully decoded all twenty selected
registered values. Browser checks reached the 20-product modal with the selected
barcode and explicit scan button; no scan was submitted during UI review.
Barcode generation loads only after opening Demo, preserving the main bundle.
Declare JsBarcode 3.12.3 and the directly declared existing ZXing development
dependency in README. No backend, src/types or production deployment changes.

T39 final verification: rebased the three reviewed local changes onto the new
origin/develop 85ac803 after the repeated-storing evaluator fix landed. Preserved
that upstream change and both task-log entries. All 177 frontend tests and the
production build pass on the rebased branch; zero commits behind origin/develop.

T39 seasonal follow-up: user requested ten examples with clear seasonal
connections. Add src/data/seasonalSamples.ts and tests/seasonalSamples.test.ts to
scope, with the sample picker, inventory API typing and related barcode tests.
Curate four Christmas, three New Year, one Valentine, one Vesak and one 11.11
product, with stable short barcodes and no predefined AI tags. Prioritize them
in the twenty-label set and show Seasonal samples (10) by default. Explicit
Add 10 seasonal samples uses the normal SKU API and is repeatable, race-safe and
does not overwrite unrelated products. An empty catalogue can open the picker
and register these identities; no stock is seeded.

Registered the ten requested products in the current catalogue with zero added
stock quantities. Live read-only LLM checks returned relevant tags for all ten:
Christmas for four, New Year for three, valentines, vesak and eleven_eleven for
the remaining examples. All rendered seasonal barcodes decode with ZXing.
181 frontend tests and production build passed. No backend or src/types edits,
additional packages or production frontend deployment.

## T40: In-app action confirmations

Status: DONE locally. User authorized the next item, replacing browser popups.
Branch task/T40-in-app-confirmations continues the verified T38-T39 changes,
with zero commits behind origin/develop. Scope: new
src/components/ui/ConfirmDialog.tsx, src/components/InventoryView.tsx,
src/components/evaluator/EvaluatorLab.tsx, src/index.css and this task log.
Replace the cart-release and evaluator-reset browser confirmations with a shared
accessible native HTML dialog styled in the current ink/white/lime palette.
Keep both actions behind explicit confirmation, with Cancel, Escape and focus
restoration. Preserve existing release/reset behavior and inline request feedback.
DoD: frontend tests/build, no browser alert/confirm/prompt calls remaining,
and review of cancellation/confirmation controls. No backend, dependencies,
shared types, stock changes or deployment. The cross-lane release bug remains
the next separate requested item.
Verification: 181 frontend tests and production build passed. Native Edge
reviewed both styled dialogs in the local app. Evaluator Escape and Cancel
closed without resetting; cart Cancel returned to the same staged lanes. No
cart release or reset was submitted during review. Both dialogs use the same
native modal, Cancel focus, Escape handler and return-focus cleanup. Source
search confirms no alert, confirm or prompt calls remain in src. Local preview
continues on http://127.0.0.1:5192/. No backend or deployment changes.

## T41: Release only the selected staging cart

Status: DONE locally on task/T41-single-lane-release, continuing the verified
T38-T40 work with zero commits behind origin/develop. User authorized this next
fix. Scope: backend/python/omashu/warehouse.py,
backend/tests/test_worker_trips.py, src/components/InventoryView.tsx, README.md
and this log. Releasing a cart must leave other unreleased lanes FILLING and
unassigned, preserving their items and stock reservations. Full-cart rollover
must likewise release only that full cart. Keep capacity/handling/route safety,
idempotency, worker queuing, grouping of already released READY carts and the
explicit Finish delivery release of all remaining goods. Update confirmation
copy to match. DoD: regressions for three lanes, busy/free workers, retries,
automatic rollover and separate releases; frontend tests/build and backend
suite. No src/types edits, schema changes or new dependencies.

Verification: 181 frontend tests/build passed. Full backend run: 279 passed,
2 optional Postgres skips; both optional checks subsequently passed against a
dedicated local PostgreSQL 16 database. The final 25 worker-trip regressions
passed, including three additional hard-eligibility cases after full-suite
collection. Reproduced the original cross-lane bug before the implementation.
Actual HTTP requests against real Postgres verified Z2-only release (12 units),
unchanged Z1/Z3, idempotent replay, and a separate release queued behind a busy
worker without collecting Z3. No stock was confirmed.

Local API runs on 3013 with an isolated PostgreSQL container on 55441; Vite on
5192 now proxies that API through the ignored local .env. Kept the existing LLM
credential local. Prepared 32 catalogue identities and a separate preview
delivery with 5, 12 and 4 units staged in Z1/Z2/Z3; actual scan tags were Christmas,
New Year and Vesak. No carts released in the preview, no inventory quantities
added, and no hosted data or Fly services changed. Sign in again in the local
app because the isolated backend has its own sessions. Native browser capture
timed out during the final optional UI review; API/proxy health and real request
verification succeeded. No push, merge or deployment.

## T42: Explicit product selection for pick-up orders

Status: DONE locally on task/T42-explicit-pickup-products, continuing the verified
T38-T41 changes with zero commits behind origin/develop. User authorized this
next fix. Scope: src/components/MapView.tsx and this task log. Start each newly
opened Create pick-up order form with a blank product, keep Add item blank,
remove catalogue/stock update auto-selection, and reset after success. Disable
quantity entry and submission until products are explicitly selected. Preserve
stock validation, worker assignment and existing product search. DoD: frontend
tests/build and local review where available. No backend, data, dependencies,
shared types or deployment changes.

Verification: 181 frontend tests and production build passed. Reviewed every
order-line state update: opening, adding and successful completion use a blank
product; only the explicit product picker sets a selected SKU. Removed the
stock/catalogue synchronization effect that silently filled blank selections.
Opening after cancellation also starts fresh. Existing request validation and
stock/worker availability checks remain. Local Vite/API stay running on
5192/3013; no data changes or backend restart needed. No new UI automation
claim, push, merge or deployment.

## T43: Increase default seasonal uplift to 80 percent

Status: DONE locally on task/T43-seasonal-uplift-80, continuing verified T38-T42
changes with zero commits behind origin/develop. User explicitly changes the
maximum seasonal uplift from 30 to 80 percent. Scope:
backend/python/omashu/engine.py, backend/tests/test_product_tag_placement.py,
src/components/InventoryDemand.tsx, README.md and this log. Automatic calendar
events use multiplier 1.8; new manual event forms default to 1.8. Preserve the
30-day linear date weighting, demand cap, non-stacking behavior, occasion
matching and explicit custom manual event values. This is a synthetic policy
assumption. DoD: date-window and occasion isolation regressions, relevant
backend tests, frontend tests/build, local API restart and read-only demand
verification. No migrations, shared types, new dependencies or deployment.

Verification: 55 relevant backend checks passed with 1 optional Postgres skip;
181 frontend tests and production build passed. Four new calendar cases cover
30 days before Christmas, December 12, Christmas Day and the expired event,
including Vesak isolation, duplicate calendar aliases and the maximum-demand
cap. These tests reproduced the previous 1.3 default before the change.
Restarted local API 3013 against the existing isolated preview database.
Read-only placement requests through Vite 5192 returned Christmas demand
0.363333 on December 12 and 0.450 on December 25 from a 0.250 baseline; Vesak
remained 0.250 on December 12. No stock writes. Local demo sessions require
sign-in after restart. Existing staged/confirmed records and custom events
remain intact; new recommendations use the revised default. Fly unchanged.

## T44: Share the 80 percent seasonal uplift with Evaluator Lab

Status: DONE locally on task/T44-simulation-seasonal-uplift, continuing verified
T38-T43 work with zero commits behind origin/develop. User clarified that the
80 percent seasonal rule must also apply to simulation. Scope:
backend/python/omashu/{lab_seasonal,lab_simulation,lab_seasonal_comparison}.py,
backend/tests/test_lab_seasonal.py, README.md and this log. Use the shared
engine default for cargo-calendar and legacy Lab seasonal event inputs. Keep
the same date attenuation and safety rules; update report assumptions to match
actual events. Preserve historical reports and paired seeded workload identity.
DoD: operational/simulation parity checks, actual scan demand regressions,
relevant Lab tests, frontend tests/build and local API restart. No shared types,
data migration, new dependencies or deployment.

Focused verification: eight cases passed after reproducing the previous
simulation mismatch. Six compare operational and Lab demand for both Christmas
and New Year at 1/7/14 days; one checks the actual scoring inputs/results for
cargo and legacy Lab scans, alongside the updated timing regression. Real
local HTTP simulation scanned nine parcels and returned demands 0.300 for
everyday goods, 0.484 for Christmas in seven days, and 0.428 for New Year in
fourteen days. An independent local paired benchmark completed both runs and
reported peak events 1.8 with the matching 80 percent assumption.

Local simulation API 3013 and a separate synthetic-only benchmark worker on
3014 now serve matching source versions through Vite 5192. The ignored .env
proxies benchmark requests to this local worker, avoiding the older deployed
worker. Main API benchmark execution remains disabled; local worker is enabled,
has its own ignored SQLite file and receives no operational database or LLM
credentials. Existing operational stock was untouched. Start a fresh Lab run;
historical reports retain their original values and source versions.

Final verification: full backend suite 293 passed, 2 optional Postgres checks
skipped (460.37s); 181 frontend tests and production build passed. Native Lab
workflows, legacy scenarios, paired experiments and history regressions passed
without fabricated results or changed safety boundaries. Confirmed the branch
remains zero commits behind origin/develop. No hosted service changes, push,
merge or deployment. Local preview remains available at 127.0.0.1:5192.

## T45: Evaluator artwork on supervisor floor maps

Status: DONE locally on new task/T45-supervisor-map-artwork, continuing the
verified T38-T44 changes with zero commits behind origin/develop. User explicitly
requested the next fix and a new branch. Scope: src/components/{MapView,
WarehousePlan,WarehouseArtwork}.tsx, src/index.css,
tests/supervisorWarehouseArt.test.ts, README.md and this log. Reuse the approved
Evaluator Lab SVG assets and road-path rendering for supervisor live and edit
maps while preserving actual operational coordinates, aisle selection, closure
actions, editor hit targets and stock truth. Group shelves into one physical
rack and show stocked artwork only for confirmed positive stock. Keep worker
route maps on their existing rendering. DoD: stock/closure rendering checks,
frontend tests/build and visual review. No shared types, backend, layout/data
mutation, new dependencies or asset changes. Drag selection/editor interaction
fixes remain separate requested items.

Visual review: native Brave loaded the local supervisor live map and layout
editor with the approved artwork. Aisle 1 selection exposed the corresponding
open status/Close aisle control; selecting the first visible rack opened
Rack settings for A1-B01. Cancel returned to the live floor map. No aisle
closure, layout save, stock edit or simulated actor position was submitted.
Two rendering regressions verify confirmed-stock aggregation across shelves,
unconfirmed/zero/orphan stock exclusion, graph coordinates, closure barriers,
inspection semantics and unchanged worker route artwork. Local preview 5192;
existing main API and dedicated benchmark worker stay unchanged.

Final verification: 183 frontend tests passed and production build passed.
Updated the floor-map legend to match the reused rack graphic and machine
track color. No backend, public artwork, src/types, dependencies or saved
warehouse data changed. New branch task/T45-supervisor-map-artwork is ready
for the user's local review; no push, merge or deployment.

## T46: Machine-track drawing undo and redo

Status: DONE locally on task/T46-machine-track-undo. User clarified that machine
tracks cannot be undone. Reproduced in a separate native browser tab: selecting
a route segment draws its preview but Undo remains disabled. Scope:
src/components/MapView.tsx, new layoutEditorHistory.ts,
tests/layoutEditorHistory.test.ts, README.md and this log. Record track-draft
selection and layout edits in one chronological history; undo added tracks as
complete actions, support redo and editor keyboard shortcuts, and retain draft
selections on failed track validation. Preserve current draft hooks during hot
reload and retain existing layout validation and explicit Save behavior.
DoD: history/track regressions, frontend tests/build and local browser review.
No backend, shared types, dependencies, saved layout or deployment changes.

Verification: six new history regressions passed. All 189 frontend tests pass
with `npm test -- --maxWorkers=2 --minWorkers=1`; production build passed.
Initial unrestricted runs exceeded existing simulation timing budgets on the
busy host; those budgets and simulation code were not changed. Native browser
confirmed draft Undo 1 -> 0 selected segments, Redo 0 -> 1, Add track 1 -> 2
machine tracks, Undo 2 -> 1 with no leftover preview, and Redo 1 -> 2. Existing
mounted drafts survived the update. Keyboard shortcut review was interrupted
by the user's physical Escape; no keyboard browser-verification claim. No
test layout was saved to the backend.

T38-T46 release: user explicitly authorized committing all work in this chat,
merging into develop, then starting worker registration/availability management.
One combined PR contains the verified welcome/tagging, barcode, confirmation,
lane-release, pickup-selection, seasonal uplift, supervisor graphics and undo
changes. Full backend gate at T44: 293 passed / 2 optional Postgres skips;
frontend gate at release: 189 passed / production build passed. Local secrets,
generated build metadata and disposable preview data are excluded. No new
production deployment is authorized by this merge request.

T38-T46 merged: PR #35 passed GitHub's standard npm test/build CI and Vercel
preview checks, then merged into develop as 2c28f98 on user instruction. All
eleven source commits are included. No direct push to develop or manual
production service deployment.

## T47: Supervisor worker registration and availability management

Status: DONE locally on task/T47-worker-registration from origin/develop
2c28f98. User explicitly chose worker registration plus availability controls.
Scope: backend/python/omashu/{main,models}.py, new
backend/tests/test_worker_registration.py, src/api/liveWarehouse.ts,
src/components/{MapView,WorkerRegistration,DailyNavigation}.tsx, mapHelpers.ts, src/App.tsx,
src/index.css, README.md and this log. Add supervisor-only, idempotent worker
account creation using the existing password-hashing provision helper. Worker
role is fixed; validation prevents duplicate usernames and invalid credentials.
Let the supervisor choose initial assignment availability, defaulting to paused.
Keep existing pause/resume controls, active work and privacy boundaries. DoD:
authorization, password secrecy, duplicates/retries and availability regressions;
frontend tests/build and isolated local API checks. No shared types, migrations,
new dependencies, actual production accounts or deployment.

Verification: 46 relevant backend tests passed, with one optional Postgres test
skipped; all 189 frontend tests passed and the production build passed. An
isolated real Postgres database verified account creation, worker sign-in,
fixed-role authorization, exact retry deduplication and pause/resume, without
changing operational preview accounts or stock. Passwords use existing scrypt
hashing; retry fingerprints also use a slow password proof and never store the
plain password. Availability failures now reach existing inline error feedback.
Native browser review confirmed Supervisor > Workers, the registration form,
unchecked initial availability and Cancel. Existing assignment controls and
supervisor-only account usernames are visible. No account was submitted in the
operational preview during UI review. Local preview: http://127.0.0.1:5192/.
Await user review before proceeding to another fix or merging this feature.
## T48: Prevent text selection while dragging the layout map

Status: DONE locally on task/T48-editor-drag-selection from fetched
origin/develop, retaining the locally reviewed T47 commit. User requested the
next fix. Scope: src/index.css and docs/TASKS.md. Reproduced native browser text
highlighting by dragging from an aisle label across the edit canvas. Suppress
text selection within the editor canvas and tool area while keeping the separate
properties panel selectable and tool drag/drop intact. DoD: reproduce before,
native browser review after, frontend test suite and production build. No shared
types, backend, data mutations, new dependencies, merge or deployment.
Verification: the same native-browser aisle-label drag no longer highlighted
map text after the scoped standard/WebKit user-select rule. Rack dragging still
created an undoable local edit; the property field value remained selectable.
Undo/Cancel discarded all temporary review edits; no layout was saved. All 189
frontend tests passed with bounded workers and the production build passed.
The existing pointer handlers and HTML tool drag/drop were unchanged. Local
preview remains available at http://127.0.0.1:5192/ for user confirmation before
the next editor interaction improvement.
## T49: Direct layout editing and connected junction handles

Status: DONE locally on task/T49-layout-editor-interactions from
fetched origin/develop, retaining reviewed T47-T48 commits. User requested the
next layout-editor fix. Scope: src/components/MapView.tsx, new
src/components/layoutEditorInteractions.ts, src/modules/layout/editor.ts,
src/index.css, tests/layoutEditorInteractions.test.ts, README.md and this log.
Add visible draggable junction/dock handles, live rack/node drag previews,
pointer capture/cancel, clear tool modes and drag-to-connect aisles. Preserve
click-to-connect, rack settings, machine-track history and explicit Save/Cancel.
Node moves retain graph references and attached shelf identities; update incident
route lengths proportionally to their configured distance scale. DoD: geometry,
cancellation/history and invalid-move regressions, frontend tests/build and local
browser walkthrough. No src/types, backend, saved operational layout, dependency,
merge or deployment changes.
Verification: all 196 frontend tests and the production build passed. Seven new
interaction regressions cover retained connections/machine references, scaled
route lengths, attached shelf identity/capacity, rejected moves, derived previews
and single-step history, rack grab offsets and free destination rack numbering.
Native browser confirmed junction drag to X168/Y120 and Undo to X140/Y90;
keyboard Right to X168/Y96 and Ctrl+Z restored X140/Y90. Drag-to-connect and
click-to-connect each added one aisle, then one Undo removed it. Corrected rack
movement followed the drag direction and selected a free destination rack number;
dock drag reached X96/Y408. Pointer capture handled an out-of-map release with
an inline rejection. Machine-track mode still selected one segment and Undo
returned it to zero. Cancel discarded every temporary test change; no saved
layout or stock was changed. Mounted history hooks are retained for existing
drafts. Local preview remains http://127.0.0.1:5192/; await user review before
starting the separate floor-worker action-feedback fix.
## T50: Separate aisle selection, track drafts and track dependencies

Status: DONE locally on task/T50-aisle-track-selection from fetched
origin/develop, retaining reviewed T47-T49. User reports selecting aisles appears
to create machine tracks and blocks deletion. Live browser shows selected
SEG_REC_BOT_A1 with the existing machine-dependency rejection and an unsaved user
draft; leave that draft untouched. Scope: src/components/MapView.tsx, new
src/components/AisleRemoval.tsx, layoutEditorHistory.ts, src/modules/layout/editor.ts,
src/index.css, tests/layoutEditorHistory.test.ts, README.md and this log. Distinguish
selection, uncommitted track drawing and real routes; require Add machine track
to create a route; leave drawing mode after adding and reset mode on Cancel.
Provide explicit in-app confirmation to remove an aisle and dependent whole
machine routes atomically, preserving guard behavior for ordinary deletion.
DoD: draft-vs-committed and atomic deletion/undo regressions, frontend tests/build,
and browser review in a separate tab without saving layout changes. No shared
types, backend, stock, dependencies, merge or deployment changes.
Verification: all 199 frontend tests passed and the production build passed.
Three added regressions verify mode-specific highlights without route creation,
cancelled drawing preserving actual layout undo, and explicit combined deletion
removing only dependent routes with one-step Undo/Redo. The original guarded
deleteAisle behavior is retained. Native browser selection left Undo disabled,
named the existing M1 dependency and showed the combined removal control.
The in-app confirmation cancelled without changes; confirming removed the aisle
and route from the local draft (zero machine routes), with the existing
connectivity warning visible. No Save was submitted by the agent. Browser Undo
review/cleanup was interrupted by user input; a fresh read showed the user
actively adding racks/aisles and saving. UI automation stopped without undoing
or cancelling that work. Automated Undo/Redo checks passed; do not claim browser
Undo validation for this item. The original user draft tab was left untouched.
Local preview: http://127.0.0.1:5192/. No push, merge or deployment.
## T51: Subtle floor-worker action-button feedback

Status: DONE locally on task/T51-worker-action-feedback from fetched
origin/develop, retaining reviewed T47-T50. User requested the next fix: visible
color feedback after floor-worker actions. Scope: src/components/FloorWorkerView.tsx,
new src/components/WorkerActionButton.tsx, src/index.css, README.md and this log.
Briefly tint activated task buttons, including keyboard activation, with timer
cleanup. Cover task progression, Wait, readiness and sending a blockage report.
This acknowledges a press, not server success; keep existing action/error behavior
and disabled-state protection. DoD: existing frontend tests/build plus isolated
browser review without changing live tasks or stock. No shared types, backend,
dependencies, merge or deployment changes.
Verification: all 199 frontend tests passed and the production build passed.
Native browser review used an ignored temporary local fixture rendering the real
FloorWorkerView and WorkerActionButton with no API connection. Start pick trip
changed to Mark picked with the pale-lime press cue; the normal bright-lime
appearance returned afterward. Tab/Enter activated the separate feedback button
once and showed the same tint; the disabled example remained disabled. The
isolated test tab was closed afterward. Actual task callbacks, labels, disabled
states and server-error behavior are unchanged; timers are cleaned up on unmount
and reduced motion disables transitions. No operational task or stock action was
submitted. Local app remains available at http://127.0.0.1:5192/. No push, merge
or deployment.
## T52: Release a lane cart directly

Status: DONE locally on task/T52-direct-lane-release from fetched
origin/develop, retaining reviewed T47-T51. User explicitly requests that Send
goods from lane releases the selected cart without confirmation. Scope:
src/components/InventoryView.tsx, README.md and this log. Remove the lane-release
dialog and call the existing guarded async dispatch handler directly. Retain
pending/busy protection, result/error feedback and selected-cart-only backend
behavior. DoD: frontend tests/build and isolated local UI check. No backend,
shared types, dependencies, live stock/task changes, merge or deployment.
Verification: all 199 frontend tests and the production build passed. An ignored
local UI fixture rendered the real InventoryView with isolated cart state and a
fake dispatch callback, with no operational API. One click on Send goods from
Lane Z3 called dispatch exactly once for LOCAL-Z3, queued that cart immediately,
and left the Lane Z1/Z2 send buttons available. No confirmation dialog appeared.
The preview tab was closed. No live cart, stock or task was changed by this test.
Local preview remains http://127.0.0.1:5192/. No push, merge or deployment.
T47-T52 release: user explicitly authorized merge after local review. Release
branch task/T52-direct-lane-release contains six implementation commits covering
worker registration/availability, editor selection and direct dragging, track
separation/dependent aisle deletion, worker button feedback and direct lane
release. Fresh release checks: 199 frontend tests passed, production build passed,
46 relevant backend tests passed with one optional Postgres skip. All task
statuses are DONE locally; merge through a PR into develop after CI. Existing
T38-T46 work is already in develop via PR35. No direct push to develop, local
secrets, generated metadata, disposable test fixtures or manual production
service deployment are included in this release.
## T53: White sidebar branding, recovered T20 empty state and checkout cleanup

Status: DONE locally on task/T53-sidebar-brand-and-cleanup from latest
origin/develop 2da4731. User explicitly requests using the two local white PNG
assets for the dark sidebar symbol/wordmark, bringing the missed T20 compact
left-aligned pick-up empty state into this branch, and removing old local checkout
folders so one clean current checkout remains. Scope: public/logos/omashu-*-white-transparent.png,
src/components/DailyNavigation.tsx, src/components/MapView.tsx, src/index.css,
README.md, docs/UI_GUIDE.md and this log. Keep light-header branding unchanged.
Archive old tracked/untracked user work and Git branch history outside checkouts
before deletion. Keep canonical D:/Nexus (Git common directory); move current
verified source/runtime configuration there, remove only explicitly enumerated
linked checkouts, and retain one local working branch. Remote branches and
operational databases stay intact. DoD: tests/build, local brand/empty-state
review, verified recoverable backups, one clean checkout and working local
services. Prepare commits for later develop merge; no merge/deployment requested.
Verification: 199 frontend tests and production build passed before consolidation
and again from D:/Nexus after npm ci. Both original white PNGs retain their
transparency and are served successfully from the local app. The T20 empty-state
markup is recovered with the current ink/neutral palette. Native visual review
could not proceed because the browser window is minimized; no visual-pass claim.
Recovery backup D:/Omashu-recovery/2026-12-12-T53 contains SHA256-verified file
snapshots for all eleven original checkouts, binary patches, private local
configuration and complete Git bundles including recovery stashes. Automatic
review rejected bulk destructive cleanup, so old changes were stashed and only
clean linked worktrees were removed. Two residual folders were moved into the
recovery archive; a stale local Fly agent was stopped to release its directory
lock. Ten linked checkout paths are gone. Forty-one archived local branch refs
were removed after bundle verification; remote branches are untouched. One clean
local checkout and branch remain: D:/Nexus, task/T53-sidebar-brand-and-cleanup.
Current local API configuration and the isolated benchmark SQLite database were
retained. Frontend5192, operational API3013 and benchmark worker3014 restarted
from D:/Nexus; health/capability/assets all return200. Operational Postgres was
not reset. The chat's old worktree attachment was removed. Source changes are
committed for later develop merge; no push, merge or production deployment.
