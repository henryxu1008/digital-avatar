-- Existing bank entries belong to teachers' assignments. Self-checking with
-- immediate feedback requires an explicit opt-in by the school.
ALTER TABLE teaching.questions ADD COLUMN practice boolean NOT NULL DEFAULT false;

-- Keep immutable versions for receipts, historical progress and FAQ answers.
-- A school import changes only which version is active.
CREATE TABLE teaching.resources (
  course_id integer NOT NULL REFERENCES teaching.courses,
  id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  title text NOT NULL,
  content text NOT NULL,
  enabled boolean NOT NULL,
  PRIMARY KEY (course_id,id,version)
);
CREATE UNIQUE INDEX active_resource ON teaching.resources (course_id,id) WHERE enabled;
CREATE UNIQUE INDEX active_resource_title ON teaching.resources (course_id,title) WHERE enabled;

CREATE TABLE teaching.faqs (
  course_id integer NOT NULL REFERENCES teaching.courses,
  id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  question text NOT NULL,
  normalized text NOT NULL,
  answer text NOT NULL,
  enabled boolean NOT NULL,
  PRIMARY KEY (course_id,id,version)
);
CREATE UNIQUE INDEX active_faq ON teaching.faqs (course_id,id) WHERE enabled;
CREATE UNIQUE INDEX active_faq_question ON teaching.faqs (course_id,normalized) WHERE enabled;

CREATE TABLE teaching.discussions (
  id uuid PRIMARY KEY,
  course_id integer NOT NULL REFERENCES teaching.courses,
  student_id text NOT NULL,
  question text NOT NULL,
  normalized text NOT NULL,
  asked_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  answer text,
  answered_at timestamptz,
  teacher_id text,
  faq_id text,
  faq_version integer,
  gateway_request_id text,
  UNIQUE (course_id,student_id,gateway_request_id),
  FOREIGN KEY (course_id,faq_id,faq_version) REFERENCES teaching.faqs,
  CHECK ((faq_id IS NULL) = (faq_version IS NULL)),
  CHECK ((answer IS NULL) = (answered_at IS NULL)),
  CHECK (num_nonnulls(teacher_id,faq_id,gateway_request_id) = CASE WHEN answer IS NULL THEN 0 ELSE 1 END)
);
CREATE UNIQUE INDEX pending_question ON teaching.discussions (course_id,student_id,normalized) WHERE answer IS NULL;
CREATE INDEX discussions_by_course ON teaching.discussions (course_id,asked_at DESC,id DESC);
CREATE INDEX discussions_by_student ON teaching.discussions (course_id,student_id,asked_at DESC,id DESC);
ALTER TABLE teaching.receipts ADD COLUMN qa_id uuid REFERENCES teaching.discussions;

CREATE TABLE teaching.quiz_attempts (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  course_id integer NOT NULL REFERENCES teaching.courses,
  student_id text NOT NULL,
  question_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  revision integer NOT NULL CHECK (revision > 0),
  question text NOT NULL,
  options jsonb NOT NULL CHECK (jsonb_typeof(options)='array'),
  selected integer NOT NULL CHECK (selected >= 0 AND selected < jsonb_array_length(options)),
  correct integer NOT NULL CHECK (correct >= 0 AND correct < jsonb_array_length(options)),
  explanation text NOT NULL,
  point text NOT NULL,
  material text,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (course_id,student_id,question_id,version,revision)
);
CREATE INDEX attempts_by_question ON teaching.quiz_attempts (course_id,student_id,question_id,created_at DESC,seq DESC);
CREATE INDEX attempts_by_student ON teaching.quiz_attempts (course_id,student_id,created_at DESC,seq DESC);

CREATE TABLE teaching.resource_progress (
  course_id integer NOT NULL,
  student_id text NOT NULL,
  resource_id text NOT NULL,
  version integer NOT NULL,
  progress integer NOT NULL CHECK (progress BETWEEN 0 AND 100),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  completed_at timestamptz,
  PRIMARY KEY (course_id,student_id,resource_id,version),
  FOREIGN KEY (course_id,resource_id,version) REFERENCES teaching.resources,
  CHECK ((progress=100) = (completed_at IS NOT NULL))
);
CREATE INDEX completions_by_course ON teaching.resource_progress (course_id,completed_at) WHERE completed_at IS NOT NULL;
