import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {courseLease} from './course-lease-fixture.mjs';

export const env={SKILL_SESSION_SECRET:'test-session-secret',SKILL_SESSION_ISSUER:'test-issuer',
 SKILL_SESSION_AUDIENCE:'skill',SKILL_CONFIG_ENCRYPTION_KEY:'test-encryption-secret',SKILL_ALLOWED_ORIGIN:'https://app.example'};
export function token(role,sub,permissions=[],courseIds=[]){
 const head=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url');
 const payload=Buffer.from(JSON.stringify({iss:env.SKILL_SESSION_ISSUER,aud:env.SKILL_SESSION_AUDIENCE,
  exp:Math.floor(Date.now()/1000)+300,role,sub,permissions,courseIds})).toString('base64url');
 return head+'.'+payload+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+payload).digest('base64url');
}
export function memory(){
 const data=new Map(),lists=new Map(),hashes=new Map();
 const db=async ([op,...a])=>{
  if(op==='GET')return data.get(a[0])??null;
  if(op==='MGET')return a.map(key=>data.get(key)??null);
  if(op==='HGET')return hashes.get(a[0])?.get(a[1])??null;
  if(op==='SET'){if(a.includes('NX')&&data.has(a[0]))return null;data.set(a[0],String(a[1]));return 'OK'}
  if(op==='DEL')return Number(data.delete(a[0]));
  if(op==='INCR'){const n=Number(data.get(a[0])||0)+1;data.set(a[0],String(n));return n}
  if(op==='EXPIRE')return 1;
  if(op==='LPUSH'){const list=lists.get(a[0])||[];list.unshift(a[1]);lists.set(a[0],list);return list.length}
  if(op==='LLEN')return (lists.get(a[0])||[]).length;
  if(op==='LRANGE')return (lists.get(a[0])||[]).slice(a[1],a[2]+1);
  if(op==='EVAL'){
   let [script,count,...args]=a;
   if(script.includes('-- upstream-catalog-v1')){
    const keys=args.slice(0,count);
    if(keys.some((key,i)=>(data.get(key)??'')!==args[count+i]))return 0;
    keys.forEach((key,i)=>{if(args[2*count+i])data.set(key,args[2*count+i])});
    return 1;
   }
   if(script.includes('ai:proof:')&&String(args[count-1]).startsWith('ai:proof:')){
    args.splice(--count,1);
    args.pop();
   }
   const leased=courseLease(data,script,args);
   if(leased!==undefined)return leased;
   if(script.includes('-- skill-configure')){
    const [key,history,revision,value,audit]=args,current=JSON.parse(data.get(key)||'null');
    if((current?.revision||0)!==revision)return 0;
    data.set(key,value);await db(['LPUSH',history,audit]);return 1;
   }
   if(script.includes('-- skill-recover')){
    const [wallet,hold,now]=args,h=JSON.parse(data.get(hold)||'null');
    if(h&&h.expires<=now){data.set(wallet,String(Number(data.get(wallet)||0)+h.units));data.delete(hold)}
    return Number(data.get(wallet)||0);
   }
   if(script.includes('-- skill-reserve')){
    const [wallet,hold,now,units,value]=args,h=JSON.parse(data.get(hold)||'null');
    if(h&&h.expires>now)return -1;
    if(h){data.set(wallet,String(Number(data.get(wallet)||0)+h.units));data.delete(hold)}
    const balance=Number(data.get(wallet)||0);if(balance<units)return 0;
    data.set(wallet,String(balance-units));data.set(hold,value);return 1;
   }
   if(script.includes('-- skill-extend-hold')){
    const [wallet,hold,id,extra,now]=args,h=JSON.parse(data.get(hold)||'null');
    if(!h||h.id!==id||h.expires<=now)return 0;
    const balance=Number(data.get(wallet)||0);if(balance<extra)return -1;
    data.set(wallet,String(balance-extra));h.units+=extra;data.set(hold,JSON.stringify(h));return 1;
   }
   if(script.includes('-- skill-release')){
    const [wallet,hold,id]=args,h=JSON.parse(data.get(hold)||'null');
    if(h&&h.id===id){data.set(wallet,String(Number(data.get(wallet)||0)+h.units));data.delete(hold)}return 1;
   }
   if(script.includes('-- skill-free-record')){
    const [receipt,all,personal,cancel]=args,[result,entry]=args.slice(count);
    if(data.has(receipt))return data.get(receipt);
    if(count===4&&data.has(cancel))return '';
    data.set(receipt,result);await db(['LPUSH',all,entry]);await db(['LPUSH',personal,entry]);return result;
   }
   assert.ok(script.includes('-- skill-settle'));
   const [wallet,receipt,all,personal,hold,outbox]=args;
   const [units,result,entry,id,field,value]=args.slice(count);
   if(data.has(receipt))return [2,data.get(receipt)];
   const keys=field?6:5;
   if(count===keys+1){
    const cancel=args[count-1];
    assert.equal(cancel,'chat:cancel:'+id);
    if(data.has(cancel))return [0,'cancelled'];
   }else assert.equal(count,keys);
   const h=JSON.parse(data.get(hold)||'null'),balance=Number(data.get(wallet)||0);
   if(!h||h.id!==id||balance+h.units<units)return [0,String(balance)];
   if(field){
    if(!hashes.has(outbox))hashes.set(outbox,new Map());
    hashes.get(outbox).set(field,value);
   }
   data.set(wallet,String(balance+h.units-units));data.delete(hold);data.set(receipt,result);
   await db(['LPUSH',all,entry]);await db(['LPUSH',personal,entry]);return [1,String(balance+h.units-units)];
  }
  throw Error(op);
 };
 return {db,data};
}
export const config={kind:'cloud-compatible',endpoint:'https://model.example/v1',model:'example-model',
 inputRate:'2',outputRate:'4',policy:{enabled:true,roles:['教师端','学生端'],
  instructions:'生成技能草稿',examples:[]}};
export function request(role,sub,body,permissions=[]){
 return {method:body?'POST':'GET',headers:{authorization:'Bearer '+token(role,sub,permissions)},
  body:body?.action==='generate'?{revision:1,...body}:body?.action==='configure'?{revision:0,...body}:body};
}
