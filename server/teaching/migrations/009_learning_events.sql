-- The workflow rows already retain each independent milestone. Only a
-- partial reading percentage gets overwritten. Save its old revision in
-- the same transaction, including updates performed by an intervention.
CREATE TABLE teaching.resource_progress_history (
  course_id integer NOT NULL,
  student_id text NOT NULL,
  resource_id text NOT NULL,
  version integer NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  progress integer NOT NULL CHECK (progress BETWEEN 1 AND 99),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (course_id,student_id,resource_id,version,revision),
  FOREIGN KEY (course_id,student_id,resource_id,version)
    REFERENCES teaching.resource_progress
);

CREATE FUNCTION teaching.retain_reading_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO teaching.resource_progress_history
    (course_id,student_id,resource_id,version,revision,progress,updated_at)
  VALUES (OLD.course_id,OLD.student_id,OLD.resource_id,OLD.version,OLD.revision,OLD.progress,OLD.updated_at);
  RETURN NULL;
END;
$$;
CREATE TRIGGER retain_reading_progress AFTER UPDATE OF progress ON teaching.resource_progress
  FOR EACH ROW WHEN (OLD.progress BETWEEN 1 AND 99 AND NEW.progress<>OLD.progress)
  EXECUTE FUNCTION teaching.retain_reading_progress();

-- A retest is one attempt. Share its classification and tie breaker with
-- the latest-answer query without exposing any question text or options.
-- Labels only come from a matching, currently enabled practice version.
CREATE VIEW teaching.practice_events AS
 SELECT q.course_id,q.student_id,q.created_at AS occurred_at,q.seq,q.id,q.question_id,q.version,q.revision,
        q.selected=q.correct AS correct,i.id AS item_id,b.point,b.material
 FROM teaching.quiz_attempts q LEFT JOIN teaching.interventions i ON i.attempt_id=q.id
 LEFT JOIN teaching.questions b ON (b.course_id,b.id,b.version)=(q.course_id,q.question_id,q.version)
  AND b.enabled AND b.practice AND btrim(b.point)<>'';

-- Read the committed facts directly. This also projects pre-upgrade history
-- without guessing missing timestamps, replaying commands or copying private
-- bodies into a second log. (kind,source_key) identifies one occurrence.
-- Details are an explicit allowlist for drill-down, never a workflow row.
CREATE VIEW teaching.learning_events
 (course_id,student_id,kind,occurred_at,source_key,score_units,tie_seq,private,details) AS
 SELECT w.course_id,w.student_id,e.kind,e.occurred_at,w.id::text,e.score_units,0::bigint,false,
        jsonb_build_object('workId',w.id,'title',a.title)
 FROM teaching.works w JOIN teaching.assignments a ON a.id=w.assignment_id
 CROSS JOIN LATERAL (VALUES
   ('assigned',a.published_at,NULL::integer),
   ('submitted',w.submitted_at,NULL::integer),
   ('published',w.result_published_at,w.score_units)
 ) e(kind,occurred_at,score_units)
 WHERE e.occurred_at IS NOT NULL
 UNION ALL
 SELECT d.course_id,d.student_id,e.kind,e.occurred_at,d.id::text,NULL,0::bigint,
        d.gateway_request_id IS NOT NULL,jsonb_build_object('discussionId',d.id)
 FROM teaching.discussions d
 CROSS JOIN LATERAL (VALUES ('asked',d.asked_at),('answered',d.answered_at)) e(kind,occurred_at)
 WHERE e.occurred_at IS NOT NULL
 UNION ALL
 SELECT q.course_id,q.student_id,CASE WHEN q.item_id IS NULL THEN 'practiced' ELSE 'retested' END,
        q.occurred_at,q.id::text,NULL,q.seq,false,
        jsonb_strip_nulls(jsonb_build_object('itemId',q.item_id,'version',q.version,'point',q.point,
          'revision',q.revision,'correct',q.correct))
 FROM teaching.practice_events q
 UNION ALL
 SELECT p.course_id,p.student_id,CASE WHEN p.progress=100 THEN 'completed' ELSE 'reading' END,
        p.occurred_at,jsonb_build_array(p.course_id,p.student_id,p.resource_id,p.version,p.revision)::text,
        NULL,p.revision::bigint,false,jsonb_build_object('title',r.title,'version',p.version,'percent',p.progress)
 FROM (
   SELECT course_id,student_id,resource_id,version,revision,progress,coalesce(completed_at,updated_at) AS occurred_at
   FROM teaching.resource_progress WHERE progress>0
   UNION ALL
   SELECT course_id,student_id,resource_id,version,revision,progress,updated_at
   FROM teaching.resource_progress_history
 ) p JOIN teaching.resources r ON (r.course_id,r.id,r.version)=(p.course_id,p.resource_id,p.version)
 UNION ALL
 -- Confirmation of a linked reading is a workflow milestone. The actual
 -- resource version above is the sole completion, even on repeated study.
 SELECT i.course_id,i.student_id,e.kind,e.occurred_at,i.id::text,NULL,0::bigint,false,
        jsonb_build_object('itemId',i.id,'title',b.kind)
 FROM teaching.interventions i JOIN teaching.intervention_batches b ON b.id=i.batch_id
 CROSS JOIN LATERAL (VALUES
   ('sent',b.created_at),('received',i.accepted_at),
   (CASE WHEN b.resource_id IS NULL THEN 'studied' ELSE 'confirmedReading' END,i.learned_at),
   ('feedback',i.feedback_at)
 ) e(kind,occurred_at)
 WHERE e.occurred_at IS NOT NULL
 UNION ALL
 SELECT r.course_id,r.student_id,e.kind,e.occurred_at,r.id::text,NULL,0::bigint,false,
        jsonb_build_object('runId',r.id,'title',a.title)
 FROM teaching.experiment_runs r JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
 CROSS JOIN LATERAL (VALUES ('scheduled',a.created_at),('started',r.started_at)) e(kind,occurred_at)
 WHERE e.occurred_at IS NOT NULL
 UNION ALL
 SELECT r.course_id,r.student_id,e.kind,e.occurred_at,q.id::text,NULL,0::bigint,false,
        jsonb_build_object('runId',r.id,'title',a.title)
 FROM teaching.experiment_runs r JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
 JOIN teaching.experiment_questions q ON q.run_id=r.id
 CROSS JOIN LATERAL (VALUES ('labAsked',q.asked_at),('labAnswered',q.answered_at)) e(kind,occurred_at)
 WHERE e.occurred_at IS NOT NULL
 UNION ALL
 -- Submissions and decisions remain separate even when the current run
 -- has advanced to another round. Only platform approval is acceptance.
 SELECT r.course_id,r.student_id,e.kind,e.occurred_at,r.id::text||':'||e.round,NULL,e.round::bigint,false,
        jsonb_build_object('runId',r.id,'title',a.title,'submissionVersion',e.round)
 FROM teaching.experiment_runs r JOIN teaching.experiment_assignments a ON a.id=r.assignment_id
 JOIN (
   SELECT run_id,round,CASE WHEN round=1 THEN 'labSubmitted' ELSE 'resubmitted' END AS kind,submitted_at AS occurred_at
   FROM teaching.experiment_submissions
   UNION ALL
   SELECT run_id,round,CASE WHEN stage='teacher' THEN CASE WHEN passed THEN 'reviewed' ELSE 'returned' END
                            ELSE CASE WHEN passed THEN 'accepted' ELSE 'finalReturned' END END,reviewed_at
   FROM teaching.experiment_reviews
 ) e ON e.run_id=r.id;
