-- Original support and feedback forms share the operations journal and row locks.
ALTER TABLE teaching.market_cases ADD COLUMN form jsonb;
CREATE INDEX market_events_case_revision ON teaching.market_events(iss,target_id,revision DESC)
 WHERE note<>'';
CREATE TABLE teaching.market_visits(
 iss text NOT NULL, visit_id uuid NOT NULL, product_id text NOT NULL, version integer NOT NULL,
 source text NOT NULL CHECK(source IN ('分享链接','资源广场')), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,visit_id), FOREIGN KEY(iss,product_id,version) REFERENCES teaching.market_versions
);
CREATE INDEX market_visit_period ON teaching.market_visits(iss,product_id,created_at);
