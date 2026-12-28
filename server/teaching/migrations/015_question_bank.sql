-- Keep the original (course_id,id) key for graph references. Old inserts
-- specify practice only. The assignment flag is derived, never written twice.
-- Both current and historical entries can be read by the original
-- single-choice practice workflow. That workflow cannot show inline material.
CREATE FUNCTION teaching.valid_bank_definition(q jsonb) RETURNS boolean
 LANGUAGE sql IMMUTABLE AS $$
 SELECT q IS NULL OR (
  jsonb_typeof(q->'enabled')='boolean' AND jsonb_typeof(q->'assignmentEnabled')='boolean'
  AND jsonb_typeof(q->'selfTestEnabled')='boolean' AND jsonb_typeof(q->'type')='string'
  AND (NOT q @> '{"enabled":true,"selfTestEnabled":true}'::jsonb OR
   (q @> '{"type":"单选题","assignmentEnabled":false}'::jsonb AND NOT q?'materialText'))
  AND (q->>'type' NOT IN ('单选题','判断题') OR (
   jsonb_typeof(q->'options')='array' AND jsonb_array_length(q->'options')>=2
   AND jsonb_typeof(q->'correct')='number' AND (q->>'correct')::integer>=0
   AND (q->>'correct')::integer<jsonb_array_length(q->'options')))
 ) IS TRUE;
$$;

ALTER TABLE teaching.questions
 ALTER COLUMN options DROP NOT NULL,
 ALTER COLUMN correct DROP NOT NULL,
 ADD COLUMN definition jsonb CHECK (teaching.valid_bank_definition(definition));
ALTER TABLE teaching.questions
 ADD COLUMN assignment_enabled boolean GENERATED ALWAYS AS
  (CASE WHEN definition IS NULL THEN NOT practice ELSE (definition->>'assignmentEnabled')::boolean END) STORED NOT NULL,
 ADD CONSTRAINT question_definition_projection CHECK (
  CASE WHEN definition IS NULL THEN options IS NOT NULL AND correct IS NOT NULL
  ELSE jsonb_typeof(definition)='object' AND definition @> jsonb_build_object(
    'id',id,'version',version,'enabled',enabled,'selfTestEnabled',practice,
    'question',question,'explanation',explanation,'point',point)
   AND NOT definition?'practice'
   AND (definition->>'material') IS NOT DISTINCT FROM material
   AND (definition->'options') IS NOT DISTINCT FROM options
   AND CASE WHEN definition->>'type' IN ('单选题','判断题')
    THEN options IS NOT NULL AND correct IS NOT NULL AND definition->'correct'=to_jsonb(correct)
    ELSE correct IS NULL END
  END IS TRUE);

-- source is the approved, unshuffled input without the mutable master switch.
-- definition freezes the first presentation and its corresponding answer key.
-- Do not manufacture older versions from current data or rewrite past attempts.
CREATE TABLE teaching.question_versions (
 course_id integer NOT NULL,
 id text NOT NULL,
 version integer NOT NULL CHECK (version>0),
 source jsonb NOT NULL CHECK (jsonb_typeof(source)='object' AND NOT source?'enabled'),
 definition jsonb CHECK (teaching.valid_bank_definition(definition)),
 assignment_enabled boolean NOT NULL,
 practice boolean NOT NULL,
 PRIMARY KEY (course_id,id,version),
 FOREIGN KEY (course_id,id) REFERENCES teaching.questions,
 CHECK (source @> jsonb_build_object('id',id,'version',version)),
 CHECK (CASE WHEN definition IS NULL THEN
  assignment_enabled<>practice AND source @> jsonb_build_object('practice',practice)
 ELSE teaching.valid_bank_definition(source||jsonb_build_object('enabled',definition->'enabled'))
  AND source @> jsonb_build_object('assignmentEnabled',assignment_enabled,'selfTestEnabled',practice)
  AND definition @> jsonb_build_object('id',id,'version',version,
   'assignmentEnabled',assignment_enabled,'selfTestEnabled',practice) END)
);

INSERT INTO teaching.question_versions (course_id,id,version,source,assignment_enabled,practice)
 SELECT course_id,id,version,jsonb_strip_nulls(jsonb_build_object(
  'id',id,'version',version,'question',question,'options',options,'correct',correct,
  'explanation',explanation,'point',point,'material',material,'practice',practice)),
  assignment_enabled,practice
 FROM teaching.questions;

CREATE FUNCTION teaching.reject_question_version_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Question versions are immutable' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER immutable_question_versions BEFORE UPDATE OR DELETE OR TRUNCATE ON teaching.question_versions
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_question_version_change();

-- Only legacy practice snapshots that predate versioning need a separate
-- record. Future practice and retests always reference an archived version.
-- A non-null group pins the evidence left behind when a section is moved.
CREATE TABLE teaching.past_question_uses (
 course_id integer NOT NULL REFERENCES teaching.courses,
 group_id text,
 id text,
 practice boolean NOT NULL,
 face jsonb NOT NULL
);
CREATE INDEX past_question_uses_by_course ON teaching.past_question_uses (course_id,group_id);
INSERT INTO teaching.past_question_uses (course_id,id,practice,face)
 SELECT DISTINCT h.course_id,h.question_id,true,jsonb_build_object('question',h.question,'options',h.options)
 FROM (
  SELECT course_id,question_id,version,question,options FROM teaching.quiz_attempts
  UNION ALL
  SELECT course_id,question_id,question_version,question,options FROM teaching.intervention_batches WHERE question_id IS NOT NULL
 ) h WHERE NOT EXISTS (SELECT 1 FROM teaching.question_versions v
  WHERE v.course_id=h.course_id AND v.id=h.question_id AND v.version=h.version AND v.practice);

-- Shared by roster imports, preflight and assignment publication. No answer
-- keys, student identifiers, grades or comments are needed for comparison.
CREATE VIEW teaching.question_uses AS
 SELECT course_id,NULL::text AS group_id,id,practice,jsonb_strip_nulls(jsonb_build_object(
  'question',source->'question','options',source->'options','matchingLeft',source->'matchingLeft',
  'matchingRight',source->'matchingRight','materialText',source->'materialText')) AS face
 FROM teaching.question_versions WHERE practice<>assignment_enabled
 UNION ALL
 SELECT course_id,NULL::text,item->'sourceQuestion'->>'id',false,jsonb_strip_nulls(jsonb_build_object(
  'question',item->'question','options',item->'options','matchingLeft',item->'matchingLeft',
  'matchingRight',item->'matchingRight','materialText',item->'materialText'))
 FROM teaching.assignments CROSS JOIN LATERAL jsonb_array_elements(items) item
 UNION ALL
 SELECT course_id,group_id,id,practice,face FROM teaching.past_question_uses;
