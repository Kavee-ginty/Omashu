import asyncio
from contextlib import asynccontextmanager
from datetime import datetime
import logging
import os
import re
import threading
import time
from typing import Annotated
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import psycopg
from psycopg import Error as PostgresError
from psycopg.types.json import Jsonb
from psycopg_pool import PoolTimeout

from . import models as m
from . import warehouse as w
from .auth import authenticate, ensure_demo_accounts, login, password_key, provision, token_hash
from .db import Error, build_pool, conflict, migrate, retry, state
from .engine import bin_for, demand_for, fit, learned_weights, recommend_storage, seasonal_events, shortest, station
from .product_tags import classify_product, suggest_product_tags

logger = logging.getLogger(__name__)
bearer = HTTPBearer(auto_error=False)
Key = Annotated[m.Key, Header(alias="Idempotency-Key")]
OptionalKey = Annotated[m.Key | None, Header(alias="Idempotency-Key")]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0, le=1_000_000)]


class EventBroadcaster:
    """Thread-safe fan-out from one dedicated Postgres LISTEN thread to SSE subscribers."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: dict[asyncio.Queue[str], asyncio.AbstractEventLoop] = {}
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    @property
    def subscriber_count(self) -> int:
        with self._lock:
            return len(self._subscribers)

    def subscribe(self) -> asyncio.Queue[str]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=256)
        with self._lock:
            self._subscribers[queue] = loop
        return queue

    def unsubscribe(self, queue: asyncio.Queue[str]) -> None:
        with self._lock:
            self._subscribers.pop(queue, None)

    @staticmethod
    def _enqueue(queue: asyncio.Queue[str], payload: str) -> None:
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            pass

    def publish(self, payload: str) -> None:
        with self._lock:
            targets = list(self._subscribers.items())
        for queue, loop in targets:
            if loop.is_closed():
                continue
            try:
                loop.call_soon_threadsafe(self._enqueue, queue, payload)
            except RuntimeError:
                pass

    def start_listener(self, dsn: str | None) -> None:
        if not dsn or (self._thread and self._thread.is_alive()):
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._listen_loop,
            args=(dsn,),
            name="omashu-pg-listen",
            daemon=True,
        )
        self._thread.start()

    def stop_listener(self, timeout: float = 3.0) -> None:
        self._stop.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=timeout)
        self._thread = None

    def _listen_loop(self, dsn: str) -> None:
        backoff = 1.0
        while not self._stop.is_set():
            try:
                with psycopg.connect(
                    dsn,
                    autocommit=True,
                    connect_timeout=5,
                    prepare_threshold=None,
                    keepalives=1,
                    keepalives_idle=30,
                    keepalives_interval=10,
                    keepalives_count=3,
                ) as conn:
                    conn.execute("LISTEN omashu_events")
                    backoff = 1.0
                    while not self._stop.is_set():
                        for notify in conn.notifies(timeout=0.5):
                            if self._stop.is_set():
                                break
                            self.publish(notify.payload)
            except Exception as exc:
                if self._stop.is_set():
                    break
                logger.warning("Postgres LISTEN omashu_events reconnecting in %.1fs: %s", backoff, type(exc).__name__)
                self._stop.wait(backoff)
                backoff = min(backoff * 2.0, 30.0)


def _aisle_states(layout: dict) -> dict[str, str]:
    states: dict[str, str] = {}
    for seg in layout.get("segments", []):
        aisle_id = seg.get("aisleId")
        if not aisle_id:
            continue
        if seg.get("status") == "CLOSED":
            states[aisle_id] = "CLOSED"
        elif aisle_id not in states:
            states[aisle_id] = "OPEN"
    return states


def save_layout(db, old, revision, layout):
    if old["revision"] != revision:
        conflict("STALE_LAYOUT", "The layout changed. Refresh before saving.", {"revision": old["revision"]})
    return db.execute("UPDATE warehouse_state SET layout=%s,revision=revision+1 "
                      "WHERE singleton RETURNING layout,revision", (Jsonb(layout),)).fetchone()


def validate_layout(db, layout):
    from .shelves import validate_shelves, allows_handling
    validate_shelves(layout, state(db)["layout"])
    for key in ("nodes", "segments", "bins", "machines"):
        if len({row["id"] for row in layout[key]}) != len(layout[key]):
            raise Error(400, "INVALID_LAYOUT", f"Duplicate IDs in {key}.")
    zones = set(layout["zones"])
    nodes = {n["id"] for n in layout["nodes"]}
    if len(zones) != len(layout["zones"]) or any(
        sum(n["kind"] == kind for n in layout["nodes"]) != 1 for kind in ("receiving", "dispatch")
    ):
        raise Error(400, "INVALID_LAYOUT", "Use unique zones and exactly one Receiving and Dispatch station.")
    if any(item.get("zoneId", next(iter(zones))) not in zones
           for key in ("nodes", "segments", "bins") for item in layout[key]):
        raise Error(400, "INVALID_LAYOUT", "A layout item references an unknown zone.")
    segments = {edge["id"]: edge for edge in layout["segments"]}
    if any(edge["from"] not in nodes or edge["to"] not in nodes or edge["from"] == edge["to"]
           for edge in segments.values()):
        raise Error(400, "INVALID_LAYOUT", "A segment references invalid graph nodes.")
    aisle_nodes = {(edge.get("aisleId"), edge[end]) for edge in segments.values() for end in ("from", "to")}
    bins = {b["id"]: b for b in layout["bins"]}
    if any((b["aisleId"], b["accessNodeId"]) not in aisle_nodes for b in bins.values()):
        raise Error(400, "INVALID_LAYOUT", "A bin must connect to its aisle.")
    for machine in layout["machines"]:
        ends = None
        for segment_id in machine["segmentIds"]:
            edge = segments.get(segment_id)
            if not edge:
                raise Error(400, "INVALID_LAYOUT", "Machine path references an unknown segment.")
            a, b = edge["from"], edge["to"]
            ends = {a, b} if ends is None else {end for start, end in ((a, b), (b, a)) if start in ends}
            if not ends:
                raise Error(400, "INVALID_LAYOUT", "Machine path is disconnected.")
    if station(layout, "dispatch") not in shortest(layout, station(layout, "receiving"))[0]:
        conflict("DISCONNECTED_LAYOUT", "Receiving must have an open route to Dispatch.")
    actual, used, _, tasks = w.stock(db)
    pending_inbound = w.pending_inbound_by_bin(db)
    skus = {row["id"]: row["item"] for row in db.execute("SELECT id,item FROM skus")}
    active = set(actual)
    active.update((t["sku_id"], t[field]) for t in tasks for field in ("from_bin_id", "to_bin_id") if t[field])
    for row in db.execute(
        "SELECT ts.sku_id, ts.bin_id, ts.quantity "
        "FROM task_stops ts "
        "JOIN tasks t ON t.id = ts.task_id "
        "WHERE ts.status = 'PENDING' AND t.status NOT IN ('completed', 'cancelled')"
    ):
        active.add((row["sku_id"], row["bin_id"]))
    for row in db.execute(
        "SELECT sci.sku_id, sci.target_bin_id AS bin_id, sci.quantity "
        "FROM sort_cart_items sci "
        "JOIN sort_carts sc ON sc.id = sci.cart_id "
        "WHERE sc.status IN ('FILLING', 'READY')"
    ):
        active.add((row["sku_id"], row["bin_id"]))
    for sku, id_ in active:
        if id_ not in bins or used[id_] + pending_inbound[id_] > bins[id_]["maxCapacityUnits"] or not fit(skus[sku], bins[id_]) or not allows_handling(skus[sku], bins[id_]):
            conflict("BIN_IN_USE", f"Layout changes would invalidate inventory or work at {id_}.")


def create_app(database_url=None, origins=None, calendar=seasonal_events, keepalive_seconds=15.0):
    broadcaster = EventBroadcaster()

    @asynccontextmanager
    async def lifespan(app):
        with build_pool(database_url) as pool:
            migrate(pool)
            with pool.connection() as db:
                ensure_demo_accounts(db)
            app.state.pool = pool
            dsn = database_url or os.environ.get("DATABASE_URL")
            broadcaster.start_listener(dsn)
            try:
                yield
            finally:
                broadcaster.stop_listener()

    app = FastAPI(title="Omashu Warehouse API", lifespan=lifespan)
    from .lab_api import register_lab
    register_lab(app)
    app.state.broadcaster = broadcaster
    app.add_middleware(CORSMiddleware, allow_origins=origins if origins is not None else [
        item.strip() for item in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
        if item.strip()
    ], allow_methods=["GET", "POST", "PUT", "PATCH"], allow_headers=["Authorization", "Content-Type", "Idempotency-Key"])

    @app.middleware("http")
    async def cache_control(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(Error)
    async def api_error(_, error):
        from fastapi.encoders import jsonable_encoder
        return JSONResponse(
            status_code=error.status, content=jsonable_encoder({"error": {
                "code": error.code, "message": str(error), "details": error.details,
            }})
        )

    @app.exception_handler(RequestValidationError)
    async def invalid_input(_, error):
        return JSONResponse(status_code=400, content={"error": {"code": "INVALID_INPUT",
            "message": "Check the request fields.", "details": [
                {"path": ".".join(map(str, item["loc"])), "message": item["msg"]} for item in error.errors()
            ]}})

    @app.exception_handler(PoolTimeout)
    @app.exception_handler(PostgresError)
    async def database_error(_, error):
        logger.error("Database operation failed: %s", type(error).__name__)
        return JSONResponse(status_code=503, content={"error": {
            "code": "DATABASE_UNAVAILABLE", "message": "The storage service could not complete the request.",
        }})

    def connection(request: Request):
        with request.app.state.pool.connection() as db:
            yield db

    DB = Annotated[object, Depends(connection, scope="function")]

    def user_identity(db: DB, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
        return authenticate(db, f"{credentials.scheme} {credentials.credentials}" if credentials else None)

    Identity = Annotated[tuple, Depends(user_identity)]

    def staff(identity: Identity):
        return identity[0]

    User = Annotated[dict, Depends(staff)]

    def supervisor(user: User):
        if user["role"] != "supervisor":
            raise Error(403, "FORBIDDEN", "Supervisor access is required.")
        return user

    Supervisor = Annotated[dict, Depends(supervisor)]

    def worker(user: User):
        if user["role"] != "worker":
            raise Error(404, "NOT_FOUND", "Task was not found.")
        return user

    Worker = Annotated[dict, Depends(worker)]

    def payload(model):
        return model.model_dump(mode="json", by_alias=True, exclude_none=True)

    def locked(db):
        return state(db, lock=True)

    @app.get("/health")
    def health(request: Request):
        try:
            with request.app.state.pool.connection(timeout=2) as db:
                if state(db):
                    return {"ok": True}
        except (PostgresError, PoolTimeout):
            pass
        return JSONResponse(status_code=503, content={"ok": False})

    @app.post("/api/auth/login")
    def sign_in(body: m.Login, request: Request):
        client = request.client.host if request.client else "unknown"
        window = int(time.time()) // 900
        with request.app.state.pool.connection() as throttle:
            hits = throttle.execute(
                "INSERT INTO omashu_login_limits (client_hash,window_id,attempts) VALUES (%s,%s,1) "
                "ON CONFLICT (client_hash,window_id) DO UPDATE SET attempts=omashu_login_limits.attempts+1 RETURNING attempts",
                (token_hash(client), window),
            ).fetchone()["attempts"]
            throttle.execute("DELETE FROM omashu_login_limits WHERE window_id<%s", (window - 1,))
        if hits > 15:
            raise Error(429, "RATE_LIMIT", "Too many sign-in attempts. Try again later.")
        with request.app.state.pool.connection() as db:
            return login(db, body)

    @app.get("/api/auth/me")
    def me(user: User):
        return user

    @app.post("/api/auth/logout", status_code=204)
    def logout(db: DB, identity: Identity):
        db.execute("DELETE FROM sessions WHERE token_hash=%s", (identity[1],))
        return Response(status_code=204)

    def maybe_retry(db, user, scope, key, data, operation):
        return retry(db, user, scope, key, data, operation) if key else operation()

    @app.post("/api/workers", status_code=201)
    def register_worker(body: m.WorkerRegistration, db: DB, user: Supervisor, key: Key):
        # A retry digest must not become a fast offline password verifier.
        # Use the existing slow password function with a request-scoped salt.
        salt = bytes.fromhex(token_hash(f"new-worker:{user['id']}:{key}"))[:16]
        fingerprint = {"username": body.username, "available": body.available,
                       "passwordProof": password_key(body.password, salt).hex()}
        old = locked(db)

        def create():
            worker = provision(db, body.username, body.password, "worker")
            return w.set_worker_availability(db, old, worker["id"], body.available)

        return retry(db, user, "new-worker", key, fingerprint, create)

    @app.get("/api/workers")
    def workers(db: DB, user: Supervisor, limit: Limit = 50, offset: Offset = 0):
        return db.execute(
            "SELECT id,username,available FROM app_users WHERE role='worker' ORDER BY username LIMIT %s OFFSET %s",
            (limit, offset),
        ).fetchall()

    @app.get("/api/workers/{worker_id}/availability")
    def own_availability(worker_id: UUID, db: DB, user: User):
        if user["role"] != "supervisor" and str(user["id"]) != str(worker_id):
            raise Error(403, "FORBIDDEN", "You can only view your own availability.")
        return w.required(db.execute(
            "SELECT id, username, available FROM app_users WHERE id = %s AND role = 'worker'",
            (worker_id,),
        ).fetchone(), "Worker was not found.")

    @app.patch("/api/workers/{worker_id}/availability")
    def worker_availability(worker_id: UUID, body: m.WorkerAvailability, db: DB, user: User):
        if user["role"] != "supervisor" and str(user["id"]) != str(worker_id):
            raise Error(403, "FORBIDDEN", "You can only change your own availability.")
        old = locked(db)
        return w.set_worker_availability(db, old, worker_id, body.available)

    @app.post("/api/products/event-tags")
    def product_event_tags(body: m.ProductTagRequest, user: Supervisor):
        return suggest_product_tags(body.name)

    @app.get("/api/skus")
    def skus(db: DB, user: User, barcode: m.Id | None = None, limit: Limit = 50, offset: Offset = 0):
        return [r["item"] for r in db.execute(
            "SELECT item FROM skus WHERE (%s::text IS NULL OR barcode=%s) ORDER BY id LIMIT %s OFFSET %s",
            (barcode, barcode, limit, offset))]

    @app.post("/api/skus", status_code=201)
    def add_sku(body: m.Sku, db: DB, user: Supervisor, key: Key):
        item = payload(body)
        locked(db)

        def write():
            rules = {"year_end": r"christmas|year.end", "festive": r"christmas|festival|vesak|eid|diwali|deepavali",
                     "school_term": r"school|uniform|stationery", "monsoon": r"rain|monsoon|waterproof"}
            demand = item["expectedDemand"]
            sku = {**item, "abcClass": "A" if demand >= .7 else "B" if demand >= .3 else "C",
                   "seasonTags": [tag for tag, pattern in rules.items() if re.search(pattern, item["name"], re.I)] or ["general"]}
            result = db.execute("INSERT INTO skus (id,item) VALUES (%s,%s) ON CONFLICT DO NOTHING",
                                (sku["id"], Jsonb(sku)))
            if not result.rowcount:
                conflict("SKU_EXISTS", "This SKU ID or barcode is already in use.")
            return sku

        return retry(db, user, "new-sku", key, item, write)

    @app.get("/api/stream")
    async def stream(request: Request, user: User):
        active_broadcaster = getattr(request.app.state, "broadcaster", broadcaster)

        async def event_stream():
            queue = active_broadcaster.subscribe()
            try:
                yield ": keepalive\n\n"
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        raw = await asyncio.wait_for(queue.get(), timeout=keepalive_seconds)
                    except asyncio.TimeoutError:
                        if await request.is_disconnected():
                            break
                        yield ": keepalive\n\n"
                        continue
                    lines = str(raw).splitlines() or [""]
                    yield "".join(f"data: {line}\n" for line in lines) + "\n"
            finally:
                active_broadcaster.unsubscribe(queue)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @app.get("/api/layout")
    def get_layout(db: DB, user: User):
        return state(db)

    @app.put("/api/layout")
    def put_layout(body: m.LayoutEdit, db: DB, user: Supervisor):
        old = locked(db)
        if body.revision != old["revision"]:
            conflict("STALE_LAYOUT", "Refresh the layout before saving.", {"revision": old["revision"]})
        layout = payload(body.layout)
        validate_layout(db, layout)
        before_aisles = _aisle_states(old["layout"])
        after_aisles = _aisle_states(layout)
        saved = save_layout(db, old, body.revision, layout)
        for aisle_id, new_status in sorted(after_aisles.items()):
            if before_aisles.get(aisle_id, "OPEN") != new_status:
                w.notify_event(
                    db,
                    "aisle_toggled",
                    {"aisleId": aisle_id, "status": new_status, "revision": saved["revision"]},
                )
        w.notify_event(db, "layout_updated", {"revision": saved["revision"], "layoutId": saved["layout"]["id"]})
        return saved

    @app.patch("/api/layout/aisles/{aisle_id}")
    def aisle(aisle_id: m.Id, body: m.AisleEdit, db: DB, user: Supervisor):
        old = locked(db)
        if body.revision != old["revision"]:
            conflict("STALE_LAYOUT", "Refresh the layout before saving.", {"revision": old["revision"]})
        edges = [e for e in old["layout"]["segments"] if e.get("aisleId") == aisle_id]
        if not edges:
            raise Error(404, "NOT_FOUND", "Aisle was not found.")
        if all(e["status"] == body.status for e in edges):
            return old
        for edge in edges:
            edge["status"] = body.status
        saved = save_layout(db, old, body.revision, old["layout"])
        w.notify_event(
            db,
            "aisle_toggled",
            {"aisleId": aisle_id, "status": body.status, "revision": saved["revision"]},
        )
        return saved

    @app.post("/api/layout/preset/daraz-500")
    def daraz_500_preset(db: DB, user: Supervisor):
        old = locked(db)
        layout = w.build_daraz_500_layout(old["layout"])
        validate_layout(db, layout)
        saved = save_layout(db, old, old["revision"], layout)
        w.notify_event(db, "layout_updated", {"revision": saved["revision"], "layoutId": saved["layout"]["id"]})
        return saved

    @app.post("/api/intake/manifests", status_code=201)
    def open_intake_manifest(body: m.ManifestCreate, db: DB, user: Supervisor, key: OptionalKey = None):
        old, data = locked(db), payload(body)
        return maybe_retry(
            db, user, "open-manifest", key, data,
            lambda: w.open_manifest(db, old, body.label, body.cartCapacity, user["id"]),
        )

    @app.get("/api/intake/manifests/active")
    def active_intake_manifest(db: DB, user: Supervisor):
        return w.get_active_manifest(db)

    @app.post("/api/intake/manifests/{manifest_id}/scan")
    def scan_conveyor(manifest_id: m.Id, body: m.ConveyorScan, db: DB, user: Supervisor, key: OptionalKey = None):
        # Network classification must finish before acquiring the shared warehouse lock.
        row = db.execute("SELECT item FROM skus WHERE barcode = %s", (body.barcode,)).fetchone()
        product_tags = classify_product(row["item"]) if row else None
        old, data = locked(db), payload(body)
        return maybe_retry(
            db, user, f"conveyor-scan:{manifest_id}", key, data,
            lambda: w.scan_conveyor_item(db, old, manifest_id, body.barcode, body.quantity, calendar,
                                        sample=body.sample, product_tags=product_tags),
        )

    @app.post("/api/intake/carts/{cart_id}/dispatch")
    def manual_cart_dispatch(cart_id: m.Id, db: DB, user: Supervisor, key: OptionalKey = None):
        old = locked(db)
        return maybe_retry(db, user, f"dispatch-cart:{cart_id}", key, {"cartId": cart_id}, lambda: w.dispatch_cart(db, old, cart_id))

    @app.post("/api/intake/manifests/{manifest_id}/close")
    def close_intake_manifest(manifest_id: m.Id, db: DB, user: Supervisor, key: OptionalKey = None):
        old = locked(db)
        return maybe_retry(db, user, f"close-manifest:{manifest_id}", key, {"manifestId": manifest_id}, lambda: w.close_manifest(db, old, manifest_id))

    @app.post("/api/orders", status_code=201)
    def create_order(body: m.OrderCreate, db: DB, user: Supervisor, key: OptionalKey = None):
        old, data = locked(db), payload(body)
        return maybe_retry(db, user, "create-order", key, data, lambda: w.create_customer_order(db, old, data, user["id"]))

    @app.get("/api/orders")
    def list_orders(db: DB, user: Supervisor, limit: Limit = 50, offset: Offset = 0):
        return w.list_customer_orders(db, limit, offset)

    @app.get("/api/inventory")
    def inventory(db: DB, user: User, skuId: m.Id | None = None, binId: m.Id | None = None,
                  limit: Limit = 50, offset: Offset = 0):
        return db.execute('SELECT sku_id AS "skuId",bin_id AS "binId",quantity,true AS confirmed FROM inventory '
                          'WHERE quantity>0 AND (%s::text IS NULL OR sku_id=%s) AND (%s::text IS NULL OR bin_id=%s) '
                          'ORDER BY sku_id,bin_id LIMIT %s OFFSET %s', (skuId, skuId, binId, binId, limit, offset)).fetchall()

    @app.get("/api/inventory/movements")
    def movements(db: DB, user: Supervisor, skuId: m.Id | None = None, binId: m.Id | None = None,
                  limit: Limit = 50, offset: Offset = 0):
        return db.execute('SELECT id::text,task_id AS "taskId",stop_id AS "stopId",sku_id AS "skuId",kind,from_bin_id AS "fromBinId",'
                          'to_bin_id AS "toBinId",quantity,reason,occurred_at AS "occurredAt" FROM stock_movements '
                          'WHERE (%s::text IS NULL OR sku_id=%s) AND (%s::text IS NULL OR from_bin_id=%s OR to_bin_id=%s) '
                          'ORDER BY stock_movements.id DESC LIMIT %s OFFSET %s',
                          (skuId, skuId, binId, binId, binId, limit, offset)).fetchall()

    @app.post("/api/inventory/corrections")
    def correction(body: m.Correction, db: DB, user: Supervisor, key: Key):
        old = locked(db)
        def write():
            item, bin_ = w.sku_for(db, body.skuId), bin_for(old["layout"], body.binId)
            actual, used, outgoing, _ = w.stock(db)
            current = actual.get((body.skuId, body.binId), 0)
            if current != body.expectedQuantity:
                conflict("STALE_COUNT", "Inventory changed. Refresh before recording the count.", {"actual": current})
            if body.countedQuantity < outgoing[body.skuId, body.binId]:
                conflict("STOCK_RESERVED", "Stock is reserved for active work.")
            delta = body.countedQuantity - current
            if delta > 0 and (not fit(item, bin_) or used[body.binId] + delta > bin_["maxCapacityUnits"]):
                conflict("INELIGIBLE_BIN", "The count exceeds bin fit or capacity.")
            if delta:
                w.change_stock(db, body.skuId, body.binId, delta)
                w.movement(db, {"skuId": body.skuId, "quantity": abs(delta),
                                ("fromBinId" if delta < 0 else "toBinId"): body.binId},
                           "adjustment", user["id"], reason=body.reason)
            return {"skuId": body.skuId, "binId": body.binId, "quantity": body.countedQuantity}
        return retry(db, user, "correct-inventory", key, payload(body), write)

    @app.get("/api/demand-events")
    def demand_events(db: DB, user: Supervisor, limit: Limit = 50, offset: Offset = 0):
        return [r["event"] for r in db.execute("SELECT event FROM demand_events ORDER BY event->>'date',id LIMIT %s OFFSET %s",
                                               (limit, offset))]

    @app.post("/api/demand-events", status_code=201)
    def new_demand(body: m.Demand, db: DB, user: Supervisor, key: Key):
        locked(db)
        def write():
            event = {**payload(body), "id": str(uuid4()), "source": "manual"}
            db.execute("INSERT INTO demand_events (id,event) VALUES (%s,%s)", (event["id"], Jsonb(event)))
            return event
        return retry(db, user, "new-demand-event", key, payload(body), write)

    @app.post("/api/placements/recommend")
    def recommendation(body: m.Placement, db: DB, user: Supervisor):
        day = body.planningDate or datetime.now(ZoneInfo("Asia/Colombo")).date()
        events = calendar(day)
        old = locked(db)
        sku = w.sku_for(db, body.skuId)
        actual, used, outgoing, tasks = w.stock(db)
        used = used + w.pending_inbound_by_bin(db)
        plan = payload(body)
        w.check_source(old["layout"], plan, actual, outgoing)
        pressure = w.zone_pressure(db, old["layout"], tasks)
        weights = db.execute("SELECT weights FROM placement_weights WHERE sku_id=%s", (body.skuId,)).fetchone()
        events = [*events, *(r["event"] for r in db.execute("SELECT event FROM demand_events"))]
        result = recommend_storage(old, sku, used, pressure, weights["weights"] if weights else {}, plan, events, day, catalogue=[r["item"] for r in db.execute("SELECT id,item FROM skus")])
        return {**result, "revision": old["revision"], "planningDate": day}

    @app.get("/api/work-queue")
    def work_queue(db: DB, user: User):
        return w.queued_work(db, state(db))

    @app.get("/api/tasks")
    def tasks(db: DB, user: User, limit: Limit = 50, offset: Offset = 0):
        assigned = None if user["role"] == "supervisor" else user["id"]
        rows = db.execute(
            "SELECT * FROM tasks WHERE (%s::uuid IS NULL OR assigned_to=%s) "
            "ORDER BY created_at DESC,id LIMIT %s OFFSET %s",
            (assigned, assigned, limit, offset),
        ).fetchall()
        return w.public_tasks_with_stops(db, rows)

    @app.get("/api/tasks/{id_}")
    def task(id_: m.Id, db: DB, user: User):
        return w.public_task_with_stops(db, w.get_task(db, id_, user))

    @app.post("/api/tasks", status_code=201)
    def new_task(body: m.Task, db: DB, user: Supervisor, key: Key):
        old, plan = locked(db), payload(body)
        return retry(db, user, "assign-task", key, plan, lambda: w.assign(db, old, plan, user["id"]))

    @app.post("/api/tasks/{id_}/actions")
    def action(id_: m.Id, body: m.Action, db: DB, user: Worker, key: Key):
        old, data = locked(db), payload(body)
        return retry(db, user, f"task-action:{id_}", key, data, lambda: w.act(db, old, id_, data, user))

    @app.post('/api/tasks/{task_id}/progress')
    def progress(task_id: m.Id, body: m.TaskProgress, db: DB, user: Worker, key: Key):
        old,data=locked(db),payload(body)
        return retry(db,user,f'task-progress:{task_id}',key,data,lambda:w.record_task_progress(db,old,task_id,data,user))

    @app.post("/api/tasks/{task_id}/stops/{stop_id}/confirm-shelf")
    def confirm_shelf(task_id: m.Id, stop_id: m.Id, stop_ids: list[m.Id], db: DB, user: Worker, key: OptionalKey = None):
        old = locked(db)
        return maybe_retry(db, user, f"confirm-shelf:{task_id}:{stop_id}", key, stop_ids,
                           lambda: w.confirm_shelf(db, old, task_id, stop_id, stop_ids, user))

    @app.post("/api/tasks/{task_id}/stops/{stop_id}/confirm")
    def confirm_stop(task_id: m.Id, stop_id: m.Id, db: DB, user: Worker, key: OptionalKey = None):
        old = locked(db)
        return maybe_retry(
            db,
            user,
            f"confirm-stop:{task_id}:{stop_id}",
            key,
            {"taskId": task_id, "stopId": stop_id},
            lambda: w.confirm_task_stop(db, old, task_id, stop_id, user),
        )

    @app.post("/api/tasks/{id_}/complete")
    def complete(id_: m.Id, db: DB, user: Worker):
        return w.complete(db, locked(db), id_, user)

    @app.post("/api/tasks/{id_}/cancel")
    def cancel(id_: m.Id, db: DB, user: Supervisor):
        st = locked(db)
        return w.cancel(db, st, id_, user["id"])

    @app.get("/api/approvals")
    def approvals(db: DB, user: Supervisor, limit: Limit = 50, offset: Offset = 0):
        return [w.public_approval(row) for row in db.execute(
            "SELECT * FROM approvals ORDER BY created_at DESC,id LIMIT %s OFFSET %s", (limit, offset))]

    @app.post("/api/approvals/stock-moves", status_code=201)
    def move(body: m.Move, db: DB, user: Supervisor, key: Key):
        old, plan = locked(db), payload(body)
        return retry(db, user, "new-stock-move", key, plan, lambda: w.request_move(db, old, plan))

    @app.post("/api/approvals/{id_}/review")
    def approval_review(id_: m.Id, body: m.Review, db: DB, user: Supervisor):
        return w.review(db, locked(db), id_, body.decision, user["id"], calendar)

    @app.post("/api/storage/learn")
    def learn(db: DB, user: Supervisor):
        locked(db)
        picks = db.execute("SELECT * FROM tasks WHERE kind='pick' AND status='completed' AND learned_at IS NULL").fetchall()
        old = {r["sku_id"]: r["weights"] for r in db.execute("SELECT * FROM placement_weights")}
        if not picks:
            return {"completedPicks": 0, "weights": old}
        weights = learned_weights(old, picks)
        for sku, values in weights.items():
            db.execute("INSERT INTO placement_weights (sku_id,weights) VALUES (%s,%s) "
                       "ON CONFLICT (sku_id) DO UPDATE SET weights=EXCLUDED.weights", (sku, Jsonb(values)))
        db.execute("UPDATE tasks SET learned_at=now() WHERE id=ANY(%s::text[])", ([r["id"] for r in picks],))
        return {"completedPicks": len(picks), "weights": weights}

    @app.get("/api/storage/metrics")
    def metrics(db: DB, user: Supervisor, limit: Limit = 50, offset: Offset = 0):
        return db.execute('SELECT sku_id AS "skuId",completed_zone AS "zoneId",count(*)::int AS "completedPicks",'
                          'avg(travel_ms)::float8/1000 AS "meanTravelSeconds",avg(wait_ms)::float8/1000 AS "meanWaitSeconds" '
                          "FROM tasks WHERE kind='pick' AND status='completed' GROUP BY sku_id,completed_zone "
                          "ORDER BY sku_id,completed_zone LIMIT %s OFFSET %s", (limit, offset)).fetchall()
    return app


load_dotenv()
app = create_app()

