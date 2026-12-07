CREATE TABLE IF NOT EXISTS omashu_login_limits (
  client_hash text NOT NULL,
  window_id bigint NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (client_hash, window_id)
);
