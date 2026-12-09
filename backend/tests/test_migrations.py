import os
import re
import unittest
from uuid import uuid4

from pydantic import ValidationError

from omashu import models as m
from omashu.db import MIGRATIONS, build_pool, migrate


MIGRATION_003 = MIGRATIONS / "003_intake_sort_batches.sql"


@unittest.skipUnless(os.getenv("TEST_DATABASE_URL"), "Set TEST_DATABASE_URL to run Postgres migration tests")
class Migration003Tests(unittest.TestCase):
    def test_003_tables_and_batch_constraints(self):
        with build_pool(os.environ["TEST_DATABASE_URL"]) as pool:
            migrate(pool)
            with pool.connection() as db:
                # Re-running 003 SQL directly must succeed idempotently.
                db.execute(MIGRATION_003.read_text(encoding="utf-8-sig"), prepare=False)

                tables = {
                    r["table_name"]
                    for r in db.execute(
                        "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
                    )
                }
                for expected in (
                    "intake_manifests",
                    "sort_carts",
                    "sort_cart_items",
                    "customer_orders",
                    "customer_order_lines",
                    "task_stops",
                ):
                    self.assertIn(expected, tables)

                task_cols = {
                    r["column_name"]: r["is_nullable"]
                    for r in db.execute(
                        "SELECT column_name, is_nullable FROM information_schema.columns "
                        "WHERE table_schema='public' AND table_name='tasks'"
                    )
                }
                for col in ("is_batch", "order_id", "cart_id", "current_node_id"):
                    self.assertIn(col, task_cols)
                self.assertEqual(task_cols["sku_id"], "YES")
                self.assertEqual(task_cols["quantity"], "YES")

                app_user_cols = {
                    r["column_name"]
                    for r in db.execute(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema='public' AND table_name='app_users'"
                    )
                }
                self.assertIn("available", app_user_cols)

                sm_cols = {
                    r["column_name"]
                    for r in db.execute(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema='public' AND table_name='stock_movements'"
                    )
                }
                self.assertIn("stop_id", sm_cols)


class Migration003SqlStructureTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(MIGRATION_003.exists(), f"Missing migration file: {MIGRATION_003}")
        self.sql = MIGRATION_003.read_text(encoding="utf-8")
        self.normalized = re.sub(r"\s+", " ", self.sql).lower()

    def test_sql_syntax_delimiters_balanced(self):
        self.assertEqual(self.sql.count("("), self.sql.count(")"))
        self.assertEqual(len(re.findall(r"\$\$", self.sql)) % 2, 0)
        # Ensure single quotes outside comments are balanced.
        no_comments = re.sub(r"--[^\n]*", "", self.sql)
        self.assertEqual(no_comments.count("'") % 2, 0)

    def test_required_tables_columns_and_fks(self):
        self.assertIn("alter table app_users add column if not exists available boolean not null default true", self.normalized)

        for table in (
            "intake_manifests",
            "sort_carts",
            "sort_cart_items",
            "customer_orders",
            "customer_order_lines",
            "task_stops",
        ):
            self.assertIn(f"create table if not exists {table}", self.normalized)

        # Foreign keys matching 001 primary key types (app_users.id uuid, skus.id text, tasks.id text)
        self.assertIn("created_by uuid not null references app_users(id)", self.normalized)
        self.assertIn("manifest_id text not null references intake_manifests(id)", self.normalized)
        self.assertIn("task_id text references tasks(id)", self.normalized)
        self.assertIn("cart_id text not null references sort_carts(id)", self.normalized)
        self.assertIn("sku_id text not null references skus(id)", self.normalized)
        self.assertIn("order_id text not null references customer_orders(id)", self.normalized)
        self.assertIn("task_id text not null references tasks(id)", self.normalized)

    def test_required_indexes_and_constraints(self):
        # Partial unique index on sort_carts
        self.assertIn("create unique index if not exists sort_carts_one_filling_per_zone", self.normalized)
        self.assertIn("on sort_carts (manifest_id, zone_id) where status = 'filling'", self.normalized)

        # Customer orders statuses & task_stops statuses
        for status in ("'pending'", "'dispatched'", "'completed'", "'partial'", "'cancelled'"):
            self.assertIn(status, self.normalized)
        for status in ("'pending'", "'confirmed'", "'blocked'", "'skipped'"):
            self.assertIn(status, self.normalized)
        self.assertIn("unique (task_id, stop_index)", self.normalized)

        # tasks alterations & preserved 001 checks for is_batch = false
        for stmt in (
            "alter table tasks add column if not exists is_batch boolean not null default false",
            "alter table tasks add column if not exists order_id text references customer_orders(id)",
            "alter table tasks add column if not exists cart_id text references sort_carts(id)",
            "alter table tasks add column if not exists current_node_id text",
            "alter table tasks alter column sku_id drop not null",
            "alter table tasks alter column quantity drop not null",
        ):
            self.assertIn(stmt, self.normalized)
        self.assertIn("is_batch", self.normalized)
        self.assertIn("kind = 'pick' and from_bin_id is not null and to_bin_id is null", self.normalized)
        self.assertIn("kind = 'putaway' and from_bin_id is null and to_bin_id is not null", self.normalized)
        self.assertIn("kind = 'move' and from_bin_id is not null and to_bin_id is not null and from_bin_id <> to_bin_id", self.normalized)

        # stock_movements drop task_id unique constraint, add stop_id, add partial unique index
        self.assertIn("alter table stock_movements drop constraint", self.normalized)
        self.assertIn("alter table stock_movements add column if not exists stop_id text unique references task_stops(id)", self.normalized)
        self.assertIn("create unique index if not exists stock_movements_single_task_unique", self.normalized)
        self.assertIn("on stock_movements (task_id) where stop_id is null and task_id is not null", self.normalized)


class SprintAModelsTests(unittest.TestCase):
    def test_manifest_create_valid_and_bounds(self):
        default_manifest = m.ManifestCreate(label="  Night Truck 01  ")
        self.assertEqual(default_manifest.label, "Night Truck 01")
        self.assertEqual(default_manifest.cartCapacity, 25)

        min_cap = m.ManifestCreate(label="M1", cartCapacity=1)
        max_cap = m.ManifestCreate(label="M2", cartCapacity=500)
        self.assertEqual(min_cap.cartCapacity, 1)
        self.assertEqual(max_cap.cartCapacity, 500)

        for bad in (
            {"label": "   "},
            {"label": "x" * 151},
            {"label": "M", "cartCapacity": 0},
            {"label": "M", "cartCapacity": 501},
            {"label": "M", "cartCapacity": "25"},
            {"label": "M", "cartCapacity": True},
            {"label": "M", "cartCapacity": 12.5},
            {"label": "M", "extraField": 1},
        ):
            with self.assertRaises(ValidationError):
                m.ManifestCreate(**bad)

    def test_conveyor_scan_valid_and_invalid(self):
        scan_default = m.ConveyorScan(barcode="SKU-001-A")
        self.assertEqual(scan_default.barcode, "SKU-001-A")
        self.assertEqual(scan_default.quantity, 1)

        scan_multi = m.ConveyorScan(barcode="A" * 32, quantity=24)
        self.assertEqual(scan_multi.quantity, 24)

        for bad in (
            {"barcode": ""},
            {"barcode": "bad_underscore"},
            {"barcode": "A" * 33},
            {"barcode": "SKU-1", "quantity": 0},
            {"barcode": "SKU-1", "quantity": -2},
            {"barcode": "SKU-1", "quantity": "2"},
            {"barcode": "SKU-1", "quantity": True},
            {"barcode": "SKU-1", "extra": "x"},
        ):
            with self.assertRaises(ValidationError):
                m.ConveyorScan(**bad)

    def test_order_line_and_order_create_valid_and_invalid(self):
        worker_id = uuid4()
        order = m.OrderCreate(
            orderRef="ORD-1001",
            lines=[m.OrderLineInput(skuId="SKU-001", quantity=3)],
            assignedTo=worker_id,
        )
        self.assertEqual(order.orderRef, "ORD-1001")
        self.assertEqual(order.assignedTo, worker_id)
        self.assertEqual(len(order.lines), 1)

        minimal = m.OrderCreate(lines=[{"skuId": "SKU-001", "quantity": 1}])
        self.assertIsNone(minimal.orderRef)
        self.assertIsNone(minimal.assignedTo)

        max_lines = m.OrderCreate(lines=[{"skuId": f"SKU-{i}", "quantity": 1} for i in range(200)])
        self.assertEqual(len(max_lines.lines), 200)

        for bad in (
            {"lines": []},
            {"lines": [{"skuId": "SKU-1", "quantity": 1}] * 201},
            {"lines": [{"skuId": "-bad", "quantity": 1}]},
            {"lines": [{"skuId": "SKU-1", "quantity": 0}]},
            {"lines": [{"skuId": "SKU-1", "quantity": 1}], "orderRef": "bad space"},
            {"lines": [{"skuId": "SKU-1", "quantity": 1}], "assignedTo": "not-a-uuid"},
            {"lines": [{"skuId": "SKU-1", "quantity": 1}], "unexpected": True},
        ):
            with self.assertRaises(ValidationError):
                m.OrderCreate(**bad)

    def test_worker_availability_valid_and_invalid(self):
        self.assertTrue(m.WorkerAvailability(available=True).available)
        self.assertFalse(m.WorkerAvailability(available=False).available)

        for bad in ({}, {"available": True, "extra": 1}):
            with self.assertRaises(ValidationError):
                m.WorkerAvailability(**bad)

    def test_existing_sku_and_app_import_compatible(self):
        import omashu.main as main_mod

        sku = m.Sku(id="SKU-100", name="Test Carton", barcode="BC-100", handlingUnit="carton", sizeEnvelope="M")
        self.assertEqual(sku.barcode, "BC-100")
        self.assertTrue(callable(main_mod.create_app))
