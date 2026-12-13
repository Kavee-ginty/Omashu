# Omashu - UI Guide & Figma Handoff Contracts

**Figma Source of Truth:** [Reachwise - Landing Page Recreation](https://www.figma.com/design/f9MrL8bFDSuc22FbdZBIHY)  
**Breakpoints:** Desktop (`1440px`), Tablet (`834px`), Mobile (`390px`) - Light & Dark modes.

---

## 1. Brand, Tokens & Copy Rules

- **Header Logo:** Use `public/logos/omashu-symbol-transparent.png` (`32x28` inside a `40x36` tile; transparent in Light mode, white rounded backing in Dark mode).
- **Dark sidebar branding (user update):** Use `omashu-symbol-white-transparent.png` and `omashu-wordmark-white-transparent.png` together in daily supervisor/worker sidebars. Keep the colored symbol in the light welcome header.
- **Colour source of truth (user correction):** Foundations uses ink `#0D0E10`, white `#FFFFFF`, off-white `#EEEEE8` and lime `#D4FF3A` / `#E2F69A`. Do not introduce forest-green application chrome. Use ink/white for success badges and lime/ink for primary actions. Sidebar reference: Page 1, Ink pill menu `130:2` (24px outer radius, 20px navigation group, 44px pill links).
- **Per-Word Lime Highlight:** Apply `App/Highlight Word` (lime fill + dark ink text, `0.16em` radius) **meaningfully once per screen** on the primary focal phrase/target (e.g., `working today?`, `Bin B04`, `12`, `Z2-A03-B04`, `14.8% faster`, `living networks`).
- **Copy Rules:**
  - **No em-dashes (`—`) or en-dashes** anywhere in UI copy, titles, labels, or badges. Use `-`, `·`, `:`, or `,`.
  - **No redundant helper text** (do not add "Click X to open Y" subtitles when cards/controls already make it obvious).
  - **Concrete warehouse language** for staff (e.g., `Start pick`, `I'm at Bin B04`, `Mark picked`, `Mark stored`, `Approve reroute`, `Why these bins?`).
- **Required Disclosure Badge:** Every Evaluator Lab screen and the Evaluator Lab role card must display:  
  `Simulated Data · Synthetic Warehouse Profile`

---

## 2. Screen Inventory & Figma Node IDs

### `00` Role Picker (`node-id=55-2`)
- **Light:** D `56-2` · T `56-77` · M `56-141` | **Dark:** D `56-230` · T `56-293` · M `56-356`
- Three responsive role cards: **Floor Worker**, **Supervisor**, **Evaluator Lab · NEXUS Demo** (clicking navigates straight to the workspace; header `Switch Role` and `Evaluator Lab` toggle allow 1-click switching).

### `01` Floor Worker (`node-id=18-2`)
- **Light:** D `57-2` · T `57-211` · M `57-393` | **Dark:** D `57-732` · T `57-915` · M `57-1098`
- **Unified Pick + Storing feed** (`All` / `Pick` / `Storing` chips) with pseudonymous task IDs (`TSK-1042`, no worker names/rankings).
- **Progressive Single Step Button:** `Start pick` -> `I'm at Bin B04` -> `Mark picked` / `Mark stored` -> `Picked` (plus secondary `Report blocked aisle`, sticky bottom dock on mobile). Zero simulation controls or raw equations.

### `02` Supervisor · Floor Map (`node-id=16-2`)
- **Live Map (Light):** D `59-2` · T `59-233` · M `59-440` | **Dark:** D `59-937` · T `59-1147` · M `59-1357`
  - 6-aisle / 3-zone / 2-cross-aisle interactive map (click aisle to close/reopen, worker & machine markers).
  - Unified **Needs Attention** sidebar (`Exceptions` & `Suggested Moves` tabs) with 1-sentence `"Why?"` + `Approve reroute` / `Approve stock move` / `Dismiss`.
- **Edit Layout ON (Light):** D `92-72` · T `92-591` · M `92-1021` | **Dark:** D `92-1491` · T `92-1885` · M `92-2281`
  - Top bar (`Editing Layout`, `Undo`, `Redo`, `Cancel`, `Save Layout`), 24px snap-to-grid, floating draggable tool dock (`Select`, `+ Rack`, `+ Aisle`, `+ Machine Track`, `Stations`), `Properties` inspector sidebar (bottom sheet on tablet/mobile), and inline connectivity warning (`App/Connectivity Banner`, `#532237` in Dark mode).

### `03` Supervisor · Inventory & Receiving (`node-id=17-2`)
- **Light:** D `60-2` · T `60-185` · M `60-344` | **Dark:** D `60-983` · T `60-1144` · M `60-1305`
- `+ Register Incoming Stock`, SKU/Bin stock table, `Run Spot Audit`.
- Storing candidates show plain-English badges (`Best Fit`, `Fast Access`, `Low Traffic`) with `S(i,l)` collapsed inside `"Why these bins?"`.

### `04` Evaluator Lab · Simulation (`node-id=55-3`)
- **Light:** D `61-96` · T `61-363` · M `61-757` | **Dark:** D `61-1313` · T `61-1565` · M `61-1818`
- Playback bar (`Play / Pause / Step +1 tick`, `1x / 2x / 5x`), 3 scenario presets (`Normal`, `Seasonal Surge +30%`, `Aisle Closure + Machine Crossing`), 4 policy modes, and `Seed 10% Errors + Run 50% Audit`.

### `05` Evaluator Lab · Benchmarks (`node-id=19-2`)
- **Light:** D `62-2` · T `62-212` · M `62-402` | **Dark:** D `62-696` · T `62-886` · M `62-1076`
- 4 KPI comparison cards, Policy Ablation bar chart, Wave Learning Curve (`Coupled` vs. `Frozen Weights`), Reproducible Scenario Log table, and `Export CSV / JSON`.

### `06` Nature Lens Modal (`node-id=20-2`)
- **Desktop:** `66-631` (Light) / `66-1289` (Dark) | **Mobile:** `66-733` (Light) / `66-1829` (Dark)
- User simplification: retain the Mycelium and Fish schooling illustrations with one title, one plain-English subtitle and one rendered LaTeX equation per card. Remove the technical labels and analogy expander. Use the learning update and fastest-safe wait/reroute choice, with horizontally scrollable equations on narrow screens.

---

## 3. Component Prop Contracts (Do Not Break)

UI components import shared domain types from `src/types/` and accept state/actions from `App.tsx`:
- `RolePickerProps`: `{ onSelectRole, onSignIn }`
- `FloorWorkerViewProps`: `{ tasks, onAdvanceStep, onReportBlocked }`
- `MapViewProps`: `{ layout, attentionItems, onToggleAisle, onApproveAttention, onDismissAttention, onSaveLayout }`
- `InventoryViewProps`: `{ skus, stock, actions, onSkuCreated, onStockSaved }`
- `EvaluatorSimViewProps`: `{ layout, onToggleAisle }` *(expanded in `T09`: `simState`, `policy`, `scenario`, playback/seed controls)*
- `BenchmarkViewProps`: *(wired in `T10`: `results`, `sensitivity`, `isRunning`, `onRunBenchmarks`, `onRunSensitivity`, `onExport`)*


## Shelf-level operations (T17)

Daily receiving, stock, audits and worker instructions use Aisle N · Rack N · Shelf N. The worker rack diagram is ordered top to bottom with Shelf 1 at the bottom and the active shelf highlighted. Arrival confirms the rack; Mark picked / Mark stored confirms the specific SKU/shelf stop. The editor supports 1-12 shelves, per-shelf capacity, status, handling units and service effort. Existing shelf identity is protected; restrict shelves instead of deleting their history.

## T21 approved replacement for screens 04 and 05

The user's supplied warehouse image and approved SVG library supersede the old Lab Figma layouts and view prop contracts. `EvaluatorLab` receives the selected simulation/benchmark tab and owns an isolated hosted session. Preserve the other page contracts and daily UI.

The Lab fills the viewport beneath compact branded navigation. Use Test Omashu in simulation as the title, one lime word highlight and a compact Simulated badge; retain full synthetic disclosure in details/results. Settings float on the right and collapse; playback, Stop and camera controls float on the left. Initially fit the whole warehouse. Mouse wheel zooms toward the pointer and left-button drag pans, with a six-pixel threshold before suppressing selection. Five layouts, four loads and independent blocked-aisle, machine-crossing and Christmas-next-week checkboxes update the prepared map immediately. Active and paused runs lock setup until Stop. Full and final partial carts dispatch automatically; reroutes require approval. Speech bubbles use readable screen-space text. Server motion frames interpolate with requestAnimationFrame; reduced-motion preference uses discrete positions. Selected racks/vehicles expose real traces. Advanced seed, routes, weights and full benchmarks remain collapsed.

Use the shared hosted engine for all new Lab decisions/results. Never display browser-reference benchmark output here. Keep session state while changing tabs. Exports carry measured runs and provenance. Fit/zoom/pan, keyboard-operable racks/vehicles, labels alongside lane colours, reduced-motion support and mobile stacking preserve access to scene/controls. All warehouse artwork is SVG; the official header logo retains its existing PNG brand contract.

### Latest evaluator simplification

The user's follow-up removes the simulation title card and Simulated badge, the yellow live status banner, the details/reproducibility panel and manual benchmark controls from settings. Use icon-only Start/Pause, Stop, Step and Settings with accessible names and tooltips. The settings heading is Configure your warehouse and see Omashu at work. Retain Collect goods from racks and Bring another lorry after completion. Start queues benchmarks to run after the run ends or stops; results stay in the existing Benchmarks tab. Synthetic evidence remains labelled in results and report documentation. Use the approved worker-confirming SVG for the outbound loader; no new asset library is introduced.

Marked-road update: default to Compact storage with 14 racks. Draw the exact routing graph as grey-green roads with yellow edges and dashed centre lines. Show reserved routes in amber and closed segments in red, with the existing barrier sprite at the blockage. Keep the five layouts and approved SVG rack library.

Road marking cleanup: preserve the full graph pavement and actual cart/closure overlays. Merge collinear markings into continuous paths, consolidate coextensive nearby parallel centre lines, and trim duplicate overlap on shorter spurs. This is presentation only; retain genuine separate aisles, bends, rack access and the routing graph. Apply the same renderer to all five layouts.

Checkpoint traffic correction: amber uses the API's reservedPathNodeIds for the current confirmed leg. A future return is only part of the faint planned route; it is not shown as an occupied road. Rack arrival removes the traversed prefix before service/trip completion. Keep readable existing worker bubbles and all current icon/camera controls. No new technical settings or worker-location tracking controls are added.

Cart handling correction: the worker animation belongs to each forklift's driver. Show stepping down, lifting parcels from the floor beside the conveyor and placing them on the cart. Keep the driver standing between parcels and during departure waits. At rack service, show unloading to the assigned rack or collecting goods for retrieval. Board only when handling has finished and the next movement leg has clearance. Hide the embedded seated driver throughout dismounting, working, standing and boarding so only one worker is visible. Remove the lorry-side worker sprite. Reuse approved SVGs and interpolate from simulation timestamps; paused motion stays paused.

### T23 evaluator setup follow-up

Ten deterministic aisle sites per layout are selectable in the sidebar or on-map, with at most four selected. Each site closes all parallel lanes in its visible corridor; all selected barriers are rendered. Prepared changes apply immediately; active and paused runs require Stop before setup changes. Choose 1-3 carts, with shelf zones assigned only to available carts. Simulation and paired calibration/evaluation use the same cart count.

Playback labels 1x/2x/5x map to actual rates 2/4/10; 30x maps to 30. Requests remain bounded to 30 ticks with intermediate animation frames. The warehouse uses an aria-label without an SVG title tooltip. Retrieval cart speech reads Package Picked.

Machine circuits exclude rack service and dock turning aprons. Tiny circuits below 10,000 square world pixels are rejected, and the machine starts in a static off-road refuge clear of all road segments and sampled turning footprints. It stays held until a fresh setup; this state is explained in settings and traces. No real-time worker location or elapsed-time release of cart claims is introduced.

### T25 run completion and browser history

Start now saves a browser-local run record, acknowledges dock/pick and queues its independent benchmark immediately. The dedicated synthetic-only benchmark VM has no operational credentials and does not share the simulation API CPU. The main API explicitly disables local benchmark execution. Existing benchmark jobs are never canceled by a new simulation. Report calibration progress and bound processing to 180 worker-thread CPU seconds / 900 wall seconds. These limits supersede the earlier three-minute wall budget.

IndexedDB stores compact run metadata separately from full reports. Each record includes exact settings, opening stock/learning, source hashes, kind, per-run observed deltas, outcome and manual interventions. Persist completed reports atomically; retain history across refresh/session expiry and future deployments on the same site origin. Capabilities only support fetching pending worker results for seven days and are stripped from exported records. Lost/interrupted jobs expose retry; blocked/quota-limited browser storage raises an explicit message. No report is silently evicted.

The small native dialog says Your run completed successfully. only after final outbound loading and the final displayed animation frame. See benchmarks opens that exact run, showing honest progress or failure when not ready. Stop/timeout do not show success. The Benchmarks tab lists saved runs and compares two configurations, separating observed simulation measurements from seeded experimental means. Delivery experiments repeat two delivery/retrieval waves; pick-only experiments repeat one retrieval wave from the captured opening state. Render the benchmark tab full-width without the warehouse setup overlay.

### T26 cargo editor and seasonal history

Use the flat nine-quantity cargo table with Everyday items, Christmas items and New Year items on single lines; group Small/Standard/Bulky under Package sizes. Compact total; Autofill and Clear immediately beneath. Keep cargo/calendar edits local until explicit Start/Compare/next lorry, preserving stock, clock and camera. Retain cart-count and compact A1-A10 controls. After storing, Preview the rush continues the same run; show success only after outbound loading. Compare seasonal preparation uses the separate worker and browser history without rebuilding the visible warehouse. Label comparison-only records and distinguish one paired seasonal scenario from ten-seed legacy means. Show preparation costs, incomplete results and synthetic capacity assumptions honestly.

### T27 pickup setup

A compact Storing/Pickup pressed-button switch sits above the shared layout selector. Reuse the flat quantity/calendar editor, called Pickup order in pickup mode. Keep each mode's quantities/calendar independently; share layout, cart count and situations. Start uses the existing left play icon with the accessible name Start pickup. Disable setup and mode changes while starting, running, paused or preparing a comparison. Pickup begins from prepared synthetic racks, not a receiving delivery. Keep its shelf-stock disclosure concise. Save retrieval benchmarks/history and show the existing completion dialog only after outbound loading. Pickup history explicitly identifies its mode; storing-only seasonal comparison and next-lorry actions stay in Storing.
### T28 storing completion correction

The storing-stage Completed state must show Your run completed successfully. and See benchmarks after all inbound parcels are stored, carts return and animation settles. Mark that storing run Completed in history even with zero picked/loaded cartons. Optional rush pickup starts its own run; it retains the outbound-loading completion boundary. Reconcile settled animation with delayed history, suppressing duplicates and stale revisions.
