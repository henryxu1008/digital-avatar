-- One optional, operator-funded classifier call per invocation. Its usage
-- belongs to the provider ledger and never changes the student's receipt.
ALTER TABLE teaching.studio_provider_calls
  DROP CONSTRAINT studio_provider_calls_phase_check,
  ADD CONSTRAINT studio_provider_calls_phase_check
    CHECK (phase IN ('generation','repair','review'));
