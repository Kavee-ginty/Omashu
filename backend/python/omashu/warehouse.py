from collections import Counter
from datetime import datetime, timezone
import json
from uuid import uuid4

from psycopg.types.json import Jsonb

from .db import Error, conflict, required
from .engine import bin_for, fit, route_batch_stops, route_plan, shortest, slot_checks, station, trace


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


def pending_inbound_by_bin(db):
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
        "GROUP BY ts.bin_id"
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


def movement(db, plan, kind, actor, task_id=None, reason=None):
    db.execute("INSERT INTO stock_movements (task_id,sku_id,kind,from_bin_id,to_bin_id,quantity,actor_id,reason) "
               "VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
               (task_id, plan["skuId"], kind, plan.get("fromBinId"), plan.get("toBinId"), plan["quantity"], actor, reason))


def public_task(row):
    return {"id": row["id"], "kind": row["kind"], "skuId": row["sku_id"], "quantity": row["quantity"],
            "assignedTo": row["assigned_to"], "orderRef": row["order_ref"], "status": row["status"],
            "route": row["route"], "createdAt": row["created_at"], "completedAt": row["completed_at"],
            **{key: row[col] for key, col in (("fromBinId", "from_bin_id"), ("toBinId", "to_bin_id")) if row[col]}}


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


def act(db, state, id_, body, user):
    row = get_task(db, id_, user, True)
    action = body["action"]
    now = datetime.now(timezone.utc)
    route, approval = row["route"], None
    if action == "report_blocked":
        if row["status"] in ("completed", "cancelled"):
            conflict("INVALID_TASK_STATE", "Closed tasks cannot report an exception.")
        layout = state["layout"]
        origin = body.get("fromNodeId", route["fromNodeId"])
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
        if action in ("start", "resume"):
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
    return {"task": public_task(updated), **({"approval": public_approval(approval)} if approval else {})}


def complete(db, state, id_, user):
    row = get_task(db, id_, user, True)
    plan = public_task(row)
    if row["status"] == "completed":
        return plan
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
    return public_task(db.execute("UPDATE tasks SET status='completed',completed_at=now(),completed_zone=%s "
                                  "WHERE id=%s RETURNING *", (zone, id_)).fetchone())


def cancel(db, id_, user):
    task = get_task(db, id_)
    if task["status"] == "cancelled":
        return public_task(task)
    if task["status"] == "completed":
        conflict("INVALID_TASK_STATE", "Completed tasks cannot be cancelled.")
    db.execute("UPDATE approvals SET status='dismissed',reviewed_at=now(),reviewed_by=%s "
               "WHERE task_id=%s AND status='pending'", (user, id_))
    event(db, id_, "cancel", user)
    return public_task(db.execute("UPDATE tasks SET status='cancelled',started_at=NULL,wait_started_at=NULL "
                                  "WHERE id=%s RETURNING *", (id_,)).fetchone())


def request_move(db, state, plan):
    validate_plan(db, state, plan)
    return public_approval(db.execute("INSERT INTO approvals (id,kind,payload) VALUES (%s,'stock_move',%s) RETURNING *",
                                      (str(uuid4()), Jsonb(plan))).fetchone())


def review(db, state, id_, decision, user):
    row = required(db.execute("SELECT * FROM approvals WHERE id=%s", (id_,)).fetchone(), "Approval was not found.")
    status = "approved" if decision == "approve" else "dismissed"
    if row["status"] == status:
        return public_approval(row)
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
            route = route_plan(state, public_task(task), row["payload"].get("fromNodeId"), row["payload"].get("blockedAisleId"))
            db.execute("UPDATE tasks SET status='assigned',route=%s WHERE id=%s", (Jsonb(route), task_id))
            event(db, task_id, "approve_reroute", user)
    return public_approval(db.execute("UPDATE approvals SET status=%s,task_id=%s,reviewed_by=%s,reviewed_at=now() "
                                      "WHERE id=%s RETURNING *", (status, task_id, user, id_)).fetchone())


def _sort_timestamp(value):
    dt = datetime.fromisoformat(value) if isinstance(value, str) else value
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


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


def _public_batch_task(row, stop_rows):
    return {
        **public_task(row),
        "isBatch": bool(row.get("is_batch", True)),
        "orderId": row.get("order_id"),
        "cartId": row.get("cart_id"),
        "currentNodeId": row.get("current_node_id"),
        "stops": [_public_stop(stop) for stop in stop_rows],
    }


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
            key=lambda b: (dispatch_distances[b["accessNodeId"]], b["id"]),
        )

    assigned_tasks = []
    for entry in queue:
        if not free_workers:
            break

        if entry["kind"] == "cart":
            cart = entry["row"]
            cart_items = db.execute(
                "SELECT * FROM sort_cart_items WHERE cart_id = %s ORDER BY id ASC",
                (cart["id"],),
            ).fetchall()
            if not cart_items:
                continue
            merged = Counter()
            for item in cart_items:
                merged[(item["target_bin_id"], item["sku_id"])] += item["quantity"]
            try:
                route = route_batch_stops(state, receiving_node, sorted({bid for bid, _ in merged.keys()}))
            except Error:
                continue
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
            db.execute(
                "UPDATE sort_carts SET status = 'DISPATCHED', task_id = %s, dispatched_at = now() WHERE id = %s",
                (task_row["id"], cart["id"]),
            )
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
                route = route_batch_stops(state, dispatch_node, sorted({bid for bid, _ in allocations.keys()}))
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

