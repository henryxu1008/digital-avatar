-- Self-service presentation preferences are not changes to the school directory.
CREATE TABLE teaching.personal_language(
 iss text NOT NULL, account_id text NOT NULL, revision integer NOT NULL CHECK(revision>0),
 language text NOT NULL CHECK(language IN ('zh','en')), request_id uuid NOT NULL,
 PRIMARY KEY(iss,account_id), FOREIGN KEY(iss,account_id) REFERENCES teaching.accounts(iss,id));
