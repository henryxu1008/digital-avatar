-- Only the question explicitly submitted by a learner enters the teacher queue.
-- Its source is a private, authorized discussion. The first resolution wins.
CREATE TABLE teaching.course_qa_requests (
 id uuid NOT NULL,
 course_id integer NOT NULL REFERENCES teaching.courses(course_id),
 action text NOT NULL CHECK (action IN ('submit','withdraw','handle')),
 actor text NOT NULL,
 turn_id uuid REFERENCES teaching.discussions(id),
 question text,
 normalized text,
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 revision smallint NOT NULL,
 PRIMARY KEY (id,revision),
 CHECK ((action='submit' AND revision=1 AND turn_id IS NOT NULL AND
         question IS NOT NULL AND length(question) BETWEEN 1 AND 300 AND normalized IS NOT NULL AND normalized<>'')
     OR (action<>'submit' AND revision=2 AND num_nonnulls(turn_id,question,normalized)=0))
);
CREATE INDEX course_qa_pending ON teaching.course_qa_requests(course_id,actor,normalized) WHERE revision=1;
