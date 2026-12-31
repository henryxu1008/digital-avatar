-- A reviewer may decide on a proposal, never change a school enrollment.
ALTER TABLE teaching.school_identities DROP CONSTRAINT school_identities_permissions_check,
 ADD CONSTRAINT school_identities_permissions_check CHECK (permissions <@ ARRAY[
 'knowledge:manage','experiments:manage','experiments:finalize','credits:manage','products:manage',
 'products:operate','ops:read','safety:manage','content:review','models:manage','open:manage','directory:read',
 'memory:manage','memory:use','voice:manage','payments:manage','payments:finance','courses:read',
 'skills:manage','mcp:manage','sandbox:manage','roster:review']);
CREATE TABLE teaching.roster_candidates (
 iss text NOT NULL,class_id text NOT NULL,student_id text NOT NULL,
 PRIMARY KEY(iss,class_id,student_id),FOREIGN KEY(iss,class_id) REFERENCES teaching.classes,
 FOREIGN KEY(iss,student_id) REFERENCES teaching.accounts
);
CREATE TABLE teaching.roster_proposals (
 iss text NOT NULL,id uuid NOT NULL,class_id text NOT NULL,teacher text NOT NULL,
 student_ids text[] NOT NULL CHECK(cardinality(student_ids) BETWEEN 1 AND 500),
 created_revision integer NOT NULL CHECK(created_revision>0),
 PRIMARY KEY(iss,id),FOREIGN KEY(iss,class_id) REFERENCES teaching.classes,
 FOREIGN KEY(iss,teacher) REFERENCES teaching.accounts
);
CREATE INDEX roster_proposals_class ON teaching.roster_proposals(iss,class_id,id);
CREATE TABLE teaching.roster_reviews (
 iss text NOT NULL,id uuid NOT NULL,approver text NOT NULL,approve boolean NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),review_revision integer NOT NULL CHECK(review_revision>0),
 PRIMARY KEY(iss,id),FOREIGN KEY(iss,id) REFERENCES teaching.roster_proposals,
 FOREIGN KEY(iss,approver) REFERENCES teaching.accounts
);
-- Written only by the authoritative directory/import role, not the Web.
CREATE TABLE teaching.roster_observations (
 iss text NOT NULL,id uuid NOT NULL,matched boolean NOT NULL,source_revision integer NOT NULL CHECK(source_revision>0),
 PRIMARY KEY(iss,id),FOREIGN KEY(iss,id) REFERENCES teaching.roster_proposals
);
CREATE TABLE teaching.roster_proposal_receipts (
 iss text NOT NULL,actor text NOT NULL,request_id uuid NOT NULL,digest text NOT NULL,id uuid NOT NULL,
 PRIMARY KEY(iss,actor,request_id),FOREIGN KEY(iss,id) REFERENCES teaching.roster_proposals
);
