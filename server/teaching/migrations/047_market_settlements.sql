-- Immutable statements and decisions. A rejected proposal retains its exact
-- lines for audit. Only approval claims the source transactions permanently.
CREATE TABLE teaching.market_settlements(
 iss text NOT NULL, id uuid NOT NULL, owner_id text NOT NULL, product_id text NOT NULL,
 version integer NOT NULL, proposer text NOT NULL CHECK(proposer<>owner_id),
 units bigint NOT NULL CHECK(units BETWEEN 1 AND 9007199254740991),
 line_count integer NOT NULL CHECK(line_count BETWEEN 1 AND 500),
 digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,id), FOREIGN KEY(iss,product_id,version) REFERENCES teaching.market_versions,
 FOREIGN KEY(iss,proposer) REFERENCES teaching.accounts, FOREIGN KEY(iss,owner_id) REFERENCES teaching.accounts,
 UNIQUE(iss,id,proposer,owner_id)
);
CREATE INDEX settlement_history ON teaching.market_settlements(iss,owner_id,created_at DESC);
CREATE TABLE teaching.market_settlement_lines(
 iss text NOT NULL, batch uuid NOT NULL, charge uuid NOT NULL,
 PRIMARY KEY(iss,batch,charge), FOREIGN KEY(iss,batch) REFERENCES teaching.market_settlements,
 FOREIGN KEY(iss,charge) REFERENCES teaching.market_accruals
);
CREATE INDEX settlement_source ON teaching.market_settlement_lines(iss,charge);
CREATE TABLE teaching.market_settlement_decisions(
 iss text NOT NULL, batch uuid NOT NULL, proposer text NOT NULL, owner_id text NOT NULL,
 reviewer text NOT NULL, approved boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,batch), FOREIGN KEY(iss,reviewer) REFERENCES teaching.accounts,
 FOREIGN KEY(iss,batch,proposer,owner_id) REFERENCES teaching.market_settlements(iss,id,proposer,owner_id),
 CHECK(reviewer<>owner_id AND (NOT approved OR reviewer<>proposer)),
 UNIQUE(iss,batch,approved)
);
CREATE TABLE teaching.market_settlement_claims(
 iss text NOT NULL, batch uuid NOT NULL, charge uuid NOT NULL,
 approved boolean NOT NULL DEFAULT true CHECK(approved),
 PRIMARY KEY(iss,charge),
 FOREIGN KEY(iss,batch,charge) REFERENCES teaching.market_settlement_lines,
 FOREIGN KEY(iss,batch,approved) REFERENCES teaching.market_settlement_decisions(iss,batch,approved)
);
CREATE TABLE teaching.market_settlement_payments(
 iss text NOT NULL, batch uuid NOT NULL, attempt uuid NOT NULL,
 approved boolean NOT NULL DEFAULT true CHECK(approved), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(iss,batch), UNIQUE(iss,attempt),
 FOREIGN KEY(iss,batch,approved) REFERENCES teaching.market_settlement_decisions(iss,batch,approved),
 FOREIGN KEY(iss,attempt) REFERENCES teaching.wallet_confirmations
);
DO $$ DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['market_settlements','market_settlement_lines','market_settlement_decisions',
   'market_settlement_claims','market_settlement_payments'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_settlement BEFORE UPDATE OR DELETE ON teaching.%I
     FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change()',tab);
 END LOOP;
END $$;
