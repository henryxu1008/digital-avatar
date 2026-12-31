import {strict as assert} from 'node:assert';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {parseSetCookie} from 'cookie';
import {web} from './deployment-fixture.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {parseWebConfig,schoolLoginConfig} from '../server/deployment-config.mjs';
import {initializePilotDatabase,verifyPilotDatabase} from '../server/pilot-isolation.mjs';
import {schoolLogin,schoolReturnPath} from '../server/school-login.mjs';
import {authenticate} from '../server/skill-gateway.mjs';
import {paymentActor} from '../server/payments.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';

function settings(database='postgresql://operations:testing@db.test/campus'){
 return {...web,SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID(),
  SKILL_REDIS_TOKEN:randomUUID(),SKILL_SESSION_ISSUER:teachingSnapshot().iss,
  TEACHING_DATABASE_URL:database,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'classroom',
  PILOT_BINDING_KEY:randomUUID(),SCHOOL_OIDC_ISSUER:'https://school-id.example/realm',
  SCHOOL_OIDC_CLIENT_ID:'campus',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};
}

test('school configuration, signed-in navigation and disabled legacy site stay separate',()=>{
 const env=settings();
 parseWebConfig(env,'campus');
 assert.equal(schoolLoginConfig(env).seconds,28800);
 assert.equal(schoolLogin(web),undefined);
 for(const patch of [
  {SCHOOL_OIDC_ISSUER:''},{SCHOOL_OIDC_ISSUER:'http://school.test'},{SCHOOL_OIDC_ISSUER:'https://school.test/?x=1'},
  {SCHOOL_OIDC_CLIENT_ID:''},{SCHOOL_OIDC_CLIENT_SECRET:''},{SCHOOL_OIDC_CLIENT_SECRET:env.SKILL_REDIS_TOKEN},
  {SCHOOL_SESSION_TTL_SECONDS:'86401'},{SCHOOL_SESSION_TTL_SECONDS:'0'},{SCHOOL_SESSION_TTL_SECONDS:'30s'},
  {PILOT_ISOLATION:'false',PILOT_BINDING_KEY:'',PILOT_SCHOOL_ID:''}
 ])assert.throws(()=>parseWebConfig({...env,...patch},'campus'),e=>!e.message.includes(env.SCHOOL_OIDC_CLIENT_SECRET));
 const route=value=>schoolReturnPath(value,env.PLATFORM_ORIGIN);
 for(const path of ['/teacher/assignments?course=42&view=new-assignment','/student/assignments',
  '/teaching/courses/42/experiments','/teaching/courses/1/assignments','/teaching'])assert.equal(route(path),path);
 for(const path of ['https://other.example','//other.example','/api/school/login','/api/school/callback'])assert.equal(route(path),'/');
 assert.equal(route('/teaching?code=unknown&state=tag'),'/teaching');
 assert.equal(route('/admin/?code=unknown'),'/admin/');
 assert.equal(route('/?market=1&state=tag'),'/?market=1');
 assert.equal(route('/?service=a-b&version=3&state=unknown'), '/?service=a-b&version=3');
 assert.equal(route('/?service=https://untrusted.example'),'/');
});

function simulate(login,env){
 return async(path,{id,tag,method='GET',headers={},dispatch}={})=>{
  const res=Object.assign(new EventEmitter(),{headers:{},setHeader(k,v){this.headers[k]=v},writeHead(status,headers){this.status=status;Object.assign(this.headers,headers)},end(){}});
  const req={method,headers:{...(method==='POST'?{origin:env.PLATFORM_ORIGIN}:{}),
   ...(id?{cookie:'__Host-school-session='+id}:{}),...(tag?{'x-school-session':tag}:{}),...headers}};
  await login.handle(req,res,new URL(path,env.PLATFORM_ORIGIN),(_,status,data)=>Object.assign(res,{status,data}),
   async()=>{res.data=await dispatch(req)});
  return res;
 };
}
test('OIDC metadata, temporary sign-in state, account projection and operator signout use the bound school',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const redis=await teachingTestWallet(t);
 const env=settings(connectionString);
 await migrate(pool);
 await initializePilotDatabase(env,pool);
 const iss=env.SKILL_SESSION_ISSUER,issuer=env.SCHOOL_OIDC_ISSUER;
 const data=teachingSnapshot();
 for(const account of data.accounts)account.oidcSubject=randomUUID();
 const subject=id=>data.accounts.find(a=>a.id===id).oidcSubject;
 const metadata={issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',jwks_uri:issuer+'/keys',
  response_types_supported:['code'],code_challenge_methods_supported:['S256'],id_token_signing_alg_values_supported:['RS256']};
 let published=metadata;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(String(url),issuer+'/.well-known/openid-configuration');
  assert.equal(options.redirect,'error');
  return Response.json(published);
 });
 const make=()=>schoolLogin(env,redis,async()=>pool);
 const login=make();
 t.after(()=>login.close());
 assert.equal(await login.ready(),false);
 await replaceRoster(pool,data);
 assert.equal(await login.ready(),true);
 for(const change of [{issuer:'https://another.test'},{code_challenge_methods_supported:[]},
  {jwks_uri:undefined},{token_endpoint_auth_methods_supported:['private_key_jwt']}]){
  published={...metadata,...change};
  assert.equal(await make().ready(),false);
 }
 published=metadata;
 const invoke=simulate(login,env);
 const authorization=await invoke('/api/school/login?returnTo=/teaching');
 const request=new URL(authorization.headers.Location),flow=parseSetCookie(authorization.headers['Set-Cookie'][0]);
 assert.equal(request.origin,'https://school-id.example');
 assert.equal(request.searchParams.get('code_challenge_method'),'S256');
 assert.equal(request.searchParams.get('scope'),'openid');
 assert.ok(request.searchParams.get('nonce'));
 assert.equal(request.searchParams.get('redirect_uri'),env.PLATFORM_ORIGIN+'/api/school/callback');
 assert.match(flow.name,/^__Host-school-flow-/);
 assert.ok(flow.httpOnly&&flow.secure&&flow.path==='/'&&flow.maxAge===300);
 const state=request.searchParams.get('state');
 assert.ok(state);
 assert.equal(await redis(['DBSIZE']),1);
 const next=await invoke('/api/school/login',{headers:{cookie:flow.name+'='+flow.value}});
 const nextFlow=parseSetCookie(next.headers['Set-Cookie'][0]);
 assert.notEqual(flow.name,nextFlow.name);
 const both={headers:{cookie:flow.name+'='+flow.value+'; '+nextFlow.name+'='+nextFlow.value}};
 const denied=await invoke('/api/school/callback?error=access_denied&state='+state,both);
 assert.equal(denied.headers.Location,'/?schoolError=denied');
 assert.deepEqual(denied.headers['Set-Cookie'].map(v=>parseSetCookie(v).name),[flow.name]);
 assert.equal(await redis(['DBSIZE']),1);
 const nextState=new URL(next.headers.Location).searchParams.get('state');
 const secondTab=await invoke('/api/school/callback?error=access_denied&state='+nextState,both);
 assert.deepEqual(secondTab.headers['Set-Cookie'].map(v=>parseSetCookie(v).name),[nextFlow.name]);
 assert.equal(await redis(['DBSIZE']),0);

 for(const patch of [{SCHOOL_OIDC_ISSUER:'https://second.example'},{SCHOOL_OIDC_CLIENT_ID:'other'},
  {SCHOOL_OIDC_ISSUER:'',SCHOOL_OIDC_CLIENT_ID:'',SCHOOL_OIDC_CLIENT_SECRET:''}])
  await assert.rejects(verifyPilotDatabase({...env,...patch},pool),/PostgreSQL/);
 await verifyPilotDatabase({...env,SCHOOL_OIDC_CLIENT_SECRET:randomUUID()},pool);
 const device=async account=>{
  const {sessionId:id}=await createSchoolSession(pool,iss,subject(account),600);
  const result=await invoke('/api/school/session',{id});
  assert.equal(result.data.authenticated,true);
  assert.ok(!JSON.stringify(result).includes(id));
  return {id,tag:result.data.sessionTag};
 };
 const [first,second,teacher]=await Promise.all([device('S001'),device('S001'),device('T001')]);
 const protectedRequest=credentials=>invoke('/api/skill-gateway',{...credentials,method:'POST',dispatch:async req=>{
  await new Promise(resolve=>setImmediate(resolve));
  assert.throws(()=>paymentActor(req.headers,env),{status:403});
  return authenticate(req,env).sub;
 }});
 assert.deepEqual((await Promise.all([protectedRequest(first),protectedRequest(teacher)])).map(r=>r.data),['S001','T001']);
 assert.throws(()=>authenticate({headers:{}},env),{status:401});
 await assert.rejects(protectedRequest({...teacher,tag:first.tag}),{status:401});
 await assert.rejects(protectedRequest({...first,headers:{origin:undefined}}),{status:403});
 const run=(config,account)=>promisify(execFile)(process.execPath,
  ['--experimental-strip-types','server/teaching/manage.ts','signout',account],{env:{...process.env,...config}});
 await assert.rejects(run({...env,PILOT_SCHOOL_ID:'different'},'S001'));
 const path='/api/school/changes';
 await assert.rejects(invoke(path,{id:first.id,tag:teacher.tag}),{status:401});
 const pending=[invoke(path,first),invoke(path,second)];
 const result=await run(env,'S001');
 for(const response of await Promise.all(pending)){
  assert.equal(response.status,200);
  assert.deepEqual(response.data,{changed:true});
  assert.equal(response.headers['Cache-Control'],'no-store');
 }
 assert.deepEqual(JSON.parse(result.stdout),{revoked:2});
 for(const credentials of [first,second]){
  await assert.rejects(invoke(path,credentials),{status:401});
  assert.deepEqual((await invoke('/api/school/session',credentials)).data,{authenticated:false});
  await assert.rejects(protectedRequest(credentials),{status:401});
 }
 assert.equal((await protectedRequest(teacher)).data,'T001');
});
