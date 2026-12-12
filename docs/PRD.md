# Omashu — Product Requirements Document (PRD)

**Team:** Knurdz Tenzr  
**Competition:** NEXUS 2026 Ideathon — Round 2 (DEVELOP)  
**Hard Deadline:** Dec 14, 2026, 11:59 PM (Target Early Submission: Dec 13, 2026)  
**Grand Finale:** Dec 20, 2026 (Top 6 of 24 teams)

---

## 1. Product Vision & Problem Statement

**Problem:** Uncoordinated storage placement and retrieval dispatch create avoidable waiting, congestion, and worker–machine crossing conflicts in constrained warehouses—especially facilities running on paper records or basic spreadsheets.

**Evidence & Validation:**
- Grounded in a team member's 3-month part-time warehouse experience and a Nov 22, 2026 consultation with the Head of Engineering at **MAS Intimates – Slimline (Pvt) Ltd, Pannala**.
- Reported findings: paper stock records, workers loading/unloading line-following machines, workers and machines sharing corridors, and frequent aisle-entrance blockages (e.g., a recalled ~10-minute wait while carrying heavy fabric).
- **Evidence Boundary:** Slimline is a qualitative validation case only; no measured operational dataset was supplied. All Round 2 metrics use clearly labelled synthetic data and simulated timings.

**Product Goal:** Deliver a browser-hosted, zero-install **AI Decision Agent & Simulation Platform** that couples:
1. **Mycelium-inspired Storage Adapter** (adaptive SKU–zone placement preferences), and
2. **Fish-schooling Retrieval Coordinator** (congestion-aware routing + local yielding at shared crossings),  
while keeping human supervisors and workers in full control via explicit confirmations and approvals.

---

## 2. Target Users & Roles

| Role | Responsibilities in Omashu |
| :--- | :--- |
| **Warehouse Supervisor** | Maps racks, aisles, cross-aisles, restrictions, and optional fixed machine paths; enters seasonal demand surges; reviews & approves storage moves and exception reroutes. |
| **Receiving Staff** | Registers incoming goods (SKU ID, quantity, handling unit, XXS–XXL size envelope); requests placement recommendations; confirms actual storage location. |
| **Retrieval / Picking Worker** | Receives assigned pick tasks, route guidance, and "Why this route?" explanations; taps `Start`, `Arrived`, `Wait/Resume`, `Complete`, or `Report Problem`. |
| **Competition Evaluator (Reviewer)** | Opens the hosted browser URL with zero setup; tests Normal and Stress/Exception scenarios; inspects explainability traces and reproducible benchmark results vs. baseline. |

---

## 3. Core User Flows

0. **Role Selection & Workspace Separation:**
   - Start at `Role Picker` (`Floor Worker`, `Supervisor`, `Evaluator Lab · NEXUS Demo`) so daily staff see only clean operational tools while evaluators can jump straight into the sandbox in 1 click.
1. **Map & Restriction Setup (Preloaded + Drag-and-Drop `Edit Layout ON`):**
   - Load default Slimline-inspired test layout (1 zone, 6 aisles in 3 zones, 2 cross-aisles, 1-2 fixed machine paths) in 1 click.
   - Toggle aisle closures on the live map, or switch on `Edit Layout` to drag-and-drop racks/aisles/machine tracks on a 24px snap grid with `Properties` inspection and connectivity checks before saving.
2. **Barcode Scan, Stock Registration & Sample Audit:**
   - Scan item barcode via browser camera (`BarcodeDetector` + `@zxing/browser` fallback) or 1-click `Scan Sample Barcode` demo button to auto-fill SKU, handling unit, and `XXS-XXL` size envelope; staff only enters `Quantity` (and fallback fields if barcode is unknown).
   - Run a 50% sample audit against synthetic ground truth to reconcile seeded location errors (target: 90% -> >=95% accuracy).
3. **Storage Placement Recommendation (Auto Holiday & Season-Ready):**
   - Automatically fetch upcoming public holidays via Calendar API (with bundled offline fallback) + allow manual `+ Add High-Demand Event`.
   - Map holidays to pre-tagged / auto-tagged SKUs (no manual season-tag entry by staff) to compute `q(i)` demand uplift.
   - Storage Adapter filters infeasible slots (DMN rules) and ranks eligible bins using `S(i,l)`.
   - UI displays plain-English badges (`Best Fit`, `Fast Access`, `Low Traffic`) + collapsed `"Why these bins?"`; supervisor approves/confirms placement.
4. **Retrieval Coordination & Disruption Recovery:**
   - Release pick orders; Retrieval Coordinator sequences multi-stop picks (nearest-neighbour) and routes via Dijkstra + segment reservation table.
   - When an aisle closes or a line-following machine approaches a shared crossing, the coordinator proposes a wait or reroute with a plain-English `"Why this route?"` explanation.
   - Worker/simulator confirms `Start → Arrived → Complete` (or `Wait/Resume`), feeding observed travel and waiting costs back into the Storage Adapter (`w_next`).
5. **Reproducible Benchmark Runner:**
   - Run 10-seed comparisons across **Normal**, **Seasonal Surge**, and **Aisle Closure + Machine Crossing** scenarios comparing:
     - Locked Simple-Policy Champion (Baseline)
     - Adaptive Storage Only
     - Adaptive Retrieval Only
     - Coupled Omashu
     - Frozen-Weight Coupled (to isolate learning)
   - View & export charts/tables for the 5-page Technical Report.

---

## 4. Functional & Non-Functional Requirements

### Functional Requirements
- **FR-1:** Zero-install browser web app (deployable to Vercel/Netlify/GitHub Pages).
- **FR-2:** Preloaded default scenario so evaluators can test within 10 seconds of opening the link.
- **FR-3:** Explicit DMN-style feasibility & safety constraint checks before any scoring/routing.
- **FR-4:** Full simulation loop supporting 4–6 workers, 1–2 line-following machines, and 50–100 synthetic SKUs.
- **FR-5:** Built-in experiment runner producing 10-seed statistics (mean, spread/95% CI, unfinished orders, conflict exposure).
- **FR-6:** Clear `"Simulated / Synthetic Data"` badges on all simulated metrics and assumptions.

### Non-Functional Requirements
- **Privacy:** Aggregate durations and waits by zone and task type; **do not** rank or score individual workers; use pseudonymous task IDs.
- **Responsiveness:** 10-seed benchmark suite completes in < 5 seconds in-browser so evaluators can run it live.
- **Modularity:** Strict folder/interface separation across 4 workstreams so all 4 team members develop in parallel without merge conflicts.

---

## 5. Round 2 Scope Boundary

| In Scope (Build & Test) | Out of Scope (Deferred / Roadmap) |
| :--- | :--- |
| 2D map editor + preloaded 6-aisle/3-zone layout | Live WMS / ERP integration |
| Adaptive weights `w_next`, scoring `S(i,l)`, `epsilon=0.05` | Trained deep-learning demand forecasting |
| Nearest-neighbour + Dijkstra + local yielding | Physical robot/AGV control or live camera/IoT sensing |
| 10-seed benchmark runner + sensitivity + 50% audit | Offline mobile sync or production warehouse rollout |
| Interactive walkthrough & 5-min demo video | Automatic secondary pick-face & expiry rescue |


## Shelf-level operations (T17)

Shelf locations use Zone > Aisle > Rack > Shelf; Shelf 1 is the lowest storage shelf. Hosted daily operations persist shelf stock in FastAPI/Postgres. Physical sub-shelf positions are outside scope.

## T21: Replacement Evaluator Lab

At the user's explicit request, the new Lab replaces the earlier browser-only Lab. A browser renders approved original SVG artwork and controls an isolated synthetic session on the hosted FastAPI service. The exact Python placement, routing and learning functions used by supervisor receiving power its decisions. Internet access is required; evaluator login and local installation are not required.

Five preset warehouse layouts, four lorry-load presets and combinable situation checkboxes replace manual Lab layout editing and parameter-heavy forms. Three simulated forklift drivers automatically dispatch full and final partial carts, confirm rack/shelf stops and return. Reroutes require evaluator approval. Stop unlocks setup; paused runs stay locked. The main view includes docking, unloading, conveyor sorting, bounded queues, waits, blockage recovery and a seeded pick wave. All stock, tasks, reservations and learned weights belong to the synthetic session, separate from operational Postgres.

Hosted benchmarks compare identical paired seeded workloads, including two receiving/pick waves, against a baseline calibrated on separate seeds. The full suite includes storage/retrieval ablations, frozen learning and single-item trips. Three simulated actors are used consistently across these new Lab comparisons and disclosed in exports. Runtime is measured on the server; the older five-second browser-suite budget does not apply to this replacement. Unfinished work and timeouts remain visible. No performance improvement is assumed.

The latest evaluator iteration adds a fixed machine patrol driven by server telemetry and footprint clearance for all vehicles, followed by an automatic outbound collection/loading demonstration. A worker loads confirmed picked goods into the lorry. Start queues measured comparisons to run after the demo stops or completes. Simulation settings expose only presets, situation checkboxes, loading lanes and clearly named follow-up actions; detailed methodology belongs to Benchmarks exports and the report.

The default evaluator layout is Compact storage with fourteen racks. Visible roads follow the exact navigation graph and show closed/claimed sections. Independent forklift routes can move together; waiting is tied to actual route, footprint or machine conflicts.
