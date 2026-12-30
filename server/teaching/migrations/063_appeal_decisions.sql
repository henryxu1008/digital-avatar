-- The appeal references a historical decision, not the current live version.
CREATE UNIQUE INDEX one_appeal_per_rejection ON teaching.market_cases
 (iss,owner_role,owner_id,(form->'review'->>'productId'),(form->'review'->>'version'))
 WHERE kind='appeal' AND form ? 'review';
