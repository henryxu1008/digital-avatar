// One explicitly armed trial. No automatic restart, including on lost replies.
// The independent transport guard advances only after a verified model reply.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {appendFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {readDocumentStep,studioStep} from '../shared/studio-batch.mjs';
import {lessonMap} from '../shared/studio-lesson.mjs';
import {lessonClaimIssues} from '../shared/studio-lesson-quality.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {checkStudioRecord} from '../src/studio-record.ts';
import {auditPublication} from '../src/studio-evidence-audit.ts';
import {lessonsMarkdown} from '../src/remote-teaching/lessons-markdown.ts';
import {documentFetcher} from './studio-documents-live.mjs';
import {hash} from './studio-document-replay.mjs';
import {lessonOptions} from './studio-lesson-live.mjs';
import {lessonMetrics} from './studio-lesson-replay.mjs';
import {layeredTexts} from './studio-layered-cases.mjs';
import {lessonClassroom} from './studio-lesson-http.mjs';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {config} from './studio-revision-cases.mjs';
import capture from './fixtures/studio-lesson.json' with {type:'json'};

async function run(t,{directory,readKey}){
 const {book}=reviewedMaterials(),prior=[],events=[];
 if(directory)mkdirSync(directory,{mode:0o700});
 else console.log('Offline preflight, simulated provider and wallet');
 function log(row){
  events.push(row);
  if(directory)appendFileSync(join(directory,'events.jsonl'),JSON.stringify({utc:new Date().toISOString(),...row})+'\n',{flush:true,mode:0o600});
 }
 function save(name,value){
  if(directory)writeFileSync(join(directory,name),typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
 }
 let pending,script;
 const transport=directory?fetch:async()=>Response.json({model:config.model,service_tier:'default',
  usage:{prompt_tokens:200,completion_tokens:40,total_tokens:240},
  choices:[{finish_reason:'stop',message:{content:script[prior.length]}}]});
 const send=documentFetcher({current:()=>pending,book,log,readKey:directory?readKey:randomUUID,transport});
 async function fetcher(...args){
  const res=await send(...args),reply=events.at(-1);
  if(!pending.answered||reply.model!==config.model||!['length','stop'].includes(reply.finish))return res;
  const part=readDocumentStep(studioStep(plan,prior),reply.text);
  log({stage:'assessment',id:pending.id,issue:part.issue});
  if(part.issue){
   if(!pending.feedback)pending={id:pending.id+'-repair',plan,prior,feedback:part.issue};
  }else{
   prior.push(part.text);
   pending=prior.length<plan.count?{id:'step-'+(prior.length+1),plan,prior}:undefined;
  }
  return res;
 }
 const {plan,source,sample,f}=await lessonClassroom(t,book,fetcher,'分层讲解');
 assert.equal(plan.count,14);
 if(!directory)script=layeredTexts(plan,capture.response);
 pending={id:'step-1',plan,prior};
 const balance=async()=>Number(await f.redis(['GET','wallet:units:S001']));
 const before=await balance(),started=Date.now(),view=await f.run(plan);
 const restored=await checkStudioRecord(await f.request(plan,'restore'),plan.id,plan.courseId);
 const units=before-await balance(),[report]=await f.report(true);
 const replies=events.filter(e=>e.stage==='response');
 const archive={stage:'archive',model:config.model,simulated:!directory,elapsedMs:Date.now()-started,
  state:view.state,error:view.error,count:plan.count,confirmed:view.steps.length,units,
  receiptHashes:restored.steps.map(({digest,model,inputTokens,outputTokens,points,text})=>
   hash(JSON.stringify([digest,model,inputTokens,outputTokens,points,text]))),
  calls:report?.attempts,repairs:report?.repairs,rejected:report?.rejected,
  inputTokens:report?.input_tokens,outputTokens:report?.output_tokens,estimatedUSD:report?.estimated_usd};
 log(archive);
 console.log(JSON.stringify({...archive,receiptHashes:undefined}));
 assert.equal(restored.state,view.state);
 assert.deepEqual(restored.steps,view.steps);
 assert.equal(report?.attempts,replies.length);
 assert.equal(report?.confirmed_items,view.steps.length);
 assert.equal(units,view.steps.reduce((n,s)=>n+Math.round(s.points*10000),0));
 if(replies.every(r=>Number.isSafeInteger(r.nanoUSD)))
  assert.equal(report.estimated_usd,(replies.reduce((n,r)=>n+r.nanoUSD,0)/1e9).toFixed(9));
 assert.equal(view.state,'completed',view.error);
 assert.deepEqual(view.steps.map(s=>s.text),prior);
 const {output}=restored.artifact,quotes=auditPublication(sample,output);
 assert.equal(quotes.length,plan.sources.length);
 assert.ok(quotes.every(q=>q.matched));
 assert.deepEqual(lessonClaimIssues(output),[]);
 const deck={...output,coverage:{...output.coverage,courseIndex:sample.courseIndex}};
 const accepted=[{id:'teaching-map',output:lessonMap(deck)},{id:'teaching-deck',output:deck}];
 const metrics={...archive,matched:quotes.length,teaching:lessonMetrics(output),slides:deck.slides.length,
  nodes:accepted[0].output.nodes.length,review:quotes.filter(q=>q.flags.length).map(({source,flags})=>({source,flags})),
  findings:accepted.map(r=>({id:r.id,issues:screenStudioDocument(r.output)}))};
 console.log(JSON.stringify({...metrics,receiptHashes:undefined}));
 save('report.json',metrics);
 save('accepted.json',accepted);
 save('lesson.md',lessonsMarkdown(output,quotes,source.model.revision,sample.coverage.course.part,config.model,plan.goal));
}

const options=lessonOptions(process.argv.slice(2),process.env.REVIEW_OPENAI_ENV),hooks=[];
try{await run({after:fn=>hooks.push(fn)},options)}
finally{for(const cleanup of hooks)await cleanup()}
