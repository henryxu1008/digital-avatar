-- Current risk is a read-time projection. Record only real teacher decisions.
-- One ordered history per enrollee, including follow-ups started from the inbox.
CREATE TABLE teaching.alert_decisions (
  id uuid PRIMARY KEY,
  course_id integer NOT NULL REFERENCES teaching.courses,
  student_id text NOT NULL,
  teacher_id text NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  action text NOT NULL CHECK (action IN ('intervene','watch','review')),
  created_at timestamptz NOT NULL,
  evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence)='object'),
  basis text NOT NULL,
  note text,
  watch_until date,
  item_id uuid UNIQUE,
  UNIQUE (course_id,student_id,revision),
  FOREIGN KEY (course_id,student_id,item_id) REFERENCES teaching.interventions (course_id,student_id,id),
  CHECK ((action='intervene')=(item_id IS NOT NULL)),
  CHECK ((action='intervene')=(note IS NULL)),
  CHECK (note IS NULL OR (btrim(note)<>'' AND length(note)<=500)),
  CHECK ((action='watch')=(watch_until IS NOT NULL))
);
CREATE INDEX alert_chain_by_student ON teaching.alert_decisions (course_id,student_id,revision DESC)
  INCLUDE (item_id) WHERE action IN ('intervene','review');

ALTER TABLE teaching.receipts
  ADD COLUMN alert_decision_id uuid REFERENCES teaching.alert_decisions,
  ADD CHECK (num_nonnulls(work_id,qa_id,intervention_batch_id,intervention_id,
    experiment_run_id,experiment_assignment_id,experiment_template_id,alert_decision_id)<=1);
