-- A removed login remains reserved to its original school account. Only the
-- roster importer changes activation and permissions. Never infer a binding
-- for old accounts from a matching name, email address or local identifier.
CREATE TABLE teaching.school_identities (
  iss text NOT NULL,
  account_id text NOT NULL,
  subject_digest bytea NOT NULL CHECK (octet_length(subject_digest)=32),
  active boolean NOT NULL,
  permissions text[] NOT NULL,
  PRIMARY KEY (iss,account_id),
  UNIQUE (iss,subject_digest),
  FOREIGN KEY (iss,account_id) REFERENCES teaching.accounts,
  CHECK (permissions <@ ARRAY['knowledge:manage','experiments:manage','experiments:finalize']),
  CHECK (('experiments:manage'=ANY(permissions))=('experiments:finalize'=ANY(permissions)))
);

-- Keep only the digest of the random session ID. The issuing cluster
-- lifetime, database and table must still match after a clone or restart.
CREATE TABLE teaching.school_sessions (
  iss text NOT NULL,
  session_digest bytea NOT NULL CHECK (octet_length(session_digest)=32),
  account_id text NOT NULL,
  role text NOT NULL,
  permissions text[] NOT NULL,
  expires_at timestamptz NOT NULL,
  instance_started timestamptz NOT NULL DEFAULT pg_postmaster_start_time(),
  database_oid oid NOT NULL,
  relation_oid oid NOT NULL,
  PRIMARY KEY (iss,session_digest),
  FOREIGN KEY (iss,account_id) REFERENCES teaching.school_identities
);
CREATE INDEX school_sessions_account ON teaching.school_sessions(iss,account_id);
CREATE INDEX school_sessions_expiry ON teaching.school_sessions(iss,expires_at);
