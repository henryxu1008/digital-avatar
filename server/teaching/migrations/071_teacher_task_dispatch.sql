-- Preserve an irreversible dispatch boundary independently of Redis leases.
CREATE TABLE teaching.teacher_task_dispatches (
 iss text NOT NULL, teacher_id text NOT NULL, id uuid NOT NULL,
 dispatched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,teacher_id,id),FOREIGN KEY(iss,teacher_id,id) REFERENCES teaching.teacher_task_refs
);
-- Earlier registrations cannot prove that transport was never started.
INSERT INTO teaching.teacher_task_dispatches(iss,teacher_id,id,dispatched_at)
 SELECT iss,teacher_id,id,created_at FROM teaching.teacher_task_refs;
-- The exact settled receipt determines the allowed original quiz item indexes.
CREATE TABLE teaching.teacher_task_quiz_counts (
 iss text NOT NULL, teacher_id text NOT NULL, id uuid NOT NULL,
 quiz_count integer NOT NULL CHECK(quiz_count BETWEEN 0 AND 10),
 PRIMARY KEY(iss,teacher_id,id),FOREIGN KEY(iss,teacher_id,id) REFERENCES teaching.teacher_task_settlements
);
-- IDs and digest only: never store a duplicate student's question here.
CREATE TABLE teaching.teacher_task_qa (
 iss text NOT NULL,teacher_id text NOT NULL,id uuid NOT NULL,
 request_ids uuid[] NOT NULL CHECK(cardinality(request_ids) BETWEEN 1 AND 1000),
 question_digest text NOT NULL CHECK(question_digest ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(iss,teacher_id,id), FOREIGN KEY(iss,teacher_id,id) REFERENCES teaching.teacher_task_refs
);
