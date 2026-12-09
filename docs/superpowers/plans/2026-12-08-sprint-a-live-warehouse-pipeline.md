# Sprint A: Live Daraz-Style Warehouse Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete live operational warehouse flow across Fly.io (FastAPI + PostgreSQL) and Vercel (React + TypeScript): conveyor barcode scanning with AI bin reservation and 3 Zone staging lanes, rolling cart auto-rollover and FIFO worker batch dispatch, 1-tap sequential multi-stop shelving and picking, automatic mid-batch blocked-aisle reassignment, scoped Mycelium weight learning, and SSE real-time synchronization.

**Architecture:** Extend PostgreSQL (`003_intake_sort_batches.sql`) with intake manifests, zone staging carts, pending-inbound bin reservations, multi-line customer orders, sequential `task_stops`, and `app_users.available`. Expose transactional FastAPI endpoints that emit `pg_notify('omashu_events', ...)` to an authenticated `GET /api/stream` SSE endpoint consumed by React via `fetch()` `ReadableStream`, updating `InventoryView`, `FloorWorkerView`, and `MapView` live across devices.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, `psycopg` + `psycopg_pool`, PostgreSQL (`LISTEN/NOTIFY`), React 19, TypeScript, Vite, Tailwind CSS, Vitest, `pytest` + `httpx` (dev test runner for backend).

**Spec:** [2026-12-08-daraz-warehouse-pipeline-design.md](file:///d:/Nexus/docs/superpowers/specs/2026-12-08-daraz-warehouse-pipeline-design.md)

## Global Constraints

- **No LLM APIs:** Use deterministic DMN rules, Mycelium $S(i,l)$ / $w_{\text{next}}$ math, regex auto-tagging (`inferSeasonTags` / `add_sku`), and Nearest-Neighbour + Dijkstra routing only.
- **No direct stock mutation before physical shelving:** Putaways enter `inventory` only when a worker confirms each stop (`POST /api/tasks/{id}/stops/{stop_id}/confirm`); `/api/inventory/corrections` stays strictly for `Spot Audit`.
- **DMN rules run before scoring/routing:** Size envelope (`XXS`–`XXL`), bin `OPEN` status, bin capacity (including `pending_inbound` cart items and active stops), and aisle open/connectivity checks cannot be bypassed.
- **Worker privacy:** Never rank or score individual workers; use pseudonymous labels (`Worker 1`, `Worker 2`, `TSK-...`) and balance auto-dispatch deterministically by fewest active tasks/stops.
- **UI copy rules (`docs/UI_GUIDE.md`):** Zero em-dashes (`—`) or en-dashes in UI text; concrete button verbs (`Put away at Bin ...`, `Pick at Bin ...`, `Release Cart Now`, `Complete Batch`); single `<HighlightWord>` per view; `#1E6A49` light-mode success badge contrast.
- **Auth & SSE:** Keep bearer tokens in `Authorization: Bearer` headers (`fetch()` stream, never URL query strings).
- **Branches & verification:** Never commit directly to `main` or `develop`; verify `npm test && npm run build` and backend `pytest` pass after changes.

## Review Focus

- **Pending-inbound reservation & concurrency:** Scanning packages concurrently or up to rack limits must never double-book a bin past `maxCapacityUnits`, and must return `409 NO_ELIGIBLE_BIN` once all fitting bins are full.
- **Soft-cap rollover & worker FIFO drain:** A multi-unit scan crossing `cart_capacity` (e.g., `22/25 + 10 = 32`) keeps the scan atomic in one cart/bin, immediately rolls the cart to `READY` and opens cart `#2`, and queues excess carts/orders cleanly when all workers already hold `1` active batch or are toggled unavailable — auto-dispatching FIFO when a worker finishes or becomes available.
- **Sequential stop confirmation & blocked-aisle reassignment:** Confirming `stop_index = 2` before `stop_index = 1` returns `409 INVALID_TASK_STATE`; repeating with the same `Idempotency-Key` returns the cached result; approving a blocked-aisle reroute reassigns affected `PENDING` stops to alternate open bins/stock (or marks `BLOCKED` and sets `customer_orders.status = 'PARTIAL'` when zero alternates exist) instead of failing `409 NO_OPEN_ROUTE`.
- **Scoped `w_next` learning:** Completing a `pick` batch updates `placement_weights` only for the SKUs in that batch's `CONFIRMED` stops without applying `0.9` decay to unrelated catalog SKUs.
- **SSE header auth & lifecycle safety:** `GET /api/stream` rejects missing/invalid `Authorization` headers (`401`), skips query-string tokens, notifies only after commit, and client stream teardown cleanly aborts on sign-out or unmount.

---

### Task 1: Shared Frontend Types & 500-Package Rack Capacity Preset

**Files:**
- Modify: `src/types/agent.ts`
- Modify: `src/modules/layout/editor.ts`
- Modify: `src/modules/layout/index.ts`
- Test: `tests/layout.test.ts`

**Interfaces:**
- Produces in `src/types/agent.ts`: `IntakeManifest`, `SortCart`, `SortCartItem`, `ScanDirective`, `CustomerOrderLineInput`, `CustomerOrder`, `TaskStop`, `WarehouseStreamEvent`
- Produces in `src/modules/layout/editor.ts`: `createDaraz500LayoutPreset(base?: WarehouseLayout): WarehouseLayout`

- [ ] **Step 1: Write failing tests for the 500-package layout preset**

Add to `tests/layout.test.ts`:
```ts
import { createDaraz500LayoutPreset, validateConnectivity } from '../src/modules/layout';

it('builds a connected Daraz 500-package preset with >= 7200 capacity and XXL bins', () => {
  const preset = createDaraz500LayoutPreset();
  expect(preset.bins.length).toBeGreaterThanOrEqual(48);
  const totalCapacity = preset.bins.reduce((sum, bin) => sum + bin.maxCapacityUnits, 0);
  expect(totalCapacity).toBeGreaterThanOrEqual(7200);
  expect(preset.bins.some((bin) => bin.maxEnvelope === 'XXL')).toBe(true);
  expect(validateConnectivity(preset).connected).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/layout.test.ts`
Expected: FAIL with `createDaraz500LayoutPreset is not a function` / import error.

- [ ] **Step 3: Add pipeline domain types to `src/types/agent.ts` and implement `createDaraz500LayoutPreset` in `src/modules/layout/editor.ts`**

In `src/types/agent.ts`, add:
- `IntakeManifest` (`id`, `label`, `status: 'OPEN' | 'CLOSED'`, `cartCapacity`, `createdAt`, `closedAt?`)
- `SortCartItem` (`id`, `skuId`, `skuName?`, `targetBinId`, `quantity`, `scannedAt`)
- `SortCart` (`id`, `manifestId`, `zoneId`, `cartNumber`, `status: 'FILLING' | 'READY' | 'DISPATCHED' | 'COMPLETED'`, `taskId?`, `totalUnits`, `items: SortCartItem[]`)
- `ScanDirective` (`item`, `targetBinId`, `zoneId`, `cart`, `rolledOverCart?`, `rankedTop3: PlacementScore[]`)
- `CustomerOrderLineInput` (`skuId`, `quantity`) and `CustomerOrder` (`id`, `orderRef`, `status: 'PENDING' | 'DISPATCHED' | 'COMPLETED' | 'PARTIAL' | 'CANCELLED'`, `lines: CustomerOrderLineInput[]`, `createdAt`)
- `TaskStop` (`id`, `stopIndex`, `skuId`, `skuName?`, `binId`, `quantity`, `status: 'PENDING' | 'CONFIRMED' | 'BLOCKED' | 'SKIPPED'`, `confirmedAt?`)
- `WarehouseStreamEvent` (`type`, `payload`, `timestamp`)

In `src/modules/layout/editor.ts`, implement `createDaraz500LayoutPreset(base = createDefaultLayout())`: clone `base` and expand each of the 6 aisles (`A1`–`A6`) to `8` open rack bins (`maxCapacityUnits = 150`, including `XXL` bins on bottom slots and `S/M/L/XL` across aisles, `48` bins total = `7,200` units capacity), preserving valid `accessNodeId`, grid snap coordinates, and machine paths; export from `src/modules/layout/index.ts`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/layout.test.ts && npx tsc -b`
Expected: PASS (`5/5` tests in `tests/layout.test.ts`, zero TS errors).

- [ ] **Step 5: Commit**

```bash
git add src/types/agent.ts src/modules/layout/editor.ts src/modules/layout/index.ts tests/layout.test.ts
git commit -m "feat(types,layout): add Sprint A pipeline types and Daraz 500-pkg layout preset"
```

---

### Task 2: Database Migration `003` & Backend Pydantic Models

**Files:**
- Create: `backend/migrations/003_intake_sort_batches.sql`
- Create: `backend/python/requirements-dev.txt`
- Create: `backend/tests/test_migrations.py`
- Modify: `backend/python/omashu/models.py`

**Interfaces:**
- Produces SQL tables/columns in `003_intake_sort_batches.sql`: `app_users.available`, `intake_manifests`, `sort_carts`, `sort_cart_items`, `customer_orders`, `customer_order_lines`, `tasks` (`is_batch`, `order_id`, `cart_id`, `current_node_id`), `task_stops`, `stock_movements.stop_id`
- Produces Pydantic models in `backend/python/omashu/models.py`: `ManifestCreate`, `ConveyorScan`, `OrderLineInput`, `OrderCreate`, `WorkerAvailability`

- [ ] **Step 1: Set up `backend/python/requirements-dev.txt` (`pytest>=8,<9`, `httpx>=0.27,<1`) and write failing migration test**

Create `backend/tests/test_migrations.py` (skipping cleanly with clear message if `TEST_DATABASE_URL` isn't set, OR running against local Postgres):
```python
import os
import unittest
from omashu.db import build_pool, migrate

@unittest.skipUnless(os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to run Postgres migration tests")
class Migration003Tests(unittest.TestCase):
    def test_003_tables_and_batch_constraints(self):
        with build_pool(os.environ["TEST_DATABASE_URL"]) as pool:
            migrate(pool)
            with pool.connection() as db:
                tables = {
                    r["table_name"]
                    for r in db.execute(
                        "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
                    )
                }
                for expected in (
                    "intake_manifests", "sort_carts", "sort_cart_items",
                    "customer_orders", "customer_order_lines", "task_stops",
                ):
                    self.assertIn(expected, tables)
```

- [ ] **Step 2: Run test to verify failure before migration exists**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_migrations.py -v` (with `TEST_DATABASE_URL` configured)
Expected: FAIL — missing `intake_manifests`, `sort_carts`, etc.

- [ ] **Step 3: Write `backend/migrations/003_intake_sort_batches.sql` and update `backend/python/omashu/models.py`**

In `003_intake_sort_batches.sql`:
- `ALTER TABLE app_users ADD COLUMN IF NOT EXISTS available boolean NOT NULL DEFAULT true;`
- Create `intake_manifests`, `sort_carts` (with `CREATE UNIQUE INDEX sort_carts_one_filling_per_zone ON sort_carts (manifest_id, zone_id) WHERE status = 'FILLING'`), `sort_cart_items`.
- Create `customer_orders` (`status IN ('PENDING', 'DISPATCHED', 'COMPLETED', 'PARTIAL', 'CANCELLED')`) and `customer_order_lines`.
- Alter `tasks`:
  - `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_batch boolean NOT NULL DEFAULT false;`
  - `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS order_id text REFERENCES customer_orders(id);`
  - `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS cart_id text REFERENCES sort_carts(id);`
  - `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS current_node_id text;`
  - Drop `NOT NULL` on `sku_id` and `quantity`; replace old bin `CHECK` constraint so `is_batch = true` rows permit `NULL` on `sku_id`/`quantity`/`from_bin_id`/`to_bin_id`, while `is_batch = false` preserves original `001` checks.
- Create `task_stops` (`id`, `task_id`, `stop_index`, `sku_id`, `bin_id`, `quantity`, `status IN ('PENDING', 'CONFIRMED', 'BLOCKED', 'SKIPPED')`, `confirmed_at`, `UNIQUE (task_id, stop_index)`).
- Alter `stock_movements`: drop unique constraint on `task_id`, add `stop_id text UNIQUE REFERENCES task_stops(id)`, and add partial unique index `CREATE UNIQUE INDEX stock_movements_single_task_unique ON stock_movements (task_id) WHERE stop_id IS NULL AND task_id IS NOT NULL;`.

In `models.py`: add `ManifestCreate(label: Name, cartCapacity: int = Field(default=25, ge=1, le=500))`, `ConveyorScan(barcode: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9-]{1,32}$")], quantity: Qty = 1)`, `OrderLineInput(skuId: Id, quantity: Qty)`, `OrderCreate(orderRef: Id | None = None, lines: list[OrderLineInput] = Field(min_length=1, max_length=200), assignedTo: UUID | None = None)`, and `WorkerAvailability(available: bool)`.

- [ ] **Step 4: Run migration test to verify pass**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_migrations.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/migrations/003_intake_sort_batches.sql backend/python/omashu/models.py backend/python/requirements-dev.txt backend/tests/test_migrations.py
git commit -m "feat(db): add migration 003 for intake manifests, sort carts, orders, and batch task stops"
```

---

### Task 3: Backend Batch Routing, Scoped `w_next` Learning & FIFO Auto-Dispatcher

**Files:**
- Modify: `backend/python/omashu/engine.py`
- Modify: `backend/python/omashu/warehouse.py`
- Test: `backend/tests/test_batch_engine.py`

**Interfaces:**
- Produces in `engine.py`:
  - `route_batch_stops(state, origin_node, bin_ids, avoid=None)` -> `{ fromNodeId, revision, pathNodeIds, totalMeters, orderedBinIds, trace }`
  - `learned_weights_for_skus(old, confirmed_stops, travel_ms, wait_ms)` -> `dict[str, dict[str, float]]`
- Produces in `warehouse.py`:
  - `pending_inbound_by_bin(db)` -> `Counter`
  - `try_dispatch_queued_work(db, state)` -> `list[dict]` (newly assigned tasks)

- [ ] **Step 1: Write failing unit tests for `route_batch_stops` and `learned_weights_for_skus` (plus FIFO worker cap test)**

Create `backend/tests/test_batch_engine.py`:
- `test_route_batch_stops_sequences_nearest_neighbour_and_returns_to_origin`: given `RECEIVING` + bins in `A6` and `A2`, verifies `orderedBinIds` visits nearest bin first and `pathNodeIds` starts and ends at `origin_node`, avoiding `blocked_aisle`.
- `test_learned_weights_for_skus_only_updates_batch_skus`: given `old = {"SKU-1": {"Z1": 0.5, "Z2": 0.5, "Z3": 0.5}, "SKU-UNRELATED": {"Z1": 0.8, "Z2": 0.5, "Z3": 0.5}}`, completing a batch with only `SKU-1` updates `SKU-1` and leaves `SKU-UNRELATED` exactly `0.8` (no `0.9` decay on unrelated SKUs).
- `test_fifo_auto_dispatch_respects_one_active_batch_per_available_worker`: with 2 workers (1 unavailable, 1 available) and 3 queued `READY` carts, verifies only 1 cart is dispatched to the available worker and the other 2 remain queued until completion or worker availability toggle.

- [ ] **Step 2: Run test to verify failure**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_batch_engine.py -v`
Expected: FAIL (`ImportError: cannot import name 'route_batch_stops'`).

- [ ] **Step 3: Implement `route_batch_stops`, `learned_weights_for_skus`, `pending_inbound_by_bin`, and `try_dispatch_queued_work`**

- `route_batch_stops`: Nearest-Neighbour greedy loop using `shortest(layout, current, avoid)` over unique target access nodes, sorting stops by `(visit_order, bin_id)`, plus return leg to `origin_node`. Raises `409 NO_OPEN_ROUTE` if any stop is unreachable.
- `learned_weights_for_skus`: aggregates `(sku_id, zone_id)` across `confirmed_stops`, distributes `(travel_ms, wait_ms)` proportionally across stop count, and updates **only** `sku_id in counts` using exact Mycelium formula `clip(0.9 * w + 0.25 * share / (1 + cost), 0, 1)`.
- `pending_inbound_by_bin(db)`: sums `quantity` from `sort_cart_items` in `FILLING`/`READY` carts plus `task_stops` (`status = 'PENDING'`) belonging to active `putaway`/`move` tasks.
- `try_dispatch_queued_work(db, state)`: finds `app_users WHERE role='worker' AND available=true` having `0` active (`status NOT IN ('completed', 'cancelled')`) tasks, and loops FIFO over `READY` `sort_carts` (`task_id IS NULL`) and `PENDING` `customer_orders` (ordered by creation time) creating `is_batch=true` `tasks` + `task_stops` rows and calling `pg_notify('omashu_events', ...)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_batch_engine.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/python/omashu/engine.py backend/python/omashu/warehouse.py backend/tests/test_batch_engine.py
git commit -m "feat(backend): add multi-stop batch routing, scoped Mycelium learning, and FIFO dispatcher"
```

---

### Task 4: Backend Conveyor Intake Scan, Cart Rollover & Customer Order Dispatch Endpoints

**Files:**
- Modify: `backend/python/omashu/warehouse.py`
- Modify: `backend/python/omashu/main.py`
- Test: `backend/tests/test_intake_and_orders.py`

**Interfaces:**
- Produces endpoints in `main.py`:
  - `POST /api/intake/manifests`, `GET /api/intake/manifests/active`, `POST /api/intake/manifests/{manifest_id}/scan`, `POST /api/intake/carts/{cart_id}/dispatch`, `POST /api/intake/manifests/{manifest_id}/close`
  - `POST /api/orders`, `GET /api/orders`
  - `PATCH /api/workers/{worker_id}/availability`, `POST /api/layout/preset/daraz-500`

- [ ] **Step 1: Write failing integration tests (including 500-item stress test & soft-cap rollover)**

Create `backend/tests/test_intake_and_orders.py`:
- `test_500_package_conveyor_scan_reserves_capacity_rolls_over_and_queues`: creates Daraz-500 preset layout + 20 mixed SKUs, opens manifest (`cartCapacity=25`), scans 500 units via `POST /api/intake/manifests/{id}/scan`, asserts:
  - Total units staged across all carts == `500`
  - No bin's `inventory + pending_inbound` exceeds `maxCapacityUnits`
  - Every `READY`/`DISPATCHED` cart contains items from a single `zone_id`
  - Active `FILLING` carts never exceed 1 per zone
- `test_soft_cap_rollover_atomic_multi_unit_scan`: fills cart to `22/25`, scans `quantity=10`, asserts cart becomes `READY` with `32` units, new empty cart `#2` opens in that zone, and `NO_ELIGIBLE_BIN` triggers when no single bin holds `quantity`.
- `test_customer_order_multi_bin_split_and_auto_worker_queue`: splits stock of one SKU across two bins (`5` + `5`), submits `POST /api/orders` requesting `8`, verifies AI allocates both bins (`5` + `3`), queues `PENDING` when all workers busy, and dispatches when worker frees up.

- [ ] **Step 2: Run tests to verify failure**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_intake_and_orders.py -v`
Expected: FAIL (`404` / missing endpoints).

- [ ] **Step 3: Implement intake, order dispatch, worker availability, and Daraz-500 layout endpoints + `pg_notify`**

- Implement `scan_conveyor_item` in `warehouse.py` under `locked(db)` using `actual + pending_inbound` capacity and `rank(...)` with holiday uplift (`seasonal_events`), atomic insertion into `sort_cart_items`, soft-cap rollover + new `FILLING` cart creation, `try_dispatch_queued_work`, and `pg_notify('omashu_events', ...)`.
- Implement `create_customer_order` in `warehouse.py` under `locked(db)` validating open-aisle unreserved stock across bins, deterministically selecting nearest/open bins (splitting across bins when needed), persisting `customer_orders` + `customer_order_lines`, and dispatching either to explicit `assignedTo` (rejecting `409 WORKER_UNAVAILABLE` if unavailable) or via `try_dispatch_queued_work`.
- Implement `PATCH /api/workers/{worker_id}/availability` (persisting `app_users.available` + calling `try_dispatch_queued_work` when set `true`), `GET /api/workers` returning `{ id, username, available }`, and `POST /api/layout/preset/daraz-500` validating & saving the 48-bin / 7,200-capacity layout.

- [ ] **Step 4: Run tests to verify pass**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_intake_and_orders.py -v`
Expected: PASS (including 500-item stress test).

- [ ] **Step 5: Commit**

```bash
git add backend/python/omashu/warehouse.py backend/python/omashu/main.py backend/tests/test_intake_and_orders.py
git commit -m "feat(api): implement conveyor intake scan, zone cart rollover, and AI customer order dispatch"
```

---

### Task 5: Sequential Stop Confirmation, Mid-Batch Reroute Reassignment & Auto-Learning

**Files:**
- Modify: `backend/python/omashu/warehouse.py`
- Modify: `backend/python/omashu/main.py`
- Test: `backend/tests/test_batch_execution.py`

**Interfaces:**
- Produces endpoint in `main.py`: `POST /api/tasks/{task_id}/stops/{stop_id}/confirm`
- Updates in `warehouse.py`: `public_task` (with `stops`, `isBatch`, `orderId`, `cartId`, `currentNodeId`), `review()` (mid-batch auto-reassignment on blocked aisle), `complete()` (batch completion + `PARTIAL` status + scoped `learned_weights_for_skus` + `try_dispatch_queued_work`)

- [ ] **Step 1: Write failing tests for sequential stop confirmation, idempotency, mid-batch rerouting, and completion**

Create `backend/tests/test_batch_execution.py`:
- `test_sequential_stop_confirm_enforced_and_idempotent`: verifies confirming `stop 2` while `stop 1` is `PENDING` raises `409 INVALID_TASK_STATE`; confirming `stop 1` updates `inventory` immediately and repeating with same `Idempotency-Key` is idempotent.
- `test_approve_reroute_reassigns_blocked_aisle_putaway_and_pick_stops`: worker reports `blockedAisleId='A3'` mid-batch with remaining stops in `A3`; supervisor approves reroute; verifies putaway stops reassign to alternate open bins, pick stops reassign to alternate open stock (or mark `BLOCKED` -> order becomes `PARTIAL` if none exist), and `route` avoids `A3`.
- `test_complete_pick_batch_triggers_scoped_learning_and_next_fifo_dispatch`: completing all stops updates `customer_orders.status = 'COMPLETED'`, updates `placement_weights` only for batch SKUs, stamps `learned_at`, and dispatches the next queued `READY` cart/order to that worker.

- [ ] **Step 2: Run test to verify failure**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_batch_execution.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `confirm_task_stop`, batch `review()`, batch `complete()`, and update `public_task`**

- Implement `confirm_task_stop` using `retry(..., f"confirm-stop:{task_id}:{stop_id}", key, ...)` under `locked(db)`: verify `task['status'] == 'started'`, verify earliest `PENDING` stop matches `stop_id`, apply stock delta (`+qty` putaway / `-qty` pick), record `stock_movements(stop_id=...)`, update `task_stops.status = 'CONFIRMED'`, update `tasks.current_node_id`, emit `inventory_changed` + `task_updated` via `pg_notify`.
- Update `review()` when `task['is_batch']`: iterate `PENDING` `task_stops`, reassign any stop whose bin is inside `blockedAisleId` or unreachable (`rank()` excluding closed/blocked aisles for putaway; nearest open alternate stock bin for picks; mark `BLOCKED` if none), re-sequence remaining `PENDING` stops via `route_batch_stops` from valid `current_node_id` (falling back to nearest open cross-aisle node if `current_node_id` is in `blockedAisleId`), set `status = 'assigned'`, emit `task_rerouted`.
- Update `complete()`: for `is_batch=true`, verify zero `PENDING` stops remain, mark `sort_cart` `COMPLETED` or `customer_order` `COMPLETED` (`PARTIAL` if any stop is `BLOCKED`/`SKIPPED`), run `learned_weights_for_skus` on `pick` batches, call `try_dispatch_queued_work(db, state)`, and emit `task_updated` via `pg_notify`.

- [ ] **Step 4: Run tests to verify pass**

Run: `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_batch_execution.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/python/omashu/warehouse.py backend/python/omashu/main.py backend/tests/test_batch_execution.py
git commit -m "feat(tasks): support sequential stop confirmation, blocked-aisle reassignment, and auto-learning"
```

---

### Task 6: Real-Time SSE Stream (`GET /api/stream`) & Frontend Live Sync Hook

**Files:**
- Modify: `backend/python/omashu/main.py`
- Modify: `src/api/client.ts`
- Modify: `src/api/liveWarehouse.ts`
- Modify: `src/api/inventory.ts`
- Test: `backend/tests/test_stream_auth.py`
- Test: `tests/liveStream.test.ts`

**Interfaces:**
- Produces endpoint in `main.py`: `GET /api/stream` (`text/event-stream`, header Bearer-token authenticated)
- Produces in `src/api/client.ts`: `streamEvents(path: string, onEvent: (ev: WarehouseStreamEvent) => void, signal: AbortSignal): Promise<void>`
- Produces in `src/api/liveWarehouse.ts`: pure `parseSseChunk`, `toWorkerFeedTask` (supporting batch stops), plus `useLiveWarehouse` actions (`startManifest`, `scanConveyorPackage`, `dispatchCart`, `closeManifest`, `releaseCustomerOrder`, `confirmTaskStop`, `toggleWorkerAvailability`, `applyDaraz500Preset`, `liveAlerts`, `dismissAlert`)

- [ ] **Step 1: Write failing backend auth test and frontend SSE/feed unit tests**

- `backend/tests/test_stream_auth.py`: assert unauthenticated `GET /api/stream` returns `401 AUTH_REQUIRED` and query-string `?token=...` without `Authorization` header returns `401`.
- `tests/liveStream.test.ts`: test `parseSseChunk` splitting multi-line `data: {...}\n\n` frames across partial TCP chunks, and `toWorkerFeedTask` converting a 3-stop putaway/pick batch API response into `WorkerFeedTask` with current active stop and ordered `stops`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/liveStream.test.ts` and `backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_stream_auth.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `GET /api/stream`, `fetch` `ReadableStream` SSE client, and `useLiveWarehouse` live actions**

- In `main.py`: implement `GET /api/stream` using `User` dependency (`Authorization: Bearer` required). Use a single shared `EventBroadcaster` (`asyncio.Queue` subscribers fed by one dedicated `psycopg.AsyncConnection(..., autocommit=True)` running `LISTEN omashu_events`, outside the `max_size=5` `ConnectionPool` so open browser tabs never exhaust API DB connections), yielding `data: {...}\n\n` events and `: keepalive\n\n` every `15s` until disconnect.
- In `src/api/client.ts`: implement `streamEvents` using `fetch()` with `Authorization: Bearer <token>`, `Accept: text/event-stream`, chunked `TextDecoder` parsing via exported `parseSseChunk`, and clean abort cleanup.
- In `src/api/liveWarehouse.ts`: subscribe to `/api/stream` whenever `session` is active (with exponential backoff reconnect + 150ms debounced `refresh(session)` on incoming events), push human-readable notifications into `liveAlerts` (`New Putaway Batch assigned`, `New Pick Order assigned`, `Route updated after blocked aisle`, `Aisle closed`), and expose all manifest/cart/order/stop/availability/preset actions.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/liveStream.test.ts && backend/python/.venv/Scripts/python.exe -m pytest backend/tests/test_stream_auth.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/python/omashu/main.py src/api/client.ts src/api/liveWarehouse.ts src/api/inventory.ts backend/tests/test_stream_auth.py tests/liveStream.test.ts
git commit -m "feat(realtime): add authenticated Postgres LISTEN/NOTIFY SSE stream and live warehouse hook"
```

---

### Task 7: Frontend UI — Conveyor Sort (`InventoryView`), Batch Worker (`FloorWorkerView`) & AI Order Dispatch (`MapView`)

**Files:**
- Modify: `src/components/InventoryView.tsx`
- Modify: `src/components/FloorWorkerView.tsx`
- Modify: `src/components/MapView.tsx`
- Modify: `src/components/mapHelpers.ts`
- Modify: `src/App.tsx`
- Create: `src/components/pipelineHelpers.ts`
- Test: `tests/pipelineHelpers.test.ts`

**Interfaces:**
- Produces in `src/components/pipelineHelpers.ts`: `getDirectiveBadges(candidate: PlacementScore, all: PlacementScore[]): string[]`, `validateOrderDraft(lines: CustomerOrderLineInput[], stock: StockRecord[], skus: SKU[]): { ok: true } | { ok: false; error: string }`, `formatBatchStopLabel(task: WorkerFeedTask, stop: TaskStop): string`
- Updates component props cleanly in `App.tsx`, `InventoryView.tsx`, `FloorWorkerView.tsx`, `MapView.tsx` (retaining clean light-mode styling, zero em/en-dashes, single `<HighlightWord>` per view)

- [ ] **Step 1: Write failing unit tests for pipeline UI helpers and order draft validation**

Create `tests/pipelineHelpers.test.ts`:
- `getDirectiveBadges` returns `['Best Fit', 'Fast Access', 'Low Traffic']` appropriately and never contains em-dashes or en-dashes.
- `validateOrderDraft` rejects empty lines, non-positive quantities, duplicate/invalid SKUs, and quantities exceeding total open stock; accepts multi-line valid orders without manual bin selection.
- `formatBatchStopLabel` emits `'Put away at Bin A5-B02'` for putaway and `'Pick at Bin A5-B02'` for pick.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/pipelineHelpers.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `pipelineHelpers.ts` and update `InventoryView`, `FloorWorkerView`, `MapView`, and `App.tsx`**

- **`InventoryView.tsx`**:
  - Replace the direct `Mark put away` panel with **Night-Truck Conveyor Intake**: open/close manifest bar (`Start Truck Manifest` with `cartCapacity = 25`, `Close Truck Manifest`), auto-focused barcode input + Camera (`InventoryBarcodeCamera`) + `Scan Sample Barcode` + `Quick Qty` (default `1`), inline `New SKU` form when `SKU_NOT_FOUND` returns `{ barcode }`.
  - Render **Sort Directive Card** showing `<HighlightWord>LANE Z{1|2|3}</HighlightWord>`, target `Bin ...`, `Best Fit / Fast Access / Low Traffic` `#1E6A49` badges, and collapsed `<details>Why these bins?</details>` with `S(i,l)` breakdown.
  - Render **3 Zone Staging Lane Cards (`Z1`, `Z2`, `Z3`)** showing active `FILLING` cart progress (`19 / 25`), `Release Cart Now` button, and queued/dispatched cart status chips; keep `Spot Audit` and `Stock Ledger` below.
- **`FloorWorkerView.tsx`**:
  - Render live SSE notification alert bar at top (with dismiss + optional subtle Web Audio chime toggle).
  - For batch tasks (`task.stops?.length`), display batch header (`Putaway Batch` / `Pick Order`), progress (`Stop 4 of 20`), current Dijkstra route preview + distance/ETA, ordered stop checklist (`PENDING`, `CONFIRMED`, `BLOCKED`), 1-tap primary action button on the current pending stop (`Put away at Bin ...` / `Pick at Bin ...`), `Wait`/`Resume`, `Report blocked aisle`, and `Complete Batch` once all stops are resolved. Preserve single-stop backward compatibility.
- **`MapView.tsx` & `App.tsx`**:
  - Replace/upgrade `Release Pick Order` into **`+ Release Customer Order`** (dynamic multi-line `SKU + Qty` list, optional `Order Ref`, auto-assign least-busy worker by default with optional override).
  - Persist `Worker Unavailable` toggles via `onToggleWorkerAvailability` (`PATCH /api/workers/{id}/availability`).
  - Add **Live Staging Carts** strip in live view and **`Load 500-Pkg Rack Preset`** button in `Edit Layout`.
  - Pass new `useLiveWarehouse` state/handlers in `App.tsx`.

- [ ] **Step 4: Run all frontend unit tests, build, and full backend test suite**

Run: `npm test && npm run build && backend/python/.venv/Scripts/python.exe -m pytest backend/tests/ -v`
Expected: All Vitest tests pass (`tests/evaluation.test.ts` still `< 5000ms`), `tsc -b && vite build` exits `0`, all backend `pytest` tests pass.

- [ ] **Step 5: Live E2E Smoke Test (Fly.io + Vercel / Local Full-Stack)**

- Deploy `003` migration + FastAPI update to Fly.io and Vite build to Vercel (or verify against local Postgres + Uvicorn + Vite).
- Run the 500-unit night-truck verification walkthrough across Supervisor (`Inventory` -> `Floor Map`) and 2 `Floor Worker` sessions in separate browser tabs/incognito windows: verify real-time SSE alerts, cart rollovers, sequential stop confirmations, mid-batch blocked-aisle auto-reassignment, customer order multi-stop picking, and automatic `placement_weights` update.

- [ ] **Step 6: Commit & Open PR into `develop`**

```bash
git add src/ tests/ docs/
git commit -m "feat(live-ops): complete conveyor sort, batch putaway/pick, SSE real-time sync, and AI order dispatch"
```
