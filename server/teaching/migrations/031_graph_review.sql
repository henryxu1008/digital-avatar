-- Proposals and decisions are private, append-only records. A course has
-- one live pointer, replaced only under the same lock as graph publication.
CREATE TABLE teaching.graph_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id integer NOT NULL,
  iss text NOT NULL,
  author_id text NOT NULL,
  author text NOT NULL,
  base_revision integer NOT NULL CHECK (base_revision >= 0),
  model jsonb NOT NULL,
  question_versions jsonb NOT NULL,
  data jsonb NOT NULL,
  resources jsonb NOT NULL,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (course_id,id),
  UNIQUE (iss,id,author_id),
  FOREIGN KEY (iss,course_id) REFERENCES teaching.courses (iss,course_id),
  FOREIGN KEY (iss,author_id) REFERENCES teaching.accounts
);

CREATE TABLE teaching.graph_pending (
  course_id integer PRIMARY KEY,
  proposal_id uuid NOT NULL,
  FOREIGN KEY (course_id,proposal_id) REFERENCES teaching.graph_proposals (course_id,id)
);

CREATE TABLE teaching.graph_decisions (
  proposal_id uuid PRIMARY KEY,
  course_id integer NOT NULL,
  iss text NOT NULL,
  author_id text NOT NULL,
  reviewer_id text NOT NULL,
  reviewer text NOT NULL,
  action text NOT NULL CHECK (action IN ('approve','reject','withdraw')),
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (course_id,proposal_id) REFERENCES teaching.graph_proposals (course_id,id),
  FOREIGN KEY (iss,proposal_id,author_id) REFERENCES teaching.graph_proposals (iss,id,author_id),
  FOREIGN KEY (iss,reviewer_id) REFERENCES teaching.accounts,
  CHECK ((action='withdraw')=(author_id=reviewer_id)),
  CHECK (action<>'reject' OR btrim(note)<>'')
);
CREATE INDEX graph_decision_history ON teaching.graph_decisions (course_id,created_at DESC,proposal_id DESC);

-- Annotations share the graph's immutable revision. Restoring an older
-- version creates a new row and never mutates the historical publication.
CREATE TABLE teaching.graph_publications (
  course_id integer NOT NULL,
  revision integer NOT NULL,
  data jsonb NOT NULL,
  resources jsonb NOT NULL,
  PRIMARY KEY (course_id,revision),
  FOREIGN KEY (course_id,revision) REFERENCES teaching.graph_versions
);
CREATE TRIGGER immutable_graph_proposals BEFORE UPDATE OR DELETE ON teaching.graph_proposals
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_graph_decisions BEFORE UPDATE OR DELETE ON teaching.graph_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_graph_publications BEFORE UPDATE OR DELETE ON teaching.graph_publications
  FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
