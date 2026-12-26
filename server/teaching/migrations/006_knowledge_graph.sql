-- Course IDs identify one teaching section, independently of the course group.
-- A restore appends a new revision referring to a prior revision of that section.
CREATE TABLE teaching.graph_versions (
  course_id integer NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  iss text NOT NULL,
  teacher_id text NOT NULL,
  author text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  entity_count integer NOT NULL CHECK (entity_count >= 0),
  relation_count integer NOT NULL CHECK (relation_count >= 0),
  restored_from integer CHECK (restored_from < revision),
  PRIMARY KEY (course_id,revision),
  FOREIGN KEY (iss,course_id) REFERENCES teaching.courses (iss,course_id),
  FOREIGN KEY (iss,teacher_id) REFERENCES teaching.accounts,
  FOREIGN KEY (course_id,restored_from) REFERENCES teaching.graph_versions
);

CREATE TABLE teaching.graph_entities (
  course_id integer NOT NULL,
  revision integer NOT NULL,
  id text NOT NULL CHECK (btrim(id) <> '' AND length(id) <= 128),
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 100),
  description text NOT NULL CHECK (length(description) <= 500),
  quiz_point text CHECK (btrim(quiz_point) <> '' AND length(quiz_point) <= 512),
  PRIMARY KEY (course_id,revision,id),
  UNIQUE (course_id,revision,ordinal),
  UNIQUE (course_id,revision,name),
  FOREIGN KEY (course_id,revision) REFERENCES teaching.graph_versions
);

CREATE TABLE teaching.graph_relations (
  course_id integer NOT NULL,
  revision integer NOT NULL,
  id text NOT NULL CHECK (btrim(id) <> '' AND length(id) <= 128),
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  source text NOT NULL,
  target text NOT NULL,
  relation text NOT NULL CHECK (relation IN ('先修','依赖')),
  PRIMARY KEY (course_id,revision,id),
  UNIQUE (course_id,revision,ordinal),
  UNIQUE (course_id,revision,source,target),
  FOREIGN KEY (course_id,revision,source) REFERENCES teaching.graph_entities,
  FOREIGN KEY (course_id,revision,target) REFERENCES teaching.graph_entities,
  CHECK (source <> target)
);

-- The bank keeps a stable question ID but updates its version in place.
-- Never copy question content or answers into a knowledge graph.
CREATE TABLE teaching.graph_questions (
  course_id integer NOT NULL,
  revision integer NOT NULL,
  entity_id text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  question_id text NOT NULL,
  question_version integer NOT NULL CHECK (question_version > 0),
  PRIMARY KEY (course_id,revision,question_id),
  UNIQUE (course_id,revision,entity_id,ordinal),
  FOREIGN KEY (course_id,revision,entity_id) REFERENCES teaching.graph_entities,
  FOREIGN KEY (course_id,question_id) REFERENCES teaching.questions
);

CREATE FUNCTION teaching.reject_graph_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Published graph revisions are immutable' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER immutable_graph_versions BEFORE UPDATE OR DELETE ON teaching.graph_versions
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_graph_entities BEFORE UPDATE OR DELETE ON teaching.graph_entities
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_graph_relations BEFORE UPDATE OR DELETE ON teaching.graph_relations
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_graph_questions BEFORE UPDATE OR DELETE ON teaching.graph_questions
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
