-- Limit independent school monitoring to outstanding responses and
-- unfinished or retained Studio tasks, even with years of completed work.
CREATE INDEX ai_studio_verdict_pending ON teaching.studio_provider_calls (iss,lease_until)
 WHERE channel='studio' AND outcome='received';
CREATE INDEX studio_batch_open ON teaching.studio_batches (iss,state)
 WHERE state<>'completed';
