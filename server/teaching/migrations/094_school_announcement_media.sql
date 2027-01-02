-- Originals use the existing private, quota-controlled PG/S3 manifest and immutable
-- chunks. There is no parallel blob store and no independently public media URL.
ALTER TABLE teaching.resource_files DROP CONSTRAINT resource_files_purpose_check;
ALTER TABLE teaching.resource_files ADD CHECK (purpose IN ('knowledge','skill','workspace','avatar','announcement'));
ALTER TABLE teaching.resource_files ADD CHECK (purpose<>'announcement' OR
  (owner_role='管理端' AND size_bytes<=10485760 AND char_length(name)<=200));

CREATE TABLE teaching.school_announcement_files (
 iss text NOT NULL, id uuid NOT NULL, version integer NOT NULL,
 ordinal smallint NOT NULL CHECK(ordinal BETWEEN 0 AND 2), file_id uuid NOT NULL,
 PRIMARY KEY(iss,id,version,ordinal), UNIQUE(iss,id,version,file_id),
 FOREIGN KEY(iss,id,version) REFERENCES teaching.school_announcement_versions,
 FOREIGN KEY(iss,file_id) REFERENCES teaching.resource_files(iss,id)
);
