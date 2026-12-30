import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {lessonCase} from './studio-lesson-cases.mjs';
import {lessonEvidence} from './studio-lesson-evidence.mjs';
import {config} from './studio-revision-cases.mjs';
import {courseUsageUnits,documentOutput,studioDigestInput,studioPlanInput,studioRequest} from '../shared/studio-batch.mjs';
import {checkStudioRecord,studioHash} from '../src/studio-record.ts';
import {plain} from '../shared/studio-passages.mjs';
import {lessonMap} from '../shared/studio-lesson.mjs';
import {lessonClaimIssues} from '../shared/studio-lesson-quality.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {slideCitationIndices} from '../src/studio-outline.ts';
import {auditPublication} from '../src/studio-evidence-audit.ts';
import {replayPublished} from './studio-published-replay.mjs';
import prior from './fixtures/studio-published-course.json' with {type:'json'};

const archive=fileURLToPath(new URL('./fixtures/studio-lesson.json',import.meta.url));

// Only the original browser fixture uses synthetic receipt fields. A live
// archive needs its dispatch, supplier response and settlement together.
export async function lessonFixture(file=archive,version=1){
 file=file instanceof URL?fileURLToPath(file):resolve(file);
 const logOnly=file.endsWith('.jsonl');
 const capture=logOnly?undefined:JSON.parse(readFileSync(file,'utf8'));
 const promptVersion=capture?.promptVersion??version;
 const data=lessonCase(promptVersion),{plan,source,decode,requestHash}=data;
 if(capture)assert.equal(capture.requestHash,requestHash,'The prompt or the paired materials changed');
 let evidence,model='Codex (independent session)',provenance=capture?.source,response=capture?.response;
 if(file!==archive){
  const events=readFileSync(logOnly?file:join(dirname(file),'events.jsonl'),'utf8').trim().split(/\r?\n/u).map(s=>JSON.parse(s));
  evidence=lessonEvidence(events,plan,decode);
  model=evidence.model;
  provenance='OpenAI '+model+' via Studio on the published D2L and scikit-learn excerpts.';
  if(capture){
   assert.equal(capture.model,model);
   assert.equal(capture.finish,evidence.finish);
   if(capture.evidence)assert.deepEqual(capture.evidence,evidence);
  }
  // A later validator might now accept the response. Never give an
  // originally rejected lesson a successful receipt or downloadable deck.
  if(evidence.gateway.state==='failed'){
   assert.ok(logOnly,'An unconfirmed generation cannot have a completed lesson file');
   return {...data,model,provenance,evidence,promptVersion};
  }
  response=JSON.parse(events[1].text);
  if(capture)assert.deepEqual(capture.response,response);
 }
 const inputTokens=evidence?.usage.prompt_tokens??200,outputTokens=evidence?.usage.completion_tokens??100;
 const points=evidence?.testWallet.points??courseUsageUnits(config,inputTokens,outputTokens)/10000;
 const {id}=plan,text=decode.normalize(JSON.stringify(response)),output=documentOutput(plan,text);
 assert.ok(output?.teaching,'The recording did not pass the current lesson checks');
 const step={text,model,digest:await studioHash(studioDigestInput(studioRequest(plan,[]))),
  inputRate:config.inputRate,outputRate:config.outputRate,inputTokens,outputTokens,points};
 const record=await checkStudioRecord({id,plan,digest:await studioHash(studioPlanInput(plan)),state:'completed',attempt:1,
  steps:[step],events:[],artifact:{id,output}},id,source.courseId);
 return {...data,record,output,model,provenance,evidence,promptVersion};
}

const compact=text=>plain(text).normalize('NFKC').replace(/\s/gu,'');
export function lessonMetrics(output){
 const parents=new Set(output.outline.map(t=>t.parent));
 const lessons=output.outline.filter(t=>!parents.has(t.id));
 const pairs=(output.teaching?.comparisons??[]).map(c=>{
  const at=output.slides.findIndex(s=>s.topic===c.topic);
  const refs=slideCitationIndices(output,at).map(i=>output.cards[i].source);
  assert.equal(new Set(refs).size,2);
  return c.axis;
 });
 return {chapters:lessons.length,verbatim:lessons.filter(t=>compact(t.evidence).includes(compact(t.text))).length,
  comparisons:pairs,derivations:output.teaching?.lessons.filter(r=>r.derivation).length??0,
  questions:output.slides[0].bullets.filter(t=>/[?？]$/u.test(t)&&!t.includes('____')).length};
}

async function runReplay(){
 const [, ,dest,file,version,mode]=process.argv;
 assert.ok(dest,'Pass a new output directory, optionally followed by lesson.json or events.jsonl and its prompt version');
 const {lessonsMarkdown}=await import('../src/remote-teaching/lessons-markdown.ts');
 const fixture=await lessonFixture(file,version===undefined?1:Number(version));
 const {source,sample,plan,decode,model,requestHash,provenance,evidence,promptVersion}=fixture;
 let {output}=fixture;
 const context={provenance,requestHash,promptVersion,evidence:evidence??{simulatedReceipt:true}};
 const qualityOnly=mode==='--quality-only';
 if(qualityOnly){
  assert.ok(file.endsWith('.jsonl')&&evidence?.gateway.state==='failed'&&!fixture.record);
  const events=readFileSync(file,'utf8').trim().split(/\r?\n/u).map(s=>JSON.parse(s));
  assert.deepEqual(lessonEvidence(events,plan,decode),evidence);
  output=documentOutput(plan,decode.normalize(events[1].text));
  assert.ok(output?.teaching,'The original response still fails the current projection checks');
  context.qualityOnly=true;
 }else if(evidence?.gateway.state==='failed'){
  mkdirSync(dest);
  writeFileSync(join(dest,'report.json'),JSON.stringify(context,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(context,null,2));
  return;
 }
 const {results}=replayPublished(prior);
 const quotes=auditPublication(sample,output);
 assert.equal(quotes.length,sample.sources.length);
 assert.ok(quotes.every(q=>q.matched));
 const coverage={...output.coverage,courseIndex:sample.courseIndex};
 const accepted=[{id:'teaching-map',output:lessonMap({...output,coverage})},{id:'teaching-deck',output:{...output,coverage}}];
 const findings=accepted.map(r=>({id:r.id,issues:screenStudioDocument(r.output)}));
 const claimIssues=lessonClaimIssues(output);
 const report={...context,claimIssues,baselineModel:prior.cases.at(-1).model,
  baseline:lessonMetrics(results.at(-1).output),teaching:lessonMetrics(output),matched:quotes.length,
  review:quotes.filter(q=>q.flags.length).map(({source,flags})=>({source,flags})),findings};
 const files={'report.json':report};
 if(!claimIssues.length){
  files[qualityOnly?'preview.json':'accepted.json']=accepted;
  const note=qualityOnly?'本次线上任务原为拒收。以下为修复校验后使用原始响应生成的离线预览，未重新结算。\n\n':'';
  files['lesson.md']=note+lessonsMarkdown(output,quotes,source.model.revision,sample.coverage.course.part,model,plan.goal);
 }
 mkdirSync(dest);
 for(const [name,body] of Object.entries(files))
  writeFileSync(join(dest,name),typeof body==='string'?body:JSON.stringify(body,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(report,null,2));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await runReplay();
