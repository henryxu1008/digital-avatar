import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile,createAvatarShare,avatarShares,shareAccess} from '../src/personal-avatar.ts';
import {publicProfile} from '../src/consultation.ts';
import {directoryFor} from '../src/agent-directory.ts';
import {governedAvatars,setAvatarRestriction} from '../src/avatar-moderation.ts';
import {emptyRouting,saveRouting,resolveModelRoute,courseWebSearchPolicy} from '../src/model-routing.ts';

test('avatar governance blocks external access and preserves owner configuration',()=>{
 let s=seedStore();const owner=activeUser(s,'S001'),other=activeUser(s,'S002'),admin=activeUser(s,'A001'),limited=activeUser(s,'A002');
 s={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],avatars:s.personal[owner.id].avatars.map(a=>a.id===101?{...a,name:'公开分身',intro:'简介',visibility:'公开'}:a)}}};
 s=createAvatarShare(s,owner,101,{expiresAt:new Date(Date.now()+86400000).toISOString(),limit:2,permission:'浏览'});
 const ticket=avatarShares(s,owner,101)[0].id;
 assert.ok(publicProfile(s,{ownerId:owner.id,avatarId:101}));assert.ok(shareAccess(s,owner.id,101,ticket,other.id));
 assert.equal(setAvatarRestriction(s,limited,owner.id,101,true,'原因'),s);
 assert.ok(governedAvatars(s,admin).some(a=>a.ownerId===owner.id&&a.id===101));
 s=setAvatarRestriction(s,admin,owner.id,101,true,'审核限制');
 assert.equal(publicProfile(s,{ownerId:owner.id,avatarId:101}),null);
 assert.equal(shareAccess(s,owner.id,101,ticket,other.id),undefined);
 assert.equal(directoryFor(s,other,[]).some(a=>a.id==='shared-'+owner.id+'-101'),false);
 assert.ok(directoryFor(s,owner,[]).some(a=>a.id==='personal-101'));
 s=setAvatarRestriction(s,admin,owner.id,101,false,'复核恢复');
 assert.ok(publicProfile(s,{ownerId:owner.id,avatarId:101}));
});

test('school search policy defaults to deny and sensitive courses cannot override it',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 assert.equal(courseWebSearchPolicy(s,1).allowed,false);
 const config={...emptyRouting(),allowCourseWebSearch:true,sensitiveCourseIds:[1]};
 assert.equal(saveRouting(s,teacher,config),s);
 s=saveRouting(s,admin,config);
 assert.equal(courseWebSearchPolicy(s,1).allowed,false);
 assert.equal(courseWebSearchPolicy(s,2).allowed,true);
});
test('model routing validates permissions and sensitive course local requirements',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),other=activeUser(s,'S002'),model=s.models.find(m=>m.enabled);
 model.name='test-model';model.connection={kind:'cloud-compatible',endpoint:'https://example.com/v1'};
 let config={...emptyRouting(),defaultModelId:model.id,sensitiveCourseIds:[1]};
 assert.equal(saveRouting(s,teacher,config),s);s=saveRouting(s,admin,config);
 assert.match(resolveModelRoute(s,student,'课堂答疑',1).error,/本地/);
 assert.match(resolveModelRoute(s,other,'课堂答疑',1).error,/权限/);
 model.connection={kind:'ollama',endpoint:'http://localhost:8080'};
 config={...config,localEndpoints:{[model.id]:'http://localhost:8080'},restrictUsers:true,allowedUserIds:[student.id]};
 assert.equal(saveRouting(s,admin,config,'本地模型'),s);s=saveRouting(s,admin,config);
 assert.deepEqual(resolveModelRoute(s,student,'课堂答疑',1),{modelId:model.id,local:true});
 assert.match(resolveModelRoute(s,teacher,'课堂答疑',1).error,/白名单/);
 assert.equal(saveRouting(s,admin,{...config,localEndpoints:{[model.id]:'https://user:secret@example.com'}},'本地模型'),s);
});

test('text routes reject image-only models and allow text chat models',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001'),model=s.models.find(m=>m.enabled);
 model.name='image-only';model.connection={kind:'cloud-compatible',endpoint:'https://example.com/v1'};
 model.inputs=['text'];model.outputs=['image'];model.tasks=['image-generation'];
 const config={...emptyRouting(),defaultModelId:model.id};
 assert.equal(saveRouting(s,admin,config),s);
 assert.match(resolveModelRoute({...s,modelRouting:config},student,'课堂答疑').error,/文本对话/);
 model.outputs=['text'];model.tasks=['chat'];
 assert.notEqual(saveRouting(s,admin,config),s);
});
