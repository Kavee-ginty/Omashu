from collections import Counter
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import unittest
from uuid import uuid4

from omashu.db import Error
from omashu.engine import (
    learned_weights_for_skus,
    rank,
    route_batch_stops,
    shortest,
    station,
)
from omashu.warehouse import (
    allocate_order_stops,
    notify_event,
    pending_inbound_by_bin,
    stock,
    try_dispatch_queued_work,
)


DEMO = json.loads(
    (Path(__file__).resolve().parents[1] / "python" / "omashu" / "demo.json").read_text(encoding="utf-8-sig")
)

VALID_TASK_STATUSES = {"assigned", "started", "waiting", "arrived", "blocked", "completed", "cancelled"}


def _unwrap(value):
    return value.obj if hasattr(value, "obj") else value


class FakeCursor:
    def __init__(self, rows=None, rowcount=0):
        self._rows = list(rows or [])
        self.rowcount = rowcount

    def fetchone(self):
        return deepcopy(self._rows[0]) if self._rows else None

    def fetchall(self):
        return deepcopy(self._rows)

    def __iter__(self):
        return iter(deepcopy(self._rows))


class FakeWarehouseDB:
    """In-memory psycopg dict_row-compatible DB covering 001 + 003 tables for unit tests."""

    def __init__(self):
        self.app_users = []
        self.inventory = []
        self.sort_carts = []
        self.sort_cart_items = []
        self.customer_orders = []
        self.customer_order_lines = []
        self.tasks = []
        self.task_stops = []
        self.task_events = []
        self.notifications = []
        self._seq = 0

    def _next_id(self):
        self._seq += 1
        return self._seq

    def execute(self, sql, params=()):
        params = tuple(_unwrap(p) for p in (params or ()))
        norm = re.sub(r"\s+", " ", sql).strip()
        lower = norm.lower()

        if lower.startswith("select * from intake_manifests where id ="):
            return FakeCursor([])
        if lower == "select id, item from skus":
            return FakeCursor([{"id": sku["id"], "item": {**sku, "sizeEnvelope": "XXS"}} for sku in DEMO["skus"]])

        if lower.startswith("select pg_notify("):
            channel, payload = "omashu_events", params[0]
            self.notifications.append((channel, payload))
            return FakeCursor([], rowcount=1)

        if "from sort_cart_items" in lower and "join sort_carts" in lower:
            allowed_statuses = ("FILLING", "READY")
            ready_cart_ids = {c["id"] for c in self.sort_carts if c["status"] in allowed_statuses}
            sums = Counter()
            for item in self.sort_cart_items:
                if item["cart_id"] in ready_cart_ids:
                    sums[item["target_bin_id"]] += item["quantity"]
            rows = [{"bin_id": bin_id, "qty": qty} for bin_id, qty in sorted(sums.items())]
            return FakeCursor(rows, rowcount=len(rows))

        if "from task_stops" in lower and "join tasks" in lower and "group by ts.bin_id" in lower:
            except_task = params[0] if params else None
            active_tasks = {
                t["id"]: t
                for t in self.tasks
                if t["kind"] in ("putaway", "move")
                and t["status"] not in ("completed", "cancelled")
                and t["id"] != except_task
            }
            sums = Counter()
            for stop in self.task_stops:
                if stop["status"] == "PENDING" and stop["task_id"] in active_tasks:
                    sums[stop["bin_id"]] += stop["quantity"]
            rows = [{"bin_id": bin_id, "qty": qty} for bin_id, qty in sorted(sums.items())]
            return FakeCursor(rows, rowcount=len(rows))

        if "from task_stops" in lower and "join tasks" in lower and "ts.sku_id, ts.bin_id, ts.quantity" in lower:
            except_task = params[0] if params else None
            active_tasks = {
                t["id"]: t
                for t in self.tasks
                if t["kind"] in ("pick", "move")
                and t["status"] not in ("completed", "cancelled")
                and t["id"] != except_task
            }
            rows = [
                {"sku_id": s["sku_id"], "bin_id": s["bin_id"], "quantity": s["quantity"]}
                for s in self.task_stops
                if s["status"] == "PENDING" and s["task_id"] in active_tasks
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if lower == "select * from inventory where quantity>0":
            rows = [r for r in self.inventory if r["quantity"] > 0]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select * from tasks where status not in ('completed','cancelled')"):
            except_task = params[0] if params else None
            rows = [
                t
                for t in self.tasks
                if t["status"] not in ("completed", "cancelled") and t["id"] != except_task
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if "from app_users" in lower and "role = 'worker'" in lower and "available = true" in lower:
            busy_workers = {
                t["assigned_to"] for t in self.tasks if t["status"] not in ("completed", "cancelled")
            }
            rows = sorted(
                [
                    {"id": u["id"], "username": u["username"]}
                    for u in self.app_users
                    if u["role"] == "worker" and u["available"] and u["id"] not in busy_workers
                ],
                key=lambda u: (u["username"], str(u["id"])),
            )
            return FakeCursor(rows, rowcount=len(rows))

        if "from sort_carts where status = 'ready' and task_id is null" in lower:
            rows = sorted(
                [c for c in self.sort_carts if c["status"] == "READY" and c["task_id"] is None],
                key=lambda c: (c["created_at"], c["cart_number"], c["id"]),
            )
            return FakeCursor(rows, rowcount=len(rows))

        if "from customer_orders where status = 'pending'" in lower:
            rows = sorted(
                [o for o in self.customer_orders if o["status"] == "PENDING"],
                key=lambda o: (o["created_at"], o["id"]),
            )
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select * from sort_cart_items where cart_id"):
            cart_id = params[0]
            rows = sorted(
                [i for i in self.sort_cart_items if i["cart_id"] == cart_id],
                key=lambda i: i["id"],
            )
            return FakeCursor(rows, rowcount=len(rows))

        if "from customer_order_lines where order_id" in lower:
            order_id = params[0]
            rows = sorted(
                [line for line in self.customer_order_lines if line["order_id"] == order_id],
                key=lambda line: line["id"],
            )
            return FakeCursor(
                [{"sku_id": line["sku_id"], "quantity": line["quantity"]} for line in rows],
                rowcount=len(rows),
            )

        if lower.startswith("insert into tasks"):
            (
                task_id,
                kind,
                sku_id,
                quantity,
                from_bin_id,
                to_bin_id,
                assigned_to,
                order_ref,
                status,
                route,
                is_batch,
                order_id,
                cart_id,
                current_node_id,
            ) = params
            assert status in VALID_TASK_STATUSES, f"Invalid task status: {status}"
            if not is_batch:
                assert sku_id is not None and quantity is not None
            row = {
                "id": task_id,
                "kind": kind,
                "sku_id": sku_id,
                "quantity": quantity,
                "from_bin_id": from_bin_id,
                "to_bin_id": to_bin_id,
                "assigned_to": assigned_to,
                "order_ref": order_ref,
                "status": status,
                "route": route,
                "is_batch": is_batch,
                "order_id": order_id,
                "cart_id": cart_id,
                "current_node_id": current_node_id,
                "created_at": datetime.now(timezone.utc),
                "started_at": None,
                "wait_started_at": None,
                "travel_ms": 0,
                "wait_ms": 0,
                "completed_at": None,
                "completed_zone": None,
                "learned_at": None,
            }
            self.tasks.append(row)
            return FakeCursor([row], rowcount=1)

        if lower.startswith("insert into task_stops"):
            stop_id, task_id, stop_index, sku_id, bin_id, quantity, status = params
            assert status in {"PENDING", "CONFIRMED", "BLOCKED", "SKIPPED"}
            assert not any(s["task_id"] == task_id and s["stop_index"] == stop_index for s in self.task_stops)
            row = {
                "id": stop_id,
                "task_id": task_id,
                "stop_index": stop_index,
                "sku_id": sku_id,
                "bin_id": bin_id,
                "quantity": quantity,
                "status": status,
                "confirmed_at": None,
            }
            self.task_stops.append(row)
            return FakeCursor([row], rowcount=1)

        if lower.startswith("update sort_carts set status = 'dispatched'"):
            task_id, cart_id = params
            count = 0
            for cart in self.sort_carts:
                if cart["id"] == cart_id:
                    cart["status"] = "DISPATCHED"
                    cart["task_id"] = task_id
                    cart["dispatched_at"] = datetime.now(timezone.utc)
                    count += 1
            return FakeCursor([], rowcount=count)

        if lower.startswith("update customer_orders set status = 'dispatched'"):
            (order_id,) = params
            count = 0
            for order in self.customer_orders:
                if order["id"] == order_id:
                    order["status"] = "DISPATCHED"
                    count += 1
            return FakeCursor([], rowcount=count)

        if lower.startswith("insert into task_events"):
            task_id, action, actor_id, note = params
            self.task_events.append(
                {
                    "id": self._next_id(),
                    "task_id": task_id,
                    "action": action,
                    "actor_id": actor_id,
                    "note": note,
                    "occurred_at": datetime.now(timezone.utc),
                }
            )
            return FakeCursor([], rowcount=1)

        raise NotImplementedError(f"FakeWarehouseDB does not support SQL: {norm}")


def make_state(revision=1):
    return {"layout": deepcopy(DEMO["layout"]), "revision": revision}


class BatchEngineTests(unittest.TestCase):
    def test_route_batch_stops_sequences_nearest_neighbour_and_returns_to_origin(self):
        state = make_state(revision=4)
        route = route_batch_stops(state, "RECEIVING", ["A6-B01", "A2-B01", "A2-B01", "A2-B03"], avoid="A3")

        self.assertEqual(route["fromNodeId"], "RECEIVING")
        self.assertEqual(route["revision"], 4)
        self.assertEqual(route["blockedAisleId"], "A3")
        # A2 bins share MID_A2 (30m from RECEIVING) vs A6 bin at MID_A6 (70m from RECEIVING);
        # within MID_A2 stops sort alphabetically by bin_id.
        self.assertEqual(route["orderedBinIds"], ["A2-B01", "A2-B03", "A6-B01"])
        self.assertEqual(route["pathNodeIds"][0], "RECEIVING")
        self.assertEqual(route["pathNodeIds"][-1], "RECEIVING")
        self.assertLess(route["pathNodeIds"].index("MID_A2"), route["pathNodeIds"].index("MID_A6"))
        self.assertNotIn("MID_A3", route["pathNodeIds"])
        self.assertEqual(route["totalMeters"], 164)
        self.assertEqual(route["trace"]["ruleChecksFailed"], [])
        self.assertIn("GRAPH_REACHABLE", route["trace"]["ruleChecksPassed"])

    def test_route_batch_stops_raises_409_when_stop_unreachable(self):
        state = make_state()
        with self.assertRaises(Error) as ctx:
            route_batch_stops(state, "RECEIVING", ["A2-B01", "A3-B01"], avoid="A3")
        self.assertEqual(ctx.exception.status, 409)
        self.assertEqual(ctx.exception.code, "NO_OPEN_ROUTE")

        # Also fail when segments on the layout itself are CLOSED.
        for seg in state["layout"]["segments"]:
            if seg.get("aisleId") == "A4":
                seg["status"] = "CLOSED"
        with self.assertRaises(Error) as closed_ctx:
            route_batch_stops(state, "RECEIVING", ["A4-B01"])
        self.assertEqual(closed_ctx.exception.status, 409)
        self.assertEqual(closed_ctx.exception.code, "NO_OPEN_ROUTE")

    def test_learned_weights_for_skus_only_updates_batch_skus(self):
        old = {
            "SKU-1": {"Z1": 0.5, "Z2": 0.5, "Z3": 0.5},
            "SKU-UNRELATED": {"Z1": 0.8, "Z2": 0.5, "Z3": 0.5},
        }
        snapshot = deepcopy(old)

        updated = learned_weights_for_skus(
            old,
            confirmed_stops=[{"sku_id": "SKU-1", "zone_id": "Z1"}],
            travel_ms=60_000,
            wait_ms=0,
        )

        # Input dict must not be mutated.
        self.assertEqual(old, snapshot)
        # Unrelated SKU preserves exact float equality without 0.9 decay.
        self.assertEqual(updated["SKU-UNRELATED"]["Z1"], 0.8)
        self.assertEqual(updated["SKU-UNRELATED"]["Z2"], 0.5)
        self.assertEqual(updated["SKU-UNRELATED"]["Z3"], 0.5)
        # SKU-1: 1 stop takes 60s -> cost=1.0 -> Z1 = 0.9*0.5 + 0.25*1/(1+1) = 0.575; Z2/Z3 = 0.45.
        self.assertEqual(updated["SKU-1"], {"Z1": 0.575, "Z2": 0.45, "Z3": 0.45})

        # Multi-stop batch distributes time proportionally across stops and clips to [0, 1].
        multi = learned_weights_for_skus(
            {"SKU-HOT": {"Z1": 0.95, "Z2": 0.2, "Z3": 0.2}, "SKU-IDLE": {"Z1": 0.9, "Z2": 0.1, "Z3": 0.1}},
            confirmed_stops=[
                {"sku_id": "SKU-HOT", "zone_id": "Z1"},
                {"sku_id": "SKU-NEW", "zone_id": "Z3"},
            ],
            travel_ms=0,
            wait_ms=0,
        )
        self.assertEqual(multi["SKU-IDLE"]["Z1"], 0.9)
        self.assertEqual(multi["SKU-HOT"]["Z1"], 1.0)
        self.assertEqual(multi["SKU-NEW"], {"Z1": 0.45, "Z2": 0.45, "Z3": 0.7})

    def test_rank_respects_optional_reserved_pending_inbound(self):
        state = make_state()
        sku = {"id": "SKU-001", "sizeEnvelope": "M", "expectedDemand": 0.8}
        inventory = Counter({"A1-B01": 5})
        plan = {"skuId": "SKU-001", "quantity": 10}

        without_reserved = rank(state, sku, inventory, {}, {}, plan, demand=0.8)
        top_bins_without = [r["binId"] for r in without_reserved["ranked"]]
        self.assertIn("A1-B01", top_bins_without)

        # A1-B01 capacity is 120: 5 actual + 108 reserved + 10 incoming = 123 > 120 -> rejected.
        with_reserved = rank(state, sku, inventory, {}, {}, plan, demand=0.8, reserved={"A1-B01": 108})
        top_bins_with = [r["binId"] for r in with_reserved["ranked"]]
        self.assertNotIn("A1-B01", top_bins_with)
        rejected_ids = {r["binId"]: r["trace"]["ruleChecksFailed"] for r in with_reserved["rejected"]}
        self.assertIn("BIN_CAPACITY", rejected_ids["A1-B01"])

    def test_pending_inbound_by_bin_counts_only_filling_ready_carts_and_pending_putaway_move_stops(self):
        db = FakeWarehouseDB()
        t0 = datetime(2026, 12, 8, 10, 0, tzinfo=timezone.utc)
        worker_id = uuid4()

        db.sort_carts.extend(
            [
                {"id": "CRT-FILL", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 1, "status": "FILLING", "task_id": None, "created_at": t0, "dispatched_at": None},
                {"id": "CRT-READY", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 2, "status": "READY", "task_id": None, "created_at": t0, "dispatched_at": None},
                {"id": "CRT-DISP", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 3, "status": "DISPATCHED", "task_id": "TSK-PUT", "created_at": t0, "dispatched_at": t0},
                {"id": "CRT-DONE", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 4, "status": "COMPLETED", "task_id": "TSK-DONE", "created_at": t0, "dispatched_at": t0},
            ]
        )
        db.sort_cart_items.extend(
            [
                {"id": 1, "cart_id": "CRT-FILL", "sku_id": "SKU-001", "target_bin_id": "A1-B01", "quantity": 4, "trace": {}, "scanned_at": t0},
                {"id": 2, "cart_id": "CRT-READY", "sku_id": "SKU-002", "target_bin_id": "A1-B01", "quantity": 6, "trace": {}, "scanned_at": t0},
                # Must NOT double-count DISPATCHED or COMPLETED cart items
                {"id": 3, "cart_id": "CRT-DISP", "sku_id": "SKU-001", "target_bin_id": "A1-B01", "quantity": 99, "trace": {}, "scanned_at": t0},
                {"id": 4, "cart_id": "CRT-DONE", "sku_id": "SKU-001", "target_bin_id": "A1-B02", "quantity": 50, "trace": {}, "scanned_at": t0},
            ]
        )
        db.tasks.extend(
            [
                {"id": "TSK-PUT", "kind": "putaway", "sku_id": None, "quantity": None, "from_bin_id": None, "to_bin_id": None, "assigned_to": worker_id, "status": "started", "is_batch": True},
                {"id": "TSK-MOVE", "kind": "move", "sku_id": None, "quantity": None, "from_bin_id": None, "to_bin_id": None, "assigned_to": worker_id, "status": "assigned", "is_batch": True},
                {"id": "TSK-PICK", "kind": "pick", "sku_id": None, "quantity": None, "from_bin_id": None, "to_bin_id": None, "assigned_to": worker_id, "status": "started", "is_batch": True},
                {"id": "TSK-CANCEL", "kind": "putaway", "sku_id": None, "quantity": None, "from_bin_id": None, "to_bin_id": None, "assigned_to": worker_id, "status": "cancelled", "is_batch": True},
            ]
        )
        db.task_stops.extend(
            [
                {"id": "STP-1", "task_id": "TSK-PUT", "stop_index": 0, "sku_id": "SKU-001", "bin_id": "A1-B01", "quantity": 5, "status": "PENDING"},
                {"id": "STP-2", "task_id": "TSK-PUT", "stop_index": 1, "sku_id": "SKU-001", "bin_id": "A1-B01", "quantity": 10, "status": "CONFIRMED"},
                {"id": "STP-3", "task_id": "TSK-MOVE", "stop_index": 0, "sku_id": "SKU-003", "bin_id": "A2-B01", "quantity": 7, "status": "PENDING"},
                {"id": "STP-4", "task_id": "TSK-PICK", "stop_index": 0, "sku_id": "SKU-001", "bin_id": "A1-B01", "quantity": 20, "status": "PENDING"},
                {"id": "STP-5", "task_id": "TSK-CANCEL", "stop_index": 0, "sku_id": "SKU-001", "bin_id": "A1-B02", "quantity": 12, "status": "PENDING"},
            ]
        )

        counts = pending_inbound_by_bin(db)
        self.assertEqual(counts["A1-B01"], 15)  # 4 (FILLING) + 6 (READY) + 5 (PENDING putaway)
        self.assertEqual(counts["A2-B01"], 7)   # 7 (PENDING move)
        self.assertEqual(counts["A1-B02"], 0)

        excluding_put = pending_inbound_by_bin(db, except_task="TSK-PUT")
        self.assertEqual(excluding_put["A1-B01"], 10)  # 4 (FILLING) + 6 (READY)
        self.assertEqual(excluding_put["A2-B01"], 7)

    def test_fifo_auto_dispatch_respects_one_active_batch_per_available_worker(self):
        db = FakeWarehouseDB()
        state = make_state()
        w_unavail = uuid4()
        w_avail = uuid4()
        db.app_users.extend(
            [
                {"id": w_unavail, "username": "worker-1", "role": "worker", "available": False},
                {"id": w_avail, "username": "worker-2", "role": "worker", "available": True},
            ]
        )

        t0 = datetime(2026, 12, 8, 9, 0, tzinfo=timezone.utc)
        for idx in (1, 2, 3):
            db.sort_carts.append(
                {
                    "id": f"CRT-{idx}",
                    "manifest_id": "MAN-1",
                    "zone_id": "Z1",
                    "cart_number": idx,
                    "status": "READY",
                    "task_id": None,
                    "created_at": t0 + timedelta(seconds=idx),
                    "dispatched_at": None,
                }
            )
        # CRT-1 has repeated (bin_id, sku_id) and stops in A2 + A1.
        db.sort_cart_items.extend(
            [
                {"id": 1, "cart_id": "CRT-1", "sku_id": "SKU-001", "target_bin_id": "A2-B01", "quantity": 2, "trace": {}, "scanned_at": t0},
                {"id": 2, "cart_id": "CRT-1", "sku_id": "SKU-002", "target_bin_id": "A1-B01", "quantity": 4, "trace": {}, "scanned_at": t0},
                {"id": 3, "cart_id": "CRT-1", "sku_id": "SKU-001", "target_bin_id": "A2-B01", "quantity": 3, "trace": {}, "scanned_at": t0},
                {"id": 4, "cart_id": "CRT-2", "sku_id": "SKU-003", "target_bin_id": "A1-B02", "quantity": 5, "trace": {}, "scanned_at": t0},
                {"id": 5, "cart_id": "CRT-3", "sku_id": "SKU-004", "target_bin_id": "A2-B02", "quantity": 6, "trace": {}, "scanned_at": t0},
            ]
        )

        dispatched = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched), 1)
        task = dispatched[0]
        self.assertEqual(task["assignedTo"], w_avail)
        self.assertEqual(task["kind"], "putaway")
        self.assertEqual(task["status"], "assigned")
        self.assertTrue(task["isBatch"])
        self.assertEqual(task["cartId"], "CRT-1")
        self.assertEqual(task["currentNodeId"], "RECEIVING")
        self.assertIsNone(task["skuId"])
        self.assertIsNone(task["quantity"])
        # A1-B01 is nearer to RECEIVING than A2-B01; repeated (A2-B01, SKU-001) merged to qty 5.
        self.assertEqual(
            [(s["stopIndex"], s["binId"], s["skuId"], s["quantity"], s["status"]) for s in task["stops"]],
            [
                (0, "A1-B01", "SKU-002", 4, "PENDING"),
                (1, "A2-B01", "SKU-001", 5, "PENDING"),
            ],
        )

        carts_by_id = {c["id"]: c for c in db.sort_carts}
        self.assertEqual(carts_by_id["CRT-1"]["status"], "DISPATCHED")
        self.assertEqual(carts_by_id["CRT-1"]["task_id"], task["id"])
        self.assertEqual(carts_by_id["CRT-2"]["status"], "READY")
        self.assertIsNone(carts_by_id["CRT-2"]["task_id"])
        self.assertEqual(carts_by_id["CRT-3"]["status"], "READY")
        self.assertIsNone(carts_by_id["CRT-3"]["task_id"])

        # Re-running while w_avail still holds active task assigns nothing.
        self.assertEqual(try_dispatch_queued_work(db, state), [])

        # Completing active task frees w_avail -> CRT-2 dispatches next (FIFO).
        db.tasks[0]["status"] = "completed"
        dispatched_2 = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched_2), 1)
        self.assertEqual(dispatched_2[0]["cartId"], "CRT-2")
        self.assertEqual(dispatched_2[0]["assignedTo"], w_avail)

        # Making w_unavail available frees a second worker -> CRT-3 dispatches immediately.
        db.app_users[0]["available"] = True
        dispatched_3 = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched_3), 1)
        self.assertEqual(dispatched_3[0]["cartId"], "CRT-3")
        self.assertEqual(dispatched_3[0]["assignedTo"], w_unavail)

        # Verify pg_notify payloads are valid JSON < 8000 bytes.
        event_types = []
        for channel, raw in db.notifications:
            self.assertEqual(channel, "omashu_events")
            self.assertLess(len(raw.encode("utf-8")), 8000)
            event_types.append(json.loads(raw)["type"])
        self.assertEqual(event_types.count("task_assigned"), 3)
        self.assertEqual(event_types.count("cart_updated"), 3)

    def test_fifo_interleaved_cart_and_customer_order_dispatch(self):
        db = FakeWarehouseDB()
        state = make_state()
        creator_id = uuid4()
        w1 = uuid4()
        w2 = uuid4()
        db.app_users.extend(
            [
                {"id": w1, "username": "alpha-worker", "role": "worker", "available": True},
                {"id": w2, "username": "beta-worker", "role": "worker", "available": True},
            ]
        )
        # Stock for SKU-001 across A6 (closest to DISPATCH) and A5.
        db.inventory.extend(
            [
                {"sku_id": "SKU-001", "bin_id": "A6-B01", "quantity": 3},
                {"sku_id": "SKU-001", "bin_id": "A5-B01", "quantity": 5},
            ]
        )

        t0 = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)
        # Order 1 is oldest (t0), Cart 1 is next (t0 + 1s), Order 2 is third (t0 + 2s).
        db.customer_orders.extend(
            [
                {"id": "ORD-1", "order_ref": "REF-001", "status": "PENDING", "requested_worker_id": None, "created_by": creator_id, "created_at": t0, "completed_at": None},
                {"id": "ORD-2", "order_ref": "REF-002", "status": "PENDING", "requested_worker_id": None, "created_by": creator_id, "created_at": t0 + timedelta(seconds=2), "completed_at": None},
            ]
        )
        db.customer_order_lines.extend(
            [
                {"id": 1, "order_id": "ORD-1", "sku_id": "SKU-001", "quantity": 6},
                {"id": 2, "order_id": "ORD-2", "sku_id": "SKU-001", "quantity": 2},
            ]
        )
        db.sort_carts.append(
            {"id": "CRT-1", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 1, "status": "READY", "task_id": None, "created_at": t0 + timedelta(seconds=1), "dispatched_at": None}
        )
        db.sort_cart_items.append(
            {"id": 1, "cart_id": "CRT-1", "sku_id": "SKU-002", "target_bin_id": "A1-B01", "quantity": 4, "trace": {}, "scanned_at": t0}
        )

        dispatched = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched), 2)

        # Worker 1 (alpha-worker) gets oldest item: ORD-1 (pick from DISPATCH, splitting A6-B01=3 and A5-B01=3).
        pick_task = dispatched[0]
        self.assertEqual(pick_task["kind"], "pick")
        self.assertEqual(pick_task["assignedTo"], w1)
        self.assertEqual(pick_task["orderId"], "ORD-1")
        self.assertEqual(pick_task["orderRef"], "REF-001")
        self.assertEqual(pick_task["currentNodeId"], "DISPATCH")
        self.assertEqual(pick_task["route"]["fromNodeId"], "DISPATCH")
        self.assertEqual(pick_task["route"]["pathNodeIds"][0], "DISPATCH")
        self.assertEqual(pick_task["route"]["pathNodeIds"][-1], "DISPATCH")
        self.assertEqual(
            [(s["binId"], s["skuId"], s["quantity"]) for s in pick_task["stops"]],
            [
                ("A6-B01", "SKU-001", 3),
                ("A5-B01", "SKU-001", 3),
            ],
        )

        # Worker 2 (beta-worker) gets CRT-1; ORD-2 remains PENDING.
        putaway_task = dispatched[1]
        self.assertEqual(putaway_task["kind"], "putaway")
        self.assertEqual(putaway_task["assignedTo"], w2)
        self.assertEqual(putaway_task["cartId"], "CRT-1")

        orders_by_id = {o["id"]: o for o in db.customer_orders}
        self.assertEqual(orders_by_id["ORD-1"]["status"], "DISPATCHED")
        self.assertEqual(orders_by_id["ORD-2"]["status"], "PENDING")

        # Complete pick_task (marking stops confirmed and updating inventory as Task 5 will) -> ORD-2 dispatches!
        db.tasks[0]["status"] = "completed"
        for stop in db.task_stops:
            if stop["task_id"] == pick_task["id"]:
                stop["status"] = "CONFIRMED"
        db.inventory[0]["quantity"] = 0
        db.inventory[1]["quantity"] = 2

        dispatched_next = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched_next), 1)
        self.assertEqual(dispatched_next[0]["orderId"], "ORD-2")
        self.assertEqual([(s["binId"], s["quantity"]) for s in dispatched_next[0]["stops"]], [("A5-B01", 2)])

    def test_order_allocation_excludes_closed_aisles_restricted_bins_and_reserved_pick_stops(self):
        db = FakeWarehouseDB()
        state = make_state()
        creator_id = uuid4()
        w1 = uuid4()
        w2 = uuid4()
        db.app_users.extend(
            [
                {"id": w1, "username": "w1", "role": "worker", "available": True},
                {"id": w2, "username": "w2", "role": "worker", "available": True},
            ]
        )
        # Close aisle A6 and mark A5-B01 RESTRICTED -> only A5-B02 (qty=4) is eligible open stock.
        for seg in state["layout"]["segments"]:
            if seg.get("aisleId") == "A6":
                seg["status"] = "CLOSED"
        for b in state["layout"]["bins"]:
            if b["id"] == "A5-B01":
                b["status"] = "RESTRICTED"

        db.inventory.extend(
            [
                {"sku_id": "SKU-001", "bin_id": "A6-B01", "quantity": 50},
                {"sku_id": "SKU-001", "bin_id": "A5-B01", "quantity": 50},
                {"sku_id": "SKU-001", "bin_id": "A5-B02", "quantity": 4},
            ]
        )
        # Active pick batch already reserves 1 unit at A5-B02 on a busy worker w1 -> only 3 unreserved!
        db.tasks.append(
            {
                "id": "TSK-ACTIVE-PICK",
                "kind": "pick",
                "sku_id": None,
                "quantity": None,
                "from_bin_id": None,
                "to_bin_id": None,
                "assigned_to": w1,
                "status": "started",
                "is_batch": True,
            }
        )
        db.task_stops.append(
            {
                "id": "STP-RES",
                "task_id": "TSK-ACTIVE-PICK",
                "stop_index": 0,
                "sku_id": "SKU-001",
                "bin_id": "A5-B02",
                "quantity": 1,
                "status": "PENDING",
            }
        )

        t0 = datetime(2026, 12, 8, 13, 0, tzinfo=timezone.utc)
        db.customer_orders.append(
            {
                "id": "ORD-SHORT",
                "order_ref": "REF-SHORT",
                "status": "PENDING",
                "requested_worker_id": None,
                "created_by": creator_id,
                "created_at": t0,
                "completed_at": None,
            }
        )
        db.customer_order_lines.append({"id": 1, "order_id": "ORD-SHORT", "sku_id": "SKU-001", "quantity": 4})

        # Direct allocate_order_stops still raises 409 INSUFFICIENT_STOCK (used at order creation).
        actual, _, outbound, _ = stock(db)
        dispatch_distances, _ = shortest(state["layout"], station(state["layout"], "dispatch"))
        candidate_bins = sorted(
            (b for b in state["layout"]["bins"] if b["status"] == "OPEN" and b["accessNodeId"] in dispatch_distances),
            key=lambda b: (dispatch_distances[b["accessNodeId"]], b["id"]),
        )
        with self.assertRaises(Error) as ctx:
            allocate_order_stops(candidate_bins, db.customer_order_lines, actual, outbound)
        self.assertEqual(ctx.exception.status, 409)
        self.assertEqual(ctx.exception.code, "INSUFFICIENT_STOCK")

        # Auto-dispatcher skips unfulfillable order cleanly without failing caller, leaving it PENDING.
        self.assertEqual(try_dispatch_queued_work(db, state), [])
        self.assertEqual(db.customer_orders[0]["status"], "PENDING")

        # Reducing request to 3 succeeds using only A5-B02.
        db.customer_order_lines[0]["quantity"] = 3
        dispatched = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched), 1)
        self.assertEqual(dispatched[0]["assignedTo"], w2)
        self.assertEqual([(s["binId"], s["quantity"]) for s in dispatched[0]["stops"]], [("A5-B02", 3)])

    def test_unfulfillable_head_of_line_order_and_unreachable_cart_do_not_block_subsequent_work(self):
        db = FakeWarehouseDB()
        state = make_state()
        creator_id = uuid4()
        w1 = uuid4()
        w2 = uuid4()
        w3 = uuid4()
        db.app_users.extend(
            [
                {"id": w1, "username": "w1", "role": "worker", "available": True},
                {"id": w2, "username": "w2", "role": "worker", "available": True},
                {"id": w3, "username": "w3", "role": "worker", "available": True},
            ]
        )
        # Close aisle A3 so CRT-CLOSED is temporarily unreachable.
        for seg in state["layout"]["segments"]:
            if seg.get("aisleId") == "A3":
                seg["status"] = "CLOSED"

        db.inventory.append({"sku_id": "SKU-001", "bin_id": "A6-B01", "quantity": 2})

        t0 = datetime(2026, 12, 8, 13, 30, tzinfo=timezone.utc)
        # Queue order by timestamp:
        # 1. ORD-BLOCKED (needs 10 of SKU-001 -> short, only 2 available)
        # 2. CRT-CLOSED (target A3-B01 -> aisle A3 closed)
        # 3. CRT-OK (target A1-B01 -> open)
        # 4. ORD-OK (needs 2 of SKU-001 -> fulfillable)
        db.customer_orders.extend(
            [
                {"id": "ORD-BLOCKED", "order_ref": "REF-BLK", "status": "PENDING", "requested_worker_id": None, "created_by": creator_id, "created_at": t0, "completed_at": None},
                {"id": "ORD-OK", "order_ref": "REF-OK", "status": "PENDING", "requested_worker_id": None, "created_by": creator_id, "created_at": t0 + timedelta(seconds=3), "completed_at": None},
            ]
        )
        db.customer_order_lines.extend(
            [
                {"id": 1, "order_id": "ORD-BLOCKED", "sku_id": "SKU-001", "quantity": 10},
                {"id": 2, "order_id": "ORD-OK", "sku_id": "SKU-001", "quantity": 2},
            ]
        )
        db.sort_carts.extend(
            [
                {"id": "CRT-CLOSED", "manifest_id": "MAN-1", "zone_id": "Z2", "cart_number": 1, "status": "READY", "task_id": None, "created_at": t0 + timedelta(seconds=1), "dispatched_at": None},
                {"id": "CRT-OK", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 2, "status": "READY", "task_id": None, "created_at": t0 + timedelta(seconds=2), "dispatched_at": None},
            ]
        )
        db.sort_cart_items.extend(
            [
                {"id": 1, "cart_id": "CRT-CLOSED", "sku_id": "SKU-002", "target_bin_id": "A3-B01", "quantity": 3, "trace": {}, "scanned_at": t0},
                {"id": 2, "cart_id": "CRT-OK", "sku_id": "SKU-003", "target_bin_id": "A1-B01", "quantity": 4, "trace": {}, "scanned_at": t0},
            ]
        )

        dispatched = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched), 2)
        self.assertEqual(dispatched[0]["cartId"], "CRT-OK")
        self.assertEqual(dispatched[0]["assignedTo"], w1)
        self.assertEqual(dispatched[1]["orderId"], "ORD-OK")
        self.assertEqual(dispatched[1]["assignedTo"], w2)

        orders_by_id = {o["id"]: o for o in db.customer_orders}
        carts_by_id = {c["id"]: c for c in db.sort_carts}
        self.assertEqual(orders_by_id["ORD-BLOCKED"]["status"], "PENDING")
        self.assertEqual(carts_by_id["CRT-CLOSED"]["status"], "READY")
        self.assertIsNone(carts_by_id["CRT-CLOSED"]["task_id"])
        # Only w1 and w2 consumed; w3 stays free for future work.
        self.assertEqual(len(db.tasks), 2)

        # Reopening aisle A3 allows CRT-CLOSED to dispatch to w3 while ORD-BLOCKED stays PENDING.
        for seg in state["layout"]["segments"]:
            if seg.get("aisleId") == "A3":
                seg["status"] = "OPEN"
        dispatched_after_reopen = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched_after_reopen), 1)
        self.assertEqual(dispatched_after_reopen[0]["cartId"], "CRT-CLOSED")
        self.assertEqual(dispatched_after_reopen[0]["assignedTo"], w3)
        self.assertEqual(orders_by_id["ORD-BLOCKED"]["status"], "PENDING")

    def test_pinned_order_does_not_block_next_unpinned_cart_and_notify_compacts_large_payload(self):
        db = FakeWarehouseDB()
        state = make_state()
        creator_id = uuid4()
        w_busy = uuid4()
        w_free = uuid4()
        db.app_users.extend(
            [
                {"id": w_busy, "username": "w1", "role": "worker", "available": False},
                {"id": w_free, "username": "w2", "role": "worker", "available": True},
            ]
        )
        t0 = datetime(2026, 12, 8, 14, 0, tzinfo=timezone.utc)
        db.customer_orders.append(
            {
                "id": "ORD-PINNED",
                "order_ref": "REF-PINNED",
                "status": "PENDING",
                "requested_worker_id": w_busy,
                "created_by": creator_id,
                "created_at": t0,
                "completed_at": None,
            }
        )
        db.customer_order_lines.append({"id": 1, "order_id": "ORD-PINNED", "sku_id": "SKU-001", "quantity": 1})
        db.sort_carts.append(
            {
                "id": "CRT-NEXT",
                "manifest_id": "MAN-1",
                "zone_id": "Z2",
                "cart_number": 1,
                "status": "READY",
                "task_id": None,
                "created_at": t0 + timedelta(seconds=1),
                "dispatched_at": None,
            }
        )
        db.sort_cart_items.append(
            {"id": 1, "cart_id": "CRT-NEXT", "sku_id": "SKU-002", "target_bin_id": "A3-B01", "quantity": 2, "trace": {}, "scanned_at": t0}
        )

        dispatched = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched), 1)
        self.assertEqual(dispatched[0]["cartId"], "CRT-NEXT")
        self.assertEqual(dispatched[0]["assignedTo"], w_free)
        self.assertEqual(db.customer_orders[0]["status"], "PENDING")

        # Verify notify_event keeps oversized payloads strictly < 8000 bytes.
        notify_event(db, "task_assigned", {"taskId": "TSK-BIG", "kind": "putaway", "blob": "x" * 10000})
        channel, raw = db.notifications[-1]
        self.assertEqual(channel, "omashu_events")
        self.assertLess(len(raw.encode("utf-8")), 8000)
        parsed = json.loads(raw)
        self.assertEqual(parsed["payload"]["taskId"], "TSK-BIG")
        self.assertNotIn("blob", parsed["payload"])

    def test_route_batch_stops_and_learning_boundary_cases(self):
        state = make_state()
        empty_route = route_batch_stops(state, "RECEIVING", [])
        self.assertEqual(empty_route["orderedBinIds"], [])
        self.assertEqual(empty_route["pathNodeIds"], ["RECEIVING"])
        self.assertEqual(empty_route["totalMeters"], 0)

        with self.assertRaises(Error) as bad_origin:
            route_batch_stops(state, "NO_SUCH_NODE", ["A1-B01"])
        self.assertEqual(bad_origin.exception.status, 409)
        self.assertEqual(bad_origin.exception.code, "NO_OPEN_ROUTE")

        old = {"SKU-1": {"Z1": 0.6, "Z2": 0.4, "Z3": 0.2}}
        unchanged = learned_weights_for_skus(old, [], travel_ms=1000, wait_ms=500)
        self.assertEqual(unchanged, old)
        self.assertIsNot(unchanged, old)

    def test_try_dispatch_queued_work_skips_ready_cart_with_restricted_bin_without_blocking_queue(self):
        db = FakeWarehouseDB()
        state = make_state()
        w1 = uuid4()
        w2 = uuid4()
        db.app_users.extend(
            [
                {"id": w1, "username": "w1", "role": "worker", "available": True},
                {"id": w2, "username": "w2", "role": "worker", "available": False},
            ]
        )
        # Mark A1-B01 RESTRICTED after cart scan
        for b in state["layout"]["bins"]:
            if b["id"] == "A1-B01":
                b["status"] = "RESTRICTED"

        t0 = datetime(2026, 12, 8, 15, 0, tzinfo=timezone.utc)
        db.sort_carts.extend(
            [
                {"id": "CRT-RESTRICTED", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 1, "status": "READY", "task_id": None, "created_at": t0, "dispatched_at": None},
                {"id": "CRT-OPEN", "manifest_id": "MAN-1", "zone_id": "Z1", "cart_number": 2, "status": "READY", "task_id": None, "created_at": t0 + timedelta(seconds=1), "dispatched_at": None},
            ]
        )
        db.sort_cart_items.extend(
            [
                {"id": 1, "cart_id": "CRT-RESTRICTED", "sku_id": "SKU-001", "target_bin_id": "A1-B01", "quantity": 4, "trace": {}, "scanned_at": t0},
                {"id": 2, "cart_id": "CRT-OPEN", "sku_id": "SKU-002", "target_bin_id": "A2-B01", "quantity": 5, "trace": {}, "scanned_at": t0},
            ]
        )

        dispatched = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched), 1)
        self.assertEqual(dispatched[0]["cartId"], "CRT-OPEN")
        self.assertEqual(dispatched[0]["assignedTo"], w1)

        carts_by_id = {c["id"]: c for c in db.sort_carts}
        self.assertEqual(carts_by_id["CRT-RESTRICTED"]["status"], "READY")
        self.assertIsNone(carts_by_id["CRT-RESTRICTED"]["task_id"])
        self.assertEqual(carts_by_id["CRT-OPEN"]["status"], "DISPATCHED")

        # Re-open A1-B01 and enable w2 -> CRT-RESTRICTED dispatches immediately
        for b in state["layout"]["bins"]:
            if b["id"] == "A1-B01":
                b["status"] = "OPEN"
        db.app_users[1]["available"] = True
        dispatched_next = try_dispatch_queued_work(db, state)
        self.assertEqual(len(dispatched_next), 1)
        self.assertEqual(dispatched_next[0]["cartId"], "CRT-RESTRICTED")
        self.assertEqual(dispatched_next[0]["assignedTo"], w2)


if __name__ == "__main__":
    unittest.main()
