-- An immutable event records the operator's actual assignment/priority on
-- this revision. Older events have no such information; do not reconstruct it.
ALTER TABLE teaching.market_events ADD COLUMN ticket_dispatch jsonb;
