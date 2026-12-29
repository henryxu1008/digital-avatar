import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {quizSources} from '../src/student-quiz-ai.ts';
import {documentPlanIssue,documentOutput,studioItem,studioStep,studioRequest,studioPlanInput,studioMaterials} from '../shared/studio-batch.mjs';
import {createOutlineSampler} from '../src/studio-outline-sources.ts';
import {studioResponse,studioReferenceIssue} from '../server/studio-response.mjs';
import samples from './fixtures/studio-eval.json' with {type:'json'};

// A closed set of synthetic, single-fact questions. This measures agreement
// with the annotated answer and supporting passage, not natural language
// entailment. No network, model, service account or other judge is involved.
const supplied=process.argv[2]?JSON.parse(await readFile(process.argv[2],'utf8')):undefined;

test('Studio JSON Schema is opt-in and does not replace validation of explicit quotations',()=>{
 const input={kind:'记忆闪卡',previous:[],sources:[{id:'D1',material:'模型评估.docx',section:'正文',
  text:'每轮四份共 800 条记录训练，用剩下的 200 条验证。\n单独保留的最终测试集不参加这五轮。'}]};
 const config={kind:'local-compatible'},env={STUDIO_BATCH_SCHEMA_MODEL_IDS:'7, 9'};
 assert.equal(studioResponse({},config,9,input),undefined);
 assert.equal(studioResponse(env,config,1,input),undefined);
 assert.equal(studioResponse(env,{kind:'ollama'},9,input),undefined);
 const format=studioResponse(env,config,9,input);
 const empty=studioResponse(env,config,9,{...input,sources:[{...input.sources[0],text:'短'}]});
 assert.equal(empty.unavailable,true,'no downgrade to unconstrained output with insufficient evidence');
 const card={heading:'五折验证每轮用于训练的记录数是多少？',text:'800 条。',source:'D1',
  evidence:'每轮四份共 800 条记录训练，用剩下的 200 条验证。'};
 const cards=value=>JSON.stringify({cards:[value]});
 const reply={ref:'D1.1',heading:card.heading,text:card.text};
 assert.deepEqual(JSON.parse(format.input).sources[0].excerpts.map(x=>x.ref),['D1.1','D1.2']);
 assert.deepEqual(JSON.parse(format.normalize(cards(reply))).cards[0],card);
 assert.equal(studioItem(input,format.normalize(cards(reply))).evidence,card.evidence);
 assert.equal(format.normalize(cards({...reply,ref:'D2.1'})),undefined);
 assert.equal(format.normalize(cards({...reply,evidence:'另附证据'})),undefined);
 assert.equal(format.normalize(cards({...reply,ref:undefined})),undefined);
 assert.equal(format.normalize(JSON.stringify({cards:[reply,reply]})),undefined);
 assert.equal(format.normalize('invalid JSON'),undefined);
 for(const evidence of ['每轮使用 900 条记录训练。','',null]){
  assert.equal(studioItem(input,cards({...card,evidence})),undefined);
 }
 const quiz=studioResponse(env,{kind:'cloud-compatible'},9,{...input,kind:undefined});
 const question={ref:'D1.1',answer:'800',question:card.heading,distractors:['100','200','500'],explanation:'每轮四份训练数据共 800 条。'};
 const response=partial=>JSON.stringify({questions:[{...question,...partial}]});
 const normalized=JSON.parse(quiz.normalize(response({}))).questions[0];
 assert.equal(normalized.evidence,card.evidence);
 assert.equal(normalized.options[normalized.correct],question.answer);
 assert.deepEqual(normalized.options.toSorted(),['100','200','500','800']);
 assert.equal(quiz.normalize(response({correct:4})),undefined);
 assert.equal(quiz.normalize(response({distractors:question.distractors.slice(0,2)})),undefined);
 assert.equal(quiz.normalize(response({ref:'D2.1'})),undefined);
 const longSource={...input.sources[0],text:'🧪'.repeat(320)};
 const long=studioResponse(env,config,9,{...input,sources:[longSource]});
 const excerpts=JSON.parse(long.input).sources[0].excerpts;
 assert.equal(excerpts.map(e=>e.text).join(''),longSource.text);
 assert.ok(excerpts.every(e=>e.text.length<=500));
});
test('A question word cannot stand in for the selected fact on initial or retried quiz steps',()=>{
 const source={id:'D1',material:'方法.docx',section:'正文',
  text:'若模型已经充分训练，训练误差和验证误差都高且接近时提示欠拟合。\n1000 条记录等分为五份，每轮用 800 条训练，用 200 条验证。'};
 const examples=[
  {ref:'D1.1',question:'充分训练后两种误差都高且接近，提示什么？',answer:'欠拟合',wrong:'什么',
   distractors:['过拟合','数据泄漏','分布漂移'],explanation:'充分训练后，两种误差都高且接近时提示欠拟合。'},
  {ref:'D1.2',question:'1000 条记录平均分五份，每轮用四份训练，还剩多少条验证？',answer:'200',wrong:'多少',
   distractors:['50','100','800'],explanation:'每轮用 800 条训练，200 条验证。'}
 ];
 for(const retrying of [false,true]){
  const env={STUDIO_BATCH_SCHEMA_MODEL_IDS:'9'},input={previous:[],sources:[source]};
  const minimal=studioResponse(env,{kind:'local-compatible'},9,input,{retrying});
  const format=studioResponse(env,{kind:'cloud-compatible'},9,input,{retrying,openAI:true});
  assert.equal(minimal.input,format.input);
  assert.equal(minimal.responseFormat.json_schema.schema.properties.questions.items.properties.answer.description,undefined);
  const fields=format.responseFormat.json_schema.schema.properties.questions.items.properties;
  assert.ok(fields.answer.description&&fields.question.description);
  for(const {wrong,...question} of examples){
   const normalized=answer=>JSON.parse(format.normalize(JSON.stringify({questions:[{...question,answer}]})));
   assert.equal(studioReferenceIssue(normalized(wrong),false),'answer');
   const valid=normalized(question.answer);
   assert.equal(studioReferenceIssue(valid,false),undefined);
   const item=valid.questions[0];
   assert.equal(item.options[item.correct],question.answer);
   assert.equal(item.question,question.question);
  }
 }
});
test('Small unfocused batches rotate documents and disjoint passages without changing focused requests',()=>{
 const env={STUDIO_BATCH_SCHEMA_MODEL_IDS:'9'},config={kind:'local-compatible'};
 const sources=['D1','D2'].map(id=>({id,material:id+'.docx',section:'文档正文',
  text:Array.from({length:4},(_,i)=>'段落 '+(i+1)+' '+('用于课堂练习的独立事实。'.repeat(8))).join('\n')}));
 const plan={sources,goal:'',avoidQuestion:'',kind:'自测题',count:3};
 function select(n,changes={}){
  const task={...plan,...changes};
  const input=studioStep(task,Array.from({length:n},(_,i)=>'旧题 '+i));
  const format=studioResponse(env,config,9,input,{plan:task});
  return JSON.parse(format.input).sources;
 }
 assert.deepEqual([0,1,2].map(n=>select(n).map(s=>s.id)),[['D1'],['D2'],['D1']]);
 const refs=n=>select(n).flatMap(s=>s.excerpts.map(e=>e.ref));
 assert.equal(new Set([...refs(0),...refs(2)]).size,4);
 assert.equal(refs(0).length+refs(2).length,4);
 assert.deepEqual(select(2),select(2),'replay keeps the same reference interval');
 assert.equal(select(2,{goal:'指定知识点'}).length,2);
 assert.equal(select(1,{avoidQuestion:'需要练习的旧题'}).length,2);
 assert.equal(select(1,{kind:'记忆闪卡'})[0].id,'D2');
});

test('Only repeated unfocused quiz retries rotate within the assigned evidence range',()=>{
 const text=['第一节 模型选择','模型评估通过验证集比较多个模型，选择符合统一标准的候选模型。',
  '交叉验证通过轮换样本，分别计算各折的验证误差，最后取其平均值。'].join('\n');
 const plan={kind:'自测题',count:1,goal:'',avoidQuestion:'',sources:[{id:'D1',material:'课程',section:'正文',text}]};
 const make=(retrying,previousFailures,changes={})=>{
  const task={...plan,...changes};
  return studioResponse({STUDIO_BATCH_SCHEMA_MODEL_IDS:'9'},{kind:'local-compatible'},9,studioStep(task,[]),
   {plan:task,retrying,previousFailures});
 };
 const rows=format=>JSON.parse(format.input).sources[0].excerpts;
 const original=rows(make(false,0));
 assert.deepEqual(original.map(row=>row.ref),['D1.1','D1.2','D1.3'],'a short heading is present but never selected for a retry');
 for(const format of [make(true,1),make(false,3),make(true,2,{goal:'验证集'}),make(true,3,{avoidQuestion:'旧题'}),
  make(true,3,{kind:'记忆闪卡'})])assert.deepEqual(rows(format),original);
 const second=make(true,2),third=make(true,3);
 assert.equal(rows(second).length,1);
 assert.deepEqual(rows(second),rows(make(true,2)));
 assert.deepEqual([...rows(second),...rows(third)].sort((a,b)=>a.ref.localeCompare(b.ref)),original.slice(1));
 const reply={question:'模型评估依据什么？',answer:'模型评估',distractors:['甲','乙','丙'],explanation:'依据原文。'};
 assert.equal(second.normalize(JSON.stringify({questions:[{...reply,ref:rows(third)[0].ref}]})),undefined);
});

test('Structured items cannot introduce unreferenced measurements or a non-extractive key',()=>{
 const evidence='训练集用来学习模型参数。训练误差衡量模型在这批已见样本上的表现。';
 const question={evidence,question:'哪项误差衡量模型对训练样本的拟合？',options:['训练误差','验证误差','测试误差','泛化误差'],correct:0,explanation:'训练误差反映模型对已见样本的拟合。'};
 const issue=patch=>studioReferenceIssue({questions:[{...question,...patch}]},false);
 assert.equal(issue({}),undefined);
 assert.equal(issue({question:'某模型在训练集上误差为0.1，验证集为0.15，测试集为0.2，该模型的泛化能力如何？'}),'number');
 assert.equal(issue({explanation:'模型的误差为 ０.１５。'}),'number');
 assert.equal(issue({correct:1}),'answer');
 const numeric={evidence:'四份数据共 800 条。',question:'四份合计多少条数据？',options:['200','400','600','800'],correct:3,explanation:'每轮用四份训练。'};
 assert.equal(issue(numeric),undefined);
 const mismatch={evidence:'模型甲和乙的误差各为 180 元、150 元。',question:'甲乙两个模型中，哪个模型的平均绝对误差更小？',
  options:['180元','150元','200元','120元'],correct:1,explanation:'乙的误差为150元。'};
 assert.equal(issue(mismatch),'quantity');
 assert.equal(issue({question:'模型在训练集上的误差称为多少？'}),'quantity');
 assert.equal(issue({question:'模型在训练集上的误差称为什么？'}),undefined);
 assert.equal(issue({...mismatch,question:'两个模型中较小的误差是多少元？'}),undefined);
 assert.equal(issue({...numeric,question:'四份合计几条数据？'}),undefined);
 assert.equal(issue({...numeric,options:['200','400','600','80']}),'number');
 assert.equal(studioReferenceIssue({cards:[{evidence,heading:'模型在 2026 年表现如何？',text:'没有说明。'}]},true),'number');
});

const raw=value=>typeof value==='string'?value:JSON.stringify(value);
const normalized=text=>text.normalize('NFKC').toLowerCase().replace(/[\s。？！]/gu,'');
function prepare(sample,previous=[]){
 const {kind,goal,excerpts}=sample;
 const files=excerpts.map((text,index)=>({
  name:'课件'+(index+1),assetId:'source-'+index,sections:[{label:'第一节',text}]
 }));
 const sources=quizSources(files,goal);
 return studioStep({kind,goal,sources,count:1,avoidQuestion:''},previous);
}
function score(sample,response){
 const input=prepare(sample),item=studioItem(input,raw(response));
 if(!item)return {format:false,question:false,answer:false,grounding:false};
 const target=sample.gold,source=input.sources.find(s=>s.id===target.source);
 return {
  format:true,
  question:normalized(item.question??item.heading)===normalized(target.title),
  answer:normalized(item.answer??item.text)===normalized(target.answer),
  grounding:item.source===source.material&&item.label===source.section&&normalized(item.evidence)===normalized(target.evidence)
 };
}

test('Studio fixed-question evaluation: answer and supporting passage must both match',t=>{
 const ids=samples.map(s=>s.id);
 assert.equal(new Set(ids).size,ids.length);
 if(supplied!==undefined)assert.deepEqual(Object.keys(supplied).sort(),[...ids].sort(),'supply exactly one response per example ID');
 const failures=[];
 for(const kind of ['自测题','记忆闪卡']){
  const group=samples.filter(s=>s.kind===kind);
  const counts={format:0,question:0,answer:0,grounding:0};
  for(const sample of group){
   const result=score(sample,supplied===undefined?sample.response:supplied[sample.id]);
   for(const [metric,passed] of Object.entries(result)){
    if(passed)counts[metric]++;
    else failures.push(sample.id+' / '+metric);
   }
  }
  t.diagnostic(kind+' '+Object.entries(counts).map(([k,n])=>k+' '+n+'/'+group.length).join(' | '));
 }
 assert.deepEqual(failures,[]);
});

test('Studio controls catch unsupported answers even when the citation and structure are valid',()=>{
 for(const sample of samples){
  const changed=structuredClone(sample.response);
  let wrong;
  if(sample.kind==='自测题'){
   const q=changed.questions[0];
   q.correct=q.options.indexOf(sample.wrong);
   wrong=changed;
  }else wrong=changed.replace('答案：'+sample.gold.answer,'答案：'+sample.wrong);
  assert.deepEqual(score(sample,wrong),{format:true,question:true,answer:false,grounding:true},sample.id);
  const other=sample.gold.source==='D1'?'D2':'D1';
  assert.equal(score(sample,raw(sample.response).replace(sample.gold.source,other)).grounding,false,sample.id);
  const repeated=prepare(sample,[sample.gold.title.replace('？','!')]);
  assert.equal(studioItem(repeated,raw(sample.response)),undefined,sample.id);
  assert.equal(score(sample,'invalid').format,false,sample.id);
 }
});

test('document quality cases retain every cited topic through JSONB and reject unsupported content',()=>{
 const sampler=createOutlineSampler();
 for(let i=0;i<14;i++)sampler.add({name:'教材'+i,assetId:String(i),sections:[
  {label:'验证集',text:'本轮验证使用 200 条记录，验证误差为 8%。'}
 ]});
 const {sources,coverage}=sampler.result();
 const map={id:'sample',courseId:1,modelId:9,revision:1,kind:'思维导图',count:1,avoidQuestion:'',goal:'验证集',
  sources,document:{mode:'课后复习',difficulty:'进阶',version:2,coverage}};
 assert.equal(documentPlanIssue(map),null);
 assert.equal(studioMaterials(map).length,14);
 assert.equal(studioStep(map,[]).sources.length,12);
 assert.equal(studioStep(map,[]).coverage,undefined);
 assert.throws(()=>studioRequest(map,['已完成']));
 const outline=['模型验证','样本量','验证误差'].map((heading,i)=>({
  id:'K'+(i+1),parent:[null,'K1','K2'][i],heading,text:['根据验证集评价模型','使用 200 条记录','误差为 8%'][i],
  source:sources[i].id,evidence:sources[i].text
 }));
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const accepted=documentOutput(map,JSON.stringify({outline,nodes}));
 assert.deepEqual(accepted.cards.map(c=>c.parent),[null,0,1]);
 const ppt={...map,kind:'课件PPT',document:{...map.document,outline:accepted.outline}};
 const slides=[...nodes,{...nodes[0],heading:'总结'}].map(({topic,heading,text},i)=>({
  topic,heading,type:['objective','concept','example','summary'][i],bullets:[text]
 }));
 const reversed=JSON.parse(JSON.stringify(ppt),(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.entries(v).reverse()):v);
 assert.equal(studioPlanInput(ppt),studioPlanInput(reversed));
 assert.deepEqual(studioRequest(ppt,[]),studioRequest(reversed,[]));
 const output=documentOutput(reversed,JSON.stringify({slides}));
 assert.deepEqual(output.outline,accepted.outline);
 assert.deepEqual(output.cards.map(c=>c.source),[0,1,2,0].map(i=>sources[i].material));
 assert.equal(output.sourceDigest,undefined);
 assert.equal(documentOutput(ppt,JSON.stringify({slides,outline})),undefined);
 for(const edit of [
  x=>{x.nodes[1].topic='K1'},x=>{x.outline[1].parent='K3'},x=>{x.outline[1].evidence='未引用的内容'},
  x=>{x.nodes[2].text='误差为 80%'}
 ]){
  const response=structuredClone({nodes,outline});edit(response);
  assert.equal(documentOutput(map,JSON.stringify(response)),undefined,String(edit));
 }
 for(const edit of [
  x=>{x[0].type='concept'},x=>{x.at(-1).type='example'},x=>{x[2].topic='K1'},
  x=>{x[2].bullets=['误差为 8 秒']},x=>{x[1].bullets=['使用 100 条记录']}
 ]){
  const response=structuredClone(slides);edit(response);
  assert.equal(documentOutput(ppt,JSON.stringify({slides:response})),undefined,String(edit));
 }
 for(const edit of [
  d=>{d.version=1},d=>{d.coverage.files.reverse()},d=>{d.coverage.files[0].sections=[]},
  d=>{d.coverage.files[1].material=d.coverage.files[0].material},d=>{d.coverage.totalChunks++},
  d=>{d.coverage.sectionCount=0},d=>{d.coverage.files[0].sentChunks=0},d=>{d.outline[0].evidence='虚构依据'}
 ]){
  const plan=structuredClone(ppt);edit(plan.document);
  assert.ok(documentPlanIssue(plan),String(edit));
 }
});

test('source selection keeps focused excerpts and rotates the question context in batches of four',()=>{
 const files=[{name:'教材',assetId:'one',sections:Array.from({length:20},(_,i)=>({
  label:'第'+i+'节',text:i===17?'实验专题的关键事实。':'教材的第'+i+'段。'
 }))}];
 const sources=quizSources(files,'实验专题');
 assert.equal(sources.length,12);
 assert.equal(sources[0].section,'第17节');
 const plan={kind:'自测题',goal:'实验专题',avoidQuestion:'旧问题',sources};
 const steps=[[],['甲'],['甲','乙']].map(previous=>studioStep(plan,previous));
 assert.equal(new Set(steps.flatMap(s=>s.sources.map(x=>x.id))).size,12);
 assert.equal(steps[0].avoidQuestion,'旧问题');
 assert.deepEqual(steps[2].previous,['甲','乙']);
 const flash={...plan,kind:'记忆闪卡'};
 const first=studioStep(flash,[]),next=studioStep(flash,['旧问题']);
 assert.equal(first.sources.length,6);
 assert.deepEqual([...first.sources,...next.sources],sources);
});
