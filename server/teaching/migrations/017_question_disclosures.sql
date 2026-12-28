-- Retain the projection checks from 015. Only the seven supported formats
-- can ever be enabled for student practice, whether or not also assignable.
CREATE OR REPLACE FUNCTION teaching.valid_bank_definition(q jsonb) RETURNS boolean
 LANGUAGE sql IMMUTABLE AS $$
 SELECT q IS NULL OR (
  jsonb_typeof(q->'enabled')='boolean' AND jsonb_typeof(q->'assignmentEnabled')='boolean'
  AND jsonb_typeof(q->'selfTestEnabled')='boolean' AND jsonb_typeof(q->'type')='string'
  AND (NOT q @> '{"selfTestEnabled":true}'::jsonb OR
   q->>'type' IN ('单选题','多选题','判断题','填空题','排序题','连线题','计算题'))
  AND (q->>'type' NOT IN ('单选题','判断题') OR (
   jsonb_typeof(q->'options')='array' AND jsonb_array_length(q->'options')>=2
   AND jsonb_typeof(q->'correct')='number' AND (q->>'correct')::integer>=0
   AND (q->>'correct')::integer<jsonb_array_length(q->'options')))
 ) IS TRUE;
$$;

-- NULL means an old paper issued without a confidentiality policy. Its
-- teachers retain their original per-work right to release answers.
ALTER TABLE teaching.assignments ADD COLUMN allow_published boolean,
 ADD COLUMN disclosure_groups text[];
UPDATE teaching.assignments a SET disclosure_groups=ARRAY[c.group_id]
 FROM teaching.courses c WHERE a.course_id=c.course_id;
ALTER TABLE teaching.assignments ALTER COLUMN disclosure_groups SET NOT NULL;

CREATE FUNCTION teaching.question_face(q jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object('question',q->'question','options',q->'options',
  'matchingLeft',q->'matchingLeft','matchingRight',q->'matchingRight','materialText',q->'materialText'));
$$;

-- Evidence contains no student ID, response, grade or answer key. Only add
-- scope when a section moves. Never erase a previous group's exposure.
CREATE TABLE teaching.question_disclosures (
 course_id integer NOT NULL REFERENCES teaching.courses,
 groups text[] NOT NULL CHECK(cardinality(groups)>0),
 reason text NOT NULL CHECK (reason IN ('practice','retest','feedback','legacy')),
 origin text NOT NULL, version integer NOT NULL,
 source_id text, face jsonb NOT NULL CHECK(face?'question'),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(course_id,reason,origin,version)
);
CREATE INDEX disclosures_groups ON teaching.question_disclosures USING gin(groups);

-- A pre-upgrade practice version may have been opened and closed without
-- an attempt. Treat those uncertain records conservatively on upgrade.
INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
 SELECT v.course_id,ARRAY[c.group_id],'practice',v.id,v.version,v.id,teaching.question_face(v.source)
 FROM teaching.question_versions v JOIN teaching.courses c USING(course_id)
 WHERE v.practice AND NOT v.assignment_enabled;
INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
 SELECT h.course_id,ARRAY[coalesce(h.group_id,c.group_id)],'legacy',gen_random_uuid()::text,0,h.id,h.face
 FROM teaching.past_question_uses h JOIN teaching.courses c USING(course_id);
INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
 SELECT a.course_id,a.disclosure_groups,'legacy',item->>'id',coalesce((item->'sourceQuestion'->>'version')::int,0),
  item->'sourceQuestion'->>'id',teaching.question_face(item)
 FROM teaching.assignments a CROSS JOIN LATERAL jsonb_array_elements(a.items) item
 WHERE coalesce(item->>'referenceAnswer','')<>'' OR coalesce(item->>'explanation','')<>'';

-- Issuance, publication, extensions and roster reactivation must agree on
-- which confidential papers can still receive a submission.
CREATE VIEW teaching.protected_questions AS
 SELECT c.iss,a.course_id,a.id AS assignment_id,a.disclosure_groups AS groups,
  item->'sourceQuestion'->>'id' AS source_id,teaching.question_face(item) AS face
 FROM teaching.assignments a JOIN teaching.courses c USING(course_id)
 CROSS JOIN LATERAL jsonb_array_elements(a.items) item
 WHERE NOT a.allow_published AND c.linked AND c.phase<>'已结束' AND EXISTS (
  SELECT 1 FROM teaching.works w
  JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=w.student_id
  JOIN teaching.accounts u ON u.iss=m.iss AND u.id=m.account_id AND u.enabled AND u.role='学生端'
  WHERE w.assignment_id=a.id AND w.status='待提交' AND (w.due_at IS NULL OR w.due_at>=statement_timestamp())
 );
CREATE INDEX pending_works_for_disclosure ON teaching.works(assignment_id,due_at) WHERE status='待提交';
