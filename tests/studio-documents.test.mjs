import assert from 'node:assert/strict';
import test from 'node:test';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {courseUsageUnits,studioStep} from '../shared/studio-batch.mjs';
import {overviewIssue,readOutlineResult} from '../shared/studio-outline.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import recordings from './fixtures/studio-documents.json' with {type:'json'};
import {estimateFromUsage} from './studio-usage-fixture.mjs';
import {documentCase} from './studio-document-cases.mjs';
import {documentsEnabled,hash,replayRun} from './studio-document-replay.mjs';

const runs=Object.fromEntries(recordings.runs.map(run=>[run.id,
 Object.fromEntries(replayRun(run).map(r=>[r.row.id,r]))]));
const flags=sample=>screenStudioDocument(sample.output).map(f=>[f.index+1,f.issue]);
const encode=value=>JSON.stringify(value);
const check=(structured,data)=>structured.normalize(encode(data));

test('replay every dispatch, including paid rejections, with the recorded course, model and test wallet rates',()=>{
 let dispatched=0,total=0,confirmed=0;
 for(const [name,run] of Object.entries(runs))for(const {row,output,structured} of Object.values(run)){
  assert.equal(row.confirmed,Number(!!output));
  confirmed+=row.confirmed;
  if(!row.usage){
   assert.equal(name+'/'+row.id,'grounded/postgres-deck');
   assert.equal(row.estimatedUSD,null);
   assert.equal(row.units,0);
   continue;
  }
  dispatched++;
  const {estimatedNanoUSD,input,output:tokens}=estimateFromUsage({model:recordings.model,usage:row.usage,service_tier:'default'});
  assert.equal(row.nanoUSD,estimatedNanoUSD);
  assert.equal(row.estimatedUSD,(estimatedNanoUSD/1e9).toFixed(9));
  total+=estimatedNanoUSD;
  assert.equal(row.units,output?courseUsageUnits({inputRate:'0.1',outputRate:'0.2'},input,tokens):0);
  if(name==='concise')assert.equal(hash(structured.system),row.systemHash);
 }
 assert.deepEqual({dispatched,total,confirmed},{dispatched:38,total:235326000,confirmed:32});
});

test('the original accepted tree and unanswered practices are controls, and page 18 cannot replace a summary',()=>{
 const pg=runs.baseline['postgres-map'].output.outline;
 assert.match(pg[3].heading,/COUNT 和 AVG/);
 assert.equal(pg[6].parent,pg[3].id);
 assert.match(pg[6].heading,/事务/);
 assert.deepEqual(flags(runs.baseline['postgres-deck']),[[4,'practice-missing-check'],[8,'practice-missing-check']]);
 const python=runs.baseline['python-deck'];
 assert.equal(python.row.response.slides.length,18);
 assert.equal(python.row.response.slides.at(-1).type,'practice');
 assert.match(python.issue,/总结收尾/);
 assert.match(runs.review['python-map'].issue,/引文与原文不符/);
 const joined=runs.review['python-map'].row.response.outline[0].evidence;
 assert.match(joined,/IndexError.*KeyError/);
 assert.equal(runs.review['python-deck'].row.response.slides[5].bullets.length,6);
 assert.match(runs.review['python-deck'].issue,/要点长度/);
 const wrong=runs.review['postgres-deck'];
 assert.match(wrong.output.slides[9].bullets.at(-1),/出错前回滚/);
 assert.deepEqual(flags(wrong),[[10,'practice-missing-question'],[12,'identifier-evidence-mismatch']]);
});

test('total capacity is bounded before dispatch, including the 15-topic receipt that exceeded the live request limit',()=>{
 for(const [key,count] of [['python-map',25],['python-deck',21]]){
  const {row,structured}=runs.grounded[key];
  assert.equal(row.response.branches.reduce((sum,b)=>sum+1+b.children.length,1),count);
  assert.equal(check(structured,row.response),undefined);
  const topics=structured.responseFormat.json_schema.schema.properties.topics;
  assert.equal(topics.required.length,12);
  assert.equal(topics.additionalProperties,false);
 }
 const {input}=runs.grounded['postgres-deck'];
 assert.equal(input.outline.length,15);
 const format=studioDocumentResponse(documentsEnabled,9,input);
 assert.ok(Buffer.byteLength(encode(format))<28000);
 assert.match(encode(format.responseFormat),/#\/definitions\//);
 const large={...input,outline:undefined,kind:'思维导图',sources:input.sources.map(s=>({...s,text:Array(9).fill('段落示例。').join('\n')}))};
 const compiler=studioDocumentResponse(documentsEnabled,9,large);
 assert.equal(compiler.responseFormat.json_schema.schema.properties.topics.maxItems,15);
 assert.equal(check(compiler,{root:{ref:'D1.1',heading:'一',text:'问题'},topics:Array(16).fill({ref:'D1.1',parent:'root',heading:'二',page:{points:['D1.1.1']}})}),undefined);
});

test('the older global answer bank admitted cross-topic keys, ungrounded titles and mismatched opening citations',()=>{
 const old=runs.bounded['postgres-deck'].row.response.lessons;
 assert.deepEqual(Object.entries(old).filter(([,p])=>p.answer).map(([k,p])=>[k,p.answer]),
  [['K4','K7.2'],['K7','K10.3'],['K10','K13.1']]);
 assert.ok(flags(runs.scoped['postgres-deck']).some(([n])=>n===8));
 assert.ok(flags(runs.scoped['python-map']).some(([n])=>n===3));
 assert.deepEqual(flags(runs.verified['python-deck']),[[1,'identifier-evidence-mismatch']]);
 assert.deepEqual(runs.verified['postgres-deck'].output.slides[1].bullets,runs.verified['postgres-deck'].output.slides[2].bullets);
 const drift=runs.acceptance['python-map'];
 assert.match(drift.output.nodes[3].heading,/浅拷贝/);
 assert.match(drift.output.nodes[3].text,/pop/);
 assert.deepEqual(flags(drift).map(([n])=>n),[4,5,6]);
 assert.ok(flags(runs.acceptance['python-deck']).some(([n])=>n===5));
});

test('reference selection is opt-in and preserves the ordinary V2 protocol on unsupported inputs',()=>{
 const input=studioStep(documentCase('python','思维导图'),[]);
 assert.equal(studioDocumentResponse({},9,input),undefined);
 assert.equal(studioDocumentResponse(documentsEnabled,8,input),undefined);
 assert.equal(studioDocumentResponse(documentsEnabled,9,{...input,outlineVersion:1}),undefined);
 assert.equal(studioDocumentResponse(documentsEnabled,9,{...input,sources:input.sources.map(s=>({...s,text:'无标点'.repeat(100)}))}),undefined);
 assert.equal(studioDocumentResponse(documentsEnabled,9,{...input,outline:runs.acceptance['python-map'].output.outline}),undefined);
});

test('do not accept a cut-off introduction, quoted half-sentence for a heading, or a forward parent',()=>{
 const {structured,row}=runs.concise['python-map'];
 const mutate=fn=>{
  const sample=structuredClone(row.response);
  fn(sample);
  assert.equal(check(structured,sample),undefined);
 };
 mutate(sample=>{sample.root.text=runs.paired['postgres-map'].output.nodes[0].text});
 mutate(sample=>{sample.topics['D1.1'].heading=runs.titles['python-map'].output.nodes[1].heading});
 mutate(sample=>{sample.topics['D1.1'].parent='D2.1'});
 mutate(sample=>{sample.topics['D1.3'].page.points=['D1.2.1']});
 mutate(sample=>{delete sample.topics['D2.6']});
});

test('neither a missing conclusion nor cross-topic answers can escape by changing the references',()=>{
 const {structured,row,input}=runs.concise['postgres-deck'];
 const mutate=fn=>{
  const sample=structuredClone(row.response);
  fn(sample);
  assert.equal(check(structured,sample),undefined);
 };
 mutate(sample=>{delete sample.review});
 mutate(sample=>{sample.review[0].answer=sample.review[1].answer});
 mutate(sample=>{sample.review[0].answer='K99.1'});
 mutate(sample=>{sample.lessons.K7.answer='K13.1'});
 mutate(sample=>{sample.lessons.K7.question='这是答案。'});
 mutate(sample=>{sample.lessons.K7.question='哪些行？还有什么？'});
 mutate(sample=>{sample.lessons.K7.heading='替换标题'});
 mutate(sample=>{sample.lessons.K8.points=['K9.1']});
 mutate(sample=>{sample.lessons.K8.points=['K8.1','K8.1']});
 const receipt=JSON.parse(check(structured,row.response));
 for(const ids of [['K5','K16','K12'],['K5','K8'],['K8','K5','K12']]){
  receipt.slides.at(-1).bulletTopics=ids;
  assert.match(readOutlineResult(input,encode(receipt)).issue,/逐条关联/);
 }
});

test('each opening bullet is checked against its own lesson, including different numerical units',()=>{
 const outline=[{id:'K1',evidence:'课程共 64 学时。'},{id:'K2',evidence:'实践共 32 学时。'}];
 const slides=[{topic:'K1',type:'objective',heading:'课程安排',bulletTopics:['K1','K2'],bullets:['课程共 64 学时','实践共 32 学时']},
  {topic:'K1',type:'concept'},{topic:'K2',type:'concept'},{topic:'K1',type:'summary'}];
 assert.equal(overviewIssue(slides,outline),null);
 slides[0].bullets[1]='实践共 32 学分';
 assert.match(overviewIssue(slides,outline),/单位/);
 slides[0].bullets[1]='实践共 64 学时';
 assert.match(overviewIssue(slides,outline),/数值/);
 slides.splice(2,1);
 assert.match(overviewIssue(slides,outline),/关联正文/);
});

test('the final map, reused deck and independently generated deck cite each lesson and pair questions with real answers',()=>{
 const samples=[...Object.values(runs.concise),runs.solo['python-standalone']];
 assert.equal(samples.length,5);
 for(const sample of samples){
  const {input,row,output}=sample;
  assert.deepEqual(flags(sample),[]);
  const passages=input.sources.flatMap(s=>s.text.split('\n'));
  const {outline,slides}=output;
  assert.equal(outline.length,13);
  assert.deepEqual(outline.slice(1).map(t=>t.evidence),passages);
  assert.ok(outline.slice(1).some(t=>t.parent!=='K1'));
  assert.ok(outline.every(t=>t.heading.length<=24));
  if(!slides)continue;
  if(row.reused)assert.deepEqual(outline,runs.concise[row.id.replace('deck','map')].output.outline);
  assert.equal(slides.length,15);
  assert.equal(slides[0].type,'objective');
  assert.equal(slides.at(-1).type,'summary');
  assert.deepEqual(slides[0].bulletTopics,slides.at(-1).bulletTopics);
  assert.deepEqual(slides[0].bullets,row.response.review.map(p=>p.question));
  assert.deepEqual(slides.slice(1,-1).map(p=>p.topic),outline.map(t=>t.id));
  assert.equal(slides[1].bullets[0],outline[0].text);
  assert.ok(slides.some(s=>s.type==='example'));
  for(const s of slides.slice(2,-1)){
   const t=outline.find(t=>t.id===s.topic);
   assert.equal(s.heading,t.heading);
   const lines=s.type==='practice'?[s.bullets[1].replace(/^答案：/u,'')]:s.bullets;
   assert.ok(lines.every(line=>t.evidence.includes(line)));
  }
  for(const [i,text] of slides.at(-1).bullets.entries()){
   assert.ok(outline.find(t=>t.id===slides.at(-1).bulletTopics[i]).evidence.includes(text));
  }
 }
});

test('the worked examples retain both inputs and outcomes, and transaction control is separate from aggregation',()=>{
 const {outline,slides}=runs.concise['postgres-deck'].output;
 assert.equal(outline[11].parent,'K1');
 assert.equal(outline[12].parent,outline[11].id);
 assert.match(outline[12].text,/SAVEPOINT.*ROLLBACK TO/);
 const lesson=id=>slides.find(s=>!s.bulletTopics&&s.topic===id).bullets.join('');
 assert.match(lesson('K6'),/3 条.*1 行.*4 行/);
 assert.match(lesson('K7'),/WHERE.*已确认.*排除/);
 assert.match(lesson('K8'),/6 行.*2 行.*COUNT\(分数\).*4.*COUNT\(\*\).*6/);
 assert.match(lesson('K9'),/60 分.*80 分.*70 分/);
 assert.match(lesson('K12'),/COMMIT.*尚未提交.*ROLLBACK/);
 const python=runs.concise['python-deck'].output.slides.slice(1,-1);
 assert.match(python[3].heading,/pop/);
 assert.match(python[4].heading,/copy/);
 assert.match(python[5].heading,/sort.*sorted/);
 assert.match(python[5].bullets.join(''),/list\.sort.*None.*新列表.*sorted/);
 assert.match(python[8].bullets.join(''),/KeyError.*不增加条目.*get/);
 assert.match(python[9].bullets.join(''),/setdefault.*不覆盖.*插入.*返回/);
});
