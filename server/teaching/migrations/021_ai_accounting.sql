-- Keep the existing per-attempt ledger, identifiers, receipts and price snapshots.
-- Non-Studio requests may not belong to a course, model slot or batch.
ALTER TABLE teaching.studio_provider_calls
  ADD COLUMN channel text NOT NULL DEFAULT 'studio'
    CHECK (channel IN ('studio','course','chat','skill','provider','probe','memory','speech','media','voice')),
  ADD COLUMN account_key text CHECK (account_key ~ '^[0-9a-f]{64}$'),
  ADD COLUMN reserve_nano_usd bigint CHECK (reserve_nano_usd>=0),
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN ordinal integer NOT NULL DEFAULT 1 CHECK (ordinal>0),
  ALTER COLUMN course_id DROP NOT NULL,
  ALTER COLUMN model_id DROP NOT NULL,
  ALTER COLUMN revision DROP NOT NULL,
  DROP CONSTRAINT studio_provider_calls_kind_check,
  DROP CONSTRAINT studio_provider_calls_phase_check,
  DROP CONSTRAINT studio_provider_calls_invocation_id_phase_key,
  ADD CHECK ((channel='studio' AND kind IN ('自测题','记忆闪卡') AND course_id IS NOT NULL
       AND model_id IS NOT NULL AND revision IS NOT NULL) OR (channel<>'studio' AND kind=channel)),
  ADD CHECK (phase IN ('generation','repair','review','continuation')),
  ADD UNIQUE (invocation_id,phase,ordinal);
CREATE INDEX ai_calls_active ON teaching.studio_provider_calls(iss,lease_until) WHERE outcome='dispatched';
CREATE INDEX ai_studio_unconfirmed ON teaching.studio_provider_calls(iss,started_at)
 WHERE channel='studio' AND phase<>'review' AND outcome='validated' AND NOT receipt_confirmed;

CREATE TABLE teaching.ai_limits (
  iss text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('school','course','account','model')),
  subject text NOT NULL,
  daily_calls integer CHECK (daily_calls>=0),
  daily_nano_usd bigint CHECK (daily_nano_usd>=0),
  concurrency integer CHECK (concurrency>=0),
  PRIMARY KEY (iss,scope,subject),
  CHECK (num_nonnulls(daily_calls,daily_nano_usd,concurrency)>0)
);
CREATE TABLE teaching.ai_denials (
  iss text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL
);
CREATE INDEX ai_denials_window ON teaching.ai_denials(iss,created_at);

-- One wallet decision per logical invocation, regardless of how many HTTP
-- attempts were needed. Only opaque references and integer point units.
CREATE TABLE teaching.ai_settlements (
  invocation_id uuid PRIMARY KEY,
  iss text NOT NULL,
  request_key text NOT NULL CHECK (request_key ~ '^[0-9a-f]{64}$'),
  step smallint NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 20),
  units bigint NOT NULL CHECK (units>=0),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','declined','mismatch')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ai_settlements_window ON teaching.ai_settlements(iss,created_at);
CREATE INDEX ai_pending ON teaching.ai_settlements(iss,updated_at) WHERE state='pending';
CREATE INDEX ai_unresolved ON teaching.ai_settlements(iss,created_at)
 WHERE state IN ('pending','mismatch');
-- A Redis receipt may expire before the client retries. Keep the durable
-- decision per step even after reconciliation has confirmed the debit.
CREATE UNIQUE INDEX ai_settled_request ON teaching.ai_settlements(iss,request_key,step)
 WHERE state<>'declined';
