CREATE TABLE teaching.schools (
  iss text PRIMARY KEY,
  timezone text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  source_digest text NOT NULL
);

CREATE TABLE teaching.accounts (
  iss text NOT NULL REFERENCES teaching.schools,
  id text NOT NULL,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('教师端','学生端')),
  enabled boolean NOT NULL,
  PRIMARY KEY (iss,id)
);

CREATE TABLE teaching.classes (
  iss text NOT NULL REFERENCES teaching.schools,
  id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (iss,id)
);

CREATE TABLE teaching.class_members (
  iss text NOT NULL,
  class_id text NOT NULL,
  account_id text NOT NULL,
  PRIMARY KEY (iss,class_id,account_id),
  FOREIGN KEY (iss,class_id) REFERENCES teaching.classes,
  FOREIGN KEY (iss,account_id) REFERENCES teaching.accounts
);

-- One stable, globally unique integer per teaching section, including after
-- unlinking. Keep the campus identifier distinct from the shared course group.
CREATE TABLE teaching.courses (
  course_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  iss text NOT NULL,
  external_id text NOT NULL,
  class_id text NOT NULL,
  course_code text NOT NULL,
  term text NOT NULL,
  group_id text NOT NULL,
  name text NOT NULL,
  linked boolean NOT NULL,
  phase text NOT NULL CHECK (phase IN ('未开始','进行中','已结束')),
  materials text[] NOT NULL,
  roster_version integer NOT NULL CHECK (roster_version > 0),
  bank_version integer NOT NULL CHECK (bank_version > 0),
  roster_digest text NOT NULL,
  bank_digest text NOT NULL,
  UNIQUE (iss,external_id),
  UNIQUE (iss,course_id),
  FOREIGN KEY (iss,class_id) REFERENCES teaching.classes
);

CREATE TABLE teaching.course_teachers (
  iss text NOT NULL,
  course_id integer NOT NULL,
  teacher_id text NOT NULL,
  PRIMARY KEY (course_id,teacher_id),
  FOREIGN KEY (iss,course_id) REFERENCES teaching.courses (iss,course_id),
  FOREIGN KEY (iss,teacher_id) REFERENCES teaching.accounts
);

CREATE TABLE teaching.questions (
  course_id integer NOT NULL REFERENCES teaching.courses,
  id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  enabled boolean NOT NULL,
  question text NOT NULL,
  options jsonb NOT NULL CHECK (jsonb_typeof(options)='array'),
  correct integer NOT NULL CHECK (correct >= 0 AND correct < jsonb_array_length(options)),
  explanation text NOT NULL,
  point text NOT NULL,
  material text,
  PRIMARY KEY (course_id,id)
);

CREATE TABLE teaching.batches (
  id uuid PRIMARY KEY,
  iss text NOT NULL,
  teacher_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (iss,teacher_id) REFERENCES teaching.accounts
);

CREATE TABLE teaching.assignments (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES teaching.batches,
  course_id integer NOT NULL REFERENCES teaching.courses,
  title text NOT NULL,
  kind text NOT NULL DEFAULT '作业' CHECK (kind IN ('作业','测验')),
  paper_version integer NOT NULL DEFAULT 1 CHECK (paper_version > 0),
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array' AND jsonb_array_length(items)>0),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  UNIQUE (batch_id,course_id),
  UNIQUE (id,course_id)
);

CREATE TABLE teaching.works (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id uuid NOT NULL,
  course_id integer NOT NULL,
  student_id text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  status text NOT NULL DEFAULT '待提交' CHECK (status IN ('待提交','待批阅','待发布','已发布')),
  due_at timestamptz,
  submitted_at timestamptz,
  submitted_due_at timestamptz,
  answers jsonb,
  teacher_id text,
  graded_at timestamptz,
  grades jsonb,
  comment text,
  score_units integer CHECK (score_units BETWEEN 0 AND 10000),
  published_by text,
  result_published_at timestamptz,
  UNIQUE (assignment_id,student_id),
  FOREIGN KEY (assignment_id,course_id) REFERENCES teaching.assignments (id,course_id),
  CHECK ((status <> '待提交') = (answers IS NOT NULL AND submitted_at IS NOT NULL)),
  CHECK ((status IN ('待发布','已发布')) = (score_units IS NOT NULL AND graded_at IS NOT NULL AND grades IS NOT NULL)),
  CHECK ((status = '已发布') = (result_published_at IS NOT NULL))
);
CREATE INDEX works_by_course ON teaching.works (course_id,id DESC);
CREATE INDEX works_by_student ON teaching.works (course_id,student_id,id DESC);

CREATE TABLE teaching.receipts (
  iss text NOT NULL,
  actor_id text NOT NULL,
  request_id text NOT NULL,
  actor_role text NOT NULL,
  command_kind text NOT NULL,
  digest text NOT NULL,
  course_ids integer[] NOT NULL,
  work_id integer REFERENCES teaching.works,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (iss,actor_id,request_id),
  FOREIGN KEY (iss,actor_id) REFERENCES teaching.accounts
);
CREATE TABLE teaching.events (
  iss text NOT NULL,
  actor_id text NOT NULL,
  request_id text NOT NULL,
  command_kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (iss,actor_id,request_id),
  FOREIGN KEY (iss,actor_id,request_id) REFERENCES teaching.receipts
);
