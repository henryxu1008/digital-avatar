import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {mcpCallReceipt,type SchoolMcpCall,type SchoolMcpReceipt} from '../../shared/school-mcp-call.ts';
import {inTransaction,lockSchool,lockCapability} from './db.ts';
import {fail,type Actor} from './context.ts';
import {avatarMounts} from './resource-read.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {digest} from './digest.ts';
import {requireMcpPins,services} from './school-tool-catalog.ts';

// Only an operator-wired adapter can authorize an exact site, endpoint, tool and version.
// Ordinary MCP tools/call success, the browser, and a timeout are not settlement evidence.
export type McpBinding={school:string;endpoint:string;ref:SchoolMcpCall['ref']};
type Proof={operation:string;requestDigest:string;receipt:string;outcome:'succeeded'|'failed';output?:string};
export type SchoolMcpProvider={
 accepts:(binding:McpBinding)=>boolean;
 submit:(binding:McpBinding,operation:string,requestDigest:string,args:SchoolMcpCall['arguments'])=>Promise<void>;
 lookup:(binding:McpBinding,operation:string,requestDigest:string)=>Promise<Proof|undefined>;
};
function unavailable():never{return fail(503,'此工具尚无校方批准的免扣费服务端通道和可核验回执，未执行。')}
async function authorize(c:PoolClient,a:Actor,v:SchoolMcpCall,policy?:PublicationPolicy){
 if(a.role==='管理端')await lockCapability(c,a,'mcp:manage');else await lockSchool(c,a);
 if(a.role!=='管理端'){
  if(!v.avatarId)fail(403,'缺少分身工具挂载授权。');
  // Match mount writers: lock the avatar first. The separate subsequent statement
  // obtains a fresh READ COMMITTED snapshot even if a revocation held its row lock.
  const guard=await c.query('SELECT id FROM teaching.avatars WHERE iss=$1 AND owner_id=$2 AND owner_role=$3 AND id=$4 AND NOT archived FOR SHARE',[a.iss,a.sub,a.role,v.avatarId]);
  if(!guard.rowCount)fail(403,'分身授权已失效。');
  const mounts=await avatarMounts(c,a,v.avatarId!,policy);
  if(!mounts.mcp?.some(ref=>digest(ref)===digest(v.ref)))fail(403,'分身工具授权已撤回。');
 }
 await requireMcpPins(c,a,[v.ref]);
 const service=(await services(c,a)).find(s=>s.id===v.ref.serviceId)!;
 const tool=service.tools.find(t=>t.name===v.ref.toolName);
 if(!service.enabled||!tool?.enabled||!tool.readOnly)fail(403,'该工具未获只读执行授权。');
 return {school:a.iss,endpoint:service.endpoint,ref:v.ref};
}
export async function schoolMcpCall(pool:Pool,a:Actor,key:string,v:SchoolMcpCall,provider?:SchoolMcpProvider,policy?:PublicationPolicy){
 const hash=digest(v),op=digest(['school-mcp',a.iss,a.sub,a.role,key]),id='mcp-call:'+op;
 const pending:SchoolMcpReceipt={requestId:key,state:'pending',charged:false};
 const begin=await inTransaction(pool,async c=>{
  const binding=await authorize(c,a,v,policy);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
  const {rows:[prior]}=await c.query('SELECT digest,data FROM teaching.capability_versions WHERE iss=$1 AND kind=\'test\' AND id=$2 ORDER BY revision DESC LIMIT 1',[a.iss,id]);
  if(prior){
   if(prior.digest!==hash)fail(409,'请求编号已被不同参数占用。');
   return {first:false,binding,receipt:mcpCallReceipt.parse(prior.data.receipt)};
  }
  if(!provider?.accepts(binding))return unavailable();
  const data={ref:v.ref,receipt:pending,source:'school-mcp'};
  await c.query(`INSERT INTO teaching.capability_versions(iss,kind,id,revision,actor,role,request_id,digest,data)
   VALUES($1,'test',$2,1,$3,$4,$5,$6,$7)`,[a.iss,id,a.sub,a.role,key,hash,data]);
  return {first:true,binding,receipt:pending};
 });
 if(begin.receipt.state!=='pending'||!provider?.accepts(begin.binding))return begin.receipt;
 // Admission is durable before sending. Only the transaction that inserted it may send.
 // A lost response, crash or concurrent retry can only look up the exact opaque operation.
 try{
  if(begin.first)await inTransaction(pool,async c=>{
   const binding=await authorize(c,a,v,policy);
   if(!provider.accepts(binding)||digest(binding)!==digest(begin.binding))return;
   await provider.submit(binding,op,hash,v.arguments);
  });
 }catch{/* Always reconcile from authoritative lookup, never infer a result. */}
 return inTransaction(pool,async c=>{
  const binding=await authorize(c,a,v,policy);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
  const {rows:[done]}=await c.query('SELECT data FROM teaching.capability_versions WHERE iss=$1 AND kind=\'test\' AND id=$2 AND revision=2',[a.iss,id]);
  if(done)return mcpCallReceipt.parse(done.data.receipt);
  if(!provider.accepts(binding)||digest(binding)!==digest(begin.binding))return pending;
  const proof=await provider.lookup(binding,op,hash).catch(()=>undefined);
  if(!proof||proof.operation!==op||proof.requestDigest!==hash||!['succeeded','failed'].includes(proof.outcome)||
     typeof proof.receipt!=='string'||!/^[-a-zA-Z0-9_.:]{1,160}$/.test(proof.receipt))return pending;
  const receipt=mcpCallReceipt.parse({requestId:key,state:proof.outcome,providerReceipt:proof.receipt,
   ...(typeof proof.output==='string'?{output:proof.output.slice(0,16000)}:{}),charged:false});
  const elapsed=await c.query<{ms:number}>(`SELECT LEAST(2147483647,GREATEST(0,EXTRACT(EPOCH FROM (clock_timestamp()-created_at))*1000))::int AS ms FROM teaching.capability_versions WHERE iss=$1 AND kind='test' AND id=$2 AND revision=1`,[a.iss,id]);
  const data={id:key,actorId:a.sub,origin:a.role==='管理端'?'admin':'avatar',time:new Date().toISOString(),ref:v.ref,durationMs:elapsed.rows[0].ms,status:proof.outcome==='succeeded'?'成功':'失败',
   source:'school-mcp',receipt};
  await c.query(`INSERT INTO teaching.capability_versions(iss,kind,id,revision,actor,role,request_id,digest,data)
   VALUES($1,'test',$2,2,$3,$4,$5,$6,$7)`,[a.iss,id,a.sub,a.role,randomUUID(),hash,data]);
  return receipt;
 });
}
