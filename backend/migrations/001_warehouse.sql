CREATE TABLE app_users (
  id uuid PRIMARY KEY,
  username text UNIQUE NOT NULL,
  role text NOT NULL CHECK (role IN ('supervisor', 'worker')),
  password_hash text NOT NULL
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id ON sessions (user_id);
CREATE INDEX sessions_expires_at ON sessions (expires_at);

CREATE TABLE warehouse_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  layout jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE skus (
  id text PRIMARY KEY,
  item jsonb NOT NULL,
  barcode text GENERATED ALWAYS AS (item->>'barcode') STORED UNIQUE
);

CREATE TABLE inventory (
  sku_id text NOT NULL REFERENCES skus(id),
  bin_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (sku_id, bin_id)
);

CREATE TABLE tasks (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('pick', 'putaway', 'move')),
  sku_id text NOT NULL REFERENCES skus(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  from_bin_id text,
  to_bin_id text,
  assigned_to uuid NOT NULL REFERENCES app_users(id),
  order_ref text,
  status text NOT NULL DEFAULT 'assigned'
    CHECK (status IN ('assigned', 'started', 'waiting', 'arrived', 'blocked', 'completed', 'cancelled')),
  route jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  wait_started_at timestamptz,
  travel_ms bigint NOT NULL DEFAULT 0 CHECK (travel_ms >= 0),
  wait_ms bigint NOT NULL DEFAULT 0 CHECK (wait_ms >= 0),
  completed_at timestamptz,
  completed_zone text CHECK (completed_zone IN ('Z1', 'Z2', 'Z3')),
  learned_at timestamptz,
  CHECK (
    (kind = 'pick' AND from_bin_id IS NOT NULL AND to_bin_id IS NULL) OR
    (kind = 'putaway' AND from_bin_id IS NULL AND to_bin_id IS NOT NULL) OR
    (kind = 'move' AND from_bin_id IS NOT NULL AND to_bin_id IS NOT NULL AND from_bin_id <> to_bin_id)
  )
);
CREATE INDEX tasks_assigned ON tasks (assigned_to, created_at DESC);
CREATE INDEX tasks_active_from ON tasks (sku_id, from_bin_id) WHERE status NOT IN ('completed', 'cancelled');
CREATE INDEX tasks_active_to ON tasks (to_bin_id) WHERE status NOT IN ('completed', 'cancelled');

CREATE TABLE task_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id text NOT NULL REFERENCES tasks(id),
  action text NOT NULL,
  actor_id uuid NOT NULL REFERENCES app_users(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  note text
);

CREATE TABLE approvals (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('reroute', 'stock_move')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
  task_id text REFERENCES tasks(id),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES app_users(id)
);
CREATE UNIQUE INDEX approvals_single_pending_reroute ON approvals (task_id)
  WHERE kind = 'reroute' AND status = 'pending';

CREATE TABLE stock_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id text UNIQUE REFERENCES tasks(id),
  sku_id text NOT NULL REFERENCES skus(id),
  kind text NOT NULL CHECK (kind IN ('pick', 'putaway', 'move', 'adjustment')),
  from_bin_id text,
  to_bin_id text,
  quantity integer NOT NULL CHECK (quantity > 0),
  actor_id uuid NOT NULL REFERENCES app_users(id),
  reason text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
  user_id uuid NOT NULL REFERENCES app_users(id),
  scope text NOT NULL,
  key text NOT NULL,
  payload_hash text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (user_id, scope, key)
);

CREATE TABLE placement_weights (
  sku_id text NOT NULL REFERENCES skus(id),
  weights jsonb NOT NULL,
  PRIMARY KEY (sku_id)
);

CREATE TABLE demand_events (
  id text PRIMARY KEY,
  event jsonb NOT NULL
);

