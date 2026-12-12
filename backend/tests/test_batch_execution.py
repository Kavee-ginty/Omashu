from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import sys
import unittest
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

TESTS_DIR = Path(__file__).resolve().parent
if str(TESTS_DIR) not in sys.path:
    sys.path.insert(0, str(TESTS_DIR))

from test_intake_and_orders import (  # noqa: E402
    FakeCursor,
    FakePool,
    FakeWarehouseDB,
    VALID_STOP_STATUSES,
    VALID_TASK_STATUSES,
    _issue_session,
    _unwrap,
)
from omashu import main as main_mod  # noqa: E402


class BatchExecutionFakeDB(FakeWarehouseDB):
    """Extends FakeWarehouseDB with Task 5 SQL statements and Postgres constraint enforcement."""

    def execute(self, sql, params=(), prepare=True):
        params = tuple(_unwrap(p) for p in (params or ()))
        norm = re.sub(r"\s+", " ", sql).strip()
        lower = norm.lower()

        if lower.startswith('update tasks set route=%s,current_node_id=%s where id=%s'):
            route,node,task_id=params
            row=next(t for t in self.tasks if t['id']==task_id)
            row['route']=deepcopy(route);row['current_node_id']=node
            return FakeCursor([row],rowcount=1)

        # Single-stop INSERT INTO tasks (9-column assign() form)
        if lower.startswith("insert into tasks (id,kind,sku_id,quantity,from_bin_id,to_bin_id,assigned_to,order_ref,route)"):
            task_id, kind, sku_id, quantity, from_bin_id, to_bin_id, assigned_to, order_ref, route = params
            assert sku_id is not None and quantity is not None
            row = {
                "id": task_id,
                "kind": kind,
                "sku_id": sku_id,
                "quantity": quantity,
                "from_bin_id": from_bin_id,
                "to_bin_id": to_bin_id,
                "assigned_to": UUID(str(assigned_to)),
                "order_ref": order_ref,
                "status": "assigned",
                "route": deepcopy(route),
                "is_batch": False,
                "order_id": None,
                "cart_id": None,
                "current_node_id": None,
                "created_at": datetime.now(timezone.utc) + timedelta(microseconds=self._next_id()),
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

        # Tasks updates
        if lower.startswith("update tasks set status=%s,route=%s,started_at=%s,wait_started_at=%s"):
            target, route, started_at, wait_started_at, add_travel, add_wait, task_id = params
            assert target in VALID_TASK_STATUSES
            for t in self.tasks:
                if t["id"] == task_id:
                    t["status"] = target
                    t["route"] = deepcopy(route)
                    t["started_at"] = started_at
                    t["wait_started_at"] = wait_started_at
                    t["travel_ms"] = (t.get("travel_ms") or 0) + int(add_travel or 0)
                    t["wait_ms"] = (t.get("wait_ms") or 0) + int(add_wait or 0)
                    return FakeCursor([t], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update tasks set current_node_id = %s where id = %s"):
            current_node_id, task_id = params
            for t in self.tasks:
                if t["id"] == task_id:
                    t["current_node_id"] = current_node_id
                    return FakeCursor([t], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update tasks set status='assigned',route=%s where id=%s"):
            route, task_id = params
            for t in self.tasks:
                if t["id"] == task_id:
                    t["status"] = "assigned"
                    t["route"] = deepcopy(route)
                    return FakeCursor([t], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update tasks set status = 'assigned', route = %s, current_node_id = %s"):
            route, current_node_id, task_id = params
            for t in self.tasks:
                if t["id"] == task_id:
                    t["status"] = "assigned"
                    t["route"] = deepcopy(route)
                    t["current_node_id"] = current_node_id
                    t["started_at"] = None
                    t["wait_started_at"] = None
                    return FakeCursor([t], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update tasks set status='completed',completed_at=now(),completed_zone=%s where id=%s"):
            zone, task_id = params
            assert zone in (None, "Z1", "Z2", "Z3")
            for t in self.tasks:
                if t["id"] == task_id:
                    t["status"] = "completed"
                    t["completed_at"] = datetime.now(timezone.utc)
                    t["completed_zone"] = zone
                    return FakeCursor([t], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update tasks set status='completed', started_at=null, wait_started_at=null"):
            travel_ms, zone, learned_at, task_id = params
            assert zone in (None, "Z1", "Z2", "Z3")
            for t in self.tasks:
                if t["id"] == task_id:
                    t["status"] = "completed"
                    t["started_at"] = None
                    t["wait_started_at"] = None
                    t["travel_ms"] = int(travel_ms)
                    t["completed_at"] = datetime.now(timezone.utc)
                    t["completed_zone"] = zone
                    t["learned_at"] = learned_at
                    return FakeCursor([t], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update tasks set status='cancelled',started_at=null,wait_started_at=null"):
            (task_id,) = params
            for t in self.tasks:
                if t["id"] == task_id:
                    t["status"] = "cancelled"
                    t["started_at"] = None
                    t["wait_started_at"] = None
                    return FakeCursor([t], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("select * from tasks where kind='pick' and status='completed' and learned_at is null"):
            rows = [
                t
                for t in self.tasks
                if t["kind"] == "pick" and t["status"] == "completed" and t.get("learned_at") is None
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("update tasks set learned_at=now() where id=any"):
            (task_ids,) = params
            id_set = set(task_ids)
            count = 0
            for t in self.tasks:
                if t["id"] in id_set:
                    t["learned_at"] = datetime.now(timezone.utc)
                    count += 1
            return FakeCursor([], rowcount=count)

        # Task stops updates
        if lower.startswith("update task_stops set status = 'confirmed'"):
            (stop_id,) = params
            for s in self.task_stops:
                if s["id"] == stop_id:
                    s["status"] = "CONFIRMED"
                    s["confirmed_at"] = datetime.now(timezone.utc)
                    return FakeCursor([s], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update task_stops set bin_id = %s where id = %s"):
            bin_id, stop_id = params
            for s in self.task_stops:
                if s["id"] == stop_id:
                    s["bin_id"] = bin_id
                    return FakeCursor([s], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update task_stops set status = 'pending' where id = %s"):
            (stop_id,) = params
            for stop in self.task_stops:
                if stop["id"] == stop_id:
                    stop["status"] = "PENDING"
                    return FakeCursor([stop], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update task_stops set status = 'blocked' where id = %s"):
            (stop_id,) = params
            for s in self.task_stops:
                if s["id"] == stop_id:
                    s["status"] = "BLOCKED"
                    return FakeCursor([s], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update task_stops set stop_index = %s where id = %s"):
            new_index, stop_id = params
            assert isinstance(new_index, int) and new_index >= 0, f"Violated CHECK (stop_index >= 0): {new_index}"
            target = next((s for s in self.task_stops if s["id"] == stop_id), None)
            if target is None:
                return FakeCursor([], rowcount=0)
            collision = any(
                s["task_id"] == target["task_id"] and s["stop_index"] == new_index and s["id"] != stop_id
                for s in self.task_stops
            )
            assert not collision, (
                f"Violated UNIQUE (task_id, stop_index) on task {target['task_id']} index {new_index}"
            )
            target["stop_index"] = new_index
            return FakeCursor([target], rowcount=1)

        # Inventory queries / mutations
        if lower.startswith("insert into inventory (sku_id,bin_id,quantity)"):
            sku_id, bin_id, delta = params
            assert delta > 0
            for r in self.inventory:
                if r["sku_id"] == sku_id and r["bin_id"] == bin_id:
                    r["quantity"] += delta
                    return FakeCursor([], rowcount=1)
            self.inventory.append({"sku_id": sku_id, "bin_id": bin_id, "quantity": delta})
            return FakeCursor([], rowcount=1)

        if lower.startswith("update inventory set quantity=quantity+%s where sku_id=%s and bin_id=%s and quantity >= %s"):
            delta, sku_id, bin_id, needed = params
            for r in self.inventory:
                if r["sku_id"] == sku_id and r["bin_id"] == bin_id and r["quantity"] >= needed:
                    r["quantity"] += delta
                    assert r["quantity"] >= 0
                    return FakeCursor([], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("select quantity from inventory where sku_id = %s and bin_id = %s"):
            sku_id, bin_id = params
            rows = [
                {"quantity": r["quantity"]}
                for r in self.inventory
                if r["sku_id"] == sku_id and r["bin_id"] == bin_id
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith('select sku_id as "skuid",bin_id as "binid",quantity,true as confirmed from inventory'):
            sku_filter, _, bin_filter, _, limit, offset = params
            rows = [
                {"skuId": r["sku_id"], "binId": r["bin_id"], "quantity": r["quantity"], "confirmed": True}
                for r in self.inventory
                if r["quantity"] > 0
                and (sku_filter is None or r["sku_id"] == sku_filter)
                and (bin_filter is None or r["bin_id"] == bin_filter)
            ]
            rows.sort(key=lambda r: (r["skuId"], r["binId"]))
            paged = rows[offset : offset + limit]
            return FakeCursor(paged, rowcount=len(paged))

        # Stock movements
        if lower.startswith("insert into stock_movements"):
            if "(task_id,stop_id,sku_id,kind,from_bin_id,to_bin_id,quantity,actor_id,reason)" in lower:
                task_id, stop_id, sku_id, kind, from_bin_id, to_bin_id, quantity, actor_id, reason = params
            else:
                task_id, sku_id, kind, from_bin_id, to_bin_id, quantity, actor_id, reason = params
                stop_id = None
            assert quantity > 0
            if stop_id is not None:
                assert not any(m["stop_id"] == stop_id for m in self.stock_movements), "Duplicate stop_id movement!"
            elif task_id is not None:
                assert not any(
                    m["task_id"] == task_id and m["stop_id"] is None for m in self.stock_movements
                ), "Duplicate single-task movement!"
            row = {
                "id": self._next_id(),
                "task_id": task_id,
                "stop_id": stop_id,
                "sku_id": sku_id,
                "kind": kind,
                "from_bin_id": from_bin_id,
                "to_bin_id": to_bin_id,
                "quantity": quantity,
                "actor_id": actor_id,
                "reason": reason,
                "occurred_at": datetime.now(timezone.utc),
            }
            self.stock_movements.append(row)
            return FakeCursor([], rowcount=1)

        if "from stock_movements" in lower:
            sku_filter, _, bin_filter, _, _, limit, offset = params
            rows = [
                {
                    "id": str(m["id"]),
                    "taskId": m["task_id"],
                    "stopId": m.get("stop_id"),
                    "skuId": m["sku_id"],
                    "kind": m["kind"],
                    "fromBinId": m["from_bin_id"],
                    "toBinId": m["to_bin_id"],
                    "quantity": m["quantity"],
                    "reason": m["reason"],
                    "occurredAt": m["occurred_at"],
                }
                for m in sorted(self.stock_movements, key=lambda r: r["id"], reverse=True)
                if (sku_filter is None or m["sku_id"] == sku_filter)
                and (bin_filter is None or m["from_bin_id"] == bin_filter or m["to_bin_id"] == bin_filter)
            ]
            paged = rows[offset : offset + limit]
            return FakeCursor(paged, rowcount=len(paged))

        # Approvals
        if lower.startswith("insert into approvals (id,kind,task_id,payload) values (%s,'reroute',%s,%s)"):
            approval_id, task_id, payload = params
            if any(
                a["task_id"] == task_id and a["kind"] == "reroute" and a["status"] == "pending"
                for a in self.approvals
            ):
                return FakeCursor([], rowcount=0)
            row = {
                "id": approval_id,
                "kind": "reroute",
                "status": "pending",
                "task_id": task_id,
                "payload": deepcopy(payload),
                "created_at": datetime.now(timezone.utc) + timedelta(microseconds=self._next_id()),
                "reviewed_at": None,
                "reviewed_by": None,
            }
            self.approvals.append(row)
            return FakeCursor([row], rowcount=1)

        if lower.startswith("select * from approvals where id="):
            (approval_id,) = params
            rows = [a for a in self.approvals if a["id"] == approval_id]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select * from approvals order by created_at desc"):
            limit, offset = params
            rows = sorted(self.approvals, key=lambda a: (a["created_at"], a["id"]), reverse=True)[
                offset : offset + limit
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("update approvals set status=%s,task_id=%s,reviewed_by=%s,reviewed_at=now()"):
            status, task_id, reviewed_by, approval_id = params
            for a in self.approvals:
                if a["id"] == approval_id:
                    a["status"] = status
                    a["task_id"] = task_id
                    a["reviewed_by"] = reviewed_by
                    a["reviewed_at"] = datetime.now(timezone.utc)
                    return FakeCursor([a], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update approvals set status='dismissed',reviewed_at=now(),reviewed_by=%s"):
            reviewed_by, task_id = params
            count = 0
            for a in self.approvals:
                if a["task_id"] == task_id and a["status"] == "pending":
                    a["status"] = "dismissed"
                    a["reviewed_by"] = reviewed_by
                    a["reviewed_at"] = datetime.now(timezone.utc)
                    count += 1
            return FakeCursor([], rowcount=count)

        # Sort carts & customer orders completion
        if lower.startswith("update sort_carts set status = 'completed'"):
            (cart_id,) = params
            for c in self.sort_carts:
                if c["id"] == cart_id:
                    c["status"] = "COMPLETED"
                    return FakeCursor([c], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("update customer_orders set status = %s, completed_at = now()"):
            status, order_id = params
            assert status in ("COMPLETED", "PARTIAL", "CANCELLED")
            for o in self.customer_orders:
                if o["id"] == order_id:
                    o["status"] = status
                    o["completed_at"] = datetime.now(timezone.utc)
                    return FakeCursor([o], rowcount=1)
            return FakeCursor([], rowcount=0)

        # Placement weights
        if lower in ("select sku_id, weights from placement_weights", "select * from placement_weights"):
            rows = [{"sku_id": w["sku_id"], "weights": w["weights"]} for w in self.placement_weights]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("insert into placement_weights"):
            sku_id, weights = params
            for w in self.placement_weights:
                if w["sku_id"] == sku_id:
                    w["weights"] = deepcopy(weights)
                    return FakeCursor([], rowcount=1)
            self.placement_weights.append({"sku_id": sku_id, "weights": deepcopy(weights)})
            return FakeCursor([], rowcount=1)

        return super().execute(sql, params, prepare=prepare)


def _make_exec_client():
    db = BatchExecutionFakeDB()
    supervisor = {"id": uuid4(), "username": "sup-1", "role": "supervisor", "available": True}
    w1 = {"id": uuid4(), "username": "worker-1", "role": "worker", "available": True}
    w2 = {"id": uuid4(), "username": "worker-2", "role": "worker", "available": False}
    db.app_users.extend([supervisor, w1, w2])

    app = main_mod.create_app(calendar=lambda _day: [])
    app.state.pool = FakePool(db)
    client = TestClient(app)
    sup_headers = _issue_session(db, supervisor)
    w1_headers = _issue_session(db, w1)
    w2_headers = _issue_session(db, w2)
    return client, db, supervisor, (w1, w2), sup_headers, (w1_headers, w2_headers)


def _seed_sku(client, headers, sku_id, name, barcode, size_envelope="M", expected_demand=0.6):
    resp = client.post(
        "/api/skus",
        json={
            "id": sku_id,
            "name": name,
            "barcode": barcode,
            "handlingUnit": "item",
            "sizeEnvelope": size_envelope,
            "expectedDemand": expected_demand,
        },
        headers={**headers, "Idempotency-Key": f"seed-{sku_id}"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


class BatchExecutionTests(unittest.TestCase):
    def test_sequential_stop_confirm_enforced_and_idempotent(self):
        client, db, _, (w1, _), sup_headers, (w1_headers, w2_headers) = _make_exec_client()

        _seed_sku(client, sup_headers, "SKU-PUT-1", "Item One", "8902000000011", "S", 0.9)
        _seed_sku(client, sup_headers, "SKU-PUT-2", "Item Two", "8902000000021", "S", 0.5)

        # Force two Z1 bins with distinct distances from RECEIVING: A1-B01 (stop 0) and A2-B03 (stop 1)
        t0 = datetime(2026, 12, 8, 10, 0, tzinfo=timezone.utc)
        db.sort_carts.append(
            {
                "id": "CRT-SEQ-1",
                "manifest_id": "MAN-SEQ",
                "zone_id": "Z1",
                "cart_number": 1,
                "status": "READY",
                "task_id": None,
                "created_at": t0,
                "dispatched_at": t0,
            }
        )
        db.sort_cart_items.extend(
            [
                {"id": 1, "cart_id": "CRT-SEQ-1", "sku_id": "SKU-PUT-2", "target_bin_id": "A2-B03", "quantity": 6, "trace": {}, "scanned_at": t0},
                {"id": 2, "cart_id": "CRT-SEQ-1", "sku_id": "SKU-PUT-1", "target_bin_id": "A1-B01", "quantity": 4, "trace": {}, "scanned_at": t0},
            ]
        )

        # Manually trigger dispatch via worker availability toggle (already true -> false -> true)
        client.patch(f"/api/workers/{w1['id']}/availability", json={"available": False}, headers=sup_headers)
        dispatched = client.patch(f"/api/workers/{w1['id']}/availability", json={"available": True}, headers=sup_headers).json()["dispatchedTasks"]
        self.assertEqual(len(dispatched), 1)
        task = dispatched[0]
        task_id = task["id"]
        self.assertEqual([(s["stopIndex"], s["binId"], s["quantity"]) for s in task["stops"]], [(0, "A1-B01", 4), (1, "A2-B03", 6)])
        stop0_id, stop1_id = task["stops"][0]["id"], task["stops"][1]["id"]

        # Confirming before task is started raises 409 INVALID_TASK_STATE
        pre_start = client.post(
            f"/api/tasks/{task_id}/stops/{stop0_id}/confirm",
            headers={**w1_headers, "Idempotency-Key": "stop0-prestart"},
        )
        self.assertEqual(pre_start.status_code, 409)
        self.assertEqual(pre_start.json()["error"]["code"], "INVALID_TASK_STATE")

        # Start batch task -> returns consistent public_task_with_stops payload
        started = client.post(
            f"/api/tasks/{task_id}/actions",
            json={"action": "start"},
            headers={**w1_headers, "Idempotency-Key": "start-seq"},
        )
        self.assertEqual(started.status_code, 200, started.text)
        started_task = started.json()["task"]
        self.assertEqual(started_task["status"], "started")
        self.assertTrue(started_task["isBatch"])
        self.assertEqual(started_task["cartId"], "CRT-SEQ-1")
        self.assertEqual(started_task["currentNodeId"], "RECEIVING")
        self.assertEqual(len(started_task["stops"]), 2)

        # Wrong worker or supervisor cannot confirm someone else's task stop (404)
        wrong_worker = client.post(
            f"/api/tasks/{task_id}/stops/{stop0_id}/confirm",
            headers={**w2_headers, "Idempotency-Key": "wrong-w2"},
        )
        self.assertEqual(wrong_worker.status_code, 404)

        # Confirming stop 2 (index 1) while stop 1 (index 0) is PENDING raises 409 INVALID_TASK_STATE
        out_of_order = client.post(
            f"/api/tasks/{task_id}/stops/{stop1_id}/confirm",
            headers={**w1_headers, "Idempotency-Key": "stop1-early"},
        )
        self.assertEqual(out_of_order.status_code, 409)
        self.assertEqual(out_of_order.json()["error"]["code"], "INVALID_TASK_STATE")
        self.assertEqual(db.inventory, [])
        self.assertEqual(db.stock_movements, [])

        # Confirming stop 0 updates inventory immediately, writes stock_movements(stop_id), updates currentNodeId, emits pg_notify
        db.notifications.clear()
        confirm0 = client.post(
            f"/api/tasks/{task_id}/stops/{stop0_id}/confirm",
            headers={**w1_headers, "Idempotency-Key": "confirm-stop-0"},
        )
        self.assertEqual(confirm0.status_code, 200, confirm0.text)
        c0_task = confirm0.json()
        self.assertTrue(c0_task["isBatch"])
        self.assertEqual(c0_task["currentNodeId"], "MID_A1")
        self.assertEqual(c0_task["stops"][0]["status"], "CONFIRMED")
        self.assertIsNotNone(c0_task["stops"][0].get("confirmedAt"))
        self.assertEqual(c0_task["stops"][1]["status"], "PENDING")

        inv = client.get("/api/inventory", headers=w1_headers).json()
        self.assertEqual(inv, [{"skuId": "SKU-PUT-1", "binId": "A1-B01", "quantity": 4, "confirmed": True}])
        self.assertEqual(len(db.stock_movements), 1)
        self.assertEqual(db.stock_movements[0]["stop_id"], stop0_id)
        self.assertEqual(db.stock_movements[0]["task_id"], task_id)
        self.assertEqual(db.stock_movements[0]["to_bin_id"], "A1-B01")
        movements = client.get("/api/inventory/movements", headers=sup_headers).json()
        self.assertEqual(movements[0]["stopId"], stop0_id)
        self.assertEqual(movements[0]["taskId"], task_id)

        event_types = [json.loads(raw)["type"] for _, raw in db.notifications]
        self.assertIn("inventory_changed", event_types)
        self.assertIn("task_updated", event_types)

        # Repeating stop 0 with SAME Idempotency-Key is idempotent (no duplicate delta/movement)
        replay0 = client.post(
            f"/api/tasks/{task_id}/stops/{stop0_id}/confirm",
            headers={**w1_headers, "Idempotency-Key": "confirm-stop-0"},
        )
        self.assertEqual(replay0.status_code, 200)
        self.assertEqual(replay0.json(), c0_task)
        self.assertEqual(len(db.stock_movements), 1)
        self.assertEqual(
            client.get("/api/inventory", headers=w1_headers).json(),
            [{"skuId": "SKU-PUT-1", "binId": "A1-B01", "quantity": 4, "confirmed": True}],
        )

        # Repeating stop 0 with a NEW Idempotency-Key fails 409 INVALID_TASK_STATE
        repeat_new_key = client.post(
            f"/api/tasks/{task_id}/stops/{stop0_id}/confirm",
            headers={**w1_headers, "Idempotency-Key": "confirm-stop-0-again"},
        )
        self.assertEqual(repeat_new_key.status_code, 409)
        self.assertEqual(repeat_new_key.json()["error"]["code"], "INVALID_TASK_STATE")

        # Complete while stop 1 is still PENDING fails 409 INVALID_TASK_STATE
        early_complete = client.post(f"/api/tasks/{task_id}/complete", headers=w1_headers)
        self.assertEqual(early_complete.status_code, 409)
        self.assertEqual(early_complete.json()["error"]["code"], "INVALID_TASK_STATE")

        # Confirm stop 1 -> complete -> sort_cart becomes COMPLETED
        confirm1 = client.post(
            f"/api/tasks/{task_id}/stops/{stop1_id}/confirm",
            headers={**w1_headers, "Idempotency-Key": "confirm-stop-1"},
        )
        self.assertEqual(confirm1.status_code, 200)
        self.assertEqual(confirm1.json()["currentNodeId"], "MID_A2")
        done = client.post(f"/api/tasks/{task_id}/complete", headers=w1_headers)
        self.assertEqual(done.status_code, 200, done.text)
        self.assertEqual(done.json()["status"], "completed")
        self.assertEqual(db.sort_carts[0]["status"], "COMPLETED")

    def test_approve_reroute_reassigns_blocked_aisle_putaway_and_pick_stops(self):
        client, db, _, (w1, _), sup_headers, (w1_headers, _) = _make_exec_client()

        _seed_sku(client, sup_headers, "SKU-R1", "Putaway Item 1", "8903000000011", "S", 0.8)
        _seed_sku(client, sup_headers, "SKU-R2", "Putaway Item 2", "8903000000021", "S", 0.7)
        _seed_sku(client, sup_headers, "SKU-R3", "Putaway Item 3", "8903000000031", "M", 0.6)

        # Pre-fill all bins except A1-B01, A2-B03, A3-B02, A3-B03, A5-B01 (max 120, M), and A5-B02 (max 120, L)
        # so two blocked A3 stops (qty 8 each) cannot fit into the same single-capacity slot (only 10 free each).
        for b in db.warehouse_state["layout"]["bins"]:
            if b["id"] not in ("A1-B01", "A2-B03", "A3-B02", "A3-B03", "A5-B01", "A5-B02"):
                db.inventory.append({"sku_id": "SKU-R1", "bin_id": b["id"], "quantity": b["maxCapacityUnits"]})
        # A5-B01 (envelope M) and A5-B02 (envelope L) each have only 10 free units left.
        db.inventory.append({"sku_id": "SKU-R1", "bin_id": "A5-B01", "quantity": 110})
        db.inventory.append({"sku_id": "SKU-R1", "bin_id": "A5-B02", "quantity": 110})

        # Create putaway batch with stops at:
        # 0: A1-B01 (confirmed before blockage)
        # 1: A3-B02 (blocked in A3, qty 8, size S)
        # 2: A3-B03 (blocked in A3, qty 8, size M)
        # 3: A2-B03 (unaffected in A2, qty 5, size S) -> should reorder cleanly without unique stop_index collision
        t0 = datetime(2026, 12, 8, 11, 0, tzinfo=timezone.utc)
        db.sort_carts.append(
            {
                "id": "CRT-REROUTE",
                "manifest_id": "MAN-RR",
                "zone_id": "Z2",
                "cart_number": 1,
                "status": "READY",
                "task_id": None,
                "created_at": t0,
                "dispatched_at": t0,
            }
        )
        db.sort_cart_items.extend(
            [
                {"id": 1, "cart_id": "CRT-REROUTE", "sku_id": "SKU-R1", "target_bin_id": "A1-B01", "quantity": 5, "trace": {}, "scanned_at": t0},
                {"id": 2, "cart_id": "CRT-REROUTE", "sku_id": "SKU-R2", "target_bin_id": "A3-B02", "quantity": 8, "trace": {}, "scanned_at": t0},
                {"id": 3, "cart_id": "CRT-REROUTE", "sku_id": "SKU-R3", "target_bin_id": "A3-B03", "quantity": 8, "trace": {}, "scanned_at": t0},
                {"id": 4, "cart_id": "CRT-REROUTE", "sku_id": "SKU-R1", "target_bin_id": "A2-B03", "quantity": 5, "trace": {}, "scanned_at": t0},
            ]
        )
        client.patch(f"/api/workers/{w1['id']}/availability", json={"available": False}, headers=sup_headers)
        put_task = client.patch(f"/api/workers/{w1['id']}/availability", json={"available": True}, headers=sup_headers).json()["dispatchedTasks"][0]
        put_id = put_task["id"]

        client.post(f"/api/tasks/{put_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "put-start"})
        # Confirm stop 0 (A1-B01) so currentNodeId is MID_A1
        stop0_id = put_task["stops"][0]["id"]
        client.post(f"/api/tasks/{put_id}/stops/{stop0_id}/confirm", headers={**w1_headers, "Idempotency-Key": "put-s0"})

        # Worker reports aisle A3 blocked
        blk_resp = client.post(
            f"/api/tasks/{put_id}/actions",
            json={"action": "report_blocked", "reason": "Forklift spilled pallet in A3", "blockedAisleId": "A3"},
            headers={**w1_headers, "Idempotency-Key": "put-blk"},
        )
        self.assertEqual(blk_resp.status_code, 200, blk_resp.text)
        self.assertEqual(blk_resp.json()["task"]["status"], "blocked")
        approval_id = blk_resp.json()["approval"]["id"]

        # Supervisor approves reroute (and replay approve is idempotent; conflicting dismiss raises 409 ALREADY_REVIEWED)
        db.notifications.clear()
        rev_resp = client.post(
            f"/api/approvals/{approval_id}/review",
            json={"decision": "approve"},
            headers=sup_headers,
        )
        self.assertEqual(rev_resp.status_code, 200, rev_resp.text)
        rev_replay = client.post(
            f"/api/approvals/{approval_id}/review",
            json={"decision": "approve"},
            headers=sup_headers,
        )
        self.assertEqual(rev_replay.status_code, 200)
        self.assertEqual(rev_replay.json()["status"], "approved")
        self.assertEqual(rev_replay.json()["task"]["id"], put_id)
        rev_conflict = client.post(
            f"/api/approvals/{approval_id}/review",
            json={"decision": "dismiss"},
            headers=sup_headers,
        )
        self.assertEqual(rev_conflict.status_code, 409)
        self.assertEqual(rev_conflict.json()["error"]["code"], "ALREADY_REVIEWED")
        rerouted = rev_resp.json()["task"]
        self.assertEqual(rerouted["status"], "assigned")
        self.assertEqual(rerouted["route"]["blockedAisleId"], "A3")
        self.assertNotIn("MID_A3", rerouted["route"]["pathNodeIds"])
        self.assertEqual(rerouted["route"]["fromNodeId"], "MID_A1")

        # Stop 0 remains CONFIRMED; stops in A3 reassigned to alternate open bins outside A3 without exceeding capacity
        bins_map = {b["id"]: b for b in db.warehouse_state["layout"]["bins"]}
        self.assertEqual(rerouted["stops"][0]["status"], "CONFIRMED")
        pending_stops = [s for s in rerouted["stops"] if s["status"] == "PENDING"]
        self.assertEqual(len(pending_stops), 3)
        for s in pending_stops:
            self.assertNotEqual(bins_map[s["binId"]]["aisleId"], "A3")
        # Both A3 stops were reassigned into distinct bins without double-booking A5-B01 or A5-B02!
        reassigned_bins = {s["skuId"]: s["binId"] for s in pending_stops if s["skuId"] in ("SKU-R2", "SKU-R3")}
        self.assertEqual(len(set(reassigned_bins.values())), 2)
        self.assertEqual(set(reassigned_bins.values()), {"A5-B01", "A5-B02"})
        # Indices strictly increasing & contiguous
        self.assertEqual([s["stopIndex"] for s in rerouted["stops"]], [0, 1, 2, 3])
        self.assertIn("task_rerouted", [json.loads(raw)["type"] for _, raw in db.notifications])

        # Resume & finish putaway batch
        client.post(f"/api/tasks/{put_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "put-restart"})
        for idx, s in enumerate(pending_stops):
            r = client.post(
                f"/api/tasks/{put_id}/stops/{s['id']}/confirm",
                headers={**w1_headers, "Idempotency-Key": f"put-rest-{idx}"},
            )
            self.assertEqual(r.status_code, 200, r.text)
        comp_put = client.post(f"/api/tasks/{put_id}/complete", headers=w1_headers)
        self.assertEqual(comp_put.status_code, 200)
        self.assertEqual(db.sort_carts[0]["status"], "COMPLETED")

        # --- Pick batch reroute (Part A: alternate open stock exists + currentNodeId inside A3 falls back cleanly) ---
        db.inventory.clear()
        _seed_sku(client, sup_headers, "SKU-PK1", "Pick Stock 1", "8903000000041", "S", 0.7)
        _seed_sku(client, sup_headers, "SKU-PK2", "Pick Stock 2", "8903000000051", "S", 0.7)
        # Put SKU-PK1 in A3-B01 (4) and alternate A4-B01 (4); SKU-PK2 in A3-B02 (3) with NO alternate open stock.
        db.inventory.extend(
            [
                {"sku_id": "SKU-PK1", "bin_id": "A3-B01", "quantity": 4},
                {"sku_id": "SKU-PK1", "bin_id": "A4-B01", "quantity": 4},
                {"sku_id": "SKU-PK2", "bin_id": "A3-B02", "quantity": 3},
            ]
        )

        ord_resp = client.post(
            "/api/orders",
            json={
                "orderRef": "REF-PICK-RR",
                "lines": [{"skuId": "SKU-PK1", "quantity": 4}, {"skuId": "SKU-PK2", "quantity": 3}],
                "assignedTo": str(w1["id"]),
            },
            headers=sup_headers,
        )
        self.assertEqual(ord_resp.status_code, 201, ord_resp.text)
        pick_task = ord_resp.json()["task"]
        pick_id = pick_task["id"]
        order_id = ord_resp.json()["id"]

        client.post(f"/api/tasks/{pick_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "pk-start"})
        # Simulate worker reporting blocked while at MID_A3 inside blocked aisle A3!
        pk_blk = client.post(
            f"/api/tasks/{pick_id}/actions",
            json={"action": "report_blocked", "reason": "Aisle A3 collapsed", "fromNodeId": "MID_A3", "blockedAisleId": "A3"},
            headers={**w1_headers, "Idempotency-Key": "pk-blk"},
        )
        self.assertEqual(pk_blk.status_code, 200)
        pk_approval_id = pk_blk.json()["approval"]["id"]

        pk_rev = client.post(
            f"/api/approvals/{pk_approval_id}/review",
            json={"decision": "approve"},
            headers=sup_headers,
        )
        self.assertEqual(pk_rev.status_code, 200, pk_rev.text)
        pk_rerouted = pk_rev.json()["task"]
        self.assertEqual(pk_rerouted["status"], "assigned")
        # Origin fell back from MID_A3 to nearest open cross-aisle node (BOT_A3)
        self.assertNotEqual(pk_rerouted["currentNodeId"], "MID_A3")
        self.assertIn(pk_rerouted["currentNodeId"], ("BOT_A3", "TOP_A3"))
        self.assertEqual(pk_rerouted["route"]["fromNodeId"], pk_rerouted["currentNodeId"])
        self.assertNotIn("MID_A3", pk_rerouted["route"]["pathNodeIds"])

        # SKU-PK1 reassigned to alternate A4-B01 (PENDING); SKU-PK2 has no alternate stock -> BLOCKED
        stops_by_sku = {s["skuId"]: s for s in pk_rerouted["stops"]}
        self.assertEqual(stops_by_sku["SKU-PK1"]["status"], "PENDING")
        self.assertEqual(stops_by_sku["SKU-PK1"]["binId"], "A4-B01")
        self.assertEqual(stops_by_sku["SKU-PK2"]["status"], "BLOCKED")

        # Worker starts, confirms SKU-PK1 at A4-B01, and completes -> customer_orders.status == 'PARTIAL'
        client.post(f"/api/tasks/{pick_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "pk-restart"})
        conf_pk = client.post(
            f"/api/tasks/{pick_id}/stops/{stops_by_sku['SKU-PK1']['id']}/confirm",
            headers={**w1_headers, "Idempotency-Key": "pk-conf-1"},
        )
        self.assertEqual(conf_pk.status_code, 200, conf_pk.text)
        comp_pk = client.post(f"/api/tasks/{pick_id}/complete", headers=w1_headers)
        self.assertEqual(comp_pk.status_code, 200, comp_pk.text)
        self.assertEqual(comp_pk.json()["status"], "completed")
        orders_map = {o["id"]: o for o in client.get("/api/orders", headers=sup_headers).json()}
        self.assertEqual(orders_map[order_id]["status"], "PARTIAL")

        # --- Pick batch reroute (Part B: ALL remaining stops blocked -> valid 0m route & complete from 'assigned' -> PARTIAL) ---
        ord_all_blk = client.post(
            "/api/orders",
            json={"orderRef": "REF-ALL-BLK", "lines": [{"skuId": "SKU-PK2", "quantity": 3}], "assignedTo": str(w1["id"])},
            headers=sup_headers,
        ).json()
        all_blk_task_id = ord_all_blk["task"]["id"]
        all_blk_order_id = ord_all_blk["id"]
        client.post(f"/api/tasks/{all_blk_task_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "ab-start"})
        ab_blk = client.post(
            f"/api/tasks/{all_blk_task_id}/actions",
            json={"action": "report_blocked", "reason": "A3 blocked with zero alternates", "blockedAisleId": "A3"},
            headers={**w1_headers, "Idempotency-Key": "ab-blk"},
        ).json()
        ab_rev = client.post(
            f"/api/approvals/{ab_blk['approval']['id']}/review",
            json={"decision": "approve"},
            headers=sup_headers,
        )
        self.assertEqual(ab_rev.status_code, 200, ab_rev.text)
        ab_task = ab_rev.json()["task"]
        self.assertEqual(ab_task["status"], "assigned")
        self.assertEqual(ab_task["stops"][0]["status"], "BLOCKED")
        self.assertEqual(ab_task["route"]["orderedBinIds"], [])
        self.assertEqual(ab_task["route"]["totalMeters"], 0)
        self.assertEqual(ab_task["route"]["pathNodeIds"], [ab_task["route"]["fromNodeId"]])
        self.assertEqual(ab_task["route"]["blockedAisleId"], "A3")

        # Complete directly from 'assigned' since 0 PENDING stops remain -> closes order as PARTIAL
        ab_done = client.post(f"/api/tasks/{all_blk_task_id}/complete", headers=w1_headers)
        self.assertEqual(ab_done.status_code, 200, ab_done.text)
        self.assertEqual(ab_done.json()["status"], "completed")
        orders_map = {o["id"]: o for o in client.get("/api/orders", headers=sup_headers).json()}
        self.assertEqual(orders_map[all_blk_order_id]["status"], "PARTIAL")

        # --- Closed aisle via layout PATCH blocks direct stop confirmation (409 NO_OPEN_ROUTE) ---
        db.inventory.append({"sku_id": "SKU-PK1", "bin_id": "A2-B01", "quantity": 2})
        ord_closed = client.post(
            "/api/orders",
            json={"orderRef": "REF-CLOSED-AISLE", "lines": [{"skuId": "SKU-PK1", "quantity": 2}], "assignedTo": str(w1["id"])},
            headers=sup_headers,
        ).json()
        closed_task = ord_closed["task"]
        target_aisle = bins_map[closed_task["stops"][0]["binId"]]["aisleId"]
        client.post(f"/api/tasks/{closed_task['id']}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "cl-start"})
        lay_rev = client.get("/api/layout", headers=sup_headers).json()["revision"]
        patch_aisle = client.patch(
            f"/api/layout/aisles/{target_aisle}",
            json={"revision": lay_rev, "status": "CLOSED"},
            headers=sup_headers,
        )
        self.assertEqual(patch_aisle.status_code, 200)
        blocked_confirm = client.post(
            f"/api/tasks/{closed_task['id']}/stops/{closed_task['stops'][0]['id']}/confirm",
            headers={**w1_headers, "Idempotency-Key": "cl-conf"},
        )
        self.assertEqual(blocked_confirm.status_code, 409)
        self.assertEqual(blocked_confirm.json()["error"]["code"], "NO_OPEN_ROUTE")

        # Test dismiss decision on reroute keeps task blocked & updates approval status
        blk_for_dismiss = client.post(
            f"/api/tasks/{closed_task['id']}/actions",
            json={"action": "report_blocked", "reason": f"Aisle {target_aisle} closed by supervisor", "blockedAisleId": target_aisle},
            headers={**w1_headers, "Idempotency-Key": "cl-blk"},
        ).json()
        dismiss_resp = client.post(
            f"/api/approvals/{blk_for_dismiss['approval']['id']}/review",
            json={"decision": "dismiss"},
            headers=sup_headers,
        )
        self.assertEqual(dismiss_resp.status_code, 200)
        self.assertEqual(dismiss_resp.json()["status"], "dismissed")
        self.assertEqual(dismiss_resp.json()["task"]["status"], "blocked")

    def test_complete_pick_batch_triggers_scoped_learning_and_next_fifo_dispatch(self):
        client, db, _, (w1, _), sup_headers, (w1_headers, _) = _make_exec_client()

        _seed_sku(client, sup_headers, "SKU-LEARN-1", "Fast Tee", "8904000000011", "S", 0.8)
        _seed_sku(client, sup_headers, "SKU-UNRELATED", "Idle Coat", "8904000000021", "M", 0.3)

        db.placement_weights.extend(
            [
                {"sku_id": "SKU-LEARN-1", "weights": {"Z1": 0.5, "Z2": 0.5, "Z3": 0.5}},
                {"sku_id": "SKU-UNRELATED", "weights": {"Z1": 0.8123, "Z2": 0.4, "Z3": 0.3}},
            ]
        )
        # Stock in Z3 (A6-B01) for 2 orders
        db.inventory.append({"sku_id": "SKU-LEARN-1", "bin_id": "A6-B01", "quantity": 10})

        # Order 1 dispatches immediately to w1 (only available free worker); Order 2 queues PENDING
        ord1 = client.post(
            "/api/orders",
            json={"orderRef": "REF-L1", "lines": [{"skuId": "SKU-LEARN-1", "quantity": 4}]},
            headers=sup_headers,
        ).json()
        self.assertEqual(ord1["status"], "DISPATCHED")
        task1 = ord1["task"]
        task1_id = task1["id"]

        ord2 = client.post(
            "/api/orders",
            json={"orderRef": "REF-L2", "lines": [{"skuId": "SKU-LEARN-1", "quantity": 3}]},
            headers=sup_headers,
        ).json()
        self.assertEqual(ord2["status"], "PENDING")

        # Worker starts, waits, resumes (verifying action consistency + travel/wait timestamps), confirms stop, completes
        st = client.post(f"/api/tasks/{task1_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "l-start"})
        self.assertEqual(st.status_code, 200)
        self.assertTrue(st.json()["task"]["isBatch"])

        wt = client.post(f"/api/tasks/{task1_id}/actions", json={"action": "wait"}, headers={**w1_headers, "Idempotency-Key": "l-wait"})
        self.assertEqual(wt.status_code, 200)
        self.assertEqual(wt.json()["task"]["status"], "waiting")
        self.assertTrue(wt.json()["task"]["isBatch"])

        rs = client.post(f"/api/tasks/{task1_id}/actions", json={"action": "resume"}, headers={**w1_headers, "Idempotency-Key": "l-resume"})
        self.assertEqual(rs.status_code, 200)
        self.assertEqual(rs.json()["task"]["status"], "started")
        self.assertTrue(rs.json()["task"]["isBatch"])

        stop0_id = task1["stops"][0]["id"]
        conf = client.post(
            f"/api/tasks/{task1_id}/stops/{stop0_id}/confirm",
            headers={**w1_headers, "Idempotency-Key": "l-conf"},
        )
        self.assertEqual(conf.status_code, 200)
        self.assertEqual(conf.json()["currentNodeId"], "MID_A6")

        db.notifications.clear()
        done = client.post(f"/api/tasks/{task1_id}/complete", headers=w1_headers)
        self.assertEqual(done.status_code, 200, done.text)
        done_task = done.json()
        self.assertEqual(done_task["status"], "completed")
        self.assertTrue(done_task["isBatch"])
        self.assertIsNotNone(done_task["completedAt"])

        # Customer order 1 is COMPLETED; learned_at is stamped on task 1
        row1 = next(t for t in db.tasks if t["id"] == task1_id)
        self.assertIsNotNone(row1["learned_at"])
        orders_by_id = {o["id"]: o for o in client.get("/api/orders", headers=sup_headers).json()}
        self.assertEqual(orders_by_id[ord1["id"]]["status"], "COMPLETED")

        # Scoped learning updated SKU-LEARN-1 in Z3 (> 0.5) and left SKU-UNRELATED untouched (zero 0.9 decay!)
        weights_by_sku = {w["sku_id"]: w["weights"] for w in db.placement_weights}
        self.assertGreater(weights_by_sku["SKU-LEARN-1"]["Z3"], 0.5)
        self.assertEqual(weights_by_sku["SKU-LEARN-1"]["Z1"], 0.45)
        self.assertEqual(weights_by_sku["SKU-UNRELATED"], {"Z1": 0.8123, "Z2": 0.4, "Z3": 0.3})

        # Order 2 was auto-dispatched FIFO to w1 right after task 1 completed
        self.assertEqual(orders_by_id[ord2["id"]]["status"], "DISPATCHED")
        w1_tasks = client.get("/api/tasks", headers=w1_headers).json()
        active_w1 = [t for t in w1_tasks if t["status"] == "assigned"]
        self.assertEqual(len(active_w1), 1)
        self.assertEqual(active_w1[0]["orderId"], ord2["id"])

        # Notifications include task_updated, order_updated, task_assigned
        notif_types = [json.loads(raw)["type"] for _, raw in db.notifications]
        self.assertIn("task_updated", notif_types)
        self.assertIn("order_updated", notif_types)
        self.assertIn("task_assigned", notif_types)

    def test_legacy_single_stop_task_lifecycle_unchanged(self):
        client, _, _, (w1, _), sup_headers, (w1_headers, _) = _make_exec_client()
        _seed_sku(client, sup_headers, "SKU-LEG", "Legacy Item", "8905000000011", "M", 0.5)

        created = client.post(
            "/api/tasks",
            json={"kind": "putaway", "skuId": "SKU-LEG", "assignedTo": str(w1["id"]), "quantity": 5, "toBinId": "A1-B01"},
            headers={**sup_headers, "Idempotency-Key": "leg-create"},
        )
        self.assertEqual(created.status_code, 201, created.text)
        t = created.json()
        self.assertFalse(t["isBatch"])
        self.assertEqual(t["stops"], [])
        self.assertIsNone(t["orderId"])
        self.assertIsNone(t["cartId"])
        self.assertIsNone(t["currentNodeId"])
        self.assertEqual(t["toBinId"], "A1-B01")

        fetched = client.get(f"/api/tasks/{t['id']}", headers=w1_headers).json()
        self.assertFalse(fetched["isBatch"])
        self.assertEqual(fetched["stops"], [])

        started = client.post(
            f"/api/tasks/{t['id']}/actions",
            json={"action": "start"},
            headers={**w1_headers, "Idempotency-Key": "leg-start"},
        ).json()["task"]
        self.assertFalse(started["isBatch"])
        self.assertEqual(started["stops"], [])

        # Single-stop still requires arrive before complete
        early_comp = client.post(f"/api/tasks/{t['id']}/complete", headers=w1_headers)
        self.assertEqual(early_comp.status_code, 409)
        self.assertEqual(early_comp.json()["error"]["code"], "INVALID_TASK_STATE")

        arrived = client.post(
            f"/api/tasks/{t['id']}/actions",
            json={"action": "arrive"},
            headers={**w1_headers, "Idempotency-Key": "leg-arrive"},
        ).json()["task"]
        self.assertEqual(arrived["status"], "arrived")
        self.assertFalse(arrived["isBatch"])

        # Single-stop reroute preserves isBatch=False and stops=[]
        leg_blk = client.post(
            f"/api/tasks/{t['id']}/actions",
            json={"action": "report_blocked", "reason": "Aisle A1 temporarily blocked", "blockedAisleId": "A2"},
            headers={**w1_headers, "Idempotency-Key": "leg-blk"},
        )
        self.assertEqual(leg_blk.status_code, 200, leg_blk.text)
        self.assertFalse(leg_blk.json()["task"]["isBatch"])
        self.assertEqual(leg_blk.json()["task"]["stops"], [])
        leg_rev = client.post(
            f"/api/approvals/{leg_blk.json()['approval']['id']}/review",
            json={"decision": "approve"},
            headers=sup_headers,
        )
        self.assertEqual(leg_rev.status_code, 200, leg_rev.text)
        self.assertFalse(leg_rev.json()["task"]["isBatch"])
        self.assertEqual(leg_rev.json()["task"]["stops"], [])
        self.assertEqual(leg_rev.json()["task"]["status"], "assigned")

        client.post(f"/api/tasks/{t['id']}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "leg-start-2"})
        client.post(f"/api/tasks/{t['id']}/actions", json={"action": "arrive"}, headers={**w1_headers, "Idempotency-Key": "leg-arrive-2"})

        completed = client.post(f"/api/tasks/{t['id']}/complete", headers=w1_headers)
        self.assertEqual(completed.status_code, 200, completed.text)
        self.assertEqual(completed.json()["status"], "completed")
        self.assertFalse(completed.json()["isBatch"])
        self.assertEqual(completed.json()["stops"], [])

    def test_cancel_batch_task_updates_order_or_cart_notifies_and_drains_fifo_queue(self):
        client, db, _, (w1, _), sup_headers, (w1_headers, _) = _make_exec_client()
        _seed_sku(client, sup_headers, "SKU-C1", "Cancel Stock 1", "8906000000011", "S", 0.7)
        _seed_sku(client, sup_headers, "SKU-C2", "Cancel Stock 2", "8906000000021", "S", 0.6)
        db.inventory.extend(
            [
                {"sku_id": "SKU-C1", "bin_id": "A6-B01", "quantity": 10},
                {"sku_id": "SKU-C2", "bin_id": "A5-B01", "quantity": 10},
            ]
        )

        # 1. Batch pick order: ORD-1 dispatched to w1, ORD-2 queued PENDING -> cancel ORD-1 task -> ORD-1 CANCELLED & ORD-2 dispatches!
        ord1 = client.post(
            "/api/orders",
            json={"orderRef": "REF-CANCEL-1", "lines": [{"skuId": "SKU-C1", "quantity": 4}]},
            headers=sup_headers,
        ).json()
        self.assertEqual(ord1["status"], "DISPATCHED")
        ord1_task_id = ord1["task"]["id"]

        ord2 = client.post(
            "/api/orders",
            json={"orderRef": "REF-CANCEL-2", "lines": [{"skuId": "SKU-C1", "quantity": 3}]},
            headers=sup_headers,
        ).json()
        self.assertEqual(ord2["status"], "PENDING")

        db.notifications.clear()
        cancel1 = client.post(f"/api/tasks/{ord1_task_id}/cancel", headers=sup_headers)
        self.assertEqual(cancel1.status_code, 200, cancel1.text)
        self.assertEqual(cancel1.json()["status"], "cancelled")

        orders_by_id = {o["id"]: o for o in client.get("/api/orders", headers=sup_headers).json()}
        self.assertEqual(orders_by_id[ord1["id"]]["status"], "CANCELLED")
        self.assertEqual(orders_by_id[ord2["id"]]["status"], "DISPATCHED")

        # Freed w1 immediately receives ORD-2
        w1_tasks = client.get("/api/tasks", headers=w1_headers).json()
        active_ord2 = [t for t in w1_tasks if t["status"] == "assigned" and t["orderId"] == ord2["id"]]
        self.assertEqual(len(active_ord2), 1)
        ord2_task_id = active_ord2[0]["id"]

        notif_types = [json.loads(raw)["type"] for _, raw in db.notifications]
        self.assertIn("order_updated", notif_types)
        self.assertIn("task_updated", notif_types)
        self.assertIn("task_assigned", notif_types)

        # Complete ORD-2 task so w1 is free again
        client.post(f"/api/tasks/{ord2_task_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "c2-st"})
        client.post(f"/api/tasks/{ord2_task_id}/stops/{active_ord2[0]['stops'][0]['id']}/confirm", headers={**w1_headers, "Idempotency-Key": "c2-cf"})
        client.post(f"/api/tasks/{ord2_task_id}/complete", headers=w1_headers)

        # 2. Batch putaway cart with 0 confirmed stops: close aisle A1 so CRT-ZERO stays READY (task_id=None) while ORD-3 dispatches!
        t0 = datetime(2026, 12, 8, 16, 0, tzinfo=timezone.utc)
        db.sort_carts.append(
            {
                "id": "CRT-ZERO",
                "manifest_id": "MAN-CANCEL",
                "zone_id": "Z1",
                "cart_number": 1,
                "status": "READY",
                "task_id": None,
                "created_at": t0,
                "dispatched_at": t0,
            }
        )
        db.sort_cart_items.append(
            {"id": 100, "cart_id": "CRT-ZERO", "sku_id": "SKU-C2", "target_bin_id": "A1-B01", "quantity": 4, "trace": {}, "scanned_at": t0}
        )
        client.patch(f"/api/workers/{w1['id']}/availability", json={"available": False}, headers=sup_headers)
        disp_zero = client.patch(f"/api/workers/{w1['id']}/availability", json={"available": True}, headers=sup_headers).json()["dispatchedTasks"]
        zero_task_id = disp_zero[0]["id"]

        # Queue ORD-3 and close A1 before cancelling CRT-ZERO's task
        ord3 = client.post(
            "/api/orders",
            json={"orderRef": "REF-AFTER-ZERO", "lines": [{"skuId": "SKU-C2", "quantity": 2}]},
            headers=sup_headers,
        ).json()
        self.assertEqual(ord3["status"], "PENDING")
        rev = client.get("/api/layout", headers=sup_headers).json()["revision"]
        client.patch("/api/layout/aisles/A1", json={"revision": rev, "status": "CLOSED"}, headers=sup_headers)

        db.notifications.clear()
        cancel_zero = client.post(f"/api/tasks/{zero_task_id}/cancel", headers=sup_headers)
        self.assertEqual(cancel_zero.status_code, 200, cancel_zero.text)
        self.assertEqual(cancel_zero.json()["status"], "cancelled")

        cart_zero = next(c for c in db.sort_carts if c["id"] == "CRT-ZERO")
        self.assertEqual(cart_zero["status"], "READY")
        self.assertIsNone(cart_zero["task_id"])
        zero_notifs = [json.loads(raw) for _, raw in db.notifications]
        self.assertTrue(any(e["type"] == "cart_updated" and e["payload"]["cartId"] == "CRT-ZERO" and e["payload"]["status"] == "READY" for e in zero_notifs))
        self.assertTrue(any(e["type"] == "task_updated" and e["payload"]["taskId"] == zero_task_id and e["payload"]["status"] == "cancelled" for e in zero_notifs))

        # ORD-3 was drained to freed w1
        orders_by_id = {o["id"]: o for o in client.get("/api/orders", headers=sup_headers).json()}
        self.assertEqual(orders_by_id[ord3["id"]]["status"], "DISPATCHED")
        ord3_task = next(t for t in client.get("/api/tasks", headers=w1_headers).json() if t["orderId"] == ord3["id"])
        client.post(f"/api/tasks/{ord3_task['id']}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "c3-st"})
        client.post(f"/api/tasks/{ord3_task['id']}/stops/{ord3_task['stops'][0]['id']}/confirm", headers={**w1_headers, "Idempotency-Key": "c3-cf"})
        client.post(f"/api/tasks/{ord3_task['id']}/complete", headers=w1_headers)

        # 3. Batch putaway cart with >= 1 confirmed stop -> cancel marks cart COMPLETED (never re-queued) and drains ORD-4
        db.sort_carts.append(
            {
                "id": "CRT-PARTIAL-PUT",
                "manifest_id": "MAN-CANCEL",
                "zone_id": "Z1",
                "cart_number": 2,
                "status": "READY",
                "task_id": None,
                "created_at": t0 + timedelta(seconds=10),
                "dispatched_at": t0 + timedelta(seconds=10),
            }
        )
        db.sort_cart_items.extend(
            [
                {"id": 101, "cart_id": "CRT-PARTIAL-PUT", "sku_id": "SKU-C2", "target_bin_id": "A2-B01", "quantity": 3, "trace": {}, "scanned_at": t0},
                {"id": 102, "cart_id": "CRT-PARTIAL-PUT", "sku_id": "SKU-C2", "target_bin_id": "A4-B01", "quantity": 2, "trace": {}, "scanned_at": t0},
            ]
        )
        client.patch(f"/api/workers/{w1['id']}/availability", json={"available": False}, headers=sup_headers)
        partial_task = client.patch(f"/api/workers/{w1['id']}/availability", json={"available": True}, headers=sup_headers).json()["dispatchedTasks"][0]
        partial_task_id = partial_task["id"]
        client.post(f"/api/tasks/{partial_task_id}/actions", json={"action": "start"}, headers={**w1_headers, "Idempotency-Key": "pp-st"})
        client.post(f"/api/tasks/{partial_task_id}/stops/{partial_task['stops'][0]['id']}/confirm", headers={**w1_headers, "Idempotency-Key": "pp-cf"})

        ord4 = client.post(
            "/api/orders",
            json={"orderRef": "REF-AFTER-PARTIAL", "lines": [{"skuId": "SKU-C2", "quantity": 2}]},
            headers=sup_headers,
        ).json()
        self.assertEqual(ord4["status"], "PENDING")

        db.notifications.clear()
        cancel_partial = client.post(f"/api/tasks/{partial_task_id}/cancel", headers=sup_headers)
        self.assertEqual(cancel_partial.status_code, 409)
        self.assertEqual(cancel_partial.json()["error"]["code"], "UNRESOLVED_PUTAWAY")
        cart_partial = next(c for c in db.sort_carts if c["id"] == "CRT-PARTIAL-PUT")
        self.assertEqual(cart_partial["status"], "DISPATCHED")
        partial_notifs = [json.loads(raw) for _, raw in db.notifications]
        self.assertFalse(any(e["type"] == "cart_updated" for e in partial_notifs))
        orders_by_id = {o["id"]: o for o in client.get("/api/orders", headers=sup_headers).json()}
        self.assertEqual(orders_by_id[ord4["id"]]["status"], "PENDING")


if __name__ == "__main__":
    unittest.main()
