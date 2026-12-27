-- Match the existing wallet's 1/10000 point unit without rounding inputs.
CREATE DOMAIN teaching.experiment_points AS numeric
  CHECK (VALUE BETWEEN 0 AND 1000000 AND VALUE=trunc(VALUE,4));

-- Templates are editable by their owner. Each assignment carries an
-- independent copy of the instructions and acceptance criteria.
CREATE TABLE teaching.experiment_templates (
  id text PRIMARY KEY,
  course_id integer NOT NULL REFERENCES teaching.courses,
  owner_id text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  title text NOT NULL,
  reference_text text NOT NULL,
  guide text NOT NULL,
  acceptance text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  official boolean NOT NULL DEFAULT false,
  reward_points teaching.experiment_points NOT NULL DEFAULT 0,
  teacher_reward_points teaching.experiment_points NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK (official OR teacher_reward_points=0)
);
CREATE INDEX experiment_templates_by_course ON teaching.experiment_templates (course_id,updated_at DESC,id);

CREATE TABLE teaching.experiment_assignments (
  id uuid PRIMARY KEY,
  course_id integer NOT NULL REFERENCES teaching.courses,
  template_id text NOT NULL,
  template_version integer NOT NULL CHECK (template_version>0),
  teacher_id text NOT NULL,
  title text NOT NULL,
  reference_text text NOT NULL,
  guide text NOT NULL,
  acceptance text NOT NULL,
  due_at timestamptz NOT NULL,
  whole_class boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  official boolean NOT NULL DEFAULT false,
  reward_points teaching.experiment_points NOT NULL DEFAULT 0,
  teacher_reward_points teaching.experiment_points NOT NULL DEFAULT 0,
  UNIQUE (course_id,id),
  CHECK (official OR teacher_reward_points=0)
);
CREATE INDEX experiments_by_time ON teaching.experiment_assignments (course_id,created_at DESC,id);
CREATE INDEX experiments_by_deadline ON teaching.experiment_assignments (course_id,template_id,due_at);
CREATE UNIQUE INDEX funded_experiment_by_teacher ON teaching.experiment_assignments (course_id,teacher_id,template_id)
  WHERE official AND (reward_points>0 OR teacher_reward_points>0);

CREATE TABLE teaching.experiment_runs (
  id uuid PRIMARY KEY,
  course_id integer NOT NULL,
  assignment_id uuid NOT NULL,
  student_id text NOT NULL,
  status text NOT NULL DEFAULT '待开始' CHECK (status IN ('待开始','进行中','待验收','待平台终验','需补充','已验收')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  started_at timestamptz,
  round integer NOT NULL DEFAULT 0 CHECK (round>=0),
  UNIQUE (assignment_id,student_id),
  FOREIGN KEY (course_id,assignment_id) REFERENCES teaching.experiment_assignments (course_id,id),
  CHECK ((status='待开始')=(started_at IS NULL)),
  CHECK ((status IN ('待开始','进行中'))=(round=0))
);
CREATE INDEX experiments_by_student ON teaching.experiment_runs (course_id,student_id,assignment_id);
CREATE INDEX experiments_by_status ON teaching.experiment_runs (course_id,status,assignment_id);

-- Revision changes with workflow steps or Q&A. Round changes only when a new
-- submission is accepted. Files and reviews retain the precise submitted round.
CREATE TABLE teaching.experiment_submissions (
  run_id uuid NOT NULL REFERENCES teaching.experiment_runs,
  round integer NOT NULL CHECK (round>0),
  result text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence)='array'),
  submitted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (run_id,round)
);
CREATE TABLE teaching.experiment_attachments (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  round integer NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 4),
  name text NOT NULL,
  mime_type text NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880),
  UNIQUE (run_id,round,position),
  FOREIGN KEY (run_id,round) REFERENCES teaching.experiment_submissions
);
CREATE TABLE teaching.experiment_reviews (
  run_id uuid NOT NULL,
  round integer NOT NULL,
  stage text NOT NULL CHECK (stage IN ('teacher','platform')),
  passed boolean NOT NULL,
  feedback text NOT NULL,
  reviewer_id text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (run_id,round,stage),
  FOREIGN KEY (run_id,round) REFERENCES teaching.experiment_submissions
);
CREATE TABLE teaching.experiment_questions (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES teaching.experiment_runs,
  question text NOT NULL,
  asked_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  answer text,
  answered_at timestamptz,
  answered_by text,
  CHECK (num_nonnulls(answer,answered_at,answered_by) IN (0,3))
);
CREATE INDEX experiment_questions_by_run ON teaching.experiment_questions (run_id,asked_at,id);

ALTER TABLE teaching.receipts
  ADD COLUMN experiment_run_id uuid REFERENCES teaching.experiment_runs,
  ADD COLUMN experiment_assignment_id uuid REFERENCES teaching.experiment_assignments,
  ADD COLUMN experiment_template_id text REFERENCES teaching.experiment_templates,
  ADD CHECK (num_nonnulls(work_id,qa_id,intervention_batch_id,intervention_id,
    experiment_run_id,experiment_assignment_id,experiment_template_id)<=1);

ALTER TABLE teaching.accounts DROP CONSTRAINT accounts_role_check,
  ADD CONSTRAINT accounts_role_check CHECK (role IN ('教师端','学生端','管理端'));

-- Append the obligation in the same transaction as platform acceptance.
-- Only the wallet delivery worker sets credited_at.
CREATE TABLE teaching.experiment_rewards (
  id text PRIMARY KEY,
  iss text NOT NULL,
  course_id integer NOT NULL,
  assignment_id uuid NOT NULL,
  run_id uuid UNIQUE REFERENCES teaching.experiment_runs,
  recipient_id text NOT NULL,
  payer_id text,
  points teaching.experiment_points NOT NULL CHECK (points>0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  last_attempt_at timestamptz,
  credited_at timestamptz,
  FOREIGN KEY (iss,course_id) REFERENCES teaching.courses (iss,course_id),
  FOREIGN KEY (course_id,assignment_id) REFERENCES teaching.experiment_assignments (course_id,id),
  FOREIGN KEY (iss,recipient_id) REFERENCES teaching.accounts (iss,id),
  FOREIGN KEY (iss,payer_id) REFERENCES teaching.accounts (iss,id),
  CHECK (payer_id IS NULL OR (run_id IS NOT NULL AND payer_id<>recipient_id))
);
CREATE UNIQUE INDEX experiment_assignment_bonus ON teaching.experiment_rewards (assignment_id) WHERE run_id IS NULL;
CREATE INDEX experiment_pending_rewards ON teaching.experiment_rewards (iss,last_attempt_at NULLS FIRST,created_at)
  WHERE credited_at IS NULL;
