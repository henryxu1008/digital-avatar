-- Shared Open API inbox. Preserve millisecond timestamps and the original
-- business keys so a migrated webhook and an HTTP retry share one receipt.
CREATE TABLE teaching.market_open_grants(
 ref text NOT NULL, issuer text NOT NULL, buyer text NOT NULL, role text NOT NULL CHECK(role IN ('教师端','学生端')),
 name text NOT NULL, product text NOT NULL, version integer NOT NULL CHECK(version>0),
 max_calls integer NOT NULL CHECK(max_calls BETWEEN 1 AND 1000),
 key_hash text NOT NULL, suffix text NOT NULL, signing text,
 created_at bigint NOT NULL, expires_at bigint NOT NULL, revoked_at bigint,
 request_id text NOT NULL,
 PRIMARY KEY(issuer,ref), UNIQUE(issuer,buyer,ref), UNIQUE(issuer,key_hash), UNIQUE(issuer,buyer,request_id),
 CHECK(expires_at>created_at AND (revoked_at IS NULL OR signing IS NULL))
);
CREATE INDEX market_open_owner ON teaching.market_open_grants(issuer,buyer,role,created_at DESC);
CREATE TABLE teaching.market_open_events(
 issuer text NOT NULL, buyer text NOT NULL, request_id text NOT NULL, ref text NOT NULL,
 fingerprint text NOT NULL, market_request text NOT NULL, task text,
 created_at bigint NOT NULL, last_seq integer NOT NULL DEFAULT 0, acknowledged integer NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'pending',
 PRIMARY KEY(issuer,buyer,request_id), UNIQUE(issuer,buyer,market_request), UNIQUE(issuer,task),
 FOREIGN KEY(issuer,buyer,ref) REFERENCES teaching.market_open_grants(issuer,buyer,ref),
 CHECK(acknowledged>=0 AND last_seq>=acknowledged)
);
CREATE INDEX market_open_grant_events ON teaching.market_open_events(issuer,ref,created_at);
CREATE TABLE teaching.market_publication_copies(
 issuer text NOT NULL, target text NOT NULL CHECK(target IN ('open','share')), product text NOT NULL,
 version integer NOT NULL CHECK(version>0), revision integer NOT NULL CHECK(revision>0),
 active integer NOT NULL CHECK(active IN (0,1)), projection text NOT NULL,
 PRIMARY KEY(issuer,target,product),
 CHECK(jsonb_typeof(projection::jsonb)='object')
);
