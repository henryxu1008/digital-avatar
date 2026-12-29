-- 021 added an unnamed multi-column CHECK. Locate it by its columns, since
-- the generated constraint name depends on the other checks in the database.
DO $$
DECLARE
  previous_check name;
BEGIN
  SELECT conname INTO STRICT previous_check
    FROM pg_constraint c
   WHERE c.conrelid='teaching.studio_provider_calls'::regclass AND c.contype='c'
     AND c.conkey @> ARRAY(SELECT attnum FROM pg_attribute
                           WHERE attrelid=c.conrelid AND attname IN ('channel','kind'));
  EXECUTE format('ALTER TABLE teaching.studio_provider_calls DROP CONSTRAINT %I', previous_check);
END $$;

ALTER TABLE teaching.studio_provider_calls
  ADD CONSTRAINT studio_provider_calls_channel_kind_check CHECK (
    (channel='studio' AND kind IN ('自测题','记忆闪卡','思维导图','课件PPT')
      AND course_id IS NOT NULL AND model_id IS NOT NULL AND revision IS NOT NULL)
    OR (channel<>'studio' AND kind=channel)
  );
