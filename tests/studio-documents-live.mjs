// Explicit opt-in only. All other Studio tests replay local evidence.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {appendFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {reviewFixture} from './studio-review-fixture.mjs';
import {documentCourses,documentCase} from './studio-document-cases.mjs';
import {documentOutput,studioRequest} from '../shared/studio-batch.mjs';
import {studioOutputTokens} from '../shared/studio-format.mjs';
import {outlinePrompt} from '../shared/studio-outline.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';

import {parseEnv} from 'node:util';
import {estimateFromUsage} from './studio-usage-fixture.mjs';

const model='gpt-5.4-mini-2026-03-17';
const endpoint='https://api.openai.com/v1/chat/completions';
const hash=text=>createHash('sha256').update(text).digest('hex');

// A new pending item is the only way to arm one outbound request. Select
// the provider transport and credential reader together for offline checks.
export function documentFetcher({current,book,log,readKey,transport=fetch}){
 return async(url,{method,body,headers,signal})=>{
  const pending=current();
  assert.ok(pending&&!pending.sent,'Unexpected duplicate or continuation');
  assert.equal(url,endpoint);
  assert.equal(method,'POST');
  const data=JSON.parse(body),{id,plan}=pending;
  const input=studioRequest(plan,pending.prior??[]).input;
  const payload=JSON.parse(input);
  const expected=book.sampling?.legacy?{system:outlinePrompt(payload),input}:
   studioDocumentResponse({STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'},9,payload,{feedback:pending.feedback});
  const limit=payload.layer?(payload.layer.index===plan.count-1?2048:1200):studioOutputTokens(plan.kind);
  if(payload.layer){
   assert.ok(expected?.responseFormat?.json_schema?.name?.startsWith('studio_layered_'));
   assert.doesNotMatch(body,/内部复核|教师甲|教师乙|T001|T002|S001|fileDigest|studio-review:/u);
  }
  assert.ok(expected,'Review requires structured output');
  // Reject additional parameters (including n) before any credential read.
  assert.deepEqual(data,{model,stream:false,service_tier:'default',max_completion_tokens:limit,
   messages:[{role:'system',content:expected.system},{role:'user',content:expected.input}],
   ...(expected.responseFormat?{response_format:expected.responseFormat}:{})},'Unexpected provider request');
  if(Buffer.byteLength(body)>(book.sampling||payload.layer?49152:28778)||data.max_completion_tokens>6144){
   log({stage:'preflight-limit',id,bytes:Buffer.byteLength(body),maxTokens:data.max_completion_tokens});
   throw Error('Request exceeds live review budget');
  }
  const credential=readKey();
  if(!credential?.trim())throw Error('Missing live model configuration');
  pending.sent=true;
  log({stage:'dispatch',id,model,inputHash:hash(input),systemHash:hash(data.messages[0].content),
   schema:data.response_format?.json_schema?.name,promptHash:hash(body)});
  console.log('Dispatch',id);
  let res;
  try{
   res=await transport(endpoint,{method,body,signal,redirect:'error',headers:{
    'Content-Type':'application/json',Authorization:'Bearer '+credential.trim(),
    'X-Client-Request-Id':headers['X-Client-Request-Id']
   }});
  }catch{
   log({stage:'transport-error',id,usage:'unknown'});
   throw Error('Supplier transport interrupted');
  }
  const result=await res.clone().json().catch(()=>null);
  const choice=result?.choices?.[0],content=choice?.message?.content;
  // Keep refusal diagnostics distinct from empty completions without
  // recording the provider's refusal text or raw error message.
  const responseKind=!res.ok||result?.error?'provider-error':!result?'invalid-response':
   choice?.message?.refusal?'refusal':choice?.finish_reason==='content_filter'?'filtered':
   typeof content==='string'&&content.trim()?'content':'empty';
  pending.answered=responseKind==='content';
  let nanoUSD;
  if(res.ok)try{nanoUSD=estimateFromUsage(result).estimatedNanoUSD}catch{/* retain original usage even when the tier is not priced */}
  log({stage:'response',id,status:res.status,code:result?.error?.code,model:result?.model,usage:result?.usage,
   finish:choice?.finish_reason,nanoUSD,responseKind,hasUsage:!!result?.usage,
   ...(pending.answered?{text:content}:{})});
  console.log('Response',id,res.status,result?.usage?.total_tokens,choice?.finish_reason);
  return res;
 };
}

export async function runDocumentStep(f,pending,log,reused=false){
 const {id,plan}=pending;
 const balance=async()=>Number(await f.redis(['GET','wallet:units:S001']));
 const before=await balance(),view=await f.run(plan);
 const restored=await f.request(plan,'restore'),after=await balance();
 const report=(await f.report(true)).find(row=>row.kind===plan.kind);
 log({stage:'archive',id,state:view.state,error:view.error,reused,units:before-after,
  attempts:report?.attempts,confirmed:report?.confirmed_items,estimatedUSD:report?.estimated_usd});
 console.log('Archive',id,view.state,view.error??'',before-after);
 if(!pending.answered)throw Error('No usable supplier response for '+id+'. Check the evidence before any further dispatch.');
 if(view.state==='completed'){
  assert.equal(view.steps.length,1);
  const output=documentOutput(plan,view.steps[0].text);
  assert.ok(output);
  assert.deepEqual(restored.artifact.output,output);
  assert.equal(before-after,Math.round(view.steps[0].points*10000));
  assert.equal(report.confirmed_items,1);
  return output;
 }else{
  assert.equal(before,after);
  assert.equal(restored.artifact,undefined);
 }
}

export async function runDocuments(destination,courses,readKey,standalone=false,books=documentCourses){
 assert.ok(courses.length&&courses.length===new Set(courses).size&&courses.every(k=>Object.hasOwn(books,k)));
 const dir=resolve(destination);
 mkdirSync(dir); // Never overwrite or automatically retry an existing paid run.
 const accepted=[];
 const log=row=>appendFileSync(join(dir,'events.jsonl'),JSON.stringify({utc:new Date().toISOString(),...row})+'\n',{flush:true,mode:0o600});
 for(const course of courses){
  const book=books[course],legacy=!!book.sampling?.legacy;
  const hooks=[];
  let pending;
  const fetcher=documentFetcher({current:()=>pending,book,log,readKey});
  try{
   // Only a placeholder enters the test gateway, database and Redis.
   const f=await reviewFixture({after:fn=>hooks.push(fn)},{...book,sources:[...Map.groupBy(book.sources,s=>s.material)].map(([material,rows])=>({material,text:rows.map(s=>s.text).join('\n')})),
    documentSchema:!legacy,credential:randomUUID(),fetcher});
   let outline,semantic;
   for(const [suffix,kind] of (standalone?[['standalone','课件PPT']]:[['map','思维导图'],['deck','课件PPT']])){
    const id=course+'-'+suffix;
    const plan=f.plan(documentCase(course,kind,outline,book));
    if(semantic)plan.document.semantic=semantic;
    if(book.sampling)writeFileSync(join(dir,id+'-sample.json'),JSON.stringify({sources:plan.sources,coverage:plan.document.coverage},null,2));
    pending={id,plan};
    const output=await runDocumentStep(f,pending,log,!!outline);
    if(output){
     accepted.push({id,output});
     writeFileSync(join(dir,'accepted.json'),JSON.stringify(accepted,null,2)+'\n');
     outline=output.outline;
     semantic=output.semantic;
    }
    pending=undefined;
   }
  }finally{for(const cleanup of hooks)await cleanup()}
 }
 return accepted;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [flag,directory,...courses]=process.argv.slice(2);
 if(flag!=='--live-openai'||!directory||!courses.length)throw Error('Expected --live-openai <new directory> <postgres|python> ...');
 const standalone=courses[0]==='--standalone';
 if(standalone)courses.shift();
 const file=process.env.REVIEW_OPENAI_ENV;
 if(!file)throw Error('Set REVIEW_OPENAI_ENV to the dedicated review configuration file');
 const results=await runDocuments(directory,courses,()=>parseEnv(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).OPENAI_API_KEY,standalone);
 if(results.length!==courses.length*(standalone?1:2))process.exitCode=1;
}
