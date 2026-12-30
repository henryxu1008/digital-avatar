// One approved lesson, one queued provider request. Its map is a projection.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {appendFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseEnv} from 'node:util';
import {documentOutput,studioStep} from '../shared/studio-batch.mjs';
import {lessonMap} from '../shared/studio-lesson.mjs';
import {documentFetcher,runDocumentStep} from './studio-documents-live.mjs';
import {lessonCase} from './studio-lesson-cases.mjs';
import {lessonClassroom} from './studio-lesson-http.mjs';
import {reviewedMaterials} from './studio-reviewed-materials.mjs';
import {config} from './studio-revision-cases.mjs';
import {lessonEvidence} from './studio-lesson-evidence.mjs';

export function lessonOptions([flag,directory,...rest],file){
 if(flag==='--preflight'&&directory===undefined)return {};
 if(flag!=='--live-openai'||!directory||directory.startsWith('--')||rest.length||!file)
  throw Error('Expected --preflight or --live-openai <new directory> with REVIEW_OPENAI_ENV');
 return {directory,readKey:()=>parseEnv(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).OPENAI_API_KEY};
}

function simulatedProvider(){
 const capture=JSON.parse(readFileSync(new URL('./fixtures/studio-lesson.json',import.meta.url),'utf8'));
 assert.equal(capture.requestHash,lessonCase(capture.promptVersion??1).requestHash,'Verify the original sample prompt first.');
 const usage={prompt_tokens:200,completion_tokens:40,total_tokens:240};
 return {readKey:randomUUID,transport:async()=>Response.json({model:config.model,service_tier:'default',usage,
  choices:[{finish_reason:'stop',message:{content:JSON.stringify(capture.response)}}]})};
}

// A provider can stop at the token boundary immediately after a complete
// JSON value. Only accept it if the gateway settled and its projection
// matches the original single response without any continuation.
export function lessonCapture(events,plan,decode,output,requestHash,promptVersion=1){
 const evidence=lessonEvidence(events,plan,decode);
 const [,received,archive]=events;
 assert.ok(output,archive.error||'The lesson was rejected. Inspect the original provider response before any retry.');
 assert.equal(archive.state,'completed');
 const normalized=decode.normalize(received.text);
 assert.ok(normalized,'Incomplete or invalid lesson response');
 assert.deepEqual(documentOutput(plan,normalized),output);
 assert.deepEqual(lessonMap(output).outline,output.outline);
 const source='OpenAI '+received.model+' via Studio on the published D2L and scikit-learn excerpts.';
 return {source,model:received.model,finish:received.finish,requestHash,promptVersion,evidence,response:JSON.parse(received.text)};
}

async function runLesson(t,{directory,readKey}){
 const {book}=reviewedMaterials(),{requestHash,input,request,decode,promptVersion}=lessonCase();
 assert.doesNotMatch(JSON.stringify(request),/内部复核|教师甲|教师乙|T001|T002|S001|fileDigest|studio-review:/u);
 if(directory)mkdirSync(directory,{mode:0o700}); // Never reuse a potentially billed run.
 else console.log('Offline preflight of the current prompt with a simulated response from the original Codex fixture. No provider use or real charges.');
 const events=[];
 function log(row){
  events.push(row);
  if(directory)appendFileSync(join(directory,'events.jsonl'),JSON.stringify({utc:new Date().toISOString(),...row})+'\n',{flush:true,mode:0o600});
 }
 let pending;
 const provider=directory?{readKey}:simulatedProvider();
 const fetcher=documentFetcher({current:()=>pending,book,log,...provider});
 const {f,plan}=await lessonClassroom(t,book,fetcher);
 assert.deepEqual(studioStep(plan,[]),input,'The published lesson differs from the replay request');
 pending={id:'teaching-deck',plan};
 const output=await runDocumentStep(f,pending,log);
 const capture=lessonCapture(events,plan,decode,output,requestHash,promptVersion);
 if(directory){
  writeFileSync(join(directory,'lesson.json'),JSON.stringify(capture,null,2)+'\n',{flag:'wx',mode:0o600});
 }
 console.log('Lesson',requestHash,'chapters',output.teaching.lessons.length,
  'comparisons',output.teaching.comparisons.length,'slides',output.slides.length);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const options=lessonOptions(process.argv.slice(2),process.env.REVIEW_OPENAI_ENV),hooks=[];
 try{await runLesson({after:fn=>hooks.push(fn)},options)}
 finally{for(const cleanup of hooks)await cleanup()}
}
