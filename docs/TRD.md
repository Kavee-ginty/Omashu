# Omashu — Technical Requirements Document (TRD)

**Team:** Knurdz Tenzr  
**Stack:** React 19 + TypeScript + Vite + Tailwind CSS + Vitest (100% client-side browser execution)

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
