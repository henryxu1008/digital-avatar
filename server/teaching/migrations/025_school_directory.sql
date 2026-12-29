-- The teaching tables remain authoritative. Store no duplicate roster,
-- raw school identifiers from the IdP, or teaching materials in this cursor.
CREATE TABLE teaching.school_sync_policy (
  iss text PRIMARY KEY REFERENCES teaching.schools,
  max_age_seconds integer NOT NULL CHECK (max_age_seconds BETWEEN 60 AND 86400),
  verified_at timestamptz,
  last_digest text,
  instance_started timestamptz,
  database_oid oid,
  relation_oid oid,
  CHECK ((verified_at IS NULL) = (last_digest IS NULL))
);
