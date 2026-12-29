import type {Pool} from 'pg';
import {z} from 'zod';
import {snapshot} from './db.ts';
import {standardTextModel,standardTextVersion} from './studio-cost.ts';

// A normalized, complete Usage + Spend export supplied by the operator.
// The provider project is an external assignment, absent from 021 receipts.
// A numerical match cannot authenticate the export or prove payment.
const count=z.int().nonnegative();
const usage=z.strictObject({
 model:z.string().min(1).max(150),requests:count.positive(),input:count,cached:count,output:count
}).refine(r=>r.cached<=r.input);
const statement=z.strictObject({
 issuer:z.string().min(1),provider:z.literal('openai'),project:z.string().regex(/^proj_[\w-]+$/),
 day:z.iso.date(),exclusive:z.literal(true),complete:z.literal(true),currency:z.literal('USD'),
 spendNanoUSD:z.string().regex(/^(0|[1-9]\d{0,29})$/),usage:z.array(usage).min(1)
});
type Totals={requests:bigint;input:bigint;cached:bigint;output:bigint};
const fields=['requests','input','cached','output'] as const;
type Entry={model:string;price_version:string|null;estimated:string|null;incomplete:boolean;
 unbound:boolean;different_project:boolean;missing_proof:boolean}&Record<keyof Totals,string|null>;

export function closedUTCDay(day:string){
 if(!z.iso.date().safeParse(day).success||day>=new Date().toISOString().slice(0,10))
  throw Error('Expected a closed UTC day');
 return Date.parse(day+'T00:00:00Z')/1000;
}

export async function compareOpenAIStatement(pool:Pool,issuer:string,project:string,day:string,data:unknown,
 requireEvidence=false){
 const bill=statement.parse(data);
 closedUTCDay(day);
 if(bill.issuer!==issuer||bill.project!==project||bill.day!==day)
  throw Error('Expected a closed UTC day for the designated issuer and project');
 const external=new Map<string,z.infer<typeof usage>>();
 for(const row of bill.usage){
  const model=standardTextModel(row.model);
  if(model!==row.model||external.has(model))throw Error('Expected unique standard text snapshots');
  external.set(model,row);
 }
 const start=day+'T00:00:00Z';
 // Compare every dispatch across teaching and Studio, including repair and review.
 // Keep boundary crossings on hold even if the reported daily totals coincide.
 const {rows}=await snapshot(pool,client=>client.query<Entry>(`
  WITH attempts AS (
   SELECT model,price_version,provider_project_id,provider_request_id,http_status,
    input_tokens,cached_tokens,output_tokens,cost_nano_usd,pricing,responded_at,started_at,outcome
   FROM teaching.studio_provider_calls
   WHERE iss=$1 AND provider='openai' AND started_at < $2::timestamptz + interval '24 hours'
    AND (started_at >= $2 OR responded_at >= $2
     OR (outcome='dispatched' AND responded_at IS NULL AND lease_until >= $2))
  ), repeated AS (
   -- A receipt on another day must not attest a second dispatch. Compare
   -- only IDs in this day's evidence, across the issuer and its project.
   SELECT provider_request_id FROM teaching.studio_provider_calls
   WHERE $4 AND provider='openai' AND (iss=$1 OR provider_project_id=$3)
    AND provider_request_id IN (SELECT provider_request_id FROM attempts)
   GROUP BY provider_request_id HAVING count(*)>1
  )
  SELECT model,price_version,count(*) AS requests,sum(input_tokens) AS input,sum(cached_tokens) AS cached,
   bool_or(provider_project_id IS DISTINCT FROM $3) AS unbound,
   bool_or(provider_project_id<>$3) OR EXISTS (
    SELECT 1 FROM teaching.studio_provider_calls
    WHERE $4 AND provider_project_id=$3 AND iss<>$1
   ) AS different_project,
   bool_or(provider_request_id IS NULL OR provider_request_id IN (SELECT provider_request_id FROM repeated) OR
     http_status IS NULL OR http_status NOT BETWEEN 200 AND 299) AS missing_proof,
   sum(output_tokens) AS output,sum(cost_nano_usd) AS estimated,
   bool_or(pricing<>'estimated' OR cost_nano_usd IS NULL OR input_tokens IS NULL
    OR cached_tokens IS NULL OR output_tokens IS NULL OR responded_at IS NULL
    OR responded_at < started_at OR outcome='dispatched'
    OR responded_at >= $2::timestamptz + interval '24 hours' OR started_at < $2) AS incomplete
  FROM attempts GROUP BY model,price_version ORDER BY model,price_version`,[issuer,start,project,requireEvidence]));
 const local=new Map<string,Totals>();
 let total=0n;
 const issues=new Set<string>();
 if(!rows.length)issues.add('no-ledger');
 if(rows.some(row=>row.different_project||requireEvidence&&row.unbound))issues.add('project-binding');
 if(requireEvidence&&rows.some(row=>row.missing_proof))issues.add('request-evidence');
 for(const row of rows){
  const model=standardTextModel(row.model);
  if(!model||row.price_version!==standardTextVersion(model)||row.incomplete||row.estimated===null){
   issues.add('incomplete-ledger');
   continue;
  }
  const sum=local.get(model)??{requests:0n,input:0n,cached:0n,output:0n};
  for(const field of fields)sum[field]+=BigInt(row[field]!);
  local.set(model,sum);
  total+=BigInt(row.estimated);
 }
 const estimatedNanoUSD=issues.size?null:total.toString();
 // An unknown or cross-midnight row can share its snapshot with a priced
 // alias. Comparing just the remaining rows would invent a usage deficit.
 const models=[];
 const comparable=estimatedNanoUSD===null?[]:new Set([...external.keys(),...local.keys()]);
 for(const model of comparable){
  const platform=local.get(model),provider=external.get(model);
  if(!platform||!provider){
   issues.add('model-coverage');
   models.push({model,missing:platform?'statement':'ledger'});
   continue;
  }
  const differences=fields.filter(f=>platform[f]!==BigInt(provider[f]));
  if(differences.length)issues.add('usage');
  const delta=Object.fromEntries(differences.map(f=>[f,(BigInt(provider[f])-platform[f]).toString()]));
  models.push({model,differences,delta});
 }
 const deltaNanoUSD=estimatedNanoUSD===null?null:(BigInt(bill.spendNanoUSD)-total).toString();
 if(deltaNanoUSD!==null&&deltaNanoUSD!=='0')issues.add('spend');
 return {day,totalsMatch:issues.size===0,issues:[...issues],models,estimatedNanoUSD,
  spendNanoUSD:bill.spendNanoUSD,deltaNanoUSD,projectBindingVerified:false,sourceVerified:false,paymentVerified:false};
}
