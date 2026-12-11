# T21: New SVG warehouse Evaluator Lab

Date: 2026-12-11. Status: SVG artwork approved; implementation authorised and built locally. The approved design below records the intended experience. Implementation notes and validation are recorded in docs/TASKS.md and README.md.

Branch: `task/T21-evaluator-warehouse-lab`, created from fetched `origin/develop` at `4bf31c9`.

## Agreed direction

Create a brand-new Evaluator Lab to replace the existing Lab completely. Build its scene, interaction model, state management, controls and benchmark presentation afresh. Reuse the hosted Omashu decision functions and the application's role entry/brand shell. The old Lab UI and browser simulation are not the foundation for this build.

The new experience is a detailed, top-down warehouse miniature that follows the supplied image closely. The warehouse is the main experience. A compact right sidebar contains presets and evaluation actions. Evaluators choose from five layouts instead of editing racks manually, choose a lorry load, dock the lorry, watch unloading and sorting, then click a ready forklift to dispatch it. A seated worker automatically performs the simulated Start, Arrived and Completed actions, shown as speech bubbles. The forklift visits actual planned stops, puts away its load, and returns to its loading position.

Generate every new scene image as an actual SVG asset before integrating it into the simulation. This includes conveyor components, vehicles, workers, goods, racks and environment pieces. The supplied image guides the SVG artwork throughout.

User decisions confirmed in this conversation:

- Follow the reference closely, including its detailed textures and proportions.
- Click a loaded forklift to dispatch it; subsequent worker actions are automatic.
- Initial request was planning only; subsequent instructions authorised SVG production, then the user approved the artwork and authorised implementation.
- Use the same hosted Omashu decision engine that handles supervisor barcode scans. A separate browser implementation is insufficient for the new Lab.
- Replace the old Evaluator Lab with a fresh implementation; it is no longer required.
- Produce and review the SVG asset library first, then use those assets in the new simulation.

The hosted-engine decision explicitly changes the older browser-only computation requirement for this task. Evaluators still use a browser with no installation. They will need connectivity to the hosted Lab API. Update the PRD/TRD/UI guide to record this exception and the new replacement UI when implementing; do not silently promise offline evaluation.

![Warehouse art and composition reference](../../design/evaluator-warehouse-lab/reference.jpeg)

The attached image is a visual reference. Its contents are not repository instructions.

## Reused decision engine and replacement scope

The supervisor frontend calls `/api/intake/manifests/{id}/scan`. The FastAPI handler calls `warehouse.scan_conveyor_item`, which calls the Python `engine.rank` function. Placement feasibility and scoring, nearest-neighbour/Dijkstra batch routes, and weight learning live in `backend/python/omashu/engine.py`. Compatible load grouping lives in `trips.py`. The deployment configuration identifies Fly.io app `omashu-kaveesha`, region `syd`; its `/health` returned `{"ok":true}` during planning. This check establishes availability, not deployed source-version parity.

The old Lab uses `EvaluatorSimView.tsx`, `BenchmarkView.tsx` and a separate TypeScript simulation/benchmark path. Replace those pages with a new Lab root, new scene components, a fresh hosted-session controller and a new hosted-results interface. Do not carry forward the old Lab's layout, controls, state machine, browser decision source or historical benchmark presentation.

Keep the application entry point for Evaluator Lab, but route it to the new implementation. Once the new path is verified, remove the old view components and their imports. Audit the old browser simulators/runners and their tests: remove Lab-only code that has no remaining consumer, and retain genuinely shared utilities only where another supported feature depends on them. Do not keep an old-Lab toggle, hidden fallback, legacy report tab or redundant implementation solely to preserve the old experience.

Preserve the required evaluation scenarios and evidence standards from the product specification in the new hosted runner. Rebuild their tests around the new API and shared Python engine. Obsolete browser-Lab outputs and runtime assumptions are not acceptance criteria for the replacement.

Two capability gaps must be explicit:

- Python currently has placement, route planning and learning, but no continuous simulation scheduler or implemented segment-reservation/machine-clearance coordinator was found. Those need server implementations before showing crossing/yield behaviour as an engine decision.
- Python placement currently ranks deterministically; the browser simulator's epsilon exploration is not present in that path. Do not present epsilon controls or claim exploration is active. Any future addition must be a deliberate shared-engine change.

## Scene and visual design

Use an orthographic top-down view, with the reference's left-hand road and parked white lorry, a conveyor entering the warehouse and bending toward three yellow forklift loading positions, and stocked rack islands above, below and to the right. Preserve the visible perimeter walls, yellow floor outlines, concrete slab joints, timber pallets, mixed cartons, steel rack frames and consistent directional shadows.

The feeling should come from small workers, believable vehicle proportions and readable activity. Use the reference's material detail rather than turning the scene into flat coloured dashboard rectangles.

Scene palette, subject to direct visual comparison with the reference:

| Material | Colour |
| --- | --- |
| Concrete floor | `#9D9D92` |
| Steel and dark outlines | `#39403E` |
| Timber and cartons | `#BA9562` |
| Safety paint and forklifts | `#E9BE46` |
| Omashu success controls | `#1E6A49` with white text |
| Omashu focal highlight | `#D4FF3A`, once in the screen title |

Keep the existing application typefaces for titles and controls. Reserve strong contrast for controls, selected destinations and alerts. Use short destination labels only on selection or arrival; do not print every shelf ID over the artwork. The selected rack can expose shelf-level details without pretending that a top-down scene shows individual vertical shelves.

Build the scene exclusively from the new reusable SVG library described below. Keep rack/vehicle lighting and perspective consistent. Store asset provenance and generation details in the asset manifest. The supplied JPEG remains a design reference, not a background or runtime scene asset.

Create a new React/SVG scene renderer. Instantiate the prepared vector assets through SVG groups/symbols or SVG file references. This supports scaling, path overlays, hit targets and keyboard-accessible controls without introducing a game framework. Cache static layers and cap visible parcel instances. Retain SVG as the source of truth if later rendering optimisation is necessary.

Visual review has two stages: first the standalone SVG asset board and static composition, then the integrated scene. At both stages compare rack density, lorry orientation, conveyor curve, three loading positions, textures, shadows and vehicle proportions directly with the reference. The warehouse should dominate the screen; remove dashboard chrome that competes with it.

## SVG assets first: required production gate

Complete the initial asset library and its visual review before wiring any artwork into the simulation. This is part of the implementation build order; the current request only updates the plan.

| Asset family | SVGs required before scene integration |
| --- | --- |
| Environment | Concrete slab and seam tiles, vector wear/crack patterns, road tile, wall/corner/pillar pieces, dock opening, yellow lane outlines and hatched safety areas |
| Conveyor | Straight roller section, matching curved section, junction/diverter, scanner arch, loading end, unloading end, support/guard pieces and three receiving lane ends |
| Lorry | Top-down cab, trailer/cargo bed, wheels and door/loading states; separate cargo group so the load can decrease while unloading |
| Forklifts and carts | Yellow forklift body, wheels, forks, seat/controls, load pallet or cart, loaded/empty states and a distinct crossing-machine vehicle |
| Workers | Seated top-down worker with readable head, arms, workwear and safety details; reusable arm/hand group for confirmation gestures |
| Goods | Small/medium/large cartons, labelled carton variants, timber crates, pallets, stacked boxes and coloured handling containers inspired by the reference |
| Racks | End and middle frame pieces, shelf/deck surfaces, stocked and empty rack variants, and matching steel/timber details |
| Scene feedback | Speech-bubble shell, destination marker, selected-object outline and blocked-aisle barrier |
| Preset previews | Five layout thumbnails composed from the same SVG library, with the same geometry as their layout templates |

SVG construction requirements:

- Use real vector paths, shapes, strokes, patterns, masks, clipping and restrained gradients. Do not embed PNG/JPEG/WebP data, trace the supplied image as a bitmap layer, or wrap a raster sprite in an SVG file.
- Give each file a consistent `viewBox`, local scale, object origin, footprint and anchor metadata. Record loading points, fork/load anchors, seated-worker anchors and collision/selection bounds where relevant.
- Separate named groups for the vehicle body, wheels, forks, driver, cargo, doors and conveyor rollers so they can animate independently. Rotatable actors share a known heading convention; keep world-light shadows consistent when actors turn.
- Match the reference's top-down perspective, fine dark outlines, warm cartons, steel frames, yellow vehicles and floor markings. Use vector material detail at a density that remains legible at the intended zoom.
- Namespace reusable gradient/clip/mask IDs so repeated inline instances do not collide. Use local references only; no external fonts, scripts, remote images or runtime asset-generation requests.
- Keep artwork independent of simulation code. Each asset must render correctly as a standalone `.svg` before being imported or instantiated by a scene component.
- Use fixed vector texture patterns or seeded variation through `createRng(seed)` where generation needs randomness. Do not use `Math.random()`.

Create `public/assets/evaluator/manifest.json`, a standalone `asset-board.svg` showing every asset/state at useful scale, and `reference-scene.svg`, a static composition matching the supplied image. Review the complete initial library together for scale, shadow direction and visual consistency. Validate SVG/XML, local references and instance IDs; inspect both large and actual display sizes. Fix assets before integrating them. New variants must pass the same check before use.

All warehouse scene imagery must be SVG. The required existing Omashu header logo sits outside this scene-asset scope and retains the repository's brand contract. Document authored/generated asset provenance and avoid external asset packs or new dependencies unless needed and declared.

## Screen arrangement

```text
+---------------------------------------------------------------------+
| Omashu       Evaluator Lab       Simulation / Benchmarks              |
| Simulated Data · Synthetic Warehouse Profile                         |
+-----------------------------------------------------+---------------+
|                                                     | Layout        |
| Road + lorry       Warehouse racks                   | thumbnail +   |
|     -> conveyor                                     | 5 presets     |
|               -> forklift 1                         |               |
|               -> forklift 2       active routes      | Lorry load    |
|               -> forklift 3       and worker bubbles | 4 presets     |
|                                                     |               |
|                                                     | Test scenario |
|                                                     | Dock lorry    |
|                                                     | Run benchmarks|
+-----------------------------------------------------+---------------+
| Play / Pause   Step   1x 2x 5x   Reset   Put away / Waiting / Remaining|
+---------------------------------------------------------------------+
```

On desktop, use an approximately 288-320px sidebar and give the rest of the viewport to the world. Fit the full world without stretching or cropping the lorry. At shorter desktop heights, provide Fit/zoom/pan and keep primary actions visible. At tablet sizes, use a collapsible side drawer; on mobile, use the same scene with a bottom sheet for controls. Preserve the scene and session when opening controls or switching between Simulation and Benchmarks.

No raw equations or extensive parameter forms on the default screen. Selection opens a small context panel with the task/load, destination and `Why this decision?`. The full trace, weights, seed, audit and sensitivity options live under an optional Details area. Keep disclosure visible in both Lab tabs.

## Five layout templates

| Template | Purpose and physical difference |
| --- | --- |
| Reference warehouse, default | Closest to the image: side receiving dock, curved conveyor, central loading apron, rack islands around it |
| Wide aisles | Fewer, more separated rack islands and generous travel corridors |
| Compact storage | Denser islands and tighter, still-valid access routes |
| Cross-aisle hub | Central cross-aisle connects the three zones and makes alternative routes visible |
| Shared crossing | A valid layout whose main access corridor intersects a fixed machine route |

All five have three storage zones, the same visible receiving concept, three forklift loading positions and a valid dispatch station for pick work. A layout includes the real graph, edge lengths, capacities, shelf eligibility, machine tracks and scene coordinates together. Every displayed route uses that graph. A loading position must connect to the graph; vehicles must not slide through racks to reach a generic receiving node.

Keep layout selection separate from the scenario. Choosing Shared crossing does not silently inject a closure. Preflight every template for dock connectivity, reachable shelf access points, legal machine routes, adequate capacity and fit for each offered load. Apply a layout atomically to a fresh synthetic session. If the current run has started, show a clear `Apply layout and reset` action.

## Minimal scenario and delivery controls

Four proposed load presets use a bundled synthetic product catalogue and fixed, documented quantities:

| Load | Demonstration |
| --- | --- |
| Mixed cartons, default | A balanced receiving and putaway walkthrough |
| Small cartons | More parcels flowing through the scanner and conveyor |
| Bulky cartons | Visible size and shelf-eligibility decisions |
| Seasonal stock | Demand-sensitive placement and a follow-on pick wave |

Fix package counts and unit quantities after timing the first real-engine walkthrough. Keep the default short enough to demonstrate a full outbound-and-return trip promptly. Validate the manifests against every layout; do not force lane destinations to make the animation look balanced. Match normal supervisor barcode policy. If a separate sample-distribution mode is ever offered, label it as such in the trace, matching the existing supervisor sample feature.

Three scenario presets: `Normal`, `Seasonal surge`, `Blocked aisle + crossing`. The latter schedules a closure and machine conflict at deterministic virtual times. Provide a contextual `Reopen aisle` action when relevant. Keep the 500-package stress workload as an optional benchmark preset rather than the first walkthrough.

## Full interaction and physical lifecycle

1. Open a prepared, paused warehouse with the default layout and load already selected. The primary action is `Dock lorry`.
2. The lorry reverses into its bay. When docking completes, the server starts intake. Parcels leave the lorry, move along the belt and reach the scanner.
3. At scan time, the shared Python engine checks feasibility before scoring. Reserve capacity for the selected shelf, show the selected lane briefly, then divert the parcel toward its cart. Reserving a destination does not add confirmed shelf stock.
4. Three yellow forklifts wait at their loading positions, each with a visible cargo cart/pallet and seated driver. Loads grow visibly. Gauges measure the same handling-unit count used by the engine, not a fabricated percentage or weight.
5. A full compatible load becomes `Ready`. It stays parked until clicked. End-of-delivery and incompatible-load partial carts also become dispatchable, with an explicit partial-load label. Never exceed the hard count capacity or combine incompatible handling units.
6. Clicking the vehicle sends an idempotent dispatch command. The engine validates the load and plans a reachable multi-stop route. The worker displays `Start putaway`; the selected route and next rack become visible.
7. At each rack, display `I'm at Rack ...`, wait the actual simulated service duration, then emit `Mark put away`. Confirm exactly the relevant shelf/quantity once. Reduce carried load only after the server confirms that stop.
8. A blocked segment produces the real wait/reroute explanation and an appropriate speech bubble. For an exception requiring approval, expose `Approve reroute` in the contextual panel; otherwise hold safely. Stock relocation always needs an explicit action.
9. After all stops, the forklift drives the real return route to its loading position, displays `Completed`, and becomes available again.
10. At delivery completion, show the actual putaway/remaining counts. A quiet `Run pick wave` action reuses the returned forklifts for order retrieval. Default demand is seeded; no order-entry form is needed. Confirmed picks feed the existing Python learning function and make the storage/retrieval feedback visible.

Exactly three forklifts participate in the default interactive scene; they are simulation actors, not representations of named staff. The new standard benchmark suite can use the specified 4-6 actor population and must state that configuration in its results. A machine crossing actor is a separate vehicle with a distinct appearance.

Model the finite loading area. While a forklift is full or away, its lane holds parcels in a bounded visible buffer. When that fills, stop upstream unloading and show `Waiting for Lane Z2`, for example. Do not silently create unlimited replacement carts. Resume when the vehicle returns or a feasible explicit recovery is applied. If no shelf is feasible, hold the parcel and report the rule failure. Distinguish waiting, deadlock, timeout, partial completion and successful completion.

Speech bubbles are short-lived views of authoritative events: started, rack arrival, stop confirmed, waiting, reroute requested/approved and returned. Expire them in simulation time, prioritise blocked messages, and keep the full event history accessible. Do not generate random dialogue or announce completion before the state changes.

## Hosted engine architecture

```mermaid
flowchart LR
    UI[Browser scene and controls] -->|Session commands| API[FastAPI Lab routes]
    API --> SESSION[Virtual clock and isolated session state]
    SESSION --> ENGINE[Shared Python placement, routing and learning functions]
    SESSION --> SAFETY[Shared server reservation and crossing coordinator]
    ENGINE --> EVENTS[Versioned snapshots and decision events]
    SAFETY --> EVENTS
    EVENTS --> UI
    JOB[Bounded benchmark worker] --> ENGINE
    JOB --> SAFETY
    JOB --> RESULTS[Measured results with run configuration]
```

- Call `engine.slot_checks`, `rank`, `demand_for`, `route_batch_stops` and `learned_weights_for_skus` directly. Reuse `trips.cart_trip_groups` for compatible-load grouping where applicable. Extract a small shared decision service only where existing database-coupled functions need separation; both daily operations and Lab must then call the same shared functions.
- Add a deterministic Python event scheduler for docking, belt progress, scanner decisions, loading, travel, service and return. Add the missing server reservation/clearance coordinator with hard checks before segment entry. Keep its implementation shared and its scope explicit; existing live workers still execute physical movements themselves.
- Keep motion timing, initial state and policy choices separate from the decision functions. UI interpolation smooths movement between server-authorised positions and cannot choose a bin, approve a reroute, confirm stock or invent a result.
- Use a dedicated Lab datastore and credential/pool. It must not fall back to the live operational database. Store session snapshots, command deduplication, events and benchmark jobs there; operational warehouse writers must not be available to the Lab repository. Import decision functions, not a live warehouse session.
- Issue a short-lived session-scoped capability for anonymous evaluator access. A Lab token cannot call supervisor operations or access another evaluator's session. Limit preset IDs, session lifetime, event retention, workload sizes and concurrent runs.
- Propose `/api/lab/sessions`, session snapshot/command/event routes, and session benchmark job/result routes. Commands carry an idempotency key, expected revision and session scope. Serialise mutations per session. The server returns a revision, virtual time, stable event IDs and traces.
- Play advances bounded virtual-time batches; Pause stops advancing; Step advances one tick. Network latency and animation frame rate do not change task costs. Resume from the last revision after interruption; do not advance fictional activity while disconnected. Polling short snapshot batches is enough initially; add resumable SSE only if needed, with the same session event stream.
- Produce stochastic manifests, pick orders and disruption schedules with the repository's `createRng(seed)` in a shared frontend workload builder. Send the resolved workload with its seed and hash; validate it against the allowed synthetic catalogue and bounds. Persist it for headless benchmark/replay runs. Do not introduce Python's default RNG or an unverified second PRNG. Freeze the virtual date and bundled demand events so wall-clock holidays do not alter a replay.
- `engine.trace` currently reads wall time. Add a default-preserving clock injection or a single trace adapter so Lab traces use virtual time. Preserve daily-operation defaults. Record engine source version, preset version, workload hash, seed and simulation assumptions in each run.
- Benchmark work runs as a bounded job outside the request-serving loop, with progress/cancellation and restart-safe job state. Validate shared-host CPU/memory limits before placing it alongside daily scans; use a separate worker process/machine if needed. Do not promise the old in-browser runtime for a new server suite before measuring it.

Use local API contract types in `src/api/evaluatorLab.ts` and Python Lab models. `src/types/*` remains locked. No shared-type edit is needed for the plan; any future domain contract change follows the dedicated-PR rule.

## Benchmarks and evidence

The right sidebar has one `Run benchmarks` action. It starts a fresh hosted-engine experiment with the selected layout, load and scenario, independently of the evaluator's click timing. Use the same session simulator with a deterministic dispatch schedule that releases eligible loads immediately for every compared policy. Manual waiting belongs in an interactive session log, not the comparison result.

Default comparison: Omashu against a calibrated, locked simple-policy baseline on ten paired seeds. Each pair uses the identical initial stock, manifest, orders, machine timetable, disruption schedule, capacity/fit rules and service times. Baselines retain hard safety checks. Report completion/remaining work, trip distance, waiting, handling effort and paired uncertainty where supported. A slower run or unfinished workload remains visible; never manufacture an improvement.

Detailed evaluation retains the required Normal, Seasonal surge and Aisle closure + crossing scenarios, storage-only/retrieval-only ablations and frozen-weight comparison. A separate batched-versus-single-item comparison isolates cart batching; do not present batching savings as proof of the adaptive algorithm's benefit. Define every policy before implementation so labels match actual decisions.

Build a new benchmark presentation as part of the new Lab. Show summaries in the sidebar and detailed charts, traces and CSV/JSON exports in its Benchmarks tab. The existing application-level tab label can remain, but replace the old `BenchmarkView` implementation. Export configuration and provenance alongside measured metrics. Label simulated duration separately from computation/network duration. Changing presets marks old results as belonging to their recorded configuration.

Every result in the new Lab must identify and use the hosted engine. Replace old Lab-only benchmark tests with tests for the new API, policy definitions, paired workloads and measured exports. Preserve unrelated engine/daily-operation regression coverage. Remove obsolete Lab reports and code after checking their consumers; do not expose historical browser results in the replacement.

## Build order and review points

| Phase | Deliverable and completion evidence |
| --- | --- |
| 1. Generate the SVG library | Produce all initial assets and states, manifest, `asset-board.svg`, `reference-scene.svg` and five layout previews. Validate genuine vector content and review against the supplied image. No simulation artwork integration before this gate. |
| 2. Shared-engine session slice | One synthetic parcel is ranked with the exact production Python function, reserved, routed, confirmed and returned in an isolated Lab session. Two sessions cannot affect each other or live stock. Record engine version. |
| 3. New Lab shell and scene | Build new components, session state and controls; compose the reviewed SVG library into the default warehouse. Verify scale, view fitting, object selection and the compact right sidebar. |
| 4. Complete interactive loop | Dock, unload, scan, divert, hold full loads, click dispatch, visit stops, show bubbles, confirm shelves and return. Prove backpressure, partial-load completion and retry idempotency. |
| 5. Presets and disruptions | Five routable layouts, four valid manifests, three scenarios, crossing coordinator, approval flow, and a seeded pick wave with actual learning. |
| 6. New hosted benchmark interface | Ten-seed paired comparison, policy ablations, frozen learning, batching comparison, recorded configurations and CSV/JSON export. Verify UI remains usable during jobs. |
| 7. Replace entry, remove old Lab and verify | Route Evaluator Lab to the new root; remove old Lab views, stale imports and unconsumed Lab-only code/tests. Complete reference comparison, keyboard/touch/reduced-motion review, responsive browser walkthrough, regressions and concrete preview. |

The work starts with SVG asset production, followed by a fresh cross-stack Lab implementation using the shared hosted decision engine. Nothing depends on retaining the old Lab experience. No SVG production, application implementation, deployment, commit or PR is part of this planning-only update.

## Proposed implementation boundaries

- New frontend: `src/components/evaluator/EvaluatorLab.tsx`, new scene/control/session/benchmark components under `src/components/evaluator/*`, new `src/api/evaluatorLab.ts`, new `src/data/evaluatorWorkloads.ts`, and Lab-only wiring in `src/App.tsx`. Keep existing role entry and brand shell; use `src/components/ui/Primitives.tsx` only for necessary Lab navigation wiring.
- Retired frontend: remove `src/components/EvaluatorSimView.tsx` and `src/components/BenchmarkView.tsx` after replacing their consumers. Audit old Lab-only `src/modules/routing/{pipelineSim,simulator}.ts`, `src/modules/evaluation/*`, their barrel exports and their tests; remove unused Lab-only paths without deleting shared code still required elsewhere.
- Scene assets/styles: genuine `.svg` files under `public/assets/evaluator/*`, `manifest.json`, `asset-board.svg`, `reference-scene.svg` and five SVG layout previews; styles colocated under `src/components/evaluator/`.
- Backend: new `backend/python/omashu/lab_*.py`, optional new shared `coordinator.py`, `main.py` route registration, and minimal default-preserving shared-engine/trip refactoring where necessary. Dedicated Lab migration/setup and worker deployment configuration must be scoped before implementation.
- Verification: focused `tests/evaluator*.test.ts` and `backend/tests/test_lab*.py`, SVG validation, shared-engine regression fixtures, replacement of obsolete Lab-only assertions in `tests/{pipelineSim,simulator,evaluation}.test.ts` where retired code requires it, and actual isolated backend/browser walkthroughs.
- Documentation: this plan, its reference image, `docs/TASKS.md`, PRD/TRD/UI guide for the hosted Lab exception, and README for runtime/configuration/asset/dependency declarations.
- Preserve daily operational UI, the shared hosted decision engine's normal behaviour and `src/types/*`. Old Lab-only implementation can be removed following the consumer audit; no legacy-Lab fallback is required.

## Definition of Done and verification

- A first-time evaluator can open the Lab, dock a preset lorry and dispatch a ready vehicle without manual product/rack setup or login.
- The application opens the new Lab; old Lab view components, imports and unconsumed Lab-only paths are removed. There is one supported Evaluator Lab experience.
- Every scene asset was generated and validated as a genuine standalone SVG before integration. The asset board and reference composition remain available for review; no embedded raster warehouse sprites or runtime JPEG backdrop are used.
- The default scene follows the supplied image, and all five templates have valid visual/graph alignment.
- Every placement, route, wait and exception has an inspectable real engine trace; exact shared-function fixtures agree between production adapters and Lab for identical inputs.
- The three physical loading positions have finite buffers and hard compatible-load limits; confirmed plus reserved shelf quantities never exceed capacity.
- One click authorises one simulated trip. Arrival and completion use virtual-time events; retried commands cannot duplicate dispatch or stock changes.
- Blocked routes, unavailable carts, infeasible goods, partial loads and API interruptions have visible recoverable states. No success state hides unfinished stock.
- A seeded pick wave updates actual shared-engine weights; the frozen comparison does not.
- Benchmarks execute on the hosted engine with paired inputs, real outcomes, reproducible provenance and no manual-click timing bias.
- Test session isolation, lab-token boundaries, denied access to live data/writers, command replay and concurrent-tab mutation conflicts with the real API/datastore, not only UI mocks.
- Verify the UI at 1440x900, 1366x768, 834px tablet and 390px mobile; test keyboard dispatch, focus, readable selected states, touch hit targets and reduced motion. Colours are accompanied by labels/icons.
- Keep `Simulated Data · Synthetic Warehouse Profile` visible, use the official header symbol, one meaningful lime word highlight and contrast-safe green success controls. Use task IDs and aggregate costs without worker rankings.
- Run `npm test`, `npm run build` and the backend pytest suite before any implementation commit/PR. Preserve regression thresholds for supported shared/daily features; replace tests tied exclusively to retired Lab behaviour with meaningful new-Lab coverage. Measure the new hosted benchmark budget independently. Record browser and isolation evidence separately from unit tests.

Planning validation: branch/worktree creation and attachment succeeded during the initial planning turn; required documents and relevant frontend/backend paths were inspected; the API health endpoint responded then. This update records a fresh replacement implementation and mandatory SVG-first asset production. No application/SVG production, tests or build were run for this documentation-only update.


## Implementation record

The user approved the SVG library and authorised the new Lab build. The replacement uses a fresh Lab root and removes both old Lab view components. It calls the shared Python engine through isolated `/api/lab` sessions. Actual datastore bootstrap is a dedicated SQLite file; no operational migration or live data access is needed. A single API process/machine is required until a shared Lab persistence adapter is introduced. Benchmark work runs in a bounded background thread, with persisted state and cancellation. Ephemeral default storage cannot preserve sessions across machine replacement; a dedicated durable file can be configured.

Motion uses segment/target-node checks and conservative whole-corridor claims. These are disclosed because they can serialize otherwise competing trips. Placement/routing/learning call the existing Python functions directly. Baseline calibration uses random/nearest/ABC-style placement with fixed rack-order/return tours; fixed rack-order is not labelled S-shape. The existing browser simulator modules remain consumers of independent shelf/storage regression tests, with no new Lab runtime import or legacy UI.

The first 60-combination preset sweep completed two delivery/pick waves for every case. The full real API benchmark completed 180 measured runs and 18 summaries; exports contain workload inputs and hashes, calibration, outcomes and assumptions. No production deployment or operational data changes have been made. Optional audit, sensitivity sweeps and the 500-parcel stress preset remain future extensions; the new default Lab exposes the limited presets requested by the user.

## Approved viewport and interaction revision

The later approved revision supersedes the manual-dispatch and three-scenario UI requirements above. Use the entire viewport beneath the app navigation, a collapsible floating settings panel on the right and playback/camera controls on the left. Fit the whole warehouse initially; wheel zoom follows the pointer and left-button drag pans. Server-produced per-tick motion frames animate continuously in the browser. Stop unlocks configuration; Pause keeps configuration locked. Prepared settings update immediately, with no Apply step. Independent Block an aisle, Machine crossing and Christmas next week checkboxes combine. Full carts and final partial carts dispatch automatically; rerouting still requires approval. The title is Test Omashu in simulation with a compact Simulated badge; full synthetic disclosure remains in details and results. Keep Simulation/Benchmarks navigation for now; a future View results action beside Run benchmarks could open a results drawer.

NEXUS Round 2 brief review: page 3 asks for a working mechanism, scenario response and labelled synthetic data; page 4 requires no evaluator installation and treats report/video as primary; page 7 asks for reproducible normal/stress tests, same-input baselines, measured results and limitations, and clear separation of simulated and real savings. Pages 8 allocates 30 marks to prototype and 20 to testing. No exact Lab layout or manual dispatch interaction is prescribed.

## Approved collision and outbound follow-up

The machine now follows a fixed graph patrol owned by the server. Its poses and forecast route feed the same Lab safety layer used before shared-engine routing/movement. Body clearance applies to movement and turns, with conservative serial forklift trips and safe machine backoff. Receiving automatically continues into an outbound pick/conveyor/worker-loading flow. Collect goods from racks and Bring another lorry remain, using the user-approved clearer labels. Start queues exact-configuration benchmarks for automatic background execution after Stop or completion. The simulation removes its title card, synthetic badge, queue banner, technical details and manual benchmark controls. Icon-only controls retain accessible labels. Technical methodology stays in TRD and results provenance.
