import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {courseUsageUnits,studioStep,documentOutput} from '../shared/studio-batch.mjs';
import {studioOutputTokens} from '../shared/studio-format.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {courseSuggestions,courseMarkdown} from '../src/studio-course-markdown.ts';
import {reviewCoursePair} from '../src/studio-relation-review.ts';
import {documentCase} from './studio-document-cases.mjs';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import {reviewedMaterials,checkReviewedOutput} from './studio-reviewed-materials.mjs';
import {estimateFromUsage} from './studio-usage-fixture.mjs';
import {replayChange,replayPublication} from './studio-published-materials.mjs';

const model='gpt-5.4-mini-2026-03-17';
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const archive=new URL('./fixtures/studio-published-course.json',import.meta.url);

// promptHash covers the exact serialized provider request. The first
// capture wrote the service tier after the schema. The metered gateway
// now selects it before setting the token limit. Never rewrite old hashes.
export const currentPromptVersion=2;
export function requestFor(book,previous,version=currentPromptVersion){
 assert.ok(version===1||version===currentPromptVersion,'Unknown published prompt version');
 const plan=documentCase('published',previous?'课件PPT':'思维导图',previous?.outline,book);
 if(previous?.semantic)plan.document.semantic=previous.semantic;
 const input=studioStep(plan,[]),decode=studioDocumentResponse(documentsEnabled,9,input);
 assert.ok(decode?.responseFormat,'Structured document generation must be available');
 const messages=[{role:'system',content:decode.system},{role:'user',content:decode.input}];
 const max=studioOutputTokens(plan.kind);
 const options={max_completion_tokens:max,response_format:decode.responseFormat};
 const body=JSON.stringify({model,messages,stream:false,...(version===1?
  {...options,service_tier:'default'}:{service_tier:'default',...options})});
 assert.doesNotMatch(body,/内部复核|教师甲|教师乙|T001|T002|Lasso 采用 L1 惩罚。|studio-review:/u);
 assert.ok(Buffer.byteLength(body)<=49152&&max<=6144);
 return {plan,decode,bytes:Buffer.byteLength(body),inputHash:hash(JSON.stringify(input)),
  schema:decode.responseFormat.json_schema.name,systemHash:hash(decode.system),promptHash:hash(body)};
}

export function checkSettlement(rows){
 assert.deepEqual(rows.map(r=>[r.id,r.reused]),[['published-map',false],['published-deck',true]]);
 let tokens=0,nanoUSD=0;
 for(const row of rows){
  const cost=estimateFromUsage({...row,service_tier:'default'});
  assert.equal(row.model,model);
  assert.equal(row.attempts,1);
  assert.equal(row.confirmed,1);
  assert.equal(row.nanoUSD,cost.estimatedNanoUSD);
  assert.equal(row.estimatedUSD,(row.nanoUSD/1e9).toFixed(9));
  assert.equal(row.units,courseUsageUnits({inputRate:'0.1',outputRate:'0.2'},cost.input,cost.output));
  tokens+=row.usage.total_tokens;nanoUSD+=row.nanoUSD;
 }
 return {tokens,nanoUSD};
}

// A reproducible negative control, independent of whether a particular
// generation proposed this mistaken equivalence. Do not edit its receipt.
export function checkCounterexample(index){
 const a=index.chapters[3],b=index.chapters[8];
 const right=Array.from(new Intl.Segmenter('en',{granularity:'sentence'}).segment(b.focus))[0].segment.trim();
 const wrong={from:4,to:9,term:a.section,other:b.section,left:a.focus,right,kind:'same',reason:'范围对照'};
 assert.match(right,/implemented in LogisticRegression/u);
 assert.equal(reviewCoursePair(index,wrong).status,'conflict');
 assert.deepEqual(courseSuggestions(index,[wrong]),courseSuggestions(index));
 // A fuller passage mentions the variant too, so the implementation-only
 // filter alone no longer suffices. The teacher's exclusion still applies.
 const broad={...wrong,right:b.focus};
 const without={...index,reviewed:{...index.reviewed,declined:[]}};
 assert.ok(courseSuggestions(without,[broad]).includes(broad));
 assert.ok(!courseSuggestions(index,[broad]).includes(broad));
}

export function checkLessons(results,sources){
 const [map,deck]=results.map(r=>r.output);
 const topics=new Map(map.outline.map(t=>[t.id,t]));
 for(const n of map.nodes)assert.equal(n.text,topics.get(n.topic).text);
 const compact=s=>s.replace(/\s+/gu,'');
 for(const s of deck.slides.slice(1,-1))assert.equal(compact(s.bullets.join('')),compact(topics.get(s.topic).text));
 const first=deck.slides[0],last=deck.slides.at(-1);
 assert.deepEqual(first.bulletTopics,last.bulletTopics);
 assert.equal(first.bullets.length,first.bulletTopics.length);
 assert.equal(first.bullets.length,last.bullets.length);
 for(const [i,question] of first.bullets.entries()){
  const answer=last.bullets[i],passage=topics.get(first.bulletTopics[i]).text;
  assert.equal(question.split('____').length,2);
  assert.ok(answer.trim());
  assert.equal(question.replace(/^填空：/u,'').replace('____',()=>answer),passage);
 }
 // Keep differences between a valid source citation and the details
 // supported by that particular sentence visible in the offline report.
 const gaps=[];
 for(const [id,heading,claim] of [
  [8,/L1/iu,/(?:\\ell_1|L1)/iu],
  [9,/分类/u,/classification/iu],
  [2,/K折/iu,/训练/u]
 ]){
  const topic=map.outline.find(t=>t.source==='D'+id&&t.parent&&t.parent!=='K1');
  if(heading.test(topic.heading)&&!claim.test(topic.evidence)){
   const source=sources.find(s=>s.id===topic.source);
   assert.match(source.text,claim);
   gaps.push(id);
  }
 }
 return gaps;
}

export function replayPublished(capture){
 const costs=checkSettlement(capture.cases);
 const version=Object.hasOwn(capture,'promptVersion')?capture.promptVersion:1;
 const materials=reviewedMaterials().book;
 const {book,sample:{courseIndex:index,sources}}=replayPublication(materials,capture.record);
 replayChange(materials,capture.record,capture.change);
 checkCounterexample(index);
 const results=[];
 let previous;
 for(const row of capture.cases){
  const req=requestFor(book,previous,version);
  for(const key of ['inputHash','systemHash','promptHash','schema'])assert.equal(req[key],row[key],row.id+' '+key);
  const output=documentOutput(req.plan,req.decode.normalize(JSON.stringify(row.response)));
  assert.ok(output);
  assert.equal(hash(JSON.stringify(output)),row.outputHash);
  assert.deepEqual(screenStudioDocument(output),[]);
  const leaves=output.outline.filter(t=>t.parent&&t.parent!=='K1');
  for(const s of req.plan.sources){
   const cited=leaves.filter(t=>t.source===s.id);
   assert.equal(cited.length,1);
   assert.ok(cited[0].evidence.trim()&&s.text.includes(cited[0].evidence));
  }
  const suggestions=courseSuggestions(index,output.semantic);
  assert.ok(!suggestions.some(p=>p.kind==='same'&&Math.min(p.from,p.to)===4&&Math.max(p.from,p.to)===9));
  assert.ok(!suggestions.some(p=>p.kind==='same'&&Math.min(p.from,p.to)===3&&Math.max(p.from,p.to)===7));
  if(previous)assert.deepEqual(output.semantic,previous.semantic);
  console.log(row.id,'citations',leaves.length,'semantic',output.semantic?.length??0,'visible',suggestions.length);
  results.push({id:row.id,output:{...output,coverage:{...output.coverage,courseIndex:index}}});
  previous=output;
 }
 checkReviewedOutput(results);
 const gaps=checkLessons(results,sources);
 console.log('Details supported elsewhere in the same chapter',gaps);
 console.log('Recorded usage',costs);
 const markdown=courseMarkdown(index,previous.semantic);
 assert.match(markdown,/教师已确认先修关系/);
 assert.match(markdown,/Tikhonov 正则化/);
 assert.doesNotMatch(markdown,/内部复核|教师甲|教师乙/u);
 return {results,markdown,gaps};
}

export function capturedRun(dir){
 const publication=read(join(dir,'publication.json')),accepted=read(join(dir,'accepted.json'));
 const events=readFileSync(join(dir,'events.jsonl'),'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
 assert.deepEqual(events.map(e=>e.stage),['dispatch','response','archive','dispatch','response','archive']);
 const cases=accepted.map(({id,output},i)=>{
  const [sent,received,settled]=events.slice(3*i,3*i+3);
  assert.ok([sent,received,settled].every(e=>e.id===id));
  assert.equal(received.status,200);
  assert.equal(received.finish,'stop');
  assert.equal(received.model,sent.model);
  assert.equal(settled.state,'completed');
  const {usage,nanoUSD}=received,{reused,attempts,confirmed,estimatedUSD,units}=settled;
  const {model,inputHash,systemHash,promptHash,schema}=sent;
  return {id,model,inputHash,systemHash,promptHash,schema,reused,attempts,confirmed,estimatedUSD,units,
   usage,nanoUSD,response:JSON.parse(received.text),outputHash:hash(JSON.stringify(output))};
 });
 return {...publication,cases};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [arg,source,...rest]=process.argv.slice(2);
 if(arg==='--archive'){
  assert.ok(source&&!rest.length,'Specify the unmodified live directory');
  const capture=capturedRun(source);
  replayPublished(capture);
  writeFileSync(archive,JSON.stringify(capture,null,2)+'\n',{flag:'wx'});
 }else{
  assert.ok(!source&&!arg?.startsWith('--'),'Expected [new directory]');
  const {results,markdown}=replayPublished(read(archive));
  if(arg){
   mkdirSync(arg);
   writeFileSync(join(arg,'accepted.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
   writeFileSync(join(arg,'outline.md'),markdown,{flag:'wx'});
  }
 }
}
