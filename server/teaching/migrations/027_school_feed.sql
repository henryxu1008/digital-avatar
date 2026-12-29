-- Operational state only. The authoritative revision, source timestamp and
-- identity audit stay in the directory transaction, even on worker failure.
CREATE TABLE teaching.school_feed (
  iss text PRIMARY KEY REFERENCES teaching.schools,
  last_attempt_at timestamptz NOT NULL,
  running boolean NOT NULL,
  last_success_at timestamptz,
  last_revision integer CHECK (last_revision > 0),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  last_failure_at timestamptz,
  error_code text CHECK (error_code IN ('configuration','source','payload','rejected','database','interrupted')),
  last_alert_at timestamptz,
  alert_state text NOT NULL DEFAULT 'off' CHECK (alert_state IN ('off','pending','sent','failed')),
  CHECK ((last_revision IS NULL) = (last_success_at IS NULL)),
  CHECK (failures = 0 OR (last_failure_at IS NOT NULL AND error_code IS NOT NULL))
);
