CREATE TABLE teaching.market_categories (
 iss text NOT NULL, revision integer NOT NULL CHECK(revision>0), actor text NOT NULL,
 change jsonb NOT NULL, rows jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,revision)
);
CREATE INDEX market_versions_category ON teaching.market_versions(iss,(spec->>'category'))
 WHERE spec->>'category' IS NOT NULL;
