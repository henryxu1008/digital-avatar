-- A library belongs to one school. Personal ownership includes the role so a
-- reassigned campus ID cannot bring a student library into a teacher account.
CREATE TABLE teaching.libraries (
  id uuid PRIMARY KEY,
  iss text NOT NULL REFERENCES teaching.schools,
  scope text NOT NULL CHECK (scope IN ('personal','official')),
  owner_id text,
  owner_role text,
  revision integer NOT NULL CHECK (revision > 0),
  UNIQUE (iss,id),
  FOREIGN KEY (iss,owner_id) REFERENCES teaching.accounts,
  CHECK ((scope='official' AND owner_id IS NULL AND owner_role IS NULL) OR
         (scope='personal' AND owner_id IS NOT NULL AND owner_role IS NOT NULL
          AND owner_role IN ('学生端','教师端')))
);
CREATE INDEX libraries_by_owner ON teaching.libraries (iss,scope,owner_role,owner_id);

-- Publication settings, entries and the graph form one ordered snapshot.
-- Compute list counts once, without reading document bodies on every page.
CREATE TABLE teaching.library_versions (
  iss text NOT NULL,
  library_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  author_id text NOT NULL,
  author text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  restored_from integer CHECK (restored_from < revision),
  name text NOT NULL CHECK (btrim(name) <> ''),
  intro text NOT NULL,
  enabled boolean NOT NULL,
  visibility text NOT NULL CHECK (visibility IN ('public','internal')),
  entries jsonb NOT NULL CHECK (jsonb_typeof(entries)='array'),
  entities jsonb NOT NULL CHECK (jsonb_typeof(entities)='array'),
  relations jsonb NOT NULL CHECK (jsonb_typeof(relations)='array'),
  entry_count integer GENERATED ALWAYS AS (jsonb_array_length(entries)) STORED,
  enabled_entry_count integer GENERATED ALWAYS AS
    (jsonb_array_length(jsonb_path_query_array(entries,'$[*] ? (@.enabled == true)'))) STORED,
  entity_count integer GENERATED ALWAYS AS (jsonb_array_length(entities)) STORED,
  relation_count integer GENERATED ALWAYS AS (jsonb_array_length(relations)) STORED,
  PRIMARY KEY (iss,library_id,revision),
  FOREIGN KEY (iss,library_id) REFERENCES teaching.libraries (iss,id),
  FOREIGN KEY (iss,author_id) REFERENCES teaching.accounts,
  FOREIGN KEY (iss,library_id,restored_from) REFERENCES teaching.library_versions
);
CREATE TRIGGER immutable_library_versions BEFORE UPDATE OR DELETE ON teaching.library_versions
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();

-- A receipt also records the actor and operation. Its version FK is deferred
-- so the same transaction can claim a request before creating the library.
CREATE TABLE teaching.library_receipts (
  iss text NOT NULL,
  actor_id text NOT NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('学生端','教师端','管理端')),
  request_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('create','save','restore')),
  digest text NOT NULL,
  library_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (iss,actor_id,actor_role,request_id),
  FOREIGN KEY (iss,actor_id) REFERENCES teaching.accounts,
  FOREIGN KEY (iss,library_id,revision) REFERENCES teaching.library_versions
    DEFERRABLE INITIALLY DEFERRED
);
CREATE TRIGGER immutable_library_receipts BEFORE UPDATE OR DELETE ON teaching.library_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
