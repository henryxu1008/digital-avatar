-- Teacher revisions belong to an individual actor. Directory imports still
-- own teaching.resources and the active version flag on that table.
CREATE TABLE teaching.resource_reviews (
 iss text NOT NULL,
 teacher_id text NOT NULL,
 course_id integer NOT NULL,
 resource_id text NOT NULL,
 revision integer NOT NULL CHECK (revision>0),
 base_version integer NOT NULL,
 body text NOT NULL CHECK (btrim(body)<>'' AND char_length(body)<=100000),
 request_id uuid NOT NULL,
 digest text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY (iss,teacher_id,course_id,resource_id,revision),
 UNIQUE (iss,teacher_id,request_id),
 FOREIGN KEY (iss,teacher_id) REFERENCES teaching.accounts,
 FOREIGN KEY (iss,course_id) REFERENCES teaching.courses(iss,course_id),
 FOREIGN KEY (course_id,resource_id,base_version) REFERENCES teaching.resources
);
CREATE TRIGGER immutable_resource_reviews BEFORE UPDATE OR DELETE ON teaching.resource_reviews
 FOR EACH STATEMENT EXECUTE FUNCTION teaching.reject_graph_change();
