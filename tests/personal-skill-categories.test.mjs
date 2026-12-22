import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {changePersonalSkillCategory,personalSkillCategories} from '../src/personal-skill-categories.ts';
import {saveSkill,skillConfigError} from '../src/student-skills.ts';

test('personal categories are isolated, rename skills and protect references',()=>{
 let s=legacySeedStore();const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 assert.equal(changePersonalSkillCategory(s,admin,'add','备课'),s);
 s=changePersonalSkillCategory(s,teacher,'add','备课');
 assert.deepEqual(personalSkillCategories(s,student),[]);
 assert.equal(changePersonalSkillCategory(s,teacher,'add',' 备课 '),s);
 const input={name:'个人备课',description:'整理教学重点',category:'备课',kind:'prompt',fields:[],outputSchema:'{"type":"object"}',config:'整理材料',avatarIds:[],enabled:true};
 assert.ok(skillConfigError(s,student,input));
 s=saveSkill(s,teacher,input);
 assert.equal(changePersonalSkillCategory(s,teacher,'delete','备课'),s);
 s=changePersonalSkillCategory(s,teacher,'rename','备课','教学');
 assert.equal(s.personal.T001.skills.find(k=>k.name==='个人备课').category,'教学');
 assert.deepEqual(personalSkillCategories(s,student),[]);
});
