import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {platformSkills,platformSkillIssue} from '../src/platform-skills.ts';
import {addSkillCategory,deleteSkillCategory,enabledSkillCategories,moveSkillCategory,renameSkillCategory,setSkillCategoryEnabled,skillCategoryReferences,skillCategorySettings} from '../src/skill-categories.ts';

test('skill categories can be customized, ordered and protected by permission',()=>{
 let s=legacySeedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 assert.equal(addSkillCategory(s,teacher,'实践指导'),s);
 s=addSkillCategory(s,admin,'实践指导');
 assert.ok(enabledSkillCategories(s).includes('实践指导'));
 assert.equal(addSkillCategory(s,admin,'实践指导'),s);
 const moved=moveSkillCategory(s,admin,'实践指导',-1);
 assert.notDeepEqual(skillCategorySettings(moved),skillCategorySettings(s));
 s=deleteSkillCategory(moved,admin,'实践指导');
 assert.ok(!enabledSkillCategories(s).includes('实践指导'));
});

test('renames migrate live and draft metadata, and referenced categories cannot be deleted',()=>{
 let s=legacySeedStore();const admin=activeUser(s,'A001'),skill=platformSkills(s)[0],name=skill.category;
 assert.ok(skillCategoryReferences(s,name)>0);
 assert.equal(deleteSkillCategory(s,admin,name),s);
 s=renameSkillCategory(s,admin,name,'自定义学习支持');
 assert.equal(platformSkills(s).find(k=>k.id===skill.id).category,'自定义学习支持');
 s=setSkillCategoryEnabled(s,admin,'自定义学习支持',false);
 assert.ok(!enabledSkillCategories(s).includes('自定义学习支持'));
 assert.ok(platformSkillIssue(s,{...skill,id:'builtin-new-test',category:'自定义学习支持'}));
 assert.equal(platformSkillIssue(s,{...platformSkills(s).find(k=>k.id===skill.id),enabled:false}),'');
});
