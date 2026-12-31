-- A viewer's aliases, stars and archive flags are not messages. Changing one
-- must never invalidate somebody else's in-flight message or rename their room.
ALTER TABLE teaching.conversation_members
 ADD COLUMN favorite boolean NOT NULL DEFAULT false,
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN display_title text,
 ADD COLUMN preference_revision integer NOT NULL DEFAULT 1;

ALTER TABLE teaching.school_identities
 DROP CONSTRAINT school_identities_permissions_check,
 ADD CONSTRAINT school_identities_permissions_check CHECK (permissions <@ ARRAY[
 'knowledge:manage','experiments:manage','experiments:finalize','credits:manage','products:manage',
 'products:operate','ops:read','safety:manage','content:review','models:manage','open:manage','directory:read',
 'memory:manage','memory:use','voice:manage','payments:manage','payments:finance','courses:read']);
