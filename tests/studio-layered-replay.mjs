// Offline audit. Rebuild the current provider request from the approved
// textbook excerpts and the validated prefix. Never dispatch a model call.
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {courseUsageUnits,readDocumentStep,studioDigestInput,studioPlanInput,studioRequest} from '../shared/studio-batch.mjs';
import {lessonMap} from '../shared/studio-lesson.mjs';
import {lessonClaimIssues} from '../shared/studio-lesson-quality.mjs';
import {screenStudioDocument} from '../shared/studio-quality.mjs';
import {lessonsMarkdown} from '../src/remote-teaching/lessons-markdown.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {auditPublication} from '../src/studio-evidence-audit.ts';
import {checkStudioRecord} from '../src/studio-record.ts';
import {documentsEnabled,hash} from './studio-document-replay.mjs';
import {lessonCase} from './studio-lesson-cases.mjs';
import {lessonMetrics} from './studio-lesson-replay.mjs';
import {config,me} from './studio-revision-cases.mjs';
import {estimateFromUsage} from './studio-usage-fixture.mjs';
import archivedTrials from './fixtures/studio-layered-online.json' with {type:'json'};
import {teachingSnapshot} from './teaching-fixture.ts';

const {model,inputRate,outputRate}=config;
const usd=nano=>(nano/1e9).toFixed(9);
const read=(dir,file)=>readFileSync(join(dir,file),'utf8');
// Only these earlier trials have both a verified event stream and actual
// receipt hashes. Freeze the rejected answers too. A later validator must
// never turn an unpaid chapter into a confirmed one.
const historicalRuns=new Set(archivedTrials.map(run=>hash(JSON.stringify(run.events))));

// JSON field order is part of the wire hash. A repair keeps the input
// digest, but must hash the feedback for this particular failed step.
function verifyCall(events,id,request,feedback,historical){
 const [sent,reply,assessment]=events.splice(0,3);
 assert.deepEqual([sent?.stage,reply?.stage,assessment?.stage],['dispatch','response','assessment'],'Incomplete call at '+id);
 const input=JSON.parse(request.input);
 const decode=studioDocumentResponse(documentsEnabled,config.modelId,input,{feedback});
 const messages=[{role:'system',content:decode.system},{role:'user',content:decode.input}];
 const limit=input.layer.index===input.sources.length+1?2048:1200;
 const body=JSON.stringify({model,messages,stream:false,service_tier:'default',
  max_completion_tokens:limit,response_format:decode.responseFormat});
 assert.deepEqual([sent.id,sent.model,sent.inputHash,sent.schema],[id,model,hash(request.input),decode.responseFormat.json_schema.name]);
 if(!historical)assert.deepEqual([sent.systemHash,sent.promptHash],[hash(decode.system),hash(body)],
  'Request does not match the current prompt at '+id);
 assert.deepEqual([reply.id,reply.model,reply.status,reply.responseKind,reply.hasUsage,reply.code],[id,model,200,'content',true,undefined]);
 assert.ok(['stop','length'].includes(reply.finish)&&typeof reply.text==='string'&&reply.text.trim(),'Unresolved response at '+id);
 const usage=estimateFromUsage({model,usage:reply.usage,service_tier:'default'});
 assert.ok(usage.output<=limit);
 assert.equal(reply.nanoUSD,usage.estimatedNanoUSD,'Unverified supplier estimate at '+id);
 const part=historical&&assessment.issue?{issue:assessment.issue}:readDocumentStep(input,reply.text);
 assert.deepEqual(assessment,{stage:'assessment',id,issue:part.issue},'Unexpected assessment at '+id);
 return {part,usage};
}

function receiptHash({digest,model,inputTokens,outputTokens,points,text}){
 return hash(JSON.stringify([digest,model,inputTokens,outputTokens,points,text]));
}

export async function replayLayeredEvents(plan,rows,historical=false){
 const events=rows.map(({utc,...row})=>row);
 if(historical)assert.ok(historicalRuns.has(hash(JSON.stringify(events))),'Unrecognized historical evidence');
 const archive=events.pop();
 assert.ok(archive?.stage==='archive'&&['completed','failed'].includes(archive.state),'Unresolved settlement');
 assert.ok(Number.isSafeInteger(archive.elapsedMs)&&archive.elapsedMs>=0);
 const {id,count}=plan,steps=[],prior=[],outcomes=[];
 let input=0,output=0,nanoUSD=0,units=0,repairs=0,rejected=0,artifact,error;
 for(let i=1;i<=count;i++){
  const request=studioRequest(plan,prior),step='step-'+i;
  let inputTokens=0,outputTokens=0;
  function attempt(feedback){
   const call=verifyCall(events,step+(feedback?'-repair':''),request,feedback,historical);
   const {part,usage}=call;
   input+=usage.input;output+=usage.output;nanoUSD+=usage.estimatedNanoUSD;
   inputTokens+=usage.input;outputTokens+=usage.output;
   if(part.issue)rejected++;
   return part;
  }
  const first=attempt();
  const final=first.issue?attempt(first.issue):first;
  if(first.issue)repairs++;
  outcomes.push({step:i,firstIssue:first.issue,finalIssue:final.issue});
  if(final.issue){
   error='本步骤修复后仍未通过检查，'+final.issue+'。本步骤不扣平台积分。';
   break;
  }
  // A successful repair pays for both attempts in one receipt. A failed
  // pair remains in the supplier total but adds no wallet units.
  const paid=courseUsageUnits(config,inputTokens,outputTokens);
  units+=paid;
  const {text}=final;
  steps.push({digest:hash(studioDigestInput(request)),model,inputTokens,outputTokens,points:paid/10000,inputRate,outputRate,text});
  prior.push(text);
  if(final.output)artifact={id,output:{...final.output,coverage:plan.document.coverage}};
 }
 assert.equal(events.length,0,'Unaccounted provider calls after the terminal response');
 const state=error?'failed':'completed';
 assert.deepEqual(archive,{stage:'archive',model,simulated:false,elapsedMs:archive.elapsedMs,state,...(error?{error}:{}),
  count,confirmed:steps.length,units,calls:outcomes.length+repairs,repairs,rejected,
  inputTokens:String(input),outputTokens:String(output),estimatedUSD:usd(nanoUSD),receiptHashes:steps.map(receiptHash)},
  'The archive differs from the validated receipts, usage or wallet');
 const record=await checkStudioRecord({id,plan,digest:hash(studioPlanInput(plan)),state,attempt:1,steps,events:[],artifact},id,plan.courseId);
 return {archive,record,outcomes,nanoUSD};
}

function verifyFiles(dir,{source,sample},{archive,record}){
 if(record.state==='failed'){
  for(const file of ['report.json','accepted.json','lesson.md'])
   assert.ok(!existsSync(join(dir,file)),'A rejected course cannot have '+file);
  return;
 }
 const {output}=record.artifact,quotes=auditPublication(sample,output);
 assert.equal(quotes.length,record.plan.sources.length);
 assert.ok(quotes.every(q=>q.matched));
 assert.deepEqual(lessonClaimIssues(output),[]);
 const deck={...output,coverage:{...output.coverage,courseIndex:sample.courseIndex}};
 const accepted=[{id:'teaching-map',output:lessonMap(deck)},{id:'teaching-deck',output:deck}];
 const metrics={...archive,matched:quotes.length,teaching:lessonMetrics(output),slides:deck.slides.length,
  nodes:accepted[0].output.nodes.length,review:quotes.filter(q=>q.flags.length).map(({source,flags})=>({source,flags})),
  findings:accepted.map(r=>({id:r.id,issues:screenStudioDocument(r.output)}))};
 for(const [file,expected] of [['report.json',metrics],['accepted.json',accepted]])
  assert.ok(isDeepStrictEqual(JSON.parse(read(dir,file)),JSON.parse(JSON.stringify(expected))),file+' differs from the replay');
 const notes=lessonsMarkdown(output,quotes,source.model.revision,sample.coverage.course.part,model,record.plan.goal);
 assert.equal(hash(read(dir,'lesson.md')),hash(notes),'The lesson handout differs from the replay');
}

function counts(rows){
 const firstPass=rows.filter(s=>!s.firstIssue).length,passed=rows.filter(s=>!s.finalIssue).length;
 return {attempted:rows.length,firstPass,repairs:rows.length-firstPass,repaired:passed-firstPass,passed};
}

export async function replayLayeredCourses(directories,historical=false){
 assert.ok(directories.length,'Expected one or more live run directories');
 const lesson=lessonCase(),seen=new Set(),runs=[];
 const student={...me,school:teachingSnapshot().iss};
 const plan=publicationPlan(student,lesson.source,lesson.sample,'分层讲解',config,undefined,lesson.plan.goal);
 let completed=0,nanoUSD=0,units=0,inputTokens=0,outputTokens=0;
 const all=[];
 for(const dir of directories){
  const rows=read(dir,'events.jsonl').trim().split(/\r?\n/u).map(line=>JSON.parse(line));
  const key=hash(JSON.stringify(rows));
  assert.ok(!seen.has(key),'Repeated live run');
  seen.add(key);
  const audit=await replayLayeredEvents(plan,rows,historical);
  verifyFiles(dir,lesson,audit);
  const {archive,outcomes}=audit;
  if(archive.state==='completed')completed++;
  nanoUSD+=audit.nanoUSD;units+=archive.units;
  inputTokens+=Number(archive.inputTokens);outputTokens+=Number(archive.outputTokens);
  all.push(...outcomes);
  runs.push({run:basename(dir),state:archive.state,calls:archive.calls,...counts(outcomes),
   units:archive.units,estimatedUSD:archive.estimatedUSD,issues:outcomes.filter(s=>s.firstIssue)});
 }
 const steps=Array.from({length:plan.count},(_,i)=>({step:i+1,...counts(all.filter(s=>s.step===i+1))}));
 return {model,historical,courses:runs.length,completed,completionRate:completed/runs.length,plannedSteps:runs.length*plan.count,
  ...counts(all),calls:runs.reduce((n,r)=>n+r.calls,0),inputTokens,outputTokens,estimatedUSD:usd(nanoUSD),
  units,points:units/10000,runs,steps};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const historical=process.argv[2]==='--historical';
 console.log(JSON.stringify(await replayLayeredCourses(process.argv.slice(historical?3:2),historical),null,2));
}
