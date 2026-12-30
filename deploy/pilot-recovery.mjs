import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {cp,lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {backup,DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {z} from 'zod';
import {pilotFiles,pilotIdentity,schoolLoginConfig} from '../server/deployment-config.mjs';
import {executionSite,verifyPilotDatabase,verifyPilotFiles,verifyPilotRedis} from '../server/pilot-isolation.mjs';
import {databaseCheckpoint,migrationSource,upgradeTeachingStore,verifyCheckpoint,verifyMigrationProjection} from '../server/teaching/recovery.ts';
import {resourceArchive,materializeResourceArchive} from '../server/teaching/resource-recovery.ts';
import {verifyTeachingRelease} from '../server/teaching/db.ts';
import {archiveDigest as id,recoveryLabel as label,releaseId,verifyRecoveryEvidence} from './pilot-recovery-evidence.mjs';

// Self-hosted single-school rehearsal. Never attach to a running restore target.
// The recovery plan and digest must arrive independently of the archive.
const role=z.string().regex(/^(?!pg_|public$)[a-z_][a-z0-9_-]{0,62}$/);
const sqlite=[...pilotFiles,'SKILL_EXECUTION_DB'];
let stage='arguments';
const planSchema=z.strictObject({
 batch:label,release:label,configVersion:label,frozenAt:z.iso.datetime(),maxAgeSeconds:z.int().positive(),
 roles:z.array(role).min(1),
 sqlite:z.array(z.enum(sqlite)).refine(keys=>keys.includes('SKILL_EXECUTION_DB')),
 files:z.array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
});
const identifier=z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/);
const sourceSchema=z.strictObject({
 postgres:id,redis:id,user:identifier,database:identifier,files:z.record(z.string(),z.string())
});
const sha=data=>createHash('sha256').update(data).digest('hex');
function requireMatch(value,expected,message){
 if(!isDeepStrictEqual(value,expected))throw Error(message);
}
function checkAge(plan){
 const age=Date.now()-Date.parse(plan.frozenAt);
 if(!(age>=0&&age<=1000*plan.maxAgeSeconds))throw Error('Recovery point outside approved window');
}
export function recoveryIdentity(env){
 const identity=pilotIdentity(env);
 if(!identity||env.CREDIT_AUTOMATION_STATE)throw Error('Requires an isolated pilot');
 const site=executionSite({...identity,key:env.PILOT_BINDING_KEY});
 // Keep the original N header byte-for-byte for sites without OIDC.
 // The subject namespace follows the issuer and client, not secret rotation.
 const fields=[identity,site],school=schoolLoginConfig(env);
 if(school)fields.push('oidc',school.issuer,school.id);
 return sha(JSON.stringify(fields));
}
function scope(plan,env){
 stage='pilot identity and recovery window';
 checkAge(plan);
 return {format:1,identity:recoveryIdentity(env),plan};
}
const json=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
const write=(path,data)=>writeFile(path,data,{flag:'wx',mode:0o600});

// Compare canonical existing paths, including all control files. An output
// may have a symlinked parent but its final component must be new.
async function separate(destination,inputs){
 const paths=[join(await realpath(dirname(destination)),basename(destination))];
 function contains(root,file){
  const path=relative(root,file);
  return !(path==='..'||path.startsWith('..'+sep)||isAbsolute(path));
 }
 for(const input of inputs){
  const path=await realpath(input),stat=await lstat(input);
  if((!stat.isDirectory()&&!(stat.isFile()&&stat.nlink===1))||
     paths.some(other=>contains(other,path)||contains(path,other)))throw Error('Overlapping or invalid storage');
  paths.push(path);
 }
}
// Hash directories too, including empty ones. Do not follow symlinks.
async function inventory(root){
 const entries=[];
 async function visit(path){
  const stat=await lstat(path);
  const name=relative(root,path).split(sep).join('/');
  if(stat.isDirectory()){
   if(name)entries.push([name,null]);
   for(const child of (await readdir(path)).sort()){
    if(!name&&child==='manifest.json')continue;
    await visit(join(path,child));
   }
  }else{
   if(!stat.isFile()||stat.nlink!==1)throw Error('Expected a regular private file');
   const digest=createHash('sha256');
   for await(const chunk of createReadStream(path))digest.update(chunk);
   entries.push([name,digest.digest('hex')]);
  }
 }
 await visit(root);
 return entries;
}
async function copy(source,target){
 await cp(source,target,{recursive:true,force:false,errorOnExist:true,filter:async path=>{
  const s=await lstat(path);
  if(!s.isDirectory()&&!(s.isFile()&&s.nlink===1))throw Error('Unexpected file type');
  return true;
 }});
}
function checkFiles(env){
 verifyPilotFiles(env,'web');
 verifyPilotFiles(env,'execution');
}
function paths(env,plan,dir){
 const result={...env};
 for(const k of sqlite)delete result[k];
 for(const k of plan.sqlite)result[k]=join(dir,'sqlite',k+'.sqlite');
 return result;
}
function integrity(file){
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  const rows=db.prepare('PRAGMA integrity_check').all();
  if(rows.length!==1||rows[0].integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
   throw Error('Invalid SQLite snapshot');
 }finally{db.close()}
}

// Native tools run inside the local dependency images. Only container
// IDs supplied for backup, or newly created by restore, ever reach exec/cp.
function docker(args,options={}){
 return execFileSync('docker',args,{encoding:'utf8',stdio:['pipe','pipe','pipe'],...options}).trim();
}
const run=(container,...args)=>docker(['exec',container,...args]);
const redis=container=>async command=>JSON.parse(run(container,'redis-cli','--json',...command.map(String)));
function checkKeyspace(container){
 const lines=run(container,'redis-cli','--raw','INFO','keyspace').split(/\r?\n/);
 if(lines.length!==2||lines[0]!=='# Keyspace'||!/^db0:keys=[1-9]\d*,/.test(lines[1]))
  throw Error('Expected an exclusive Redis DB0');
}
async function requireRoles(pool,roles){
 // pg_shdepend omits pinned roles, including the initial cluster owner (OID 10).
 const {rows}=await pool.query(`SELECT rolname FROM pg_roles WHERE left(rolname,3)<>'pg_' AND
  (oid=10 OR oid IN (SELECT refobjid FROM pg_shdepend WHERE refclassid='pg_authid'::regclass
    AND dbid=(SELECT oid FROM pg_database WHERE datname=current_database())))`);
 requireMatch(rows.map(row=>row.rolname).sort(),[...roles].sort(),'Unexpected database role inventory');
}
async function database(container,user,database,password,work,asRole){
 const port=docker(['port',container,'5432/tcp']).match(/^(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)$/m)?.[1];
 if(!port||!password)throw Error('Local PostgreSQL connection required');
 const pool=new Pool({host:'127.0.0.1',port:Number(port),user,database,password,connectionTimeoutMillis:5000,
  ...(asRole?{options:'-c role='+role.parse(asRole)}:{})});
 try{return await work(pool)}finally{await pool.end()}
}
async function pgArchive(container,user,database,dir,action){
 const root='/tmp/pilot-'+randomUUID(),temp=root+'/archive';
 const script=await readFile(new URL('./teaching-archive.sh',import.meta.url),'utf8');
 run(container,'mkdir','-m','700',root);
 try{
  if(action==='restore')docker(['cp',dir,container+':'+temp]);
  docker(['exec','-i','-e','PGUSER='+user,container,'sh','-s','--',action,database,temp],{input:script});
  if(action==='backup')docker(['cp',container+':'+temp,dir]);
 }finally{
  run(container,'sh','-ec','rm -f "$1/SHA256SUMS" "$1/teaching.dump"; if [ -d "$1" ]; then rmdir "$1"; fi; rmdir "$2"','sh',temp,root);
 }
}
function redisArchive(wallet,root){
 const temp='/tmp/pilot-'+randomUUID(),rdb=temp+'/dump.rdb';
 checkKeyspace(wallet);
 run(wallet,'mkdir','-m','700',temp);
 try{
  run(wallet,'sh','-ec','umask 077; exec redis-cli --rdb "$1"','sh',rdb);
  checkKeyspace(wallet);
  run(wallet,'redis-check-rdb',rdb);
  docker(['cp',wallet+':'+rdb,join(root,'dump.rdb')]);
 }finally{
  run(wallet,'rm','-f',rdb);
  run(wallet,'rmdir',temp);
 }
}
async function capture(root,plan,source,env,controls){
 const header=scope(plan,env);
 stage='source inventory';
 const {postgres,redis:wallet,user,database:db,files}=source;
 requireMatch(sqlite.filter(k=>env[k]).sort(),[...plan.sqlite].sort(),'SQLite inventory mismatch');
 requireMatch(Object.keys(files).sort(),[...plan.files].sort(),'File inventory mismatch');
 const inputs=[...plan.sqlite.map(k=>env[k]),...Object.values(files)];
 if(!inputs.every(isAbsolute))throw Error('Absolute local input required');
 await separate(root,[...inputs,...controls]);
 stage='source bindings';
 checkFiles(env);
 stage='Redis keyspace';
 await verifyPilotRedis(env,redis(wallet));
 await database(postgres,user,db,env.PILOT_PG_PASSWORD,async pool=>{
  stage='source PostgreSQL binding and roles';
  await verifyPilotDatabase(env,pool);
  await requireRoles(pool,plan.roles);
  stage='new output and PostgreSQL snapshot';
  await mkdir(root,{mode:0o700});
  const state=await databaseCheckpoint(pool);
  await write(join(root,'checkpoint.json'),JSON.stringify(state));
  await pgArchive(postgres,user,db,join(root,'postgres'),'backup');
  stage='resource file snapshot';
  await resourceArchive(pool,root,'capture');
  stage='Redis snapshot';
  redisArchive(wallet,root);
  stage='SQLite and file snapshots';
  await mkdir(join(root,'sqlite'),{mode:0o700});
  await mkdir(join(root,'files'),{mode:0o700});
  const saved=paths(env,plan,root);
  for(const key of plan.sqlite){
   const input=new DatabaseSync(env[key],{readOnly:true});
   try{await backup(input,saved[key])}finally{input.close()}
   integrity(saved[key]);
  }
  checkFiles(saved);
  for(const key of plan.files)await copy(files[key],join(root,'files',key));
  stage='post-backup checks';
  await verifyCheckpoint(pool,state);
  await resourceArchive(pool,root,'verify');
  await requireRoles(pool,plan.roles);
  await verifyPilotRedis(env,redis(wallet));
 });
 const data=JSON.stringify({header,entries:await inventory(root)});
 checkAge(plan);
 await write(join(root,'manifest.json'),data);
 return {digest:sha(data)};
}
async function verify(root,plan,digest,env){
 const header=scope(plan,env),manifest=join(root,'manifest.json');
 stage='manifest and digest';
 const file=await lstat(manifest);
 if(!file.isFile()||file.nlink!==1||!(await lstat(root)).isDirectory())throw Error('Invalid manifest');
 const bytes=await readFile(manifest);
 requireMatch(sha(bytes),id.parse(digest),'Wrong recovery digest');
 const saved=JSON.parse(bytes.toString());
 requireMatch(saved.header,header,'Wrong recovery scope');
 stage='archive inventory';
 requireMatch(await inventory(root),saved.entries,'Archive inventory mismatch');
 checkAge(plan);
}
// Rehearse the upgrade only on a second restore. The first database is
// checked again against the original plan, file set and checkpoint.
async function drillPair(pg,admin,password,db,staged,plan,env,checkpoint,rollback){
 const {liveVisitorSession}=await import('../server/teaching/market-operations.ts');
 const {schoolSyncStatus}=await import('../server/teaching/school-directory.ts');
 const {valid}=await import('../server/teaching/school-sessions.ts');
 const issuer=env.SKILL_SESSION_ISSUER;
 const current=new URL('../server/teaching/migrations/',import.meta.url);
 const candidate='upgrade_'+randomUUID().replaceAll('-','');
 const check=async(pool,release,state)=>{
  await verifyPilotDatabase(env,pool);
  await verifyTeachingRelease(pool,release);
  await verifyCheckpoint(pool,state,{requireAccess:true});
  await resourceArchive(pool,staged,'verify');
 };
 // Check both physical restores. A successful upgrade must never mask a
 // live session or duty in the older database selected during rollback.
 const coldStart=async(pool,relations)=>{
  const predicate=(table,where)=>relations&&!relations.has('teaching.'+table)?'0':
   `(SELECT count(*)::int FROM teaching.${table} s WHERE ${where})`;
  const {rows:[counts]}=await pool.query(`SELECT
   ${predicate('school_sessions',valid)} AS "validSessions",
   ${predicate('market_visitor_sessions',liveVisitorSession)} AS "validVisitorSessions",
   ${predicate('model_duties','teaching.model_permit(duty)')} AS "validModelGrants"`);
  if(Object.values(counts).some(n=>n!==0))throw Error('Restored access is still active');
  return counts;
 };
 stage='rollback migration and grant check';
 const source=await database(pg,admin,db,password,async pool=>{
  await check(pool,rollback,checkpoint);
  return migrationSource(pool);
 });
 stage='independent upgrade copy';
 await pgArchive(pg,admin,candidate,join(staged,'postgres'),'restore');
 const owner=await database(pg,admin,candidate,password,async pool=>{
  await check(pool,rollback,checkpoint);
  const {rows:[{name}]}=await pool.query("SELECT pg_get_userbyid(nspowner) AS name FROM pg_namespace WHERE nspname='teaching'");
  if(!plan.roles.includes(name))throw Error('Unapproved migration owner');
  // Do not migrate as the random restore administrator. Only the second
  // copy receives CREATE, no placeholder is ever given login privileges.
  await pool.query(`GRANT CREATE ON DATABASE "${candidate}" TO "${role.parse(name)}"`);
  return name;
 });
 stage='candidate schema and restored control checks';
 await database(pg,admin,candidate,password,pool=>upgradeTeachingStore(pool,env),owner);
 const report=await database(pg,admin,candidate,password,async pool=>{
  const upgraded=await databaseCheckpoint(pool);
  await check(pool,current,upgraded);
  stage='all source rows and sequences after upgrade';
  const migration=await verifyMigrationProjection(pool,source,checkpoint,upgraded);
  stage='restored session and duty checks';
  const {mode:directory}=await schoolSyncStatus(pool,issuer);
  const access=await coldStart(pool);
  const {rows:[counts]}=await pool.query(`SELECT
   (SELECT count(*)::int FROM teaching.model_orders WHERE completed_at IS NULL) AS "openModelOrders",
   (SELECT count(*)::int FROM teaching.school_holds WHERE active AND target='') AS "schoolWideHolds",
   (SELECT count(*)::int FROM teaching.school_holds WHERE active) AS "activeHolds"`);
  return {rollbackCheckpoint:sha(JSON.stringify(checkpoint)),upgradedCheckpoint:sha(JSON.stringify(upgraded)),directory,migration,...access,...counts};
 });
 stage='final rollback check';
 await database(pg,admin,db,password,async pool=>{
  await check(pool,rollback,checkpoint);
  await coldStart(pool,source.relations);
 });
 return report;
}
async function restore(root,plan,digest,target,env,drill){
 const startedAt=new Date().toISOString();
 await verify(root,plan,digest,env);
 // Stage a private copy. Verify again before invoking any database tools.
 stage='new staging directory';
 await separate(target,[root]);
 await mkdir(target,{mode:0o700});
 const staged=join(target,'restored');
 await copy(root,staged);
 await verify(staged,plan,digest,env);
 stage='restored SQLite checks';
 const saved=paths(env,plan,staged);
 for(const key of plan.sqlite)integrity(saved[key]);
 checkFiles(saved);
 const db='pilot_'+randomUUID().replaceAll('-','');
 const admin='restore_'+randomUUID().replaceAll('-','');
 const password=randomUUID(),created=[];
 function create(args){
  const container=id.parse(docker(['create','--pull=never','--rm',...args],{env:{...process.env,POSTGRES_PASSWORD:password}}));
  created.push(container);
  return container;
 }
 async function start(container,ready){
  docker(['start',container]);
  for(let i=0;i<60;i++){
   try{if(ready())return}catch{}
   await delay(500);
  }
  throw Error('Recovery dependency not ready');
 }
 try{
  stage='new Redis and binding';
  const wallet=create(['--network','none','redis:7-alpine','redis-server','--save','']);
  docker(['cp',join(staged,'dump.rdb'),wallet+':/data/dump.rdb']);
  await start(wallet,()=>run(wallet,'redis-cli','PING')==='PONG');
  run(wallet,'redis-check-rdb','/data/dump.rdb');
  await verifyPilotRedis(env,redis(wallet));
  stage='new PostgreSQL, checkpoint and binding';
  const pg=create(['-p','127.0.0.1::5432','-e','POSTGRES_USER='+admin,'-e','POSTGRES_PASSWORD','postgres:16-alpine']);
  await start(pg,()=>run(pg,'pg_isready','-h','127.0.0.1','-U',admin).includes('accepting connections'));
  await database(pg,admin,'postgres',password,async pool=>{
   for(const name of plan.roles){
    // Names have already passed the restricted role grammar. Never import
    // login credentials, memberships, role settings or cluster privileges.
    await pool.query(`CREATE ROLE "${name}" NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
   }
  });
  await pgArchive(pg,admin,db,join(staged,'postgres'),'restore');
  const checkpoint=await json(join(staged,'checkpoint.json'));
  if(drill){
   const checks=await drillPair(pg,admin,password,db,staged,plan,env,checkpoint,drill.rollback);
   await verifyPilotRedis(env,redis(wallet));
   stage='drill cleanup';
   while(created.length){
    docker(['rm','-fv',created.at(-1)]);
    created.pop();
   }
   stage='recovery evidence';
   checkAge(plan);
   const now=Date.now(),schoolId=pilotIdentity(env).schoolId;
   const scope={schoolId,release:drill.release,configVersion:drill.configVersion??plan.configVersion,digest};
   return verifyRecoveryEvidence({kind:'pilot-recovery-v1',...scope,...checks,batch:plan.batch,
    rollbackRelease:plan.release,rollbackConfigVersion:plan.configVersion,
    frozenAt:plan.frozenAt,startedAt,completedAt:new Date(now).toISOString(),
    elapsedMs:now-Date.parse(startedAt),sqliteCount:plan.sqlite.length,fileSets:plan.files.length},
    {...scope,maxAgeSeconds:plan.maxAgeSeconds,maxRestoreSeconds:plan.maxAgeSeconds},now);
  }
  const {externalFiles}=await database(pg,admin,db,password,async pool=>{
   await verifyCheckpoint(pool,checkpoint);
   await verifyPilotDatabase(env,pool);
   stage='restored resource originals';
   return resourceArchive(pool,staged,'verify');
  });
  let originalsDatabase;
  if(externalFiles){
   stage='isolated database copy for external originals';
   originalsDatabase='originals_'+randomUUID().replaceAll('-','');
   await pgArchive(pg,admin,originalsDatabase,join(staged,'postgres'),'restore');
   await database(pg,admin,originalsDatabase,password,async pool=>{
    await verifyCheckpoint(pool,checkpoint);
    await verifyPilotDatabase(env,pool);
    await materializeResourceArchive(pool,staged);
   });
  }
  checkAge(plan);
  return {postgres:pg,redis:wallet,database:db,admin,originalsDatabase};
 }catch(error){
  for(const container of created){
   try{docker(['rm','-fv',container])}catch{console.error('Inspect temporary container',container)}
  }
  throw error;
 }
}

async function main(){
 const [action,planFile,directory,extra,target,previous,release]=process.argv.slice(2);
 const plan=planSchema.parse(await json(planFile));
 const dir=resolve(directory);
 if(action==='backup'&&process.argv.length===6){
  console.log(JSON.stringify(await capture(dir,plan,sourceSchema.parse(await json(extra)),process.env,[planFile,extra])));
 }else if(action==='verify'&&process.argv.length===6){
  await verify(dir,plan,extra,process.env);
  console.log(JSON.stringify({archiveVerified:true}));
 }else if(action==='restore'&&process.argv.length===7){
  console.log(JSON.stringify(await restore(dir,plan,extra,resolve(target),process.env)));
 }else if(action==='drill'&&[9,10].includes(process.argv.length)){
  if(!schoolLoginConfig(process.env)||!previous||!target)throw Error('School and rollback release required');
  const drill={release:releaseId.parse(release),rollback:pathToFileURL(resolve(previous)+sep),
   configVersion:label.optional().parse(process.argv[9])};
  console.log(JSON.stringify(await restore(dir,plan,extra,resolve(target),process.env,drill)));
 }else throw Error('Invalid recovery arguments');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main().catch(()=>{
 // Never print input, environment, Docker diagnostics or student data.
 console.error('Pilot recovery failed during '+stage+'. Keep incomplete directories separate.');
 process.exitCode=1;
});
