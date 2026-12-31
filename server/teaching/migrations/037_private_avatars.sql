-- Ownership is scoped exactly like a personal library. Binding a legacy
-- source does not grant access to its original project or any attachments.
CREATE TABLE teaching.avatars (
  iss text NOT NULL,
  id uuid NOT NULL,
  owner_id text NOT NULL,
  owner_role text NOT NULL CHECK (owner_role IN ('学生端','教师端')),
  revision integer NOT NULL CHECK (revision > 0),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  source_space text,
  legacy_id bigint,
  source_digest text,
  PRIMARY KEY (iss,id),
  FOREIGN KEY (iss,owner_id) REFERENCES teaching.accounts,
  UNIQUE (iss,owner_id,owner_role,source_space,legacy_id),
  CHECK ((source_space IS NULL AND legacy_id IS NULL AND source_digest IS NULL) OR
         (source_space IS NOT NULL AND source_space ~ '^[0-9a-f]{64}$' AND
          legacy_id IS NOT NULL AND legacy_id BETWEEN 1 AND 9007199254740991 AND
          source_digest IS NOT NULL AND source_digest ~ '^[0-9a-f]{64}$'))
);
-- The oldest active object is primary. This ordering does not change on edits.
CREATE INDEX avatars_by_owner ON teaching.avatars (iss,owner_id,owner_role,archived,created_at,id);

CREATE TABLE teaching.avatar_revisions (
  iss text NOT NULL,
  avatar_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  archived boolean NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 60),
  intro text NOT NULL CHECK (char_length(intro) <= 300),
  identity text NOT NULL CHECK (char_length(identity) <= 1000),
  style text NOT NULL CHECK (char_length(style) <= 1000),
  values_text text NOT NULL CHECK (char_length(values_text) <= 1000),
  boundaries text NOT NULL CHECK (char_length(boundaries) <= 1000),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (iss,avatar_id,revision),
  FOREIGN KEY (iss,avatar_id) REFERENCES teaching.avatars
);
CREATE TRIGGER immutable_avatar_revisions BEFORE UPDATE OR DELETE ON teaching.avatar_revisions
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();

CREATE TABLE teaching.avatar_receipts (
  iss text NOT NULL,
  actor_id text NOT NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('学生端','教师端')),
  request_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('create','save','archive','restore')),
  digest text NOT NULL,
  avatar_id uuid NOT NULL,
  revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (iss,actor_id,actor_role,request_id),
  FOREIGN KEY (iss,actor_id) REFERENCES teaching.accounts,
  FOREIGN KEY (iss,avatar_id,revision) REFERENCES teaching.avatar_revisions
    DEFERRABLE INITIALLY DEFERRED
);
CREATE TRIGGER immutable_avatar_receipts BEFORE UPDATE OR DELETE ON teaching.avatar_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
