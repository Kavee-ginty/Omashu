import json
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

TESTS_DIR = Path(__file__).resolve().parent
if str(TESTS_DIR) not in sys.path:
    sys.path.insert(0, str(TESTS_DIR))

from test_intake_and_orders import (  # noqa: E402
    FakePool,
    FakeWarehouseDB,
    _issue_session,
)
from omashu import main as main_mod  # noqa: E402


class TrackingPool(FakePool):
    def __init__(self, db):
        super().__init__(db)
        self.active_connections = 0

    def connection(self, timeout=None):
        pool = self

        class _Ctx:
            def __enter__(self_ctx):
                pool.active_connections += 1
                return pool._db

            def __exit__(self_ctx, exc_type, exc, tb):
                pool.active_connections -= 1

        return _Ctx()


def _make_stream_client(keepalive_seconds=15.0):
    db = FakeWarehouseDB()
    supervisor = {"id": uuid4(), "username": "sup-1", "role": "supervisor", "available": True}
    worker = {"id": uuid4(), "username": "worker-1", "role": "worker", "available": True}
    db.app_users.extend([supervisor, worker])

    app = main_mod.create_app(calendar=lambda _day: [], keepalive_seconds=keepalive_seconds)
    pool = TrackingPool(db)
    app.state.pool = pool
    client = TestClient(app)
    sup_headers = _issue_session(db, supervisor)
    worker_headers = _issue_session(db, worker)
    return app, client, db, pool, sup_headers, worker_headers


class StreamAuthAndBroadcastTests(unittest.TestCase):
    def test_unauthenticated_stream_returns_401_auth_required(self):
        _, client, _, _, _, _ = _make_stream_client()
        resp = client.get("/api/stream")
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(resp.json()["error"]["code"], "AUTH_REQUIRED")

        bad = client.get("/api/stream", headers={"Authorization": "Bearer invalid-short-token"})
        self.assertEqual(bad.status_code, 401)
        self.assertEqual(bad.json()["error"]["code"], "AUTH_REQUIRED")

    def test_query_token_without_authorization_header_returns_401(self):
        _, client, _, _, sup_headers, _ = _make_stream_client()
        token = sup_headers["Authorization"].split(" ", 1)[1]
        resp = client.get(f"/api/stream?token={token}")
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(resp.json()["error"]["code"], "AUTH_REQUIRED")

    def test_authenticated_stream_delivers_events_keepalive_without_holding_pool_connection(self):
        app, client, _, pool, _, worker_headers = _make_stream_client(keepalive_seconds=0.05)
        broadcaster = app.state.broadcaster

        with client.stream("GET", "/api/stream", headers=worker_headers) as resp:
            self.assertEqual(resp.status_code, 200)
            self.assertTrue(resp.headers["content-type"].startswith("text/event-stream"))
            self.assertEqual(resp.headers.get("cache-control"), "no-store")

            lines = resp.iter_lines()
            first_line = next(lines)
            self.assertEqual(first_line, ": keepalive")
            # Blank separator ends the initial keepalive frame
            self.assertEqual(next(lines), "")

            # Pool connection used by User auth must already be released back to the pool
            self.assertEqual(pool.active_connections, 0)
            self.assertEqual(broadcaster.subscriber_count, 1)

            payload = json.dumps(
                {
                    "type": "task_assigned",
                    "payload": {"taskId": "TSK-1", "kind": "putaway"},
                    "timestamp": "2026-12-08T12:00:00Z",
                }
            )
            broadcaster.publish(payload)

            data_line = next(lines)
            self.assertTrue(data_line.startswith("data: "))
            self.assertEqual(json.loads(data_line[6:]), json.loads(payload))
            self.assertEqual(next(lines), "")

            # Wait past 0.05s keepalive interval and confirm periodic keepalive comment arrives
            time.sleep(0.08)
            keepalive_line = next(lines)
            self.assertEqual(keepalive_line, ": keepalive")

        # Disconnect must unsubscribe cleanly
        for _ in range(20):
            if broadcaster.subscriber_count == 0:
                break
            time.sleep(0.01)
        self.assertEqual(broadcaster.subscriber_count, 0)

    def test_aisle_toggle_and_put_layout_emit_aisle_toggled_events(self):
        _, client, db, _, sup_headers, _ = _make_stream_client()
        layout_doc = client.get("/api/layout", headers=sup_headers).json()
        rev = layout_doc["revision"]

        db.notifications.clear()
        close_resp = client.patch(
            "/api/layout/aisles/A1",
            json={"revision": rev, "status": "CLOSED"},
            headers=sup_headers,
        )
        self.assertEqual(close_resp.status_code, 200)
        events = [json.loads(raw) for _, raw in db.notifications]
        aisle_events = [e for e in events if e["type"] == "aisle_toggled"]
        self.assertEqual(len(aisle_events), 1)
        self.assertEqual(aisle_events[0]["payload"]["aisleId"], "A1")
        self.assertEqual(aisle_events[0]["payload"]["status"], "CLOSED")

        # PUT /api/layout reopening A1 also emits aisle_toggled + layout_updated
        reopened = close_resp.json()["layout"]
        for seg in reopened["segments"]:
            if seg.get("aisleId") == "A1":
                seg["status"] = "OPEN"

        db.notifications.clear()
        put_resp = client.put(
            "/api/layout",
            json={"revision": close_resp.json()["revision"], "layout": reopened},
            headers=sup_headers,
        )
        self.assertEqual(put_resp.status_code, 200)
        put_events = [json.loads(raw) for _, raw in db.notifications]
        self.assertTrue(
            any(
                e["type"] == "aisle_toggled"
                and e["payload"]["aisleId"] == "A1"
                and e["payload"]["status"] == "OPEN"
                for e in put_events
            )
        )
        self.assertTrue(any(e["type"] == "layout_updated" for e in put_events))

    def test_broadcaster_listener_thread_forwards_pg_notify_and_stops_cleanly(self):
        app, client, _, _, _, worker_headers = _make_stream_client(keepalive_seconds=1.0)
        broadcaster = app.state.broadcaster
        delivered = threading.Event()

        class _FakeNotify:
            def __init__(self, payload):
                self.channel = "omashu_events"
                self.payload = payload

        class _FakeListenConn:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def execute(self, sql):
                self.sql = sql
                return self

            def close(self):
                pass

            def notifies(self, timeout=None):
                if not delivered.is_set():
                    delivered.set()
                    yield _FakeNotify(json.dumps({"type": "aisle_toggled", "payload": {"aisleId": "A2", "status": "CLOSED"}, "timestamp": "2026-12-08T12:00:00Z"}))
                else:
                    time.sleep(0.05)

        with patch("omashu.main.psycopg.connect", return_value=_FakeListenConn()) as connect_mock:
            with client.stream("GET", "/api/stream", headers=worker_headers) as resp:
                lines = resp.iter_lines()
                self.assertEqual(next(lines), ": keepalive")
                self.assertEqual(next(lines), "")
                broadcaster.start_listener("postgresql://unit-test/omashu")
                try:
                    data_line = next(lines)
                    self.assertTrue(data_line.startswith("data: "))
                    parsed = json.loads(data_line[6:])
                    self.assertEqual(parsed["type"], "aisle_toggled")
                    self.assertEqual(parsed["payload"]["aisleId"], "A2")
                finally:
                    broadcaster.stop_listener(timeout=2.0)

        self.assertGreaterEqual(connect_mock.call_count, 1)
        kwargs = connect_mock.call_args.kwargs
        self.assertEqual(kwargs.get("keepalives"), 1)
        self.assertEqual(kwargs.get("keepalives_idle"), 30)
        self.assertEqual(kwargs.get("keepalives_interval"), 10)
        self.assertEqual(kwargs.get("keepalives_count"), 3)


if __name__ == "__main__":
    unittest.main()
