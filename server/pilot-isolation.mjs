import {createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {closeSync,lstatSync,openSync,realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {matchesPilotRelease,parseExecutionConfig,pilotCoordinates,pilotFiles,pilotIdentity,pilotRelease,schoolLoginConfig} from './deployment-config.mjs';
import {redisClient} from './redis-client.mjs';

const unavailable=store=>Error('试点隔离校验失败，请检查 '+store+' 的独立存储、学校绑定和访问凭据');
const marker=(key,values)=>createHmac('sha256',key).update(JSON.stringify(values)).digest('hex');
function webMarker(env,store){
 const identity=pilotIdentity(env);
 if(!identity)throw Error('请先启用 PILOT_ISOLATION=true');
 const fields=['pilot-v1',store,identity,env.SKILL_SESSION_AUDIENCE,
  env.SKILL_SESSION_SECRET,env.SKILL_CONFIG_ENCRYPTION_KEY];
 const school=schoolLoginConfig(env);
 // Keep existing N bindings byte-for-byte stable. Switching to another
 // issuer or client can change the meaning of every pairwise subject.
 if(school)fields.push('oidc',school.issuer,school.id);
 // The two optional stores use independent keys. A restore must prove
 // it has the matching key without opening any private application records.
 if(store==='SERVICE_SHARING_DB'){
  const key=env.SERVICE_SHARING_ENCRYPTION_KEY;
  if(!key||key.length<32||key!==key.trim())throw unavailable(store);
  fields.push(key);
 }
 if(store==='PAYMENT_DB'){
  const key=env.PAYMENT_CONFIG_KEY||'';
  const decoded=Buffer.from(key,'base64'),canonical=decoded.toString('base64');
  if(key&&(decoded.length!==32||key!==canonical&&key!==canonical.slice(0,-1)))throw unavailable(store);
  fields.push(canonical||null);
 }
 return marker(env.PILOT_BINDING_KEY,fields);
}
const columns='school_id AS "schoolId",issuer,origin,project_id AS "projectId"';
// The reconciliation role only needs SELECT on the four public columns.
export async function readPilotBinding(pool){
 const {rows}=await pool.query('SELECT '+columns+' FROM pilot.binding LIMIT 2');
 if(rows.length!==1)throw unavailable('PostgreSQL');
 return rows[0];
}
export async function boundPilot(pool,env){
 const expected=pilotCoordinates(env);
 const actual=await readPilotBinding(pool);
 if(Object.entries(expected).some(([key,value])=>actual[key]!==value))throw unavailable('PostgreSQL');
 return expected;
}
export async function verifyPilotDatabase(env,pool){
 const identity=pilotIdentity(env);
 if(!identity)return;
 try{
  const {rows}=await pool.query('SELECT '+columns+',tag,NOT EXISTS (SELECT 1 FROM teaching.schools WHERE iss<>$1) AS exclusive FROM pilot.binding LIMIT 2',[identity.issuer]);
  const row=rows[0];
  if(rows.length!==1||!row.exclusive||row.tag!==webMarker(env,'postgres')||
   Object.entries(identity).some(([field,value])=>row[field]!==value))throw unavailable('PostgreSQL');
 }catch{throw unavailable('PostgreSQL')}
}

// Only a migrated, empty database can be enrolled. Lock all user tables
// against concurrent imports. The migration ledger is verified, not rewritten.
export async function initializePilotDatabase(env,pool,release=new URL('./teaching/migrations/',import.meta.url)){
 const {inTransaction,verifyTeachingRelease}=await import('./teaching/db.ts');
 const tag=webMarker(env,'postgres');
 const {schoolId,issuer,origin,projectId}=pilotIdentity(env);
 try{
  await verifyTeachingRelease(pool,release);
  await inTransaction(pool,async client=>{
   await client.query("SELECT pg_advisory_xact_lock(hashtext('teaching.migrations')::bigint)");
   if((await client.query("SELECT to_regclass('pilot.binding') AS binding")).rows[0].binding)
    return verifyPilotDatabase(env,client);
   const {rows}=await client.query(`SELECT format('%I.%I',n.nspname,c.relname) AS name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p','m','f') AND n.nspname NOT IN ('pg_catalog','information_schema')
     AND n.nspname !~ '^pg_' ORDER BY name`);
   await client.query("SET LOCAL row_security=off");
   for(const {name} of rows){
    if(name==='teaching.migrations'||name==='bullmq.migration')continue;
    await client.query('LOCK TABLE '+name+' IN SHARE MODE NOWAIT');
    if((await client.query('SELECT 1 FROM '+name+' LIMIT 1')).rowCount)throw unavailable('PostgreSQL');
   }
   await client.query(`CREATE SCHEMA pilot;
    CREATE TABLE pilot.binding(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
     school_id text NOT NULL, issuer text NOT NULL, origin text NOT NULL, project_id text NOT NULL, tag text NOT NULL)`);
   await client.query('INSERT INTO pilot.binding(school_id,issuer,origin,project_id,tag) VALUES($1,$2,$3,$4,$5)',
    [schoolId,issuer,origin,projectId,tag]);
  });
 }catch{throw unavailable('PostgreSQL')}
}

const redisKey='digital-avatar:pilot:binding:v1';
export const pilotRedisBinding=env=>({key:redisKey,tag:webMarker(env,'redis')});
// Redis persistence is instance-wide. A dedicated logical DB is not enough.
// Check all DBs and the actual connected DB atomically. A new marker is
// removed within this script if the REST gateway selected a nonzero DB.
const redisScope=String.raw`
 local info=redis.call('INFO','keyspace')
 local created=false
 if ARGV[2]=='init' and info=='# Keyspace\r\n' and redis.call('DBSIZE')==0 then
  created=redis.call('SET',KEYS[1],ARGV[1],'NX')
  info=redis.call('INFO','keyspace')
 end
 if not string.match(info,'^# Keyspace\r\ndb0:keys=[1-9]%d*,[^\r\n]+\r\n$') then
  if created then redis.call('DEL',KEYS[1]) end
  return 0
 end
 if redis.call('PTTL',KEYS[1])==-1 and redis.call('GET',KEYS[1])==ARGV[1] then return 1 end
 return 0`;
async function checkWallet(env,redis,mode){
 const {tag}=pilotRedisBinding(env);
 try{
  if(await redis(['EVAL',redisScope,1,redisKey,tag,mode])!==1)throw unavailable('Redis');
 }catch{throw unavailable('Redis')}
}
export async function verifyPilotRedis(env,redis){
 if(pilotIdentity(env))await checkWallet(env,redis,'verify');
}
export const initializePilotRedis=(env,redis)=>checkWallet(env,redis,'init');

export function executionBinding(options){
 const {pilot,tokens,admins}=options;
 if(!pilot)return;
 return marker(pilot.key,['execution-v1',pilot.schoolId,pilot.issuer,pilot.origin,
  Object.keys(tokens).sort().map(id=>[id,tokens[id]]),[...admins].sort()]);
}
// Separate from the public health marker. Only the campus Web service and its local worker receive this value.
export function executionRelay({schoolId,issuer,origin,key}){return marker(key,['execution-relay-v1',schoolId,issuer,origin])}
export function executionSite({schoolId,issuer,origin,key}){
 return marker(key,['site-v1',schoolId,issuer,origin]);
}
export function checkSQLite(db,tag){
 const rows=db.prepare('SELECT tag FROM pilot_binding LIMIT 2').all();
 if(rows.length!==1||rows[0].tag!==tag)throw unavailable('SQLite');
}
function files(env,mode,initialize){
 const identity=pilotIdentity(env);
 if(!identity&&!initialize)return;
 if(!identity||!['execution','web'].includes(mode))throw Error('请指定试点 web 或 execution');
 const execution=mode==='execution'?parseExecutionConfig(env).options:null;
 const paths=new Set();
 for(const key of execution?['SKILL_EXECUTION_DB']:pilotFiles){
  const filename=env[key];
  if(!filename)continue;
  const tag=execution?executionBinding(execution):webMarker(env,key);
  let db;
  try{
   if(!isAbsolute(filename))throw unavailable(key);
   // Never open a missing file for writing during a probe. Enrollment
   // exclusively creates the file, never stamping an existing database.
   let fresh=false;
   if(initialize&&!lstatSync(filename,{throwIfNoEntry:false})){
    closeSync(openSync(filename,'wx',0o600));
    fresh=true;
   }
   const info=lstatSync(filename),path=realpathSync(filename);
   if(!info.isFile()||info.nlink!==1||paths.has(path))throw unavailable(key);
   paths.add(path);
   db=new DatabaseSync(filename,{readOnly:!fresh});
   if(fresh){
    db.exec('CREATE TABLE pilot_binding(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tag TEXT NOT NULL)');
    db.prepare('INSERT INTO pilot_binding VALUES(1,?)').run(tag);
   }
   checkSQLite(db,tag);
   if(key==='PAYMENT_DB'&&!env.PAYMENT_CONFIG_KEY&&
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='merchant_secrets'").get()&&
    db.prepare('SELECT 1 FROM merchant_secrets LIMIT 1').get())throw unavailable(key);
  }catch{throw unavailable(key)}
  finally{db?.close()}
 }
}
export const initializePilotFiles=(env,mode='web')=>files(env,mode,true);
export const verifyPilotFiles=(env,mode='web')=>files(env,mode,false);

// All live probes use the same clients as business traffic. Never expose
// underlying connection errors or credentials through the configuration CLI.
export function pilotRedis(env,signal){
 return redisClient(env,(url,options)=>fetch(url,{...options,redirect:'error',
  signal:signal?AbortSignal.any([signal,options.signal]):options.signal}));
}
export async function verifyPilotExecution(env,signal,ready=true){
 const identity=pilotIdentity(env);
 if(!identity)return;
 try{
  const response=await fetch(new URL(ready?'/readyz':'/healthz',env.SKILL_EXECUTION_URL),{signal:signal??AbortSignal.timeout(5000),redirect:'error'});
  const release=pilotRelease(env);
  if(!response.ok||(await response.json()).status!=='ok'||!matchesPilotRelease(response.headers,release)||
   response.headers.get('x-pilot-site')!==executionSite({...identity,key:env.PILOT_BINDING_KEY}))
   throw unavailable('SKILL_EXECUTION_URL');
 }catch{throw unavailable('SKILL_EXECUTION_URL')}
}

// The queue can outlive the HTTP request that admitted it. Recheck the
// site before a receipt lookup and at every existing worker lease fence.
export function pilotStudioStep(isolated,invoke){
 async function check(){
  if(!await isolated())throw unavailable('Studio');
 }
 return async (actor,request,verify,lookup,context)=>{
  await check();
  return invoke(actor,request,async()=>{await check();await verify()},lookup,context);
 };
}
export const pilotStores=(env,options={})=>checkStores(env,options,true);
// Read-only campus receipts: same file/DB/Redis/role/site checks; no data-plane liveness dependency.
export const pilotReceiptStores=(env,{pool,redis})=>checkStores(env,{pool,redis,ready:false},false);
async function checkStores(env,{pool,redis,school,initialize=false,ready=true,startup=false,signal=AbortSignal.timeout(5000)}={},includeExecution){
 if(!pilotIdentity(env)){
  if(initialize)throw Error('请先启用 PILOT_ISOLATION=true');
  return;
 }
 const db=pool??new (await import('pg')).Pool({connectionString:env.TEACHING_DATABASE_URL,max:1,connectionTimeoutMillis:3000,
  statement_timeout:4000,query_timeout:5000});
 try{
  const wallet=redis??pilotRedis(env,signal);
  if(initialize){
   await initializePilotDatabase(env,db);
   await initializePilotRedis(env,wallet);
   initializePilotFiles(env);
  }else{
   verifyPilotFiles(env);
   if(pilotRelease(env)){
    const {checkSchoolDuty}=await import('./teaching/school-operator.ts');
    await checkSchoolDuty(db,'web');
    if(env.PILOT_DELIVERY_ID){
     const {schoolDispatchStopped}=await import('./teaching/ai-limits.ts');
     if(!await schoolDispatchStopped(db,env.SKILL_SESSION_ISSUER))throw unavailable('school dispatch policy');
    }
   }
   await Promise.all([verifyPilotDatabase(env,db),verifyPilotRedis(env,wallet),...(includeExecution?[verifyPilotExecution(env,signal,ready)]:[])]);
   if(ready&&!startup&&schoolLoginConfig(env)){
    const login=school??(await import('./school-login.mjs')).schoolLogin(env,wallet,async()=>db);
    if(!await login.ready())throw unavailable('OIDC 签发方、教务映射或会话表');
   }
  }
 }finally{if(!pool)await db.end()}
}
