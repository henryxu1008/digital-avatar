-- 010 shipped with two definitions of the alert history index. The runner
-- checks the original digest AND the live catalog before this statement.
-- Keep the original ledger intact and record only actual conversions.
CREATE TABLE teaching.migration_conversions (
  source_version integer PRIMARY KEY REFERENCES teaching.migrations(version),
  source_digest text NOT NULL,
  target_version integer NOT NULL REFERENCES teaching.migrations(version) DEFERRABLE INITIALLY DEFERRED,
  converted_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CHECK (target_version > source_version)
);

DO $upgrade$
BEGIN
  IF to_regclass('teaching.alert_interventions_by_student') IS NOT NULL THEN
    CREATE INDEX alert_chain_by_student ON teaching.alert_decisions (course_id,student_id,revision DESC)
      INCLUDE (item_id) WHERE action IN ('intervene','review');
    DROP INDEX teaching.alert_interventions_by_student;
    INSERT INTO teaching.migration_conversions(source_version,source_digest,target_version)
      SELECT version,digest,20 FROM teaching.migrations WHERE version=10;
  END IF;
END
$upgrade$;
