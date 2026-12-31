-- One school per issuer, including keys which were file-global in SQLite.
CREATE TABLE teaching.shared_imports(
 iss text PRIMARY KEY REFERENCES teaching.schools, digest text NOT NULL,
 counts jsonb NOT NULL, completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teaching.trusted_learning_sources(
 iss text NOT NULL REFERENCES teaching.schools, id text NOT NULL, enabled boolean NOT NULL,
 revision integer NOT NULL CHECK(revision>0), PRIMARY KEY(iss,id)
);
CREATE TABLE teaching.learning_snapshots(
 iss text NOT NULL REFERENCES teaching.schools, id text NOT NULL, owner text NOT NULL, hash text NOT NULL,
 data jsonb NOT NULL, source_key text, PRIMARY KEY(iss,id), UNIQUE(iss,owner,hash),
 UNIQUE(iss,owner,id), CHECK(data->>'ownerId'=owner AND data->>'id'=id)
);
CREATE TABLE teaching.community_publications(
 iss text NOT NULL, id text NOT NULL, owner text NOT NULL, revision integer NOT NULL CHECK(revision>0),
 data jsonb NOT NULL, snapshot_id text NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(iss,id), FOREIGN KEY(iss,owner,snapshot_id) REFERENCES teaching.learning_snapshots(iss,owner,id),
 CHECK(data->>'ownerId'=owner AND data->>'id'=id AND data->>'snapshotId'=snapshot_id)
);
CREATE INDEX shared_publication_feed ON teaching.community_publications(iss,seq DESC);
CREATE TABLE teaching.community_comments(
 iss text NOT NULL, id text NOT NULL, work text NOT NULL, owner text NOT NULL, data jsonb NOT NULL,
 seq bigint GENERATED ALWAYS AS IDENTITY, PRIMARY KEY(iss,id),
 FOREIGN KEY(iss,work) REFERENCES teaching.community_publications(iss,id),
 CHECK(data->>'id'=id AND data->>'workId'=work AND data->>'userId'=owner)
);
CREATE INDEX shared_comment_feed ON teaching.community_comments(iss,work,seq DESC);
CREATE INDEX shared_comment_rate ON teaching.community_comments(iss,owner,(data->>'time'));
CREATE TABLE teaching.community_favorites(
 iss text NOT NULL, owner text NOT NULL, work text NOT NULL,
 seq bigint GENERATED ALWAYS AS IDENTITY, PRIMARY KEY(iss,owner,work),
 FOREIGN KEY(iss,work) REFERENCES teaching.community_publications(iss,id)
);
CREATE TABLE teaching.community_events(
 iss text NOT NULL REFERENCES teaching.schools, seq bigint GENERATED ALWAYS AS IDENTITY,
 work text NOT NULL, actor text NOT NULL, action text NOT NULL, time text NOT NULL, PRIMARY KEY(iss,seq)
);
CREATE TABLE teaching.community_learning_events(
 iss text NOT NULL REFERENCES teaching.schools, seq bigint GENERATED ALWAYS AS IDENTITY,
 actor text NOT NULL, action text NOT NULL, target text NOT NULL, time text NOT NULL, PRIMARY KEY(iss,seq)
);
