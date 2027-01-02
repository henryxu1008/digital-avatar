-- A private teacher draft does not itself publish any student content.
CREATE TABLE teaching.personal_flashcard_drafts (
 iss text NOT NULL, teacher_id text NOT NULL, task_id uuid NOT NULL REFERENCES teaching.conversation_tasks,
 revision integer NOT NULL CHECK(revision > 0), draft jsonb NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,teacher_id,task_id),
 FOREIGN KEY(iss,teacher_id) REFERENCES teaching.accounts
);
-- Append-only class publications. New edits to a draft are deliberately not visible
-- to students until the teacher explicitly publishes another immutable version.
CREATE TABLE teaching.flashcard_publications (
 iss text NOT NULL, teacher_id text NOT NULL, task_id uuid NOT NULL, version integer NOT NULL CHECK(version > 0),
 request_id uuid NOT NULL, checksum text NOT NULL,
 source jsonb NOT NULL, source_roster_version integer, draft_revision integer NOT NULL CHECK(draft_revision >= 0),
 target_courses integer[] NOT NULL, target_pins jsonb NOT NULL, output jsonb,
 removed boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,teacher_id,task_id,version),
 UNIQUE(iss,teacher_id,request_id),
 FOREIGN KEY(iss,teacher_id) REFERENCES teaching.accounts,
 CHECK ((removed AND output IS NULL) OR
   (NOT removed AND output IS NOT NULL AND cardinality(target_courses)>0))
);
CREATE INDEX flashcard_publication_targets ON teaching.flashcard_publications USING gin(target_courses);

CREATE TRIGGER immutable_flashcard_publications BEFORE UPDATE OR DELETE ON teaching.flashcard_publications
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
