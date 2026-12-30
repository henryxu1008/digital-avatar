-- Administrator identity and platform revenue are intentionally distinct.
CREATE TABLE teaching.official_listings (
 iss text NOT NULL, id text NOT NULL, revision integer NOT NULL, editor text NOT NULL,
 request_id uuid NOT NULL, digest text NOT NULL, draft jsonb NOT NULL, removed boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(iss,id,revision), UNIQUE(iss,editor,request_id),
 FOREIGN KEY(iss,editor) REFERENCES teaching.accounts
);
CREATE TRIGGER immutable_official_listing BEFORE UPDATE OR DELETE ON teaching.official_listings
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
