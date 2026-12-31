-- Business identity is separate from the original wire digest / wallet ID.
-- A canonical key is computed from the exact typed question, authorized
-- immutable sources, normalized transport input and selected model revision.
CREATE TABLE teaching.teacher_task_business_refs (
 iss text NOT NULL, teacher_id text NOT NULL, id uuid NOT NULL,course_id integer NOT NULL,
 business_digest text NOT NULL CHECK(business_digest ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(iss,teacher_id,id), UNIQUE(iss,teacher_id,course_id,business_digest),
 FOREIGN KEY(iss,teacher_id,id) REFERENCES teaching.teacher_task_refs,
 FOREIGN KEY(iss,course_id) REFERENCES teaching.courses(iss,course_id)
);
