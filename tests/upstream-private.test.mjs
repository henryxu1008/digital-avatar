import {executeResource} from '../server/teaching/resource-write.ts';
import {executeLibrary} from '../server/teaching/library-graph.ts';
import {pdfFile} from './valid-pdf-fixture.mjs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {inTransaction} from '../server/teaching/db.ts';
import {marketRequest} from '../server/teaching/market.ts';
import {resolveMaterials} from '../server/teaching/agent-materials.ts';
import {teachingTestServer} from './teaching-test-server.mjs';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';

const sub='S001',peer='S002';
const text={title:'同名资料',text:'光谱实验',links:[],expectedRevision:0,published:false,indexed:true};
const library={scope:'personal',name:'跨设备资料',intro:'',enabled:true,visibility:'internal',
 entries:[],entities:[],relations:[],expectedRevision:0};

test('upstream personal originals and notebooks preserve version, scope, receipts and archive semantics',async t=>{
 const api=await teachingTestServer(t,{browser:false});
 const {pool,courseId,env}=api;
 const actor={iss:env.SKILL_SESSION_ISSUER,role:'学生端',sub,courseIds:[courseId]};
 async function request(path,body,options={},status=200){
  const result=await api.request(sub,path,{body,...options});
  assert.equal(result.status,status,path+' '+JSON.stringify(result.data).slice(0,180));
  return result.data;
 }
 async function upload(purpose,bytes=Buffer.from(text.text),name='original.txt',owner=actor){
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const data={name,size:bytes.length,sha256,purpose};
  const {fileId}=await beginResourceFile(pool,owner,randomUUID(),data);
  await putResourcePart(pool,owner,fileId,0,sha256,bytes);
  await completeResourceFile(pool,owner,fileId);
  return {...data,fileId};
 }
 const file=await upload('workspace'),key=randomUUID();
 const note={...text,kind:'note',privateMeta:{kind:'note',chapter:'第一章',courseId,files:[file]}};
 const [created,replay]=await Promise.all([request('/resources',note,{key}),request('/resources',note,{key})]);
 assert.deepEqual(created,replay);
 const id=created.resourceId,url='/resources/'+id;
 const read=await request(url);
 assert.deepEqual(read.privateMeta.files,[file]);
 assert.equal((await api.request(peer,url)).status,404);
 const writes=await Promise.all(['A','B'].map(title=>api.request(sub,'/resources',{body:{
  ...note,resourceId:id,expectedRevision:1,title}})));
 assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
 const forged={...note,privateMeta:{...note.privateMeta,files:[{...file,size:file.size+1}]}};
 await request('/resources',forged,{},400);
 const revoked={overrides:{courseIds:[]}};
 await request(url,undefined,revoked,404);
 assert.deepEqual((await request('/resources',undefined,revoked)).items,[]);
 await request('/resources',note,revoked,404);
 assert.deepEqual((await request('/resources/search?mode=text&q='+encodeURIComponent(text.text),undefined,revoked)).items,[]);

 const lib=await request('/library-graphs',library);
 const second=await request('/library-graphs',{...library,name:'独立资料库'});
 const {fileId}=await upload('knowledge');
 const entry={...text,kind:'knowledge',fileId,privateMeta:{kind:'knowledge',source:'上传文件',enabled:true}};
 const first=await request('/resources',{...entry,library:{libraryId:lib.libraryId,revision:1}});
 await request('/resources',{...entry,library:{libraryId:second.libraryId,revision:1}});
 const find=async()=>request('/resources/search?mode=text&libraryId='+lib.libraryId+'&q='+encodeURIComponent(text.text));
 const lookup=await find();
 assert.equal(lookup.items.length,1);
 assert.equal(lookup.items[0].resourceId,first.resourceId);
 await t.test('same-library upload deduplication uses authorized verified original bytes, not filename or text',async()=>{
  const firstPdf=pdfFile(''),different=Buffer.from(firstPdf);
  different[different.indexOf(Buffer.from('/MediaBox [0 0 300 300]'))+17]='1'.charCodeAt(0);
  const fileA=await upload('knowledge',firstPdf,'scan.pdf'),fileB=await upload('knowledge',different,'scan.pdf'),reselection=await upload('knowledge',firstPdf,'scan.pdf');
  const saveBody=(file,libraryId)=>({...entry,title:'scan.pdf',text:'',fileId:file.fileId,library:{libraryId,revision:1}});
  const body=saveBody(fileA,second.libraryId),again=saveBody(reselection,second.libraryId);
  const requestId=randomUUID();
  const [a,b]=await Promise.all([api.request(sub,'/resources',{body,key:requestId}),api.request(sub,'/resources',{body:again})]);
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  const winner=a.status===200?body:again,expected=a.status===200?a:b;
  if(a.status===200)assert.deepEqual(await request('/resources',body,{key:requestId}),a.data);
  await request('/resources',winner,{},409);
  const other=await request('/resources',saveBody(fileB,second.libraryId));
  const sameAnotherLibrary=await request('/resources',saveBody(fileA,lib.libraryId));
  for(const [saved,file] of [[expected.data,fileA],[other,fileB],[sameAnotherLibrary,fileA]]){
   const item=await request('/resources/'+saved.resourceId);
   assert.equal(item.status,'ocr');assert.equal(item.indexed,false);assert.equal(item.file.sha256,file.sha256);
  }
  const learner={...actor,sub:peer};
  const peerFile=await upload('knowledge',firstPdf,'scan.pdf',learner);
  assert.equal((await api.request(peer,'/resources',{body:saveBody(peerFile,second.libraryId)})).status,404);
  const own=(await api.request(peer,'/library-graphs',{body:{...library,name:'同内容不同学生'}})).data;
  assert.equal((await api.request(peer,'/resources',{body:saveBody(peerFile,own.libraryId)})).status,200);
  assert.equal((await api.request(peer,'/resources/'+expected.data.resourceId)).status,404);
  const foreign={...actor,iss:'https://second-school.test',courseIds:[]};
  await replaceRoster(pool,{...teachingSnapshot(),iss:foreign.iss});
  const foreignFile=await upload('knowledge',firstPdf,'scan.pdf',foreign);
  const foreignLib=await executeLibrary(pool,foreign,randomUUID(),{kind:'create',body:{...library,name:'同学号不同学校'}});
  const foreignSaved=await executeResource(pool,foreign,randomUUID(),{kind:'resource',body:saveBody(foreignFile,foreignLib.libraryId)});
  assert.ok(foreignSaved.resourceId);
  await assert.rejects(executeResource(pool,foreign,randomUUID(),{kind:'resource',body:saveBody(foreignFile,second.libraryId)}),e=>e.status===404);

 });

 const libURL='/library-graphs/'+lib.libraryId;
 const graph={...library,privateAction:'graph',expectedRevision:1,entities:[{id:'spectra',name:'光谱',description:'光谱实验'}]};
 await request(libURL,graph);
 const changed={...graph,name:'改名',privateAction:'rename',expectedRevision:2};
 await request(libURL,changed);
 await request(libURL,changed,{},409);
 assert.equal((await request('/resources/'+first.resourceId)).available,true);
 await request(libURL,{...changed,entities:[],expectedRevision:3},{},409);
 await api.restart();
 assert.deepEqual((await request(libURL)).model.entities,graph.entities);
 assert.equal((await find()).items.length,1);
 const archiveKey=randomUUID();
 const archived={...changed,expectedRevision:3,enabled:false,privateAction:'archive'};
 await request(libURL,archived,{key:archiveKey});
 const ack=await request(libURL,archived,{key:archiveKey});
 assert.equal(ack.revision,4);
 await request('/resources/'+first.resourceId,undefined,{},404);
 assert.deepEqual((await find()).items,[]);
 assert.equal((await request('/library-graphs?scope=personal')).total,1);
 await request('/resources',{...entry,library:{libraryId:lib.libraryId,revision:4}},{},404);

 await t.test('private portraits stay out of model inputs and survive retries, conflicts and live revocation',async()=>{
  const portrait=async base64=>(await upload('avatar',Buffer.from(base64,'base64'),'portrait.webp')).fileId;
  // Two 256 px solid WebPs and one 10 x 256 input that missed the editor crop.
  const red=await portrait('UklGRhwAAABXRUJQVlA4TA8AAAAv/8A/AAcQ/Y/+ByKi/wEA');
  const blue=await portrait('UklGRhwAAABXRUJQVlA4TA8AAAAv/8A/AAcQ0f/+ByKi/wEA');
  const other=await portrait('UklGRhoAAABXRUJQVlA4TA4AAAAvCcA/AAcQEf0PRET/Aw==');
  const fields={name:'只在本人页面显示',identity:'课程助理',intro:'',values:'',style:'',boundaries:''};
  const create={...fields,expectedRevision:0,imageFileId:red};
  const once=randomUUID();
  await request('/avatars',{...create,imageFileId:other},{},400);
  await request('/avatars',{...create,imageFileId:fileId},{},400);
  await request('/avatars',{...create,image:'data:image/jpeg;base64,AAAA'},{},400);
  assert.equal((await api.request(peer,'/avatars',{body:create})).status,404);
  assert.equal((await api.request(peer,'/resource-files/'+red+'/content')).status,404);
  const [first,same]=await Promise.all([request('/avatars',create,{key:once}),request('/avatars',create,{key:once})]);
  assert.deepEqual(same,first);
  assert.deepEqual(Object.keys(first).sort(),['avatarId','requestId','revision']);
  const {avatarId}=first,path='/avatars/'+avatarId;
  assert.equal((await request(path)).imageFileId,red);
  assert.equal((await request('/avatars')).items.length,1);
  assert.equal((await api.request(peer,path)).status,404);
  assert.equal((await api.request(sub,'/resource-files/'+red+'/content',{binary:true})).cache,'no-store');
  const model=await inTransaction(pool,c=>resolveMaterials(c,actor,{avatar:{avatarId,avatarRevision:1,mountRevision:0}}));
  assert.deepEqual(model.persona,fields);
  assert.ok(!JSON.stringify(model).includes(red));
  const config={issuer:actor.iss,oidc:false,paused:true,models:async()=>[]};
  const owner=await marketRequest(pool,actor,{action:'state'},config);
  const visitor=await marketRequest(pool,undefined,{action:'state'},config);
  assert.deepEqual(owner.avatars,[{avatarId,avatarRevision:1,mountRevision:0,name:fields.name}]);
  assert.deepEqual(visitor.avatars,[]);
  assert.ok(!JSON.stringify([visitor,owner]).includes(red));
  await request('/avatars',{...create,imageFileId:blue},{key:once},409);
  await request(path,{...fields,expectedRevision:1});
  assert.equal((await request(path)).imageFileId,red);
  const competing=await Promise.all([blue,null].map(imageFileId=>api.request(sub,path,{body:{...fields,expectedRevision:2,imageFileId}})));
  assert.deepEqual(competing.map(x=>x.status).sort(),[200,409]);
  const after=await request(path);
  assert.equal(after.imageFileId,competing[0].status===200?blue:undefined);
  const change={...fields,expectedRevision:3,imageFileId:blue},update=randomUUID();
  const result=await request(path,change,{key:update});
  await api.restart();
  assert.equal((await request(path)).imageFileId,blue);
  await request(path+'/archive',{expectedRevision:4});
  assert.ok(!('imageFileId' in (await request('/avatars?archived=true')).items[0]));
  await request(path+'/restore',{expectedRevision:5});
  assert.equal((await request(path)).imageFileId,blue);
  await request(path,{...fields,expectedRevision:6,imageFileId:null});
  assert.deepEqual(await request(path,change,{key:update}),result);
  assert.ok(!('imageFileId' in await request(path)));
  const {rows:[checks]}=await pool.query(`SELECT (SELECT count(*)::int FROM teaching.wallet_intents) AS charges,
    (SELECT count(*)::int FROM teaching.avatar_revisions WHERE avatar_id=$1) AS revisions,
    (SELECT count(*)::int FROM teaching.avatar_receipts WHERE avatar_id=$1) AS receipts`,[avatarId]);
  assert.deepEqual(checks,{charges:0,revisions:7,receipts:7});
  const roster=teachingSnapshot(2);
  roster.accounts.find(a=>a.id===sub).enabled=false;
  await replaceRoster(pool,roster);
  await request(path,undefined,{},404);
  await request(path,change,{key:update},404);
  await request('/avatars/receipts/'+update,undefined,{},404);
  await request('/resource-files/'+blue+'/content',undefined,{binary:true},404);
 });
});
