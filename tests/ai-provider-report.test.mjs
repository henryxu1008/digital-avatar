import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rmdir,unlink} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifyCost} from './ai-cost-fixture.mjs';
import {env} from './managed-skill-fixture.mjs';
import {readOpenAIDay,normalizeOpenAI,reconcileOpenAI} from '../server/teaching/openai-report.ts';
import {compareOpenAIStatement} from '../server/teaching/ai-statement.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {studioMeter,providerMeter} from '../server/teaching/studio-cost.ts';
import {reviewStudio,studioJudge} from '../server/studio-review.mjs';
import {setLimit} from '../server/teaching/ai-limits.ts';
import {openAIProject,openAIReceipt} from '../server/openai-project.mjs';

const project='proj_pilot_a',issuer=env.SKILL_SESSION_ISSUER,model='gpt-5.4-mini-2026-03-17';
const pilot={...env,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'pilot-a',PILOT_BINDING_KEY:randomUUID(),
 PILOT_OPENAI_PROJECT_ID:project,PLATFORM_ORIGIN:env.SKILL_ALLOWED_ORIGIN};
const day='2026-04-01',start=Date.parse(day+'T00:00:00Z')/1000;
const page=(...results)=>({object:'page',has_more:false,next_page:null,data:[
 {object:'bucket',start_time:start,end_time:start+86400,results}]});
const usage={object:'organization.usage.completions.result',project_id:project,model,batch:false,service_tier:'default',
 num_model_requests:1,input_tokens:369,input_cached_tokens:0,output_tokens:40};
const costs={object:'organization.costs.result',project_id:project,amount:{currency:'usd',value:0.00045675}};
const raw=(u=page(usage),c=page(costs))=>({usage:JSON.stringify(u),costs:JSON.stringify(c)});

test('official reporting client issues only scoped UTC GETs, without redirects or retries',async()=>{
 const calls=[];
 const data=await readOpenAIDay('synthetic-admin',project,day,async (input,options)=>{
  const url=new URL(input);
  assert.equal(url.origin,'https://api.openai.com');
  assert.equal(options.redirect,'error');
  assert.equal(options.method,'GET');
  assert.equal(new Headers(options.headers).get('authorization'),'Bearer synthetic-admin');
  assert.equal(url.searchParams.get('start_time'),String(start));
  assert.equal(url.searchParams.get('end_time'),String(start+86400));
  assert.deepEqual(url.searchParams.getAll('project_ids[]'),[project]);
  calls.push(url.pathname);
  return Response.json(page(calls.length===1?usage:costs));
 });
 assert.deepEqual(calls,['/v1/organization/usage/completions','/v1/organization/costs']);
 assert.equal(normalizeOpenAI(data,issuer,project,day).spendNanoUSD,'456750');
 let sent=0;
 await assert.rejects(readOpenAIDay('synthetic-admin',project,day,async()=>{sent++;return new Response(null,{status:503})}));
 assert.equal(sent,1);
 await assert.rejects(readOpenAIDay('',project,day,async()=>assert.fail('Unexpected external request')));
});

test('raw exports require one complete project day, default text and exact USD decimals',()=>{
 const bad=[
  raw({...page(usage),has_more:true}),raw(page(usage),{...page(costs),next_page:'next'}),
  raw(page()),raw(page(usage),page(costs,costs)),raw(page({...usage,project_id:'proj_other'})),
  raw(page({...usage,service_tier:'priority'})),raw(page({...usage,batch:true})),raw(page({...usage,input_audio_tokens:1})),
  raw(page(usage),page({...costs,project_id:'proj_other'})),raw(page(usage),page({...costs,amount:{value:1,currency:'eur'}})),
  raw(page({...usage,api_key_id:'key1'})),raw(page(usage),page({...costs,line_item:'tokens'})),
  raw(page({...usage,input_text_tokens:12})),raw(page({...usage,input_cached_audio_tokens:7})),
  {...raw(),costs:raw().costs.replace('0.00045675','0.000456750000000000000001')},
  {...raw(),usage:raw().usage.replace(String(start),String(start+1))}
 ];
 for(const item of bad)assert.throws(()=>normalizeOpenAI(item,issuer,project,day));
 assert.throws(()=>openAIProject({...pilot,PILOT_OPENAI_PROJECT_ID:''},{}),{status:503});
 assert.throws(()=>openAIProject(pilot,undefined),{status:503});
 assert.deepEqual(openAIReceipt(new Response(null,{headers:{'x-request-id':'req_sensitive'}}),'sensitive'),{});
});

test('pilot binding, dispatch, lost wallet response, external comparison and Studio review share one project',async t=>{
 const {pool,connectionString}=await verifyCost(t,async(_,{headers})=>{
  assert.equal(headers['OpenAI-Project'],project);
  return Response.json({model,service_tier:'default',choices:[{message:{content:JSON.stringify({
   answer:'早停',citations:['D1'],insufficient:false})},finish_reason:'stop'}],
   usage:{prompt_tokens:369,prompt_tokens_details:{cached_tokens:0},completion_tokens:40,
    completion_tokens_details:{reasoning_tokens:0},total_tokens:409}},{headers:{'x-request-id':'req_pilot_01'}});
 },undefined,pilot);
 const {rows:[row]}=await pool.query('SELECT provider_request_id,provider_project_id FROM teaching.studio_provider_calls');
 assert.deepEqual(row,{provider_request_id:'req_pilot_01',provider_project_id:project});
 await pool.query("UPDATE teaching.studio_provider_calls SET started_at=to_timestamp($1),responded_at=to_timestamp($1)+interval '1 second'",[start]);
 const dir=await mkdtemp(join(tmpdir(),'pilot-day-'));
 const put=async files=>{for(const [name,text] of Object.entries(files))await writeFile(join(dir,name+'.json'),text)};
 await put(raw());
 t.after(async()=>{for(const f of ['usage','costs'])await unlink(join(dir,f+'.json'));await rmdir(dir)});
 const reader=new URL(connectionString);
 reader.username='daily_auditor';reader.password=randomUUID();
 await pool.query(`CREATE ROLE daily_auditor LOGIN PASSWORD '${reader.password}';
  GRANT USAGE ON SCHEMA teaching,pilot TO daily_auditor;
  GRANT SELECT(iss,provider,model,price_version,provider_project_id,provider_request_id,http_status,input_tokens,
   cached_tokens,output_tokens,cost_nano_usd,pricing,responded_at,started_at,outcome,lease_until)
   ON teaching.studio_provider_calls TO daily_auditor;
  GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO daily_auditor`);
 const cli=(...args)=>promisify(execFile)(process.execPath,['--experimental-strip-types','server/teaching/manage.ts',
  'ai-report','--project',project,'--utc-day',day,'--openai-export',dir,...args],
  {env:{...process.env,TEACHING_DATABASE_URL:reader.href,SKILL_SESSION_ISSUER:issuer,PILOT_SCHOOL_ID:'pilot-a',
   PLATFORM_ORIGIN:pilot.PLATFORM_ORIGIN,OPENAI_ADMIN_KEY:''}});
 const saved=await databaseCheckpoint(pool);
 const {stdout}=await cli();
 assert.doesNotMatch(stdout,/req_pilot|proj_pilot|S001/);
 const report=JSON.parse(stdout);
 assert.equal(report.totalsMatch,true);
 assert.equal(report.projectBindingVerified,true);
 assert.equal(report.sourceVerified,false);
 assert.equal(report.requestLevelVerified,false);
 const wrongProject=await compareOpenAIStatement(pool,issuer,'proj_b',day,
  {...normalizeOpenAI(raw(),issuer,project,day),project:'proj_b'});
 assert.deepEqual(wrongProject.issues,['project-binding']);
 assert.equal(report.paymentVerified,false);
 assert.equal(report.deltaNanoUSD,'0');
 await assert.rejects(cli('--openai-api'),/AI report failed/);
 await assert.rejects(cli('--project',project),/AI report failed/);
 await put(raw(page(usage),page({...costs,amount:{currency:'usd',value:0.000456751}})));
 await assert.rejects(cli(),e=>e.code===2&&JSON.parse(e.stdout).deltaNanoUSD==='1');
 await verifyCheckpoint(pool,saved);
 await put(raw());
 const check=()=>reconcileOpenAI(pool,pilot,project,day,dir);
 await assert.rejects(reconcileOpenAI(pool,{...pilot,PILOT_SCHOOL_ID:'pilot-b'},project,day,dir));
 await pool.query('UPDATE teaching.studio_provider_calls SET provider_project_id=NULL');
 assert.deepEqual((await check()).issues,['project-binding']);
 await pool.query('UPDATE teaching.studio_provider_calls SET provider_project_id=$1,provider_request_id=NULL',[project]);
 assert.deepEqual((await check()).issues,['request-evidence']);

 const scope={iss:issuer,sub:'S001',step:1,batchKey:'b'.repeat(64),channel:'course',kind:'course'};
 const rule={scope:'school',subject:'*',dailyNanoUSD:100000000};
 const startCall=id=>providerMeter(pool,scope,randomUUID(),1).start({provider:'openai',model,projectId:id,
  phase:'generation',payloadBytes:256,maxOutputTokens:100});
 await setLimit(pool,issuer,rule);
 await assert.rejects(startCall(project),{status:429});
 await setLimit(pool,issuer,{...rule,concurrency:1});
 await assert.rejects(startCall('proj_different'),{status:429});
 const meter=studioMeter(pool,{...scope,plan:{modelId:9,courseId:1,revision:1,kind:'自测题'}},[]);
 const verdict=await reviewStudio({item:{question:'1+1?',options:['1','2','3','4'],answer:'2'},prior:[],env:pilot,
  meter,timeout:20000,credential:randomUUID(),fetcher:async (url,{headers})=>{
   assert.equal(url,'https://api.openai.com/v1/responses');
   assert.equal(headers['OpenAI-Project'],project);
   return Response.json({model:studioJudge,status:'completed',service_tier:'default',
    output:[{type:'function_call',name:'select_choice',arguments:'{"choice":"option_2"}'}],
    usage:{input_tokens:120,output_tokens:12,input_tokens_details:{cached_tokens:0}}},{headers:{'x-request-id':'req_review_01'}});
  }});
 assert.equal(verdict,'pass');
 assert.equal((await pool.query("SELECT count(*)::int n FROM teaching.studio_provider_calls WHERE phase='review' AND provider_project_id=$1 AND provider_request_id='req_review_01'",[project])).rows[0].n,1);
 // A different day must not be able to reuse the same provider receipt.
 await pool.query("UPDATE teaching.studio_provider_calls SET provider_request_id='req_review_01' WHERE phase<>'review'");
 assert.deepEqual((await check()).issues,['request-evidence']);
 await pool.query("UPDATE teaching.studio_provider_calls SET provider_request_id='req_pilot_01' WHERE phase<>'review'");
 assert.equal((await check()).totalsMatch,true);
 await pool.query("UPDATE teaching.studio_provider_calls SET iss='second-issuer' WHERE phase='review'");
 const shared=await check();
 assert.deepEqual(shared.issues,['project-binding']);
 assert.equal(shared.projectBindingVerified,false);
});
