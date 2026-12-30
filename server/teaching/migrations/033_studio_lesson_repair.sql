-- A rejected lesson step may use one repair in the same invocation. The
-- partial unique index from 030 still enforces one call per non-continuation
-- phase. Other Studio documents keep their existing dispatch rules.
ALTER TABLE teaching.studio_provider_calls
  DROP CONSTRAINT studio_provider_calls_document_phase_check,
  ADD CONSTRAINT studio_provider_calls_document_phase_check CHECK (
    channel<>'studio' OR phase='generation' OR
    (kind IN ('自测题','记忆闪卡') AND phase IN ('repair','review')) OR
    (kind IN ('思维导图','课件PPT') AND phase='continuation') OR
    (kind='课件PPT' AND phase='repair')
  );
