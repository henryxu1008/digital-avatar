-- One immutable publication, with one independent workflow per recipient.
-- Resource versions are retained on import. Practice questions are updated
-- in place, so a retest needs its own complete copy of the published version.
CREATE TABLE teaching.intervention_batches (
  id uuid PRIMARY KEY,
  course_id integer NOT NULL REFERENCES teaching.courses,
  teacher_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  whole_class boolean NOT NULL,
  kind text NOT NULL CHECK (kind IN ('复习资料','定向答疑')),
  message text NOT NULL CHECK (btrim(message)<>''),
  resource_id text,
  resource_version integer,
  question_id text,
  question_version integer CHECK (question_version>0),
  question text,
  options jsonb,
  correct integer,
  explanation text,
  point text,
  material text,
  UNIQUE (course_id,id),
  FOREIGN KEY (course_id,resource_id,resource_version) REFERENCES teaching.resources,
  CHECK ((resource_id IS NULL)=(resource_version IS NULL)),
  CHECK (num_nonnulls(question_id,question_version,question,options,correct,explanation,point) IN (0,7)),
  CHECK (question_id IS NOT NULL OR material IS NULL),
  CHECK (jsonb_typeof(options)='array' AND correct>=0 AND correct<jsonb_array_length(options))
);
CREATE INDEX interventions_by_time ON teaching.intervention_batches (course_id,created_at DESC,id DESC);

-- The two attempt links and the follow-up chain cannot cross a course or a
-- student, even if different courses use the same campus student numbers.
ALTER TABLE teaching.quiz_attempts ADD UNIQUE (course_id,student_id,id);
CREATE TABLE teaching.interventions (
  id uuid PRIMARY KEY,
  course_id integer NOT NULL,
  batch_id uuid NOT NULL,
  student_id text NOT NULL,
  parent_id uuid UNIQUE,
  baseline_id uuid,
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  accepted_at timestamptz,
  learned_at timestamptz,
  attempt_id uuid UNIQUE,
  feedback text,
  feedback_at timestamptz,
  UNIQUE (batch_id,student_id),
  UNIQUE (course_id,student_id,id),
  FOREIGN KEY (course_id,batch_id) REFERENCES teaching.intervention_batches (course_id,id),
  FOREIGN KEY (course_id,student_id,parent_id) REFERENCES teaching.interventions (course_id,student_id,id),
  FOREIGN KEY (course_id,student_id,baseline_id) REFERENCES teaching.quiz_attempts (course_id,student_id,id),
  FOREIGN KEY (course_id,student_id,attempt_id) REFERENCES teaching.quiz_attempts (course_id,student_id,id),
  CHECK (parent_id<>id),
  CHECK (baseline_id<>attempt_id),
  CHECK (learned_at IS NULL OR accepted_at IS NOT NULL),
  CHECK (attempt_id IS NULL OR learned_at IS NOT NULL),
  CHECK ((feedback IS NULL)=(feedback_at IS NULL)),
  CHECK (feedback IS NULL OR (learned_at IS NOT NULL AND btrim(feedback)<>''))
);
CREATE INDEX pending_interventions ON teaching.interventions (student_id,course_id) WHERE feedback_at IS NULL;

ALTER TABLE teaching.receipts
  ADD COLUMN intervention_batch_id uuid REFERENCES teaching.intervention_batches,
  ADD COLUMN intervention_id uuid REFERENCES teaching.interventions,
  ADD CHECK (num_nonnulls(work_id,qa_id,intervention_batch_id,intervention_id)<=1);
