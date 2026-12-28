-- The gateway owns the 24-hour inference receipt. Keep only its lookup
-- metadata and the bound paper here, never a second copy of student text.
CREATE TABLE teaching.assignment_review_requests (
  iss text NOT NULL,
  teacher_id text NOT NULL,
  request_id uuid NOT NULL,
  course_id integer NOT NULL,
  assignment_id uuid NOT NULL,
  work_id integer NOT NULL REFERENCES teaching.works,
  work_revision integer NOT NULL CHECK (work_revision>0),
  paper_version integer NOT NULL CHECK (paper_version>0),
  item_ids uuid[] NOT NULL CHECK (cardinality(item_ids) BETWEEN 1 AND 100),
  model_id bigint NOT NULL CHECK (model_id BETWEEN 1 AND 9007199254740991),
  model_revision bigint NOT NULL CHECK (model_revision BETWEEN 1 AND 9007199254740991),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  replaces uuid,
  replaced_at timestamptz,
  PRIMARY KEY (iss,teacher_id,request_id),
  FOREIGN KEY (iss,teacher_id) REFERENCES teaching.accounts,
  FOREIGN KEY (iss,course_id) REFERENCES teaching.courses (iss,course_id),
  FOREIGN KEY (assignment_id,course_id) REFERENCES teaching.assignments (id,course_id),
  FOREIGN KEY (iss,teacher_id,replaces) REFERENCES teaching.assignment_review_requests
);
-- Expiry never frees a slot. Only explicit replacement may create another
-- billable request for the same input and configuration.
CREATE UNIQUE INDEX current_assignment_review ON teaching.assignment_review_requests
  (iss,teacher_id,work_id,work_revision,paper_version,digest) WHERE replaced_at IS NULL;
CREATE INDEX recent_assignment_reviews ON teaching.assignment_review_requests
  (iss,teacher_id,work_id,work_revision,paper_version,created_at DESC,request_id DESC) WHERE replaced_at IS NULL;
