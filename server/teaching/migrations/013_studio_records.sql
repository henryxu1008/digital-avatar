-- Queue retention is independent of the user's task and settlement history.
-- Only the worker writes checkpoints. A completed output and its final
-- receipts become visible atomically, even if nobody is watching the job.
CREATE TABLE teaching.studio_batches (
  batch_key text PRIMARY KEY CHECK (length(batch_key)=64),
  iss text NOT NULL,
  owner_id text NOT NULL,
  owner_role text NOT NULL CHECK (owner_role IN ('教师端','学生端')),
  course_id integer NOT NULL,
  task_id text NOT NULL,
  materials text[] NOT NULL,
  data jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('waiting','running','failed','completed')),
  attempt integer NOT NULL CHECK (attempt>=0),
  output jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (iss,owner_id) REFERENCES teaching.accounts,
  FOREIGN KEY (iss,course_id) REFERENCES teaching.courses (iss,course_id),
  UNIQUE (iss,owner_id,owner_role,task_id),
  CHECK ((state='completed')=(output IS NOT NULL)),
  CHECK (state<>'completed' OR jsonb_array_length(data->'steps')=(data->'plan'->>'count')::int)
);
CREATE INDEX studio_batches_by_course ON teaching.studio_batches
  (iss,owner_id,owner_role,course_id,created_at DESC,task_id DESC);
