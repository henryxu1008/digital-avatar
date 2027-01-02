-- Durable, non-content marker for private previews whose original ID may
-- only be recovered, never re-dispatched through another voice action.
-- Existing calls remain unmarked; do not infer private intent from history.
ALTER TABLE teaching.studio_provider_calls
 ADD COLUMN private_voice_preview boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT studio_provider_calls_private_voice_preview_check
 CHECK (NOT private_voice_preview OR channel='voice');
