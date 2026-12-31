import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {insertBatch} from '../server/teaching/studio-records.ts';
import {studioPlanInput,studioRequest,studioDigestInput} from '../shared/studio-batch.mjs';
import {studioNoteFixture,savedNoteTitle,savedNoteText,noteMaterial} from './studio-note-fixture.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
test('Studio notes are created from one settled source, privately versioned and revoked without a second charge',async t=>{
 const f=await studioNoteFixture(t),owner='S001',key=randomUUID();
 const balance=await f.redis(['GET','wallet:units:'+owner]),usage=await f.redis(['LLEN','skill:usage:'+owner]);
 const save=(body=f.body,id=randomUUID(),user=owner,overrides)=>f.teachingRequest(user,'/resources/studio-note',{body,key:id,overrides});
 const read=(id,user=owner,overrides)=>f.teachingRequest(user,'/resources/'+id,{overrides});
 const list=(user=owner,overrides)=>f.teachingRequest(user,'/resources?kind=note',{overrides});
 const manual={kind:'note',title:'普通笔记',text:'个人手工输入',indexed:false,published:false,links:[],expectedRevision:0,
  privateMeta:{kind:'note'}};
 const createdManual=await f.teachingRequest(owner,'/resources',{body:manual});
 assert.equal(createdManual.status,200);
 assert.equal((await save({...f.body,text:'伪造正文'})).status,400);
 assert.equal((await save(f.body,randomUUID(),'S002')).status,404);
 assert.equal((await save(f.body,randomUUID(),owner,{courseIds:[]})).status,404);
 assert.equal((await save({...f.body,digest:'0'.repeat(64)})).status,409);
 // A completed-looking but unpaid checkpoint cannot produce a note.
 const unpaid={...f.plan,id:randomUUID()},unpaidDigest=hash(studioPlanInput(unpaid));
 const step={...f.record.steps[0],digest:hash(studioDigestInput(studioRequest(unpaid,[])))};
 const batchKey=hash(JSON.stringify([f.issuer,owner,'学生端',unpaid.id]));
 await insertBatch(f.pool,batchKey,{plan:unpaid,owner:{iss:f.issuer,sub:owner,role:'学生端',courseIds:[f.courseId]},
  digest:unpaidDigest,steps:[step],events:[]},'completed',1,f.record.artifact.output);
 assert.equal((await save({...f.body,taskId:unpaid.id,digest:unpaidDigest})).status,409);
 assert.equal((await list()).data.total,1);
 const writes=await Promise.all([save(f.body,key),save(f.body,key),save(),save()]);
 assert.deepEqual(writes.map(w=>w.status),[200,200,200,200],JSON.stringify(writes));
 assert.deepEqual(writes[0].data,writes[1].data);
 assert.equal(new Set(writes.map(w=>w.data.resourceId)).size,1);
 const id=writes[0].data.resourceId,note=(await read(id)).data,meta=note.privateMeta;
 assert.equal(note.title,savedNoteTitle);assert.equal(note.text,savedNoteText);assert.equal(note.revision,1);
 assert.deepEqual(meta.studio,{taskId:f.plan.id,digest:f.body.digest,sources:[{material:noteMaterial,fileId:f.fileId,labels:['片段1']}]});
 assert.equal((await list()).data.total,2);
 assert.equal((await read(id,'S002')).status,404);
 assert.equal((await list('S002')).data.total,0);
 assert.equal((await read(id,owner,{courseIds:[]})).status,404);
 const library=await f.teachingRequest(owner,'/library-graphs',{body:{scope:'personal',name:'测试私有资料库',intro:'',
  enabled:true,visibility:'internal',entries:[],entities:[],relations:[],expectedRevision:0}});
 assert.equal(library.status,200);
 const copy=await f.teachingRequest(owner,'/resources',{body:{...manual,kind:'knowledge',fileId:randomUUID(),
  library:{libraryId:library.data.libraryId,revision:1},privateMeta:{kind:'knowledge',courseId:f.courseId,
   material:noteMaterial,source:'学习笔记',sourceId:id,enabled:true}}});
 assert.equal(copy.status,403);assert.match(copy.data.error,/个人 Studio 笔记/);

 const edited={...manual,resourceId:id,expectedRevision:1,privateMeta:{kind:'note',courseId:f.courseId,material:noteMaterial},
  title:'个人补充',text:savedNoteText+'\n我的复习补充'};
 // Studio metadata must be server-owned even on an existing note.
 assert.equal((await f.teachingRequest(owner,'/resources',{body:{...manual,privateMeta:meta}})).status,400);
 assert.equal((await f.teachingRequest(owner,'/resources',{body:{...edited,privateMeta:meta}})).status,400);
 assert.equal((await f.teachingRequest(owner,'/resources',{body:{...edited,privateMeta:{kind:'note'}}})).status,409);
 const updates=await Promise.all([f.teachingRequest(owner,'/resources',{body:edited}),f.teachingRequest(owner,'/resources',{body:edited})]);
 assert.deepEqual(updates.map(r=>r.status).sort(),[200,409]);
 assert.equal((await read(id)).data.text,edited.text);
 assert.deepEqual((await read(id)).data.privateMeta.studio,meta.studio);
 assert.equal((await save()).data.revision,2);
 assert.equal((await read(id)).data.text,edited.text);
 const archive=await f.teachingRequest(owner,'/resources/'+id+'/archive',{body:{expectedRevision:2}});
 assert.equal(archive.status,200);
 assert.equal((await read(id)).status,404);
 assert.equal((await save(f.body,key)).status,409);
 assert.equal((await read(id)).status,404);
 const fresh=await save();
 assert.equal(fresh.status,200);
 assert.equal(fresh.data.resourceId,id);assert.equal(fresh.data.revision,4);
 assert.equal((await read(id)).data.text,savedNoteText);
 // Same name and original file but a newer edition is a different
 // authoritative version. Do not list, open or revive the old note.
 await f.publish(1);
 assert.equal((await list()).data.total,1);
 assert.equal((await read(id)).status,404);
 assert.equal((await save()).status,404);
 assert.equal((await f.teachingRequest(owner,'/resources/'+id+'/archive',{body:{expectedRevision:4}})).status,404);
 assert.equal((await read(createdManual.data.resourceId)).data.text,manual.text);
 await f.teachingRequest(owner,'/resources/'+createdManual.data.resourceId+'/archive',{body:{expectedRevision:1}});
 assert.equal((await list()).data.total,0);
 assert.equal(f.calls(),1);
 assert.equal(await f.redis(['GET','wallet:units:'+owner]),balance);
 assert.equal(await f.redis(['LLEN','skill:usage:'+owner]),usage);
 assert.equal((await f.pool.query('SELECT FROM teaching.asset_heads WHERE iss=$1 AND owner_id=$2 AND kind=\'note\'',[f.issuer,owner])).rowCount,2);
});
