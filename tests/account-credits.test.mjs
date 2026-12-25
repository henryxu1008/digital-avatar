import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createAccountCredits} from '../server/account-credits.mjs';

const env={PLATFORM_ORIGIN:'https://school.example',SKILL_SESSION_SECRET:'test-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
function req(sub,role,extra={}){
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const head=encode({alg:'HS256'}),body=encode({iss:'issuer',aud:'aud',sub,role,exp:Math.floor(Date.now()/1000)+300,...extra});
 return {method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+head+'.'+body+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+body).digest('base64url')}};
}
function fixture(){
 const data=new Map();
 const db=async command=>{
  const [op,script,count]=command;
  if(op==='LRANGE')return data.get(script)||[];
  if(op==='GET')return data.get(script)??null;
  if(op==='SCARD')return data.get(script)?.size||0;
  if(op==='INCR'){const n=Number(data.get(script)||0)+1;data.set(script,n);return n}
  if(op==='EXPIRE')return 1;
  assert.equal(op,'EVAL');
  const keys=command.slice(3,3+count),args=command.slice(3+count);
  if(script.includes('account-balance-snapshot'))return [Number(data.get(keys[0])||0),data.has(keys[1])?1:0];
  if(script.includes('account-credit-code')){
   const [key,used,wallet,ledger]=keys,[action,value,now,time,id]=args;
   if(action==='create'){if(data.has(key))return [0];data.set(key,value);return [1]}
   if(!data.has(key))return [0];const config=JSON.parse(data.get(key));
   if(action==='toggle'){config.enabled=value==='true';data.set(key,JSON.stringify(config));return [1]}
   const users=data.get(used)||new Set();
   if(!config.enabled||config.expires<=now||users.has(value)||users.size>=config.limit)return [0];
   if(action==='lookup')return [1,config.units];
   users.add(value);data.set(used,users);data.set(wallet,Number(data.get(wallet)||0)+config.units);
   data.set(ledger,[JSON.stringify({id,units:config.units,kind:'redeem',time}),...(data.get(ledger)||[])]);return [1,config.units];
  }
  if(script.includes('skill-recover'))return Number(data.get(keys[0])||0);
  if(script.includes('account-credit-initialize')){
   if(keys.slice(0,-1).some(k=>data.has(k)))return 0;
   data.set(keys[0],args[0]);data.set(keys.at(-1),[args[1]]);return 1;
  }
  if(script.includes('account-credit-award')||script.includes('account-credit-transfer')){
   const previous=data.get(keys[0]);if(previous)return previous===args[0]?2:-1;
   const transfer=script.includes('account-credit-transfer');
   const total=Number(args[1]),unit=transfer?Number(args[2]):total;
   if(transfer&&Number(data.get(keys[1])||0)<total)return 0;
   if(transfer){data.set(keys[1],Number(data.get(keys[1]))-total);data.set(keys[2],[args[3]],)}
   for(let i=transfer?3:1;i<keys.length;i+=2){data.set(keys[i],Number(data.get(keys[i])||0)+unit);data.set(keys[i+1],[...(data.get(keys[i+1])||[]),args[transfer?i+1:(i-1)/2+2]]);}
   data.set(keys[0],args[0]);return 1;
  }
  throw Error('Unexpected script');
 };
 return {handle:createAccountCredits({env,redis:db}),data};
}
test('authorized initialization never resets an existing balance',async()=>{
 const {handle}=fixture(),admin=req('A001','管理端',{permissions:['credits:manage']});
 await assert.rejects(handle(req('S001','学生端'),{action:'initialize',actorId:'S001',accountId:'S001',amount:20}),e=>e.status===403);
 assert.equal((await handle(admin,{action:'initialize',actorId:'A001',accountId:'S001',amount:20})).balance,20);
 await assert.rejects(handle(admin,{action:'initialize',actorId:'A001',accountId:'S001',amount:20}),e=>e.status===409);
 assert.equal((await handle({...req('S001','学生端'),method:'GET'})).balance,20);
});
test('visitor balances use the payment identity namespace',async()=>{
 const {handle}=fixture(),admin=req('A001','管理端',{permissions:['credits:manage']});
 await handle(admin,{action:'grant',actorId:'A001',id:'visitor-grant',ids:['visitor:V001'],amount:5});
 assert.equal((await handle({...req('visitor:V001','访客端'),method:'GET'})).balance,5);
 await assert.rejects(handle({...req('V001','访客端'),method:'GET'}),e=>e.status===401);
});
test('grants and transfers require authorization and are idempotent',async()=>{
 const {handle,data}=fixture(),admin=req('A001','管理端',{permissions:['credits:manage']});
 const grant={action:'grant',actorId:'A001',id:'job:1',ids:['T001'],amount:10};
 assert.equal((await handle(admin,grant)).applied,true);assert.equal((await handle(admin,grant)).applied,false);
 await assert.rejects(handle(admin,{...grant,amount:11}),e=>e.status===409);
 const transfer={action:'transfer',actorId:'T001',id:'transfer:1',ids:['S001'],amount:3};
 await assert.rejects(handle(req('T001','教师端'),transfer),e=>e.status===403);
 const teacher=req('T001','教师端',{creditStudentIds:['S001']});
 assert.equal((await handle(teacher,transfer)).applied,true);assert.equal((await handle(teacher,transfer)).applied,false);
 assert.equal(data.get('wallet:units:T001'),70000);assert.equal(data.get('wallet:units:S001'),30000);
 await assert.rejects(handle(teacher,{...transfer,id:'transfer:2',amount:8}),e=>e.status===402);
});
test('codes are server controlled and cannot be redeemed twice or beyond their limit',async()=>{
 const {handle,data}=fixture(),admin=req('A001','管理端',{permissions:['credits:manage']}),student=req('S001','学生端');
 const create={action:'code-create',actorId:'A001',code:'TEST-123',amount:2,limit:1,expiresAt:new Date(Date.now()+60000).toISOString()};
 await assert.rejects(handle(student,{...create,actorId:'S001'}),e=>e.status===403);
 await handle(admin,create);
 assert.equal((await handle(student,{action:'code-lookup',actorId:'S001',code:'TEST-123'})).amount,2);
 await handle(student,{action:'code-redeem',actorId:'S001',code:'TEST-123'});
 await assert.rejects(handle(student,{action:'code-redeem',actorId:'S001',code:'TEST-123'}),e=>e.status===409);
 await assert.rejects(handle(req('S002','学生端'),{action:'code-redeem',actorId:'S002',code:'TEST-123'}),e=>e.status===409);
 assert.equal(data.get('wallet:units:S001'),20000);
});
