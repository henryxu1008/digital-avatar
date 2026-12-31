-- A whole grounded card deck is one ordinary generation, never an implicit continuation.
ALTER TABLE teaching.studio_provider_calls DROP CONSTRAINT studio_provider_calls_channel_kind_check;
ALTER TABLE teaching.studio_provider_calls
  ADD CONSTRAINT studio_provider_calls_channel_kind_check CHECK (
    (channel='studio' AND kind IN ('自测题','记忆闪卡','思维导图','课件PPT','知识信息图','知识卡片与学习笔记')
      AND course_id IS NOT NULL AND model_id IS NOT NULL AND revision IS NOT NULL)
    OR (channel<>'studio' AND kind=channel)
  );
