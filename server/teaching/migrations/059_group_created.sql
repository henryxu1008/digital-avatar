-- Previous room creation times cannot be derived from the last message or edit.
-- Existing rows retain NULL and are shown with an update date.
ALTER TABLE teaching.conversations ADD COLUMN created_at timestamptz;
ALTER TABLE teaching.conversations ALTER COLUMN created_at SET DEFAULT now();
