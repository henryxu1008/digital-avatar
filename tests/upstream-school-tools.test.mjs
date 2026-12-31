import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import test from 'node:test';
import {contend} from './teaching-postgres.mjs';
import {canonicalJson} from '../shared/canonical-json.ts';
import {schoolMcpCall} from '../server/teaching/school-mcp-calls.ts';
import {teachingTestServer} from './teaching-test-server.mjs';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {makeSkillPackage,exportSkillPackage} from '../src/skill-package.ts';

test('school catalog versions, private originals and tool grants survive reconnect without widening roles',async t=>{
 const api=await teachingTestServer(t,{browser:false,experiments:true});
 const {pool,env}=api,iss=env.SKILL_SESSION_ISSUER;
 const tools='/school-tools',student='S001',teacher='T001',admin='A001';
 const skills='skills:manage',library='knowledge:manage',mcp='mcp:manage';
 const req=(grant,path,body,key=randomUUID(),binary=false)=>api.request(grant===student||grant===teacher?grant:admin,path,
  {body,key,binary,overrides:grant===student||grant===teacher?{}:{permissions:[grant]}});
 async function check(grant,path,body,status=200,key,binary=false){
  const response=await req(grant,path,body,key,binary);
  assert.equal(response.status,status,grant+' '+path+' '+JSON.stringify(response.data).slice(0,220));
  return response.data;
 }
 async function upload(grant,purpose,name,bytes){
  const actor={iss,sub:admin,role:'管理端',courseIds:[],permissions:[grant]};
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const data={name,size:bytes.length,sha256,purpose};
  const {fileId}=await beginResourceFile(pool,actor,randomUUID(),data);
  await putResourcePart(pool,actor,fileId,0,sha256,bytes);
  await completeResourceFile(pool,actor,fileId);
  return {...data,fileId};
 }
 await check(skills,'/me?workspace=upstream');
 await check(mcp,tools+'?section=skill',undefined,403);
 await check(skills,tools+'?section=mcp',undefined,403);
 await check(skills,'/library-graphs?scope=official',undefined,403);
 const original=await upload(library,'knowledge','proof.pdf',Buffer.from('%PDF-1.4 test fixture'));
 const book={catalog:true,scope:'official',name:'授权复核',intro:'',enabled:true,visibility:'public',entries:[{
  id:randomUUID(),title:'测试资料',enabled:true,content:'仅原文公开',file:original}],expectedRevision:0,entities:[],relations:[]};
 const saved=await check(library,'/library-graphs',book);
 const path='/library-graphs/'+saved.libraryId;
 assert.deepEqual((await check(library,path)).entries[0].file,original);
 assert.equal((await check(student,path)).entries[0].file,undefined);
 const filePath=path+'/originals/1/'+original.fileId;
 assert.deepEqual(await check(library,filePath,undefined,200,undefined,true),Buffer.from('%PDF-1.4 test fixture'));
 await check(student,filePath,undefined,404);
 await check(skills,'/resource-files/'+original.fileId+'/content',undefined,404);
 const listing=await check(student,'/resources?page=1&pageSize=20');
 const indexed=listing.items.find(r=>r.library?.libraryId===saved.libraryId);
 assert.ok(indexed?.available&&indexed?.published&&indexed?.indexed&&!indexed.fileId);
 assert.equal(indexed.privateMeta.officialEntry,book.entries[0].id);
 await pool.query('DELETE FROM teaching.asset_fragments WHERE iss=$1 AND resource_id=$2',[iss,indexed.resourceId]);
 const rebuild={...book,reindex:true,expectedRevision:1};
 const receipt=await check(library,path,rebuild);
 assert.equal(receipt.revision,1);
 await check(library,path,{...rebuild,intro:'不允许重建修改资料'},409);
 assert.equal((await pool.query('SELECT * FROM teaching.asset_fragments WHERE iss=$1 AND resource_id=$2',[iss,indexed.resourceId])).rowCount,1);
 await check(library,path,{...book,enabled:false,visibility:'internal',archived:true,entries:[],expectedRevision:1});
 await check(library,filePath,undefined,404);
 await check(student,'/resources/'+indexed.resourceId,undefined,404);
 assert.equal((await check(library,'/library-graphs?scope=official')).total,0);
 const data={name:'outline',category:'教学辅助',desc:'教学提纲',instruction:'列出清晰的学习步骤',sample:'示例',
  roles:['学生'],kind:0,model:'',param:'topic',paramType:'string',extras:[]};
 const id='builtin-'+randomUUID(),draft={kind:'skill',id,action:'draft',expectedRevision:0,data};
 await check(skills,tools,draft);
 assert.equal((await check(skills,tools+'?section=skill')).entries.length,1);
 const bytes=Buffer.from(exportSkillPackage(makeSkillPackage(data.name,data.desc,data.instruction)));
 const file=await upload(skills,'skill','outline.zip',bytes);
 const publish={...draft,expectedRevision:1,action:'publish',fileId:file.fileId};
 const key=randomUUID();
 const first=await check(skills,tools,publish,200,key);
 await api.restart();
 assert.deepEqual(await check(skills,tools,publish,200,key),first);
 await check(mcp,tools,publish,403,key);
 const skillPath='/resources/'+id.slice(8);
 await check(teacher,skillPath,undefined,404);
 const skill=await check(student,skillPath);
 assert.equal(skill.kind,'skill');
 assert.equal(skill.fileId,file.fileId);
 const service={id:'mcp-'+randomUUID(),name:'只读工具',endpoint:'https://tools.example.org/mcp',enabled:true,
  tools:[{name:'list',description:'展示',inputSchema:{type:'object'},enabled:true,roles:['学生端'],readOnly:true}]};
 const configure={kind:'mcp',expectedRevision:0,service};
 await check(mcp,tools,configure);
 assert.deepEqual((await check(teacher,tools+'?section=mcp')).services,[]);
 assert.equal((await check(student,tools+'?section=mcp')).services.length,1);
 const avatar=await check(student,'/avatars',{name:'课程助手',intro:'专注课程',identity:'助手',style:'简洁',values:'准确',boundaries:'不编造',expectedRevision:0});
 const mount='/avatars/'+avatar.avatarId+'/resources';
 const ref={serviceId:service.id,toolName:'list',revision:1};
 const input={avatarRevision:1,expectedRevision:0,mcp:[ref],links:[{resourceId:skill.resourceId,revision:skill.revision}]};
 await check(student,mount,input);
 assert.deepEqual((await check(student,mount)).mcp,[ref]);
 const event={kind:'test',avatarId:avatar.avatarId,ref,status:'成功',durationMs:13};
 const testKey=randomUUID();
 await check(student,tools,event,400,testKey);
 await check(student,tools+'/call',{avatarId:avatar.avatarId,ref,arguments:{}},503,testKey);
 assert.equal((await check(mcp,tools+'?section=mcp')).records.length,0);
 // Controlled in-process registry and lookup; no live MCP or payment.
 const actor={iss,sub:student,role:'学生端',courseIds:[api.courseId]};
 const invocation={avatarId:avatar.avatarId,ref,arguments:{}},callId=randomUUID();
 let sends=0,evidence,proofVisible=false,badProof=false;
 const adapter={accepts:b=>b.school===iss&&b.endpoint===service.endpoint&&b.ref.revision===1,
  submit:async(_b,operation,requestDigest)=>{sends++;evidence={operation,requestDigest,receipt:'fixture-verified-1',outcome:'succeeded',output:'fixture'};throw Error('lost response')},
  lookup:async()=>proofVisible?(badProof?{...evidence,operation:'unrelated'}:evidence):undefined};
 const invoke=()=>schoolMcpCall(pool,actor,callId,invocation,adapter);
 const [one,two]=await Promise.all([invoke(),invoke()]);
 assert.equal(one.state,'pending');assert.equal(two.state,'pending');assert.equal(sends,1);
 assert.equal((await check(mcp,tools+'?section=mcp')).records.length,0);
 proofVisible=true;badProof=true;assert.equal((await invoke()).state,'pending');badProof=false;
 const mcpReceipt=await invoke();
 assert.deepEqual(mcpReceipt,{requestId:callId,state:'succeeded',providerReceipt:'fixture-verified-1',output:'fixture',charged:false});
 assert.deepEqual(await invoke(),mcpReceipt);assert.equal(sends,1);
 assert.equal((await check(mcp,tools+'?section=mcp')).records.length,1);
 await assert.rejects(schoolMcpCall(pool,actor,callId,{...invocation,arguments:{different:1}},adapter),e=>e.status===409);
 assert.equal((await check(mcp,tools+'?section=mcp')).records[0].origin,'avatar');
 assert.equal(canonicalJson({a:1,b:{x:1,y:2}}),canonicalJson({b:{y:2,x:1},a:1}));
 assert.notEqual(canonicalJson([1,2]),canonicalJson([2,1]));
 const [revoked]=await contend(pool,{text:'SELECT id FROM teaching.avatars WHERE iss=$1 AND id=$2 FOR UPDATE',values:[iss,avatar.avatarId]},
  [()=>schoolMcpCall(pool,actor,randomUUID(),invocation,adapter).catch(e=>e.status)],
  c=>c.query("INSERT INTO teaching.avatar_mounts(iss,avatar_id,revision,avatar_revision,links,mcp) VALUES($1,$2,2,1,'[]','[]')",[iss,avatar.avatarId]));
 assert.equal(revoked,403);assert.equal(sends,1);
 const operator={iss,sub:admin,role:'管理端',courseIds:[],permissions:[mcp]},adminKey=randomUUID();
 assert.equal((await schoolMcpCall(pool,operator,adminKey,{ref,arguments:{}},adapter)).state,'succeeded');
 assert.deepEqual(new Set((await check(mcp,tools+'?section=mcp')).records.map(e=>e.origin)),new Set(['admin','avatar']));
 await check(student,mount,{...input,expectedRevision:2});
 const change={...configure,expectedRevision:1,service:{...service,enabled:false}};
 const edits=await Promise.all([req(mcp,tools,change),req(mcp,tools,change)]);
 assert.deepEqual(edits.map(r=>r.status).sort(),[200,409]);
 await assert.rejects(invoke(),e=>e.status===409);assert.equal(sends,2);
 await check(student,mount,{...input,expectedRevision:1},409);
 await check(student,tools,event,409);
 await check(student,tools,event,409,testKey);
 await check(skills,tools,{kind:'skill',id,action:'disable',expectedRevision:2});
 await check(student,skillPath,undefined,404);
 assert.equal((await check(student,mount)).unavailable,1);
});
