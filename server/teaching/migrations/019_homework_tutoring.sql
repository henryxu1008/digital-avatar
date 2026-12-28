-- Private guidance is still a single course discussion and a single billed turn.
-- No copies of assignment text, unpublished keys or student drafts in the link.
ALTER TABLE teaching.discussions
 ADD COLUMN homework_id integer REFERENCES teaching.works(id),
 ADD COLUMN homework_item text,
 ADD CONSTRAINT homework_discussion_scope CHECK (
  (homework_id IS NULL AND homework_item IS NULL) OR
  (homework_id IS NOT NULL AND homework_item IS NOT NULL AND gateway_request_id IS NOT NULL)
 );
CREATE INDEX discussion_homework_history ON teaching.discussions
 (course_id,student_id,homework_id,homework_item,asked_at DESC,id DESC)
 WHERE homework_id IS NOT NULL;
