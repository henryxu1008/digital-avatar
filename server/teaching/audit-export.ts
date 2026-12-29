import {createHash} from 'node:crypto';
import {operatorDatabase,publishOperatorFile} from './operator-files.ts';
import {isAbsolute,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool,type PoolClient} from 'pg';
import {boundPilot} from '../pilot-isolation.mjs';
import {inTransaction,snapshot} from './db.ts';
import {checkOperatorLogin,schoolOperator} from './school-operator.ts';

const pageSize=512;
type Entry={id:string;iss:string;payload:string};
const settings=`SET LOCAL search_path=pg_catalog; SET LOCAL TIME ZONE 'UTC';
 SET LOCAL DateStyle='ISO, YMD'; SET LOCAL row_security=off`;
const sourceRows=`SELECT event_id::text AS id,iss,
 jsonb_build_object('occurredAt',occurred_at,'actor',actor,'action',action,
 'accountId',account_id,'revision',revision,'ticket',ticket,'count',affected_count,'changes',changes)::text AS payload
 FROM ONLY teaching.school_audit ORDER BY event_id`;
const archiveRows=`SELECT event_id::text AS id,iss,event::text AS payload FROM ONLY pilot.events ORDER BY event_id`;

async function cluster(client:PoolClient){
 const {rows:[row]}=await client.query('SELECT system_identifier::text AS id FROM pg_control_system()');
 if(!row?.id)throw Error('Unknown cluster');
 return row.id;
}

async function checkArchive(client:PoolClient,env:NodeJS.ProcessEnv,write:boolean){
 await checkOperatorLogin(client);
 const binding=await boundPilot(client,env);
 const {rowCount}=await client.query(`SELECT 1 WHERE NOT has_schema_privilege('pilot','CREATE')
  AND NOT EXISTS (SELECT FROM pg_class c WHERE c.oid IN ('pilot.binding'::regclass,'pilot.events'::regclass)
   AND (c.relkind<>'r' OR c.relpersistence<>'p' OR c.relrowsecurity OR
    has_any_column_privilege(c.oid,'UPDATE,REFERENCES') OR has_table_privilege(c.oid,'DELETE,TRUNCATE,TRIGGER')))
  AND NOT has_any_column_privilege('pilot.binding','INSERT')
  AND NOT has_column_privilege('pilot.events','received_at','INSERT')
  AND has_any_column_privilege('pilot.events','INSERT')=$1
  AND NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='pilot' AND p.prosecdef AND has_function_privilege(p.oid,'EXECUTE'))`,[write]);
 if(!rowCount)throw Error('Unexpected archive permissions');
 return binding;
}

// A MAX(id) cursor permanently loses earlier IDs that commit late. Merge the
// two sorted streams instead. Transfer only missing events, including holes.
async function* entries(db:PoolClient,select:string){
 await db.query('DECLARE audit_page NO SCROLL CURSOR FOR '+select);
 for(;;){
  const {rows}=await db.query<Entry>('FETCH FORWARD '+pageSize+' FROM audit_page');
  yield* rows;
  if(rows.length<pageSize)break;
 }
 await db.query('CLOSE audit_page');
}

async function compare(source:PoolClient,archive:PoolClient,issuer:string,write:boolean){
 const stored=entries(archive,archiveRows);
 let next=await stored.next(),count=0,highWater='0';
 const pending:Entry[]=[];
 const hash=createHash('sha256');
 const flush=async()=>{
  if(!pending.length)return;
  await archive.query(`INSERT INTO pilot.events(event_id,iss,event)
   SELECT id::bigint,iss,payload::jsonb FROM jsonb_to_recordset($1::jsonb) AS e(id text,iss text,payload text)`,
   [JSON.stringify(pending)]);
  pending.length=0;
 };
 for await(const row of entries(source,sourceRows)){
  if(row.iss!==issuer)throw Error('Unexpected school in audit');
  if(next.done||BigInt(row.id)<BigInt(next.value.id)){
   if(!write)throw Error('Audit delivery pending');
   pending.push(row);
   if(pending.length===pageSize)await flush();
  }else{
   if(next.value.id!==row.id||next.value.iss!==issuer||next.value.payload!==row.payload)
    throw Error('Audit history differs');
   next=await stored.next();
  }
  hash.update(JSON.stringify([row.id,issuer,row.payload])+'\n');
  count++;
  highWater=row.id;
 }
 if(!count||!next.done)throw Error('Empty source or archive ahead of source');
 await flush();
 return {count,highWater,digest:hash.digest('hex')};
}

async function reconcile(env:NodeJS.ProcessEnv,write:boolean){
 const from=operatorDatabase(env.TEACHING_DATABASE_URL),to=operatorDatabase(env.AUDIT_DATABASE_URL);
 if(decodeURIComponent(from.password)===decodeURIComponent(to.password))throw Error('Separate credentials required');
 const connect=(url:URL)=>{
  const pool=new Pool({connectionString:url.href,max:1,connectionTimeoutMillis:5000,statement_timeout:30000,lock_timeout:5000});
  pool.on('error',()=>console.error(JSON.stringify({component:'audit-archive',event:'connection-lost'})));
  return pool;
 };
 const teaching=connect(from),external=connect(to);
 try{
  return await inTransaction(external,async archive=>{
   await archive.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'+(write?'':', READ ONLY'));
   await archive.query(settings);
   await archive.query("SET LOCAL synchronous_commit='on'");
   const lock=await archive.query("SELECT pg_try_advisory_xact_lock(hashtext('pilot.audit-export')::bigint) AS ok");
   if(!lock.rows[0].ok)throw Error('Archive busy');
   const {schoolId}=await checkArchive(archive,env,write);
   return snapshot(teaching,async source=>{
    await source.query(settings);
    const {rows:[time]}=await source.query('SELECT transaction_timestamp() AS started');
    const issuer=await schoolOperator(source,env,'archive');
    if(await cluster(source)===await cluster(archive))throw Error('Independent PostgreSQL cluster required');
    const result=await compare(source,archive,issuer,write);
    return {schoolId,issuer,verifiedAt:time.started.toISOString(),...result};
   });
  });
 }finally{await Promise.all([teaching.end(),external.end()])}
}

export const exportAuditArchive=(env:NodeJS.ProcessEnv)=>reconcile(env,true);
export const verifyAuditArchive=(env:NodeJS.ProcessEnv)=>reconcile(env,false);

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
  const [command]=process.argv.slice(2),env=process.env;
  const file=env.AUDIT_STATUS_FILE;
  if(process.argv.length!==3||!['export','verify'].includes(command)||
     (command==='verify'?(!file||!isAbsolute(file)):file!==undefined))throw Error();
  const result=command==='verify'?await verifyAuditArchive(env):await exportAuditArchive(env);
  if(file)await publishOperatorFile(file,JSON.stringify(result)+'\n');
  console.log(JSON.stringify(result));
 }catch{
  console.error(JSON.stringify({component:'audit-archive',event:'failed'}));
  process.exitCode=1;
 }
}
