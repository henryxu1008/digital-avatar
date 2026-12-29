-- Capture only the project sent by the server and an opaque response ID.
-- Never attribute a historical call to the project configured at upgrade time.
ALTER TABLE teaching.studio_provider_calls
  ADD COLUMN provider_project_id text CHECK (provider_project_id IS NULL OR
    (provider='openai' AND provider_project_id ~ '^proj_[a-zA-Z0-9_-]{1,128}$')),
  ADD COLUMN provider_request_id text CHECK (provider_request_id IS NULL OR
    (provider='openai' AND provider_request_id ~ '^[a-zA-Z0-9_-]{8,128}$'));

-- The dispatch-time index cannot cover late responses crossing UTC midnight.
CREATE INDEX ai_openai_response_window ON teaching.studio_provider_calls (iss,responded_at)
 WHERE provider='openai' AND responded_at IS NOT NULL;
