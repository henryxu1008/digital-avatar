-- Keep the original in P2. A portrait is part of one immutable revision,
-- never a public asset, an input to the model, or a mutable profile column.
ALTER TABLE teaching.avatar_revisions
 ADD COLUMN image_file_id uuid,
 ADD FOREIGN KEY (iss,image_file_id) REFERENCES teaching.resource_files(iss,id);
