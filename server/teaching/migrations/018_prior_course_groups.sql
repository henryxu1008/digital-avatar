-- A section may have no questions or papers when it moves. A later import
-- of upstream history still has to check every known former group. Only
-- record the group being left, never infer scope from class or course names.
CREATE TABLE teaching.prior_course_groups (
 course_id integer NOT NULL REFERENCES teaching.courses,
 group_id text NOT NULL,
 PRIMARY KEY (course_id,group_id)
);

INSERT INTO teaching.prior_course_groups(course_id,group_id)
 SELECT h.course_id,h.group_id FROM (
  SELECT course_id,unnest(disclosure_groups) AS group_id FROM teaching.assignments
  UNION
  SELECT course_id,unnest(groups) FROM teaching.question_disclosures
 ) h JOIN teaching.courses c USING(course_id)
 WHERE h.group_id<>c.group_id;

CREATE FUNCTION teaching.remember_course_group() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO teaching.prior_course_groups(course_id,group_id)
 VALUES (OLD.course_id,OLD.group_id) ON CONFLICT DO NOTHING;
 RETURN NULL;
END;
$$;
CREATE TRIGGER remember_course_group AFTER UPDATE OF group_id ON teaching.courses
 FOR EACH ROW WHEN (OLD.group_id IS DISTINCT FROM NEW.group_id)
 EXECUTE FUNCTION teaching.remember_course_group();

-- Repair already imported legacy evidence. Fresh practice and feedback in
-- the new group must not become visible as exposures in earlier groups.
WITH missing AS (
 SELECT d.course_id,d.origin,d.version,array_agg(h.group_id ORDER BY h.group_id) AS groups
 FROM teaching.question_disclosures d JOIN teaching.prior_course_groups h USING(course_id)
 WHERE d.reason='legacy' AND d.origin LIKE 'upstream:%' AND NOT h.group_id=ANY(d.groups)
 GROUP BY d.course_id,d.origin,d.version
)
UPDATE teaching.question_disclosures d SET groups=d.groups||m.groups
 FROM missing m
 WHERE d.reason='legacy' AND (d.course_id,d.origin,d.version)=(m.course_id,m.origin,m.version);
