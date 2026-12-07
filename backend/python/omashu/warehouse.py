from collections import Counter
from datetime import datetime, timezone
from uuid import uuid4

from psycopg.types.json import Jsonb

from .db import conflict, required
from .engine import bin_for, fit, route_plan, shortest, slot_checks, station, trace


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
    return actual, used, outbound, pending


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

