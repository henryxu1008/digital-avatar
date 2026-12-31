-- The reconciliation operator alone inserts frozen snapshots. The web role
-- can read them but cannot clear a discrepancy or rewrite old postings.
CREATE TABLE teaching.wallet_audits (
 iss text NOT NULL,
 run_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 ok boolean NOT NULL,
 block_all boolean NOT NULL,
 blocked_accounts text[] NOT NULL,
 report jsonb NOT NULL,
 PRIMARY KEY (iss,run_id)
);
CREATE INDEX wallet_last_run ON teaching.wallet_audits(iss,created_at DESC);
CREATE TABLE teaching.wallet_shadow_entries (
 iss text NOT NULL,
 run_id uuid NOT NULL,
 account_id text NOT NULL,
 source text NOT NULL,
 position bigint NOT NULL,
 business_id text NOT NULL,
 kind text NOT NULL,
 actor text,
 delta_units bigint NOT NULL,
 usage_units bigint NOT NULL,
 digest text NOT NULL,
 detail jsonb NOT NULL,
 PRIMARY KEY(iss,run_id,account_id,source,position),
 FOREIGN KEY(iss,run_id) REFERENCES teaching.wallet_audits DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX wallet_history ON teaching.wallet_shadow_entries(iss,run_id,business_id) WHERE source='account' AND kind='grant';
CREATE INDEX wallet_receipts ON teaching.wallet_shadow_entries(iss,business_id,kind);

-- A head is a comparison point for Redis, never a source for automatic
-- credits. The bootstrap operator may insert missing heads only.
CREATE TABLE teaching.wallet_heads (
 iss text NOT NULL,
 account_id text NOT NULL,
 available bigint NOT NULL CHECK(available>=0),
 held bigint NOT NULL CHECK(held>=0),
 initial_total bigint NOT NULL DEFAULT 0 CHECK(initial_total>=0),
 version uuid,
 PRIMARY KEY(iss,account_id)
);
CREATE TABLE teaching.wallet_intents (
 iss text NOT NULL,
 attempt uuid NOT NULL,
 operation_key text NOT NULL,
 kind text NOT NULL,
 business_id text NOT NULL,
 metadata jsonb NOT NULL,
 account_ids text[] NOT NULL CHECK(cardinality(account_ids)>0),
 digest text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,attempt)
);
CREATE INDEX wallet_business ON teaching.wallet_intents(iss,operation_key);
CREATE INDEX wallet_accounts ON teaching.wallet_intents USING gin(account_ids);
CREATE INDEX wallet_ai_marker ON teaching.wallet_intents(iss,(metadata->'ai'->>'key'));
CREATE INDEX wallet_pending ON teaching.wallet_intents(iss,created_at);
CREATE TABLE teaching.wallet_confirmations (
 iss text NOT NULL,
 attempt uuid NOT NULL,
 proof_digest text NOT NULL,
 posted_key text,
 applied boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,attempt),
 UNIQUE(iss,posted_key),
 FOREIGN KEY(iss,attempt) REFERENCES teaching.wallet_intents
);
CREATE TABLE teaching.wallet_entries (
 iss text NOT NULL,
 attempt uuid NOT NULL,
 sequence integer NOT NULL,
 account_id text NOT NULL,
 available_delta bigint NOT NULL,
 held_delta bigint NOT NULL,
 delta_units bigint GENERATED ALWAYS AS (available_delta + held_delta) STORED,
 usage_units bigint NOT NULL DEFAULT 0,
 source text,
 course_id integer,
 PRIMARY KEY(iss,attempt,sequence),
 UNIQUE(iss,attempt,account_id),
 FOREIGN KEY(iss,attempt) REFERENCES teaching.wallet_confirmations
);
CREATE INDEX wallet_statement ON teaching.wallet_entries(iss,account_id);
