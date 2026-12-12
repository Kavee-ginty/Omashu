from collections import Counter
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import secrets
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from omashu import auth as auth_mod
from omashu import main as main_mod
from omashu.db import DEMO as DB_DEMO, build_pool, migrate
from omashu.engine import SIZES, fit, shortest, station
from omashu.warehouse import change_stock


DEMO = json.loads(
    (Path(__file__).resolve().parents[1] / "python" / "omashu" / "demo.json").read_text(encoding="utf-8-sig")
)

VALID_TASK_STATUSES = {"assigned", "started", "waiting", "arrived", "blocked", "completed", "cancelled"}
VALID_CART_STATUSES = {"FILLING", "READY", "DISPATCHED", "COMPLETED"}
VALID_ORDER_STATUSES = {"PENDING", "DISPATCHED", "COMPLETED", "PARTIAL", "CANCELLED"}
VALID_STOP_STATUSES = {"PENDING", "CONFIRMED", "BLOCKED", "SKIPPED"}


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
    """In-memory psycopg dict_row-compatible DB modeling 001 + 002 + 003 tables and constraints."""

    def __init__(self):
        self.app_users = []
        self.sessions = []
        self.warehouse_state = {"singleton": True, "layout": deepcopy(DEMO["layout"]), "revision": 1}
        self.skus = []
        self.inventory = []
        self.tasks = []
        self.task_stops = []
        self.task_events = []
        self.approvals = []
        self.stock_movements = []
        self.idempotency_keys = []
        self.placement_weights = []
        self.demand_events = []
        self.intake_manifests = []
        self.sort_carts = []
        self.sort_cart_items = []
        self.customer_orders = []
        self.customer_order_lines = []
        self.notifications = []
        self._seq = 0

    def _next_id(self):
        self._seq += 1
        return self._seq

    def execute(self, sql, params=(), prepare=True):
        params = tuple(_unwrap(p) for p in (params or ()))
        norm = re.sub(r"\s+", " ", sql).strip()
        lower = norm.lower()

        # Notifications
        if lower.startswith("select pg_notify("):
            self.notifications.append(("omashu_events", params[0]))
            return FakeCursor([], rowcount=1)

        # Auth session lookup
        if "from sessions s join app_users u on u.id=s.user_id" in lower:
            digest = params[0]
            now = datetime.now(timezone.utc)
            sess = next((s for s in self.sessions if s["token_hash"] == digest and s["expires_at"] > now), None)
            if not sess:
                return FakeCursor([], rowcount=0)
            user = next((u for u in self.app_users if u["id"] == sess["user_id"]), None)
            if not user:
                return FakeCursor([], rowcount=0)
            row = {"id": user["id"], "username": user["username"], "role": user["role"]}
            return FakeCursor([row], rowcount=1)

        # Warehouse state
        if lower.startswith("select layout, revision from warehouse_state where singleton"):
            row = {"layout": self.warehouse_state["layout"], "revision": self.warehouse_state["revision"]}
            return FakeCursor([row], rowcount=1)

        if lower.startswith("update warehouse_state set layout=%s,revision=revision+1"):
            (layout,) = params
            self.warehouse_state["layout"] = deepcopy(layout)
            self.warehouse_state["revision"] += 1
            row = {"layout": self.warehouse_state["layout"], "revision": self.warehouse_state["revision"]}
            return FakeCursor([row], rowcount=1)

        # App users / workers
        if lower.startswith("select id, username, available from app_users where id = %s"):
            rows = [{"id": u["id"], "username": u["username"], "available": u["available"]}
                    for u in self.app_users if str(u["id"]) == str(params[0]) and u["role"] == "worker"]
            return FakeCursor(rows)
        if lower.startswith("select id,username,available from app_users where role='worker'"):
            limit, offset = params
            rows = sorted(
                [
                    {"id": u["id"], "username": u["username"], "available": u["available"]}
                    for u in self.app_users
                    if u["role"] == "worker"
                ],
                key=lambda r: r["username"],
            )[offset : offset + limit]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select id,username from app_users where role='worker'"):
            limit, offset = params
            rows = sorted(
                [{"id": u["id"], "username": u["username"]} for u in self.app_users if u["role"] == "worker"],
                key=lambda r: r["username"],
            )[offset : offset + limit]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("update app_users set available="):
            available, worker_id = params
            for u in self.app_users:
                if str(u["id"]) == str(worker_id) and u["role"] == "worker":
                    u["available"] = bool(available)
                    row = {"id": u["id"], "username": u["username"], "available": u["available"]}
                    return FakeCursor([row], rowcount=1)
            return FakeCursor([], rowcount=0)

        if "from app_users" in lower and "role = 'worker'" in lower and "available = true" in lower:
            busy_workers = {str(t["assigned_to"]) for t in self.tasks if t["status"] not in ("completed", "cancelled")}
            rows = sorted(
                [
                    {"id": u["id"], "username": u["username"]}
                    for u in self.app_users
                    if u["role"] == "worker" and u["available"] and str(u["id"]) not in busy_workers
                ],
                key=lambda u: (u["username"], str(u["id"])),
            )
            return FakeCursor(rows, rowcount=len(rows))

        if "from app_users where id" in lower and "role" in lower:
            worker_id = params[0]
            rows = [
                {"id": u["id"], "username": u["username"], "available": u["available"]}
                for u in self.app_users
                if str(u["id"]) == str(worker_id) and u["role"] == "worker"
            ]
            return FakeCursor(rows, rowcount=len(rows))

        # Idempotency keys
        if lower.startswith("select payload_hash, result from idempotency_keys"):
            user_id, scope, key = params
            rows = [
                {"payload_hash": r["payload_hash"], "result": r["result"]}
                for r in self.idempotency_keys
                if str(r["user_id"]) == str(user_id) and r["scope"] == scope and r["key"] == key
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("insert into idempotency_keys"):
            user_id, scope, key, digest, result = params
            assert not any(
                str(r["user_id"]) == str(user_id) and r["scope"] == scope and r["key"] == key
                for r in self.idempotency_keys
            )
            self.idempotency_keys.append(
                {
                    "user_id": user_id,
                    "scope": scope,
                    "key": key,
                    "payload_hash": digest,
                    "result": deepcopy(result),
                }
            )
            return FakeCursor([], rowcount=1)

        # SKUs
        if lower.startswith("update skus set item="):
            item, sku_id = params
            for row in self.skus:
                if row["id"] == sku_id:
                    row["item"] = deepcopy(item)
                    return FakeCursor([], rowcount=1)
            return FakeCursor([], rowcount=0)

        if lower.startswith("insert into skus"):
            sku_id, item = params
            barcode = item.get("barcode")
            dup = any(
                s["id"] == sku_id or (barcode is not None and s["barcode"] == barcode)
                for s in self.skus
            )
            if dup:
                return FakeCursor([], rowcount=0)
            self.skus.append({"id": sku_id, "item": deepcopy(item), "barcode": barcode})
            return FakeCursor([], rowcount=1)

        if lower == "select id,item from skus":
            rows = [{"id": s["id"], "item": s["item"]} for s in self.skus]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select id, item from skus"):
            rows = [{"id": s["id"], "item": s["item"]} for s in self.skus]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select item from skus where id="):
            sku_id = params[0]
            rows = [{"item": s["item"]} for s in self.skus if s["id"] == sku_id]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select item from skus where barcode"):
            barcode = params[0]
            rows = [{"item": s["item"]} for s in self.skus if s["barcode"] == barcode]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select item FROM skus WHERE (%s::text IS NULL".lower()):
            barcode, _, limit, offset = params
            filtered = [s for s in self.skus if barcode is None or s["barcode"] == barcode]
            filtered.sort(key=lambda s: s["id"])
            rows = [{"item": s["item"]} for s in filtered[offset : offset + limit]]
            return FakeCursor(rows, rowcount=len(rows))

        # Placement weights & demand events
        if lower.startswith("select weights from placement_weights where sku_id"):
            sku_id = params[0]
            rows = [{"weights": w["weights"]} for w in self.placement_weights if w["sku_id"] == sku_id]
            return FakeCursor(rows, rowcount=len(rows))

        if lower == "select event from demand_events":
            rows = [{"event": d["event"]} for d in self.demand_events]
            return FakeCursor(rows, rowcount=len(rows))

        # Inventory & stock
        if lower == "select * from inventory where quantity>0":
            rows = [r for r in self.inventory if r["quantity"] > 0]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("insert into inventory (sku_id,bin_id,quantity)"):
            sku_id, bin_id, delta = params
            assert delta > 0
            for r in self.inventory:
                if r["sku_id"] == sku_id and r["bin_id"] == bin_id:
                    r["quantity"] += delta
                    return FakeCursor([], rowcount=1)
            self.inventory.append({"sku_id": sku_id, "bin_id": bin_id, "quantity": delta})
            return FakeCursor([], rowcount=1)

        if lower.startswith("select * from tasks where status not in ('completed','cancelled')"):
            except_task = params[0] if params else None
            rows = [
                t
                for t in self.tasks
                if t["status"] not in ("completed", "cancelled") and t["id"] != except_task
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if "from sort_cart_items" in lower and "join sort_carts" in lower and "group by sci.target_bin_id" in lower:
            ready_cart_ids = {c["id"] for c in self.sort_carts if c["status"] in ("FILLING", "READY")}
            sums = Counter()
            for item in self.sort_cart_items:
                if item["cart_id"] in ready_cart_ids:
                    sums[item["target_bin_id"]] += item["quantity"]
            rows = [{"bin_id": bin_id, "qty": qty} for bin_id, qty in sorted(sums.items())]
            return FakeCursor(rows, rowcount=len(rows))

        if "from sort_cart_items" in lower and "join sort_carts" in lower and "where sc.status in ('filling', 'ready')" in lower:
            if "count(" in lower:
                counts = {}
                for c in self.sort_carts:
                    if c["status"] in ("FILLING", "READY") and any(i["cart_id"] == c["id"] for i in self.sort_cart_items):
                        counts.setdefault(c["zone_id"], set()).add(c["id"])
                rows = [{"zone_id": z, "cnt": len(ids)} for z, ids in sorted(counts.items())]
                return FakeCursor(rows, rowcount=len(rows))
            ready_cart_ids = {c["id"] for c in self.sort_carts if c["status"] in ("FILLING", "READY")}
            rows = [
                {"sku_id": i["sku_id"], "bin_id": i["target_bin_id"], "quantity": i["quantity"]}
                for i in self.sort_cart_items
                if i["cart_id"] in ready_cart_ids
            ]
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

        if "from task_stops" in lower and "join tasks" in lower and "distinct ts.task_id, ts.bin_id" in lower:
            active_ids = {t["id"] for t in self.tasks if t["status"] not in ("completed", "cancelled")}
            seen = set()
            rows = []
            for s in self.task_stops:
                if s["status"] == "PENDING" and s["task_id"] in active_ids:
                    pair = (s["task_id"], s["bin_id"])
                    if pair not in seen:
                        seen.add(pair)
                        rows.append({"task_id": s["task_id"], "bin_id": s["bin_id"]})
            return FakeCursor(rows, rowcount=len(rows))

        if "from task_stops" in lower and "join tasks" in lower and "ts.sku_id, ts.bin_id, ts.quantity" in lower:
            if "t.kind in ('pick', 'move')" in lower:
                except_task = params[0] if params else None
                active_tasks = {
                    t["id"]: t
                    for t in self.tasks
                    if t["kind"] in ("pick", "move")
                    and t["status"] not in ("completed", "cancelled")
                    and t["id"] != except_task
                }
            else:
                active_tasks = {
                    t["id"]: t for t in self.tasks if t["status"] not in ("completed", "cancelled")
                }
            rows = [
                {"sku_id": s["sku_id"], "bin_id": s["bin_id"], "quantity": s["quantity"]}
                for s in self.task_stops
                if s["status"] == "PENDING" and s["task_id"] in active_tasks
            ]
            return FakeCursor(rows, rowcount=len(rows))

        # Intake manifests
        if "intake_manifests" in lower:
            if lower.startswith("insert into intake_manifests"):
                manifest_id, label, status, cart_capacity, created_by = params
                assert status in ("OPEN", "CLOSED")
                assert cart_capacity > 0
                row = {
                    "id": manifest_id,
                    "label": label,
                    "status": status,
                    "cart_capacity": cart_capacity,
                    "created_by": created_by,
                    "created_at": datetime.now(timezone.utc) + timedelta(microseconds=self._next_id()),
                    "closed_at": None,
                }
                self.intake_manifests.append(row)
                return FakeCursor([row], rowcount=1)
            if lower.startswith("update intake_manifests set status = 'closed'"):
                (manifest_id,) = params
                for m in self.intake_manifests:
                    if m["id"] == manifest_id:
                        m["status"] = "CLOSED"
                        m["closed_at"] = datetime.now(timezone.utc)
                        return FakeCursor([m], rowcount=1)
                return FakeCursor([], rowcount=0)
            if "where status = 'open'" in lower:
                rows = sorted(
                    [m for m in self.intake_manifests if m["status"] == "OPEN"],
                    key=lambda m: m["created_at"],
                    reverse=True,
                )
                return FakeCursor(rows[:1], rowcount=min(1, len(rows)))
            if "where id =" in lower:
                (manifest_id,) = params
                rows = [m for m in self.intake_manifests if m["id"] == manifest_id]
                return FakeCursor(rows, rowcount=len(rows))

        # Sort carts
        if "from sort_carts sc join sort_cart_items sci" in lower:
            counts = Counter()
            seen_carts = set()
            for c in self.sort_carts:
                if c["status"] in ("FILLING", "READY") and any(i["cart_id"] == c["id"] for i in self.sort_cart_items):
                    if c["id"] not in seen_carts:
                        seen_carts.add(c["id"])
                        counts[(c["zone_id"], c["status"])] += 1
            rows = [{"zone_id": z, "status": st, "cnt": cnt} for (z, st), cnt in sorted(counts.items())]
            return FakeCursor(rows, rowcount=len(rows))

        if "from sort_carts" in lower or lower.startswith("insert into sort_carts") or lower.startswith("update sort_carts") or lower.startswith("delete from sort_carts"):
            if lower.startswith("insert into sort_carts"):
                cart_id, manifest_id, zone_id, cart_number, status = params
                assert zone_id in ("Z1", "Z2", "Z3")
                assert cart_number > 0
                assert status in VALID_CART_STATUSES
                if status == "FILLING":
                    assert not any(
                        c["manifest_id"] == manifest_id and c["zone_id"] == zone_id and c["status"] == "FILLING"
                        for c in self.sort_carts
                    ), "Violated sort_carts_one_filling_per_zone!"
                row = {
                    "id": cart_id,
                    "manifest_id": manifest_id,
                    "zone_id": zone_id,
                    "cart_number": cart_number,
                    "status": status,
                    "task_id": None,
                    "created_at": datetime.now(timezone.utc) + timedelta(microseconds=self._next_id()),
                    "dispatched_at": None,
                }
                self.sort_carts.append(row)
                return FakeCursor([row], rowcount=1)
            if lower.startswith("update sort_carts set status = 'dispatched'"):
                task_id, cart_id = params
                count = 0
                for c in self.sort_carts:
                    if c["id"] == cart_id:
                        c["status"] = "DISPATCHED"
                        c["task_id"] = task_id
                        c["dispatched_at"] = datetime.now(timezone.utc)
                        count += 1
                return FakeCursor([], rowcount=count)
            if lower.startswith("update sort_carts set status = 'ready'"):
                (target_id,) = params
                updated = []
                if "where id =" in lower:
                    for c in self.sort_carts:
                        if c["id"] == target_id:
                            c["status"] = "READY"
                            if "task_id = null" in lower:
                                c["task_id"] = None
                            else:
                                c["dispatched_at"] = datetime.now(timezone.utc)
                            updated.append(c)
                else:
                    for c in self.sort_carts:
                        if c["manifest_id"] == target_id and c["status"] == "FILLING":
                            c["status"] = "READY"
                            c["dispatched_at"] = datetime.now(timezone.utc)
                            updated.append(c)
                return FakeCursor(updated, rowcount=len(updated))
            if lower.startswith("delete from sort_carts"):
                (manifest_id,) = params
                non_empty_ids = {i["cart_id"] for i in self.sort_cart_items}
                before = len(self.sort_carts)
                self.sort_carts = [
                    c
                    for c in self.sort_carts
                    if not (c["manifest_id"] == manifest_id and c["status"] == "FILLING" and c["id"] not in non_empty_ids)
                ]
                return FakeCursor([], rowcount=before - len(self.sort_carts))
            if "coalesce(max(cart_number), 0)" in lower:
                manifest_id, zone_id = params
                nums = [c["cart_number"] for c in self.sort_carts if c["manifest_id"] == manifest_id and c["zone_id"] == zone_id]
                return FakeCursor([{"max_num": max(nums) if nums else 0}], rowcount=1)
            if "where status = 'ready' and task_id is null" in lower:
                rows = sorted(
                    [c for c in self.sort_carts if c["status"] == "READY" and c["task_id"] is None],
                    key=lambda c: (c["created_at"], c["cart_number"], c["id"]),
                )
                return FakeCursor(rows, rowcount=len(rows))
            if "where manifest_id = %s and zone_id = %s and status = 'filling'" in lower:
                manifest_id, zone_id = params
                rows = [
                    c
                    for c in self.sort_carts
                    if c["manifest_id"] == manifest_id and c["zone_id"] == zone_id and c["status"] == "FILLING"
                ]
                return FakeCursor(rows, rowcount=len(rows))
            if "where manifest_id = %s" in lower:
                (manifest_id,) = params
                rows = sorted(
                    [c for c in self.sort_carts if c["manifest_id"] == manifest_id],
                    key=lambda c: (c["zone_id"], c["cart_number"], c["id"]),
                )
                return FakeCursor(rows, rowcount=len(rows))
            if "where id = %s" in lower:
                (cart_id,) = params
                rows = [c for c in self.sort_carts if c["id"] == cart_id]
                return FakeCursor(rows, rowcount=len(rows))

        # Sort cart items
        if lower.startswith("insert into sort_cart_items"):
            cart_id, sku_id, target_bin_id, quantity, trace_data = params
            assert quantity > 0
            row = {
                "id": self._next_id(),
                "cart_id": cart_id,
                "sku_id": sku_id,
                "target_bin_id": target_bin_id,
                "quantity": quantity,
                "trace": deepcopy(trace_data),
                "scanned_at": datetime.now(timezone.utc) + timedelta(microseconds=self._next_id()),
            }
            self.sort_cart_items.append(row)
            return FakeCursor([row], rowcount=1)

        if "from sort_cart_items" in lower:
            if "where cart_id = any" in lower:
                (cart_ids,) = params
                id_set = set(cart_ids)
                rows = sorted(
                    [i for i in self.sort_cart_items if i["cart_id"] in id_set],
                    key=lambda i: (i["scanned_at"], i["id"]),
                )
                return FakeCursor(rows, rowcount=len(rows))
            if "where cart_id =" in lower:
                (cart_id,) = params
                rows = sorted(
                    [i for i in self.sort_cart_items if i["cart_id"] == cart_id],
                    key=lambda i: (i["scanned_at"], i["id"]),
                )
                return FakeCursor(rows, rowcount=len(rows))

        # Customer orders & lines
        if lower.startswith("insert into customer_orders"):
            order_id, order_ref, status, requested_worker_id, created_by = params
            assert status in VALID_ORDER_STATUSES
            row = {
                "id": order_id,
                "order_ref": order_ref,
                "status": status,
                "requested_worker_id": requested_worker_id,
                "created_by": created_by,
                "created_at": datetime.now(timezone.utc) + timedelta(microseconds=self._next_id()),
                "completed_at": None,
            }
            self.customer_orders.append(row)
            return FakeCursor([row], rowcount=1)

        if lower.startswith("insert into customer_order_lines"):
            order_id, sku_id, quantity = params
            assert quantity > 0
            row = {"id": self._next_id(), "order_id": order_id, "sku_id": sku_id, "quantity": quantity}
            self.customer_order_lines.append(row)
            return FakeCursor([row], rowcount=1)

        if lower.startswith("update customer_orders set status = 'dispatched'"):
            (order_id,) = params
            count = 0
            for o in self.customer_orders:
                if o["id"] == order_id:
                    o["status"] = "DISPATCHED"
                    count += 1
            return FakeCursor([], rowcount=count)

        if "from customer_order_lines col join customer_orders co" in lower:
            pending_ids = {o["id"] for o in self.customer_orders if o["status"] == "PENDING"}
            rows = [
                {"sku_id": line["sku_id"], "quantity": line["quantity"]}
                for line in self.customer_order_lines
                if line["order_id"] in pending_ids
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if "from customer_orders where status = 'pending'" in lower:
            rows = sorted(
                [o for o in self.customer_orders if o["status"] == "PENDING"],
                key=lambda o: (o["created_at"], o["id"]),
            )
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select * from customer_orders where id ="):
            (order_id,) = params
            rows = [o for o in self.customer_orders if o["id"] == order_id]
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select * from customer_orders order by created_at desc"):
            limit, offset = params
            rows = sorted(self.customer_orders, key=lambda o: (o["created_at"], o["id"]), reverse=True)[
                offset : offset + limit
            ]
            return FakeCursor(rows, rowcount=len(rows))

        if "from customer_order_lines where order_id = any" in lower:
            (order_ids,) = params
            id_set = set(order_ids)
            rows = sorted(
                [l for l in self.customer_order_lines if l["order_id"] in id_set],
                key=lambda l: l["id"],
            )
            return FakeCursor(rows, rowcount=len(rows))

        if "from customer_order_lines where order_id" in lower:
            (order_id,) = params
            rows = sorted(
                [l for l in self.customer_order_lines if l["order_id"] == order_id],
                key=lambda l: l["id"],
            )
            return FakeCursor([{"sku_id": l["sku_id"], "quantity": l["quantity"]} for l in rows], rowcount=len(rows))

        # Tasks & stops & events
        if lower.startswith("insert into tasks (id,kind,sku_id,quantity,from_bin_id,to_bin_id,assigned_to,order_ref,route)"):
            task_id, kind, sku_id, quantity, from_bin_id, to_bin_id, assigned_to, order_ref, route = params
            assert sku_id is not None and quantity is not None
            from uuid import UUID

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
            assert status in VALID_TASK_STATUSES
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
                "route": deepcopy(route),
                "is_batch": is_batch,
                "order_id": order_id,
                "cart_id": cart_id,
                "current_node_id": current_node_id,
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

        if lower.startswith("insert into task_stops"):
            stop_id, task_id, stop_index, sku_id, bin_id, quantity, status = params
            assert status in VALID_STOP_STATUSES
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

        if lower.startswith("select * from tasks where (%s::uuid is null"):
            assigned, _, limit, offset = params
            filtered = [t for t in self.tasks if assigned is None or str(t["assigned_to"]) == str(assigned)]
            filtered.sort(key=lambda t: (t["created_at"], t["id"]), reverse=True)
            rows = filtered[offset : offset + limit]
            return FakeCursor(rows, rowcount=len(rows))

        if "from tasks where order_id = any" in lower:
            (order_ids,) = params
            id_set = set(order_ids)
            rows = [t for t in self.tasks if t.get("order_id") in id_set]
            return FakeCursor(rows, rowcount=len(rows))

        if "from task_stops where task_id = any" in lower:
            (task_ids,) = params
            id_set = set(task_ids)
            rows = sorted(
                [s for s in self.task_stops if s["task_id"] in id_set],
                key=lambda s: (s["task_id"], s["stop_index"]),
            )
            return FakeCursor(rows, rowcount=len(rows))

        if "from task_stops where task_id =" in lower:
            (task_id,) = params
            rows = sorted(
                [s for s in self.task_stops if s["task_id"] == task_id],
                key=lambda s: s["stop_index"],
            )
            return FakeCursor(rows, rowcount=len(rows))

        if lower.startswith("select * from tasks where id="):
            (task_id,) = params
            rows = [t for t in self.tasks if t["id"] == task_id]
            return FakeCursor(rows, rowcount=len(rows))

        raise NotImplementedError(f"FakeWarehouseDB does not support SQL: {norm}")


class FakePool:
    def __init__(self, db):
        self._db = db

    @contextmanager
    def connection(self, timeout=None):
        yield self._db


def _issue_session(db, user):
    token = secrets.token_urlsafe(32)
    assert len(token) == 43
    db.sessions.append(
        {
            "token_hash": auth_mod.token_hash(token),
            "user_id": user["id"],
            "expires_at": datetime.now(timezone.utc) + timedelta(hours=12),
        }
    )
    return {"Authorization": f"Bearer {token}"}


def _make_client():
    db = FakeWarehouseDB()
    supervisor = {"id": uuid4(), "username": "sup-1", "role": "supervisor", "available": True}
    w1 = {"id": uuid4(), "username": "worker-1", "role": "worker", "available": True}
    w2 = {"id": uuid4(), "username": "worker-2", "role": "worker", "available": False}
    db.app_users.extend([supervisor, w1, w2])

    app = main_mod.create_app(calendar=lambda _day: [])
    app.state.pool = FakePool(db)
    client = TestClient(app)
    sup_headers = _issue_session(db, supervisor)
    w1_headers = _issue_session(db, w1)
    return client, db, supervisor, (w1, w2), sup_headers, w1_headers


class IntakeAndOrdersIntegrationTests(unittest.TestCase):
    def test_500_package_conveyor_scan_reserves_capacity_rolls_over_and_queues(self):
        client, db, _, (w1, w2), sup_headers, w1_headers = _make_client()

        # Worker role must be forbidden from supervisor preset & intake controls
        forbidden = client.post("/api/layout/preset/daraz-500", headers=w1_headers)
        self.assertEqual(forbidden.status_code, 403)
        self.assertEqual(forbidden.json()["error"]["code"], "FORBIDDEN")

        preset_resp = client.post("/api/layout/preset/daraz-500", headers=sup_headers)
        self.assertEqual(preset_resp.status_code, 200)
        preset_data = preset_resp.json()
        layout = preset_data["layout"]
        self.assertEqual(layout["id"], "daraz-500-preset")
        self.assertEqual(layout["name"], "Daraz 500-Package 6-Aisle / 3-Zone Warehouse")
        self.assertEqual(layout["width"], 800)
        self.assertEqual(layout["height"], 480)
        self.assertEqual(layout["zones"], ["Z1", "Z2", "Z3"])
        self.assertEqual(len(layout["bins"]), 48)
        self.assertEqual(sum(b["maxCapacityUnits"] for b in layout["bins"]), 7200)
        self.assertTrue(any(b["maxEnvelope"] == "XXL" for b in layout["bins"]))

        expected_cx = {"A1": 144, "A2": 240, "A3": 360, "A4": 480, "A5": 576, "A6": 696}
        expected_zones = {"A1": "Z1", "A2": "Z1", "A3": "Z2", "A4": "Z2", "A5": "Z3", "A6": "Z3"}
        base_bins = {b["id"]: b for b in DEMO["layout"]["bins"]}
        bins_map = {b["id"]: b for b in layout["bins"]}
        for aisle_id, cx in expected_cx.items():
            for slot, dx, y, spec_env in (
                (1, -24, 144, "S"),
                (2, 24, 144, "M"),
                (3, -24, 192, "M"),
                (4, 24, 192, "L"),
                (5, -24, 288, "L"),
                (6, 24, 288, "XL"),
                (7, -24, 336, "XXL"),
                (8, 24, 336, "XXL"),
            ):
                bin_id = f"{aisle_id}-B0{slot}"
                b = bins_map[bin_id]
                base_bin = base_bins.get(bin_id)
                expected_env = (
                    max((spec_env, base_bin["maxEnvelope"]), key=SIZES.index)
                    if base_bin
                    else spec_env
                )
                expected_cap = max(150, base_bin["maxCapacityUnits"]) if base_bin else 150
                self.assertEqual(
                    (b["x"], b["y"], b["maxEnvelope"], b["maxCapacityUnits"], b["status"]),
                    (cx + dx, y, expected_env, expected_cap, "OPEN"),
                )
                self.assertEqual(b["zoneId"], expected_zones[aisle_id])
                self.assertEqual(b["accessNodeId"], f"MID_{aisle_id}")
        self.assertEqual(json.loads(db.notifications[-1][1])["type"], "layout_updated")

        # Seed 20 mixed SKUs via POST /api/skus
        envelopes = ["XS", "S", "M", "L", "XL", "XXL"]
        units = ["item", "carton", "pallet", "roll"]
        skus = []
        for idx in range(20):
            sku_id = f"SKU-D{idx + 1:02d}"
            barcode = f"8909000{idx + 1:05d}1"
            sku_body = {
                "id": sku_id,
                "name": f"Daraz Parcel {idx + 1}",
                "barcode": barcode,
                "handlingUnit": units[idx % len(units)],
                "sizeEnvelope": envelopes[idx % len(envelopes)],
                "expectedDemand": round(0.15 + ((idx * 17) % 80) / 100, 2),
            }
            r = client.post(
                "/api/skus",
                json=sku_body,
                headers={**sup_headers, "Idempotency-Key": f"sku-{idx + 1}"},
            )
            self.assertEqual(r.status_code, 201, r.text)
            skus.append(r.json())

        # Open manifest (cartCapacity = 25)
        man_resp = client.post(
            "/api/intake/manifests",
            json={"label": "Night Truck 01", "cartCapacity": 25},
            headers=sup_headers,
        )
        self.assertEqual(man_resp.status_code, 201, man_resp.text)
        manifest = man_resp.json()["manifest"]
        self.assertEqual(manifest["status"], "OPEN")
        self.assertEqual(manifest["cartCapacity"], 25)
        manifest_id = manifest["id"]

        # Scan exactly 500 units across 125 mixed-quantity conveyor scans (deterministic schedule)
        qty_pattern = [1, 2, 3, 4, 5, 5, 5, 6, 4, 5]  # sum = 40 per 10 scans -> 120*4 + 20 = 500
        scan_quantities = [qty_pattern[i % len(qty_pattern)] for i in range(120)] + [4, 4, 4, 4, 4]
        self.assertEqual(sum(scan_quantities), 500)

        bin_by_id = {b["id"]: b for b in layout["bins"]}
        for idx, qty in enumerate(scan_quantities):
            sku = skus[(idx * 7) % len(skus)]
            scan_resp = client.post(
                f"/api/intake/manifests/{manifest_id}/scan",
                json={"barcode": sku["barcode"], "quantity": qty},
                headers=sup_headers,
            )
            self.assertEqual(scan_resp.status_code, 200, scan_resp.text)
            directive = scan_resp.json()
            self.assertEqual(directive["zoneId"], bin_by_id[directive["targetBinId"]]["zoneId"])
            self.assertEqual(directive["item"]["quantity"], qty)
            self.assertGreaterEqual(len(directive["rankedTop3"]), 1)

        # Inspect active manifest & carts
        active_resp = client.get("/api/intake/manifests/active", headers=sup_headers)
        self.assertEqual(active_resp.status_code, 200)
        carts = active_resp.json()["carts"]

        # Total units staged across all carts == 500
        self.assertEqual(sum(c["totalUnits"] for c in carts), 500)
        self.assertEqual(sum(i["quantity"] for c in carts for i in c["items"]), 500)

        # At most 1 FILLING cart per zone
        filling_by_zone = Counter(c["zoneId"] for c in carts if c["status"] == "FILLING")
        self.assertTrue(all(count <= 1 for count in filling_by_zone.values()))

        # Every READY/DISPATCHED/FILLING cart contains items from a single zone_id
        for cart in carts:
            for item in cart["items"]:
                self.assertEqual(bin_by_id[item["targetBinId"]]["zoneId"], cart["zoneId"])

        # No bin's inventory + pending_inbound exceeds maxCapacityUnits
        pending_by_bin = Counter()
        for item in db.sort_cart_items:
            parent = next(c for c in db.sort_carts if c["id"] == item["cart_id"])
            if parent["status"] in ("FILLING", "READY"):
                pending_by_bin[item["target_bin_id"]] += item["quantity"]
        for stop in db.task_stops:
            parent_task = next(t for t in db.tasks if t["id"] == stop["task_id"])
            if stop["status"] == "PENDING" and parent_task["kind"] in ("putaway", "move"):
                pending_by_bin[stop["bin_id"]] += stop["quantity"]
        self.assertEqual(sum(pending_by_bin.values()), 500)
        for bin_id, qty in pending_by_bin.items():
            self.assertLessEqual(qty, bin_by_id[bin_id]["maxCapacityUnits"])

        # Only 1 worker (w1) was available -> at most 1 active putaway batch assigned to w1; w2 has 0
        w1_tasks = client.get("/api/tasks", headers=w1_headers).json()
        self.assertEqual(len(w1_tasks), 1)
        self.assertTrue(w1_tasks[0]["isBatch"])
        self.assertEqual(w1_tasks[0]["kind"], "putaway")
        self.assertEqual(w1_tasks[0]["assignedTo"], str(w1["id"]))
        self.assertTrue(all(t["assigned_to"] == w1["id"] for t in db.tasks))
        self.assertFalse(any(t["assigned_to"] == w2["id"] for t in db.tasks))

        # Closing manifest rolls remaining non-empty FILLING carts to READY and closes manifest
        close_resp = client.post(f"/api/intake/manifests/{manifest_id}/close", headers=sup_headers)
        self.assertEqual(close_resp.status_code, 200)
        self.assertEqual(close_resp.json()["manifest"]["status"], "CLOSED")
        self.assertFalse(any(c["status"] == "FILLING" for c in db.sort_carts))
        self.assertEqual(client.get("/api/intake/manifests/active", headers=sup_headers).json(), {"manifest": None, "carts": []})

        # Scanning into a closed manifest returns 409 MANIFEST_CLOSED
        closed_scan = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": skus[0]["barcode"], "quantity": 1},
            headers=sup_headers,
        )
        self.assertEqual(closed_scan.status_code, 409)
        self.assertEqual(closed_scan.json()["error"]["code"], "MANIFEST_CLOSED")

    def test_hard_cap_rollover_atomic_multi_unit_scan(self):
        client, db, _, (w1, _w2), sup_headers, _ = _make_client()
        # Mark all workers unavailable so rolled-over cart remains READY for direct inspection
        avail_resp = client.patch(
            f"/api/workers/{w1['id']}/availability",
            json={"available": False},
            headers=sup_headers,
        )
        self.assertEqual(avail_resp.status_code, 200)
        self.assertFalse(avail_resp.json()["available"])

        client.post("/api/layout/preset/daraz-500", headers=sup_headers)
        sku = client.post(
            "/api/skus",
            json={
                "id": "SKU-ATOMIC",
                "name": "Heavy Carton Roll",
                "barcode": "8901555000011",
                "handlingUnit": "carton",
                "sizeEnvelope": "L",
                "expectedDemand": 0.9,
            },
            headers={**sup_headers, "Idempotency-Key": "sku-atomic"},
        ).json()

        # Unknown barcode returns 404 SKU_NOT_FOUND with barcode payload
        manifest = client.post(
            "/api/intake/manifests",
            json={"label": "Atomic Rollover Truck", "cartCapacity": 25},
            headers=sup_headers,
        ).json()["manifest"]
        manifest_id = manifest["id"]

        missing = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": "9999999999999", "quantity": 1},
            headers=sup_headers,
        )
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.json()["error"]["code"], "SKU_NOT_FOUND")
        self.assertEqual(missing.json()["error"]["details"]["barcode"], "9999999999999")

        # Scan 22 units -> cart #1 stays FILLING at 22/25
        first = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": sku["barcode"], "quantity": 22},
            headers=sup_headers,
        )
        self.assertEqual(first.status_code, 200)
        d1 = first.json()
        self.assertEqual(d1["cart"]["status"], "FILLING")
        self.assertEqual(d1["cart"]["totalUnits"], 22)
        self.assertIsNone(d1.get("rolledOverCart"))
        first_zone = d1["zoneId"]
        first_cart_id = d1["cart"]["id"]

        # A 10-unit scan must not overflow the 22-unit cart. Open another cart first.
        second = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": sku["barcode"], "quantity": 10}, headers=sup_headers,
        )
        self.assertEqual(second.status_code, 200)
        d2 = second.json()
        self.assertEqual(d2["zoneId"], first_zone)
        old = next(c for c in db.sort_carts if c["id"] == first_cart_id)
        self.assertEqual(old["status"], "READY")
        self.assertEqual(sum(i["quantity"] for i in db.sort_cart_items if i["cart_id"] == first_cart_id), 22)
        active_cart = d2["cart"]
        self.assertEqual(active_cart["cartNumber"], 2)
        self.assertEqual(active_cart["status"], "FILLING")
        self.assertEqual(active_cart["totalUnits"], 10)

        # Manual cart dispatch on a non-empty FILLING cart rolls it to READY and opens next cart in that zone
        third = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": sku["barcode"], "quantity": 6},
            headers=sup_headers,
        ).json()
        self.assertLessEqual(third["cart"]["totalUnits"], 25)
        self.assertEqual(sum(i["quantity"] for i in db.sort_cart_items), 38)
        manual_disp = client.post(
            f"/api/intake/carts/{third['cart']['id']}/dispatch",
            headers=sup_headers,
        )
        self.assertEqual(manual_disp.status_code, 200)
        self.assertEqual(manual_disp.json()["cart"]["status"], "READY")
        self.assertEqual(manual_disp.json()["nextCart"]["zoneId"], third["zoneId"])
        self.assertEqual(manual_disp.json()["nextCart"]["cartNumber"], third["cart"]["cartNumber"] + 1)
        self.assertEqual(manual_disp.json()["nextCart"]["status"], "FILLING")

        # Duplicate open manifest returns 409 MANIFEST_ALREADY_OPEN
        dup_manifest = client.post(
            "/api/intake/manifests",
            json={"label": "Duplicate Truck", "cartCapacity": 25},
            headers=sup_headers,
        )
        self.assertEqual(dup_manifest.status_code, 409)
        self.assertEqual(dup_manifest.json()["error"]["code"], "MANIFEST_ALREADY_OPEN")

        # Idempotent scan replay with same Idempotency-Key returns cached result without double-counting
        items_before = len(db.sort_cart_items)
        idem_1 = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": sku["barcode"], "quantity": 4},
            headers={**sup_headers, "Idempotency-Key": "scan-idem-1"},
        )
        idem_2 = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": sku["barcode"], "quantity": 4},
            headers={**sup_headers, "Idempotency-Key": "scan-idem-1"},
        )
        self.assertEqual(idem_1.status_code, 200)
        self.assertEqual(idem_2.status_code, 200)
        self.assertEqual(idem_1.json(), idem_2.json())
        self.assertEqual(len(db.sort_cart_items), items_before + 1)

        # Empty cart cannot be manually dispatched
        empty_disp = client.post(
            f"/api/intake/carts/{manual_disp.json()['nextCart']['id']}/dispatch",
            headers=sup_headers,
        )
        self.assertEqual(empty_disp.status_code, 409)
        self.assertEqual(empty_disp.json()["error"]["code"], "EMPTY_CART")

        # Scan exceeding any single bin's remaining capacity (150) triggers 409 NO_ELIGIBLE_BIN
        too_big = client.post(
            f"/api/intake/manifests/{manifest_id}/scan",
            json={"barcode": sku["barcode"], "quantity": 151},
            headers=sup_headers,
        )
        self.assertEqual(too_big.status_code, 409)
        self.assertEqual(too_big.json()["error"]["code"], "LOAD_CAPACITY_EXCEEDED")
        self.assertEqual(too_big.json()["error"]["details"]["capacity"], 25)

    def test_customer_order_multi_bin_split_and_auto_worker_queue(self):
        client, db, _, (w1, w2), sup_headers, _ = _make_client()
        client.post("/api/layout/preset/daraz-500", headers=sup_headers)

        # Make all workers busy/unavailable initially
        client.patch(f"/api/workers/{w1['id']}/availability", json={"available": False}, headers=sup_headers)
        workers_list = client.get("/api/workers", headers=sup_headers).json()
        self.assertEqual(
            [(w["username"], w["available"]) for w in workers_list],
            [("worker-1", False), ("worker-2", False)],
        )

        sku = client.post(
            "/api/skus",
            json={
                "id": "SKU-SPLIT",
                "name": "Split Stock Tee",
                "barcode": "8901888000011",
                "handlingUnit": "item",
                "sizeEnvelope": "S",
                "expectedDemand": 0.7,
            },
            headers={**sup_headers, "Idempotency-Key": "sku-split"},
        ).json()

        # Split stock across two open bins closest to DISPATCH: A6-B01 (5) + A5-B01 (5)
        db.inventory.extend(
            [
                {"sku_id": sku["id"], "bin_id": "A6-B01", "quantity": 5},
                {"sku_id": sku["id"], "bin_id": "A5-B01", "quantity": 5},
            ]
        )

        # Explicit unavailable worker assignment must reject with 409 WORKER_UNAVAILABLE
        unavail_order = client.post(
            "/api/orders",
            json={"orderRef": "REF-UNAVAIL", "lines": [{"skuId": sku["id"], "quantity": 2}], "assignedTo": str(w2["id"])},
            headers=sup_headers,
        )
        self.assertEqual(unavail_order.status_code, 409)
        self.assertEqual(unavail_order.json()["error"]["code"], "WORKER_UNAVAILABLE")

        # Submit order requesting 8 while all workers busy -> queues PENDING
        ord1_resp = client.post(
            "/api/orders",
            json={"orderRef": "REF-8001", "lines": [{"skuId": sku["id"], "quantity": 8}]},
            headers=sup_headers,
        )
        self.assertEqual(ord1_resp.status_code, 201, ord1_resp.text)
        ord1 = ord1_resp.json()
        self.assertEqual(ord1["orderRef"], "REF-8001")
        self.assertEqual(ord1["status"], "PENDING")
        self.assertEqual(ord1["lines"], [{"skuId": sku["id"], "quantity": 8}])

        # Second order requesting 5 must fail 409 INSUFFICIENT_STOCK because PENDING order reserves 8/10
        short_resp = client.post(
            "/api/orders",
            json={"orderRef": "REF-SHORT", "lines": [{"skuId": sku["id"], "quantity": 5}]},
            headers=sup_headers,
        )
        self.assertEqual(short_resp.status_code, 409)
        self.assertEqual(short_resp.json()["error"]["code"], "INSUFFICIENT_STOCK")
        self.assertIn(sku["id"], short_resp.json()["error"]["message"])

        # Second order requesting remaining 2 succeeds and queues PENDING
        ord2_resp = client.post(
            "/api/orders",
            json={"orderRef": "REF-8002", "lines": [{"skuId": sku["id"], "quantity": 2}]},
            headers=sup_headers,
        )
        self.assertEqual(ord2_resp.status_code, 201)
        self.assertEqual(ord2_resp.json()["status"], "PENDING")

        # Free worker-1 -> FIFO dispatches REF-8001 allocating A6-B01 (5) + A5-B01 (3)
        wake_resp = client.patch(
            f"/api/workers/{w1['id']}/availability",
            json={"available": True},
            headers=sup_headers,
        )
        self.assertEqual(wake_resp.status_code, 200)
        wake_data = wake_resp.json()
        self.assertTrue(wake_data["available"])
        self.assertEqual(len(wake_data["dispatchedTasks"]), 1)

        task = wake_data["dispatchedTasks"][0]
        self.assertEqual(task["kind"], "pick")
        self.assertEqual(task["orderId"], ord1["id"])
        self.assertEqual(task["orderRef"], "REF-8001")
        self.assertEqual(task["currentNodeId"], "DISPATCH")
        self.assertEqual(
            [(s["binId"], s["skuId"], s["quantity"]) for s in task["stops"]],
            [
                ("A6-B01", sku["id"], 5),
                ("A5-B01", sku["id"], 3),
            ],
        )

        # GET /api/orders reflects DISPATCHED for REF-8001 and PENDING for REF-8002
        orders_by_ref = {o["orderRef"]: o for o in client.get("/api/orders", headers=sup_headers).json()}
        self.assertEqual(orders_by_ref["REF-8001"]["status"], "DISPATCHED")
        self.assertEqual(orders_by_ref["REF-8001"]["taskId"], task["id"])
        self.assertEqual(orders_by_ref["REF-8002"]["status"], "PENDING")

        # Free worker-2 -> REF-8002 dispatches from remaining 2 units at A5-B01
        wake2 = client.patch(
            f"/api/workers/{w2['id']}/availability",
            json={"available": True},
            headers=sup_headers,
        ).json()
        self.assertEqual(len(wake2["dispatchedTasks"]), 1)
        self.assertEqual(wake2["dispatchedTasks"][0]["orderRef"], "REF-8002")
        self.assertEqual(
            [(s["binId"], s["quantity"]) for s in wake2["dispatchedTasks"][0]["stops"]],
            [("A5-B01", 2)],
        )

        # Also verify explicit assignedTo dispatches immediately when stock & worker are available
        db.inventory.append({"sku_id": sku["id"], "bin_id": "A6-B02", "quantity": 4})
        explicit_resp = client.post(
            "/api/orders",
            json={
                "orderRef": "REF-EXPLICIT",
                "lines": [{"skuId": sku["id"], "quantity": 4}],
                "assignedTo": str(w1["id"]),
            },
            headers=sup_headers,
        )
        self.assertEqual(explicit_resp.status_code, 201, explicit_resp.text)
        explicit_data = explicit_resp.json()
        self.assertEqual(explicit_data["status"], "DISPATCHED")
        self.assertEqual(explicit_data["assignedTo"], str(w1["id"]))
        self.assertEqual(explicit_data["task"]["stops"][0]["binId"], "A6-B02")
        self.assertEqual(explicit_data["task"]["stops"][0]["quantity"], 4)

        # Duplicate SKU lines in one order aggregate stock check cleanly (remaining A6-B02: 0; A5-B01: 0 -> reject)
        dup_line_short = client.post(
            "/api/orders",
            json={
                "orderRef": "REF-DUP-SHORT",
                "lines": [{"skuId": sku["id"], "quantity": 1}, {"skuId": sku["id"], "quantity": 1}],
            },
            headers=sup_headers,
        )
        self.assertEqual(dup_line_short.status_code, 409)
        self.assertEqual(dup_line_short.json()["error"]["code"], "INSUFFICIENT_STOCK")

        # Unknown SKU returns 404 NOT_FOUND
        unknown_sku_order = client.post(
            "/api/orders",
            json={"orderRef": "REF-UNKNOWN", "lines": [{"skuId": "SKU-NOPE", "quantity": 1}]},
            headers=sup_headers,
        )
        self.assertEqual(unknown_sku_order.status_code, 404)
        self.assertEqual(unknown_sku_order.json()["error"]["code"], "NOT_FOUND")

    def test_daraz_500_preset_succeeds_after_demo_seed(self):
        client, db, _, _, sup_headers, _ = _make_client()

        # Seed demo SKUs & inventory matching cli.py::seed_demo
        layout = db.warehouse_state["layout"]
        routes = shortest(layout, station(layout, "receiving"))[0]
        dispatch_routes = shortest(layout, station(layout, "dispatch"))[0]
        occupied, placed = {}, 0
        for index, sku in enumerate(DB_DEMO["skus"]):
            db.execute("INSERT INTO skus (id,item) VALUES (%s,%s)", (sku["id"], Jsonb(sku)))
            quantity = 4 + index % 7
            choices = [
                b
                for b in layout["bins"]
                if b["status"] == "OPEN"
                and fit(sku, b)
                and b["accessNodeId"] in routes
                and b["accessNodeId"] in dispatch_routes
                and occupied.get(b["id"], 0) + quantity <= b["maxCapacityUnits"]
            ]
            if choices:
                bin_id = choices[index % len(choices)]["id"]
                change_stock(db, sku["id"], bin_id, quantity)
                occupied[bin_id] = occupied.get(bin_id, 0) + quantity
                placed += 1

        self.assertEqual(len(db.skus), 60)
        self.assertGreater(placed, 0)

        preset_resp = client.post("/api/layout/preset/daraz-500", headers=sup_headers)
        self.assertEqual(preset_resp.status_code, 200, preset_resp.text)
        preset = preset_resp.json()["layout"]
        self.assertEqual(len(preset["bins"]), 48)
        self.assertGreaterEqual(sum(b["maxCapacityUnits"] for b in preset["bins"]), 7200)
        self.assertTrue(any(b["maxEnvelope"] == "XXL" for b in preset["bins"]))

        base_bins = {b["id"]: b for b in DB_DEMO["layout"]["bins"]}
        for b in preset["bins"]:
            if base_bin := base_bins.get(b["id"]):
                self.assertGreaterEqual(SIZES.index(b["maxEnvelope"]), SIZES.index(base_bin["maxEnvelope"]))
                self.assertGreaterEqual(b["maxCapacityUnits"], base_bin["maxCapacityUnits"])

    def test_placements_recommend_and_tasks_respect_sort_cart_pending_reservations(self):
        client, db, _, (w1, _), sup_headers, _ = _make_client()
        # Disable worker auto-dispatch so scanned cart items stay in FILLING cart
        client.patch(f"/api/workers/{w1['id']}/availability", json={"available": False}, headers=sup_headers)

        sku = client.post(
            "/api/skus",
            json={
                "id": "SKU-RES-1",
                "name": "Reserved Check Carton",
                "barcode": "8907770000011",
                "handlingUnit": "carton",
                "sizeEnvelope": "M",
                "expectedDemand": 0.8,
            },
            headers={**sup_headers, "Idempotency-Key": "sku-res-1"},
        ).json()

        # Fill every bin to maxCapacityUnits=120 except A6-B01 (cap 120, envelope L -> 100 used, 20 free)
        # and A1-B01 (cap 120, envelope M -> 100 used, 20 free) so only A6-B01 and A1-B01 have 20 free.
        for b in db.warehouse_state["layout"]["bins"]:
            qty = 100 if b["id"] in ("A6-B01", "A1-B01") else b["maxCapacityUnits"]
            db.inventory.append({"sku_id": sku["id"], "bin_id": b["id"], "quantity": qty})

        manifest = client.post(
            "/api/intake/manifests",
            json={"label": "Reservation Check", "cartCapacity": 50},
            headers=sup_headers,
        ).json()["manifest"]

        # Scan 15 units -> picks closer A6-B01, leaving 5 unreserved capacity in A6-B01 (and 20 in A1-B01).
        scan = client.post(
            f"/api/intake/manifests/{manifest['id']}/scan",
            json={"barcode": sku["barcode"], "quantity": 15},
            headers=sup_headers,
        )
        self.assertEqual(scan.status_code, 200, scan.text)
        self.assertEqual(scan.json()["targetBinId"], "A6-B01")

        # Recommend 10 units -> A6-B01 (100 + 15 + 10 = 125 > 120) must be rejected with BIN_CAPACITY!
        rec10 = client.post(
            "/api/placements/recommend",
            json={"skuId": sku["id"], "quantity": 10},
            headers=sup_headers,
        )
        self.assertEqual(rec10.status_code, 200, rec10.text)
        rec10_data = rec10.json()
        self.assertNotIn("A6-B01", [item["binId"] for item in rec10_data["ranked"]])
        rejected_by_id = {item["binId"]: item["trace"]["ruleChecksFailed"] for item in rec10_data["rejected"]}
        self.assertIn("BIN_CAPACITY", rejected_by_id["A6-B01"])

        # Recommend 5 units -> A6-B01 fits (100 + 15 + 5 = 120)
        rec5 = client.post(
            "/api/placements/recommend",
            json={"skuId": sku["id"], "quantity": 5},
            headers=sup_headers,
        )
        self.assertEqual(rec5.status_code, 200)
        self.assertIn("A6-B01", [item["binId"] for item in rec5.json()["ranked"]])

        # POST /api/tasks putaway 10 units into A6-B01 must reject 409 INELIGIBLE_BIN due to sort_cart_items reservation
        bad_task = client.post(
            "/api/tasks",
            json={"kind": "putaway", "skuId": sku["id"], "assignedTo": str(w1["id"]), "quantity": 10, "toBinId": "A6-B01"},
            headers={**sup_headers, "Idempotency-Key": "task-over-cap"},
        )
        self.assertEqual(bad_task.status_code, 409)
        self.assertEqual(bad_task.json()["error"]["code"], "INELIGIBLE_BIN")

        # POST /api/tasks putaway 5 units into A6-B01 fits within remaining capacity and succeeds
        ok_task = client.post(
            "/api/tasks",
            json={"kind": "putaway", "skuId": sku["id"], "assignedTo": str(w1["id"]), "quantity": 5, "toBinId": "A6-B01"},
            headers={**sup_headers, "Idempotency-Key": "task-fit-cap"},
        )
        self.assertEqual(ok_task.status_code, 201, ok_task.text)

        # Active batch PENDING stops in Z1 affect pressurePenalty in /api/placements/recommend
        db.tasks.append(
            {
                "id": "TSK-BATCH-PRESSURE",
                "kind": "pick",
                "sku_id": None,
                "quantity": None,
                "from_bin_id": None,
                "to_bin_id": None,
                "assigned_to": w1["id"],
                "order_ref": None,
                "status": "started",
                "route": {},
                "is_batch": True,
                "order_id": None,
                "cart_id": None,
                "current_node_id": "DISPATCH",
                "created_at": datetime.now(timezone.utc),
            }
        )
        db.task_stops.append(
            {
                "id": "STP-PRESSURE-Z1",
                "task_id": "TSK-BATCH-PRESSURE",
                "stop_index": 0,
                "sku_id": sku["id"],
                "bin_id": "A1-B02",
                "quantity": 1,
                "status": "PENDING",
                "confirmed_at": None,
            }
        )
        rec_pressure = client.post(
            "/api/placements/recommend",
            json={"skuId": sku["id"], "quantity": 1},
            headers=sup_headers,
        ).json()
        ranked_by_bin = {item["binId"]: item for item in rec_pressure["ranked"]}
        self.assertGreater(ranked_by_bin["A1-B01"]["components"]["pressurePenalty"], 0)


@unittest.skipUnless(os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to run live Postgres integration tests")
class LivePostgresSmokeTests(unittest.TestCase):
    def test_daraz_500_manifest_and_order_against_postgres(self):
        with build_pool(os.environ["TEST_DATABASE_URL"]) as pool:
            migrate(pool)
            app = main_mod.create_app(os.environ["TEST_DATABASE_URL"], calendar=lambda _day: [])
            with TestClient(app) as client:
                with pool.connection() as db:
                    sup = {"id": uuid4(), "username": f"sup-{uuid4().hex[:6]}", "role": "supervisor"}
                    wrk = {"id": uuid4(), "username": f"wrk-{uuid4().hex[:6]}", "role": "worker"}
                    for u in (sup, wrk):
                        db.execute(
                            "INSERT INTO app_users (id, username, role, password_hash, available) VALUES (%s, %s, %s, %s, true)",
                            (u["id"], u["username"], u["role"], "scrypt1:" + "00" * 16 + ":" + "00" * 64),
                        )
                    tok = secrets.token_urlsafe(32)
                    db.execute(
                        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (%s, %s, now() + interval '1 hour')",
                        (auth_mod.token_hash(tok), sup["id"]),
                    )
                headers = {"Authorization": f"Bearer {tok}"}
                resp = client.post("/api/layout/preset/daraz-500", headers=headers)
                self.assertEqual(resp.status_code, 200)
                self.assertEqual(len(resp.json()["layout"]["bins"]), 48)


if __name__ == "__main__":
    unittest.main()
