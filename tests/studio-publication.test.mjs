import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {prepareCatalogue,publishedSample} from '../src/studio-publication.ts';
import {auditPublication} from '../src/studio-evidence-audit.ts';
import {applyReview,reviewDraft} from '../src/studio-review-draft.ts';
import {matchesReceipt,recoverAttempt} from '../src/remote-teaching/client.ts';
import {planId,publicationPlan,publishedRecord,watchPublication} from '../src/remote-teaching/published-record.ts';
import {studioHash} from '../src/studio-record.ts';
import {studioPlanInput} from '../shared/studio-batch.mjs';

const me={userId:'S001',role:'学生端',school:'A'},model={modelId:2,revision:5};
const files=['甲.docx','乙.docx'].map((material,i)=>({material,sections:[
 {label:'起点',text:'训练集用于学习模型参数。'.repeat(80)+'尾段'+i},
 {label:'评估',text:'在独立的验证集上评估泛化误差。'+i}
]}));
function graph(){
 const source={courseId:9,canEdit:false,materials:files.map(f=>f.material),questions:[],
  model:{revision:2,entities:[],relations:[]}};
 const {course,index,data}=prepareCatalogue(source,files);
 const {model,review}=applyReview(course,reviewDraft(course),index,{action:'merge',from:1,to:3,kind:'same',name:'训练集'});
 return {...source,model,studio:{...data,review}};
}

test('a change outside the retained passage retires only the changed anchor across books',()=>{
 const source=graph(),edited=structuredClone(files[0]);
 edited.sections[0].text+='更正';
 const {changes,data}=prepareCatalogue(source,[edited]);
 assert.equal(data.catalogue[0].focus,source.studio.catalogue[0].focus);
 assert.deepEqual(changes.changed,['甲.docx · 起点']);
 assert.deepEqual(changes.affected,['训练集']);
 assert.equal(changes.kept.length,3);
 assert.deepEqual(data.review.points[0].sources.map(s=>s.material),['乙.docx']);
 assert.equal(source.studio.review.points[0].sources.length,2);
 assert.throws(()=>prepareCatalogue(source,[edited,edited]));
 assert.throws(()=>prepareCatalogue(source,[{...edited,material:'未授权.docx'}]));
});

test('a 37-chapter publication spans four disjoint volumes and a separate overview with stable cross-device IDs',()=>{
 const file={material:'课程.pdf',sections:Array.from({length:37},(_,i)=>({label:'第'+(i+1)+'章',text:'训练数据与拟合模型的关系。实验 '+i}))};
 const source={courseId:1,materials:[file.material],model:{revision:1,entities:[],relations:[]}};
 source.studio=prepareCatalogue(source,[file]).data;
 const samples=[0,1,2,3,4].map(n=>publishedSample(source,n));
 assert.deepEqual(samples.map(s=>s.sources.length),[12,12,12,12,1]);
 assert.deepEqual(samples.slice(1).flatMap(s=>s.sources.map(r=>r.text)),file.sections.map(r=>r.text));
 const ids=samples.map(s=>publicationPlan(me,source,s,'课件PPT',model).id);
 assert.equal(new Set(ids).size,5);
 const other=JSON.parse(JSON.stringify(source));
 assert.equal(ids[4],planId(me,other,publishedSample(other,4),'课件PPT'));
 assert.throws(()=>publishedSample(other,5),RangeError);
});

test('a proposal receipt preserves the base revision even for a new graph, approval advances it once',()=>{
 for(const action of ['propose','withdraw','reject','approve']){
  const command={kind:'graph',courseId:1,body:{expectedRevision:0,studio:{action}}};
  for(const revision of [0,1]){
   const receipt={requestId:'id',kind:'graph',targets:[{courseId:1,revision}]};
   assert.equal(matchesReceipt(receipt,{command,id:'id'},{courseId:1}),revision===Number(action==='approve'));
   assert.equal(matchesReceipt(receipt,{command,id:'id'},{courseId:2}),false);
  }
 }
});

test('an unconfirmed proposal checks its original receipt again when only campus resources changed',async t=>{
 const source={...graph(),canEdit:true,materialsDigest:'a'.repeat(64)},teacher={...me,role:'教师端'};
 const id=crypto.randomUUID(),courseId=source.courseId;
 const body={expectedRevision:2,studio:{action:'propose',data:source.studio,materialsDigest:'b'.repeat(64)}};
 const attempt={id,command:{kind:'graph',courseId,body}};
 let lookups=0;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(init.method,'GET');
  if(url.endsWith('/receipts/'+id)){lookups++;return Response.json({},{status:404})}
  return Response.json(source);
 });
 assert.equal(await recoverAttempt(teacher,attempt,{courseId}),'stale');
 assert.equal(lookups,2);
});

test('review context highlights only the quoted passage and never borrows text from a different book',()=>{
 const sources=[
  {id:'D1',section:'基础',material:'a',text:'稀疏化。使用 L1 正则化。'},
  {id:'D2',section:'基础',material:'b',text:'仅限另一册。'}
 ];
 const sample={sources,courseIndex:{chapters:sources.map((s,i)=>({...s,id:i+1}))},coverage:{course:{ids:[1,2]}}};
 const inspect=evidence=>auditPublication(sample,{outline:[{id:'K1',heading:'L₁ 惩罚',source:'D1',evidence,text:evidence}]})[0];
 const quote=inspect('稀疏化。');
 assert.match(quote.flags.join(''),/范数/);
 assert.equal(quote.after,'使用 L1 正则化。');
 assert.deepEqual(inspect(quote.after).flags,[]);
 assert.equal(inspect('仅限另一册。').matched,false);
});

test('two devices share a versioned plan, passive reads never submit, and stale or unconfirmed retries fail closed',async t=>{
 const source=graph(),sample=publishedSample(source),kind='思维导图';
 const id=planId(me,source,sample,kind);
 assert.equal(id,planId({...me},structuredClone(source),publishedSample(structuredClone(source)),kind));
 for(const who of [{...me,school:'B'},{...me,userId:'other'},{...me,role:'教师端'}])assert.notEqual(id,planId(who,source,sample,kind));
 assert.notEqual(id,planId(me,source,sample,'课件PPT'));
 const newer=structuredClone(source);
 newer.model.revision++;newer.studio.review.revision++;
 assert.notEqual(id,planId(me,newer,sample,kind));
 const old=Object.getOwnPropertyDescriptor(globalThis,'location');
 Object.defineProperty(globalThis,'location',{configurable:true,value:new URL('https://school.example/')});
 t.after(()=>{if(old)Object.defineProperty(globalThis,'location',old);else delete globalThis.location});
 let record,latest=source,writeCount=0,readCount=0;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  if(!init.body)return Response.json(latest);
  assert.equal(String(url),'https://school.example/api/skill-gateway');
  const body=JSON.parse(init.body);
  assert.equal(body.ownerId,me.userId);assert.equal(body.id,id);
  if(body.op==='restore')return record?Response.json(record):Response.json({},{status:404});
  if(body.op==='read'){
   readCount++;
   assert.equal(body.plan,undefined);
   assert.equal(body.digest,record.digest);
   record.state='failed';
   return Response.json({state:'failed',id,digest:record.digest,steps:[],events:[],attempt:1});
  }
  writeCount++;
  if(body.op==='submit'){
   assert.equal(body.digest,await studioHash(studioPlanInput(body.plan)));
   assert.equal(body.plan.goal,'评估泛化');
   record={id,digest:body.digest,plan:body.plan,steps:[],events:[],state:'waiting',attempt:1};
  }else{
   assert.equal(body.op,'resume');assert.equal(body.attempt,1);record.attempt++;
  }
  return Response.json({});
 });
 const signal=new AbortController().signal;
 const load=intent=>publishedRecord(me,source,sample,kind,signal,intent);
 assert.equal(await load(),undefined);
 assert.equal(await load({model,retry:1}),undefined);
 latest=newer;
 await assert.rejects(load({model}),/知识图谱已更新/);
 assert.equal(writeCount,0);
 latest=source;
 const states=[];
 await watchPublication(me,source,sample,kind,signal,r=>states.push(r.state),{model,goal:' 评估泛化 '});
 assert.deepEqual(states,['waiting','failed']);
 assert.equal(readCount,1);
 await load();await load({model});await load({model,retry:0});
 await assert.rejects(load({model:{...model,revision:7},retry:1}),/模型版本/);
 assert.equal(writeCount,1);
 await load({model,retry:1});await load({model,retry:1});
 assert.equal(writeCount,2);
 record.plan.sources[0].text+='篡改';
 await assert.rejects(load(),/不匹配/);
});

if(existsSync('local-data/studio-semantic-books/paired.json')){
 test('recorded classroom documents preserve the prompt, outline reuse and all flagged contexts in the student reader',async()=>{
  const {default:fixture}=await import('./fixtures/studio-published-course.json',{with:{type:'json'}});
  const {reviewedMaterials}=await import('./studio-reviewed-materials.mjs');
  const {replayPublication}=await import('./studio-published-materials.mjs');
  const {replayPublished,requestFor}=await import('./studio-published-replay.mjs');
  const {book,sample}=replayPublication(reviewedMaterials().book,fixture.record);
  const {results}=replayPublished(fixture);
  const source={courseId:1,model:{revision:fixture.record.revision}};
  let prior;
  for(const {output} of results){
   const {plan:expected}=requestFor(book,prior?.artifact.output,1);
   const plan=publicationPlan(me,source,sample,output.kind,model,prior,prior?'':book.goal);
   assert.deepEqual(plan,{...expected,id:plan.id,courseId:1,...model});
   const quotes=auditPublication(sample,output);
   assert.equal(quotes.length,12);
   for(const row of quotes)assert.equal(row.before+row.evidence+row.after,plan.sources.find(s=>s.id===row.source).text);
   for(const id of ['D8','D9','D2','D4','D5'])assert.ok(quotes.find(r=>r.source===id).flags.length);
   prior={state:'completed',plan,artifact:{output}};
  }
 });
}
