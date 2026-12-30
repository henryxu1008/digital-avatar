-- Course snapshots already own teaching.resources. These heads never overwrite
-- the directory feed, a classroom experiment, or an immutable library version.
CREATE TABLE teaching.asset_heads (
 iss text NOT NULL,
 id uuid NOT NULL,
 owner_id text NOT NULL,
 owner_role text NOT NULL CHECK (owner_role IN ('学生端','教师端','管理端')),
 kind text NOT NULL CHECK (kind IN ('knowledge','skill','note','voice','workspace','officialAvatar')),
 revision integer NOT NULL CHECK (revision>0),
 PRIMARY KEY (iss,id),
 FOREIGN KEY (iss,owner_id) REFERENCES teaching.accounts
);
CREATE INDEX asset_owner ON teaching.asset_heads (iss,owner_id,owner_role,kind);

CREATE TABLE teaching.asset_versions (
 iss text NOT NULL,
 resource_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision>0),
 author_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 archived boolean NOT NULL,
 title text NOT NULL CHECK (btrim(title)<>'' AND char_length(title)<=120),
 body text NOT NULL CHECK (char_length(body)<=100000),
 file_id uuid,
 library_id uuid,
 library_revision integer,
 run_id uuid REFERENCES teaching.experiment_runs(id),
 published boolean NOT NULL,
 skill_policy text CHECK (skill_policy IS NULL OR (published AND skill_policy ~ '^[a-f0-9]{64}$')),
 indexed boolean NOT NULL,
 indexed_at timestamptz,
 links jsonb NOT NULL CHECK (jsonb_typeof(links)='array' AND jsonb_array_length(links)<=100),
 status text NOT NULL CHECK (status IN ('ready','failed','ocr','media','unsupported')),
 parser text NOT NULL,
 fragment_count integer NOT NULL CHECK (fragment_count BETWEEN 0 AND 512),
 PRIMARY KEY (iss,resource_id,revision),
 FOREIGN KEY (iss,author_id) REFERENCES teaching.accounts,
 FOREIGN KEY (iss,resource_id) REFERENCES teaching.asset_heads,
 FOREIGN KEY (iss,file_id) REFERENCES teaching.resource_files(iss,id),
 FOREIGN KEY (iss,library_id,library_revision) REFERENCES teaching.library_versions,
 CHECK ((library_id IS NULL)=(library_revision IS NULL)),
 CHECK (NOT published OR (NOT archived AND library_id IS NOT NULL AND status='ready')),
 CHECK (NOT indexed OR (NOT archived AND indexed_at IS NOT NULL AND fragment_count>0))
);
CREATE INDEX asset_version_files ON teaching.asset_versions(iss,file_id) WHERE file_id IS NOT NULL;
CREATE INDEX asset_library ON teaching.asset_versions(iss,library_id,library_revision) WHERE library_id IS NOT NULL;
CREATE TRIGGER immutable_asset_versions BEFORE UPDATE OR DELETE ON teaching.asset_versions
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();

-- Derived chunks can be retired without mutating the version or its original.
CREATE TABLE teaching.asset_fragments (
 iss text NOT NULL,
 resource_id uuid NOT NULL,
 revision integer NOT NULL,
 ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 512),
 fragment jsonb NOT NULL CHECK (jsonb_typeof(fragment)='object'),
 PRIMARY KEY (iss,resource_id,revision,ordinal),
 FOREIGN KEY (iss,resource_id,revision) REFERENCES teaching.asset_versions
);

-- Serialize on the avatar row. Keep old pins for reconciliation, never follow
-- a pointer to a different revision when a source is replaced or withdrawn.
CREATE TABLE teaching.avatar_mounts (
 iss text NOT NULL,
 avatar_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision>0),
 avatar_revision integer NOT NULL,
 links jsonb NOT NULL CHECK (jsonb_typeof(links)='array' AND jsonb_array_length(links)<=100),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (iss,avatar_id,revision),
 FOREIGN KEY (iss,avatar_id,avatar_revision) REFERENCES teaching.avatar_revisions
);
CREATE TRIGGER immutable_avatar_mounts BEFORE UPDATE OR DELETE ON teaching.avatar_mounts
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();

CREATE TABLE teaching.resource_receipts (
 iss text NOT NULL,
 actor_id text NOT NULL,
 actor_role text NOT NULL,
 request_id uuid NOT NULL,
 digest text NOT NULL,
 resource_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('resource','resourceArchive','resourceRestore','mount')),
 revision integer NOT NULL CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (iss,actor_id,actor_role,request_id),
 FOREIGN KEY (iss,actor_id) REFERENCES teaching.accounts
);
CREATE TRIGGER immutable_resource_receipts BEFORE UPDATE OR DELETE ON teaching.resource_receipts
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
