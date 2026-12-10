# Omashu - UI Guide & Figma Handoff Contracts

**Figma Source of Truth:** [Reachwise - Landing Page Recreation](https://www.figma.com/design/f9MrL8bFDSuc22FbdZBIHY)  
**Breakpoints:** Desktop (`1440px`), Tablet (`834px`), Mobile (`390px`) - Light & Dark modes.

---

## 1. Brand, Tokens & Copy Rules

- **Header Logo:** Use `public/logos/omashu-symbol-transparent.png` (`32x28` inside a `40x36` tile; transparent in Light mode, white rounded backing in Dark mode).
- **Light-mode Success Contrast:** Use `color/mint/700` (`#1E6A49`, 6.54:1 contrast on white) with white `color/text/on-success` text/icons on Completed/Done/Low-Traffic badges.
- **Per-Word Lime Highlight:** Apply `App/Highlight Word` (lime fill + dark ink text, `0.16em` radius) **meaningfully once per screen** on the primary focal phrase/target (e.g., `working today?`, `Bin B04`, `12`, `Z2-A03-B04`, `14.8% faster`, `living networks`).
- **Copy Rules:**
  - **No em-dashes (`—`) or en-dashes** anywhere in UI copy, titles, labels, or badges. Use `-`, `·`, `:`, or `,`.
  - **No redundant helper text** (do not add "Click X to open Y" subtitles when cards/controls already make it obvious).
  - **Concrete warehouse language** for staff (e.g., `Start pick`, `I'm at Bin B04`, `Mark picked`, `Mark put away`, `Approve reroute`, `Why these bins?`).
- **Required Disclosure Badge:** Every Evaluator Lab screen and the Evaluator Lab role card must display:  
  `Simulated Data · Synthetic Warehouse Profile`

---

## 2. Screen Inventory & Figma Node IDs

### `00` Role Picker (`node-id=55-2`)
- **Light:** D `56-2` · T `56-77` · M `56-141` | **Dark:** D `56-230` · T `56-293` · M `56-356`
- Three responsive role cards: **Floor Worker**, **Supervisor**, **Evaluator Lab · NEXUS Demo** (clicking navigates straight to the workspace; header `Switch Role` and `Evaluator Lab` toggle allow 1-click switching).

### `01` Floor Worker (`node-id=18-2`)
- **Light:** D `57-2` · T `57-211` · M `57-393` | **Dark:** D `57-732` · T `57-915` · M `57-1098`
- **Unified Pick + Putaway feed** (`All` / `Pick` / `Putaway` chips) with pseudonymous task IDs (`TSK-1042`, no worker names/rankings).
- **Progressive Single Step Button:** `Start pick` -> `I'm at Bin B04` -> `Mark picked` / `Mark put away` -> `Picked` (plus secondary `Report blocked aisle`, sticky bottom dock on mobile). Zero simulation controls or raw equations.

### `02` Supervisor · Floor Map (`node-id=16-2`)
- **Live Map (Light):** D `59-2` · T `59-233` · M `59-440` | **Dark:** D `59-937` · T `59-1147` · M `59-1357`
  - 6-aisle / 3-zone / 2-cross-aisle interactive map (click aisle to close/reopen, worker & machine markers).
  - Unified **Needs Attention** sidebar (`Exceptions` & `Suggested Moves` tabs) with 1-sentence `"Why?"` + `Approve reroute` / `Approve stock move` / `Dismiss`.
- **Edit Layout ON (Light):** D `92-72` · T `92-591` · M `92-1021` | **Dark:** D `92-1491` · T `92-1885` · M `92-2281`
  - Top bar (`Editing Layout`, `Undo`, `Redo`, `Cancel`, `Save Layout`), 24px snap-to-grid, floating draggable tool dock (`Select`, `+ Rack`, `+ Aisle`, `+ Machine Track`, `Stations`), `Properties` inspector sidebar (bottom sheet on tablet/mobile), and inline connectivity warning (`App/Connectivity Banner`, `#532237` in Dark mode).

### `03` Supervisor · Inventory & Receiving (`node-id=17-2`)
- **Light:** D `60-2` · T `60-185` · M `60-344` | **Dark:** D `60-983` · T `60-1144` · M `60-1305`
- `+ Register Incoming Stock`, SKU/Bin stock table, `Run Spot Audit`.
- Putaway candidates show plain-English badges (`Best Fit`, `Fast Access`, `Low Traffic`) with `S(i,l)` collapsed inside `"Why these bins?"`.

### `04` Evaluator Lab · Simulation (`node-id=55-3`)
- **Light:** D `61-96` · T `61-363` · M `61-757` | **Dark:** D `61-1313` · T `61-1565` · M `61-1818`
- Playback bar (`Play / Pause / Step +1 tick`, `1x / 2x / 5x`), 3 scenario presets (`Normal`, `Seasonal Surge +30%`, `Aisle Closure + Machine Crossing`), 4 policy modes, and `Seed 10% Errors + Run 50% Audit`.

### `05` Evaluator Lab · Benchmarks (`node-id=19-2`)
- **Light:** D `62-2` · T `62-212` · M `62-402` | **Dark:** D `62-696` · T `62-886` · M `62-1076`
- 4 KPI comparison cards, Policy Ablation bar chart, Wave Learning Curve (`Coupled` vs. `Frozen Weights`), Reproducible Scenario Log table, and `Export CSV / JSON`.

### `06` Nature Lens Modal (`node-id=20-2`)
- **Desktop:** `66-631` (Light) / `66-1289` (Dark) | **Mobile:** `66-733` (Light) / `66-1829` (Dark)
- Mycelium & Fish Schooling cards, `"Where the analogy breaks down"` expander (`w_next`), and privacy disclosures.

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

Daily receiving, stock, audits and worker instructions use Aisle N · Rack N · Shelf N. The worker rack diagram is ordered top to bottom with Shelf 1 at the bottom and the active shelf highlighted. Arrival confirms the rack; Mark picked / Mark put away confirms the specific SKU/shelf stop. The editor supports 1-12 shelves, per-shelf capacity, status, handling units and service effort. Existing shelf identity is protected; restrict shelves instead of deleting their history.
