-- Only locate the existing gateway receipt. No copy of a student's work,
-- course excerpt, model response, credentials, or parallel wallet.
CREATE TABLE teaching.teacher_task_refs (
 iss text NOT NULL, teacher_id text NOT NULL, course_id integer NOT NULL,
 id uuid NOT NULL, mode text NOT NULL CHECK(mode IN ('备课','出题','批阅','答疑')),
 model_id bigint NOT NULL CHECK(model_id BETWEEN 1 AND 9007199254740991),
 model_revision bigint NOT NULL CHECK(model_revision BETWEEN 1 AND 9007199254740991),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 sources jsonb NOT NULL CHECK(jsonb_typeof(sources)='array' AND jsonb_array_length(sources) BETWEEN 1 AND 16),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,teacher_id,id),
 UNIQUE(iss,teacher_id,course_id,digest),
 FOREIGN KEY(iss,teacher_id) REFERENCES teaching.accounts,
 FOREIGN KEY(iss,course_id) REFERENCES teaching.courses(iss,course_id)
);
-- A non-content witness of an already-committed gateway receipt, not a second ledger.
CREATE TABLE teaching.teacher_task_settlements (
 iss text NOT NULL, teacher_id text NOT NULL, id uuid NOT NULL,
 PRIMARY KEY(iss,teacher_id,id), FOREIGN KEY(iss,teacher_id,id) REFERENCES teaching.teacher_task_refs
);
CREATE TABLE teaching.teacher_task_quiz_refs (
 iss text NOT NULL,teacher_id text NOT NULL,task_id uuid NOT NULL,quiz_id text NOT NULL,
 PRIMARY KEY(iss,quiz_id),FOREIGN KEY(iss,teacher_id,task_id) REFERENCES teaching.teacher_task_settlements(iss,teacher_id,id)
);
CREATE INDEX teacher_task_history ON teaching.teacher_task_refs(iss,teacher_id,course_id,created_at DESC,id DESC);
