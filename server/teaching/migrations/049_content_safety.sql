ALTER TABLE teaching.school_identities
 DROP CONSTRAINT school_identities_permissions_check,
 ADD CONSTRAINT school_identities_permissions_check CHECK (permissions <@ ARRAY[
 'knowledge:manage','experiments:manage','experiments:finalize','credits:manage','products:manage',
 'products:operate','ops:read','safety:manage','content:review']);

-- Preserve property order in old policy fingerprints. Scope every version
-- to its issuing school. A rollback always appends a reviewed snapshot.
CREATE TABLE teaching.safety_versions(
 iss text NOT NULL REFERENCES teaching.schools(iss),
 version integer NOT NULL CHECK(version>0),
 snapshot json NOT NULL,
 PRIMARY KEY(iss,version),
 CHECK((json_typeof(snapshot)='object' AND (snapshot->>'version')::integer=version
    AND json_typeof(snapshot->'rules')='array'
    AND json_typeof(snapshot->'policies')='object') IS TRUE)
);
CREATE TRIGGER immutable_safety_version BEFORE UPDATE OR DELETE ON teaching.safety_versions
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
