-- A generated artifact is identified by its immutable completed batch, not
-- by the optional manual Studio edition. Each revision is its own receipt.
CREATE TABLE teaching.studio_study (
 batch_key text NOT NULL REFERENCES teaching.studio_batches(batch_key),
 revision integer NOT NULL CHECK (revision>0),
 request_id uuid NOT NULL,
 digest text NOT NULL CHECK (length(digest)=64),
 answers jsonb NOT NULL CHECK (jsonb_typeof(answers)='object'),
 submitted jsonb CHECK (jsonb_typeof(submitted)='object'),
 mastered integer[] NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (batch_key, revision),
 UNIQUE (batch_key, request_id)
);
CREATE TRIGGER immutable_studio_study BEFORE UPDATE OR DELETE ON teaching.studio_study
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
