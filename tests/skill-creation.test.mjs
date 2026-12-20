import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {directInstructionDraft,parseInstructionDraft,instructionSkillInput} from '../src/skill-creation.ts';
import {saveSkill,skillsFor,bindSkill,skillConfigError} from '../src/student-skills.ts';
import {grsaiSkillInstruction,isInstructionSkill} from '../src/grsai-skill-text.ts';

test('instruction drafts validate AI output and retain user instructions',()=>{
 const draft=directInstructionDraft('根据知识点生成练习题。附答案和解析。');
 assert.equal(draft.instruction,'根据知识点生成练习题。附答案和解析。');
 assert.throws(()=>directInstructionDraft(' '));
 assert.throws(()=>parseInstructionDraft('not json'));
 assert.throws(()=>parseInstructionDraft('{"name":"x"}'));
 assert.deepEqual(parseInstructionDraft('```json\n{"name":"讲解","description":"讲概念","instruction":"先定义再举例"}\n```'),
  {name:'讲解',description:'讲概念',instruction:'先定义再举例'});
});
test('personal instruction skills can be saved and bound by their owner',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 const input=instructionSkillInput({name:'案例拆解',description:'整理案例',instruction:'区分事实与推论。'});
 assert.equal(skillConfigError(s,teacher,input),'');
 assert.equal(saveSkill(s,admin,input),s);
 s=saveSkill(s,teacher,input);
 const skill=skillsFor(s,teacher).find(k=>k.name==='案例拆解');
 assert.ok(skill);assert.ok(isInstructionSkill(skill));assert.ok(grsaiSkillInstruction(skill).includes(input.config));
 assert.ok(!skillsFor(s,student).some(k=>k.id===skill.id));
 const avatarId=s.personal[teacher.id].avatars[0]?.id;
 if(avatarId!==undefined){s=bindSkill(s,teacher,skill.id,avatarId,true);assert.ok(skillsFor(s,teacher).find(k=>k.id===skill.id).avatarIds.includes(avatarId))}
 assert.equal(saveSkill(s,teacher,input),s);
});
