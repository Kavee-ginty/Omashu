# Daraz-Style Warehouse Intake, Sorting, Real-Time Floor Sync & Retrieval Pipeline — Design Specification

**Date:** 2026-12-08  
**Branch:** `sprint/daraz-warehouse-pipeline`  
**Status:** Ready for Final Approval (Builder-Checked)

---

## 1. Intent & Why

Omashu's module tests and simulation benchmarks pass, **but the live operational system (Vercel frontend + Fly.io FastAPI/PostgreSQL backend) has critical workflow holes** that make it unusable for real-world warehouse operations:

1. **Putaway bypasses workers:** Confirming putaway in `InventoryView` mutates `inventory` directly instead of dispatching physical putaway work to Floor Workers.
2. **No conveyor sorting or batching:** Receiving 500 packages today would force 500 separate 1-item trips across the warehouse, and every `tasks` row supports only a single bin.
3. **No real-time sync:** Workers do not receive live notifications when tasks arrive, carts fill, aisles close, or reroutes are approved.
4. **Manual single-SKU picks & un-wired learning:** Outbound picks require a supervisor to manually choose one source bin and one SKU at a time, and `POST /api/storage/learn` is never triggered from the UI.
5. **Evaluator disconnect:** The Evaluator Lab simulates synthetic waves separately from the real intake -> sort -> putaway -> retrieve workflow.

We will perfect the **live operational system first (Sprint A)**, verify it end-to-end against real scenarios (500-package night truck arrival -> scan -> zone-cart sort -> batched putaway -> real-time worker alerts -> order-driven multi-stop retrieval -> automatic Mycelium weight learning), and **then upgrade the Evaluator Lab (Sprint B)** so competition judges can watch and benchmark that exact lifecycle live in-browser.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Support a **500-package inbound night-truck workflow**: rapid barcode scanning on a conveyor belt (`1` scan per package or atomic multi-unit carton), immediate AI bin reservation + **Zone Staging Lane (`Z1` / `Z2` / `Z3`)** sort guidance, rolling carts with soft-cap auto-rollover (default `25` units/cart), and FIFO auto-dispatch as **sorted single-zone multi-stop Putaway Batch Tasks**.
- Support **Order-Based AI Pick Dispatch (Outbound Option 1)**: supervisor enters/imports multi-line customer orders (`Order Ref` + `SKU + Qty`), and the AI selects optimal open source bins (splitting across bins if needed), queues or assigns available workers, sequences multi-stop Shortest-Path tours, and tracks completion back to Dispatch.
- Provide **real-time floor synchronization & notifications** across devices (conveyor workstation <-> supervisor map <-> worker phones) via Server-Sent Events (`GET /api/stream`) backed by PostgreSQL `LISTEN/NOTIFY` with automatic client reconnect and fallback refresh.
- Trigger **automatic Mycelium `w_next` learning** (`learned_weights`) on the SKUs completed in each pick batch.
- Provide a **500-package layout capacity preset** (and keep `Edit Layout` resizing/adding racks) so default demo data never deadlocks at 2,160 units or fails on `XXL` items.
- In **Sprint B**, mirror the `Conveyor Scan -> Zone Cart Sort -> Batched Putaway -> Order Pick Retrieval` lifecycle inside the 100% client-side Evaluator Lab without breaking existing `tests/evaluation.test.ts` benchmarks (`< 5000ms`).

### Non-Goals
- No LLM API dependency (retain deterministic DMN rules + Mycelium math + regex auto-tagging + Dijkstra/Fish-schooling).
- No physical conveyor PLC/hardware integration or native mobile push notifications (in-app SSE live banners + audio chime + toast alerts).
- No worker performance scoring, leaderboards, or individual worker tracking (retain pseudonymous IDs and zone/task-type aggregation).

### Anti-Goals (Must Never Happen)
- **No 500 single-package trips:** Workers must never have to carry packages one by one across distant zones when a zone cart batch can combine them into a single sorted tour.
- **No mixed-pile re-sorting:** Scanning 500 items into one unsorted heap and making workers dig by ID afterwards is unacceptable; sorting happens *during* the scan via the 3 Zone staging lanes.
- **No double-booked bin capacity:** Live conveyor scans must account for *already-staged cart reservations* (`pending_inbound`) so package #400 isn't routed to a bin already promised to packages #12–#30.
- **No silent inventory mutation before shelving:** Stock enters confirmed `inventory` only when a worker confirms shelving at the target bin (or a supervisor explicitly confirms a `Spot Audit` correction).
- **No UI em-dashes/en-dashes** in rendered copy (`docs/UI_GUIDE.md`).

---

## 3. Constraints

- **Stack:** React 19 + TypeScript + Vite + Tailwind CSS (`src/`), FastAPI + `psycopg` pool + PostgreSQL (`backend/python/omashu/`), deployed on Vercel (frontend) and Fly.io (backend, `min_machines_running = 1`).
- **Auth & CORS:** Bearer session tokens in `sessionStorage` (`Authorization: Bearer <43-char token>`). Native browser `EventSource` cannot send `Authorization` headers, so SSE streaming on the frontend **must** use `fetch()` streaming (`ReadableStream`) so bearer tokens stay in headers and never appear in URL query strings.
- **Scale Limits:** Existing `models.py` caps `bins` at `max_length=600`, `segments` at `max_length=400`, `nodes` at `max_length=200`, and `listAll()` paginates `limit=100`. A 500-package batch (`500` `sort_cart_items`) and Daraz-scale rack expansion (`~48–120` bins) fit well inside those caps as long as list/intake endpoints paginate or aggregate cleanly.
- **Type Lock Override:** `AGENTS.md` marks `src/types/` locked for T01–T10; for Sprint A/B, shared type additions in `src/types/` will land first in a dedicated foundation step before parallel module/UI tasks.
- **Schedule Note:** Adds **Sprint A (Live Pipeline)** and **Sprint B (Evaluator Pipeline Replay)** beyond the original `T00`–`T10` tasks in `docs/TASKS.md`.

---

## 4. Approaches Considered

### Approach 1 — Full-Stack Pipeline + SSE Real-Time Sync + Evaluator Mirror *(Selected)*
- Add PostgreSQL tables (`003_intake_sort_batches.sql`) for intake manifests, zone staging carts (`Z1`, `Z2`, `Z3`), cart items with bin capacity reservations, customer orders, and multi-stop `task_stops`, plus `LISTEN/NOTIFY` SSE streaming (`GET /api/stream`).
- Upgrade `InventoryView`, `FloorWorkerView`, and `MapView` around real-time multi-stop batches and order-driven picks, and mirror the pipeline in Sprint B in `src/modules/routing/simulator.ts` & `EvaluatorSimView.tsx`.
- *Tradeoffs:* Touches PostgreSQL schema, FastAPI, `src/types/`, and all 3 live views, **but** guarantees persistent, atomic, multi-device real-time floor operations on Fly.io without losing state on browser refresh.

### Approach 2 — Client-Side Cart Grouping + Short Polling on Existing Single-Stop `tasks`
- Keep `001_warehouse.sql` unchanged, hold sort carts in browser memory until release, create 1 `POST /api/tasks` row per item, and poll every 3s.
- *Tradeoffs:* Smaller schema change, **but** loses staging state and pending bin reservations on refresh, creates 500 individual route-plan rows, and fails multi-scanner concurrency.

### Approach 3 — Pure Browser-Only Unification (`localStorage` / `BroadcastChannel`)
- Replace Fly.io API calls in Worker/Supervisor views with a browser-local TS engine.
- *Tradeoffs:* Zero backend changes, **but** breaks multi-device floor reality (conveyor PC and walking worker phones cannot share live state).

---

## 5. Sprint A Design — Live Operational Warehouse System

### 5.1 Database Schema (`backend/migrations/003_intake_sort_batches.sql`)

1. **`app_users` availability column *(Engineering Call)*:**
   - Add `available boolean NOT NULL DEFAULT true` to `app_users` so supervisor `Worker Unavailable` toggles persist across sessions/devices and govern FIFO auto-dispatch.
2. **`intake_manifests`**:
   - `id text PRIMARY KEY` (`MAN-...`), `label text NOT NULL`, `status text NOT NULL CHECK (status IN ('OPEN', 'CLOSED'))`, `cart_capacity integer NOT NULL DEFAULT 25 CHECK (cart_capacity > 0)`, `created_by uuid NOT NULL REFERENCES app_users(id)`, `created_at timestamptz NOT NULL DEFAULT now()`, `closed_at timestamptz`.
3. **`sort_carts`**:
   - `id text PRIMARY KEY` (`CRT-...`), `manifest_id text NOT NULL REFERENCES intake_manifests(id)`, `zone_id text NOT NULL CHECK (zone_id IN ('Z1', 'Z2', 'Z3'))`, `cart_number integer NOT NULL`, `status text NOT NULL CHECK (status IN ('FILLING', 'READY', 'DISPATCHED', 'COMPLETED'))`, `task_id text REFERENCES tasks(id)`, `created_at timestamptz NOT NULL DEFAULT now()`, `dispatched_at timestamptz`.
   - Partial unique index `(manifest_id, zone_id) WHERE status = 'FILLING'` ensures at most one active filling cart per zone lane.
4. **`sort_cart_items`**:
   - `id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, `cart_id text NOT NULL REFERENCES sort_carts(id)`, `sku_id text NOT NULL REFERENCES skus(id)`, `target_bin_id text NOT NULL`, `quantity integer NOT NULL CHECK (quantity > 0)`, `trace jsonb NOT NULL`, `scanned_at timestamptz NOT NULL DEFAULT now()`.
   - Pending inbound reservations include all items in `FILLING`/`READY` carts plus `PENDING` stops on active `putaway`/`move` tasks.
5. **`customer_orders` & `customer_order_lines`**:
   - `customer_orders`: `id text PRIMARY KEY`, `order_ref text NOT NULL`, `status text NOT NULL CHECK (status IN ('PENDING', 'DISPATCHED', 'COMPLETED', 'PARTIAL', 'CANCELLED'))`, `requested_worker_id uuid REFERENCES app_users(id)`, `created_by uuid NOT NULL REFERENCES app_users(id)`, `created_at timestamptz NOT NULL DEFAULT now()`, `completed_at timestamptz`.
   - `customer_order_lines`: `id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`, `order_id text NOT NULL REFERENCES customer_orders(id)`, `sku_id text NOT NULL REFERENCES skus(id)`, `quantity integer NOT NULL CHECK (quantity > 0)`.
6. **Multi-stop `tasks` & `task_stops` (backwards-compatible with `001` rows):**
   - Alter `tasks`: add `is_batch boolean NOT NULL DEFAULT false`, `order_id text REFERENCES customer_orders(id)`, `cart_id text REFERENCES sort_carts(id)`, `current_node_id text`; drop `NOT NULL` on `tasks.sku_id` and `tasks.quantity` and update the bin check constraint so `is_batch = true` rows leave `from_bin_id`/`to_bin_id`/`sku_id`/`quantity` nullable while single-stop rows obey original `001` rules. Keep `tasks.assigned_to uuid NOT NULL` *(Engineering Call: queued work lives on `READY` `sort_carts` and `PENDING` `customer_orders` until a free worker takes it)*.
   - **`task_stops`**:
     - `id text PRIMARY KEY` (`STP-...`), `task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE`, `stop_index integer NOT NULL`, `sku_id text NOT NULL REFERENCES skus(id)`, `bin_id text NOT NULL`, `quantity integer NOT NULL CHECK (quantity > 0)`, `status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'BLOCKED', 'SKIPPED'))`, `confirmed_at timestamptz`, `UNIQUE (task_id, stop_index)`.
   - `stock_movements`: drop unique index on `task_id`, add `stop_id text UNIQUE REFERENCES task_stops(id)` so both single-stop completions (unique `task_id` when `stop_id IS NULL`) and multi-stop confirmations (`stop_id`) remain idempotent.
7. **Real-time Postgres Notification:**
   - Every committed mutation calls `SELECT pg_notify('omashu_events', payload::text)` inside the transaction so SSE connections wake immediately after commit.

### 5.2 Backend Algorithms & Endpoints (`backend/python/omashu/`)

1. **Conveyor Scan (`POST /api/intake/manifests`, `GET /api/intake/manifests/active`, `POST /api/intake/manifests/{id}/scan`, `POST /api/intake/carts/{cart_id}/dispatch`, `POST /api/intake/manifests/{id}/close`)**:
   - **Atomic single-bin scan (User Choice 4A):** Under `locked(db)`, look up SKU by `barcode` (or return `404 SKU_NOT_FOUND` with `{ barcode }` so the UI can register the SKU inline and retry).
   - Compute `used[bin] = actual_inventory[bin] + pending_inbound_stops[bin] + staged_sort_cart_items[bin]`, and `pressure[zone]` from active tasks + filling cart counts.
   - Run DMN + Mycelium `rank(...)` with holiday uplift (`demand_for`) and `placement_weights`. Pick top bin (`ranked[0]`). If `ranked` is empty, return `409 NO_ELIGIBLE_BIN` with DMN rejection reasons.
   - Insert entire `quantity` into the zone's active `FILLING` cart (`sort_cart_items`) — never splitting a single scan across carts or bins.
   - **Soft-cap rollover (User Choice 4A):** If `cart_total_units >= manifest.cart_capacity` (e.g. `22/25 + 10 = 32 >= 25`), transition cart to `READY`, open empty `FILLING` cart (`cart_number + 1`) in that zone lane, and run FIFO auto-dispatch (`try_dispatch_queued_work`).
   - Return `{ item, targetBinId, zoneId, cart, rolledOverCart, rankedTop3 }` (carrying `Best Fit` / `Fast Access` / `Low Traffic` data and `S(i,l)` trace for the UI Sort Directive Card).
   - **Manifest close:** Transitions all non-empty `FILLING` carts to `READY` and runs `try_dispatch_queued_work`.

2. **Worker Availability Cap & FIFO Queue Drain *(Engineering Call — Q2)*:**
   - Each `available = true` worker can hold **at most `1` active batch task** (`status NOT IN ('completed', 'cancelled')`) from auto-dispatch (preventing 20 carts from piling onto one worker while others sit idle).
   - When `try_dispatch_queued_work(db)` runs (at cart rollover, manifest close, `POST /api/orders`, `POST /api/tasks/{id}/complete`, or `PATCH /api/workers/{id}/availability` when set `available = true`):
     - While an available worker has `0` active tasks and either a `READY` `sort_cart` or `PENDING` `customer_order` exists (FIFO by `created_at` / `dispatched_at`), assign the next work item to that worker (`route_plan` from `RECEIVING` for putaway carts, `DISPATCH` for customer orders, sequencing stops via Nearest-Neighbour + Dijkstra) and emit `task_assigned`.
     - If no worker is free, carts stay `READY` (`task_id = NULL`) and orders stay `PENDING` (`201 Created`, queued cleanly without error).

3. **Outbound Order-Based AI Pick Dispatch (`POST /api/orders`, `GET /api/orders`)**:
   - Input: `{ orderRef, lines: [{ skuId, quantity }], assignedTo?: UUID }`.
   - Under `locked(db)`:
     - Verify total unreserved open stock (`actual - outbound_reserved`) across bins in **open aisles** satisfies each requested line; otherwise return `409 INSUFFICIENT_STOCK` naming the short SKU.
     - For each line, deterministically allocate source bin(s) (splitting across multiple bins if needed, preferring bins in open aisles closest to `DISPATCH` / existing tour stops).
     - Persist `customer_orders` + `customer_order_lines` (`status = 'PENDING'`).
     - If `assignedTo` is given, check worker exists and `available = true` (else `409 WORKER_UNAVAILABLE`) and dispatch immediately; otherwise call `try_dispatch_queued_work(db)` so an available free worker gets the Nearest-Neighbour + Dijkstra sequenced multi-stop `pick` batch right away (or queues until free).

4. **Sequential 1-Tap Stop Confirmation, Rerouting & Scoped Weight Learning:**
   - **1-tap sequential stops (User Choice 2A):** Worker starts batch (`start` -> `'started'`), then confirms stops in ascending `stop_index` order (`POST /api/tasks/{id}/stops/{stop_id}/confirm` with `Idempotency-Key`), checking that no earlier `stop_index` is still `PENDING`. Confirming updates `inventory` (`+qty` putaway, `-qty` pick), writes `stock_movements(stop_id=...)`, updates `tasks.current_node_id` to that bin's `accessNodeId`, and emits `inventory_changed` + `task_updated`.
   - **Mid-batch blocked aisle auto-reassignment (User Choice 1A):**
     - Worker taps `Report blocked aisle` (`blockedAisleId`).
     - When supervisor calls `POST /api/approvals/{id}/review` with `approve`:
       - Inspect all remaining `PENDING` stops on that task. For any stop whose `bin_id` sits in a closed/blocked aisle (`aisleId == blockedAisleId` or unreachable from `current_node_id`):
         - *Putaway batch:* re-run `rank()` excluding closed/blocked aisles (accounting for current inventory + pending stops); if an alternate open bin fits, reassign `stop.bin_id` (even if in another zone). If zero bins fit anywhere, mark stop `BLOCKED`.
         - *Pick batch:* search open bins in open aisles holding sufficient unreserved stock for `(stop.sku_id, stop.quantity)` (preferring nearest to `current_node_id`); if found, reassign `stop.bin_id`. If none found, mark stop `BLOCKED`.
       - Re-sequence remaining `PENDING` stops via Nearest-Neighbour + Dijkstra starting from `current_node_id` (falling back to nearest open cross-aisle node if `current_node_id` was inside the blocked aisle), save updated `route` + `stop_index` order, transition task to `'assigned'` (or `'started'` resume-ready), and emit `task_rerouted` SSE alert.
   - **Batch completion & scoped `w_next` learning *(Engineering Call — Q3)*:**
     - `POST /api/tasks/{id}/complete` succeeds once no `PENDING` stops remain.
     - Marks `tasks.status = 'completed'`, updates linked `sort_cart` to `COMPLETED` or `customer_order` to `'COMPLETED'` (if all stops `CONFIRMED`) or `'PARTIAL'` (if any stop was `BLOCKED`/`SKIPPED`).
     - For `pick` batches, computes `learned_weights` **scoped only to the `sku_id`s present in that batch's `CONFIRMED` stops** (attributing batch `(travel_ms, wait_ms)` proportionally across those stops without applying `0.9` decay to unrelated SKUs in `placement_weights`), saves `placement_weights`, and sets `learned_at = now()`. (Global `0.9` wave decay remains only on explicit wave-level `/api/storage/learn`.)

5. **Real-Time SSE Stream (`GET /api/stream`) & Capacity Preset**:
   - `GET /api/stream`: authenticated `StreamingResponse` (`text/event-stream`) using a dedicated `psycopg` async/listener connection on `LISTEN omashu_events` + 15s keepalive heartbeats; emits `{ type, payload, timestamp }` so Supervisor and Worker UIs sync in real time.
   - Layout preset (`POST /api/layout/preset/daraz-500` or client `Edit Layout` helper calling `PUT /api/layout`): builds a 6-aisle / 3-zone expanded rack grid (e.g., `6` aisles × `8` bins = `48` bins × `150` maxCapacityUnits = `7,200` units total, covering `XXS`–`XXL` envelopes including dedicated `XXL` floor racks) so a 500-package truck fits comfortably.

### 5.3 Frontend Operational UI (`src/`)

1. **`src/api/client.ts` & `src/api/liveWarehouse.ts`**:
   - Add `subscribeWarehouseStream(onEvent)` using `fetch()` + `ReadableStream` (`Authorization: Bearer ...` header, exponential backoff reconnect, debounced `refresh` on events) plus a `liveAlerts` state array in `useLiveWarehouse`.
   - Expose actions: `startManifest`, `scanConveyorPackage`, `dispatchCart`, `closeManifest`, `releaseCustomerOrder`, `confirmTaskStop`, `toggleWorkerAvailability` (persisted via `PATCH /api/workers/{id}/availability`).
2. **`InventoryView.tsx` — Conveyor Intake & Lane Sort Station (User Choice 3A)**:
   - Remove the old direct `Mark put away` flow; replace the top intake card with **Night-Truck Conveyor Intake** (`Start Truck Manifest` / active manifest header, auto-focused barcode input + Camera + `Scan Sample Barcode` + `Quick Qty` default `1`).
   - Show the **Sort Directive Card** immediately on every scan: huge lime-highlighted **`LANE Z1 / Z2 / Z3`**, target bin **`A5-B02`**, **`Best Fit` / `Fast Access` / `Low Traffic`** badges, and collapsed **`"Why these bins?"`** (`S(i,l)` score breakdown).
   - Display **3 Live Zone Lane Cards (`Z1`, `Z2`, `Z3`)** with active cart fill progress (`19 / 25`), `Release Cart Now` button, and queued/dispatched cart pills.
   - Keep `50% Spot Audit` (`POST /api/inventory/corrections`) and paginated/searchable `Stock Ledger`.
3. **`FloorWorkerView.tsx` — Multi-Stop Batch Tour & Live Alerts (User Choice 2A)**:
   - Live top notification banner (plus optional Web Audio chime toggle) whenever `task_assigned`, `task_rerouted`, or `aisle_toggled` arrives via SSE.
   - Active batch card displays batch kind (`PUTAWAY BATCH · Cart Z3-01` or `PICK ORDER · ORD-104`), overall progress (`Stop 4 of 20`), current Dijkstra route preview, and the **ordered stop checklist** with a single concrete primary action on the current stop (`Put away at Bin A5-B02` / `Pick at Bin A5-B02`), plus `Wait`/`Resume`, `Report blocked aisle`, and final `Complete Batch`.
4. **`MapView.tsx` — Order-Based AI Pick Dispatch & 500-Pkg Rack Preset**:
   - Upgrade `Release Pick Order` to **`+ Release Customer Order`** (multiple `SKU + Quantity` lines, optional `Order Ref`, auto-selects bins and auto-assigns least-busy free worker by default with optional manual worker picker).
   - Persist `Worker Unavailable` toggles to the backend, show live cart/batch progress on the map, and add **`Load 500-Pkg Rack Preset`** inside `Edit Layout`.

---

## 6. Sprint B Design — Evaluator Lab Real-Time Pipeline Replay *(Build After Sprint A)*

*(Engineering Call — Q6)* Keep `createDefaultLayout()`, the 3 existing `BENCHMARK_SCENARIOS` (`normal`, `seasonal_surge`, `aisle_closure_crossing`), and `tests/evaluation.test.ts` (`< 5000ms`) untouched so existing benchmark baselines and CI remain stable:

1. Add **`daraz_night_intake`** as a dedicated **Pipeline Simulation Mode** in `src/modules/routing/simulator.ts` & `EvaluatorSimView.tsx` (auto-expanding to the 500-package layout preset when selected) so judges can watch all 4 stages tick-by-tick:
   - Conveyor Scan feed (`barcode -> AI bin + Zone Lane`),
   - 3 Zone Lane cart gauges (`Z1`, `Z2`, `Z3`, rolling over at `25` items),
   - Workers executing multi-stop Putaway & Customer-Order Pick tours with Fish-schooling yielding around machines and blocked aisles,
   - Live DMN / Mycelium `w_next` / `DecisionTrace` panel + 50% Spot Audit.
2. Add a dedicated **Inbound Pipeline Comparison Card** in `BenchmarkView.tsx` (`Zone-Lane Batched Putaway vs Unbatched 1-by-1 Putaway` on `daraz_night_intake`) without altering the existing 3 core benchmark tables.

---

## 7. Engineering Calls Made (Check While Reading)

1. **Worker auto-dispatch cap & queue (`§5.1(6)`, `§5.2(2)`):** Kept `tasks.assigned_to NOT NULL` and capped auto-dispatch at `1` active batch per `available = true` worker; excess `READY` carts and `PENDING` orders wait in their own tables and drain FIFO automatically when workers complete batches or toggle available.
2. **Scoped `w_next` learning (`§5.2(4)`):** Per-order batch completions update/decay `placement_weights` **only for the SKUs in that batch**, preserving `0.9` full-catalog decay solely for explicit wave-level `/api/storage/learn` runs.
3. **Sprint B isolation (`§6`):** Preserved `createDefaultLayout()` and the 3 existing benchmark scenarios/tests (`tests/evaluation.test.ts < 5000ms`), adding `daraz_night_intake` as a dedicated Simulator mode + separate Benchmark comparison card.
4. **SSE Auth (`§3`):** Used `fetch()` `ReadableStream` with `Authorization: Bearer` headers (rather than native `EventSource`) backed by Postgres `LISTEN/NOTIFY` so tokens never enter query URLs.
