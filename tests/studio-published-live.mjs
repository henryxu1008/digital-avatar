import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {reviewedMaterials,checkReviewedOutput} from './studio-reviewed-materials.mjs';
import {publishedClassroom} from './studio-published-http.mjs';
import {capturedRun,checkCounterexample,currentPromptVersion,replayPublished,requestFor} from './studio-published-replay.mjs';

const [flag,directory,...rest]=process.argv.slice(2);
const live=flag==='--live-openai';
assert.ok(!rest.length&&(live?directory&&process.env.REVIEW_OPENAI_ENV:flag==='--preflight'&&!directory),
 'Expected --preflight or --live-openai <new directory> with REVIEW_OPENAI_ENV');
if(live)assert.ok(!existsSync(directory),'Use a new live directory');

const hooks=[];
let classroom;
try{
 classroom=await publishedClassroom({after:fn=>hooks.push(fn)},reviewedMaterials().book);
}finally{for(const cleanup of hooks)await cleanup()}

const {sample,book,publication}=classroom;
checkCounterexample(sample.courseIndex);
const preflight=requestFor(book);
console.log('Approved projection',publication.record.digest,'order',publication.record.order.join(','),
 'map request bytes',preflight.bytes,'schema',preflight.schema);

if(live){
 const {runDocuments}=await import('./studio-documents-live.mjs');
 const results=await runDocuments(directory,['published'],()=>
  parseEnv(readFileSync(process.env.REVIEW_OPENAI_ENV,'utf8').replace(/^\uFEFF/,'')).OPENAI_API_KEY,false,{published:book});
 writeFileSync(join(directory,'publication.json'),JSON.stringify({...publication,promptVersion:currentPromptVersion},null,2)+'\n',{flag:'wx'});
 checkReviewedOutput(results);
 replayPublished(capturedRun(directory));
}
