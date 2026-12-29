import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {BigNumber} from 'bignumber.js';
import OpenAI from 'openai';
import type {Pool} from 'pg';
import {z} from 'zod';
import {readPilotBinding} from '../pilot-isolation.mjs';
import {closedUTCDay,compareOpenAIStatement} from './ai-statement.ts';

const count=z.int().nonnegative();
const projectOnly={user_id:z.null().optional(),api_key_id:z.null().optional()};
const textUsage=z.object({
 ...projectOnly,
 object:z.literal('organization.usage.completions.result'),project_id:z.string(),
 model:z.string(),service_tier:z.literal('default'),batch:z.literal(false),
 input_tokens:count,input_cached_tokens:count,output_tokens:count,num_model_requests:count.positive(),
 input_audio_tokens:z.literal(0).optional(),output_audio_tokens:z.literal(0).optional(),
 input_image_tokens:z.literal(0).optional(),output_image_tokens:z.literal(0).optional(),
 input_cached_image_tokens:z.literal(0).optional(),input_cached_audio_tokens:z.literal(0).optional(),
 input_cache_write_tokens:z.literal(0).optional(),input_cache_write_30m_tokens:z.literal(0).optional(),
 input_cache_write_12h_tokens:z.literal(0).optional(),input_text_tokens:count.optional(),
 input_uncached_tokens:count.optional(),input_cached_text_tokens:count.optional(),output_text_tokens:count.optional()
}).refine(r=>[r.input_uncached_tokens,r.input_text_tokens].every(n=>n===undefined||n===r.input_tokens-r.input_cached_tokens)&&
 (r.input_cached_text_tokens??r.input_cached_tokens)===r.input_cached_tokens&&
 (r.output_text_tokens??r.output_tokens)===r.output_tokens);
const cost=z.object({...projectOnly,line_item:z.null().optional(),object:z.literal('organization.costs.result'),project_id:z.string(),
 amount:z.object({currency:z.literal('usd'),value:z.instanceof(BigNumber)})});

// One UTC day, one exclusive project, one bucket. An extra page or
// partial bucket is incomplete evidence, even if its numbers happen to fit.
function bucket(text:string,start:number){
 const page=z.object({object:z.literal('page'),has_more:z.literal(false),next_page:z.null().optional(),
  data:z.tuple([z.object({object:z.literal('bucket'),start_time:z.literal(start),
   end_time:z.literal(start+86400),results:z.array(z.unknown()).min(1)})])
 });
 // Use the original JSON number, before binary floating point rounding.
 const parsed=JSON.parse(text,(key,value,context?:{source?:string})=>
  key==='value'&&typeof value==='number'&&context?.source?new BigNumber(context.source):value);
 return page.parse(parsed).data[0].results;
}

type Raw={usage:string;costs:string};
export function normalizeOpenAI(raw:Raw,issuer:string,project:string,day:string){
 const start=closedUTCDay(day);
 const usage=bucket(raw.usage,start).map(value=>{
  const row=textUsage.parse(value);
  if(row.project_id!==project)throw Error('Usage project mismatch');
  return {model:row.model,requests:row.num_model_requests,input:row.input_tokens,
   cached:row.input_cached_tokens,output:row.output_tokens};
 });
 const [total]=z.tuple([cost]).parse(bucket(raw.costs,start));
 if(total.project_id!==project)throw Error('Cost project mismatch');
 const nano=total.amount.value.shiftedBy(9);
 if(!nano.isInteger()||nano.isNegative()||nano.gte('1e30'))throw Error('Unsupported cost precision or adjustment');
 return {provider:'openai',issuer,project,day,complete:true,exclusive:true,currency:'USD',
  usage,spendNanoUSD:nano.toFixed(0)};
}

// The CLI only constructs this client on explicit request. Do not inherit
// an application API key, project overrides, proxy base URL or debug logging.
export async function readOpenAIDay(adminAPIKey:string,project:string,day:string,transport:typeof fetch=fetch):Promise<Raw>{
 const start_time=closedUTCDay(day);
 if(!adminAPIKey?.trim()||!/^proj_[A-Za-z0-9_-]{1,120}$/.test(project))
  throw Error('Expected a separate reporting credential and project');
 const sdk=new OpenAI({baseURL:'https://api.openai.com/v1',adminAPIKey,apiKey:null,organization:null,
  project:null,logLevel:'off',maxRetries:0,timeout:20000,fetchOptions:{redirect:'error'},fetch:transport});
 const api=sdk.admin.organization.usage;
 const window={start_time,end_time:start_time+86400,project_ids:[project],bucket_width:'1d' as const,limit:1};
 const usage=await api.completions({...window,group_by:['project_id','model','service_tier','batch']}).asResponse();
 const costs=await api.costs({...window,group_by:['project_id']}).asResponse();
 return {usage:await usage.text(),costs:await costs.text()};
}

const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
export async function reconcileOpenAI(pool:Pool,env:NodeJS.ProcessEnv,project:string,day:string,directory?:string){
 closedUTCDay(day);
 const {issuer,schoolId,projectId,origin}=await readPilotBinding(pool);
 if(!schoolId||!project||schoolId!==env.PILOT_SCHOOL_ID||issuer!==env.SKILL_SESSION_ISSUER||
    origin!==env.PLATFORM_ORIGIN||project!==projectId||
    (env.PILOT_OPENAI_PROJECT_ID!==undefined&&env.PILOT_OPENAI_PROJECT_ID!==project))
  throw Error('Unexpected school or provider project');
 const raw=directory===undefined
  ?await readOpenAIDay(env.OPENAI_ADMIN_KEY??'',project,day)
  :{usage:await readFile(join(directory,'usage.json'),'utf8'),costs:await readFile(join(directory,'costs.json'),'utf8')};
 const normalized=normalizeOpenAI(raw,issuer,project,day);
 const comparison=await compareOpenAIStatement(pool,issuer,project,day,normalized,true);
 return {...comparison,source:directory===undefined?'openai-api':'operator-files',
  sourceVerified:directory===undefined,requestLevelVerified:false,
  projectBindingVerified:!comparison.issues.some(k=>k==='project-binding'||k==='no-ledger'),
  usageSHA256:digest(raw.usage),costsSHA256:digest(raw.costs)};
}
