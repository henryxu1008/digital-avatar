import assert from 'node:assert/strict';
import test from 'node:test';
import {teachingIntent,normalizeTeachingOutput,teachingOutputIssue} from '../shared/teaching-format.mjs';
test('valid upstream Markdown is a reviewable personal draft, not invented citations or an automatic publication',()=>{
 const text='# 学生资料\n'+('先独立读题，把已知条件整理成表格，再逐项验证各变量。').repeat(5);
 const parse=(raw,stage)=>normalizeTeachingOutput(raw,2,'备课','请帮我补齐缺失的部分',stage);
 for(const stage of ['supplement','guide']){
  const raw=parse(text,stage),out=JSON.parse(raw);assert.equal(out.lesson,text);assert.deepEqual(out.sources,[]);assert.equal(teachingOutputIssue(raw,2,'备课','',stage),'');
  assert.equal(parse('太短',stage),null);assert.equal(parse('{"lesson":"'+text,stage),null);
  assert.equal(teachingOutputIssue(parse(text+'\n净收益为 10',stage),2,'备课','',stage),'lesson-dangling-amount');
 }
 assert.equal(parse(text,'review'),null);assert.equal(teachingIntent('备课','请帮我补齐缺失的部分'),'material-revision');
});
test('natural classroom question request still requires three complete answer keys and actual materials',()=>{
 const q='帮我设计3个课堂问题',p={label:'按钮',prompt:'请解释速度和位移。',answer:'根据材料梳理。'};
 assert.equal(teachingIntent('答疑',q),'classroom-prompts');assert.equal(teachingIntent('备课','为学生准备3个预习问题'),'prompts');
 assert.notEqual(teachingIntent('答疑','给我3道测验题'),'classroom-prompts');
 const validate=(rows,refs)=>teachingOutputIssue(normalizeTeachingOutput(JSON.stringify({answer:'题目已整理。',sources:refs,studentPrompts:rows}),2,'答疑',q),2,'答疑',q);
 assert.equal(validate([p,p,p],[2]),'');assert.equal(validate([p,p,p],[3]),'source-index-invalid');assert.equal(validate([p,p,{...p,answer:''}],[1]),'student-prompt-answer-invalid');
});
