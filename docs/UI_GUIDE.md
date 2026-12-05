# Omashu — UI Guide & Component Contracts

**Note:** Visual screens will be supplied from Figma later. This guide defines the **brand tokens, screen inventory, and strict TypeScript prop contracts** so the UI can be dropped in without touching any simulation or agent logic.

---

## 1. Brand & Design Tokens

- **Logos:** Located in `logos/`:
  - `logos/omashu-full-transparent.png` (Navbar / Header)
  - `logos/omashu-symbol-transparent.png` (Favicon / Compact Badge)
  - `logos/omashu-wordmark-transparent.png` (Report / Footer)
- **Color Palette (aligned with Round 1 Proposal visuals):**
  - **Primary / Active Route (Teal/Forest):** `#0F5132` (brand green), `#0D9488` (worker route)
  - **Machine Path (Purple):** `#7C3AED` (dashed fixed route + machine marker)
  - **Warning / Reroute (Amber):** `#D97706` (yield/wait & revised routes)
  - **Blocked / Exception (Red):** `#B91C1C` (closed aisle, infeasible order, conflict)
  - **Surface & Text:** `#F8FAFC` (canvas), `#FFFFFF` (cards), `#0F172A` (primary text), `#64748B` (muted)
- **Required UI Badge:** Every simulation/benchmark screen must display a subtle, clear pill:  
  `Simulated Data · Synthetic Warehouse Profile`

---

## 2. Screen Inventory (4 Views)

### Screen 1: Retrieval Control & 2D Warehouse Map (`MapView`)
- **Left/Center (70%):** Interactive 2D SVG/Canvas map showing:
  - 6 aisles grouped into 3 zones (`Z1`, `Z2`, `Z3`), 2 cross-aisles, `RECEIVING` & `DISPATCH` stations.
  - Clickable aisle segments to toggle **Open / Blocked**.
  - Animated/stepped worker dots (teal) and line-following machines (purple) on fixed dashed tracks.
  - Active proposed route vs. previous route when rerouted.
- **Right Inspector (30%):**
  - **Pending Task Card:** Item ID, Location (`R03-B01`), Status (`route revised` / `waiting` / `active`).
  - **Why This Route? Card:** Plain-English `DecisionTrace` (e.g., *"Avoids blocked aisle A3; yields 4s at crossing C2 for Machine M1"*).
  - **Supervisor & Worker Actions:** `Approve / Review`, `Start`, `Arrived`, `Wait / Resume`, `Complete`, `Report Exception`.
  - **Quick Stress Controls:** `Simulate Surge (+30%)`, `Close Aisle`, `Mark Worker Unavailable`, `Step / Play / Reset`.

### Screen 2: Storage Adapter & Seasonal Planning (`StorageView`)
- **Incoming Stock Form:** SKU ID, Quantity, Handling Unit (`item | carton | pallet | roll`), Size Envelope (`XXS–XXL`), Expected Demand Surge multiplier.
- **Ranked Placement Recommendations:** Top 3–5 eligible bins with **Score Breakdown** (`w(i,z)`, `-a*q*D`, `-b*P`, `-c*M`) and DMN feasibility check badges (`Fit OK`, `Access OK`).
- **Mycelium Weight Heatmap:** Visual table/grid of `w[sku][zone]` updating after each completed wave (with a toggle for **Freeze Weights**).

### Screen 3: Inventory, Confirmations & Audit (`InventoryView`)
- **Stock Ledger:** Filterable table of bins, SKUs, quantities, and size envelopes.
- **Confirmation Log:** Timestamped `Start / Arrived / Complete / Wait` events (aggregated by zone/task type—no worker ranking).
- **50% Sample Audit Panel:** Inject 10% seeded location errors, run fixed 50% sample audit, and display accuracy improvement (`90% → ≥95%`).

### Screen 4: Benchmarks & Experiments (`BenchmarkView`)
- **Scenario Selector:** `Normal`, `Seasonal Surge (+30%)`, `Aisle Closure + Crossing`, or `Run All (10 Seeds)`.
- **Comparison Table:** Locked Baseline Champion vs. Adaptive Storage Only vs. Adaptive Retrieval Only vs. Coupled Omashu vs. Frozen-Weight Coupled.
  - Columns: Mean Completion Time (s), Aisle Waiting (s), Total Handling (person-min), Unfinished Orders, Crossing Conflicts / 100 entries.
- **Charts:** Bar/line comparisons + Wave Learning Curve (Coupled vs. Frozen Weights).
- **Export:** `Download JSON / CSV` button so exact numbers and charts can be placed into the Technical Report.

---

## 3. Component Prop Contracts (Do Not Break)

UI components must **only** import types from `src/types/` and accept callbacks/state from `App.tsx`:
- `MapViewProps`: `{ layout, simState, selectedTaskId, onToggleAisle, onStep, onPlayPause, onReset, onWorkerEvent, onApproveDecision }`
- `StorageViewProps`: `{ skus, bins, weights, freezeWeights, onToggleFreeze, onRequestPlacement, onConfirmPutaway }`
- `InventoryViewProps`: `{ stockRecords, events, auditResult, onSeedErrors, onRunAudit }`
- `BenchmarkViewProps`: `{ results, isRunning, onRunBenchmarks, onRunSensitivity, onExport }`
