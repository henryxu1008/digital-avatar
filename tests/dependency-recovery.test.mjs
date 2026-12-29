import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import getPort from 'get-port';
import {createPostgresBackend,withBackend} from 'bullmq';
import {parse} from 'yaml';
import {redisClient} from '../server/skill-gateway.mjs';
import {teachingHttp} from '../server/teaching/http.ts';
import {inTransaction,migrate} from '../server/teaching/db.ts';
import {queueRewards} from '../server/teaching/experiment-rewards.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {studioDigestInput,studioPlanInput} from '../shared/studio-batch.mjs';
import {seedTeaching} from './teaching-fixture.ts';

const source=readFileSync(new URL('../deploy/compose.dependencies.yaml',import.meta.url),'utf8');
const names=['postgres','redis','redis-http'];
const volumes=['postgres_data','redis_data'];
const ownerLabel='digital-avatar.dependency-test';
const projectLabel='com.docker.compose.project';

function dependencies(){
 const spec=parse(source,{merge:true});
 // Refuse external networks, host mounts, fixed resource names and shared
 // PID namespaces before passing this file to a real Compose project.
 assert.deepEqual(Object.keys(spec).sort(),['services','volumes','x-health','x-service']);
 assert.deepEqual(spec.volumes,{postgres_data:null,redis_data:null});
 assert.deepEqual(Object.keys(spec.services).sort(),names);
 for(const service of Object.values(spec.services)){
  for(const key of Object.keys(service))assert.ok([
   'init','restart','stop_grace_period','image','environment','ports','volumes','command','healthcheck','depends_on'
  ].includes(key),key);
  assert.equal(service.init,true);
  assert.equal(service.restart,'unless-stopped');
  assert.equal(service.healthcheck.test[0],'CMD-SHELL');
 }
 const {postgres,redis,'redis-http':http}=spec.services;
 assert.equal(postgres.image,'postgres:16-alpine');
 assert.equal(redis.image,'redis:7-alpine');
 assert.match(http.image,/^hiett\/serverless-redis-http@sha256:[a-f0-9]{64}$/);
 assert.deepEqual(postgres.volumes,['postgres_data:/var/lib/postgresql/data']);
 assert.deepEqual(redis.volumes,['redis_data:/data']);
 assert.equal(http.volumes,undefined);
 assert.equal(redis.ports,undefined);
 for(const [service,target,port] of [[postgres,5432,'${DA_POSTGRES_PORT:-15432}'],[http,80,'${DA_REDIS_HTTP_PORT:-18080}']]){
  assert.deepEqual(service.ports,[{host_ip:'127.0.0.1',published:port,target}]);
 }
 assert.match(postgres.environment.POSTGRES_PASSWORD,/^\$\{DA_POSTGRES_PASSWORD:\?/);
 assert.match(redis.environment.REDISCLI_AUTH,/^\$\{DA_REDIS_PASSWORD:\?/);
 assert.match(http.environment.SRH_TOKEN,/^\$\{DA_REDIS_HTTP_TOKEN:\?/);
 assert.match(redis.command.join(' '),/appendonly yes\s+appendfsync always/);
 assert.equal(http.depends_on.redis.condition,'service_healthy');
 return spec;
}

test('dependency reference uses isolated volumes, authenticated loopback services and automatic restart',()=>{
 dependencies();
});

function testNetwork(labels,subnet){
 if(subnet===undefined)return {labels};
 assert.match(subnet,/^10\.(?:0|[1-9]\d?|1\d\d|2[0-4]\d|25[0-5])\.(?:0|[1-9]\d?|1\d\d|2[0-4]\d|25[0-5])\.0\/24$/,
  'DA_TEST_SUBNET must be an unused 10.x.x.0/24 range');
 return {labels,ipam:{config:[{subnet}]}};
}

test('optional test subnet is restricted to one private /24',()=>{
 assert.deepEqual(testNetwork({}),{labels:{}});
 assert.deepEqual(testNetwork({},'10.0.255.0/24').ipam.config,[{subnet:'10.0.255.0/24'}]);
 for(const subnet of ['','10.256.0.0/24','10.1.1.1/24','10.1.1.0/8','192.168.1.0/24','10.01.2.0/24'])
  assert.throws(()=>testNetwork({},subnet),/DA_TEST_SUBNET/);
});

async function sandbox(t){
 const spec=dependencies();
 const project='da-deptest-'+randomUUID();
 const token=randomUUID();
 const labels={[ownerLabel]:token};
 for(const service of Object.values(spec.services))service.labels=labels;
 for(const volume of volumes)spec.volumes[volume]={labels};
 spec.networks={default:testNetwork(labels,process.env.DA_TEST_SUBNET)};
 const secret=()=>randomBytes(32).toString('hex');
 const env={
  ...Object.fromEntries(Object.entries(process.env).filter(([name])=>
   /^(PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|SYSTEMROOT|WINDIR|PATHEXT)$/i.test(name))),
  COMPOSE_DISABLE_ENV_FILE:'1',DA_POSTGRES_PORT:String(await getPort({host:'127.0.0.1'})),
  DA_REDIS_HTTP_PORT:String(await getPort({host:'127.0.0.1'})),
  DA_POSTGRES_PASSWORD:secret(),DA_REDIS_PASSWORD:secret(),DA_REDIS_HTTP_TOKEN:secret()
 };
 function docker(...args){
  const compose=args[0]==='compose';
  const {error,status,stdout,stderr}=spawnSync('docker',args,{env,windowsHide:true,encoding:'utf8',
   input:compose?JSON.stringify(spec):undefined,timeout:compose?150000:15000});
  if(error)throw error;
  if(status!==0)throw Error('docker '+args.slice(0,2).join(' ')+' failed for '+project+' (exit '+status+'): '+
   stderr.replace(/[a-f0-9]{64}/gi,'[redacted]'));
  return stdout.trim();
 }
 // Do not follow a remote Docker context or caller-supplied service URLs.
 const endpoint=docker('context','inspect','--format','{{.Endpoints.docker.Host}}');
 assert.match(endpoint,/^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/,'local Docker engine required');
 env.DOCKER_HOST=endpoint;
 const types=['container','network','volume'];
 function list(type,filter){
  const args=type==='container'?['--all','--no-trunc']:type==='network'?['--no-trunc']:[];
  return docker(type,'ls','-q',...args,'--filter',filter).split(/\s+/).filter(Boolean);
 }
 const projectFilter='label='+projectLabel+'='+project;
 for(const type of types){
  assert.deepEqual(list(type,projectFilter),[]);
  assert.deepEqual(list(type,'name='+project),[]);
 }
 function owned(type,id){
  const field=type==='container'?'.Config.Labels':'.Labels';
  const actual=JSON.parse(docker(type,'inspect','--format','{{json '+field+'}}',id));
  assert.equal(actual[projectLabel],project);
  assert.equal(actual[ownerLabel],token);
  if(type==='volume')assert.ok(volumes.some(v=>id===project+'_'+v));
  else assert.match(id,/^[0-9a-f]{64}$/);
  if(type==='container')assert.ok(names.includes(actual['com.docker.compose.service']));
  return actual['com.docker.compose.service'];
 }
 // Clean partial starts too. Never run a broad "down -v" or remove anything
 // by project name alone. Container and network IDs are immutable.
 t.diagnostic('Isolated project '+project);
 t.after(()=>{
  for(const type of types){
   for(const id of list(type,'label='+ownerLabel+'='+token)){
    owned(type,id);
    if(type==='container')docker(type,'rm','-f',id);
    else docker(type,'rm',id);
   }
   assert.deepEqual(list(type,projectFilter),[]);
  }
 });
 docker('compose','-p',project,'-f','-','up','--wait','--wait-timeout','120','--pull','never','--no-build','--no-recreate');
 const ids=Object.fromEntries(list('container',projectFilter).map(id=>[owned('container',id),id]));
 assert.deepEqual(Object.keys(ids).sort(),names);
 const disks=list('volume',projectFilter);
 assert.equal(disks.length,2);
 for(const disk of disks)owned('volume',disk);
 function port(service,internal){
  const address=docker('port',ids[service],internal+'/tcp');
  assert.match(address,/^127\.0\.0\.1:\d+$/);
  return Number(address.split(':')[1]);
 }
 return {ids,env,docker,port};
}

test('each dependency recovers from a process crash and preserves committed data',{
 skip:process.env.RUN_DEPENDENCY_RECOVERY!=='1'&&'set RUN_DEPENDENCY_RECOVERY=1 with local Docker images'
},async t=>{
 const {ids,env,docker,port}=await sandbox(t);
 const redis=redisClient({SKILL_REDIS_URL:'http://127.0.0.1:'+port('redis-http',80),SKILL_REDIS_TOKEN:env.DA_REDIS_HTTP_TOKEN});
 const connectionString='postgresql://postgres:'+env.DA_POSTGRES_PASSWORD+'@127.0.0.1:'+port('postgres',5432)+'/teaching';
 const issuer='https://school.test',hash=input=>createHash('sha256').update(input).digest('hex');
 const pool=new Pool({connectionString,connectionTimeoutMillis:5000});
 const service=teachingHttp(connectionString,issuer,()=>assert.fail('Unexpected login'),{issuer,redis});
 const chat=service.chat(issuer,redis);
 let queue,calls=0;
 try{
  await migrate(pool);
  await migrateStudio(pool);
  const {courseId}=await seedTeaching(pool);
  // Use the same durable obligation as an approved official experiment.
  const assignmentId=randomUUID();
  await inTransaction(pool,async client=>{
   await client.query(`INSERT INTO teaching.experiment_assignments
    (id,course_id,template_id,template_version,teacher_id,title,reference_text,guide,acceptance,
     due_at,whole_class,official,teacher_reward_points)
    VALUES ($1,$2,'recovery',1,'T001','演练','','','',now(),true,true,3)`,[assignmentId,courseId]);
   await queueRewards(client,{iss:issuer,courseId,assignmentId,official:true,teacherId:'T001',
    rewardPoints:0,teacherRewardPoints:3,studentId:'S001',runId:randomUUID()});
  });
  await pool.end();
  const {Queue}=withBackend(createPostgresBackend);
  queue=new Queue('studio-v1-'+hash(issuer).slice(0,24),{connection:{connectionString}});
  await queue.pause();
  // Keep a job, synthetic outbox receipt and reward pending across the failures. Only
  // inference is a fixture; the worker, leases, migrations and outbox are real.
  const recover=()=>service.studio(issuer,async(actor,request,verify)=>{
   await verify();
   calls++;
   return {digest:hash(studioDigestInput(request)),model:'fixture',inputTokens:1,outputTokens:1,points:1,
    text:JSON.stringify({cards:[{heading:'评估',text:'检查误差',source:'D1',evidence:'比较训练误差'}]})};
  });
  const actor={iss:issuer,sub:'S001',role:'学生端',courseIds:[courseId]};
  const plan={id:randomUUID(),courseId,kind:'记忆闪卡',count:1,goal:'',avoidQuestion:'',modelId:9,revision:1,
   sources:[{id:'D1',material:'第一章.pdf',section:'第1页',text:'比较训练误差与验证误差。'}]};
  const submit={action:'course-ai-studio-batch',id:plan.id,courseId,ownerId:actor.sub,digest:hash(studioPlanInput(plan)),plan,op:'submit'};
  const first=await recover();
  assert.equal((await first.handle(actor,submit)).state,'waiting');
  await first.monitor();
  const id=randomUUID(),time=new Date().toISOString();
  const turn={iss:issuer,studentId:actor.sub,requestId:id,courseId,askedAt:time,time,question:'问题',answer:'回答',
   receipt:{digest:id,text:'回答'}};
  assert.equal(await redis(['HSET',chat.outbox,actor.sub+':'+id,JSON.stringify(turn)]),1);
  await queue.close();
  // Let the restart policy become active, then crash the workload below
  // docker-init. A manual docker stop/kill can suppress automatic restarts.
  await delay(11000);
  function state(id){
   const [count,health]=docker('container','inspect','--format','{{.RestartCount}} {{.State.Health.Status}}',id).split(' ');
   return {count:Number(count),health};
  }
  for(const dependency of names){
   const id=ids[dependency];
   const before=state(id);
   assert.equal(before.health,'healthy');
   docker('exec','--user','0',id,'sh','-ec',
    'set -- $(cat /proc/1/task/1/children); test "$1" -gt 1; kill -KILL "$1"');
   const until=Date.now()+90000;
   let current;
   do{
    await delay(1000);
    current=state(id);
    if(current.count>before.count&&current.health==='healthy')break;
   }while(Date.now()<until);
   assert.ok(current.count>before.count,dependency+' did not restart');
   assert.equal(current.health,'healthy',dependency+' failed to recover');
   assert.equal(await redis(['HLEN',chat.outbox]),1);
   const currentStudio=await recover();
   await currentStudio.monitor();
   assert.equal((await currentStudio.handle(actor,{...submit,op:'read'})).state,'waiting');
   assert.equal(calls,0);
   assert.equal(await service.ready(issuer,true),false);
   t.diagnostic(dependency+' automatically restarted, both stores verified');
  }
  queue=new Queue('studio-v1-'+hash(issuer).slice(0,24),{connection:{connectionString}});
  assert.equal(await queue.isPaused(),true);
  await queue.resume();
  const recovered=await recover();
  await recovered.monitor();
  assert.equal(await service.ready(issuer,true),true);
  await Promise.all([chat.drain(),chat.drain(),service.recoverRewards()]);
  await service.recoverRewards();
  assert.equal(await redis(['HLEN',chat.outbox]),0);
  assert.equal(Number(await redis(['GET','wallet:units:T001'])),30000);
  assert.equal(await redis(['LLEN','account:ledger:T001']),1);
  const verify=new Pool({connectionString,connectionTimeoutMillis:5000});
  try{
   assert.equal((await verify.query('SELECT count(*)::int AS n FROM teaching.chat_receipts')).rows[0].n,1);
   assert.equal((await verify.query('SELECT count(credited_at)::int AS n FROM teaching.experiment_rewards')).rows[0].n,1);
   for(let i=0;i<200&&!await queue.getCompletedCount();i++)await delay(100);
   assert.equal(await queue.getCompletedCount(),1);
   assert.equal((await recovered.handle(actor,submit)).state,'completed');
   assert.equal(calls,1);
   await recovered.monitor();
   t.diagnostic('One outbox receipt, one reward credit and one completed batch after recovery');
  }finally{await verify.end()}
 }finally{
  if(!pool.ending)await pool.end();
  await service.close();
  await queue?.close();
 }
});
