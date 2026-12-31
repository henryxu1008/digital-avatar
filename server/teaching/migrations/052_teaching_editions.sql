-- Supplemental content is owned by the teaching workflow, not the directory.
-- An edition and its target list are immutable. A withdrawal appends a tombstone.
CREATE TABLE teaching.course_editions (
 course_id integer NOT NULL REFERENCES teaching.courses(course_id),
 id text NOT NULL,
 version integer NOT NULL CHECK(version>0),
 kind text NOT NULL CHECK(kind IN ('quiz','faq','material')),
 author text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 content jsonb NOT NULL,
 removed boolean NOT NULL,
 PRIMARY KEY(course_id,id,version)
);
CREATE INDEX editions_course_kind ON teaching.course_editions(course_id,kind,id,version DESC);
CREATE TABLE teaching.edition_receipts (
 iss text NOT NULL, actor text NOT NULL, request_id uuid NOT NULL,
 digest text NOT NULL, targets integer[] NOT NULL, result jsonb NOT NULL,
 PRIMARY KEY(iss,actor,request_id)
);

-- An insertion may advance only this course's content version and the
-- title owned by this immutable edition. The web login has NO update
-- privilege on the catalog, academic term, membership or course state.
CREATE FUNCTION teaching.project_edition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE old_title text; new_title text;
BEGIN
 IF NEW.kind='material' THEN
  SELECT content->>'name' INTO old_title FROM teaching.course_editions
   WHERE course_id=NEW.course_id AND id=NEW.id AND kind='material'
    AND version=NEW.version-1 AND NOT removed;
  IF NOT NEW.removed THEN new_title:=NEW.content->>'name'; END IF;
 END IF;
 UPDATE teaching.courses SET bank_version=bank_version+1,
  materials=CASE
   WHEN old_title IS NOT DISTINCT FROM new_title THEN materials
   WHEN new_title IS NULL THEN array_remove(materials,old_title)
   WHEN old_title IS NULL THEN array_append(materials,new_title)
   ELSE array_replace(materials,old_title,new_title) END
 WHERE course_id=NEW.course_id;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION teaching.project_edition() FROM PUBLIC;
CREATE TRIGGER project_edition AFTER INSERT ON teaching.course_editions
 FOR EACH ROW EXECUTE FUNCTION teaching.project_edition();

-- Dates are shared by co-teachers. The reminder preference is per teacher.
CREATE TABLE teaching.course_plans (
 course_id integer NOT NULL REFERENCES teaching.courses(course_id),
 revision integer NOT NULL CHECK(revision>0),
 actor text NOT NULL,
 content jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(course_id,revision)
);
CREATE INDEX course_plans_teacher ON teaching.course_plans(course_id,actor,revision DESC);

CREATE TABLE teaching.review_events (
 course_id integer NOT NULL REFERENCES teaching.courses(course_id),
 student_id text NOT NULL, item_id text NOT NULL, revision integer NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL, digest text NOT NULL,
 started_at timestamptz NOT NULL, reviewed_at timestamptz,
 PRIMARY KEY(course_id,student_id,item_id,revision),
 UNIQUE(course_id,student_id,request_id)
);

-- A suggestion does not certify reading. Requesting a reply alone is an
-- explicit publication mode. Existing assignments keep every prerequisite.
ALTER TABLE teaching.interventions ADD COLUMN advice_only boolean NOT NULL DEFAULT false;
DO $$
DECLARE prior name;
BEGIN
 SELECT conname INTO STRICT prior FROM pg_constraint
 WHERE conrelid='teaching.interventions'::regclass AND contype='c'
  AND pg_get_constraintdef(oid) LIKE '%learned_at%' AND pg_get_constraintdef(oid) LIKE '%btrim(feedback)%';
 EXECUTE format('ALTER TABLE teaching.interventions DROP CONSTRAINT %I',prior);
END $$;
ALTER TABLE teaching.interventions ADD CONSTRAINT intervention_reply_proof CHECK (
 feedback IS NULL OR ((learned_at IS NOT NULL OR advice_only AND accepted_at IS NOT NULL) AND btrim(feedback)<>'')
);
