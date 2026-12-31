-- Open projects belong to the school. A claim pins the exact published
-- version, including terms and reward, independently of course assignments.
CREATE TABLE teaching.open_projects (
 iss text NOT NULL, id uuid NOT NULL, revision integer NOT NULL CHECK (revision>0),
 editor text NOT NULL, content jsonb NOT NULL CHECK (jsonb_typeof(content)='object'),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (iss,id,revision),
 FOREIGN KEY (iss,editor) REFERENCES teaching.accounts
);
CREATE TABLE teaching.open_runs (
 iss text NOT NULL, id uuid PRIMARY KEY, project_id uuid NOT NULL, project_revision integer NOT NULL,
 participant text NOT NULL, role text NOT NULL CHECK (role IN ('教师端','学生端')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 status text NOT NULL DEFAULT '进行中' CHECK (status IN ('进行中','待平台终验','需补充','已完成','已放弃')),
 result text NOT NULL DEFAULT '', reviews jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reviews)='array'),
 started_at timestamptz NOT NULL DEFAULT statement_timestamp(), updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 FOREIGN KEY (iss,project_id,project_revision) REFERENCES teaching.open_projects,
 FOREIGN KEY (iss,participant) REFERENCES teaching.accounts,
 UNIQUE (iss,id,participant),
 UNIQUE (iss,project_id,participant)
);
CREATE INDEX open_runs_by_owner ON teaching.open_runs (iss,participant,updated_at DESC);
CREATE INDEX open_runs_by_queue ON teaching.open_runs (iss,updated_at DESC) WHERE status='待平台终验';
CREATE TABLE teaching.open_receipts (
 iss text NOT NULL, actor text NOT NULL, role text NOT NULL, request_id uuid NOT NULL,
 digest text NOT NULL, target_id uuid NOT NULL, revision integer NOT NULL CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (iss,actor,role,request_id),
 FOREIGN KEY (iss,actor) REFERENCES teaching.accounts
);

-- Reuse the existing transactional reward outbox. A reward must have
-- exactly one origin, with a matching recipient for an open project.
ALTER TABLE teaching.experiment_rewards
 ALTER COLUMN course_id DROP NOT NULL, ALTER COLUMN assignment_id DROP NOT NULL,
 ADD COLUMN self_run_id uuid UNIQUE,
 ADD FOREIGN KEY (iss,self_run_id,recipient_id) REFERENCES teaching.open_runs (iss,id,participant),
 ADD CHECK ((self_run_id IS NULL AND course_id IS NOT NULL AND assignment_id IS NOT NULL)
  OR (self_run_id IS NOT NULL AND course_id IS NULL AND assignment_id IS NULL AND run_id IS NULL AND payer_id IS NULL));
