-- User messages and the dispatch intent become visible together. Neither
-- replay nor subscription creates an attempt. Never queue a bearer token.
CREATE TABLE teaching.conversations (
 iss text NOT NULL, id uuid NOT NULL, owner_id text NOT NULL, owner_role text NOT NULL,
 title text NOT NULL, course_id integer REFERENCES teaching.courses, discussion_id uuid REFERENCES teaching.discussions,
 is_group boolean NOT NULL, revision integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,id), FOREIGN KEY(iss,owner_id) REFERENCES teaching.accounts,
 CHECK (NOT is_group OR (course_id IS NOT NULL AND discussion_id IS NULL))
);
CREATE TABLE teaching.conversation_members (
 iss text NOT NULL, room_id uuid NOT NULL, account_id text NOT NULL, role text NOT NULL,
 removed_at timestamptz, PRIMARY KEY(iss,room_id,account_id),
 FOREIGN KEY(iss,room_id) REFERENCES teaching.conversations, FOREIGN KEY(iss,account_id) REFERENCES teaching.accounts
);
CREATE INDEX active_conversation_members ON teaching.conversation_members(iss,account_id,role) WHERE removed_at IS NULL;
CREATE TABLE teaching.conversation_tasks (
 id uuid PRIMARY KEY, iss text NOT NULL, room_id uuid NOT NULL, author_id text NOT NULL, author_role text NOT NULL,
 course_id integer REFERENCES teaching.courses, session_ref bytea, expires_at timestamptz,
 plan jsonb NOT NULL, message_seq integer NOT NULL, status text NOT NULL DEFAULT 'queued',
 created_at timestamptz NOT NULL DEFAULT now(), lease uuid, lease_until timestamptz,
 dispatched_at timestamptz, request_digest text, points numeric, references_used jsonb,
 delivery_pending boolean NOT NULL DEFAULT false,
 FOREIGN KEY(iss,room_id,author_id) REFERENCES teaching.conversation_members,
 UNIQUE(iss,room_id,message_seq), UNIQUE(iss,room_id,id),
 CHECK(status IN ('queued','running','uncertain','failed','completed','revoked')),
 CHECK((dispatched_at IS NULL)=(request_digest IS NULL)),
 CHECK(points IS NULL OR points>=0)
);
CREATE INDEX conversation_queue ON teaching.conversation_tasks(iss,lease_until,created_at)
 WHERE status IN ('queued','running','uncertain');
CREATE UNIQUE INDEX conversation_active ON teaching.conversation_tasks(iss,room_id)
 WHERE status IN ('queued','running');
CREATE TABLE teaching.conversation_messages (
 iss text NOT NULL, room_id uuid NOT NULL, seq integer NOT NULL, role text NOT NULL CHECK(role IN ('user','assistant')),
 author_id text NOT NULL, body text NOT NULL, task_id uuid, attachments jsonb NOT NULL DEFAULT '[]',
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(iss,room_id,seq),
 FOREIGN KEY(iss,room_id,author_id) REFERENCES teaching.conversation_members,
 FOREIGN KEY(iss,room_id,task_id) REFERENCES teaching.conversation_tasks(iss,room_id,id), UNIQUE(task_id,role)
);
CREATE TABLE teaching.conversation_events (
 task_id uuid NOT NULL REFERENCES teaching.conversation_tasks, seq integer NOT NULL,
 kind text NOT NULL, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(task_id,seq)
);
CREATE TABLE teaching.conversation_receipts (
 iss text NOT NULL, actor_id text NOT NULL, actor_role text NOT NULL, request_id uuid NOT NULL, digest text NOT NULL,
 room_id uuid NOT NULL, revision integer NOT NULL, task_id uuid, PRIMARY KEY(iss,actor_id,actor_role,request_id),
 FOREIGN KEY(iss,room_id,actor_id) REFERENCES teaching.conversation_members,
 FOREIGN KEY(iss,room_id,task_id) REFERENCES teaching.conversation_tasks(iss,room_id,id)
);
CREATE TRIGGER immutable_conversation_messages BEFORE UPDATE OR DELETE ON teaching.conversation_messages
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_conversation_events BEFORE UPDATE OR DELETE ON teaching.conversation_events
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_conversation_receipts BEFORE UPDATE OR DELETE ON teaching.conversation_receipts
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
