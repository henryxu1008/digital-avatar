ALTER TABLE teaching.school_identities
 DROP CONSTRAINT school_identities_permissions_check,
 ADD CONSTRAINT school_identities_permissions_check CHECK (permissions <@ ARRAY[
 'knowledge:manage','experiments:manage','experiments:finalize','credits:manage','products:manage','products:operate','ops:read']);

-- Guest conversations have a separate identity domain. Keep campus FKs for
-- every other owner and participant. Guests never join a campus group.
ALTER TABLE teaching.conversations
 ADD COLUMN market boolean NOT NULL DEFAULT false,
 DROP CONSTRAINT conversations_iss_owner_id_fkey,
 ADD COLUMN campus_owner text GENERATED ALWAYS AS
  (CASE WHEN owner_role<>'访客端' THEN owner_id END) STORED,
 ADD FOREIGN KEY(iss,campus_owner) REFERENCES teaching.accounts,
 ADD CHECK(owner_role<>'访客端' OR (market AND owner_id LIKE 'visitor-%')),
 ADD CHECK(NOT market OR (NOT is_group AND course_id IS NULL AND discussion_id IS NULL)),
 ADD UNIQUE(iss,id,owner_id,owner_role);
ALTER TABLE teaching.conversation_members
 DROP CONSTRAINT conversation_members_iss_account_id_fkey,
 ADD COLUMN campus_member text GENERATED ALWAYS AS
  (CASE WHEN role<>'访客端' THEN account_id END) STORED,
 ADD FOREIGN KEY(iss,campus_member) REFERENCES teaching.accounts,
 ADD COLUMN guest_id text GENERATED ALWAYS AS (CASE WHEN role='访客端' THEN account_id END) STORED,
 ADD FOREIGN KEY(iss,room_id,guest_id,role) REFERENCES teaching.conversations(iss,id,owner_id,owner_role);

CREATE TABLE teaching.market_products(
 iss text NOT NULL, id text NOT NULL, owner_id text NOT NULL, owner_role text NOT NULL,
 revision integer NOT NULL CHECK(revision>0), version integer NOT NULL CHECK(version>0),
 state text NOT NULL CHECK(state IN ('pending','rejected','publishing','live','withdrawn')),
 reason text, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,id), FOREIGN KEY(iss,owner_id) REFERENCES teaching.accounts
);
CREATE TABLE teaching.market_versions(
 iss text NOT NULL, product_id text NOT NULL, version integer NOT NULL,
 name text NOT NULL, description text NOT NULL, spec jsonb NOT NULL, digest text NOT NULL,
 PRIMARY KEY(iss,product_id,version), FOREIGN KEY(iss,product_id) REFERENCES teaching.market_products
);
CREATE TABLE teaching.market_decisions(
 iss text NOT NULL, product_id text NOT NULL, version integer NOT NULL, revision integer NOT NULL,
 actor_id text NOT NULL, action text NOT NULL, reason text, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,product_id,revision), FOREIGN KEY(iss,product_id,version) REFERENCES teaching.market_versions
);
CREATE TABLE teaching.market_receipts(
 iss text NOT NULL, actor_id text NOT NULL, actor_role text NOT NULL, request_id uuid NOT NULL,
 checksum text NOT NULL, receipt jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,actor_id,actor_role,request_id)
);
CREATE TABLE teaching.market_deliveries(
 iss text NOT NULL, product_id text NOT NULL, version integer NOT NULL, revision integer NOT NULL,
 target text NOT NULL CHECK(target IN ('pricing','share','open')), active boolean NOT NULL,
 delivered_at timestamptz, attempts integer NOT NULL DEFAULT 0, due_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,product_id,revision,target),
 FOREIGN KEY(iss,product_id,version) REFERENCES teaching.market_versions
);
CREATE INDEX market_retry ON teaching.market_deliveries(iss,due_at) WHERE delivered_at IS NULL;
CREATE TABLE teaching.market_calls(
 iss text NOT NULL, product_id text NOT NULL, version integer NOT NULL, buyer_id text NOT NULL,
 buyer_role text NOT NULL, request_id uuid NOT NULL, room_id uuid NOT NULL, task_id uuid PRIMARY KEY,
 channel text NOT NULL CHECK(channel IN ('site','open','visitor')), access_ref text, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(iss,buyer_id,buyer_role,request_id),
 FOREIGN KEY(iss,product_id,version) REFERENCES teaching.market_versions,
 FOREIGN KEY(iss,room_id,buyer_id,buyer_role) REFERENCES teaching.conversations(iss,id,owner_id,owner_role),
 FOREIGN KEY(iss,room_id,task_id) REFERENCES teaching.conversation_tasks(iss,room_id,id)
);
CREATE TABLE teaching.market_accruals(
 iss text NOT NULL, attempt uuid NOT NULL, task_id uuid UNIQUE NOT NULL REFERENCES teaching.market_calls,
 owner_id text NOT NULL, charged_units bigint NOT NULL, author_units bigint NOT NULL,
 platform_units bigint NOT NULL, commission_units bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(iss,attempt), FOREIGN KEY(iss,attempt) REFERENCES teaching.wallet_confirmations,
 CHECK(author_units>=0 AND commission_units>=0 AND platform_units>=commission_units
       AND charged_units=author_units+platform_units)
);
DO $$ DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['market_versions','market_decisions','market_receipts','market_calls','market_accruals'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_market BEFORE UPDATE OR DELETE ON teaching.%I
     FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change()',tab);
 END LOOP;
END $$;
