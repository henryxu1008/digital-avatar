import {randomUUID,randomBytes,createHash} from 'node:crypto';

const capabilities=['skills:execute','courses:read','usage:read','agents:invoke'];
const bounded=(n,max)=>Number.isInteger(n)&&n>0&&n<=max;
const text=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max;
const unique=(rows,valid)=>Array.isArray(rows)&&rows.length>0&&rows.length<=100&&rows.every(valid)&&new Set(rows).size===rows.length;

export function applicationService({state,agents,source,now,log,persist,fetchImpl,allowLocalAgents}){
 state.applications??=[];
 const agent=id=>agents.find(a=>a.id===id&&a.enabled!==false);
 function manage(path,input,trace,reply){
  const app=state.applications.find(a=>a.id===input.id);
  const reject=message=>reply(400,{error:message});
  if(path==='/admin/applications'){
   if(input.id&&!app)return reply(404,{error:'应用不存在'});
   const {name,owner,orgId,limit,daily,scopes,skills,agentIds}=input;
   if(!text(name,60)||!text(owner,80)||!bounded(limit,1000)||!bounded(daily,1000000)||
    !unique(scopes,s=>capabilities.includes(s)))return reject('请检查应用信息、能力和额度');
   if(state.applications.some(a=>a!==app&&a.name===name.trim()))return reject('应用名称已存在');
   const courses=scopes.includes('courses:read'),execute=scopes.includes('skills:execute'),chat=scopes.includes('agents:invoke');
   if(courses&&!source.organizations?.some(o=>o.id===orgId&&text(orgId,128)))return reject('请选择授权组织');
   if(chat&&!unique(agentIds,id=>!!agent(id)))return reject('请选择可用智能体');
   if(execute&&(!Array.isArray(skills)||!unique(skills.map(k=>k?.id),id=>typeof id==='string'&&/^builtin-[a-zA-Z0-9-]{1,80}$/.test(id))||
    skills.some(k=>!text(k.name,80)||!text(k.instruction,12000)||!agent(k.agentId))))return reject('请绑定已发布技能与可用智能体');
   const next={id:app?.id||randomUUID(),name:name.trim(),owner:owner.trim(),orgId:courses?orgId:null,limit,daily,scopes,
    skills:execute?skills.map(({id,name,instruction,agentId})=>({id,name,instruction,agentId})):[],
    agentIds:chat?agentIds:[],enabled:app?.enabled??true,usage:app?.usage||{}};
   if(app)Object.assign(app,next);else state.applications.unshift(next);
   log(trace,next.id,app?'更新应用':'创建应用',200);
   return reply(200,{id:next.id});
  }
  if(!app)return reply(404,{error:'应用不存在'});
  if(path==='/admin/applications/status'&&typeof input.enabled==='boolean'){
   app.enabled=input.enabled;log(trace,app.id,app.enabled?'启用应用':'停用应用',200);return reply(200,{enabled:app.enabled});
  }
  if(path==='/admin/applications/keys'){
   if(!app.enabled||!text(input.name,60)||!bounded(input.days,365))return reject('应用已停用或密钥配置无效');
   const value='dp_'+randomBytes(32).toString('hex');
   const token={id:randomUUID(),appId:app.id,name:input.name.trim(),scopes:[],suffix:value.slice(-4),
    expiresAt:now()+input.days*86400000,revoked:false,digest:createHash('sha256').update(value).digest('hex')};
   state.tokens.unshift(token);log(trace,app.id,'创建应用密钥',201);return reply(201,{id:token.id,value});
  }
  return reply(404,{error:'未知操作'});
 }
 function authorize(token,scope,resource){
  const app=state.applications.find(a=>a.id===token.appId);
  if(!app?.enabled||!app.scopes.includes(scope))return {code:403,token};
  if(scope==='skills:execute'&&!app.skills.some(s=>s.id===resource)||scope==='agents:invoke'&&!app.agentIds.includes(resource))return {code:403,token};
  const t=now(),day=new Date(t).toISOString().slice(0,10);
  const recent=(state.rates[app.id]||[]).filter(v=>v>t-60000);
  const count=app.usage.day===day?app.usage.count:0;
  if(recent.length>=app.limit||count>=app.daily)return {code:429,token};
  state.rates[app.id]=[...recent,t];app.usage={day,count:count+1};persist();
  return {code:200,app,token};
 }
 function courses(app,rows){
  const ids=new Set(source.classes?.filter(c=>c.orgId===app.orgId).map(c=>c.id)??[]);
  return rows.filter(c=>ids.has(c.classId));
 }
 async function execute(app,id,input,trace,reply){
  const skill=app.skills.find(s=>s.id===id),config=agent(skill.agentId);
  const finish=(code,data)=>{log(trace,app.id,'技能执行 '+id,code);return reply(code,data)};
  if(!text(input,16000))return finish(400,{error:'请输入 1 到 16000 字的文本'});
  if(!config)return finish(409,{error:'技能绑定的智能体不可用'});
  try{
   const target=new URL(config.url);
   if(target.username||target.password||target.hash||target.search||target.protocol!=='https:'&&!(allowLocalAgents&&target.protocol==='http:'&&['127.0.0.1','localhost'].includes(target.hostname)))throw Error();
   const key=config.keyEnv&&process.env[config.keyEnv];
   if(config.keyEnv&&!key)throw Error();
   const response=await fetchImpl(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},
    body:JSON.stringify({model:config.model||'default',messages:[{role:'system',content:skill.instruction},{role:'user',content:input}],stream:false})});
   if(!response.ok)throw Error();
   const output=(await response.json()).choices?.[0]?.message?.content;
   if(!text(output,100000))throw Error();
   return finish(200,{id,output,trace});
  }catch{return finish(502,{error:'技能调用失败，请检查智能体配置和响应格式'})}
 }
 return {authorize,manage,execute,courses};
}
