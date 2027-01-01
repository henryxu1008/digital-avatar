-- Keep only an immutable reference to the preceding registered task. No
-- duplicate model content or wallet state. Existing grants on this table apply.
ALTER TABLE teaching.teacher_task_refs
 ADD COLUMN prep_stage text CHECK(prep_stage IN ('review','supplement','guide')),
 ADD COLUMN prep_task_id uuid,
 ADD CONSTRAINT teacher_task_prep_scope CHECK (
   CASE WHEN prep_stage IS NULL THEN prep_task_id IS NULL
        WHEN prep_stage='review' THEN mode='备课' AND prep_task_id IS NULL
        ELSE mode='备课' AND prep_task_id IS NOT NULL AND prep_task_id<>id END),
 ADD FOREIGN KEY(iss,teacher_id,prep_task_id) REFERENCES teaching.teacher_task_refs(iss,teacher_id,id);
