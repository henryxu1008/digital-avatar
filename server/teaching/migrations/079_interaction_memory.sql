-- Explicit, versioned consent. No historical conversations are imported.
-- Only a pointer to a settled turn is saved; the original text is read after
-- checking current access. An edit is private and cannot modify the receipt.
CREATE TABLE teaching.interaction_consent (
 realm text NOT NULL, iss text NOT NULL, owner_id text NOT NULL, owner_role text NOT NULL,
 since timestamptz, version integer NOT NULL CHECK (version > 0),
 PRIMARY KEY(realm,iss,owner_id,owner_role),
 FOREIGN KEY(iss,owner_id) REFERENCES teaching.accounts,
 CHECK (owner_role IN ('学生端','教师端'))
);
CREATE TABLE teaching.interaction_records (
 realm text NOT NULL, iss text NOT NULL, owner_id text NOT NULL, owner_role text NOT NULL,
 task_id uuid NOT NULL REFERENCES teaching.conversation_tasks, version integer NOT NULL DEFAULT 1,
 created timestamptz NOT NULL DEFAULT clock_timestamp(), changed timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires timestamptz, edited text CHECK (char_length(edited) BETWEEN 1 AND 4000),
 PRIMARY KEY(realm,iss,owner_id,owner_role,task_id),
 FOREIGN KEY(realm,iss,owner_id,owner_role) REFERENCES teaching.interaction_consent
);
CREATE INDEX interaction_records_recent ON teaching.interaction_records(realm,iss,owner_id,owner_role,created DESC,task_id);
