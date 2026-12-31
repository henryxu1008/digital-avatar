-- One upstream arrangement may span several classes. The original assignment
-- is the single settlement identity even when the last review is in another class.
ALTER TABLE teaching.experiment_assignments ADD COLUMN batch_root uuid REFERENCES teaching.experiment_assignments(id);
UPDATE teaching.experiment_assignments SET batch_root=id;
CREATE INDEX experiment_batch ON teaching.experiment_assignments(batch_root);
CREATE INDEX experiment_claim ON teaching.experiment_assignments(template_id,teacher_id) WHERE official;

ALTER TABLE teaching.experiment_templates
 ADD COLUMN teacher_quota integer CHECK (teacher_quota BETWEEN 1 AND 1000000),
 ADD COLUMN student_quota integer CHECK (student_quota BETWEEN 1 AND 1000000),
 ADD COLUMN lifecycle text CHECK (lifecycle IN ('草稿','已发布','已下架','已归档')),
 ADD COLUMN publications jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(publications)='array');
UPDATE teaching.experiment_templates SET lifecycle=CASE WHEN enabled THEN '已发布' ELSE '已下架' END
 WHERE official;
UPDATE teaching.experiment_templates SET publications=jsonb_build_array(jsonb_build_object(
 'version',revision,'publishedAt',updated_at,'title',title,'references',reference_text,
 'guide',guide,'acceptance',acceptance,'teacherOnly',true,'rewardPoints',reward_points,
 'teacherRewardPoints',teacher_reward_points)) WHERE official AND enabled;
