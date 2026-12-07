import hashlib
import json
import os
from pathlib import Path

from fastapi.encoders import jsonable_encoder
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

DEMO = json.loads(Path(__file__).with_name("demo.json").read_text(encoding="utf-8-sig"))
MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"


class Error(Exception):
    def __init__(self, status, code, message, details=None):
        super().__init__(message)
        self.status, self.code, self.details = status, code, details


def conflict(code, message, details=None):
    raise Error(409, code, message, details)


def required(row, message):
    if row is None:
        raise Error(404, "NOT_FOUND", message)
    return row


def build_pool(url=None):
    return ConnectionPool(url or os.environ["DATABASE_URL"], min_size=1, max_size=5,
                          timeout=5, kwargs={"row_factory": dict_row, "prepare_threshold": None}, open=False)


def migrate(pool):
    with pool.connection() as db:
        db.execute("SELECT pg_advisory_xact_lock(1387101422)")
        db.execute("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)")
        applied = {row["name"] for row in db.execute("SELECT name FROM schema_migrations")}
        migrations = sorted(MIGRATIONS.glob("*.sql"))
        if not migrations:
            raise RuntimeError("No warehouse migrations found.")
        for migration in migrations:
            if migration.name not in applied:
                db.execute(migration.read_text(encoding="utf-8-sig"), prepare=False)
                db.execute("INSERT INTO schema_migrations (name) VALUES (%s)", (migration.name,))
        db.execute("INSERT INTO warehouse_state (layout) VALUES (%s) ON CONFLICT DO NOTHING",
                   (Jsonb(DEMO["layout"]),))


def state(db, lock=False):
    sql = "SELECT layout, revision FROM warehouse_state WHERE singleton"
    return db.execute(sql + (" FOR UPDATE" if lock else "")).fetchone()


def retry(db, user, scope, key, payload, operation):
    # The warehouse row lock makes the read, mutation and recorded result atomic.
    digest = hashlib.sha256(json.dumps(jsonable_encoder(payload), sort_keys=True).encode()).hexdigest()
    search = (user["id"], scope, key)
    row = db.execute("SELECT payload_hash, result FROM idempotency_keys WHERE user_id=%s AND scope=%s AND key=%s",
                     search).fetchone()
    if row:
        if row["payload_hash"] != digest:
            conflict("IDEMPOTENCY_CONFLICT", "This key was already used for a different request.")
        return row["result"]
    result = jsonable_encoder(operation())
    db.execute("INSERT INTO idempotency_keys (user_id,scope,key,payload_hash,result) VALUES (%s,%s,%s,%s,%s)",
               (*search, digest, Jsonb(result)))
    return result

