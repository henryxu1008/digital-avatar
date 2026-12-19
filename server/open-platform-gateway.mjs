import http from 'node:http';
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const scopes=['courses:read','classes:read','organizations:read','users:read','materials:read','results:read','agents:invoke','campus:write'];
const kinds=['统一认证','教务系统','课程平台','数据中台'];
const campusFields={'统一认证':['用户编号','角色'],'教务系统':['数据类型','用户编号','组织编号','课程编号','班级编号'],'课程平台':['数据类型','课程编号','资料名称','用户编号','任务结果'],'数据中台':['数据类型','用户编号','组织编号','课程编号','班级编号','任务结果']};
const fields={courses:['id','name','classId'],classes:['id','name','orgId'],organizations:['id','name','parentId'],users:['id','role','status'],materials:['courseId','name'],results:['id','courseId','studentId','score','kind']};
const hash=x=>createHash('sha256').update(x).digest('hex');
const equal=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y)};
const random=()=>randomBytes(32).toString('hex');
const empty=()=>({tokens:[],channels:[],events:[],campus:[],batches:[],logs:[],rates:{}});
function readJson(path,fallback){try{return JSON.parse(readFileSync(path,'utf8'))}catch(e){if(e.code==='ENOENT')return fallback;throw e}}
function saveFile(path,data){mkdirSync(dirname(path),{recursive:true});const tmp=path+'.tmp';writeFileSync(tmp,JSON.stringify(data),{mode:0o600});renameSync(tmp,path)}
function pickRows(data,key){return (Array.isArray(data[key])?data[key]:[]).map(row=>Object.fromEntries(fields[key].filter(f=>row[f]!==undefined).map(f=>[f,row[f]])))}
async function body(req){
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size>65536)throw Object.assign(Error('请求体过大'),{status:413});chunks.push(chunk)}
 return Buffer.concat(chunks).toString('utf8');
}
function json(raw){try{const x=JSON.parse(raw||'{}');if(!x||typeof x!=='object'||Array.isArray(x))throw Error();return x}catch{throw Object.assign(Error('JSON 格式错误'),{status:400})}}
export function createGateway({adminToken,dataFile,sourceFile,agentsFile,origins=[],allowLocalAgents=false,fetchImpl=fetch,now=Date.now}){
 if(typeof adminToken!=='string'||adminToken.length<32)throw Error('PLATFORM_ADMIN_TOKEN 至少需要 32 个字符');
 if(!dataFile)throw Error('必须指定持久化文件');
 let state=readJson(dataFile,empty());
 const source=sourceFile?readJson(sourceFile,{}):{},agents=agentsFile?readJson(agentsFile,[]):[];
 const persist=()=>saveFile(dataFile,state);
 const log=(trace,subject,action,code)=>{state.logs.unshift({time:now(),trace,subject,action,code});state.logs=state.logs.slice(0,5000);persist()};
 const authorize=(req,scope,resource)=>{
  const header=req.headers.authorization||'',value=header.startsWith('Bearer ')?header.slice(7):'';
  const token=state.tokens.find(t=>equal(t.digest,hash(value)));
  if(!token||token.revoked||token.expiresAt<=now())return {code:401};
  if(!token.scopes.includes(scope))return {code:403};
  if(scope==='agents:invoke'&&!token.agentIds?.includes(resource)||scope==='campus:write'&&!token.campusKinds?.includes(resource))return {code:403};
  const recent=(state.rates[token.id]||[]).filter(t=>t>now()-60000);
  if(recent.length>=token.limit)return {code:429};
  state.rates[token.id]=[...recent,now()];return {code:200,token};
 };
 function syncCampus(kind,input,trace,reply){
  const mapping=input.mapping;
  if(typeof input.batchId!=='string'||!input.batchId.trim()||input.batchId.length>100||typeof input.contract!=='string'||!input.contract.trim()||input.contract.length>80||
   !mapping||campusFields[kind].some(f=>typeof mapping[f]!=='string'||!mapping[f].trim())||
   new Set(campusFields[kind].map(f=>mapping[f])).size!==campusFields[kind].length||!Array.isArray(input.records)||input.records.length>1000||
   input.records.some(r=>!r||typeof r!=='object'||Array.isArray(r)||campusFields[kind].some(f=>!Object.hasOwn(r,mapping[f])||r[mapping[f]]!==null&&!['string','number','boolean'].includes(typeof r[mapping[f]]))))return reply(400,{error:'批次、契约、字段映射或记录无效'});
  const records=input.records.map(r=>Object.fromEntries(campusFields[kind].map(f=>[f,r[mapping[f]]])));
  const fingerprint=hash(JSON.stringify([input.contract,records])),old=state.batches.find(b=>b.kind===kind&&b.batchId===input.batchId);
  if(old){if(old.fingerprint!==fingerprint)return reply(409,{error:'批次内容冲突'});return reply(200,{receipt:old,duplicate:true})}
  const receipt={id:randomUUID(),kind,batchId:input.batchId,contract:input.contract,count:records.length,fingerprint,trace,time:now(),records};
  state.batches.unshift(receipt);log(trace,kind,'校园镜像同步',200);return reply(200,{receipt});
 }
 const server=http.createServer(async(req,res)=>{
  const trace=randomUUID(),origin=req.headers.origin;
  const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Trace-ID':trace,...(origin&&origins.includes(origin)?{'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Expose-Headers':'X-Trace-ID'}:{})});res.end(JSON.stringify(data))};
  try{
   if(origin&&!origins.includes(origin))return reply(403,{error:'来源未授权'});
   if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':origin||'null','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,X-Event-ID,X-Timestamp,X-Signature','Vary':'Origin'});return res.end()}
   const path=new URL(req.url,'http://localhost').pathname;
   if(path==='/health'&&req.method==='GET')return reply(200,{status:'ok'});
   if(path==='/openapi.json'&&req.method==='GET'){
    const paths=Object.fromEntries(Object.keys(fields).map(key=>['/api/v1/'+key,{get:{summary:'读取 '+key,security:[{bearer:[]}],description:'权限 '+key+':read',responses:{'200':{description:'摘要数组',content:{'application/json':{schema:{type:'array',items:{type:'object',properties:Object.fromEntries(fields[key].map(f=>[f,{type:f==='score'||f==='courseId'||f==='id'&&['courses','results'].includes(key)?'number':'string'}]))}}}}},'401':{description:'凭据无效'},'403':{description:'权限不足'},'429':{description:'超过限额'}}}}]));
    const post=(summary,security,parameters=[])=>({post:{summary,security,parameters,requestBody:{required:true,content:{'application/json':{schema:{type:'object'}}}},responses:{'200':{description:'处理成功'},'400':{description:'请求无效'},'401':{description:'凭据或签名无效'},'403':{description:'权限不足'},'409':{description:'重复编号内容冲突'},'429':{description:'超过限额'}}}});
    const param=name=>({name,in:'path',required:true,schema:{type:'string'}});
    paths['/api/v1/agents/{id}/chat/completions']=post('兼容智能体对话',[{bearer:[]}],[param('id')]);
    paths['/api/v1/campus/{kind}/sync']=post('校园镜像同步',[{bearer:[]}],[param('kind')]);
    paths['/api/v1/inbound/{id}']=post('签名事件入站',[],[param('id'),...['X-Event-ID','X-Timestamp','X-Signature'].map(name=>({name,in:'header',required:true,schema:{type:'string'}}))]);
    return reply(200,{openapi:'3.0.3',info:{title:'数字分身开放平台网关',version:'1.0.0'},components:{securitySchemes:{bearer:{type:'http',scheme:'bearer'}}},paths});
   }
   if(path.startsWith('/admin/')){
    if(!equal(req.headers.authorization,'Bearer '+adminToken)){log(trace,'admin','鉴权失败',401);return reply(401,{error:'管理员凭据无效'})}
    if(path==='/admin/state'&&req.method==='GET')return reply(200,{...state,tokens:state.tokens.map(({digest,...t})=>t),channels:state.channels.map(({key,...c})=>c),agents:agents.map(({id,model,enabled})=>({id,model,enabled})),rates:undefined,logs:state.logs.slice(0,100)});
    const input=req.method==='POST'?json(await body(req)):{};
    if(path==='/admin/tokens'&&req.method==='POST'){
     const selected=Array.isArray(input.scopes)?[...new Set(input.scopes)]:[];
     const agentIds=Array.isArray(input.agentIds)?[...new Set(input.agentIds)]:[],allowedKinds=Array.isArray(input.campusKinds)?[...new Set(input.campusKinds)]:[];
     if(typeof input.name!=='string'||!input.name.trim()||input.name.length>60||!selected.length||selected.some(x=>!scopes.includes(x))||
      selected.includes('agents:invoke')&&(!agentIds.length||agentIds.some(id=>!agents.some(a=>a.id===id&&a.enabled!==false)))||
      selected.includes('campus:write')&&(!allowedKinds.length||allowedKinds.some(k=>!kinds.includes(k)))||
      !Number.isInteger(input.limit)||input.limit<1||input.limit>1000||!Number.isInteger(input.hours)||input.hours<1||input.hours>8760)return reply(400,{error:'令牌配置或资源范围无效'});
     const value='dp_'+random(),token={id:randomUUID(),name:input.name.trim(),scopes:selected,agentIds:selected.includes('agents:invoke')?agentIds:[],campusKinds:selected.includes('campus:write')?allowedKinds:[],limit:input.limit,expiresAt:now()+input.hours*3600000,revoked:false,digest:hash(value)};
     state.tokens.unshift(token);log(trace,token.id,'创建令牌',201);const {digest,...safe}=token;return reply(201,{token:safe,value});
    }
    const revoke=path.match(/^\/admin\/tokens\/([^/]+)\/revoke$/);
    if(revoke&&req.method==='POST'){const t=state.tokens.find(t=>t.id===revoke[1]);if(!t)return reply(404,{error:'令牌不存在'});t.revoked=true;delete state.rates[t.id];log(trace,t.id,'撤销令牌',200);return reply(200,{ok:true})}
    if(path==='/admin/channels'&&req.method==='POST'){
     if(typeof input.name!=='string'||!input.name.trim()||!['Webhook','飞书Bot'].includes(input.kind))return reply(400,{error:'通道配置无效'});
     const secret=random(),channel={id:randomUUID(),name:input.name.trim().slice(0,60),kind:input.kind,enabled:true,key:hash(secret)};
     state.channels.unshift(channel);log(trace,channel.id,'创建通道',201);const {key,...safe}=channel;return reply(201,{channel:safe,secret});
    }
    const channelPath=path.match(/^\/admin\/channels\/([^/]+)\/(disable|enable|rotate)$/);
    if(channelPath&&req.method==='POST'){
     const c=state.channels.find(c=>c.id===channelPath[1]);if(!c)return reply(404,{error:'通道不存在'});
     if(channelPath[2]==='rotate'){const secret=random();c.key=hash(secret);log(trace,c.id,'轮换密钥',200);return reply(200,{secret})}
     c.enabled=channelPath[2]==='enable';log(trace,c.id,'变更通道状态',200);return reply(200,{enabled:c.enabled});
    }
    const retry=path.match(/^\/admin\/events\/([^/]+)\/retry$/);
    if(retry&&req.method==='POST'){
     const event=state.events.find(e=>e.id===retry[1]),c=state.channels.find(c=>c.id===event?.channelId);
     if(!event||event.status!=='失败'||!c?.enabled)return reply(409,{error:'回执不可重试'});
     event.attempts++;event.status='成功';log(event.trace,c.id,'重试事件',200);return reply(200,{receipt:event});
    }
    const sync=path.match(/^\/admin\/campus\/(.+)\/sync$/),kind=sync&&decodeURIComponent(sync[1]);
    if(kind&&req.method==='POST'&&kinds.includes(kind))return syncCampus(kind,input,trace,reply);
    return reply(404,{error:'管理接口不存在'});
   }
   const resource=path.match(/^\/api\/v1\/(courses|classes|organizations|users|materials|results)$/);
   if(resource&&req.method==='GET'){
    const key=resource[1],a=authorize(req,key+':read');log(trace,a.token?.id||'client','GET '+path,a.code);
    return reply(a.code,a.code===200?pickRows(source,key):{error:'请求未获授权或超过限额'});
   }
   const inbound=path.match(/^\/api\/v1\/inbound\/([^/]+)$/);
   if(inbound&&req.method==='POST'){
    const c=state.channels.find(x=>x.id===inbound[1]&&x.enabled);
    const raw=await body(req),eventId=req.headers['x-event-id'],timestamp=Number(req.headers['x-timestamp']),provided=req.headers['x-signature'];
    if(!c||typeof eventId!=='string'||!eventId||eventId.length>100||!Number.isFinite(timestamp)||Math.abs(now()-timestamp)>300000){log(trace,'inbound','拒绝事件',401);return reply(401,{error:'通道或时间戳无效'})}
    const expected=createHmac('sha256',c.key).update(timestamp+'.'+eventId+'.'+raw).digest('hex');
    if(typeof provided!=='string'||!equal(provided,expected)){log(trace,c.id,'签名错误',401);return reply(401,{error:'签名无效'})}
    const payload=json(raw),fingerprint=hash(raw),old=state.events.find(e=>e.channelId===c.id&&e.eventId===eventId);
    if(old){if(old.fingerprint!==fingerprint)return reply(409,{error:'事件编号内容冲突'});return reply(old.status==='失败'?503:200,{receipt:old,duplicate:true})}
    const receipt={id:randomUUID(),channelId:c.id,eventId,fingerprint,payload,status:payload.simulateFailure===true?'失败':'成功',attempts:1,trace,time:now()};
    state.events.unshift(receipt);log(trace,c.id,'接收事件',receipt.status==='成功'?200:503);
    return reply(receipt.status==='成功'?200:503,{receipt});
   }
   const campus=path.match(/^\/api\/v1\/campus\/(.+)\/sync$/);
   if(campus&&req.method==='POST'){
    const kind=decodeURIComponent(campus[1]),a=authorize(req,'campus:write',kind);
    if(a.code!==200||!kinds.includes(kind)){log(trace,a.token?.id||'client','校园同步',a.code!==200?a.code:404);return reply(a.code!==200?a.code:404,{error:'同步请求不可用'})}
    return syncCampus(kind,json(await body(req)),trace,reply);
   }
   const agent=path.match(/^\/api\/v1\/agents\/([^/]+)\/chat\/completions$/);
   if(agent&&req.method==='POST'){
    const a=authorize(req,'agents:invoke',agent[1]),config=agents.find(x=>x.id===agent[1]&&x.enabled!==false);
    if(a.code!==200||!config){log(trace,a.token?.id||'client','智能体请求',a.code!==200?a.code:404);return reply(a.code!==200?a.code:404,{error:'请求不可用'})}
    const input=json(await body(req));if(!Array.isArray(input.messages)||!input.messages.length||input.messages.some(m=>!m||!['user','assistant','system'].includes(m.role)||typeof m.content!=='string'))return reply(400,{error:'消息格式无效'});
    let target;try{target=new URL(config.url)}catch{return reply(502,{error:'上游地址无效'})}
    if(target.username||target.password||target.hash||target.search||target.protocol!=='https:'&&!(allowLocalAgents&&target.protocol==='http:'&&['127.0.0.1','localhost'].includes(target.hostname)))return reply(502,{error:'上游地址不符合策略'});
    const key=config.keyEnv&&process.env[config.keyEnv];
    if(config.keyEnv&&!key){log(trace,config.id,'上游凭据缺失',502);return reply(502,{error:'上游凭据未配置'})}
    try{
     const response=await fetchImpl(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})},body:JSON.stringify({model:config.model||input.model||'default',messages:input.messages,stream:false})});
     if(!response.ok)throw Error('upstream');const result=await response.json();
     if(!Array.isArray(result.choices))throw Error('contract');
     log(trace,a.token.id,'智能体调用',200);return reply(200,result);
    }catch{log(trace,a.token.id,'智能体调用失败',502);return reply(502,{error:'上游调用失败或响应契约无效'})}
   }
   return reply(404,{error:'接口不存在'});
  }catch(e){return reply(e.status||500,{error:e.status?e.message:'服务处理失败'})}
 });
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const server=createGateway({adminToken:process.env.PLATFORM_ADMIN_TOKEN,dataFile:resolve(process.env.PLATFORM_STATE_FILE||'./local-data/open-platform.json'),
  sourceFile:process.env.PLATFORM_SOURCE_FILE,agentsFile:process.env.PLATFORM_AGENTS_FILE,
  origins:(process.env.PLATFORM_ALLOWED_ORIGINS||'').split(',').filter(Boolean),allowLocalAgents:process.env.PLATFORM_ALLOW_LOCAL_AGENTS==='1'});
 server.listen(Number(process.env.PORT||4175),'127.0.0.1',()=>console.log('开放平台网关已监听 http://127.0.0.1:'+server.address().port));
}
