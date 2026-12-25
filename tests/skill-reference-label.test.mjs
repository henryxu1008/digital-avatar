import test from 'node:test';
import assert from 'node:assert/strict';
import {skillReferenceLabel} from '../src/skill-reference-label.ts';

test('reference labels prefer Chinese headings and keep unknown paths out of labels',()=>{
 assert.equal(skillReferenceLabel('references/error-types.md','# 错因分类\n正文',0),'错因分类');
 assert.equal(skillReferenceLabel('references/feedback-format.md','Plain text',1),'反馈格式');
 assert.equal(skillReferenceLabel('references/custom-name.md','# English title',2),'参考资料 3');
 assert.equal(skillReferenceLabel('references/教学案例.txt','正文',3),'教学案例');
});
