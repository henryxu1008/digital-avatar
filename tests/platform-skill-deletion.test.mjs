import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {platformSkills,platformSkillDeletionIssue,removePlatformSkill,savePlatformSkill} from '../src/platform-skills.ts';
import {validProductSkillSnapshot} from '../src/product-skill-snapshot.ts';

test('official skills can be removed without being reseeded and only by authorized admins',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),k=platformSkills(s).find(x=>x.id.startsWith('builtin-official-'));
 assert.ok(k);assert.equal(removePlatformSkill(s,teacher,k.id),s);
 const next=removePlatformSkill(s,admin,k.id);
 assert.ok(next.removedPlatformSkillIds.includes(k.id));
 assert.ok(!platformSkills(JSON.parse(JSON.stringify(next))).some(x=>x.id===k.id));
 assert.equal(savePlatformSkill(next,admin,k),next);
 assert.ok(next.audits[0].action.includes('删除'));
});
test('bindings and current products block deletion, archived versions retain their instructions',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),k=platformSkills(s).find(x=>x.id.startsWith('builtin-official-'));
 const avatar=s.personal.S001.avatars[0].id;
 s.personal.S001.skillBindings={[k.id]:[avatar]};
 assert.match(platformSkillDeletionIssue(s,k.id),/分身/);assert.equal(removePlatformSkill(s,admin,k.id),s);
 delete s.personal.S001.skillBindings;
 const p={id:'test',skillId:k.id,status:'已发布',versions:[{id:'test',skillId:k.id,status:'已发布'}]};
 s.personal.S001.trainingProducts=[p];
 assert.match(platformSkillDeletionIssue(s,k.id),/服务/);assert.equal(removePlatformSkill(s,admin,k.id),s);
 p.status='已下架';const next=removePlatformSkill(s,admin,k.id);
 const archived=next.personal.S001.trainingProducts[0];
 assert.ok(validProductSkillSnapshot(archived.skillSnapshot,k.id));
 assert.ok(validProductSkillSnapshot(archived.versions[0].skillSnapshot,k.id));
});

