-- Keep the original attempt sequence and legacy selected/correct indexes.
-- Structured attempts reference the immutable displayed version from 015;
-- the human-readable reference and the server decision are never recomputed.
ALTER TABLE teaching.quiz_attempts
 ALTER COLUMN options DROP NOT NULL,
 ALTER COLUMN selected DROP NOT NULL,
 ALTER COLUMN correct DROP NOT NULL,
 ADD COLUMN rule_version smallint NOT NULL DEFAULT 1,
 ADD COLUMN answer text,
 ADD COLUMN expected_answer text,
 ADD COLUMN graded_correct boolean,
 ADD COLUMN bank_version integer GENERATED ALWAYS AS (CASE WHEN rule_version=2 THEN version END) STORED,
 ADD COLUMN is_correct boolean GENERATED ALWAYS AS (
  CASE WHEN rule_version=1 THEN selected=correct ELSE graded_correct END
 ) STORED NOT NULL,
 ADD FOREIGN KEY (course_id,question_id,bank_version) REFERENCES teaching.question_versions,
 ADD CONSTRAINT quiz_attempt_format CHECK (
  (rule_version=1 AND num_nonnulls(options,selected,correct)=3
   AND num_nonnulls(answer,expected_answer,graded_correct)=0)
  OR (rule_version=2 AND num_nonnulls(options,selected,correct)=0
   AND num_nonnulls(answer,expected_answer,graded_correct)=3
   AND length(btrim(answer))>0 AND length(btrim(expected_answer))>0)
 );

-- 004's unnamed all-or-nothing check assumes that every retest is a
-- single choice. Keep all other checks and the original snapshot rows.
DO $$
DECLARE old_check name;
BEGIN
 SELECT conname INTO STRICT old_check FROM pg_constraint
 WHERE conrelid='teaching.intervention_batches'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%num_nonnulls(question_id,%';
 EXECUTE format('ALTER TABLE teaching.intervention_batches DROP CONSTRAINT %I',old_check);
END;
$$;
ALTER TABLE teaching.intervention_batches
 ADD COLUMN definition jsonb,
 ADD CONSTRAINT retest_snapshot_format CHECK (
  CASE WHEN definition IS NULL THEN
   num_nonnulls(question_id,question_version,question,options,correct,explanation,point) IN (0,7)
  ELSE num_nonnulls(question_id,question_version,question,explanation,point)=5
   AND options IS NULL AND correct IS NULL AND teaching.valid_bank_definition(definition)
   AND definition @> jsonb_build_object('id',question_id,'version',question_version,'question',question,
    'explanation',explanation,'point',point,'enabled',true,'selfTestEnabled',true)
   AND (definition->>'material') IS NOT DISTINCT FROM material
  END IS TRUE
 );

-- Downstream learning_events, latest-answer stats and alerts keep using one
-- occurrence per attempt, with labels only from a currently matching version.
CREATE OR REPLACE VIEW teaching.practice_events AS
 SELECT q.course_id,q.student_id,q.created_at AS occurred_at,q.seq,q.id,q.question_id,q.version,q.revision,
        q.is_correct AS correct,i.id AS item_id,b.point,b.material
 FROM teaching.quiz_attempts q LEFT JOIN teaching.interventions i ON i.attempt_id=q.id
 LEFT JOIN teaching.questions b ON (b.course_id,b.id,b.version)=(q.course_id,q.question_id,q.version)
  AND b.enabled AND b.practice AND btrim(b.point)<>'';
