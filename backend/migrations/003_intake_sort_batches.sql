ALTER TABLE app_users ADD COLUMN IF NOT EXISTS available boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS intake_manifests (
  id text PRIMARY KEY,
  label text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  cart_capacity integer NOT NULL DEFAULT 25 CHECK (cart_capacity > 0),
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);

CREATE TABLE IF NOT EXISTS sort_carts (
  id text PRIMARY KEY,
  manifest_id text NOT NULL REFERENCES intake_manifests(id),
  zone_id text NOT NULL CHECK (zone_id IN ('Z1', 'Z2', 'Z3')),
  cart_number integer NOT NULL CHECK (cart_number > 0),
  status text NOT NULL DEFAULT 'FILLING' CHECK (status IN ('FILLING', 'READY', 'DISPATCHED', 'COMPLETED')),
  task_id text REFERENCES tasks(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS sort_carts_one_filling_per_zone
  ON sort_carts (manifest_id, zone_id)
  WHERE status = 'FILLING';

CREATE TABLE IF NOT EXISTS sort_cart_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cart_id text NOT NULL REFERENCES sort_carts(id),
  sku_id text NOT NULL REFERENCES skus(id),
  target_bin_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  trace jsonb NOT NULL,
  scanned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sort_cart_items_cart_id ON sort_cart_items (cart_id);

CREATE TABLE IF NOT EXISTS customer_orders (
  id text PRIMARY KEY,
  order_ref text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DISPATCHED', 'COMPLETED', 'PARTIAL', 'CANCELLED')),
  requested_worker_id uuid REFERENCES app_users(id),
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE IF NOT EXISTS customer_order_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id text NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  sku_id text NOT NULL REFERENCES skus(id),
  quantity integer NOT NULL CHECK (quantity > 0)
);
CREATE INDEX IF NOT EXISTS customer_order_lines_order_id ON customer_order_lines (order_id);

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_batch boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS order_id text REFERENCES customer_orders(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS cart_id text REFERENCES sort_carts(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS current_node_id text;
ALTER TABLE tasks ALTER COLUMN sku_id DROP NOT NULL;
ALTER TABLE tasks ALTER COLUMN quantity DROP NOT NULL;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'tasks'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%from_bin_id%'
  LOOP
    EXECUTE format('ALTER TABLE tasks DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE tasks ADD CONSTRAINT tasks_batch_or_single_bins_check CHECK (
  is_batch = true
  OR (
    sku_id IS NOT NULL
    AND quantity IS NOT NULL
    AND (
      (kind = 'pick' AND from_bin_id IS NOT NULL AND to_bin_id IS NULL)
      OR (kind = 'putaway' AND from_bin_id IS NULL AND to_bin_id IS NOT NULL)
      OR (kind = 'move' AND from_bin_id IS NOT NULL AND to_bin_id IS NOT NULL AND from_bin_id <> to_bin_id)
    )
  )
);

CREATE TABLE IF NOT EXISTS task_stops (
  id text PRIMARY KEY,
  task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  stop_index integer NOT NULL CHECK (stop_index >= 0),
  sku_id text NOT NULL REFERENCES skus(id),
  bin_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'BLOCKED', 'SKIPPED')),
  confirmed_at timestamptz,
  UNIQUE (task_id, stop_index)
);
CREATE INDEX IF NOT EXISTS task_stops_task_id ON task_stops (task_id, stop_index);

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'stock_movements'::regclass
      AND c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'task_id'
  LOOP
    EXECUTE format('ALTER TABLE stock_movements DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS stop_id text UNIQUE REFERENCES task_stops(id);

CREATE UNIQUE INDEX IF NOT EXISTS stock_movements_single_task_unique
  ON stock_movements (task_id)
  WHERE stop_id IS NULL AND task_id IS NOT NULL;
