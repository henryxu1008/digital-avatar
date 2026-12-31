-- An independent permission. No existing subject acquires it on upgrade.
ALTER TABLE teaching.school_identities
 DROP CONSTRAINT school_identities_permissions_check,
 ADD CONSTRAINT school_identities_permissions_check
 CHECK (permissions <@ ARRAY['knowledge:manage','experiments:manage','experiments:finalize','credits:manage']);

-- No invented registration date for pre-existing accounts.
ALTER TABLE teaching.accounts ADD COLUMN registered_at timestamptz;
ALTER TABLE teaching.accounts ALTER COLUMN registered_at SET DEFAULT clock_timestamp();

CREATE TABLE teaching.wallet_automation (
 iss text PRIMARY KEY REFERENCES teaching.schools,
 revision uuid NOT NULL,
 actor text NOT NULL,
 rule jsonb NOT NULL,
 run_id uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_check timestamptz,
 last_issue text,
 FOREIGN KEY(iss,run_id) REFERENCES teaching.wallet_audits
);

-- The server records an award only after confirmation by the wallet.
-- Neither an operator change nor a role change should pay it again.
CREATE TABLE teaching.wallet_automation_awards (
 iss text NOT NULL REFERENCES teaching.wallet_automation,
 business_id text NOT NULL,
 account_id text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('registration','monthly')),
 period text NOT NULL,
 delta_units bigint NOT NULL CHECK (delta_units>0),
 revision uuid NOT NULL,
 actor text NOT NULL,
 detail jsonb NOT NULL,
 applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,business_id),
 UNIQUE(iss,account_id,kind,period),
 FOREIGN KEY(iss,account_id) REFERENCES teaching.accounts
);
