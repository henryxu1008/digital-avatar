-- Keep the queue checkpoint authoritative. A manual derivative references
-- its settled batch; archiving never republishes a job or bills a model.
CREATE TABLE teaching.studio_templates (
 template_id uuid PRIMARY KEY,
 description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 300)
);
CREATE TABLE teaching.studio_editions (
 iss text NOT NULL,
 owner_id text NOT NULL,
 owner_role text NOT NULL CHECK (owner_role IN ('学生端','教师端')),
 course_id integer NOT NULL,
 work_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision>0),
 title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
 body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500000),
 template_id uuid NOT NULL REFERENCES teaching.studio_templates,
 browser_id text,
 materials text[] NOT NULL,
 batch_key text REFERENCES teaching.studio_batches,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (work_id,revision),
 FOREIGN KEY (iss,owner_id) REFERENCES teaching.accounts,
 FOREIGN KEY (iss,course_id) REFERENCES teaching.courses (iss,course_id),
 CHECK (browser_id IS NULL OR (revision=1 AND batch_key IS NULL))
);
CREATE UNIQUE INDEX studio_legacy_link ON teaching.studio_editions
 (iss,owner_id,owner_role,course_id,browser_id) WHERE browser_id IS NOT NULL;
CREATE INDEX studio_owner_work ON teaching.studio_editions
 (iss,owner_id,owner_role,course_id,work_id,revision DESC);
CREATE TABLE teaching.studio_citations (
 work_id uuid NOT NULL,
 revision integer NOT NULL,
 ordinal integer NOT NULL CHECK (ordinal>0),
 title text NOT NULL,
 location text NOT NULL,
 quote text NOT NULL,
 PRIMARY KEY (work_id,revision,ordinal),
 FOREIGN KEY (work_id,revision) REFERENCES teaching.studio_editions
);
CREATE TABLE teaching.studio_reviews (
 work_id uuid NOT NULL,
 revision integer NOT NULL,
 review_revision integer NOT NULL CHECK (review_revision>0),
 status text NOT NULL CHECK (status IN ('待复习','复习中','已掌握')),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (work_id,revision,review_revision),
 FOREIGN KEY (work_id,revision) REFERENCES teaching.studio_editions
);
CREATE TABLE teaching.studio_receipts (
 iss text NOT NULL,
 owner_id text NOT NULL,
 owner_role text NOT NULL,
 course_id integer NOT NULL,
 request_id uuid NOT NULL,
 digest text NOT NULL CHECK (char_length(digest)=64),
 work_id uuid NOT NULL,
 revision integer NOT NULL,
 review_revision integer,
 PRIMARY KEY (iss,owner_id,owner_role,course_id,request_id),
 FOREIGN KEY (work_id,revision) REFERENCES teaching.studio_editions,
 FOREIGN KEY (work_id,revision,review_revision) REFERENCES teaching.studio_reviews
);
CREATE TRIGGER immutable_studio_templates BEFORE UPDATE OR DELETE ON teaching.studio_templates
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_studio_editions BEFORE UPDATE OR DELETE ON teaching.studio_editions
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_studio_citations BEFORE UPDATE OR DELETE ON teaching.studio_citations
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_studio_reviews BEFORE UPDATE OR DELETE ON teaching.studio_reviews
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
CREATE TRIGGER immutable_studio_receipts BEFORE UPDATE OR DELETE ON teaching.studio_receipts
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
