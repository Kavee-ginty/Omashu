from .trips import cart_trip_groups
from .shelves import allows_handling, handling_seconds
from collections import Counter, defaultdict
from copy import deepcopy
from datetime import datetime, timezone
import json
import math
from uuid import uuid4
from zoneinfo import ZoneInfo

from psycopg.types.json import Jsonb

from .db import DEMO, Error, conflict, required
from .engine import (
    SIZES,
    bin_for,
    demand_for,
    fit,
    learned_weights_for_skus,
    recommend_storage,
    route_batch_stops as spatial_batch_stops,
    route_plan,
    seasonal_events,
    shortest,
    slot_checks,
    station,
    trace,
)


def sku_for(db, sku_id):
    return required(db.execute("SELECT item FROM skus WHERE id=%s", (sku_id,)).fetchone(), "SKU was not found.")["item"]


def stock(db, except_task=None):
    actual = {(r["sku_id"], r["bin_id"]): r["quantity"] for r in db.execute("SELECT * FROM inventory WHERE quantity>0")}
    pending = db.execute("SELECT * FROM tasks WHERE status NOT IN ('completed','cancelled') "
                         "AND id IS DISTINCT FROM %s", (except_task,)).fetchall()
    used, outbound = Counter(), Counter()
    for (_, bin_id), quantity in actual.items():
        used[bin_id] += quantity
    for task in pending:
        if task["from_bin_id"]:
            outbound[task["sku_id"], task["from_bin_id"]] += task["quantity"]
        if task["to_bin_id"]:
            used[task["to_bin_id"]] += task["quantity"]
    pending_stops = db.execute(
        "SELECT ts.sku_id, ts.bin_id, ts.quantity "
        "FROM task_stops ts "
        "JOIN tasks t ON t.id = ts.task_id "
        "WHERE ts.status = 'PENDING' "
        "AND t.kind IN ('pick', 'move') "
        "AND t.status NOT IN ('completed', 'cancelled') "
        "AND t.id IS DISTINCT FROM %s",
        (except_task,),
    ).fetchall()
    for stop in pending_stops:
        outbound[stop["sku_id"], stop["bin_id"]] += stop["quantity"]
    return actual, used, outbound, pending


def pending_inbound_by_bin(db, except_task: str | None = None):
    reserved = Counter()
    cart_rows = db.execute(
        "SELECT sci.target_bin_id AS bin_id, SUM(sci.quantity) AS qty "
        "FROM sort_cart_items sci "
        "JOIN sort_carts sc ON sc.id = sci.cart_id "
        "WHERE sc.status IN ('FILLING', 'READY') "
        "GROUP BY sci.target_bin_id"
    ).fetchall()
    for row in cart_rows:
        if row["qty"]:
            reserved[row["bin_id"]] += int(row["qty"])

    stop_rows = db.execute(
        "SELECT ts.bin_id, SUM(ts.quantity) AS qty "
        "FROM task_stops ts "
        "JOIN tasks t ON t.id = ts.task_id "
        "WHERE ts.status = 'PENDING' "
        "AND t.kind IN ('putaway', 'move') "
        "AND t.status NOT IN ('completed', 'cancelled') "
        "AND t.id IS DISTINCT FROM %s "
        "GROUP BY ts.bin_id",
        (except_task,),
    ).fetchall()
    for row in stop_rows:
        if row["qty"]:
            reserved[row["bin_id"]] += int(row["qty"])
    return reserved


def notify_event(db, event_type, payload):
    timestamp = datetime.now(timezone.utc).isoformat()
    message = json.dumps(
        {"type": event_type, "payload": payload, "timestamp": timestamp},
        default=str,
        separators=(",", ":"),
    )
    if len(message.encode("utf-8")) >= 8000:
        compact = {
            k: v
            for k, v in payload.items()
            if k in (
                "id",
                "taskId",
                "cartId",
                "orderId",
                "orderRef",
                "manifestId",
                "kind",
                "status",
                "assignedTo",
                "zoneId",
                "stopCount",
            )
        }
        message = json.dumps(
            {"type": event_type, "payload": compact, "timestamp": timestamp},
            default=str,
            separators=(",", ":"),
        )
    db.execute("SELECT pg_notify('omashu_events', %s)", (message,))


def check_source(layout, plan, actual, outbound):
    if source := plan.get("fromBinId"):
        if bin_for(layout, source)["status"] != "OPEN":
            conflict("BIN_RESTRICTED", "The source bin is restricted.")
        key = plan["skuId"], source
        if actual.get(key, 0) - outbound[key] < plan["quantity"]:
            conflict("INSUFFICIENT_STOCK", "The source has insufficient unreserved stock.")


def validate_plan(db, state, plan, except_task=None):
    sku = sku_for(db, plan["skuId"])
    layout = state["layout"]
    actual, used, outbound, _ = stock(db, except_task)
    used = used + pending_inbound_by_bin(db, except_task)
    check_source(layout, plan, actual, outbound)
    if destination := plan.get("toBinId"):
        if destination == plan.get("fromBinId"):
            conflict("INELIGIBLE_BIN", "Choose a different destination.")
        distances, _ = shortest(layout, station(layout, "dispatch"))
        passed, failed, reason = slot_checks(sku, bin_for(layout, destination), plan["quantity"], used, distances)
        if failed:
            conflict("INELIGIBLE_BIN", "The destination cannot accept this stock.", trace(passed, failed, reason))


def change_stock(db, sku, bin_id, delta):
    if delta > 0:
        db.execute("INSERT INTO inventory (sku_id,bin_id,quantity) VALUES (%s,%s,%s) "
                   "ON CONFLICT (sku_id,bin_id) DO UPDATE SET quantity=inventory.quantity+EXCLUDED.quantity",
                   (sku, bin_id, delta))
    elif delta < 0:
        result = db.execute("UPDATE inventory SET quantity=quantity+%s WHERE sku_id=%s AND bin_id=%s AND quantity >= %s",
                            (delta, sku, bin_id, -delta))
        if result.rowcount != 1:
            conflict("INSUFFICIENT_STOCK", "The bin has insufficient stock.")


def movement(db, plan, kind, actor, task_id=None, reason=None, stop_id=None):
    db.execute(
        "INSERT INTO stock_movements (task_id,stop_id,sku_id,kind,from_bin_id,to_bin_id,quantity,actor_id,reason) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
        (task_id, stop_id, plan["skuId"], kind, plan.get("fromBinId"), plan.get("toBinId"), plan["quantity"], actor, reason),
    )


def _public_stop(row):
    item = {
        "id": row["id"],
        "stopIndex": row["stop_index"],
        "skuId": row["sku_id"],
        "binId": row["bin_id"],
        "quantity": row["quantity"],
        "status": row["status"],
    }
    if row.get("confirmed_at") is not None:
        item["confirmedAt"] = row["confirmed_at"]
    return item


def public_task(row, stops=None):
    return {
        "id": row["id"],
        "kind": row["kind"],
        "skuId": row["sku_id"],
        "quantity": row["quantity"],
        "assignedTo": row["assigned_to"],
        "orderRef": row["order_ref"],
        "status": row["status"],
        "route": {**row["route"], "progressVersion": progress_version(row["route"])},
        "createdAt": row["created_at"],
        "completedAt": row["completed_at"],
        "isBatch": bool(row.get("is_batch", False)),
        "orderId": row.get("order_id"),
        "cartId": row.get("cart_id"),
        "currentNodeId": row.get("current_node_id"),
        "stops": [_public_stop(stop) for stop in (stops or [])],
        **{key: row[col] for key, col in (("fromBinId", "from_bin_id"), ("toBinId", "to_bin_id")) if row[col]},
    }


def public_approval(row):
    return {"id": row["id"], "kind": row["kind"], "status": row["status"], "taskId": row["task_id"],
            "details": row["payload"], "createdAt": row["created_at"], "reviewedAt": row["reviewed_at"]}


def get_task(db, id_, user=None, write=False):
    row = db.execute("SELECT * FROM tasks WHERE id=%s", (id_,)).fetchone()
    if row and user and ((write or user["role"] != "supervisor") and row["assigned_to"] != user["id"]):
        row = None
    return required(row, "Task was not found.")


def event(db, id_, action, user, note=None):
    db.execute("INSERT INTO task_events (task_id,action,actor_id,note) VALUES (%s,%s,%s,%s)", (id_, action, user, note))


def assign(db, state, plan, user):
    required(db.execute("SELECT id FROM app_users WHERE id=%s AND role='worker'",
                        (plan["assignedTo"],)).fetchone(), "Worker was not found.")
    validate_plan(db, state, plan)
    route = route_plan(state, plan)
    row = db.execute("INSERT INTO tasks (id,kind,sku_id,quantity,from_bin_id,to_bin_id,assigned_to,order_ref,route) "
                     "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *",
                     (f"TSK-{uuid4()}", plan["kind"], plan["skuId"], plan["quantity"], plan.get("fromBinId"),
                      plan.get("toBinId"), plan["assignedTo"], plan.get("orderRef"), Jsonb(route))).fetchone()
    event(db, row["id"], "assign", user)
    return public_task(row)


TRANSITIONS = {"start": ("assigned", "started"), "arrive": ("started", "arrived"),
               "wait": ("started", "waiting"), "resume": ("waiting", "started")}


def _validate_batch_pending_stops(db, state, row, stops):
    pending = [s for s in stops if s["status"] == "PENDING"]
    if not pending:
        return
    layout = state["layout"]
    if row["kind"] == "pick":
        actual, _, outbound, _ = stock(db, except_task=row["id"])
        needed = Counter()
        for stop in pending:
            if bin_for(layout, stop["bin_id"])["status"] != "OPEN":
                conflict("BIN_RESTRICTED", "The source bin is restricted.")
            needed[(stop["sku_id"], stop["bin_id"])] += stop["quantity"]
        for key, qty in needed.items():
            if actual.get(key, 0) - outbound.get(key, 0) < qty:
                conflict("INSUFFICIENT_STOCK", "The source has insufficient unreserved stock.")
    elif row["kind"] in ("putaway", "move"):
        _, used, _, _ = stock(db, except_task=row["id"])
        pending_in = pending_inbound_by_bin(db)
        distances, _ = shortest(layout, station(layout, "dispatch"))
        for stop in pending:
            sku = sku_for(db, stop["sku_id"])
            bin_ = bin_for(layout, stop["bin_id"])
            passed, failed, reason = slot_checks(sku, bin_, 0, used + pending_in, distances)
            if failed:
                conflict(
                    "INELIGIBLE_BIN",
                    "A destination stop can no longer accept this stock.",
                    trace(passed, failed, reason),
                )


def _resequence_pending_stops(db, task_id, all_stops, route):
    pending = [s for s in all_stops if s["status"] == "PENDING"]
    if not pending:
        return
    fixed = [s for s in all_stops if s["status"] != "PENDING"]
    max_fixed_index = max((s["stop_index"] for s in fixed), default=-1)
    max_all_index = max((s["stop_index"] for s in all_stops), default=-1)
    visit_rank = {bin_id: idx for idx, bin_id in enumerate(route["orderedBinIds"])}
    ordered_pending = sorted(
        pending,
        key=lambda s: (visit_rank.get(s["bin_id"], math.inf), s["stop_index"], s["id"]),
    )
    # Two-pass shift avoids transient UNIQUE (task_id, stop_index) violations while keeping stop_index >= 0.
    temp_base = max_all_index + 100_000
    for offset, stop in enumerate(ordered_pending):
        db.execute(
            "UPDATE task_stops SET stop_index = %s WHERE id = %s",
            (temp_base + offset, stop["id"]),
        )
    for idx, stop in enumerate(ordered_pending):
        final_index = max_fixed_index + 1 + idx
        db.execute(
            "UPDATE task_stops SET stop_index = %s WHERE id = %s",
            (final_index, stop["id"]),
        )
        stop["stop_index"] = final_index


def _resolve_open_origin(layout, raw_origin, kind, avoid=None):
    from heapq import heappop, heappush

    nodes_by_id = {n["id"]: n for n in layout["nodes"]}
    fallback_station = station(layout, "receiving" if kind == "putaway" else "dispatch")
    candidate_origin = raw_origin if raw_origin in nodes_by_id else fallback_station
    open_from_station, _ = shortest(layout, fallback_station, avoid)
    inside_blocked_aisle = bool(avoid) and (
        nodes_by_id[candidate_origin].get("kind") == "rack_access"
        and any(
            seg.get("aisleId") == avoid and candidate_origin in (seg["from"], seg["to"])
            for seg in layout["segments"]
        )
    )
    if candidate_origin in open_from_station and not inside_blocked_aisle:
        return candidate_origin

    edges = defaultdict(list)
    for edge in layout["segments"]:
        a, b, length = edge["from"], edge["to"], edge["lengthMeters"]
        edges[a].append((b, length))
        edges[b].append((a, length))
    geom_dist, queue = {candidate_origin: 0}, [(0, candidate_origin)]
    while queue:
        cur, node = heappop(queue)
        if cur != geom_dist[node]:
            continue
        for nxt, length in edges[node]:
            cand = cur + length
            if cand < geom_dist.get(nxt, math.inf):
                geom_dist[nxt] = cand
                heappush(queue, (cand, nxt))

    origin_node = nodes_by_id[candidate_origin]
    open_candidates = [nodes_by_id[nid] for nid in open_from_station if nid in nodes_by_id]
    if not open_candidates:
        return fallback_station
    best = min(
        open_candidates,
        key=lambda n: (
            geom_dist.get(n["id"], math.inf),
            0 if n["kind"] == "intersection" else 1 if n["kind"] in ("receiving", "dispatch") else 2,
            math.hypot(n["x"] - origin_node["x"], n["y"] - origin_node["y"]),
            n["id"],
        ),
    )
    return best["id"]


def act(db, state, id_, body, user):
    row = get_task(db, id_, user, True)
    action = body["action"]
    now = datetime.now(timezone.utc)
    route, approval = row["route"], None
    if action == "report_blocked":
        if row["status"] in ("completed", "cancelled"):
            conflict("INVALID_TASK_STATE", "Closed tasks cannot report an exception.")
        layout = state["layout"]
        origin = body.get("fromNodeId") or row.get("current_node_id") or route["fromNodeId"]
        avoid = body.get("blockedAisleId")
        required(next((node for node in layout["nodes"] if node["id"] == origin), None), "Starting node was not found.")
        if avoid:
            required(next((s for s in layout["segments"] if s.get("aisleId") == avoid), None), "Aisle was not found.")
        approval = db.execute("INSERT INTO approvals (id,kind,task_id,payload) VALUES (%s,'reroute',%s,%s) "
                              "ON CONFLICT DO NOTHING RETURNING *",
                              (str(uuid4()), id_, Jsonb({"reason": body["reason"], "fromNodeId": origin,
                                                       "blockedAisleId": avoid}))).fetchone()
        if not approval:
            conflict("APPROVAL_PENDING", "This task already has a pending review.")
        target = "blocked"
    else:
        previous, target = TRANSITIONS[action]
        if row["status"] != previous:
            conflict("INVALID_TASK_STATE", f"The task must be {previous}.")
        if row.get("is_batch"):
            stops = db.execute(
                "SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC",
                (id_,),
            ).fetchall()
            if action == "arrive" and any(s["status"] == "PENDING" for s in stops):
                conflict("INVALID_TASK_STATE", "Confirm all batch stops before arriving.")
            if action in ("start", "resume"):
                _validate_batch_pending_stops(db, state, row, stops)
                if route["revision"] != state["revision"]:
                    pending_bins = [s["bin_id"] for s in stops if s["status"] == "PENDING"]
                    origin = row.get("current_node_id") or route["fromNodeId"]
                    route = route_batch_stops(db,state, origin, pending_bins, route.get("blockedAisleId"), return_node=route.get("returnNodeId", route["fromNodeId"]))
                    route.update({key: row["route"][key] for key in ("cartIds", "loadUnits", "loadCapacity") if key in row["route"]})
                    _resequence_pending_stops(db, id_, stops, route)
        elif action in ("start", "resume"):
            plan = public_task(row)
            validate_plan(db, state, plan, id_)
            if route["revision"] != state["revision"]:
                route = route_plan(state, plan, route["fromNodeId"], route.get("blockedAisleId"))

    def elapsed(field):
        return max(0, int((now - row[field]).total_seconds() * 1000)) if row[field] else 0

    updated = db.execute("UPDATE tasks SET status=%s,route=%s,started_at=%s,wait_started_at=%s,"
                         "travel_ms=travel_ms+%s,wait_ms=wait_ms+%s WHERE id=%s RETURNING *",
                         (target, Jsonb(route), now if target == "started" else None, now if target == "waiting" else None,
                          elapsed("started_at"), elapsed("wait_started_at"), id_)).fetchone()
    event(db, id_, action, user["id"], body.get("reason"))
    notify_event(
        db,
        "task_updated",
        {
            "taskId": id_,
            "kind": updated["kind"],
            "status": updated["status"],
            "assignedTo": str(updated["assigned_to"]),
            "isBatch": bool(updated.get("is_batch", False)),
            "orderId": updated.get("order_id"),
            "cartId": updated.get("cart_id"),
            "currentNodeId": updated.get("current_node_id"),
        },
    )
    return {"task": public_task_with_stops(db, updated), **({"approval": public_approval(approval)} if approval else {})}


def confirm_shelf(db, state, task_id, stop_id, stop_ids, user):
    task = get_task(db, task_id, user, True)
    stops = db.execute("SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC", (task_id,)).fetchall()
    pending = [s for s in stops if s['status'] == 'PENDING']
    if not pending or pending[0]['id'] != stop_id:
        conflict('INVALID_TASK_STATE', 'The shelf has changed. Refresh tasks before confirming.')
    shelf = []
    for stop in pending:
        if stop['bin_id'] != pending[0]['bin_id']:
            break
        shelf.append(stop)
    if stop_ids != [s['id'] for s in shelf]:
        conflict('SHELF_CONTENTS_CHANGED', 'The item list has changed. Refresh tasks before confirming.')
    result = None
    for stop in shelf:
        result = confirm_task_stop(db, state, task_id, stop['id'], user)
    return result


def confirm_task_stop(db, state, task_id, stop_id, user):
    task = get_task(db, task_id, user, True)
    if not task.get("is_batch"):
        conflict("INVALID_TASK_STATE", "Only batch tasks have stops to confirm.")
    if task["status"] != "started":
        conflict("INVALID_TASK_STATE", "The task must be started before confirming stops.")

    stops = db.execute(
        "SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC",
        (task_id,),
    ).fetchall()
    target = required(next((s for s in stops if s["id"] == stop_id), None), "Task stop was not found.")
    if target["status"] != "PENDING":
        conflict("INVALID_TASK_STATE", f"Stop is already {target['status'].lower()}.")
    earliest_pending = next((s for s in stops if s["status"] == "PENDING"), None)
    if earliest_pending is None or earliest_pending["id"] != stop_id:
        conflict("INVALID_TASK_STATE", "Confirm stops in route order.")

    layout = state["layout"]
    sku = sku_for(db, target["sku_id"])
    target_bin = bin_for(layout, target["bin_id"])
    sku_item = required(db.execute("SELECT item FROM skus WHERE id=%s", (target["sku_id"],)).fetchone(), "SKU was not found.")["item"]
    if not allows_handling(sku_item, target_bin):
        conflict("SHELF_HANDLING_NOT_ALLOWED", "This shelf no longer permits the handling unit. Ask the supervisor to replan.")
    if target_bin["status"] != "OPEN":
        conflict("BIN_RESTRICTED", "The stop bin is restricted.")
    origin_node = task.get("current_node_id") or task["route"].get("fromNodeId") or station(layout, "dispatch")
    reachable, _ = shortest(layout, origin_node, task["route"].get("blockedAisleId"))
    if target_bin["accessNodeId"] not in reachable:
        conflict("NO_OPEN_ROUTE", "There is no open route to this stop.")

    if task["kind"] == "putaway":
        _, used, _, _ = stock(db, except_task=task_id)
        if not fit(sku, target_bin) or used[target_bin["id"]] + target["quantity"] > target_bin["maxCapacityUnits"]:
            conflict("INELIGIBLE_BIN", "The destination bin cannot accept this stop quantity.")
        change_stock(db, target["sku_id"], target["bin_id"], target["quantity"])
        movement(
            db,
            {"skuId": target["sku_id"], "quantity": target["quantity"], "toBinId": target["bin_id"]},
            "putaway",
            user["id"],
            task_id=task_id,
            stop_id=stop_id,
        )
        delta = target["quantity"]
    elif task["kind"] == "pick":
        actual, _, outbound, _ = stock(db, except_task=task_id)
        available = actual.get((target["sku_id"], target["bin_id"]), 0) - outbound.get((target["sku_id"], target["bin_id"]), 0)
        if available < target["quantity"]:
            conflict("INSUFFICIENT_STOCK", "The bin has insufficient unreserved stock.")
        change_stock(db, target["sku_id"], target["bin_id"], -target["quantity"])
        movement(
            db,
            {"skuId": target["sku_id"], "quantity": target["quantity"], "fromBinId": target["bin_id"]},
            "pick",
            user["id"],
            task_id=task_id,
            stop_id=stop_id,
        )
        delta = -target["quantity"]
    else:
        conflict("INVALID_TASK_STATE", f"Unsupported batch task kind {task['kind']}.")

    db.execute(
        "UPDATE task_stops SET status = 'CONFIRMED', confirmed_at = now() WHERE id = %s RETURNING *",
        (stop_id,),
    ).fetchone()
    updated_task = db.execute(
        "UPDATE tasks SET current_node_id = %s WHERE id = %s RETURNING *",
        (target_bin["accessNodeId"], task_id),
    ).fetchone()
    event(db, task_id, "confirm_stop", user["id"], f"Confirmed stop {stop_id} at {target['bin_id']}")

    inv_row = db.execute(
        "SELECT quantity FROM inventory WHERE sku_id = %s AND bin_id = %s",
        (target["sku_id"], target["bin_id"]),
    ).fetchone()
    notify_event(
        db,
        "inventory_changed",
        {
            "skuId": target["sku_id"],
            "binId": target["bin_id"],
            "quantity": inv_row["quantity"] if inv_row else 0,
            "delta": delta,
            "taskId": task_id,
            "stopId": stop_id,
        },
    )
    notify_event(
        db,
        "task_updated",
        {
            "taskId": task_id,
            "kind": updated_task["kind"],
            "status": updated_task["status"],
            "assignedTo": str(updated_task["assigned_to"]),
            "isBatch": True,
            "orderId": updated_task.get("order_id"),
            "cartId": updated_task.get("cart_id"),
            "currentNodeId": updated_task.get("current_node_id"),
            "stopId": stop_id,
        },
    )
    return public_task_with_stops(db, updated_task)


def complete(db, state, id_, user):
    row = get_task(db, id_, user, True)
    if row["status"] == "completed":
        return public_task_with_stops(db, row)

    if not row.get("is_batch"):
        plan = public_task(row)
        if row["status"] != "arrived":
            conflict("INVALID_TASK_STATE", "Confirm arrival before completion.")
        validate_plan(db, state, plan, id_)
        route = row["route"]
        route_plan(state, plan, route["fromNodeId"], route.get("blockedAisleId"))
        if source := plan.get("fromBinId"):
            change_stock(db, plan["skuId"], source, -plan["quantity"])
        if destination := plan.get("toBinId"):
            change_stock(db, plan["skuId"], destination, plan["quantity"])
        movement(db, plan, plan["kind"], user["id"], id_)
        event(db, id_, "complete", user["id"])
        zone = bin_for(state["layout"], destination or source)["zoneId"]
        updated = db.execute(
            "UPDATE tasks SET status='completed',completed_at=now(),completed_zone=%s WHERE id=%s RETURNING *",
            (zone, id_),
        ).fetchone()
        return public_task_with_stops(db, updated)

    if row["status"] not in ("assigned", "started", "arrived"):
        conflict("INVALID_TASK_STATE", f"Cannot complete batch while task is {row['status']}.")
    stops = db.execute(
        "SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC",
        (id_,),
    ).fetchall()
    if any(s["status"] == "PENDING" for s in stops):
        conflict("INVALID_TASK_STATE", "Confirm or resolve all pending stops before completing the batch.")
    if row["kind"] == "putaway" and any(s["status"] != "CONFIRMED" for s in stops):
        conflict("UNRESOLVED_PUTAWAY", "Some goods are still on the cart. Ask the supervisor to resolve every storing stop before finishing.")

    now = datetime.now(timezone.utc)
    extra_travel = max(0, int((now - row["started_at"]).total_seconds() * 1000)) if row.get("started_at") else 0
    total_travel_ms = (row.get("travel_ms") or 0) + extra_travel
    total_wait_ms = row.get("wait_ms") or 0

    bins_by_id = {b["id"]: b for b in state["layout"]["bins"]}
    confirmed_stops = [s for s in stops if s["status"] == "CONFIRMED"]
    completed_zone = (
        bins_by_id[confirmed_stops[-1]["bin_id"]]["zoneId"]
        if confirmed_stops and confirmed_stops[-1]["bin_id"] in bins_by_id
        else None
    )

    learned_at = None
    if row["kind"] == "pick":
        learned_at = now
        learning_stops = [
            {"sku_id": s["sku_id"], "zone_id": bins_by_id[s["bin_id"]]["zoneId"]}
            for s in confirmed_stops
            if s["bin_id"] in bins_by_id
        ]
        if learning_stops:
            old_weights = {
                r["sku_id"]: r["weights"]
                for r in db.execute("SELECT sku_id, weights FROM placement_weights")
            }
            new_weights = learned_weights_for_skus(old_weights, learning_stops, total_travel_ms, total_wait_ms)
            for sku_id in sorted({s["sku_id"] for s in learning_stops}):
                db.execute(
                    "INSERT INTO placement_weights (sku_id,weights) VALUES (%s,%s) "
                    "ON CONFLICT (sku_id) DO UPDATE SET weights=EXCLUDED.weights",
                    (sku_id, Jsonb(new_weights[sku_id])),
                )

    updated = db.execute(
        "UPDATE tasks SET status='completed', started_at=NULL, wait_started_at=NULL, "
        "travel_ms=%s, completed_at=now(), completed_zone=%s, learned_at=%s WHERE id=%s RETURNING *",
        (total_travel_ms, completed_zone, learned_at, id_),
    ).fetchone()

    has_unfulfilled = any(s["status"] in ("BLOCKED", "SKIPPED") for s in stops)
    for linked_cart_id in row["route"].get("cartIds", [row["cart_id"]] if row.get("cart_id") else []):
        cart = db.execute(
            "UPDATE sort_carts SET status = 'COMPLETED' WHERE id = %s RETURNING *",
            (linked_cart_id,),
        ).fetchone()
        if cart:
            notify_event(
                db,
                "cart_updated",
                {
                    "cartId": cart["id"],
                    "manifestId": cart["manifest_id"],
                    "zoneId": cart["zone_id"],
                    "cartNumber": cart["cart_number"],
                    "status": "COMPLETED",
                    "taskId": id_,
                },
            )
    if row.get("order_id"):
        order_status = "PARTIAL" if has_unfulfilled else "COMPLETED"
        db.execute(
            "UPDATE customer_orders SET status = %s, completed_at = now() WHERE id = %s RETURNING *",
            (order_status, row["order_id"]),
        ).fetchone()
        notify_event(
            db,
            "order_updated",
            {
                "orderId": row["order_id"],
                "orderRef": row.get("order_ref"),
                "status": order_status,
                "taskId": id_,
            },
        )

    event(db, id_, "complete", user["id"])
    notify_event(
        db,
        "task_updated",
        {
            "taskId": id_,
            "kind": updated["kind"],
            "status": "completed",
            "assignedTo": str(updated["assigned_to"]),
            "isBatch": True,
            "orderId": updated.get("order_id"),
            "cartId": updated.get("cart_id"),
            "currentNodeId": updated.get("current_node_id"),
        },
    )
    try_dispatch_queued_work(db, state)
    return public_task_with_stops(db, updated)


def cancel(db, state, id_, user):
    task = get_task(db, id_)
    if task["status"] == "cancelled":
        return public_task_with_stops(db, task)
    if task["status"] == "completed":
        conflict("INVALID_TASK_STATE", "Completed tasks cannot be cancelled.")
    if task.get("is_batch") and task["kind"] == "putaway":
        stops = db.execute("SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC", (id_,)).fetchall()
        if any(s["status"] == "CONFIRMED" for s in stops) and any(s["status"] != "CONFIRMED" for s in stops):
            conflict("UNRESOLVED_PUTAWAY", "Some goods from this trip are already stored. Resolve the remaining goods before cancelling so no stock is lost.")
    db.execute("UPDATE approvals SET status='dismissed',reviewed_at=now(),reviewed_by=%s "
               "WHERE task_id=%s AND status='pending'", (user, id_))
    event(db, id_, "cancel", user)
    updated = db.execute("UPDATE tasks SET status='cancelled',started_at=NULL,wait_started_at=NULL "
                         "WHERE id=%s RETURNING *", (id_,)).fetchone()

    if updated.get("is_batch"):
        if updated.get("order_id"):
            db.execute(
                "UPDATE customer_orders SET status = %s, completed_at = now() WHERE id = %s RETURNING *",
                ("CANCELLED", updated["order_id"]),
            ).fetchone()
            notify_event(
                db,
                "order_updated",
                {
                    "orderId": updated["order_id"],
                    "orderRef": updated.get("order_ref"),
                    "status": "CANCELLED",
                    "taskId": id_,
                },
            )
        for linked_cart_id in updated["route"].get("cartIds", [updated["cart_id"]] if updated.get("cart_id") else []):
            stops = db.execute(
                "SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC",
                (id_,),
            ).fetchall()
            has_confirmed = any(s["status"] == "CONFIRMED" for s in stops)
            if has_confirmed:
                cart = db.execute(
                    "UPDATE sort_carts SET status = 'COMPLETED' WHERE id = %s RETURNING *",
                    (linked_cart_id,),
                ).fetchone()
                if cart:
                    notify_event(
                        db,
                        "cart_updated",
                        {
                            "cartId": cart["id"],
                            "manifestId": cart["manifest_id"],
                            "zoneId": cart["zone_id"],
                            "cartNumber": cart["cart_number"],
                            "status": "COMPLETED",
                            "taskId": id_,
                        },
                    )
            else:
                cart = db.execute(
                    "UPDATE sort_carts SET status = 'READY', task_id = NULL WHERE id = %s RETURNING *",
                    (linked_cart_id,),
                ).fetchone()
                if cart:
                    notify_event(
                        db,
                        "cart_updated",
                        {
                            "cartId": cart["id"],
                            "manifestId": cart["manifest_id"],
                            "zoneId": cart["zone_id"],
                            "cartNumber": cart["cart_number"],
                            "status": "READY",
                        },
                    )

    notify_event(
        db,
        "task_updated",
        {
            "taskId": id_,
            "kind": updated["kind"],
            "status": "cancelled",
            "assignedTo": str(updated["assigned_to"]),
            "isBatch": bool(updated.get("is_batch", False)),
            "orderId": updated.get("order_id"),
            "cartId": updated.get("cart_id"),
            "currentNodeId": updated.get("current_node_id"),
        },
    )
    try_dispatch_queued_work(db, state)
    return public_task_with_stops(db, updated)


def request_move(db, state, plan):
    validate_plan(db, state, plan)
    return public_approval(db.execute("INSERT INTO approvals (id,kind,payload) VALUES (%s,'stock_move',%s) RETURNING *",
                                      (str(uuid4()), Jsonb(plan))).fetchone())


def _reroute_batch_task(db, state, task, payload, user, calendar=seasonal_events):
    layout = state["layout"]
    task_id = task["id"]
    avoid = payload.get("blockedAisleId")
    raw_origin = payload.get("fromNodeId") or task.get("current_node_id") or task["route"]["fromNodeId"]
    origin = _resolve_open_origin(layout, raw_origin, task["kind"], avoid)
    open_reachable, _ = shortest(layout, origin, avoid)
    bins_by_id = {b["id"]: b for b in layout["bins"]}

    stops = db.execute(
        "SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC",
        (task_id,),
    ).fetchall()

    def _is_stop_blocked(stop):
        bin_ = bins_by_id.get(stop["bin_id"])
        if not bin_ or bin_["status"] != "OPEN":
            return True
        if avoid and bin_.get("aisleId") == avoid:
            return True
        return bin_["accessNodeId"] not in open_reachable

    if task["kind"] == "putaway":
        for stop in stops:
            if stop["status"] in ("BLOCKED", "SKIPPED"):
                stop["status"] = "PENDING"
                db.execute("UPDATE task_stops SET status = 'PENDING' WHERE id = %s", (stop["id"],))
    pending_stops = [s for s in stops if s["status"] == "PENDING"]
    affected_stops = [s for s in pending_stops if _is_stop_blocked(s)]
    unaffected_stops = [s for s in pending_stops if not _is_stop_blocked(s)]
    reassigned_stop_ids, blocked_stop_ids = [], []

    if affected_stops:
        if task["kind"] == "putaway":
            _, used_without_this, _, all_tasks = stock(db, except_task=task_id)
            reserved = Counter(pending_inbound_by_bin(db))
            for stop in affected_stops:
                reserved[stop["bin_id"]] = max(0, reserved[stop["bin_id"]] - stop["quantity"])
            pressure = zone_pressure(db, layout, all_tasks)
            day = datetime.now(ZoneInfo("Asia/Colombo")).date()
            events = [*calendar(day), *(r["event"] for r in db.execute("SELECT event FROM demand_events"))]
            weights_by_sku = {
                r["sku_id"]: r["weights"]
                for r in db.execute("SELECT sku_id, weights FROM placement_weights")
            }
            for stop in affected_stops:
                sku = sku_for(db, stop["sku_id"])
                ranking = recommend_storage(
                    state,
                    sku,
                    used_without_this,
                    pressure,
                    weights_by_sku.get(stop["sku_id"], {}),
                    {"skuId": stop["sku_id"], "quantity": stop["quantity"]},
                    events, day, catalogue=[r['item'] for r in db.execute('SELECT id,item FROM skus')],
                    reserved=reserved,
                    avoid=avoid,
                )
                eligible = [
                    item
                    for item in ranking["ranked"]
                    if bins_by_id[item["binId"]]["accessNodeId"] in open_reachable
                ]
                if eligible:
                    new_bin_id = eligible[0]["binId"]
                    reserved[new_bin_id] += stop["quantity"]
                    stop["bin_id"] = new_bin_id
                    db.execute("UPDATE task_stops SET bin_id = %s WHERE id = %s", (new_bin_id, stop["id"]))
                    reassigned_stop_ids.append(stop["id"])
                else:
                    stop["status"] = "BLOCKED"
                    db.execute("UPDATE task_stops SET status = 'BLOCKED' WHERE id = %s", (stop["id"],))
                    blocked_stop_ids.append(stop["id"])
        else:
            actual, _, outbound, _ = stock(db, except_task=task_id)
            for stop in unaffected_stops:
                outbound[(stop["sku_id"], stop["bin_id"])] += stop["quantity"]
            candidate_bins = sorted(
                (
                    b
                    for b in layout["bins"]
                    if b["status"] == "OPEN"
                    and (not avoid or b.get("aisleId") != avoid)
                    and b["accessNodeId"] in open_reachable
                ),
                key=lambda b: (open_reachable[b["accessNodeId"]], b["id"]),
            )
            for stop in affected_stops:
                chosen = next(
                    (
                        b
                        for b in candidate_bins
                        if actual.get((stop["sku_id"], b["id"]), 0) - outbound.get((stop["sku_id"], b["id"]), 0)
                        >= stop["quantity"]
                    ),
                    None,
                )
                if chosen:
                    outbound[(stop["sku_id"], chosen["id"])] += stop["quantity"]
                    stop["bin_id"] = chosen["id"]
                    db.execute("UPDATE task_stops SET bin_id = %s WHERE id = %s", (chosen["id"], stop["id"]))
                    reassigned_stop_ids.append(stop["id"])
                else:
                    stop["status"] = "BLOCKED"
                    db.execute("UPDATE task_stops SET status = 'BLOCKED' WHERE id = %s", (stop["id"],))
                    blocked_stop_ids.append(stop["id"])

    remaining_pending = [s for s in stops if s["status"] == "PENDING"]
    route = route_batch_stops(db,state, origin, [s["bin_id"] for s in remaining_pending], avoid=avoid, return_node=task["route"].get("returnNodeId", task["route"]["fromNodeId"]))
    route.update({key: task["route"][key] for key in ("cartIds", "loadUnits", "loadCapacity") if key in task["route"]})
    _resequence_pending_stops(db, task_id, stops, route)
    db.execute(
        "UPDATE tasks SET status = 'assigned', route = %s, current_node_id = %s, "
        "started_at = NULL, wait_started_at = NULL WHERE id = %s",
        (Jsonb(route), origin, task_id),
    )
    event(db, task_id, "approve_reroute", user)
    notify_event(
        db,
        "task_rerouted",
        {
            "taskId": task_id,
            "kind": task["kind"],
            "status": "assigned",
            "assignedTo": str(task["assigned_to"]),
            "isBatch": True,
            "orderId": task.get("order_id"),
            "cartId": task.get("cart_id"),
            "blockedAisleId": avoid,
            "reassignedStopIds": reassigned_stop_ids,
            "blockedStopIds": blocked_stop_ids,
            "currentNodeId": origin,
        },
    )


def review(db, state, id_, decision, user, calendar=seasonal_events):
    row = required(db.execute("SELECT * FROM approvals WHERE id=%s", (id_,)).fetchone(), "Approval was not found.")
    status = "approved" if decision == "approve" else "dismissed"
    if row["status"] == status:
        result = public_approval(row)
        if row["task_id"]:
            result["task"] = public_task_with_stops(db, get_task(db, row["task_id"]))
        return result
    if row["status"] != "pending":
        conflict("ALREADY_REVIEWED", "This approval has already been reviewed.")
    task_id = row["task_id"]
    if status == "approved":
        if row["kind"] == "stock_move":
            task_id = assign(db, state, {**row["payload"], "kind": "move"}, user)["id"]
        else:
            task = get_task(db, task_id)
            if task["status"] != "blocked":
                conflict("INVALID_TASK_STATE", "Only blocked tasks can be rerouted.")
            if task.get("is_batch"):
                _reroute_batch_task(db, state, task, row["payload"], user, calendar=calendar)
            else:
                route = route_plan(state, public_task(task), row["payload"].get("fromNodeId"), row["payload"].get("blockedAisleId"))
                db.execute("UPDATE tasks SET status='assigned',route=%s WHERE id=%s", (Jsonb(route), task_id))
                event(db, task_id, "approve_reroute", user)
                notify_event(
                    db,
                    "task_rerouted",
                    {
                        "taskId": task_id,
                        "kind": task["kind"],
                        "status": "assigned",
                        "assignedTo": str(task["assigned_to"]),
                        "isBatch": False,
                        "blockedAisleId": row["payload"].get("blockedAisleId"),
                    },
                )
    updated_approval = db.execute(
        "UPDATE approvals SET status=%s,task_id=%s,reviewed_by=%s,reviewed_at=now() WHERE id=%s RETURNING *",
        (status, task_id, user, id_),
    ).fetchone()
    result = public_approval(updated_approval)
    if task_id:
        result["task"] = public_task_with_stops(db, get_task(db, task_id))
    return result


def _sort_timestamp(value):
    dt = datetime.fromisoformat(value) if isinstance(value, str) else value
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _public_batch_task(row, stop_rows):
    task = public_task(row, stop_rows)
    task["isBatch"] = bool(row.get("is_batch", True))
    return task


def _create_batch_task(
    db,
    *,
    kind,
    assigned_to,
    route,
    merged_stops,
    origin_node,
    order_id=None,
    cart_id=None,
    order_ref=None,
    note=None,
):
    visit_rank = {bin_id: idx for idx, bin_id in enumerate(route["orderedBinIds"])}
    ordered_items = sorted(
        merged_stops.items(),
        key=lambda entry: (visit_rank[entry[0][0]], entry[0][0], entry[0][1]),
    )
    task_id = f"TSK-{uuid4()}"
    task_row = db.execute(
        "INSERT INTO tasks (id, kind, sku_id, quantity, from_bin_id, to_bin_id, assigned_to, order_ref, "
        "status, route, is_batch, order_id, cart_id, current_node_id) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING *",
        (
            task_id,
            kind,
            None,
            None,
            None,
            None,
            assigned_to,
            order_ref,
            "assigned",
            Jsonb(route),
            True,
            order_id,
            cart_id,
            origin_node,
        ),
    ).fetchone()
    stop_rows = []
    for stop_index, ((bin_id, sku_id), qty) in enumerate(ordered_items):
        stop_row = db.execute(
            "INSERT INTO task_stops (id, task_id, stop_index, sku_id, bin_id, quantity, status) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING *",
            (f"STP-{uuid4()}", task_id, stop_index, sku_id, bin_id, qty, "PENDING"),
        ).fetchone()
        stop_rows.append(stop_row)
    event(db, task_id, "assign", assigned_to, note)
    return task_row, stop_rows


def allocate_order_stops(candidate_bins, lines, actual, outbound):
    sku_demand = Counter()
    for line in lines:
        sku_demand[line["sku_id"]] += line["quantity"]

    allocations = Counter()
    updated_outbound = Counter(outbound)
    for sku_id in sorted(sku_demand.keys()):
        remaining = sku_demand[sku_id]
        for bin_ in candidate_bins:
            if remaining <= 0:
                break
            key = (sku_id, bin_["id"])
            available = actual.get(key, 0) - updated_outbound.get(key, 0)
            if available <= 0:
                continue
            take = min(remaining, available)
            allocations[(bin_["id"], sku_id)] += take
            updated_outbound[key] += take
            remaining -= take
        if remaining > 0:
            conflict(
                "INSUFFICIENT_STOCK",
                f"Insufficient unreserved open-aisle stock for {sku_id}.",
                trace([], ["STOCK_AVAILABLE"], f"Short by {remaining} units for {sku_id}."),
            )
    return allocations, updated_outbound


_allocate_order_stops = allocate_order_stops


def ready_trip_groups(db, state, ready_carts):
    items = {c["id"]: db.execute("SELECT * FROM sort_cart_items WHERE cart_id = %s ORDER BY id ASC", (c["id"],)).fetchall() for c in ready_carts}
    capacities = {}
    for manifest_id in dict.fromkeys(c["manifest_id"] for c in ready_carts):
        manifest = db.execute("SELECT * FROM intake_manifests WHERE id = %s", (manifest_id,)).fetchone()
        capacities[manifest_id] = manifest["cart_capacity"] if manifest else None
    skus = {row["id"]: row["item"] for row in db.execute("SELECT id, item FROM skus")}
    reachable, _ = shortest(state["layout"], station(state["layout"], "receiving"))
    bins = {b["id"]: b for b in state["layout"]["bins"]}
    eligible = [c for c in ready_carts if all(
        (b := bins.get(item["target_bin_id"])) and b["status"] == "OPEN"
        and b["accessNodeId"] in reachable and item["sku_id"] in skus
        and fit(skus[item["sku_id"]], b) and allows_handling(skus[item["sku_id"]], b)
        for item in items[c["id"]])]
    return cart_trip_groups(eligible, items, skus, capacities)


def try_dispatch_queued_work(db, state):
    free_workers = db.execute(
        "SELECT u.id, u.username "
        "FROM app_users u "
        "WHERE u.role = 'worker' "
        "  AND u.available = true "
        "  AND NOT EXISTS ("
        "    SELECT 1 FROM tasks t "
        "    WHERE t.assigned_to = u.id "
        "      AND t.status NOT IN ('completed', 'cancelled')"
        "  ) "
        "ORDER BY u.username ASC, u.id ASC"
    ).fetchall()
    if not free_workers:
        return []

    ready_carts = db.execute(
        "SELECT * FROM sort_carts WHERE status = 'READY' AND task_id IS NULL "
        "ORDER BY created_at ASC, cart_number ASC, id ASC"
    ).fetchall()
    pending_orders = db.execute(
        "SELECT * FROM customer_orders WHERE status = 'PENDING' "
        "ORDER BY created_at ASC, id ASC"
    ).fetchall()
    if not ready_carts and not pending_orders:
        return []

    queue = [
        {"kind": "cart", "created_at": c["created_at"], "sub": c["cart_number"], "id": c["id"], "row": c}
        for c in ready_carts
    ] + [
        {"kind": "order", "created_at": o["created_at"], "sub": 0, "id": o["id"], "row": o}
        for o in pending_orders
    ]
    queue.sort(
        key=lambda item: (
            _sort_timestamp(item["created_at"]),
            0 if item["kind"] == "cart" else 1,
            item["sub"],
            item["id"],
        )
    )

    layout = state["layout"]
    bins_by_id = {b["id"]: b for b in layout["bins"]}
    actual = outbound = candidate_bins = dispatch_node = receiving_node = None
    if ready_carts:
        receiving_node = station(layout, "receiving")
    if pending_orders:
        actual, _, outbound, _ = stock(db)
        dispatch_node = station(layout, "dispatch")
        dispatch_distances, _ = shortest(layout, dispatch_node)
        candidate_bins = sorted(
            (
                b
                for b in layout["bins"]
                if b["status"] == "OPEN" and b["accessNodeId"] in dispatch_distances
            ),
            key=lambda b: (dispatch_distances[b["accessNodeId"]] + handling_seconds(b), b.get("rackId", b["id"]), b.get("shelfNumber", 0), b["id"]),
        )

    trip_groups = ready_trip_groups(db, state, ready_carts) if ready_carts else []
    trip_by_cart = {c["id"]: g for g in trip_groups for c in g["carts"]}
    dispatched_carts = set()
    assigned_tasks = []
    for entry in queue:
        if not free_workers:
            break

        if entry["kind"] == "cart":
            cart = entry["row"]
            if cart["id"] in dispatched_carts or cart["id"] not in trip_by_cart:
                continue
            group = trip_by_cart[cart["id"]]
            cart_items = group["items"]
            merged = Counter()
            for item in cart_items:
                merged[(item["target_bin_id"], item["sku_id"])] += item["quantity"]
            if not all((b := bins_by_id.get(bid)) and b["status"] == "OPEN" for bid, _ in merged.keys()):
                continue
            try:
                route = route_batch_stops(db,state, receiving_node, sorted({bid for bid, _ in merged.keys()}))
            except Error:
                continue
            route.update(cartIds=[c["id"] for c in group["carts"]], loadUnits=group["units"], loadCapacity=group["capacity"])
            route["trace"]["ruleChecksPassed"].extend(["HANDLING_COMPATIBLE"] + (["LOAD_CAPACITY"] if group["capacity"] is not None else []))
            route["trace"]["reason"] += f" Loaded trip: {group['units']} units across {len(group['carts'])} staging carts."
            worker = free_workers.pop(0)
            task_row, stop_rows = _create_batch_task(
                db,
                kind="putaway",
                assigned_to=worker["id"],
                route=route,
                merged_stops=merged,
                origin_node=receiving_node,
                cart_id=cart["id"],
                note=f"Auto-dispatched cart {cart['id']}",
            )
            for linked_cart in group["carts"]:
                db.execute(
                    "UPDATE sort_carts SET status = 'DISPATCHED', task_id = %s, dispatched_at = now() WHERE id = %s",
                    (task_row["id"], linked_cart["id"]),
                )
                dispatched_carts.add(linked_cart["id"])
            notify_event(
                db,
                "task_assigned",
                {
                    "taskId": task_row["id"],
                    "kind": "putaway",
                    "status": task_row["status"],
                    "assignedTo": str(worker["id"]),
                    "isBatch": True,
                    "cartId": cart["id"],
                    "zoneId": cart["zone_id"],
                    "stopCount": len(stop_rows),
                },
            )
            notify_event(
                db,
                "cart_updated",
                {
                    "cartId": cart["id"],
                    "manifestId": cart["manifest_id"],
                    "zoneId": cart["zone_id"],
                    "cartNumber": cart["cart_number"],
                    "status": "DISPATCHED",
                    "taskId": task_row["id"],
                },
            )
            assigned_tasks.append(_public_batch_task(task_row, stop_rows))
        else:
            order = entry["row"]
            requested_worker = order.get("requested_worker_id")
            if requested_worker is not None:
                worker_idx = next(
                    (idx for idx, w in enumerate(free_workers) if str(w["id"]) == str(requested_worker)),
                    None,
                )
                if worker_idx is None:
                    continue
            else:
                worker_idx = 0

            lines = db.execute(
                "SELECT sku_id, quantity FROM customer_order_lines WHERE order_id = %s ORDER BY id ASC",
                (order["id"],),
            ).fetchall()
            if not lines:
                continue

            try:
                allocations, next_outbound = allocate_order_stops(candidate_bins, lines, actual, outbound)
                route = route_batch_stops(db,state, dispatch_node, sorted({bid for bid, _ in allocations.keys()}))
            except Error:
                continue
            outbound = next_outbound
            worker = free_workers.pop(worker_idx)
            task_row, stop_rows = _create_batch_task(
                db,
                kind="pick",
                assigned_to=worker["id"],
                route=route,
                merged_stops=allocations,
                origin_node=dispatch_node,
                order_id=order["id"],
                order_ref=order["order_ref"],
                note=f"Auto-dispatched order {order['order_ref']}",
            )
            db.execute(
                "UPDATE customer_orders SET status = 'DISPATCHED' WHERE id = %s",
                (order["id"],),
            )
            notify_event(
                db,
                "task_assigned",
                {
                    "taskId": task_row["id"],
                    "kind": "pick",
                    "status": task_row["status"],
                    "assignedTo": str(worker["id"]),
                    "isBatch": True,
                    "orderId": order["id"],
                    "orderRef": order["order_ref"],
                    "stopCount": len(stop_rows),
                },
            )
            notify_event(
                db,
                "order_updated",
                {
                    "orderId": order["id"],
                    "orderRef": order["order_ref"],
                    "status": "DISPATCHED",
                    "taskId": task_row["id"],
                },
            )
            assigned_tasks.append(_public_batch_task(task_row, stop_rows))

    return assigned_tasks


_DARAZ_AISLES = ("A1", "A2", "A3", "A4", "A5", "A6")
_DARAZ_SLOT_SPEC = (
    (1, -24, 144, "S"),
    (2, 24, 144, "M"),
    (3, -24, 192, "M"),
    (4, 24, 192, "L"),
    (5, -24, 288, "L"),
    (6, 24, 288, "XL"),
    (7, -24, 336, "XXL"),
    (8, 24, 336, "XXL"),
)


def _snap_grid(value):
    return int(math.floor(value / 24 + 0.5)) * 24


def build_daraz_500_layout(base_layout):
    """Build the 48-bin / 7,200-capacity Daraz-500 preset keeping valid base nodes, segments, and machines."""

    def find_access_nodes(layout):
        nodes = layout.get("nodes", [])
        found = {}
        for aisle_id in _DARAZ_AISLES:
            match = next(
                (n for n in nodes if n.get("kind") == "rack_access" and (n["id"] == f"MID_{aisle_id}" or n.get("label") == aisle_id)),
                None,
            ) or next((n for n in nodes if n["id"] == f"MID_{aisle_id}"), None)
            if not match:
                return None
            found[aisle_id] = match
        return found

    source = base_layout if find_access_nodes(base_layout) else DEMO["layout"]
    access_nodes = find_access_nodes(source)
    existing_bins = {b["id"]: b for b in base_layout.get("bins", [])}
    bins = []
    for idx, aisle_id in enumerate(_DARAZ_AISLES):
        zone_id = access_nodes[aisle_id].get("zoneId") or ("Z1" if idx < 2 else "Z2" if idx < 4 else "Z3")
        access = access_nodes[aisle_id]
        cx = _snap_grid(access["x"])
        for slot, dx, y, envelope in _DARAZ_SLOT_SPEC:
            bin_id = f"{aisle_id}-B0{slot}"
            existing = existing_bins.get(bin_id)
            if existing and existing.get("rackId"):
                bins.extend(dict(b) for b in base_layout["bins"] if b.get("rackId") == existing["rackId"])
                continue
            max_envelope = (
                max((envelope, existing["maxEnvelope"]), key=SIZES.index)
                if existing and existing.get("maxEnvelope") in SIZES
                else envelope
            )
            max_capacity = max(150, int(existing.get("maxCapacityUnits") or 0)) if existing else 150
            bins.append(
                {
                    "id": bin_id,
                    "zoneId": zone_id,
                    "aisleId": aisle_id,
                    "accessNodeId": access["id"],
                    "x": cx + dx,
                    "y": y,
                    "maxEnvelope": max_envelope,
                    "maxCapacityUnits": max_capacity,
                    "status": "OPEN",
                }
            )
    return {
        "id": "daraz-500-preset",
        "name": "Daraz 500-Package 6-Aisle / 3-Zone Warehouse",
        "width": 800,
        "height": 480,
        "zones": ["Z1", "Z2", "Z3"],
        "nodes": deepcopy(source["nodes"]),
        "segments": deepcopy(source["segments"]),
        "bins": bins,
        "machines": deepcopy(source["machines"]),
    }


def public_tasks_with_stops(db, task_rows):
    """Serialize single-stop and multi-stop batch tasks for API responses."""
    batch_ids = [row["id"] for row in task_rows if row.get("is_batch")]
    stops_by_task = defaultdict(list)
    if batch_ids:
        stop_rows = db.execute(
            "SELECT * FROM task_stops WHERE task_id = ANY(%s::text[]) ORDER BY task_id ASC, stop_index ASC",
            (batch_ids,),
        ).fetchall()
        for stop in stop_rows:
            stops_by_task[stop["task_id"]].append(stop)
    return [
        _public_batch_task(row, stops_by_task[row["id"]]) if row.get("is_batch") else public_task(row)
        for row in task_rows
    ]


def public_task_with_stops(db, row):
    """Serialize a single task row including its ordered stops when batched."""
    if not row.get("is_batch"):
        return public_task(row)
    stop_rows = db.execute(
        "SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC",
        (row["id"],),
    ).fetchall()
    return _public_batch_task(row, stop_rows)


def _sku_names_map(db):
    return {r["id"]: r["item"].get("name") for r in db.execute("SELECT id, item FROM skus")}


def _public_manifest(row):
    out = {
        "id": row["id"],
        "label": row["label"],
        "status": row["status"],
        "cartCapacity": row["cart_capacity"],
        "createdAt": row["created_at"],
    }
    if row.get("closed_at") is not None:
        out["closedAt"] = row["closed_at"]
    return out


def _public_cart_item(row, sku_name=None):
    out = {
        "id": str(row["id"]),
        "skuId": row["sku_id"],
        "targetBinId": row["target_bin_id"],
        "quantity": row["quantity"],
        "scannedAt": row["scanned_at"],
    }
    if sku_name is not None:
        out["skuName"] = sku_name
    return out


def _public_cart(row, item_rows, sku_names=None):
    sku_names = sku_names or {}
    items = [_public_cart_item(item, sku_names.get(item["sku_id"])) for item in item_rows]
    out = {
        "id": row["id"],
        "manifestId": row["manifest_id"],
        "zoneId": row["zone_id"],
        "cartNumber": row["cart_number"],
        "status": row["status"],
        "totalUnits": sum(item["quantity"] for item in items),
        "items": items,
    }
    if row.get("task_id") is not None:
        out["taskId"] = row["task_id"]
    return out


def _serialize_carts(db, cart_rows, sku_names=None):
    if not cart_rows:
        return []
    sku_names = _sku_names_map(db) if sku_names is None else sku_names
    cart_ids = [c["id"] for c in cart_rows]
    items_by_cart = defaultdict(list)
    for item in db.execute(
        "SELECT * FROM sort_cart_items WHERE cart_id = ANY(%s::text[]) ORDER BY scanned_at ASC, id ASC",
        (cart_ids,),
    ):
        items_by_cart[item["cart_id"]].append(item)
    return [_public_cart(cart, items_by_cart[cart["id"]], sku_names) for cart in cart_rows]


def _emit_cart_updated(db, cart_row, total_units):
    payload = {
        "cartId": cart_row["id"],
        "manifestId": cart_row["manifest_id"],
        "zoneId": cart_row["zone_id"],
        "cartNumber": cart_row["cart_number"],
        "status": cart_row["status"],
        "totalUnits": total_units,
    }
    if cart_row.get("task_id") is not None:
        payload["taskId"] = cart_row["task_id"]
    notify_event(db, "cart_updated", payload)


def zone_pressure(db, layout, tasks):
    zones_by_bin = {bin_["id"]: bin_["zoneId"] for bin_ in layout["bins"]}
    zone_load = Counter()
    for t in tasks:
        bin_id = t.get("from_bin_id") or t.get("to_bin_id")
        if bin_id:
            zone = zones_by_bin.get(bin_id)
            if zone:
                zone_load[zone] += 1
    seen_task_zones = set()
    for row in db.execute(
        "SELECT DISTINCT ts.task_id, ts.bin_id "
        "FROM task_stops ts "
        "JOIN tasks t ON t.id = ts.task_id "
        "WHERE ts.status = 'PENDING' AND t.status NOT IN ('completed', 'cancelled')"
    ):
        zone = zones_by_bin.get(row["bin_id"])
        if zone and (row["task_id"], zone) not in seen_task_zones:
            seen_task_zones.add((row["task_id"], zone))
            zone_load[zone] += 1
    for row in db.execute(
        "SELECT sc.zone_id, sc.status, COUNT(DISTINCT sc.id) AS cnt "
        "FROM sort_carts sc "
        "JOIN sort_cart_items sci ON sci.cart_id = sc.id "
        "WHERE sc.status IN ('FILLING', 'READY') "
        "GROUP BY sc.zone_id, sc.status"
    ):
        weight = 1.0 if row["status"] == "READY" else 0.25
        zone_load[row["zone_id"]] += weight * int(row["cnt"] or 0)
    divisor = max([1.0, *zone_load.values()])
    return {zone: zone_load[zone] / divisor for zone in layout["zones"] if zone_load[zone] > 0}


def _open_next_filling_cart(db, manifest_id, zone_id):
    max_num = db.execute(
        "SELECT COALESCE(MAX(cart_number), 0) AS max_num FROM sort_carts WHERE manifest_id = %s AND zone_id = %s",
        (manifest_id, zone_id),
    ).fetchone()["max_num"]
    return db.execute(
        "INSERT INTO sort_carts (id, manifest_id, zone_id, cart_number, status) "
        "VALUES (%s, %s, %s, %s, %s) RETURNING *",
        (f"CRT-{uuid4()}", manifest_id, zone_id, max_num + 1, "FILLING"),
    ).fetchone()


def set_worker_availability(db, state, worker_id, available):
    row = required(
        db.execute(
            "UPDATE app_users SET available=%s WHERE id=%s AND role='worker' RETURNING id, username, available",
            (available, worker_id),
        ).fetchone(),
        "Worker was not found.",
    )
    notify_event(
        db,
        "worker_updated",
        {"id": str(row["id"]), "workerId": str(row["id"]), "username": row["username"], "available": row["available"]},
    )
    dispatched = try_dispatch_queued_work(db, state) if available else []
    return {"id": row["id"], "username": row["username"], "available": row["available"], "dispatchedTasks": dispatched}


def open_manifest(db, state, label, cart_capacity, actor_id):
    existing = db.execute("SELECT * FROM intake_manifests WHERE status = 'OPEN' ORDER BY created_at DESC LIMIT 1").fetchone()
    if existing:
        conflict("MANIFEST_ALREADY_OPEN", "An intake manifest is already open. Close it before opening another.")
    manifest = db.execute(
        "INSERT INTO intake_manifests (id, label, status, cart_capacity, created_by) "
        "VALUES (%s, %s, %s, %s, %s) RETURNING *",
        (f"MAN-{uuid4()}", label, "OPEN", cart_capacity, actor_id),
    ).fetchone()
    carts = [_open_next_filling_cart(db, manifest["id"], zone_id) for zone_id in state["layout"]["zones"]]
    notify_event(
        db,
        "manifest_opened",
        {"manifestId": manifest["id"], "label": manifest["label"], "cartCapacity": manifest["cart_capacity"], "status": "OPEN"},
    )
    return {"manifest": _public_manifest(manifest), "carts": [_public_cart(cart, []) for cart in carts]}


def get_active_manifest(db):
    manifest = db.execute("SELECT * FROM intake_manifests WHERE status = 'OPEN' ORDER BY created_at DESC LIMIT 1").fetchone()
    if not manifest:
        return {"manifest": None, "carts": []}
    carts = db.execute(
        "SELECT * FROM sort_carts WHERE manifest_id = %s ORDER BY zone_id ASC, cart_number ASC, id ASC",
        (manifest["id"],),
    ).fetchall()
    return {"manifest": _public_manifest(manifest), "carts": _serialize_carts(db, carts)}


def scan_conveyor_item(db, state, manifest_id, barcode, quantity, calendar, sample=False, product_tags=None):
    manifest = required(
        db.execute("SELECT * FROM intake_manifests WHERE id = %s", (manifest_id,)).fetchone(),
        "Intake manifest was not found.",
    )
    if manifest["status"] != "OPEN":
        conflict("MANIFEST_CLOSED", "This intake manifest is already closed.")

    if quantity > manifest["cart_capacity"]:
        conflict("LOAD_CAPACITY_EXCEEDED", "Scan quantity exceeds the cart capacity. Split it into smaller loads.",
                 {"capacity": manifest["cart_capacity"], "requested": quantity, "trace": trace([], ["LOAD_CAPACITY"], "Split this scan into bounded loads.")})

    sku_row = db.execute("SELECT item FROM skus WHERE barcode = %s", (barcode,)).fetchone()
    if sku_row is None:
        raise Error(404, "SKU_NOT_FOUND", f"No SKU matches barcode {barcode}.", {"barcode": barcode})
    sku = sku_row["item"]

    from .product_tags import cached_product_tags, with_product_tags
    enriched = with_product_tags(sku, product_tags)
    if enriched != sku:
        db.execute("UPDATE skus SET item=%s WHERE id=%s", (Jsonb(enriched), sku["id"]))
        sku = enriched
    applied_tags = cached_product_tags(sku)

    _, used, _, tasks = stock(db)
    pending_inbound = pending_inbound_by_bin(db)
    pressure = zone_pressure(db, state["layout"], tasks)
    day = datetime.now(ZoneInfo("Asia/Colombo")).date()
    events = [*calendar(day), *(r["event"] for r in db.execute("SELECT event FROM demand_events"))]
    weight_row = db.execute("SELECT weights FROM placement_weights WHERE sku_id = %s", (sku["id"],)).fetchone()
    sku_weights = weight_row["weights"] if weight_row else {}

    ranking = recommend_storage(
        state,
        sku,
        used,
        pressure,
        sku_weights,
        {"skuId": sku["id"], "quantity": quantity},
        events, day, catalogue=[r['item'] for r in db.execute('SELECT id,item FROM skus')],
        reserved=pending_inbound,
    )
    tag_result = None
    if applied_tags is not None:
        adjusted_demand = demand_for(sku, events, day)
        tag_result = {"tags": applied_tags["tags"], "source": "llm",
                      "baseDemand": sku["expectedDemand"], "adjustedDemand": adjusted_demand}
        reason = (f" AI event tags: {', '.join(applied_tags['tags']) or 'none'} considered before placement. "
                  f"Demand {sku['expectedDemand']:.3f} -> {adjusted_demand:.3f} using matching upcoming events.")
        for candidate in ranking["ranked"]:
            candidate["trace"]["reason"] += reason
    if not ranking["ranked"]:
        reasons = sorted({rule for item in ranking["rejected"] for rule in item["trace"]["ruleChecksFailed"]})
        conflict(
            "NO_ELIGIBLE_BIN",
            "No eligible open bin can hold this scan quantity.",
            {"rejected": ranking["rejected"], "reasons": reasons},
        )

    if sample:
        carts = db.execute(
            "SELECT * FROM sort_carts WHERE manifest_id = %s ORDER BY zone_id ASC, cart_number ASC, id ASC",
            (manifest_id,),
        ).fetchall()
        totals = Counter()
        for cart in _serialize_carts(db, carts):
            totals[cart["zoneId"]] += cart["totalUnits"]
        zone = min({row["zoneId"] for row in ranking["ranked"]}, key=lambda z: (totals[z], z))
        ranking["ranked"] = [row for row in ranking["ranked"] if row["zoneId"] == zone]
        for row in ranking["ranked"]:
            row["trace"]["reason"] = f"Sample package spread to eligible Lane {zone}. " + row["trace"]["reason"]
    chosen = ranking["ranked"][0]
    target_bin_id, zone_id = chosen["binId"], chosen["zoneId"]
    cart = db.execute(
        "SELECT * FROM sort_carts WHERE manifest_id = %s AND zone_id = %s AND status = 'FILLING'",
        (manifest_id, zone_id),
    ).fetchone()
    if cart is None:
        cart = _open_next_filling_cart(db, manifest_id, zone_id)

    existing = db.execute("SELECT * FROM sort_cart_items WHERE cart_id = %s ORDER BY id ASC", (cart["id"],)).fetchall()
    incompatible = any(sku_for(db, item["sku_id"]).get("handlingUnit") != sku.get("handlingUnit") for item in existing)
    if incompatible or sum(item["quantity"] for item in existing) + quantity > manifest["cart_capacity"]:
        db.execute("UPDATE sort_carts SET status = 'READY', dispatched_at = now() WHERE id = %s RETURNING *", (cart["id"],))
        cart = _open_next_filling_cart(db, manifest_id, zone_id)
        try_dispatch_queued_work(db, state)

    item_row = db.execute(
        "INSERT INTO sort_cart_items (cart_id, sku_id, target_bin_id, quantity, trace) "
        "VALUES (%s, %s, %s, %s, %s) RETURNING *",
        (cart["id"], sku["id"], target_bin_id, quantity, Jsonb(chosen["trace"])),
    ).fetchone()
    cart_items = db.execute(
        "SELECT * FROM sort_cart_items WHERE cart_id = %s ORDER BY scanned_at ASC, id ASC",
        (cart["id"],),
    ).fetchall()
    sku_names = _sku_names_map(db)
    total_units = sum(item["quantity"] for item in cart_items)
    directive_item = _public_cart_item(item_row, sku.get("name"))
    ranked_top3 = ranking["ranked"][:3]

    if release_staged_group(db, state, cart, require_full=True):
        next_cart = _open_next_filling_cart(db, manifest_id, zone_id)
        try_dispatch_queued_work(db, state)
        rolled_cart = db.execute("SELECT * FROM sort_carts WHERE id = %s", (cart["id"],)).fetchone()
        if rolled_cart["status"] == "READY":
            _emit_cart_updated(db, rolled_cart, total_units)
        _emit_cart_updated(db, next_cart, 0)
        return {
            "item": directive_item,
            "targetBinId": target_bin_id,
            "zoneId": zone_id,
            "cart": _public_cart(next_cart, [], sku_names),
            "rolledOverCart": _public_cart(rolled_cart, cart_items, sku_names),
            "rankedTop3": ranked_top3,
            "productEventTags": tag_result,
        }

    _emit_cart_updated(db, cart, total_units)
    return {
        "item": directive_item,
        "targetBinId": target_bin_id,
        "zoneId": zone_id,
        "cart": _public_cart(cart, cart_items, sku_names),
        "rankedTop3": ranked_top3,
        "productEventTags": tag_result,
    }


def release_staged_group(db, state, cart, require_full=False):
    candidates = db.execute("SELECT * FROM sort_carts WHERE manifest_id = %s ORDER BY zone_id ASC, cart_number ASC, id ASC", (cart["manifest_id"],)).fetchall()
    candidates = [cart] + [c for c in candidates if c["id"] != cart["id"] and c["status"] == "FILLING"]
    groups = ready_trip_groups(db, state, candidates)
    group = next((g for g in groups if any(c["id"] == cart["id"] for c in g["carts"])), None)
    if not group or (require_full and group["units"] != group["capacity"]):
        return False
    for member in group["carts"]:
        db.execute("UPDATE sort_carts SET status = 'READY', dispatched_at = now() WHERE id = %s RETURNING *", (member["id"],))
        _emit_cart_updated(db, member | {"status": "READY"}, sum(i["quantity"] for i in group["items"] if i["cart_id"] == member["id"]))
    return True


def queued_work(db, state):
    carts = db.execute("SELECT * FROM sort_carts WHERE status = 'READY' AND task_id IS NULL ORDER BY created_at ASC, cart_number ASC, id ASC").fetchall()
    bins = {b["id"]: b for b in state["layout"]["bins"]}
    result = [{"id": g["carts"][0]["id"], "kind": "Putaway", "units": g["units"],
               "stopCount": len({i["target_bin_id"] for i in g["items"]}),
               "cartCount": len(g["carts"]), "zones": sorted({bins[i["target_bin_id"]]["zoneId"] for i in g["items"]}),
               "capacity": g["capacity"]} for g in ready_trip_groups(db, state, carts)] if carts else []
    for order in db.execute("SELECT * FROM customer_orders WHERE status = 'PENDING' ORDER BY created_at ASC, id ASC").fetchall():
        lines = db.execute("SELECT sku_id, quantity FROM customer_order_lines WHERE order_id = %s ORDER BY id ASC", (order["id"],)).fetchall()
        result.append({"id": order["id"], "kind": "Pick", "units": sum(line["quantity"] for line in lines),
                       "stopCount": None, "lineCount": len(lines), "zones": [], "orderRef": order["order_ref"]})
    return result


def dispatch_cart(db, state, cart_id):
    cart = required(db.execute("SELECT * FROM sort_carts WHERE id = %s", (cart_id,)).fetchone(), "Sort cart was not found.")
    if cart["status"] != "FILLING":
        conflict("INVALID_CART_STATE", f"Cart is already {cart['status']}.")
    cart_items = db.execute(
        "SELECT * FROM sort_cart_items WHERE cart_id = %s ORDER BY scanned_at ASC, id ASC",
        (cart_id,),
    ).fetchall()
    if not cart_items:
        conflict("EMPTY_CART", "Cannot dispatch an empty staging cart.")

    manifest = required(
        db.execute("SELECT * FROM intake_manifests WHERE id = %s", (cart["manifest_id"],)).fetchone(),
        "Intake manifest was not found.",
    )
    if not release_staged_group(db, state, cart):
        conflict("INELIGIBLE_LOAD", "The staged load exceeds capacity or has no eligible open route.")
    next_cart = _open_next_filling_cart(db, cart["manifest_id"], cart["zone_id"]) if manifest["status"] == "OPEN" else None
    dispatched = try_dispatch_queued_work(db, state)
    updated_cart = db.execute("SELECT * FROM sort_carts WHERE id = %s", (cart_id,)).fetchone()
    sku_names = _sku_names_map(db)
    total_units = sum(item["quantity"] for item in cart_items)
    if updated_cart["status"] == "READY":
        _emit_cart_updated(db, updated_cart, total_units)
    if next_cart is not None:
        _emit_cart_updated(db, next_cart, 0)
    result = {"cart": _public_cart(updated_cart, cart_items, sku_names), "dispatchedTasks": dispatched}
    if next_cart is not None:
        result["nextCart"] = _public_cart(next_cart, [], sku_names)
    return result


def close_manifest(db, state, manifest_id):
    manifest = required(
        db.execute("SELECT * FROM intake_manifests WHERE id = %s", (manifest_id,)).fetchone(),
        "Intake manifest was not found.",
    )
    if manifest["status"] == "CLOSED":
        carts = db.execute(
            "SELECT * FROM sort_carts WHERE manifest_id = %s ORDER BY zone_id ASC, cart_number ASC, id ASC",
            (manifest_id,),
        ).fetchall()
        return {"manifest": _public_manifest(manifest), "carts": _serialize_carts(db, carts), "dispatchedTasks": []}

    db.execute(
        "DELETE FROM sort_carts WHERE manifest_id = %s AND status = 'FILLING' "
        "AND NOT EXISTS (SELECT 1 FROM sort_cart_items sci WHERE sci.cart_id = sort_carts.id)",
        (manifest_id,),
    )
    rolled = db.execute(
        "UPDATE sort_carts SET status = 'READY', dispatched_at = now() "
        "WHERE manifest_id = %s AND status = 'FILLING' RETURNING *",
        (manifest_id,),
    ).fetchall()
    closed_manifest = db.execute(
        "UPDATE intake_manifests SET status = 'CLOSED', closed_at = now() WHERE id = %s RETURNING *",
        (manifest_id,),
    ).fetchone()
    dispatched = try_dispatch_queued_work(db, state)
    dispatched_cart_ids = {t["cartId"] for t in dispatched if t.get("cartId")}
    all_carts = db.execute(
        "SELECT * FROM sort_carts WHERE manifest_id = %s ORDER BY zone_id ASC, cart_number ASC, id ASC",
        (manifest_id,),
    ).fetchall()
    serialized_carts = _serialize_carts(db, all_carts)
    totals_by_id = {c["id"]: c["totalUnits"] for c in serialized_carts}
    for cart in rolled:
        if cart["id"] not in dispatched_cart_ids:
            _emit_cart_updated(db, cart, totals_by_id.get(cart["id"], 0))
    notify_event(db, "manifest_closed", {"manifestId": manifest_id, "status": "CLOSED"})
    return {"manifest": _public_manifest(closed_manifest), "carts": serialized_carts, "dispatchedTasks": dispatched}


def _public_order(row, line_rows, task_row=None):
    out = {
        "id": row["id"],
        "orderRef": row["order_ref"],
        "status": row["status"],
        "lines": [{"skuId": line["sku_id"], "quantity": line["quantity"]} for line in line_rows],
        "createdAt": row["created_at"],
    }
    if task_row is not None:
        out["taskId"] = task_row["id"]
        out["assignedTo"] = str(task_row["assigned_to"])
    elif row.get("requested_worker_id") is not None:
        out["assignedTo"] = str(row["requested_worker_id"])
    return out


def create_customer_order(db, state, data, actor_id):
    sku_demand = Counter()
    for line in data["lines"]:
        sku_for(db, line["skuId"])
        sku_demand[line["skuId"]] += line["quantity"]

    assigned_to = data.get("assignedTo")
    worker_row = None
    if assigned_to is not None:
        worker_row = db.execute(
            "SELECT id, username, available FROM app_users WHERE id = %s AND role = 'worker'",
            (assigned_to,),
        ).fetchone()
        if not worker_row or not worker_row["available"]:
            conflict("WORKER_UNAVAILABLE", "The selected worker is unavailable.")

    layout = state["layout"]
    actual, _, outbound, _ = stock(db)
    dispatch_node = station(layout, "dispatch")
    dispatch_distances, _ = shortest(layout, dispatch_node)
    candidate_bins = sorted(
        (b for b in layout["bins"] if b["status"] == "OPEN" and b["accessNodeId"] in dispatch_distances),
        key=lambda b: (dispatch_distances[b["accessNodeId"]] + handling_seconds(b), b.get("rackId", b["id"]), b.get("shelfNumber", 0), b["id"]),
    )

    pending_demand = Counter()
    for row in db.execute(
        "SELECT col.sku_id, col.quantity "
        "FROM customer_order_lines col "
        "JOIN customer_orders co ON co.id = col.order_id "
        "WHERE co.status = 'PENDING'"
    ):
        pending_demand[row["sku_id"]] += row["quantity"]

    for sku_id, requested_qty in sorted(sku_demand.items()):
        open_available = sum(
            max(0, actual.get((sku_id, b["id"]), 0) - outbound.get((sku_id, b["id"]), 0))
            for b in candidate_bins
        )
        net_available = open_available - pending_demand[sku_id]
        if net_available < requested_qty:
            conflict(
                "INSUFFICIENT_STOCK",
                f"Insufficient unreserved open-aisle stock for {sku_id}.",
                trace(
                    [],
                    ["STOCK_AVAILABLE"],
                    f"Net open-aisle stock after pending orders is {max(0, net_available)} for {sku_id}, requested {requested_qty}.",
                ),
            )

    if worker_row is not None:
        merged_lines = [{"sku_id": sku_id, "quantity": qty} for sku_id, qty in sorted(sku_demand.items())]
        allocations, _ = allocate_order_stops(candidate_bins, merged_lines, actual, outbound)
        route = route_batch_stops(db,state, dispatch_node, sorted({bid for bid, _ in allocations.keys()}))

    order_id = f"ORD-{uuid4()}"
    order_ref = data.get("orderRef") or f"ORD-{order_id[4:12].upper()}"
    initial_status = "DISPATCHED" if worker_row is not None else "PENDING"
    order_row = db.execute(
        "INSERT INTO customer_orders (id, order_ref, status, requested_worker_id, created_by) "
        "VALUES (%s, %s, %s, %s, %s) RETURNING *",
        (order_id, order_ref, initial_status, worker_row["id"] if worker_row else None, actor_id),
    ).fetchone()
    line_rows = [
        db.execute(
            "INSERT INTO customer_order_lines (order_id, sku_id, quantity) VALUES (%s, %s, %s) RETURNING *",
            (order_id, line["skuId"], line["quantity"]),
        ).fetchone()
        for line in data["lines"]
    ]

    if worker_row is not None:
        task_row, stop_rows = _create_batch_task(
            db,
            kind="pick",
            assigned_to=worker_row["id"],
            route=route,
            merged_stops=allocations,
            origin_node=dispatch_node,
            order_id=order_id,
            order_ref=order_ref,
            note=f"Assigned order {order_ref}",
        )
        notify_event(
            db,
            "task_assigned",
            {
                "taskId": task_row["id"],
                "kind": "pick",
                "status": task_row["status"],
                "assignedTo": str(worker_row["id"]),
                "isBatch": True,
                "orderId": order_id,
                "orderRef": order_ref,
                "stopCount": len(stop_rows),
            },
        )
        notify_event(
            db,
            "order_updated",
            {"orderId": order_id, "orderRef": order_ref, "status": "DISPATCHED", "taskId": task_row["id"]},
        )
        return {**_public_order(order_row, line_rows, task_row), "task": _public_batch_task(task_row, stop_rows)}

    dispatched = try_dispatch_queued_work(db, state)
    updated_order = db.execute("SELECT * FROM customer_orders WHERE id = %s", (order_id,)).fetchone()
    task_payload = next((t for t in dispatched if t.get("orderId") == order_id), None)
    if updated_order["status"] == "PENDING":
        notify_event(db, "order_updated", {"orderId": order_id, "orderRef": order_ref, "status": "PENDING"})
    result = _public_order(updated_order, line_rows)
    if task_payload is not None:
        result["taskId"] = task_payload["id"]
        result["assignedTo"] = str(task_payload["assignedTo"])
        result["task"] = task_payload
    return result


def list_customer_orders(db, limit=50, offset=0):
    orders = db.execute(
        "SELECT * FROM customer_orders ORDER BY created_at DESC, id DESC LIMIT %s OFFSET %s",
        (limit, offset),
    ).fetchall()
    if not orders:
        return []
    order_ids = [o["id"] for o in orders]
    lines_by_order = defaultdict(list)
    for line in db.execute(
        "SELECT * FROM customer_order_lines WHERE order_id = ANY(%s::text[]) ORDER BY id ASC",
        (order_ids,),
    ):
        lines_by_order[line["order_id"]].append(line)
    task_by_order = {}
    for task in db.execute(
        "SELECT * FROM tasks WHERE order_id = ANY(%s::text[]) ORDER BY created_at DESC, id DESC",
        (order_ids,),
    ):
        task_by_order.setdefault(task["order_id"], task)
    return [_public_order(order, lines_by_order[order["id"]], task_by_order.get(order["id"])) for order in orders]




def record_task_progress(db,state,task_id,body,user):
    """Persist location proof independently of stock confirmation, under the task lock."""
    task=get_task(db,task_id,user,True)
    if task['status']!='started':conflict('INVALID_TASK_STATE','Start the trip before reporting a checkpoint.')
    route=deepcopy(task['route']);version=progress_version(route)
    if body['routeVersion']!=version:conflict('STALE_ROUTE','Refresh the route before reporting progress.')
    old=route.get('progress',{})
    if body['sequence']<=old.get('sequence',0):return public_task_with_stops(db,task)
    node=body.get('checkpointId');stop_id=body.get('stopId')
    if body['kind']=='arrive_rack':
        stops=db.execute('SELECT * FROM task_stops WHERE task_id = %s ORDER BY stop_index ASC',(task_id,)).fetchall()
        pending=next((x for x in stops if x['status']=='PENDING'),None)
        if not pending or pending['id']!=stop_id:conflict('INVALID_CHECKPOINT','Confirm arrival at the next assigned rack.')
        node=bin_for(state['layout'],pending['bin_id'])['accessNodeId']
    else:conflict('CHECKPOINT_UNAVAILABLE','Marked exit confirmation is pending resource-map verification.')
    route['progress']={'kind':body['kind'],'checkpointId':node,'stopId':stop_id,'sequence':body['sequence'],'receivedAt':datetime.now(timezone.utc).isoformat()}
    updated=db.execute('UPDATE tasks SET route=%s,current_node_id=%s WHERE id=%s RETURNING *',(Jsonb(route),node,task_id)).fetchone()
    event(db,task_id,body['kind'],user['id'],f'Checkpoint {node}')
    notify_event(db,'task_updated',{'taskId':task_id,'currentNodeId':node,'status':task['status']})
    return public_task_with_stops(db,updated)


def route_batch_stops(db,state,origin,bin_ids,avoid=None,return_node=None):
    result=spatial_batch_stops(state,origin,bin_ids,avoid,return_node)
    from .traffic_repository import coordinate_batch
    return coordinate_batch(db,state,result)


def progress_version(route):
    import hashlib
    return int(hashlib.sha256(json.dumps([route.get('revision',0),route.get('pathNodeIds',[]),route.get('orderedBinIds',[])],sort_keys=True).encode()).hexdigest()[:12],16)
