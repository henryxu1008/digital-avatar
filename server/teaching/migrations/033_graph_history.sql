-- A 031 record has no roster revision. Only a confirmed historic withdrawal
-- may use the original school audit timestamp as its cut-off. Ordinary 032
-- withdrawals still compare roster revisions and never use wall clock time.
-- The key list holds only jobs created after the withdrawal but bound to an
-- earlier edition. No plans, excerpts or accounting data are copied.
ALTER TABLE teaching.graph_revocations
  ADD COLUMN historical_at timestamptz,
  ADD COLUMN stale_batches text[] NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX graph_history_ticket ON teaching.school_audit (iss,ticket)
 WHERE action='graph.history';
