import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID,createHash} from 'node:crypto';
import {createSkillGateway,reserveScript} from '../server/skill-gateway.mjs';
import {teacherQAIdentity,teacherQAPrompt} from '../shared/teacher-qa-draft.ts';
import {teacherTaskBusinessDigest,teacherTaskModelInput} from '../shared/teacher-tasks.ts';
import {controlSchool} from '../server/teaching/school-controls.ts';
import {createProductionServer} from '../server/production.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {teachingReceiptQuery,teachingInput} from '../src/teaching-turn-recovery.ts';
import {actorKey} from '../src/remote-teaching/client.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teacherTaskDraftId} from '../shared/teacher-task-draft-id.ts';
import {teachingSnapshot} from './teaching-fixture.ts';

test('teacher paperless tasks: shared registration, original gateway debit, independent receipt and revocation',async t=>{
 let server,gateway;
 t.after(async()=>{if(server?.listening){server.close();await server.teachingClosed}await gateway?.close()});
 const {origin:backend,pool,request,authorization,env,courseId,otherCourseId}=await teachingTestServer(t,{browser:false});
 const walletRedis=await teachingTestWallet(t);let afterHold,atDispatch;
 const redis=async command=>{
  const result=await walletRedis(command);
  if(command[1]===reserveScript&&Number(result)===1)await afterHold?.();
  if(command[0]==='GET'&&String(command[1]).startsWith('platform-models:'))await atDispatch?.();
  return result;
 };
 const owner='T001',modelId=9,revision=1,path='/courses/'+courseId+'/teacher-tasks',fileId=randomUUID(),edition='teacher-'+randomUUID();
 const name='独立课程原件.docx',content={kind:'material',fileId,name,text:'已核实的课程文档'};
 async function version(v,removed,target=courseId){
  await pool.query(`INSERT INTO teaching.course_editions(course_id,id,version,kind,author,content,removed) VALUES($1,$2,$3,'material',$4,$5,$6)`,[target,edition,v,owner,JSON.stringify(content),removed]);
 }
 await version(1,false);
 const refs=[{edition,revision:1,fileId}],prompt={mode:'备课',prompt:'本节课怎么讲？',hits:[{material:name,assetId:fileId,label:'第一节',excerpt:content.text}]};
 const tag={modelId,revision,courseId},id=randomUUID();
 const {digest}=await teachingReceiptQuery({...tag,...prompt,id});
 const business=async(p,qa)=>teacherTaskBusinessDigest(courseId,modelId,revision,refs,teacherTaskModelInput.parse(JSON.parse(teachingInput(p))),qa);
 const body={modelId,revision,mode:prompt.mode,digest,businessDigest:await business(prompt),sources:refs};
 const register=(key,changes={},user=owner)=>request(user,path,{body:{...body,...changes},key});
 const rows=await Promise.all([register(id),register(randomUUID())]);
 assert.deepEqual(rows.map(r=>r.status),[200,200],JSON.stringify(rows));
 const record=rows[0].data;
 assert.equal(rows[1].data.id,record.id);
 assert.equal((await request(owner,path)).data.items.length,1);
 assert.deepEqual((await request(owner,path+'/'+record.id)).data,record);
 assert.equal((await request('S001',path+'/'+record.id)).status,403);
 assert.equal((await request(owner,'/courses/'+otherCourseId+'/teacher-tasks/'+record.id)).status,404);
 assert.equal((await request(owner,'/courses/'+otherCourseId+'/teacher-tasks')).data.items.length,0);
 assert.equal((await register(randomUUID(),{},'S001')).status,403);
 assert.equal((await register(randomUUID(),{sources:[{...refs[0],revision:2}]})).status,409);
 assert.equal((await register(record.id,{digest:'1'.repeat(64)})).status,409);
 // Other devices can create more tasks while the original tab is offline.
 // A paginated list cannot prove that the original task has been revoked.
 const otherTasks=Array.from({length:31},()=>randomUUID());
 await pool.query(`INSERT INTO teaching.teacher_task_refs (iss,teacher_id,course_id,id,mode,model_id,model_revision,digest,sources,created_at)
  SELECT r.iss,r.teacher_id,r.course_id,x.id,r.mode,r.model_id,r.model_revision,repeat(md5(x.id::text),2),r.sources,r.created_at+interval '1 second'
  FROM teaching.teacher_task_refs r CROSS JOIN unnest($2::uuid[]) AS x(id) WHERE r.id=$1`,[record.id,otherTasks]);
 assert.ok(!(await request(owner,path)).data.items.some(row=>row.id===record.id));
 assert.equal((await request(owner,path+'/'+record.id)).data.id,record.id);
 await pool.query('DELETE FROM teaching.teacher_task_refs WHERE id=ANY($1::uuid[])',[otherTasks]);
 const wallet='wallet:units:'+owner;
 const issuer=createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex');
 await redis(['SET','platform-models:v1:'+issuer,JSON.stringify({ids:[modelId]})]);
 await redis(['SET','course-ai:config:9',JSON.stringify({model:'fixture',revision,enabled:true,inputRate:'2',outputRate:'4',managedIssuer:issuer,kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1'})]);
 await redis(['SET',wallet,1000000]);
 const proposed={point:'课程知识点',question:'讲义中哪项正确？',options:['甲','乙'],correct:0,explanation:'原文支持甲',source:1};
 let calls=0,networkLost=false,length=false,dangling=false,batchOver=false,lastInput;
 gateway=createSkillGateway({env,redis,fetcher:async(_url,options)=>{
  calls++;lastInput=JSON.parse(JSON.parse(options.body).messages.at(-1).content);
  if(networkLost)throw Error('fixture supplier accepted request then response disappeared');
  return Response.json({choices:[{message:{content:JSON.stringify({answer:'本节课讨论独立课程原件。',sources:[1],quizzes:batchOver?[proposed,{...proposed,question:'超量题目？'}]:[proposed],...(dangling?{lesson:'课程教学内容。'.repeat(20)+'\n成本为 12',review:'请核对数值。'}:{})})},finish_reason:length?'length':'stop'}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 server=createProductionServer({env,redis,gateway});server.listen(0,'127.0.0.1');await once(server,'listening');
 const scope={...tag,id:record.id,teacherTask:true,teachingActor:actorKey({school:env.SKILL_SESSION_ISSUER,userId:owner,role:'教师端'})};
 const lookup={...scope,action:'course-ai-teaching-receipt',digest},invoke={...scope,action:'course-ai-teaching',input:teachingInput(prompt)};
 async function send(payload,expected,user=owner){
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/skill-gateway',{method:'POST',headers:{authorization:authorization(user),'content-type':'application/json'},body:JSON.stringify(payload)});
  const result=await res.json();assert.equal(res.status,expected,JSON.stringify(result));return result;
 }
 assert.equal((await send(lookup,200)).state,'not-sent');
 await send({...invoke,teachingActor:undefined},403);
 await send({...invoke,teacherTask:undefined,teachingActor:undefined},400);
 await send({...invoke,input:teachingInput({...prompt,prompt:'改了的问题'})},409);
 const invented={...prompt,prompt:'核对另一个片段',hits:[{...prompt.hits[0],excerpt:'未经许可加入的伪造引文。'}]},inventedId=randomUUID(),inventedDigest=(await teachingReceiptQuery({...tag,...invented,id:inventedId})).digest;
 assert.equal((await register(inventedId,{digest:inventedDigest,businessDigest:await business(invented)})).status,200);
 await send({...invoke,id:inventedId,input:teachingInput(invented)},409);
 assert.equal(calls,0);
 // Register a matching digest even for maliciously shaped JSON: the model
 // must not see unknown payload keys or duplicate, ambiguous JSON fields.
 for(const bad of [JSON.stringify({...JSON.parse(invoke.input),question:'额外字段试验',extra:'未验证附加正文'}),
  invoke.input.replace('"question":','"question":"未验证重复字段","question":'),
  JSON.stringify({...JSON.parse(invoke.input),sources:[{...JSON.parse(invoke.input).sources[0],hidden:'未核对正文'}]})]){
  const badId=randomUUID(),badDigest=createHash('sha256').update(JSON.stringify(['course-ai-teaching',modelId,revision,courseId,bad])).digest('hex');
  assert.equal((await register(badId,{digest:badDigest,businessDigest:createHash('sha256').update('invalid:'+badId).digest('hex')})).status,200);
  await send({...invoke,id:badId,input:bad},400);
  assert.equal(calls,0);
 }
 const paid=await send(invoke,200);
 assert.equal(paid.digest,digest);assert.equal(paid.points,4);
 assert.equal(lastInput.question,prompt.prompt);assert.equal(lastInput.sources[0].section,'片段1');
 const recovered=await send(lookup,200);
 assert.equal(recovered.state,'complete');assert.equal(recovered.result.text,paid.text);
 assert.equal((await send(invoke,200)).points,4);
 assert.equal((await send({...lookup,teacherTask:undefined,teachingActor:undefined},200)).state,'unknown');
 assert.equal(calls,1);assert.equal(await redis(['LLEN','skill:usage:'+owner]),1);
 assert.equal(await redis(['GET',wallet]),'960000');
 if(process.env.DIGITAL_AVATAR_COURSE_REFRESH_EDGE==='1'){
  const {verifyCourseRefresh}=await import('./course-refresh-edge.mjs');
  await verifyCourseRefresh({backend,gateway:'http://127.0.0.1:'+server.address().port,authorization,issuer:env.SKILL_SESSION_ISSUER,courseId,userId:owner,role:'教师端',id:record.id,answer:'本节课讨论独立课程原件。'});
 }
 async function task(question,mode='备课',extra={}){
  const p={...prompt,mode,prompt:question},id=randomUUID(),d=(await teachingReceiptQuery({...tag,...p,id})).digest;
  const businessDigest=await business(p);
  assert.equal((await register(id,{mode,digest:d,businessDigest,...extra})).status,200);
  return {businessDigest,input:{...invoke,id,input:teachingInput(p)},lookup:{...lookup,id,digest:d}};
 }
 const failed=await task('假设供应商已经收到但响应丢失');
 networkLost=true;await send(failed.input,502);networkLost=false;
 assert.equal((await send(failed.lookup,200)).state,'unknown');
 await send(failed.input,409);assert.equal(calls,2);
 // Both wire property order and a free navigation label are irrelevant to
 // the actual model input. Re-registration resolves the unknown original.
 const decoded=JSON.parse(failed.input.input),alternate=JSON.stringify({sources:decoded.sources.map(s=>({text:s.text,section:'改写章节标注',material:s.material,id:s.id})),mode:decoded.mode,question:decoded.question});
 const altDigest=createHash('sha256').update(JSON.stringify(['course-ai-teaching',modelId,revision,courseId,alternate])).digest('hex');
 const altId=randomUUID(),alias=await register(altId,{digest:altDigest,businessDigest:failed.businessDigest});
 assert.equal(alias.status,200);assert.equal(alias.data.id,failed.input.id);assert.equal(alias.data.digest,failed.lookup.digest);
 await send({...failed.input,id:altId,input:alternate},409);
 const forgedId=randomUUID();
 assert.equal((await register(forgedId,{digest:altDigest,businessDigest:'f'.repeat(64)})).status,200);
 await send({...failed.input,id:forgedId,input:alternate},409);
 assert.equal(calls,2);
 const truncated=await task('测试截断只允许发一次');
 length=true;await send(truncated.input,502);length=false;
 await send(truncated.input,409);assert.equal(calls,3,'no continuation or repeat');
 assert.equal(await redis(['EXISTS','course-ai:partial:'+owner+':'+truncated.input.id]),0);
 const incomplete=await task('请生成学生学习资料');
 dangling=true;await send(incomplete.input,502);dangling=false;
 await send(incomplete.input,409);assert.equal(calls,4,'no automatic lesson repair');
 // Final model admission uses the server-derived scene, not arbitrary
 // client scene/service values, and rechecks updated user/course policies.
 const catalogKey='platform-models:v1:'+issuer;
 const baseline={ids:[modelId],revision:1,routing:{scenes:{},restrictUsers:false,allowedUserIds:[],sensitiveCourseIds:[],localEndpoints:{}}};
 await redis(['SET',catalogKey,JSON.stringify({...baseline,routing:{...baseline.routing,scenes:{课前预习:99}}})]);
 const wrongScene=await task('使用假的场景尝试绕过课程路由');
 await send({...wrongScene.input,scene:'课堂答疑',serviceId:'fixture'},409);
 assert.equal(calls,4);
 await redis(['SET',catalogKey,JSON.stringify(baseline)]);
 for(const [label,policy] of [['白名单变化',{restrictUsers:true,allowedUserIds:['T002']}],['敏感课程变化',{sensitiveCourseIds:[courseId]}]]){
  const blocked=await task(label);
  afterHold=async()=>{await redis(['SET',catalogKey,JSON.stringify({...baseline,routing:{...baseline.routing,...policy}})])};
  await send(blocked.input,403);afterHold=undefined;assert.equal(calls,4);
  assert.equal((await send(blocked.lookup,200)).state,'not-sent');
  await redis(['SET',catalogKey,JSON.stringify(baseline)]);
 }
 // Legacy signed bearer account has no OIDC session callback; both kinds
 // of emergency hold still fence registration/history/receipt/dispatch.
 for(const [scope,accountId] of [['account',owner],['school',undefined]]){
  const hold=await task('应急暂停 '+scope),ticket='TEACH-'+scope;
  await controlSchool(pool,env.SKILL_SESSION_ISSUER,{scope,accountId,action:'suspend',ticket});
  await send(hold.input,403);await send(lookup,403);assert.equal((await request(owner,path)).status,403);
  assert.equal((await register(randomUUID())).status,403);assert.equal(calls,4);
  await controlSchool(pool,env.SKILL_SESSION_ISSUER,{scope,accountId,action:'resume',ticket:'RESUME-'+scope,expectedTicket:ticket});
 }
 const known=await task('发送前余额不足');
 await redis(['SET',wallet,0]);await send(known.input,402);
 assert.equal((await send(known.lookup,200)).state,'not-sent');
 await redis(['SET',wallet,960000]);
 // The roster mutation wins while the original request is still reserving.
 const revoke=()=>{const feed=teachingSnapshot(2);feed.courses[0].teacherIds=['T002'];return replaceRoster(pool,feed)};
 afterHold=revoke;await send(known.input,404);afterHold=undefined;assert.equal(calls,4);
 await replaceRoster(pool,teachingSnapshot(3));
 assert.equal((await send(known.lookup,200)).state,'not-sent');
 // A dispatch marker is durable before starting transport. While the final
 // authority check holds the school lock, a simultaneous roster write waits.
 const race=await task('并发撤回权限的线性化验证');
 let entered,release,finished=false,revokePromise;
 const reached=new Promise(r=>entered=r),resume=new Promise(r=>release=r);
 atDispatch=async()=>{
  if(!(await pool.query('SELECT FROM teaching.teacher_task_dispatches WHERE id=$1',[race.input.id])).rowCount)return;
  atDispatch=undefined;entered();await resume;
 };
 const racing=send(race.input,404);
 await reached;
 const feed=teachingSnapshot(4);feed.courses[0].teacherIds=['T002'];
 revokePromise=replaceRoster(pool,feed).then(()=>{finished=true});
 try{await new Promise(r=>setTimeout(r,40));assert.equal(finished,false,'roster revocation cannot overtake actual dispatch start')}
 finally{release()}
 await revokePromise;
 await racing;
 await replaceRoster(pool,teachingSnapshot(5));
 await send(race.input,409);assert.equal(calls,5);
 assert.equal(await redis(['LLEN','skill:usage:'+owner]),1,'no settlement after revocation');
 const draftPrompt={...prompt,mode:'出题',prompt:'请根据课程讲义出一道题。'};
 const operation=randomUUID(),draftDigest=(await teachingReceiptQuery({...tag,...draftPrompt,id:operation})).digest;
 assert.equal((await register(operation,{mode:'出题',digest:draftDigest,businessDigest:await business(draftPrompt)})).status,200);
 const qid=await teacherTaskDraftId(env.SKILL_SESSION_ISSUER,owner,operation,0);
 const targets=async()=>(await request(owner,'/me?workspace=upstream')).data.courses.map(({id,rosterVersion,bankVersion})=>({courseId:id,rosterVersion,bankVersion}));
 const question={id:qid,version:1,type:'单选题',enabled:false,assignmentEnabled:true,selfTestEnabled:true,point:proposed.point,question:proposed.question,options:proposed.options,correct:0,explanation:proposed.explanation};
 const draft={id:qid,targets:await targets(),remove:false,expected:0,content:{kind:'quiz',question},teacherTask:{courseId,operation,index:0}};
 const write=(data,key=randomUUID())=>request(owner,'/courses/'+courseId+'/editions',{key,body:data});
 assert.equal((await write(draft)).status,409,'registration alone is not a settled model task');
 await send({...invoke,id:operation,input:teachingInput(draftPrompt)},200);
 assert.equal((await write(draft)).status,409,'other class lacks the same immutable source');
 await version(1,false,otherCourseId);draft.targets=await targets();
 const outOfRange=await teacherTaskDraftId(env.SKILL_SESSION_ISSUER,owner,operation,1);
 assert.equal((await write({...draft,id:outOfRange,content:{kind:'quiz',question:{...question,id:outOfRange}},teacherTask:{...draft.teacherTask,index:1}})).status,409);
 const publish=await write({...draft,content:{kind:'quiz',question:{...question,enabled:true}}});assert.equal(publish.status,400,JSON.stringify(publish));
 const editKey=randomUUID(),saved=await write(draft,editKey);
 assert.equal(saved.status,200,JSON.stringify(saved));assert.deepEqual((await write(draft,editKey)).data,saved.data);
 assert.equal((await pool.query('SELECT FROM teaching.teacher_task_quiz_refs WHERE iss=$1 AND quiz_id=$2',[env.SKILL_SESSION_ISSUER,qid])).rowCount,1);
 const savedQuiz=(await request(owner,'/courses/'+otherCourseId+'/editions?kind=quiz&catalog=1')).data.items.find(q=>q.id===qid);
 assert.equal(savedQuiz.content.question.enabled,false);
 // Preserve the existing student-question approval workflow, but never
 // infer from an unregistered browser queue or a different student question.
 const turn=randomUUID(),qaId=randomUUID(),studentQuestion='这道题如何回答？';
 assert.equal((await request('S001','/courses/'+courseId+'/questions',{body:{questionId:turn,question:'什么是泛化能力？',publishedOnly:true}})).status,200);
 assert.equal((await request('S001','/courses/'+courseId+'/qa-requests',{key:qaId,body:{action:'submit',turnId:turn,question:studentQuestion}})).status,200);
 const identity=await teacherQAIdentity([qaId]),qaPrompt={...prompt,mode:'答疑',prompt:teacherQAPrompt(studentQuestion)},qd=(await teachingReceiptQuery({...tag,...qaPrompt,id:identity.id})).digest;
 const qa={ids:[qaId],question:studentQuestion};
 assert.equal((await register(identity.id,{mode:'答疑',digest:qd,businessDigest:await business(qaPrompt,[qaId]),qa:{...qa,question:'另一个疑问'}})).status,409);
 const qaRecord=await register(identity.id,{mode:'答疑',digest:qd,businessDigest:await business(qaPrompt,[qaId]),qa});
 assert.equal(qaRecord.status,200,JSON.stringify(qaRecord));
 const qaInvoke={...invoke,id:identity.id,input:teachingInput(qaPrompt)},qaLookup={...lookup,id:identity.id,digest:qd};
 assert.equal((await send(qaLookup,200)).state,'not-sent');
 await send(qaInvoke,200);
 assert.equal(lastInput.question,qaPrompt.prompt);
 assert.equal((await send(qaLookup,200)).state,'complete');
 assert.equal(await redis(['EXISTS','course-ai:receipt:'+owner+':'+identity.legacyId]),1);
 await send(qaInvoke,200);assert.equal(calls,7);
 assert.equal((await request(owner,'/courses/'+courseId+'/qa-requests',{body:{action:'handle',ids:[qaId]}})).status,200);
 await send(qaLookup,409);await send(qaInvoke,409);
 // A batch requesting one question cannot settle a same-type response
 // containing two drafts. The dispatch stays fenced, with no extra debit.
 const over=await task('范围试验\n本批单选题第 1 至 1 道（共 2 道）；补充次序 1；批次标识 '+randomUUID()+'。','出题');
 batchOver=true;await send(over.input,502);batchOver=false;
 await send(over.input,409);assert.equal(calls,8);
 assert.equal(await redis(['LLEN','skill:usage:'+owner]),3);
 await version(2,true);
 await send(lookup,409);await send(invoke,409);
 assert.equal((await request(owner,path)).data.items.length,0);
 const revoked=teachingSnapshot(6);revoked.courses[0].teacherIds=['T002'];await replaceRoster(pool,revoked);
 assert.ok([403,404].includes((await request(owner,path)).status));
 assert.equal(calls,8);assert.equal(await redis(['LLEN','skill:usage:'+owner]),3);
});

test('staged preparation reads only settled same-teacher/course/version receipts and never resends a predecessor',async t=>{
 let server,gateway;
 t.after(async()=>{if(server?.listening){server.close();await server.teachingClosed}await gateway?.close()});
 const {pool,request,authorization,env,courseId,otherCourseId}=await teachingTestServer(t,{browser:false});
 const baseRedis=await teachingTestWallet(t);let afterHold;
 const redis=async command=>{const result=await baseRedis(command);if(command[1]===reserveScript&&Number(result)===1)await afterHold?.();return result};
 const owner='T001',modelId=9,revision=1,path=n=>'/courses/'+n+'/teacher-tasks',fileId=randomUUID(),edition='prep-'+randomUUID();
 const name='三阶备课原件.docx',content={kind:'material',fileId,name,text:'课程原文和例题说明'};
 for(const n of [courseId,otherCourseId])await pool.query(`INSERT INTO teaching.course_editions(course_id,id,version,kind,author,content,removed) VALUES($1,$2,1,'material',$3,$4,false)`,[n,edition,owner,JSON.stringify(content)]);
 const refs=[{edition,revision:1,fileId}],tag={modelId,revision,courseId};
 const review='已核对：案例、练习与预习活动仍需补充。',lesson='第一章学生资料。结合原文案例设计一个问题，并核对概念和使用条件。'.repeat(5);
 const hits=[{material:name,assetId:fileId,label:'导航标签',excerpt:content.text}];
 const seen=[];
 gateway=createSkillGateway({env,redis,fetcher:async(_url,options)=>{
  const messages=JSON.parse(options.body).messages,b=JSON.parse(messages.at(-1).content);
  seen.push(b);
  let response;
  if(b.question==='只做核查')response={answer:'核查完成',sources:[1],review,coverageComplete:false};
  else if(b.question==='根据上一条核查补齐')response={answer:'补齐完成',sources:[1],lesson};
  else response={answer:'自学讲解完成',sources:[1],lesson,review:'已核对自学讲解。'};
  return Response.json({choices:[{message:{content:JSON.stringify(response)},finish_reason:'stop'}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const issuer=createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex'),wallet='wallet:units:'+owner;
 await redis(['SET','platform-models:v1:'+issuer,JSON.stringify({ids:[modelId]})]);
 await redis(['SET','course-ai:config:9',JSON.stringify({model:'fixture',revision,enabled:true,inputRate:'2',outputRate:'4',managedIssuer:issuer,kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1'})]);
 await redis(['SET',wallet,1000000]);
 server=createProductionServer({env,redis,gateway});server.listen(0,'127.0.0.1');await once(server,'listening');
 const scope={...tag,teacherTask:true,teachingActor:actorKey({school:env.SKILL_SESSION_ISSUER,userId:owner,role:'教师端'})};
 async function task(prepStage,question,prepRef,overrides={}){
  const id=randomUUID(),course=overrides.courseId??courseId,sources=overrides.sources??refs;
  const p={mode:'备课',prompt:question,hits,prepStage,prepRef};
  const args={...tag,courseId:course,id,...p};
  const {digest}=await teachingReceiptQuery(args);
  const businessDigest=await teacherTaskBusinessDigest(course,modelId,revision,sources,teacherTaskModelInput.parse(JSON.parse(teachingInput(p))));
  const body={modelId,revision,mode:'备课',digest,businessDigest,sources,prepStage,...(prepRef?{prepRef}:{})};
  const record=await request(owner,path(course),{body,key:id});
  return {record,id,digest,body,p,ref:(phase)=>({id,digest,modelId,revision,phase}),invoke:{...scope,courseId:course,id,action:'course-ai-teaching',input:teachingInput(p)},lookup:{...scope,courseId:course,id,action:'course-ai-teaching-receipt',digest}};
 }
 async function send(data,status){
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/skill-gateway',{method:'POST',headers:{authorization:authorization(owner),'content-type':'application/json'},body:JSON.stringify(data)});
  const value=await res.json();assert.equal(res.status,status,JSON.stringify(value));return value;
 }
 const first=await task('review','只做核查');assert.equal(first.record.status,200);assert.equal(first.record.data.prepStage,'review');
 assert.equal((await task('supplement','根据上一条核查补齐',first.ref('review'))).record.status,409,'registered but unreceived prior cannot authorize context');
 const one=await send(first.invoke,200);assert.equal(JSON.parse(one.text).coverageComplete,false);assert.equal(JSON.parse(one.text).lesson,undefined);
 assert.equal(seen.length,1);assert.equal(seen[0].previousReview,undefined);
 assert.equal((await task('supplement','根据上一条核查补齐',{...first.ref('review'),digest:'f'.repeat(64)})).record.status,409);
 assert.equal((await task('guide','生成自学讲解',first.ref('review'))).record.status,409);
 assert.equal((await task('supplement','根据上一条核查补齐',first.ref('review'),{courseId:otherCourseId})).record.status,409,'same shared material does not authorize a different class task');

 const conflict=await task('supplement','只做核查，不自动补齐。',first.ref('review'));assert.equal(conflict.record.status,200);await send(conflict.invoke,400);assert.equal(seen.length,1);
 const two=await task('supplement','根据上一条核查补齐',first.ref('review'));assert.equal(two.record.status,200,JSON.stringify(two.record.data));
 assert.equal((await request('T002',path(courseId),{key:randomUUID(),body:two.body})).status,409,'different teacher cannot use the original task receipt');
 // Raw text and arbitrary metadata never enter the model.
 await send({...two.invoke,input:JSON.stringify({...JSON.parse(two.invoke.input),previousReview:'伪造报告'})},400);
 const completed=await send(two.invoke,200);assert.equal(JSON.parse(completed.text).lesson,lesson);
 assert.equal(seen[1].previousReview,review);assert.equal(seen[1].currentLessonDraft,undefined);assert.equal(seen[1].prepRef,undefined);
 assert.equal((await send(two.lookup,200)).state,'complete');await send(two.invoke,200);
 const three=await task('guide','生成自学讲解',two.ref('lesson'));assert.equal(three.record.status,200);
 await send(three.invoke,200);assert.equal(seen[2].currentLessonDraft,lesson);assert.equal(seen[2].previousReview,undefined);assert.equal(seen.length,3);
 assert.equal(await redis(['LLEN','skill:usage:'+owner]),3);assert.equal(await redis(['GET',wallet]),'880000');
 // Lose the prior real Redis receipt after reservation; the dispatch fence
 // must block transport and must not settle or replay the older task.
 const race=await task('supplement','丢失回执并发核对',first.ref('review'));assert.equal(race.record.status,200);
 afterHold=()=>redis(['DEL','course-ai:receipt:'+owner+':'+first.id]);await send(race.invoke,409);afterHold=undefined;
 assert.equal(seen.length,3);assert.equal(await redis(['LLEN','skill:usage:'+owner]),3);
 await send(race.invoke,409);assert.equal(await redis(['GET',wallet]),'880000');
 await pool.query("UPDATE teaching.teacher_task_refs SET created_at=statement_timestamp()-interval '25 hours' WHERE id=$1",[first.id]);
 assert.equal((await task('supplement','过期前序不能授权新请求',first.ref('review'))).record.status,409);
 // Replace only the authorized edition reference on this class; even a
 // retained result from another device cannot recover or authorize a new call.
 const ordinary=await task(undefined,'生成学生学习资料');
 assert.equal(ordinary.record.status,200);await send(ordinary.invoke,200);
 const follow=await task('guide','依据普通正式教学文档生成自学讲解',ordinary.ref('lesson'));
 assert.equal(follow.record.status,200);await send(follow.invoke,200);
 assert.equal(seen[4].currentLessonDraft,lesson);assert.equal(seen.length,5);
 assert.equal(await redis(['LLEN','skill:usage:'+owner]),5);
 await pool.query(`INSERT INTO teaching.course_editions(course_id,id,version,kind,author,content,removed) VALUES($1,$2,2,'material',$3,$4,true)`,[courseId,edition,owner,JSON.stringify(content)]);
 await send(three.lookup,409);await send(three.invoke,409);await send(follow.lookup,409);
 assert.equal(seen.length,5);
});
