-- Run once in a separate, empty PostgreSQL archive under its own owner.
-- The archive owner sets the single public binding and grants (audit-export.md).
BEGIN;
CREATE SCHEMA pilot;
CREATE TABLE pilot.binding (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 school_id text NOT NULL, issuer text NOT NULL UNIQUE,
 origin text NOT NULL, project_id text NOT NULL DEFAULT ''
);
CREATE TABLE pilot.events (
 event_id bigint PRIMARY KEY CHECK (event_id>0),
 iss text NOT NULL REFERENCES pilot.binding(issuer),
 event jsonb NOT NULL CHECK (jsonb_typeof(event)='object'),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON SCHEMA pilot FROM PUBLIC;
REVOKE ALL ON pilot.binding,pilot.events FROM PUBLIC;
COMMIT;
