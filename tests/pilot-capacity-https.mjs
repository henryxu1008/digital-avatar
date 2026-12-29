// Only for the ephemeral, loopback-only namespace provisioned by the
// isolated launcher. Never read database, service or model settings from CLI.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstatSync,readdirSync} from 'node:fs';
import {Pool} from 'pg';
import {readBuildMode} from '../server/build-profile.mjs';
import {parseExecutionConfig,parseWebConfig,pilotRelease} from '../server/deployment-config.mjs';
import {initializePilotFiles,pilotStores,verifyPilotFiles} from '../server/pilot-isolation.mjs';
import {createProductionServer} from '../server/production.mjs';
import {createExecutionServer} from '../server/skill-execution-service.mjs';
import {migrate} from '../server/teaching/db.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestClient} from './teaching-test-client.mjs';
import {runCapacity} from './pilot-capacity-run.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';

assert.equal(process.platform,'linux');
assert.deepEqual(readdirSync('/sys/class/net'),['lo'],'Run only in the isolated loopback namespace');
assert.ok(lstatSync('/tmp/isolated-pilot',{throwIfNoEntry:false})?.isFile(),'Missing isolated pilot marker');
assert.ok(!lstatSync('/var/run/docker.sock',{throwIfNoEntry:false}),'Do not mount the Docker socket');
assert.ok(process.env.NODE_EXTRA_CA_CERTS&&process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0','Trusted test CA required');
process.umask(0o077);

const origin='https://127.0.0.1';
const schoolMode=process.env.PILOT_CAPACITY_AUTH==='school';
const site={PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'synthetic',PILOT_BINDING_KEY:randomUUID(),
 ...(schoolMode?{PILOT_TARGET:'isolated',PILOT_ENVIRONMENT:'simulation',PILOT_RELEASE:'a'.repeat(40),PILOT_CONFIG_VERSION:'test-1'}:{}),
 PLATFORM_ORIGIN:origin,SKILL_SESSION_ISSUER:teachingSnapshot().iss};
const env={...site,HOST:'127.0.0.1',PORT:'4310',SKILL_ALLOWED_ORIGIN:origin,
 ...(schoolMode?{SCHOOL_OIDC_ISSUER:'https://idp.invalid',SCHOOL_OIDC_CLIENT_ID:'synthetic',
  SCHOOL_OIDC_CLIENT_SECRET:randomUUID()}:{}),
 TEACHING_DATABASE_URL:'postgres://classroom:synthetic-pg-pass@127.0.0.1:5432/classroom',
 SKILL_REDIS_URL:origin+':8443',SKILL_REDIS_TOKEN:'synthetic-redis-token-for-private-test-only',
 SKILL_SESSION_AUDIENCE:'teaching-test',SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),
 SKILL_EXECUTION_URL:'http://127.0.0.1:4315',TEACHING_REQUIRED:'true',STUDIO_BATCH_ENABLED:'false'};
const executionEnv={...site,PORT:'4315',SKILL_EXECUTION_DB:'/tmp/execution-'+randomUUID()+'.sqlite',
 SKILL_EXECUTION_TOKENS:JSON.stringify({T001:randomUUID()})};

const pool=new Pool({connectionString:env.TEACHING_DATABASE_URL,connectionTimeoutMillis:5000});
const servers=[];
async function listen(server,port){
 servers.push(server);
 server.listen(port,'127.0.0.1');
 await once(server,'listening');
}
async function setup(){
 const mode=await readBuildMode(undefined,true);
 assert.equal(mode,'campus');
 const web=parseWebConfig(env,mode),execution=parseExecutionConfig(executionEnv);
 // Refuse even an already migrated database, before the first write.
 const {rows}=await pool.query(`SELECT current_database()='classroom' AND current_user='classroom'
  AND NOT EXISTS(SELECT FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public'))
  AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace)
  AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace) AS fresh`);
 assert.equal(rows[0].fresh,true,'Requires a fresh, empty classroom database');
 await migrate(pool);
 await pilotStores(env,{pool,initialize:true});
 initializePilotFiles(executionEnv,'execution');
 verifyPilotFiles(executionEnv,'execution');
 await listen(createExecutionServer(execution.options),execution.port);
 // The execution process validates its school binding on /healthz. This
 // container has no Docker socket and does not claim execution readiness.
 if(schoolMode)env.TEACHING_DATABASE_URL=await pilotRuntime(pool,env.TEACHING_DATABASE_URL);
 await pilotStores(env,{ready:false});
 const ids=await seedTeaching(pool);
 await listen(createProductionServer({env}),web.port);
 // This measures steady-state classes after sign-in. The browser suite
 // exercises the actual provider. Never contact an IdP during load tests.
 const sessions=new Map();
 async function openSessions(accounts,signal){
  for(const {id,oidcSubject} of accounts){
   const {sessionId}=await createSchoolSession(pool,env.SKILL_SESSION_ISSUER,oidcSubject,3600);
   const cookie='__Host-school-session='+sessionId;
   const result=await fetch(origin+'/api/school/session',{headers:{cookie},redirect:'error',signal});
   assert.equal(result.status,200);
   const {authenticated,sessionTag}=await result.json();
   assert.ok(authenticated&&sessionTag);
   sessions.set(id,{cookie,'x-school-session':sessionTag});
  }
  return sessions.size;
 }
 const sessionHeaders=schoolMode?sub=>{assert.ok(sessions.has(sub));return sessions.get(sub)}:undefined;
 const {httpsRequest}=teachingTestClient({...ids,origin,env,sessionHeaders});
 // Only a public deployment label is accepted from the measurement host.
 // Nothing in this label selects a destination, credential or data store.
 const releaseTag=process.env.PILOT_CAPACITY_TAG||pilotRelease(site)?.tag;
 if(schoolMode)assert.match(releaseTag,/^[a-f0-9]{64}$/);
 return {...ids,pool,request:httpsRequest,openSessions:schoolMode?openSessions:undefined,releaseTag};
}

try{
 await runCapacity(setup);
}finally{
 for(const server of servers.reverse()){
  await new Promise(resolve=>server.close(resolve));
  await server.teachingClosed;
 }
 await pool.end();
}
