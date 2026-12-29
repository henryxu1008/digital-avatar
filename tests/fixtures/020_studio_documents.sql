-- Keep 011/012 receipts intact. A document may need multiple continuation
-- requests, all with distinct call IDs but a single invocation and charge.
ALTER TABLE teaching.studio_provider_calls
  DROP CONSTRAINT studio_provider_calls_kind_check,
  DROP CONSTRAINT studio_provider_calls_phase_check,
  DROP CONSTRAINT studio_provider_calls_invocation_id_phase_key,
  ADD CONSTRAINT studio_provider_calls_document_kind_check CHECK (
    kind IN ('自测题','记忆闪卡','思维导图','课件PPT')
  ),
  ADD CONSTRAINT studio_provider_calls_document_phase_check CHECK (
    phase='generation' OR
    (kind IN ('自测题','记忆闪卡') AND phase IN ('repair','review')) OR
    (kind IN ('思维导图','课件PPT') AND phase='continuation')
  );

CREATE UNIQUE INDEX studio_provider_calls_single_phase
  ON teaching.studio_provider_calls(invocation_id,phase) WHERE phase<>'continuation';
