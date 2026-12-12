# Omashu — Technical Requirements Document (TRD)

## T54 cross-zone pickup batching

Pickup uses one shared order queue. A rack's zone labels storage and learning;
it does not restrict which forklift may retrieve its goods. All Lab policies,
direct pickup runs and post-delivery rushes use the same six-unit dispatcher.
Up to six order rows compare every assignment to the available fleet; larger
queues use cheapest incremental trip effort and improving whole-batch merges.
The objective is estimated total fleet work: open-road travel, forecast waits,
shelf service/boarding and return unloading. Equal-cost plans prefer fewer carts.
This is a bounded heuristic for larger workloads, not a global fleet-optimality
claim. Additional trips are bounded by cart capacity and queued orders remain
reserved until assigned exactly once to a returning or idle cart.

Estimation filters closed/restricted shelves, size/handling mismatches, closed
roads and checkpoint-reported stopped footprints before costing routes. It uses
shared Dijkstra distances and temporal traffic forecasts. It neither grants
movement permission nor clears reservations. Existing route planning, explicit
reroute approval, checkpoint claims, machine windows and physical guards remain
the movement authority. Storage lane assignment and the live operational API are
unchanged. Per-zone storage journey forecasts remain planning approximations;
the pickup dispatcher chooses a cart from its actual current dock/checkpoint.

Dispatch traces expose batch units, covered zones and estimated effort. Benchmark
exports disclose the dispatcher and heuristic limits; its source participates
in simulationVersion so old pickup sessions/results cannot masquerade as the
new policy. Paired runs receive the same dispatcher and exact orders.

**Team:** Knurdz Tenzr  
**Stack:** React 19 + TypeScript + Vite + Tailwind CSS + Vitest. T21 Lab renders in-browser and calls the shared hosted Python decision engine.

---

## 1. Decision Agent Architecture (IBM Multi-Method Blueprint)

Following the *"Designing AI Decision Agents with DMN, Machine Learning & Analytics"* architecture, Omashu separates **deterministic policy/safety rules** from **adaptive scoring/routing** and **human-readable explanations**. Never use an opaque black-box model for warehouse routing or slot feasibility.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    LAYER 1: DETERMINISTIC RULES (DMN)                   │
│  • Hard Feasibility Table: stock >= qty, sizeEnvelope <= binMax,        │
│    bin.status == OPEN, aisle.status != CLOSED, capability match         │
│  • Segment Reservation & Clearance Table: machine timetable + buffer    │
│  • Outputs: Feasible Candidate Set + Explicit Rejection Reasons         │
└──────────────────────────────────┬──────────────────────────────────────┘
                                   │
                                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│               LAYER 2: ADAPTIVE & GRAPH ANALYTICS ENGINE                │
│  • Storage Adapter (Mycelium):                                          │
│      w_next = clip((1 - lambda)*w + eta*U/(1 + C), 0, 1), eps = 0.05    │
│      S(i,l) = w(i,z) - a*q(i)*D(l) - b*P(z) - c*M(i,l)                  │
│  • Retrieval Coordinator (Fish Schooling):                              │
│      Nearest-Neighbour stop sequencing + Dijkstra shortest path         │
│      Local yielding at segment/crossing entry (wait vs. replan)         │
└──────────────────────────────────┬──────────────────────────────────────┘
                                   │
                                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                  LAYER 3: EXPLAINABILITY & HUMAN CONTROL                │
│  • DecisionTrace attached to every placement & route recommendation     │
│  • "Why this route?" & score component breakdown (w, q*D, P, M)         │
│  • Supervisor approval for moves/exceptions; worker Start/Complete logs │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Mathematical & Algorithmic Specifications

### 2.1 Warehouse Graph Model (`src/types/warehouse.ts`)
- **Nodes:** Rack access points, cross-aisle intersections, `RECEIVING` dock, `DISPATCH` dock.
- **Edges (Segments):** Undirected or directed walkable/machine segments with `lengthMeters`, `capacity`, `isSharedCrossing`, and `status` (`OPEN` | `CLOSED`).
- **Line-Following Machines:** Fixed route (ordered list of segment IDs) + deterministic periodic timetable (`cycleSeconds`, `clearanceBufferSeconds`).

### 2.2 Storage Adapter — Mycelium Reinforcement & Decay (`src/modules/storage/`)
- **Nature Principle:** Cord-forming fungus *Phanerochaete velutina* strengthens productive, low-cost transport links and lets unused/costly links decay.
- **Where Analogy Breaks Down:** Fungal links grow/retract autonomously without labour; warehouse relocations require human effort and supervisor approval, and hard safety/fit rules cannot be overridden.
- **State:** Matrix `w[skuId][zoneId] ∈ [0, 1]`, initialized uniformly (e.g., `0.5`).
- **Wave Update Equation:**
  $$w_{\text{next}} = \text{clip}\Big((1 - \lambda) \cdot w + \eta \cdot \frac{U}{1 + C},\ 0,\ 1\Big)$$
  - `U`: SKU's fulfilled-request share from zone `z` during the wave (`0` if unused → pure decay `(1 - lambda)*w`).
  - `C`: Normalized confirmed task cost (travel + waiting time) for that SKU in zone `z`.
  - `lambda`: Decay rate (default `0.10`), `eta`: Reinforcement rate (default `0.25`).
- **Placement Scoring Equation:**
  $$S(i, l) = w(i, z) - a \cdot q(i) \cdot D(l) - b \cdot P(z) - c \cdot M(i, l)$$
  - First filter out all slots failing DMN feasibility rules (`sizeEnvelope`, `capacity`, `status`).
  - With probability `epsilon = 0.05`, pick a random eligible zone (exploration) to prevent placement lock-in; otherwise pick `argmax S(i, l)`.
  - `q(i)`: Normalized expected demand; `D(l)`: Normalized return distance from `l` to dispatch; `P(z)`: Active assignment pressure in zone `z`; `M(i,l)`: Relocation effort (`0` for new receiving, `> 0` for moving existing stock).
  - **Frozen-Weight Mode:** When `freezeWeights = true`, `w` is held constant while `q, D, P, M` still operate—isolating the exact contribution of learning.

### 2.3 Retrieval Coordinator — Fish-Schooling Local Yielding (`src/modules/routing/`)
- **Nature Principle:** Selective social interactions in schooling fish (separation & alignment) prevent collisions without centralized steering.
- **Where Analogy Breaks Down:** Workers can deviate from instructions and machines follow fixed tracks; local yielding is an advisory instruction, not a physical safety guarantee.
- **Algorithm:**
  1. **Stop Sequencing:** Nearest-neighbour heuristic over pending pick locations in an order.
  2. **Pathfinding:** Dijkstra's algorithm on the warehouse graph with nonnegative edge weights (penalizing `CLOSED` edges as `Infinity` and high-pressure segments).
  3. **Segment Reservation & Local Yielding:**
     - Maintain a `SegmentReservationTable` mapping `segmentId → [{ startT, endT, agentId, direction }]`.
     - At segment/crossing entry, check if the segment is occupied or a machine enters within `clearanceBufferSeconds`.
     - Compare `waitCost` (delay until segment clears) vs. `replanCost` (Dijkstra avoiding the occupied segment); choose the lower-cost feasible action and emit a `DecisionTrace`.

---

## 3. Benchmark & Evaluation Specification (`src/modules/evaluation/`)

### 3.1 Testbed Defaults
- **Layout:** 1 zone, 6 aisles grouped into 3 zones (`Z1`, `Z2`, `Z3`), 2 cross-aisles (`Receiving` & `Dispatch` ends).
- **Workload:** 50–100 synthetic SKUs (power-law/ABC demand), 4–6 workers, 1–2 line-following machines.

### 3.2 Policies Compared (Identical Seeds, Stock, Orders, Machine Timetables)
1. **Locked Simple-Policy Champion (Baseline):** Calibrate `{Random, Nearest-Open, ABC}` × `{S-Shape, Return}` + simple congestion-aware dispatcher on calibration seeds; lock the best baseline configuration.
2. **Adaptive Storage Only:** Mycelium `S(i,l)` + `w_next` paired with baseline routing.
3. **Adaptive Retrieval Only:** Baseline placement paired with Dijkstra + local yielding.
4. **Coupled Omashu:** Both mechanisms active with feedback loop.
5. **Coupled Omashu (Frozen Weights):** `freezeWeights = true` to isolate learning across waves.

### 3.3 Mandatory Scenarios (10 Seeds Each)
- **Scenario 1 — Normal Conditions:** Standard demand and open aisles.
- **Scenario 2 — Seasonal Demand Surge (Stress):** +30% order volume / shifted SKU demand concentration.
- **Scenario 3 — Aisle Closure & Shared Crossing (Exception):** 1 aisle closed mid-simulation + machine crossing conflicts.

### 3.4 Metrics & Provisional Targets
| Metric | Target |
| :--- | :--- |
| Mean order completion time | ≥ 10% lower than champion (95% paired CI > 0) |
| Total handling effort (person-minutes) | ≥ 5% fewer than champion at equal completion (includes relocations & confirmations) |
| Late-wave cost vs. frozen weights | ≥ 5% lower in late waves |
| Inventory accuracy (50% sample audit) | 90% initial (10% seeded errors) → ≥ 95% |
| Conflict exposure | Conflicting entry attempts per 100 crossings + conflict-induced waiting |
| Sensitivity sweeps (no retuning) | Travel/service times ±25%, machine headways ±25%, demand concentration low/high, `epsilon ∈ {0, 0.05, 0.10}` |

---

## 4. Repository Structure & Module Boundaries

To prevent merge conflicts across 4 developers, each module owns its own folder and communicates **only** through `src/types/`:

```
D:\Nexus\
├── docs/                  # PRD.md, TRD.md, UI_GUIDE.md, TASKS.md + Competition PDFs
├── logos/                 # Official Omashu PNG assets
├── src/
│   ├── types/             # LOCKED shared TypeScript interfaces (index.ts, warehouse.ts, agent.ts, eval.ts)
│   ├── data/              # Preloaded default warehouse, synthetic SKUs, seeded orders
│   ├── modules/
│   │   ├── layout/        # [W1] 2D map state, aisle closure, rack/machine editor helpers
│   │   ├── inventory/     # [W2] Stock CRUD, XXS-XXL rules, worker confirmations, 50% audit
│   │   ├── routing/       # [W3] Graph builder, Dijkstra, NN sequencing, segment reservation, sim tick
│   │   ├── storage/       # [W4] DMN feasibility filter, S(i,l) scoring, w_next learning, frozen mode
│   │   └── evaluation/    # [W4] Baseline champion, 10-seed runner, sensitivity sweeps, CSV/JSON export
│   ├── components/        # RolePicker, FloorWorkerView, MapView, InventoryView, EvaluatorSimView, BenchmarkView, NatureLensModal
│   └── App.tsx            # Shell navigation + shared state provider
└── tests/                 # Vitest unit & deterministic seed tests per module
```


## Shelf-level operations (T17)

Storage location IDs now identify individual shelves. Optional metadata supports legacy layouts until explicit supervisor setup. Shelf handling penalty = 0.1 * (1 + normalized demand) * min(1, configured service seconds / 30). Existing zone learning stays unchanged. Manual service presets [2, 1, 4] seconds for shelves 1, 2, 3 are synthetic, editable assumptions. Handling-unit eligibility is checked before scoring. Shelves share rack access nodes, have independent reservations, and add service effort to simulation. Python and TypeScript use the same penalty.

## T21 hosted SVG Lab architecture

The explicit user instruction to use the supervisor's actual hosted engine supersedes browser-only Lab execution. `lab_simulation.py` directly calls `engine.rank`, `slot_checks`, `demand_for`, `route_batch_stops` and `learned_weights_for_skus`. Production functions and operational defaults are unchanged. Lab trace adapters attach virtual timestamps; engine and simulator source hashes identify runs. Python placement has no epsilon exploration, so no epsilon control is exposed.

`lab_api.py` registers `/api/lab` routes on the existing service. It uses a dedicated SQLite file, never the operational Postgres pool. Schema creation is isolated to that file. Session capabilities, one-hour expiry, bounded retention, creation limits, revision checks, atomic mutations and idempotent retries protect concurrent sessions. The default file is ephemeral; configure `OMASHU_LAB_DB` on a durable volume for restart persistence. This implementation requires one API process/machine; multi-instance deployment needs a shared Lab store or explicit session affinity first.

The virtual scheduler advances docking, bounded conveyor flow, placement reservations, loading, dispatch, segment travel, shelf service, confirmations and dock return. Shelf occupancy includes goods reserved on the belt and in vehicles. Segment and target-node reservations plus conservative complete-corridor claims prevent opposing-vehicle deadlock. Timed machine crossing windows include a two-second entry buffer. A closure requires a validated open route and explicit evaluator approval. An available non-crossing detour is compared with waiting. These are synthetic advisory models, not physical vehicle safety guarantees.

Manifest order and random-baseline draws come only from frontend `createRng(seed)`. Full resolved workloads are persisted/exported. The catalogue, opening stock, virtual date, demand events, graph coordinates and service times are fixed synthetic inputs. Three vehicles, six handling units/cart and one metre/second movement are disclosed. Opening stock is four small cartons on Shelf 1 of each rack.

Benchmarks execute in a bounded background worker, outside the request-serving loop, with persisted progress, cancellation and interruption status. Baseline candidates are random/nearest/ABC-style placement crossed with fixed rack-order/return tours, calibrated on seeds 101/102 and locked before evaluation seeds 1-10. All candidates use the same feasibility/reservation checks. Fixed rack-order tours are not claimed to implement the earlier S-shape policy. The full suite uses separate correctly sized workloads for Normal, +30% Seasonal surge and Blocked aisle + crossing. Two waves expose learning/frozen differences. Student-t paired intervals use ten pairs. Timed-out durations are censored and must be read alongside unfinished work. Computation is capped at three minutes; no five-second hosted promise is made.

## Evaluator motion and outbound follow-up

The Lab machine is no longer a browser-only periodic sprite. Its fixed graph tour, actual pose, speed, waits and backing direction live in the isolated session. Shared Dijkstra constructs the tour. Before a forklift enters a segment, the Lab safety adapter forecasts the machine over the traversal and checks its current footprint as well. The renderer consumes server poses for forklifts, machine and loader. The live supervisor engine itself is unchanged; this is synthetic telemetry supplied to the Lab coordinator, not physical sensing or robot control.

Routes filter segments against checkpoint-reported stopped bodies. Swept axis-aligned bounds of the oriented SVG bodies check translations; sampled rotation checks precede turns. Claims cover the confirmed current leg only, including a 64-pixel turn envelope and the current body. Confirmed junction/rack/dock events release traversed prefixes; rack service retains its local apron. Subsequent legs and returns reacquire clearance. Forecast earliest-arrival search compares waiting with detours, but elapsed forecasts cannot release claims. Inaccessible later stops may be deferred while reachable work or a dock retreat clears space. Empty home bays are not phantom vehicles. Claims remain conservative between confirmations; this is not continuous location-aware fleet control.

Machine-controller observations are explicit synthetic inputs, with a fixed track outside dock turning aprons. Exact actor positions remain in physical guards and segment entry backstops, not cart route-selection inputs. `physicsGuardStops` reports turn/swept-body interventions, so completion alone must not be presented as zero-intervention safety proof. All policies share motion/admission rules. Operational rack-arrival persistence is independent of inventory confirmation, but live checkpoint admission remains disabled until resource/refuge mapping, durable transaction and restart verification are complete. No live migration/deployment is included.

Interactive delivery now continues into a deterministic outbound pick wave. Confirmed picked units travel back on forklifts, then the reverse conveyor. A worker walks to the conveyor, carries each ready carton into the lorry, and returns for more. Completion waits for outstanding cartons and the carried unit; loaded counts come from real synthetic pick confirmations. Outbound handling is included equally in benchmark durations and unfinished counts.

Start queues a paired benchmark for the exact selected configuration. The background job launches after completion, timeout or Stop so benchmark CPU work does not compete with the active animation. Results and provenance remain in Benchmarks and exports. No detailed report controls, synthetic badge, title card or queue banner remain in the simulation settings.

Benchmark effort minutes currently aggregate the configured fleet's forklift task clocks (travel, service and waits). The additional loader is included in end-to-end completion duration; its separate labour effort is not added to that forklift effort metric. This is a synthetic model limitation, not measured labour savings.

Marked-road revision (2026-12-12): the navigable graph is restricted to explicit aisle centre lines, cross aisles and required shelf access links. The scene paints that exact graph as edged roads with dashed centre markings, amber claimed routes and red closed segments. Compact storage is the default, using fourteen 90x220 vector racks instead of ten 110x255 racks. Machine patrol follows a genuine graph cycle to avoid dead-end loading/shelf spurs. Geometry caches reuse unchanged safety calculations without skipping checks.

Passed road sections are released after segment completion while swept-body checks protect the current corridor. The robot patrol follows a genuine cycle in the same graph, avoiding dead-end turnarounds. A 4800-second virtual cap accommodates two delivery/pick waves in the larger marked-road layouts; the independent 180-second server compute cap remains in force. No performance improvement is assumed.

### T23 evaluator setup follow-up

Ten deterministic aisle sites per layout are selectable in the sidebar or on-map, with at most four selected. Each site closes all parallel lanes in its visible corridor; all selected barriers are rendered. Prepared changes apply immediately; active and paused runs require Stop before setup changes. Choose 1-3 carts, with shelf zones assigned only to available carts. Simulation and paired calibration/evaluation use the same cart count.

Playback labels 1x/2x/5x map to actual rates 2/4/10; 30x maps to 30. Requests remain bounded to 30 ticks with intermediate animation frames. The warehouse uses an aria-label without an SVG title tooltip. Retrieval cart speech reads Package Picked.

Machine circuits exclude rack service and dock turning aprons. Tiny circuits below 10,000 square world pixels are rejected, and the machine starts in a static off-road refuge clear of all road segments and sampled turning footprints. It stays held until a fresh setup; this state is explained in settings and traces. No real-time worker location or elapsed-time release of cart claims is introduced.

### T25 run completion and browser history

Start now saves a browser-local run record, acknowledges dock/pick and queues its independent benchmark immediately. The dedicated synthetic-only benchmark VM has no operational credentials and does not share the simulation API CPU. The main API explicitly disables local benchmark execution. Existing benchmark jobs are never canceled by a new simulation. Report calibration progress and bound processing to 180 worker-thread CPU seconds / 900 wall seconds. These limits supersede the earlier three-minute wall budget.

IndexedDB stores compact run metadata separately from full reports. Each record includes exact settings, opening stock/learning, source hashes, kind, per-run observed deltas, outcome and manual interventions. Persist completed reports atomically; retain history across refresh/session expiry and future deployments on the same site origin. Capabilities only support fetching pending worker results for seven days and are stripped from exported records. Lost/interrupted jobs expose retry; blocked/quota-limited browser storage raises an explicit message. No report is silently evicted.

The small native dialog says Your run completed successfully. only after final outbound loading and the final displayed animation frame. See benchmarks opens that exact run, showing honest progress or failure when not ready. Stop/timeout do not show success. The Benchmarks tab lists saved runs and compares two configurations, separating observed simulation measurements from seeded experimental means. Delivery experiments repeat two delivery/retrieval waves; pick-only experiments repeat one retrieval wave from the captured opening state. Render the benchmark tab full-width without the warehouse setup overlay.

### T26 shared seasonal storage and evaluation

Operational storage and Lab scans call recommend_storage after hard eligibility. Actual cart-home outbound round trips and date-weighted forecast opportunity costs influence placement without reserving or mutating stock. Known remaining Lab cargo supplies the forecast; undeclared operational arrivals use one prospective unit per registered SKU. Custom synthetic shelves hold8 units. Paired awareness-on/off experiments copy the same validated opening stock and learned weights and use identical seeded cargo/orders, closures and fleet. Zone-matched rush queues support repeated six-unit trips. Custom seasonal comparisons run on the dedicated bounded benchmark worker, persist via T25 history, and report actual storing/rush costs as one paired scenario. Legacy ten-seed experiments remain separately identified. Source hashes, raw measurements and combined verification: docs/design/combined-release-verification.md.

### T27 direct pickup experiments

Pickup mode uses the seeded frontend manifest as a complete order (up to120 units), ordered by configured rush proximity. A deterministic synthetic fixture packs large items first into fitting racks with24-unit capacities, balancing occupancy. This is isolated setup stock, not a live placement recommendation. The existing zone-matched retrieval queue, six-unit cart limit, checkpoint claims, machine windows and explicit reroute approvals drive playback. Storing capacity/policy remains unchanged. Pickup worker trials use identical captured stock and exact SKU orders for all ten evaluation and two calibration seeds; regenerate no SKU IDs against captured stock. Requests mixing modes, orders or conditions are rejected. Missing requested stock fails before pickup begins. Unfinished counts include queued orders. Backend and browser history distinguish retrieval-only results from storing/seasonal experiments.
### T28 completion boundaries

For delivery/storing records, phase complete with the whole manifest scanned, no conveyor/held parcels and all carts back at loading completes the observed run without an outbound wave. Retrieval records still require final outbound loading. Benchmarks execute independently. Keep settled session/revision/tick evidence and reconcile it whenever saved history changes to avoid dropping completion during an IndexedDB acknowledgement race.
