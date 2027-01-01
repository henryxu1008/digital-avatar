import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {access,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {Pool} from 'pg';
import {promisify} from 'node:util';
import {GenericContainer,Wait} from 'testcontainers';
import {recoveryIdentity} from '../deploy/pilot-recovery.mjs';
import {verifyRecoveryEvidence} from '../deploy/pilot-recovery-evidence.mjs';
import {configureSchoolSync,applySchoolFeed} from '../server/teaching/school-directory.ts';
import {controlSchool} from '../server/teaching/school-controls.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {parseExecutionConfig,pilotIdentity} from '../server/deployment-config.mjs';
import {executionService} from '../server/execution-store.mjs';
import {executionSite,initializePilotDatabase,initializePilotFiles,initializePilotRedis} from '../server/pilot-isolation.mjs';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {migrate} from '../server/teaching/db.ts';
import {studioCardDecksReady} from '../server/teaching/studio-upgrade.ts';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {resourceObjectKey,sha256} from '../server/teaching/resource-file-store.ts';
import {clearFileConfig,isolatedMinio} from './resource-files-minio.mjs';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';
import {recoveryMarket,checkRecoveryMarket,readRestoredMarket} from './pilot-recovery-market.mjs';

const exec=promisify(execFile);
const school={SCHOOL_OIDC_ISSUER:'https://identity.school-a.test',SCHOOL_OIDC_CLIENT_ID:'campus-web',
 SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};

test('recovery headers retain the original pilot digest and distinguish OIDC subject namespaces',()=>{
 const env={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'school-a',PILOT_BINDING_KEY:randomUUID(),
  PLATFORM_ORIGIN:'https://school-a.test',SKILL_SESSION_ISSUER:'school-a'};
 const identity=pilotIdentity(env),site=executionSite({...identity,key:env.PILOT_BINDING_KEY});
 const old=createHash('sha256').update(JSON.stringify([identity,site])).digest('hex');
 assert.equal(recoveryIdentity(env),old);
 const active={...env,...school},digest=recoveryIdentity(active);
 assert.notEqual(digest,old);
 assert.notEqual(recoveryIdentity({...active,SCHOOL_OIDC_ISSUER:'https://other.test'}),digest);
 assert.notEqual(recoveryIdentity({...active,SCHOOL_OIDC_CLIENT_ID:'another-client'}),digest);
 assert.equal(recoveryIdentity({...active,SCHOOL_OIDC_CLIENT_SECRET:randomUUID()}),digest);
 assert.throws(()=>recoveryIdentity({...active,SCHOOL_OIDC_CLIENT_ID:''}));
});

test('pair one frozen school across PostgreSQL, Redis, SQLite WAL and objects, restore only into new targets',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pilot restore-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const {pool,container}=await teachingDatabase(t);
 const prior=await installTeachingRelease(t,pool,46),rollback=fileURLToPath(prior);
 await migrateStudio(pool);
 const wallet=await new GenericContainer('redis:7-alpine')
  .withCommand(['redis-server','--appendonly','yes','--repl-diskless-sync-delay','0'])
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>wallet.stop());
 const redis=async command=>{
  const {output,exitCode}=await wallet.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 };
 const env={
  ...school,
  PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'school-a',PILOT_BINDING_KEY:randomUUID(),
  PLATFORM_ORIGIN:'https://school-a.test',SKILL_SESSION_ISSUER:'school-a',SKILL_SESSION_AUDIENCE:'test',
  SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),PILOT_OPENAI_PROJECT_ID:'proj_school_a',
  MEMORY_DB:join(root,'memory.sqlite'),SKILL_EXECUTION_DB:join(root,'execution.sqlite'),
  SERVICE_SHARING_DB:join(root,'market.sqlite'),SERVICE_SHARING_ENCRYPTION_KEY:randomUUID(),
  SKILL_EXECUTION_TOKENS:JSON.stringify({admin:randomUUID()}),SKILL_EXECUTION_ADMINS:'["admin"]',
  PILOT_PG_PASSWORD:container.getPassword()
 };
 await initializePilotDatabase(env,pool,prior);
 await pool.query(`
  CREATE ROLE runtime LOGIN;
  CREATE ROLE daily_auditor LOGIN;
  GRANT USAGE ON SCHEMA teaching,pilot TO runtime,daily_auditor;
  GRANT SELECT ON pilot.binding TO runtime;
  GRANT SELECT(school_id,issuer,origin,project_id) ON pilot.binding TO daily_auditor;
  GRANT SELECT,UPDATE ON teaching.schools TO runtime;
  GRANT SELECT ON teaching.studio_provider_calls TO daily_auditor;`);
 const iss=env.SKILL_SESSION_ISSUER;
 const accounts=['S001','S002','T001','A001'].map(id=>({id,name:'Test',enabled:true,oidcSubject:'sub-'+id,
  role:id==='A001'?'管理端':id==='T001'?'教师端':'学生端',...(id==='A001'?{oidcPermissions:['products:manage']}:{})}));
 await replaceRoster(pool,{iss,timeZone:'UTC',revision:1,accounts,classes:[],courses:[]});
 await configureSchoolSync(pool,iss,{maxAgeSeconds:3600,ticket:'CHG-100'});
 await applySchoolFeed(pool,iss,{kind:'snapshot',revision:2,iss,issuedAt:new Date(Date.now()-1000).toISOString(),
  accounts,classes:[],courses:[]});
 clearFileConfig();
 const actor={iss,sub:'S001',role:'学生端',courseIds:[]};
 async function upload(text){
  const bytes=Buffer.from(text),digest=sha256(bytes);
  const {fileId}=await beginResourceFile(pool,actor,randomUUID(),{purpose:'knowledge',name:'private-material.txt',size:bytes.length,sha256:digest});
  await putResourcePart(pool,actor,fileId,0,digest,bytes);
  await completeResourceFile(pool,actor,fileId);
  return fileId;
 }
 const pgOriginal=await upload('database-original');
 await controlSchool(pool,iss,{scope:'account',accountId:'S002',action:'suspend',ticket:'INC-1'});
 const original=(await pool.query('SELECT source_digest FROM teaching.schools')).rows[0].source_digest;
 await pool.query('CREATE ROLE duty LOGIN; GRANT USAGE ON SCHEMA teaching TO duty');
 await pool.query(`INSERT INTO teaching.model_duties
   (iss,principal,principal_oid,permission,ticket,until_at,database_oid,relation_oid)
   SELECT $1,rolname,oid,'view','CHG-101',clock_timestamp()+interval '1 hour',
    (SELECT oid FROM pg_database WHERE datname=current_database()),'teaching.model_duties'::regclass::oid
    FROM pg_roles WHERE rolname='duty'`,[iss]);
 assert.equal((await pool.query('SELECT teaching.model_permit(duty) AS ok FROM teaching.model_duties')).rows[0].ok,true);
 await initializePilotRedis(env,redis);
 initializePilotFiles(env,'web');
 initializePilotFiles(env,'execution');
 executionService(parseExecutionConfig(env).options).close();
 const execution=new DatabaseSync(env.SKILL_EXECUTION_DB);
 try{
  execution.prepare("INSERT INTO tasks(id,owner,status) VALUES('run-1','S001','已完成')").run();
  execution.prepare("INSERT INTO task_inputs(taskId,fileId,sha256) VALUES('run-1','file-1',?)").run(sha256('workspace'));
 }finally{execution.close()}
 const memory=new DatabaseSync(env.MEMORY_DB);
 try{
  memory.exec("PRAGMA journal_mode=WAL; CREATE TABLE marker(v TEXT); INSERT INTO marker VALUES ('with WAL')");
  const market=await recoveryMarket(pool,env,redis);
  const objects=join(root,'objects'),archive=join(root,'backup'),target=join(root,'target');
  await mkdir(objects);
  await writeFile(join(objects,'证据.txt'),'sample');
  const planFile=join(root,'plan.json'),sourceFile=join(root,'sources.json');
  const plan={batch:randomUUID(),frozenAt:new Date().toISOString(),maxAgeSeconds:3600,
   release:'release-1',configVersion:'config-2',roles:[container.getUsername(),'runtime','daily_auditor','duty'],
   files:['objects'],sqlite:['MEMORY_DB','SERVICE_SHARING_DB','SKILL_EXECUTION_DB']};
  const source={postgres:container.getId(),redis:wallet.getId(),database:container.getDatabase(),
   user:container.getUsername(),files:{objects}};
  await writeFile(sourceFile,JSON.stringify(source));
  const platform=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|SYSTEMROOT|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|DOCKER_HOST|DOCKER_CONTEXT|DOCKER_CONFIG)$/i.test(k)));
  const run=async(action,args,change={},vars={},directory=archive)=>{
   await writeFile(planFile,JSON.stringify({...plan,...change}));
   const {stdout}=await exec(process.execPath,['--experimental-strip-types','deploy/pilot-recovery.mjs',
    action,planFile,directory,...args],{env:{...platform,...env,...vars}});
   return JSON.parse(stdout);
  };
  const reject=(operation,stage='')=>assert.rejects(operation,e=>e.code===1&&/Pilot recovery failed/.test(e.stderr)
   &&e.stderr.includes(stage)&&!e.stderr.includes(env.PILOT_BINDING_KEY));
  await reject(run('backup',[sourceFile],{sqlite:['MEMORY_DB']}));
  await reject(run('backup',[sourceFile],{sqlite:['SKILL_EXECUTION_DB']}),'source inventory');
  for(const files of [{objects:planFile},{objects:sourceFile},{objects:env.MEMORY_DB},
   {objects,duplicate:objects},{objects,nested:join(objects,'证据.txt')}]){
   await writeFile(sourceFile,JSON.stringify({...source,files}));
   await reject(run('backup',[sourceFile],{files:Object.keys(files)}),'source inventory');
  }
  await writeFile(sourceFile,JSON.stringify(source));
  await reject(run('backup',[sourceFile],{},{PILOT_SCHOOL_ID:'school-b'}));
  await reject(run('backup',[sourceFile],{roles:plan.roles.slice(0,-1)}),'roles');
  await reject(run('backup',[sourceFile],{roles:[...plan.roles,'pg_monitor']}),'arguments');
  const db1=(...args)=>wallet.exec(['redis-cli','-n','1',...args]);
  assert.equal((await db1('SET','other-school','private')).output.trim(),'OK');
  await reject(run('backup',[sourceFile]),'keyspace');
  assert.equal((await db1('GET','other-school')).output.trim(),'private');
  assert.equal((await db1('DEL','other-school')).output.trim(),'1');
  // In the disposable fixture deny only snapshot transfer, after source
  // checks have succeeded. The incomplete package must stay unusable.
  const incomplete=join(root,'incomplete');
  await redis(['ACL','SETUSER','default','-sync','-psync']);
  try{await reject(run('backup',[sourceFile],{},{},incomplete),'Redis snapshot')}
  finally{await redis(['ACL','SETUSER','default','+sync','+psync'])}
  await assert.rejects(access(join(incomplete,'manifest.json')),e=>e.code==='ENOENT');
  const imageIndex=process.argv.indexOf('--with-minio');
  const s3=imageIndex<0?undefined:await isolatedMinio(t,process.argv[imageIndex+1]);
  const remote=s3?await upload('external-original'):undefined;
  if(s3)await reject(run('backup',[sourceFile],{},{},join(root,'missing-bucket')),'resource file snapshot');
  const {digest}=await run('backup',[sourceFile],{},s3?.config);
  const inventory=await readFile(join(archive,'resource-files','inventory.ndjson'),'utf8');
  assert.ok(inventory.includes(pgOriginal));
  assert.doesNotMatch(inventory,/private-material|S001|database-original|external-original/);
  if(s3){
   assert.ok(inventory.includes(remote));
   await s3.client.removeObject(s3.bucket,resourceObjectKey(iss,remote,0));
   await reject(run('backup',[sourceFile],{},s3.config,join(root,'missing-original')),'resource file snapshot');
   clearFileConfig();
  }
  for(const db of [container,wallet]){
   const temporary=await db.exec(['find','/tmp','-name','pilot-*']);
   assert.equal(temporary.exitCode,0);
   assert.equal(temporary.output.trim(),'');
  }
  await reject(run('backup',[sourceFile]));
  const manifest=await readFile(join(archive,'manifest.json'),'utf8');
  for(const value of Object.values(env).filter(v=>v.length>10))assert.ok(!manifest.includes(value));
  assert.equal((await run('verify',[digest])).archiveVerified,true);
  await reject(run('verify',[digest],{},{SCHOOL_OIDC_CLIENT_ID:'different'}),'manifest');
  const restore=(change,vars)=>run('restore',[digest,target],change,vars);
  for(const change of [{batch:'other'},{configVersion:'wrong'},{release:'old'},{files:[]},{roles:['runtime']}])
   await reject(restore(change),'manifest');
  for(const frozenAt of ['2020-01-01T00:00:00Z','2099-01-01T00:00:00Z'])
   await reject(restore({frozenAt}),'window');
  for(const key of ['SKILL_SESSION_ISSUER','PILOT_SCHOOL_ID','PILOT_OPENAI_PROJECT_ID','PILOT_BINDING_KEY'])
   await reject(restore({},{[key]:env[key]+'2'}),'manifest');
  await reject(run('restore',['0'.repeat(64),target]));
  await reject(run('restore',[digest,join(archive,'nested')]),'staging');
  await writeFile(join(archive,'manifest.json'),manifest+' ');
  await reject(restore(),'manifest');
  await writeFile(join(archive,'manifest.json'),manifest);
  const rdb=join(archive,'dump.rdb'),keep=join(root,'current.rdb');
  await rename(rdb,keep);
  await reject(restore(),'inventory');
  await redis(['SET','wallet:units:S001',9999]);
  await wallet.exec(['redis-cli','SAVE']);
  await exec('docker',['cp',wallet.getId()+':/data/dump.rdb',rdb]);
  await reject(restore(),'inventory');
  await rename(keep,rdb);
  const file=join(archive,'files','objects','证据.txt');
  await writeFile(file,'tampered');
  await reject(restore());
  await writeFile(file,'sample');
  await assert.rejects(access(target),e=>e.code==='ENOENT');
  const result=await restore();
  for(const key of ['postgres','redis']){
   assert.match(result[key],/^[a-f0-9]{64}$/);
   assert.ok(![source.postgres,source.redis].includes(result[key]));
   t.after(()=>exec('docker',['stop',result[key]]));
  }
  const restored=join(target,'restored');
  const inputs=new DatabaseSync(join(restored,'sqlite','SKILL_EXECUTION_DB.sqlite'),{readOnly:true});
  try{
   assert.equal(inputs.prepare("SELECT sha256 FROM task_inputs WHERE taskId='run-1' AND fileId='file-1'").get().sha256,sha256('workspace'));
  }finally{inputs.close()}
  const db=new DatabaseSync(join(restored,'sqlite','MEMORY_DB.sqlite'),{readOnly:true});
  try{assert.equal(db.prepare('SELECT v FROM marker').get().v,'with WAL')}finally{db.close()}
  assert.equal(await readFile(join(restored,'files','objects','证据.txt'),'utf8'),'sample');
  const sql=async text=>(await exec('docker',['exec',result.postgres,'psql','-XAtq','-U',result.admin,
   '-d',result.database,'-v','ON_ERROR_STOP=1','-c',text])).stdout.trim();
  await checkRecoveryMarket(restored,market,sql,async(...cmd)=>(await exec('docker',
   ['exec',result.redis,'redis-cli','--raw',...cmd])).stdout.trim());
  assert.equal(await sql('SET ROLE runtime; SELECT source_digest FROM teaching.schools'),original);
  assert.equal(await sql(`SELECT convert_from(bytes,'UTF8') FROM teaching.resource_file_parts WHERE file_id='${pgOriginal}'`),'database-original');
  if(s3){
   assert.equal(await sql(`SELECT bytes IS NULL FROM teaching.resource_file_parts WHERE file_id='${remote}'`),'t');
   assert.match(result.originalsDatabase,/^originals_[0-9a-f]{32}$/);
   const loaded=await exec('docker',['exec',result.postgres,'psql','-XAtq','-U',result.admin,
    '-d',result.originalsDatabase,'-v','ON_ERROR_STOP=1','-c',
    `SELECT convert_from(bytes,'UTF8') FROM teaching.resource_file_parts p JOIN teaching.resource_files f
     ON f.iss=p.iss AND f.id=p.file_id WHERE file_id='${remote}' AND backend='pg'`]);
   assert.equal(loaded.stdout.trim(),'external-original');
  }else assert.equal(result.originalsDatabase,undefined);
  assert.equal(await sql('SET ROLE daily_auditor; SELECT school_id,issuer,origin,project_id FROM pilot.binding'),
   [env.PILOT_SCHOOL_ID,env.SKILL_SESSION_ISSUER,env.PLATFORM_ORIGIN,env.PILOT_OPENAI_PROJECT_ID].join('|'));
  await assert.rejects(sql('SET ROLE daily_auditor; SELECT tag FROM pilot.binding'),/permission denied/);
  await assert.rejects(sql('SET ROLE daily_auditor; SELECT * FROM teaching.schools'),/permission denied/);
  assert.equal(await sql(`SELECT count(*) FROM pg_roles WHERE rolname IN ('teaching_test','runtime','daily_auditor')
   AND NOT (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
   AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid)`),'3');
  assert.equal((await exec('docker',['exec',result.redis,'redis-cli','GET','wallet:units:S001'])).stdout.trim(),'1234');
  assert.equal(await redis(['GET','wallet:units:S001']),'9999');
  await reject(restore());
  const release='1'.repeat(40),drill=join(root,'drill');
  await reject(run('drill',[digest,drill,'server/teaching/migrations','wrong']),'arguments');
   const report=await run('drill',[digest,drill,rollback,release,'config-3']);
   assert.equal(report.rollbackConfigVersion,plan.configVersion);
   assert.equal(report.configVersion,'config-3');
   verifyRecoveryEvidence(report,{schoolId:env.PILOT_SCHOOL_ID,release,configVersion:'config-3',
   digest,maxAgeSeconds:3600,maxRestoreSeconds:3600});
  assert.equal(report.activeHolds,1);
  assert.equal(report.schoolWideHolds,0);
  assert.equal(report.batch,plan.batch);
  assert.equal(report.sqliteCount,3);
  assert.equal(report.migration.from,46);
  assert.equal(report.migration.to,78);
  assert.ok(report.migration.tables>100);
  assert.ok(report.migration.rows>50);
  assert.equal(report.validVisitorSessions,0);
  assert.throws(()=>verifyRecoveryEvidence({...report,validVisitorSessions:1},{schoolId:env.PILOT_SCHOOL_ID,
   release,configVersion:'config-3',digest,maxAgeSeconds:3600,maxRestoreSeconds:3600}));
  assert.equal(report.fileSets,1);
  assert.equal(report.rollbackRelease,plan.release);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.school_sessions')).rows[0].n,3);
  assert.equal((await pool.query('SELECT teaching.model_permit(duty) AS ok FROM teaching.model_duties')).rows[0].ok,true);
  assert.equal(await sql('SET ROLE runtime; SELECT source_digest FROM teaching.schools'),original);
  // The separate drill already verified rollback of the untouched frozen
  // database. Now upgrade this disposable restored clone to exercise the
  // current read API against the original receipt, not newly generated data.
  const port=Number((await exec('docker',['port',result.postgres,'5432/tcp'])).stdout.trim().split(':').at(-1));
  assert.ok(Number.isInteger(port)&&port>0&&port<65536);
  const restoredPassword=randomUUID();
  await sql(`ALTER ROLE "${result.admin}" PASSWORD '${restoredPassword}'`);
  const restoredPool=new Pool({host:'127.0.0.1',port,user:result.admin,password:restoredPassword,database:result.database,connectionTimeoutMillis:5000});
  try{
   // The archived original must remain at 046, without the new card-deck
   // ledger guard, until we explicitly upgrade this disposable clone.
   assert.equal((await restoredPool.query('SELECT max(version) AS version FROM teaching.migrations')).rows[0].version,46);
   assert.equal(await studioCardDecksReady(restoredPool),false);
   await migrate(restoredPool);
   assert.equal(await studioCardDecksReady(restoredPool),true);
   await applySchoolFeed(restoredPool,iss,{kind:'snapshot',iss,revision:3,issuedAt:new Date().toISOString(),accounts,classes:[],courses:[]});
   await readRestoredMarket(restoredPool,{...env,SERVICE_SHARING_DB:join(restored,'sqlite','SERVICE_SHARING_DB.sqlite')},async command=>{
    const reply=await exec('docker',['exec',result.redis,'redis-cli','--json',...command.map(String)]);
    return JSON.parse(reply.stdout);
   },market);
  }finally{await restoredPool.end()}
  if(process.env.P6_DRILL_REPORT)await writeFile(process.env.P6_DRILL_REPORT,JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});
  t.diagnostic('Isolated joint drill elapsed '+report.elapsedMs+' ms. '+JSON.stringify(report.migration));
 }finally{memory.close()}
});
