import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createSkillGateway,parseSkillGatewayBody} from '../server/skill-gateway.mjs';
import {documentPlanIssue,studioPlanInput,studioRequest} from '../shared/studio-batch.mjs';
import {config,env,memory,request,token} from './managed-skill-fixture.mjs';
import {defaultGatewayBytes,maxSkillGatewayBytes,gatewayRequestBytes} from '../shared/gateway-limits.mjs';

const teaching=mode=>({action:'course-ai-teaching',input:JSON.stringify({mode,question:'课程“题目”中有 "引号" 和换行\n'})});
function padded(body,size){
 const value={...body,pad:'测验'.repeat(1000)};
 value.pad+='x'.repeat(size-Buffer.byteLength(JSON.stringify(value)));
 return value;
}

test('HTTP parser enforces inclusive UTF-8 limits on the whole JSON envelope',()=>{
 assert.equal(defaultGatewayBytes,64*1024);
 assert.equal(maxSkillGatewayBytes,256*1024);
 const large=[...['批阅','实验验收','备课','学情分析'].map(teaching),{action:'course-ai-knowledge-graph'}];
 const small=[teaching('出题'),{action:'course-ai-teaching',input:'{'},{action:'course-ai-chat'},
  {action:'course-ai-studio'},{action:'provider-chat'},{action:'memory'},{action:'generate'}];
 const direct=(kind,outlineVersion)=>({action:'course-ai-studio',input:JSON.stringify({kind,outlineVersion})});
 const batch=(kind,version,op='submit')=>({action:'course-ai-studio-batch',op,plan:{kind,document:{version}}});
 for(const kind of ['思维导图','课件PPT']){
  large.push(direct(kind,2),batch(kind,2));
  small.push(direct(kind),direct(kind,'2'),batch(kind,1),batch(kind,'2'),batch(kind,2,'read'),batch(kind,2,'resume'),
   {...direct(kind,2),action:'course-ai-teaching'},{...batch(kind,2),action:'course-ai-studio'});
 }
 small.push(direct('记忆闪卡',2),batch('自测题',2),{action:'course-ai-studio',input:'{'});
 for(const [actions,limit] of [[large,maxSkillGatewayBytes],[small,defaultGatewayBytes]]){
  for(const body of actions){
   const at=padded(body,limit),over={...at,pad:at.pad+'x'};
   const json=JSON.stringify(at);
   assert.equal(Buffer.byteLength(json),limit);
   assert.deepEqual(parseSkillGatewayBody(Buffer.from(json)),at);
   assert.ok(JSON.stringify(over).length<limit);
   assert.equal(gatewayRequestBytes(body),limit);
   assert.throws(()=>parseSkillGatewayBody(Buffer.from(JSON.stringify(over))),{status:413});
  }
 }
});

test('v2 documents with a full reused outline fit both transports and retain bounded model input',async t=>{
 const {db,data}=memory();
 let calls=0;
 const handle=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  calls++;
  const body=JSON.parse(options.body);
  assert.equal(body.service_tier,undefined);
  const input=JSON.parse(body.messages[1].content);
  const map=input.kind==='思维导图';
  const rows=input.outline.map(({id,heading},i)=>({topic:id,heading,...(map?{text:'学习要点'}:
   {type:i===0?'objective':i===input.outline.length-1?'summary':'concept',bullets:['学习要点']})}));
  const content=JSON.stringify(map?{nodes:rows}:{slides:rows});
  return Response.json({choices:[{message:{content},finish_reason:'stop'}],usage:{prompt_tokens:5000,completion_tokens:800}});
 }});
 t.after(()=>handle.close());
 const setup={action:'course-ai-configure',modelId:9,revision:0,enabled:true,apiKey:'fixture-only',
  config:{...config,model:'gpt-5.4-mini',endpoint:'https://api.openai.com/v1'}};
 assert.equal((await handle(request('管理端','A001',setup,['models:manage']))).status,200);
 data.set('wallet:units:S001','10000000');
 const send=body=>handle({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],[1])},body});
 const sources=Array.from({length:12},(_,i)=>({id:'D'+(i+1),material:'课件'+i+'.pdf',section:'引言',text:'学'.repeat(700)}));
 const coverage={totalChunks:12,sentChunks:12,sectionCount:12,files:sources.map(s=>({
  material:s.material,totalChunks:1,sentChunks:1,sections:[s.section]}))};
 const outline=Array.from({length:16},(_,i)=>({id:'K'+(i+1),parent:i?'K1':null,
  heading:'概'.repeat(59)+String.fromCodePoint(0x4e20+i),text:'学'.repeat(240),source:sources[i%12].id,evidence:'学'.repeat(500)}));
 for(const kind of ['思维导图','课件PPT']){
  const plan={id:randomUUID(),courseId:1,modelId:9,revision:1,kind,count:1,goal:'课后复习',avoidQuestion:'',sources,
   document:{version:2,mode:'课堂答疑',difficulty:'基础',coverage,outline}};
  assert.equal(documentPlanIssue(plan),null);
  const batch={action:'course-ai-studio-batch',ownerId:'S001',courseId:1,op:'submit',id:plan.id,
   digest:createHash('sha256').update(studioPlanInput(plan)).digest('hex'),plan};
  const direct=studioRequest(plan,[]);
  for(const body of [batch,direct]){
   const wire=Buffer.from(JSON.stringify(body));
   assert.ok(wire.length>defaultGatewayBytes);
   assert.deepEqual(parseSkillGatewayBody(wire),body);
  }
  // An equivalent escaped JSON encoding can exceed the old 100,000 character limit.
  const input=direct.input.replaceAll('学','\\u5b66');
  assert.ok(input.length>100000);
  assert.deepEqual(JSON.parse(input),JSON.parse(direct.input));
  const legacy=JSON.stringify({kind,question:'生成'+kind,sources})+' '.repeat(100000);
  assert.equal((await send({...direct,input:legacy})).status,400);
  const over=input+' '.repeat(maxSkillGatewayBytes+1-Buffer.byteLength(input));
  assert.ok(over.length<maxSkillGatewayBytes);
  assert.equal((await send({...direct,input:over})).status,400);
  const accepted=await send(parseSkillGatewayBody(Buffer.from(JSON.stringify({...direct,input}))));
  assert.equal(accepted.status,200,accepted.body.error);
 }
 assert.equal(calls,2);
});

test('queued documents are advertised only when ready, independently of the legacy queue',async t=>{
 const {db}=memory();
 let probes=0,ready=false;
 const handle=createSkillGateway({env,redis:db,studioDocumentsReady:async()=>{
  probes++;
  if(ready===null)throw Error('database unavailable');
  return ready;
 }});
 t.after(()=>handle.close());
 const req=request('学生端','S001',{action:'course-ai-available'});
 const local=await handle(req);
 assert.equal(local.status,200);
 assert.equal(probes,0);
 assert.equal(local.body.studioOutlineBatch,undefined);
 for(ready of [false,true,null]){
  const res=await handle({...req,studioBatch:()=>assert.fail('listing models must not submit work')});
  assert.equal(res.status,200);
  assert.equal(res.body.studioBatch,true);
  assert.equal(res.body.studioLibrary,true);
  assert.equal(res.body.studioOutlineBatch,ready||undefined);
 }
 assert.equal(probes,3);
});

for(const structured of [false,true])test((structured?'structured':'legacy')+' queued document meters continuations and replays only its receipt',async t=>{
 const {documentCase}=await import('./studio-document-cases.mjs');
 const {default:recordings}=await import('./fixtures/studio-documents.json',{with:{type:'json'}});
 const {studioOutputTokens}=await import('../shared/studio-format.mjs');
 const row=recordings.runs.find(r=>r.id==='concise').cases.find(c=>c.id==='python-map');
 const {studioDocumentResponse}=await import('../server/studio-response.mjs');
 const plan={id:randomUUID(),courseId:1,modelId:9,revision:1,...documentCase('python','思维导图')};
 const input=studioRequest(plan,[]),actor={iss:env.SKILL_SESSION_ISSUER,role:'学生端',sub:'S001',courseIds:[1]};
 const schema={STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'};
 const raw=JSON.stringify(row.response);
 const text=structured?raw:studioDocumentResponse(schema,9,JSON.parse(input.input)).normalize(raw);
 const cut=Math.floor(text.length/2);
 const {db,data}=memory(),requests=[],events=[],ids=[];
 const handle=createSkillGateway({env:structured?{...env,...schema}:env,redis:db,fetcher:async(_url,options)=>{
  const first=!requests.length;
  requests.push({body:JSON.parse(options.body),id:options.headers['X-Client-Request-Id']});
  return Response.json({model:recordings.model,service_tier:'default',
   choices:[{finish_reason:first?'length':'stop',message:{content:first?text.slice(0,cut):text.slice(cut)}}],
   usage:{prompt_tokens:200,completion_tokens:100}});
 }});
 t.after(()=>handle.close());
 const setup={action:'course-ai-configure',modelId:9,revision:0,enabled:true,apiKey:'fixture-only',
  config:{...config,model:recordings.model,endpoint:'https://api.openai.com/v1'}};
 const configured=await handle(request('管理端','A001',setup,['models:manage']));
 assert.equal(configured.status,200,configured.body.error);
 data.set('wallet:units:S001','10000000');
 const meter={id:randomUUID(),
  start({phase}){events.push(phase);const id=randomUUID();ids.push(id);return id},
  observe({outcome}){events.push(outcome)},
  verdict(accepted){events.push(accepted)}
 };
 const generate=()=>handle.studioStep(actor,input,async()=>{},false,{meter,plan});
 const first=await generate(),balance=data.get('wallet:units:S001');
 assert.deepEqual(await generate(),first);
 assert.equal(data.get('wallet:units:S001'),balance);
 assert.equal(requests.length,2);
 assert.equal(requests[0].body.response_format?.json_schema.name,structured?'studio_map':undefined);
 assert.deepEqual(events,['generation','received','continuation','received',true]);
 assert.deepEqual(requests.map(r=>r.id),ids);
 for(const {body} of requests){
  assert.equal(body.max_completion_tokens,studioOutputTokens(plan.kind));
  assert.equal(body.service_tier,'default');
 }
});
