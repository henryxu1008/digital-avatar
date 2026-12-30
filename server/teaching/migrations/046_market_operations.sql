-- A verified contact is a separate principal. It cannot join the school roster.
CREATE TABLE teaching.market_visitors (
 iss text NOT NULL REFERENCES teaching.schools, id text NOT NULL,
 contact_digest bytea NOT NULL CHECK(octet_length(contact_digest)=32),
 permissions text[] NOT NULL DEFAULT ARRAY['browse'],
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,id), UNIQUE(iss,contact_digest),
 CHECK(permissions <@ ARRAY['browse','lead','invoke']),
 CHECK(cardinality(permissions)=0 OR 'browse'=ANY(permissions))
);
ALTER TABLE teaching.conversations
 ADD COLUMN guest_owner text GENERATED ALWAYS AS (CASE WHEN owner_role='访客端' THEN owner_id END) STORED,
 ADD FOREIGN KEY(iss,guest_owner) REFERENCES teaching.market_visitors;
CREATE TABLE teaching.market_visitor_sessions (
 iss text NOT NULL, digest text NOT NULL CHECK(char_length(digest)=64),
 visitor_id text NOT NULL, expires_at timestamptz NOT NULL,
 instance_started timestamptz NOT NULL DEFAULT pg_postmaster_start_time(),
 database_oid oid NOT NULL, relation_oid oid NOT NULL,
 PRIMARY KEY(iss,digest),
 FOREIGN KEY(iss,visitor_id) REFERENCES teaching.market_visitors
);
CREATE INDEX market_visitor_logins ON teaching.market_visitor_sessions (iss,visitor_id);
CREATE INDEX market_visitor_expiry ON teaching.market_visitor_sessions (iss,expires_at);

-- Immutable content and source proof. Updates change only the state and
-- responsible person, with a corresponding immutable event in the same commit.
CREATE TABLE teaching.market_cases (
 iss text NOT NULL REFERENCES teaching.schools, id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('lead','review','work','ticket','appeal','announcement','training')),
 owner_id text NOT NULL, owner_role text NOT NULL, product_id text, version integer,
 task_id uuid REFERENCES teaching.market_calls, stars smallint, lab jsonb,
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 2000),
 status text NOT NULL CHECK(status IN ('pending','published','rejected','open','following','closed','withdrawn',
   'quoted','running','delivered','refunded')),
 assignee text, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,id), FOREIGN KEY(iss,product_id,version) REFERENCES teaching.market_versions,
 CHECK((product_id IS NULL)=(version IS NULL)),
 CHECK((kind IN ('work','review') OR (kind='training' AND status IN ('running','delivered','refunded')))=(task_id IS NOT NULL)),
 CHECK((kind='training')=(lab IS NOT NULL)),
 CHECK((kind='review')=(stars IS NOT NULL)), CHECK(stars BETWEEN 1 AND 5),
 CHECK((kind IN ('work','review','lead','training'))=(product_id IS NOT NULL)),
 UNIQUE(iss,kind,task_id)
);
CREATE INDEX market_case_feed ON teaching.market_cases (iss,product_id,version,created_at DESC,id);
CREATE INDEX market_case_owner ON teaching.market_cases (iss,owner_id,owner_role,created_at DESC,id);
CREATE INDEX market_case_queue ON teaching.market_cases (iss,kind,status,updated_at);
CREATE TABLE teaching.market_events (
 iss text NOT NULL REFERENCES teaching.schools, request_id uuid NOT NULL, actor text NOT NULL, role text NOT NULL,
 digest text NOT NULL CHECK(char_length(digest)=64), action text NOT NULL,
 target_id text NOT NULL, revision integer NOT NULL CHECK(revision>0), state text NOT NULL, note text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,actor,role,request_id), UNIQUE(iss,target_id,revision)
);
CREATE INDEX market_event_history ON teaching.market_events (iss,created_at DESC);
CREATE TRIGGER immutable_market_events BEFORE UPDATE OR DELETE ON teaching.market_events
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();

-- One sample per issuer and UTC minute across all application processes.
CREATE TABLE teaching.market_health (
 iss text NOT NULL REFERENCES teaching.schools, sampled_at timestamptz NOT NULL,
 blocked integer NOT NULL, uncertain integer NOT NULL, delivery integer NOT NULL, overdue integer NOT NULL,
 PRIMARY KEY(iss,sampled_at)
);
