-- Stellar RPC provider state changes from the failover client (provider down, back up,
-- wrong network, all providers down), so the admin dashboard can show when a provider
-- failed and why. One row per state change, not per call. Endpoints are hosts only:
-- provider URLs can carry API keys. Found 2026-12-22: a dead provider took production
-- down for eight days with nothing on the dashboard.
SET LOCAL search_path = pay;

CREATE TABLE rpc_endpoint_events (
  id          uuid PRIMARY KEY,
  service     text        NOT NULL CHECK (service IN ('api', 'worker')),
  endpoint    text        NOT NULL CHECK (char_length(endpoint) BETWEEN 1 AND 255),
  kind        text        NOT NULL CHECK (kind IN ('down', 'up', 'wrong_network', 'all_down')),
  method      text        CHECK (char_length(method) <= 64),
  reason      text        CHECK (char_length(reason) <= 1000),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX rpc_endpoint_events_occurred_at ON rpc_endpoint_events (occurred_at DESC);

ALTER TABLE rpc_endpoint_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON rpc_endpoint_events TO rp_api, rp_worker;
GRANT SELECT ON rpc_endpoint_events TO rp_readonly;
CREATE POLICY service_access ON rpc_endpoint_events TO rp_api, rp_worker, rp_readonly
  USING (true) WITH CHECK (true);
