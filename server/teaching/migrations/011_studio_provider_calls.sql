-- One row per HTTP attempt, including a separate row for a JSON repair.
-- No prompt, completion, source, endpoint, credential or student identifier.
CREATE TABLE teaching.studio_provider_calls (
  call_id uuid PRIMARY KEY,
  invocation_id uuid NOT NULL,
  iss text NOT NULL,
  batch_key text NOT NULL CHECK (length(batch_key)=64),
  course_id integer NOT NULL,
  model_id bigint NOT NULL,
  revision bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('自测题','记忆闪卡')),
  step smallint NOT NULL CHECK (step BETWEEN 1 AND 20),
  phase text NOT NULL CHECK (phase IN ('generation','repair')),
  provider text NOT NULL,
  model text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  responded_at timestamptz,
  http_status smallint,
  outcome text NOT NULL DEFAULT 'dispatched' CHECK (outcome IN
    ('dispatched','network','http-error','invalid-response','received','rejected','validated')),
  input_tokens bigint CHECK (input_tokens>=0),
  output_tokens bigint CHECK (output_tokens>=0),
  cached_tokens bigint CHECK (cached_tokens BETWEEN 0 AND input_tokens),
  reasoning_tokens bigint CHECK (reasoning_tokens BETWEEN 0 AND output_tokens),
  pricing text NOT NULL DEFAULT 'unknown' CHECK (pricing IN ('unknown','unpriced','local','estimated')),
  price_version text,
  cost_nano_usd bigint CHECK (cost_nano_usd>=0),
  issues text[] NOT NULL DEFAULT '{}',
  receipt_confirmed boolean NOT NULL DEFAULT false,
  UNIQUE (invocation_id,phase),
  CHECK ((input_tokens IS NULL)=(output_tokens IS NULL)),
  CHECK ((pricing='estimated')=(cost_nano_usd IS NOT NULL)),
  CHECK ((pricing='estimated')=(price_version IS NOT NULL)),
  CHECK (NOT receipt_confirmed OR outcome IN ('validated','rejected'))
);
CREATE INDEX studio_calls_window ON teaching.studio_provider_calls (iss,started_at);
CREATE INDEX studio_calls_batch ON teaching.studio_provider_calls (iss,batch_key,step);
