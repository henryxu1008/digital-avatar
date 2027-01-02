import {courseLease} from './course-lease-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';

const env={SKILL_SESSION_SECRET:'test-session-secret',SKILL_SESSION_ISSUER:'test-issuer',
 SKILL_SESSION_AUDIENCE:'skill',SKILL_CONFIG_ENCRYPTION_KEY:'test-encryption-secret',SKILL_ALLOWED_ORIGIN:'https://app.example'};
function token(role,sub,permissions=[],audience=env.SKILL_SESSION_AUDIENCE){
 const head=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url');
 const payload=Buffer.from(JSON.stringify({iss:env.SKILL_SESSION_ISSUER,aud:audience,
  exp:Math.floor(Date.now()/1000)+300,role,sub,permissions})).toString('base64url');
 return head+'.'+payload+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+payload).digest('base64url');
}
export {env,token};
export const admin={sub:'A001',role:'管理端',permissions:['memory:manage','models:manage']};
export const alice={sub:'S001',role:'学生端',permissions:['memory:use']};
export const teacher={sub:'T001',role:'教师端',permissions:['memory:use']};
export function fixture(filename=':memory:',beforeFetch,beforeCredential){
 const calls=[],keys=new Map();
 const redis=async ([op,key,v,...args])=>{
  if(op==='EVAL'){const lease=courseLease(keys,key,args);if(lease!==undefined)return lease}
  if(op==='MGET')return [key,v,...args].filter(x=>x!==undefined).map(k=>keys.get(k)??null);
  if(op==='SET'){keys.set(key,v);return 'OK'}
  if(op==='DEL')return keys.delete(key);
  if(op==='GET'){await beforeCredential?.();return keys.get(key)}
  throw Error(op);
 };
 const fetcher=async (url,init)=>{
  const data=JSON.parse(init.body);calls.push(data);
  await beforeFetch?.(data);
  assert.equal(init.headers.Authorization,'Bearer fixture-provider-credential');
  if(url.endsWith('/embeddings'))return Response.json({data:[{embedding:data.input.includes('英语')?[0,1]:[1,0]}]});
  if(url.endsWith('/rerank'))return Response.json({results:data.documents.map((_,index)=>({index,relevance_score:1}))});
  const info=JSON.parse(data.messages[1].content);
  const content=data.model==='extract-model'?JSON.stringify({content:'先给我一个例子',scope:'personal'}):
   info.memories?.length?'根据偏好先举例':'普通回答';
  return Response.json({choices:[{message:{content}}],usage:{prompt_tokens:15,completion_tokens:6}});
 };
 const gateway=()=>createSkillGateway({env:{...env,MEMORY_DB:filename},fetcher,redis});
 let handle=gateway();
 const request=(a,op,args={})=>handle({method:'POST',headers:{authorization:'Bearer '+token(a.role,a.sub,a.permissions)},
   body:{action:'memory',role:a.role,owner:a.sub,op,...args}});
 const ref=model=>({provider:'OpenAI',model});
 const routes={chat:ref('chat-model'),extract:ref('extract-model'),vector:ref('vector-model'),rank:ref('rank-model')};
 const configure=async()=>{
  const saved=await request(admin,'',{action:'provider-save',provider:'OpenAI',apiKey:'fixture-provider-credential'});
  assert.equal(saved.status,200);
  const res=await request(admin,'configure',{...routes,revision:0});assert.equal(res.status,200,JSON.stringify(res.body));
 };
 return {request,configure,routes,calls,get handle(){return handle},close:()=>handle.close(),
  async restart(){await handle.close();handle=gateway()}};
}
