-- These duties grant no model, knowledge, course or directory privileges.
ALTER TABLE teaching.school_identities
 DROP CONSTRAINT school_identities_permissions_check,
 ADD CONSTRAINT school_identities_permissions_check CHECK (permissions <@ ARRAY[
 'knowledge:manage','experiments:manage','experiments:finalize','credits:manage','products:manage',
 'products:operate','ops:read','safety:manage','content:review','models:manage','open:manage','directory:read',
 'memory:manage','memory:use','voice:manage','payments:manage','payments:finance','courses:read',
 'skills:manage','mcp:manage','sandbox:manage']);
ALTER TABLE teaching.library_versions ADD COLUMN archived boolean NOT NULL DEFAULT false
 CHECK (NOT archived OR (NOT enabled AND visibility='internal' AND entry_count=0));
-- The new head is an immutable version. Receipts are the committed commands
-- themselves. Author, role and request UUID are always bound to the school.
CREATE TABLE teaching.capability_versions (
 iss text NOT NULL, kind text NOT NULL CHECK(kind IN ('mcp','skill','test','categories')),
 id text NOT NULL, revision integer NOT NULL CHECK (revision>0),
 actor text NOT NULL, role text NOT NULL, request_id uuid NOT NULL, digest text NOT NULL,
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (iss,kind,id,revision),
 UNIQUE(iss,actor,role,request_id),
 FOREIGN KEY (iss,actor) REFERENCES teaching.accounts
);
-- A Studio publication is an explicitly role-scoped skill package.
-- All other public assets continue to require a versioned knowledge library.
DO $migration$
DECLARE old_check text;
BEGIN
 SELECT conname INTO STRICT old_check FROM pg_constraint
  WHERE conrelid='teaching.asset_versions'::regclass AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%NOT published%';
 EXECUTE format('ALTER TABLE teaching.asset_versions DROP CONSTRAINT %I',old_check);
END $migration$;
ALTER TABLE teaching.asset_versions ADD CHECK (NOT published OR
 (NOT archived AND status='ready' AND (library_id IS NOT NULL OR
   (file_id IS NOT NULL AND parser='skill-package-v1' AND private_meta->>'kind'='skill'
     AND jsonb_typeof(private_meta->'roles')='array' AND jsonb_array_length(private_meta->'roles') BETWEEN 1 AND 2) IS TRUE)));
ALTER TABLE teaching.avatar_mounts ADD COLUMN mcp jsonb CHECK(jsonb_typeof(mcp)='array' AND jsonb_array_length(mcp)<=100);
CREATE INDEX capability_fresh ON teaching.capability_versions (iss,kind,created_at DESC);
