-- Original platform announcements have role audiences and per-publication read receipts.
-- They are not public market announcements, nor course/class-assignment notices.
CREATE TABLE teaching.school_announcement_versions (
 iss text NOT NULL REFERENCES teaching.schools, id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 actor_id text NOT NULL, request_id uuid NOT NULL, status text NOT NULL CHECK(status IN ('草稿','已发布','已停用','删除')),
 audience text NOT NULL CHECK(audience IN ('全部','教师端','学生端')),title text NOT NULL,content text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(iss,id,version),
 UNIQUE(iss,actor_id,request_id),FOREIGN KEY(iss,actor_id) REFERENCES teaching.accounts(iss,id));
CREATE INDEX school_announcements_latest ON teaching.school_announcement_versions(iss,id,version DESC);
CREATE TABLE teaching.school_announcement_reads (
 iss text NOT NULL,id uuid NOT NULL,version integer NOT NULL,account_id text NOT NULL,
 read_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(iss,id,version,account_id),
 FOREIGN KEY(iss,id,version) REFERENCES teaching.school_announcement_versions(iss,id,version),
 FOREIGN KEY(iss,account_id) REFERENCES teaching.accounts(iss,id));
