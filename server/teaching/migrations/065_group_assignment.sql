-- A display label in one discussion does not change the campus role or permissions.
ALTER TABLE teaching.conversation_members ADD COLUMN assignment text
 CHECK (char_length(assignment) BETWEEN 1 AND 60);
