-- Deliberately empty on upgrade. The issuer/audience tuple owns each row.
CREATE TABLE teaching.memory_settings (
 realm text NOT NULL, k text NOT NULL, value text NOT NULL, PRIMARY KEY(realm,k)
);
CREATE TABLE teaching.memories (
 realm text NOT NULL, id text NOT NULL, owner text NOT NULL, scope text NOT NULL, space text NOT NULL,
 content text NOT NULL, source text NOT NULL, changed bigint NOT NULL, enabled int NOT NULL, version int NOT NULL,
 uses int NOT NULL DEFAULT 0, expires bigint, embedding bytea NOT NULL, model text NOT NULL,
 PRIMARY KEY(realm,id)
);
CREATE INDEX memories_owner ON teaching.memories(realm,owner,enabled,model);
CREATE INDEX memories_expiry ON teaching.memories(realm,expires) WHERE expires IS NOT NULL;
CREATE TABLE teaching.memory_access (
 realm text NOT NULL, id text NOT NULL, mid text NOT NULL, actor text NOT NULL, reason text NOT NULL,
 state text NOT NULL, time bigint NOT NULL, PRIMARY KEY(realm,id), UNIQUE(realm,mid,actor),
 FOREIGN KEY(realm,mid) REFERENCES teaching.memories(realm,id) ON DELETE CASCADE
);
CREATE TABLE teaching.memory_events (
 realm text NOT NULL, id text NOT NULL, actor text NOT NULL, event text NOT NULL, target text NOT NULL,
 time bigint NOT NULL, PRIMARY KEY(realm,id)
);
CREATE INDEX memory_events_daily ON teaching.memory_events(realm,actor,event,time);
CREATE INDEX memory_events_retention ON teaching.memory_events(realm,time);
CREATE TABLE teaching.voice_config (
 realm text NOT NULL, revision int NOT NULL, data text NOT NULL, secret text NOT NULL, actor text NOT NULL,
 updated text NOT NULL, PRIMARY KEY(realm,revision)
);
CREATE TABLE teaching.voice_assets (
 realm text NOT NULL, id text NOT NULL, owner text NOT NULL, avatar bigint NOT NULL,
 provider text NOT NULL, name text NOT NULL, created text NOT NULL, PRIMARY KEY(realm,id)
);
CREATE INDEX voice_assets_owner ON teaching.voice_assets(realm,owner,created);
CREATE TABLE teaching.voice_selections (
 realm text NOT NULL, owner text NOT NULL, avatar bigint NOT NULL, kind text NOT NULL, id text NOT NULL,
 PRIMARY KEY(realm,owner,avatar)
);
