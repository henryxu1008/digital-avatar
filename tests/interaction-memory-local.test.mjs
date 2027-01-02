import assert from 'node:assert/strict';
import test from 'node:test';
import {legacySeedStore} from './legacy-demo-store.ts';
import {setLocalAvatarInteractionEnabled,localAvatarInteractionEnabled,setLocalInteractionEnabled,localInteractionEnabled,interactionMemoriesFor,captureInteractionMemory,removeInteractionMemory,recallInteractionMemory} from '../src/interaction-memory.ts';
const ref='general:r:q',q='如何比较面积？',answer='请检查原文。';
const cmd={ownerId:'S001',avatarId:101,participantId:'S001',kind:'普通会话',sourceRef:ref,question:q,answer};
function store(){const s=legacySeedStore();s.personal.S001.generalChats=[{id:'r',avatarId:101,messages:[{id:'q',role:'user',text:q},{id:'a',role:'assistant',text:answer,usageId:'receipt'}]}];return s;}
test('Pages local preview: only consenting own original, no retained transcript or recall; opt out does not resurrect',()=>{
 let s=store(),u=s.users[0],peer=s.users[1];assert.equal(localInteractionEnabled(s,u),false);assert.equal(captureInteractionMemory(s,cmd),s);
 s=setLocalInteractionEnabled(s,u,true);
 for(const x of [{participantId:'S002'},{avatarId:201},{sourceRef:'service:victim'},{sourceRef:'general:r:no'},{kind:'小组会话',groupId:'g'},{courseId:1},{answer:'not the original'}])assert.equal(captureInteractionMemory(s,{...cmd,...x}),s);
 s=captureInteractionMemory(s,cmd);assert.equal(s.personal.S001.interactionMemories.length,1);assert.ok(!JSON.stringify(s.personal.S001.interactionMemories).includes(q));
 const [row]=interactionMemoriesFor(s,u);assert.equal(row.sourceTurns[0].question,q);assert.equal(row.sourceTurns[0].answer,undefined);assert.deepEqual(interactionMemoriesFor(s,peer),[]);assert.deepEqual(recallInteractionMemory(s,u.id,101,{}),[]);
 assert.deepEqual(interactionMemoriesFor({...s,avatarRestrictions:[{ownerId:u.id,avatarId:101,blocked:true}]},u),[]);
 const attached=structuredClone(s);attached.personal.S001.generalChats[0].messages.unshift({id:'f',role:'user',text:'attached',attachment:{name:'notes.pdf'}});assert.deepEqual(interactionMemoriesFor(attached,u),[]);
 const archived=structuredClone(s);archived.personal.S001.generalChats[0].archivedAt='yesterday';assert.deepEqual(interactionMemoriesFor(archived,u),[]);
 assert.deepEqual(interactionMemoriesFor({...s,school:{}},u),[]);assert.equal(removeInteractionMemory(s,peer,row.id),s);
 s=setLocalInteractionEnabled(s,u,false);s=setLocalInteractionEnabled(s,u,true);assert.deepEqual(interactionMemoriesFor(s,u),[]);assert.equal(s.personal.S001.interactionMemories.length,1);
});
test('historical preview rows: no unverified summaries or metadata, preserve bytes instead of deleting',()=>{
 let s=store(),u=s.users[0];s.personal.S001.memorySettings={enabled:true,disabledAvatarIds:[]};
 const base={...cmd,id:'old',enabled:true,createdAt:'2025-01-01',updatedAt:'2025-01-02',title:'FOREIGN',content:'FOREIGN',groupNames:['FOREIGN'],sourceTurns:[{question:'FOREIGN'}]};
 s.personal.S001.interactionMemories=[base,{...base,id:'market',sourceRef:'service:other'},{...base,id:'mixed',sourceRefs:[ref,'group:other']}];
 const result=interactionMemoriesFor(s,u);assert.equal(result.length,1);assert.equal(result[0].id,'old');assert.ok(!JSON.stringify(result).includes('FOREIGN'));assert.equal(s.personal.S001.interactionMemories.length,3);
});

test('turning off a single avatar does not disable other avatars or revive a withdrawn source on re-enable',()=>{
 let s=store();const u=s.users[0],p=s.personal[u.id];
 p.avatars.push({...p.avatars[0],id:888,name:'第二个本地分身'});
 s=setLocalInteractionEnabled(s,u,true);s=captureInteractionMemory(s,cmd);
 assert.equal(interactionMemoriesFor(s,u).length,1);assert.equal(localAvatarInteractionEnabled(s,u,888),true);
 s=setLocalAvatarInteractionEnabled(s,u,101,false);
 assert.equal(localAvatarInteractionEnabled(s,u,101),false);assert.equal(localAvatarInteractionEnabled(s,u,888),true);
 s=setLocalAvatarInteractionEnabled(s,u,101,true);assert.equal(localAvatarInteractionEnabled(s,u,101),true);
 assert.deepEqual(interactionMemoriesFor(s,u),[]);assert.equal(captureInteractionMemory(s,cmd),s);assert.equal(s.personal[u.id].generalChats[0].messages.length,2);
 s=setLocalInteractionEnabled(s,u,false);assert.equal(setLocalAvatarInteractionEnabled(s,u,101,true),s);
});
