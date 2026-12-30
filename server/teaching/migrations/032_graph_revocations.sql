-- A grant can return under the same name. Keep the withdrawal boundary
-- independently of immutable proposals and graph history. The directory
-- role may only append teacher withdrawals, never inspect proposal data.
CREATE TABLE teaching.graph_revocations (
  course_id integer NOT NULL REFERENCES teaching.courses,
  kind text NOT NULL DEFAULT 'teacher' CHECK (kind IN ('teacher','material')),
  subject text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  PRIMARY KEY (course_id,kind,subject,revision)
);
ALTER TABLE teaching.graph_proposals ADD COLUMN roster_revision integer NOT NULL DEFAULT 0;
