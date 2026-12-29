-- Reconcile the document ledger with 021's multi-channel accounting.
-- Only documents may continue. Other channels retain their own retry rules.
ALTER TABLE teaching.studio_provider_calls
  ADD CONSTRAINT studio_provider_calls_document_phase_check CHECK (
    channel<>'studio' OR phase='generation' OR
    (kind IN ('自测题','记忆闪卡') AND phase IN ('repair','review')) OR
    (kind IN ('思维导图','课件PPT') AND phase='continuation')
  );
CREATE UNIQUE INDEX studio_provider_calls_single_phase
  ON teaching.studio_provider_calls(invocation_id,phase)
  WHERE channel='studio' AND phase<>'continuation';
