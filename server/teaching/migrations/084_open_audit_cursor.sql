-- Limit the original open-console recent-receipts view without scanning other schools.
CREATE INDEX market_open_recent_events ON teaching.market_open_events(issuer,created_at DESC,ref,request_id);
