import test from 'node:test';
import {courseLease} from './course-lease-fixture.mjs';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createHmac} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {existsSync} from 'node:fs';
const bridgePath=new URL('../local-data/local-ai-gateway.mjs',import.meta.url);

test('local quiz bridge authorizes, releases failed holds and settles once',{skip:!existsSync(bridgePath)},async()=>{
 const {localAIGateway,localDemoRole}=await import(bridgePath.href);
 const origin='http://127.0.0.1:5175',env={SKILL_SESSION_SECRET:'test-secret',
  SKILL_SESSION_ISSUER:'test',SKILL_SESSION_AUDIENCE:'test',SKILL_CONFIG_ENCRYPTION_KEY:'test-encryption-secret',SKILL_ALLOWED_ORIGIN:origin};
 const accounts={A001:'管理端',S001:'学生端'};
 const token=(id,courseIds=[])=>{
  const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const data=enc({alg:'HS256'})+'.'+enc({iss:'test',aud:'test',sub:id,role:localDemoRole(accounts,id),courseIds,
   permissions:id==='A001'?['models:manage']:[],exp:Math.floor(Date.now()/1000)+300});
  return data+'.'+createHmac('sha256','test-secret').update(data).digest('base64url');
 };
 const data=new Map();
 async function ledger([op,...a]){
  if(op==='GET')return data.get(a[0])??null;
  if(op==='MGET')return a.map(k=>data.get(k)??null);
  if(op==='SET'){if(a.includes('NX')&&data.has(a[0]))return null;data.set(a[0],String(a[1]));return 'OK'}
  if(op==='DEL')return Number(data.delete(a[0]));
  if(op==='INCR'){const n=Number(data.get(a[0])||0)+1;data.set(a[0],String(n));return n}
  if(op==='EXPIRE')return 1;
  if(op==='EVAL'){
   const [script,n,...args]=a;
   const leased=courseLease(data,script,args);
   if(leased!==undefined)return leased;
   if(script.includes('skill-configure')){const [key,,revision,value]=args;const old=JSON.parse(data.get(key)||'null');if((old?.revision||0)!==revision)return 0;data.set(key,value);return 1}
   if(script.includes('skill-reserve')){const [wallet,hold,now,units,value]=args;if(data.has(hold))return -1;const balance=Number(data.get(wallet)||0);if(balance<units)return 0;data.set(wallet,String(balance-units));data.set(hold,value);return 1}
   if(script.includes('skill-release')){const [wallet,hold,id]=args,h=JSON.parse(data.get(hold)||'null');if(h?.id===id){data.set(wallet,String(Number(data.get(wallet)||0)+h.units));data.delete(hold)}return 1}
   if(script.includes('skill-settle')){const [wallet,receipt,, ,hold,units,result,,id]=args;
    if(data.has(receipt))return [2,data.get(receipt)];
    const h=JSON.parse(data.get(hold)||'null');if(!h||h.id!==id)return [0,'0'];
    data.set(wallet,String(Number(data.get(wallet)||0)+h.units-units));data.delete(hold);data.set(receipt,result);return [1,data.get(wallet)]}
  }
  throw Error('Unsupported operation '+op);
 }
 let calls=0,invalid=true,repeat=false;
 const fetcher=async()=>{
  calls++;const source='课程原文用于解释知识点。';
  const questions=Array.from({length:3},(_,i)=>({question:repeat&&i===0?'知识点 0':'知识点 '+i,options:['甲','乙','丙','丁'],correct:0,explanation:'依据原文。',source:'D1',evidence:source}));
  return Response.json({choices:[{message:{content:JSON.stringify({questions:invalid?[]:questions})}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 };
 const gateway=createSkillGateway({env,redis:ledger,fetcher});
 const config={kind:'cloud-compatible',endpoint:'https://model.example/v1',model:'test-model',inputRate:'2',outputRate:'4'};
 const saved=await gateway({method:'POST',headers:{authorization:'Bearer '+token('A001')},
  body:{action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'test-key'}});
 assert.equal(saved.status,200);
 let middleware;
 localAIGateway({env,ledger,token,accounts,origin,fetcher}).configureServer({middlewares:{use:fn=>{middleware=fn}}});
 const body={action:'course-ai-quiz',modelId:9,revision:1,courseId:1,localDemoCourseIds:[1],id:'quiz-integration-12345678',
  input:JSON.stringify({question:'生成自测题',count:3,sources:[{id:'D1',material:'教材',section:'第一章',text:'课程原文用于解释知识点。'}]})};
 async function send(payload,points='2000000',account='S001'){
  const req=Readable.from([Buffer.from(JSON.stringify(payload))]);
  req.url='/api/skill-gateway';req.method='POST';req.socket={remoteAddress:'127.0.0.1'};
  req.headers={host:'127.0.0.1:5175',origin,'x-local-demo-account':account,'x-local-demo-points':points};
  let status,result;
  await middleware(req,{writeHead:s=>{status=s},end:s=>{result=JSON.parse(s)}},()=>{throw Error('unexpected next')});
  return {status,result};
 }
 assert.equal((await send({...body,localDemoCourseIds:[]})).status,403);
 assert.equal((await send(body,'0')).status,402);
 assert.equal(calls,0);
 assert.equal((await send(body)).status,502);
 invalid=false;
 repeat=true;
 const walletBeforeDuplicate=Number(data.get('wallet:units:S001'));
 assert.equal((await send({...body,id:'quiz-duplicate-check-123456',input:JSON.stringify({...JSON.parse(body.input),avoidQuestion:'知识点 0'})})).status,502);
 assert.equal(Number(data.get('wallet:units:S001')),walletBeforeDuplicate);
 repeat=false;
 const success=await send(body);assert.equal(success.status,200);assert.equal(success.result.points,4);
 assert.equal((await send(body)).status,200);assert.equal(calls,3);
 assert.equal((await send({...body,id:'quiz-new-student-12345678'},'2000000','S-AB12CD34')).status,200);
 assert.equal(localDemoRole(accounts,'A-AB12CD34'),undefined);
 assert.equal((await send(body,'2000000','A-AB12CD34')).status,403);
 assert.equal([...data.keys()].some(k=>/^demo:chat:.*:(wallet|hold)$/.test(k)),false);
});
