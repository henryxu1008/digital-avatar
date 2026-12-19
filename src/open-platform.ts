import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';

export const openPages=['API与令牌','外部智能体与通道','校园系统集成'] as const;
export const apiRoutes=[
 {path:'/api/v1/courses',scope:'courses:read',summary:'读取课程摘要'},
 {path:'/api/v1/classes',scope:'classes:read',summary:'读取班级摘要'},
 {path:'/api/v1/organizations',scope:'organizations:read',summary:'读取组织摘要'}
] as const;
export type ApiScope=typeof apiRoutes[number]['scope'];
export const campusKinds=['统一认证','教务系统','课程平台','数据中台'] as const;
export type CampusKind=typeof campusKinds[number];
export type ConnectionKind='H5链接'|'OpenAI兼容'|'Webhook'|'飞书Bot';
export type ApiToken={id:string;name:string;digest:string;scopes:ApiScope[];limit:number;createdAt:number;expiresAt:number;revoked:boolean};
export type Connection={id:string;name:string;kind:ConnectionKind;url:string;roles:('学生端'|'教师端')[];capabilities:string;network:'校内'|'允许外网';enabled:boolean;signingDigest?:string};
export type CampusConfig={kind:CampusKind;name:string;contract:string;mapping:Record<string,string>;enabled:boolean};
export type PlatformLog={id:string;time:number;category:'API'|'通道'|'校园';subject:string;action:string;status:'成功'|'拒绝'|'失败'|'重复';code:string;trace:string;detail:string;actorId:string};
export type EventReceipt={id:string;connectionId:string;eventId:string;time:number;status:'成功'|'失败';attempts:number;trace:string};
export type CampusReceipt={id:string;kind:CampusKind;eventId:string;time:number;status:'成功'|'失败';count:number;trace:string};
export type OpenPlatformState={tokens:ApiToken[];connections:Connection[];campus:CampusConfig[];logs:PlatformLog[];events:EventReceipt[];syncs:CampusReceipt[];snapshots?:Partial<Record<CampusKind,Record<string,string>[]>>};
export const emptyPlatform=():OpenPlatformState=>({tokens:[],connections:[],campus:[],logs:[],events:[],syncs:[]});
export const platformState=(s:Store):OpenPlatformState=>s.openPlatform||emptyPlatform();
const allowed=(s:Store,u:User,page:string)=>canManageAdminPage(s,u,page);
const time=()=>Date.now();
const id=()=>crypto.randomUUID();
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const secret=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
async function digest(value:string){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))))}
async function signature(key:string,body:string){
 const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(body))));
}
function save(s:Store,p:OpenPlatformState){return {...s,openPlatform:p}}
function log(s:Store,u:User,p:OpenPlatformState,row:Omit<PlatformLog,'id'|'time'|'actorId'|'trace'>,trace:string=id()){
 const entry:PlatformLog={...row,id:id(),time:time(),actorId:u.id,trace};
 return save(s,{...p,logs:[entry,...p.logs]});
}
export function visiblePlatform(s:Store,u:User,page:typeof openPages[number]){
 if(!allowed(s,u,page))return emptyPlatform();
 const p=platformState(s),category=page==='API与令牌'?'API':page==='外部智能体与通道'?'通道':'校园';
 return {...emptyPlatform(),tokens:category==='API'?p.tokens:[],connections:category==='通道'?p.connections:[],campus:category==='校园'?p.campus:[],events:category==='通道'?p.events:[],syncs:category==='校园'?p.syncs:[],snapshots:category==='校园'?p.snapshots:undefined,logs:p.logs.filter(l=>l.category===category)};
}
function intranetHost(host:string){
 return host==='localhost'||host==='127.0.0.1'||host.endsWith('.internal')||host.endsWith('.local')||host.endsWith('.campus.test')||
  /^10\.\d+\.\d+\.\d+$/.test(host)||/^192\.168\.\d+\.\d+$/.test(host)||/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host);
}
export async function createApiToken(s:Store,u:User,input:{name:string;scopes:ApiScope[];limit:number;hours:number}){
 const name=input.name.trim(),scopes=[...new Set(input.scopes)];
 if(!allowed(s,u,'API与令牌')||!name||name.length>60||!scopes.length||scopes.some(v=>!apiRoutes.some(r=>r.scope===v))||
 !Number.isInteger(input.limit)||input.limit<1||input.limit>1000||!Number.isInteger(input.hours)||input.hours<1||input.hours>8760)return {store:s};
 const value='demo_'+secret(),p=platformState(s),now=time();
 const token:ApiToken={id:id(),name,digest:await digest(value),scopes,limit:input.limit,createdAt:now,expiresAt:now+input.hours*3600000,revoked:false};
 const next=log(s,u,{...p,tokens:[token,...p.tokens]},{category:'API',subject:name,action:'创建测试令牌',status:'成功',code:'201',detail:scopes.join(', ')});
 return {store:audit(next,u,'创建开放平台测试令牌 '+name),value};
}
export function revokeApiToken(s:Store,u:User,tokenId:string){
 const p=platformState(s),t=p.tokens.find(t=>t.id===tokenId);
 if(!allowed(s,u,'API与令牌')||!t||t.revoked)return s;
 return audit(log(s,u,{...p,tokens:p.tokens.map(x=>x.id===tokenId?{...x,revoked:true}:x)},{category:'API',subject:t.name,action:'撤销令牌',status:'成功',code:'200',detail:'后续调用将被拒绝'}),u,'撤销开放平台令牌 '+t.name);
}
export async function simulateApi(s:Store,u:User,value:string,path:string){
 if(!allowed(s,u,'API与令牌'))return {store:s,code:403,data:null};
 const p=platformState(s),hash=await digest(value.trim()),token=p.tokens.find(t=>t.digest===hash),route=apiRoutes.find(r=>r.path===path),trace=id();
 let code=200,detail='请求成功';
 if(!token||token.revoked||token.expiresAt<=time()){code=401;detail='令牌无效、过期或已撤销'}
 else if(!route){code=404;detail='接口不存在'}
 else if(!token.scopes.includes(route.scope)){code=403;detail='令牌缺少接口权限'}
 // Count successful requests across all routes for this token.
 if(code===200&&token&&p.logs.filter(l=>l.category==='API'&&l.subject===token.id&&l.action.startsWith('GET ')&&l.time>time()-60000&&l.status==='成功').length>=token.limit){code=429;detail='请求频率超过每分钟限制'}
 const data=code!==200?null:path==='/api/v1/courses'?s.courses.map(c=>({id:c.id,name:c.name,classId:c.classId})):
 path==='/api/v1/classes'?s.classes.map(c=>({id:c.id,name:c.name,orgId:c.orgId})):
 s.orgs.map(o=>({id:o.id,name:o.name,parentId:o.parentId}));
 return {store:log(s,u,p,{category:'API',subject:token?.id||'未知令牌',action:'GET '+(route?.path||'未知接口'),status:code===200?'成功':'拒绝',code:String(code),detail},trace),code,data,trace};
}
export function openApiDocument(){
 return {openapi:'3.0.3',info:{title:'数字分身本地模拟接口',version:'1.0.0',description:'仅供本地演示，需由正式服务端实现并核验。'},servers:[{url:'/'}],
 components:{securitySchemes:{bearer:{type:'http',scheme:'bearer'}}},security:[{bearer:[]}],
 paths:Object.fromEntries(apiRoutes.map(r=>[r.path,{get:{summary:r.summary,description:'所需权限 '+r.scope,responses:{'200':{description:'摘要数组'},'401':{description:'令牌无效'},'403':{description:'权限不足'},'429':{description:'请求过于频繁'}}}}]))};
}
export function saveConnection(s:Store,u:User,input:Omit<Connection,'id'|'enabled'|'signingDigest'> & {id?:string;enabled:boolean},signingDigest?:string){
 if(!allowed(s,u,'外部智能体与通道'))return s;
 const name=input.name.trim(),p=platformState(s),old=p.connections.find(c=>c.id===input.id);
 let url:URL;try{url=new URL(input.url)}catch{return s}
 if(!name||name.length>60||!['H5链接','OpenAI兼容','Webhook','飞书Bot'].includes(input.kind)||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
 !input.roles.length||input.roles.some(r=>!['学生端','教师端'].includes(r))||!input.capabilities.trim()||
 !['校内','允许外网'].includes(input.network)||(input.network==='校内'&&!intranetHost(url.hostname))||(input.id&&!old))return s;
 const c:Connection={id:old?.id||id(),name,kind:input.kind,url:url.toString(),roles:[...new Set(input.roles)],capabilities:input.capabilities.trim().slice(0,500),network:input.network,enabled:input.enabled,signingDigest:signingDigest||old?.signingDigest};
 return audit(log(s,u,{...p,connections:[c,...p.connections.filter(x=>x.id!==c.id)]},{category:'通道',subject:c.name,action:old?'更新接入':'新增接入',status:'成功',code:'200',detail:c.kind}),u,'保存外部接入 '+name);
}
export async function rotateConnectionSecret(s:Store,u:User,connectionId:string){
 const p=platformState(s),c=p.connections.find(x=>x.id===connectionId);
 if(!allowed(s,u,'外部智能体与通道')||!c||!['Webhook','飞书Bot'].includes(c.kind))return {store:s};
 const value=secret(),signingDigest=await digest(value);
 return {store:audit(save(s,{...p,connections:p.connections.map(x=>x.id===c.id?{...x,signingDigest}:x)}),u,'轮换通道测试签名密钥 '+c.name),value};
}
export async function simulateEvent(s:Store,u:User,input:{connectionId:string;secret:string;eventId:string;timestamp:number;fail:boolean;invalidSignature:boolean}){
 if(!allowed(s,u,'外部智能体与通道'))return {store:s,code:'403',trace:undefined};
 const p=platformState(s),c=p.connections.find(x=>x.id===input.connectionId),trace=id(),eventId=input.eventId.trim();
 const finish=(code:string,detail:string,status:PlatformLog['status'],next=p)=>({store:log(s,u,next,{category:'通道',subject:c?.name||'未知通道',action:'接收事件',status,code,detail},trace),code,trace});
 if(!c?.enabled||!['Webhook','飞书Bot'].includes(c.kind)||!c.roles.length)return finish('403','通道未启用或未授权','拒绝');
 if(!eventId||eventId.length>100||!Number.isFinite(input.timestamp)||Math.abs(time()-input.timestamp)>300000)return finish('400','事件编号无效或时间戳超出五分钟','拒绝');
 if(!c.signingDigest||await digest(input.secret)!==c.signingDigest)return finish('401','签名凭据无效','拒绝');
 const body=input.timestamp+'.'+eventId,provided=await signature(input.secret,input.invalidSignature?body+'.invalid':body),expected=await signature(input.secret,body);
 if(provided!==expected)return finish('401','签名校验失败','拒绝');
 const old=p.events.find(e=>e.connectionId===c.id&&e.eventId===eventId);
 if(old)return finish(old.status==='成功'?'200':'503','返回原回执 '+old.trace,old.status==='成功'?'重复':'失败');
 const receipt:EventReceipt={id:id(),connectionId:c.id,eventId,time:time(),status:input.fail?'失败':'成功',attempts:1,trace};
 return finish(input.fail?'503':'200',input.fail?'模拟处理失败，可重试':'事件处理完成',input.fail?'失败':'成功',{...p,events:[receipt,...p.events]});
}
export function retryEvent(s:Store,u:User,receiptId:string){
 const p=platformState(s),r=p.events.find(e=>e.id===receiptId),c=p.connections.find(c=>c.id===r?.connectionId);
 if(!allowed(s,u,'外部智能体与通道')||!r||r.status!=='失败'||!c?.enabled)return s;
 return log(s,u,{...p,events:p.events.map(e=>e.id===r.id?{...e,status:'成功',attempts:e.attempts+1}:e)},{category:'通道',subject:c.name,action:'重试事件',status:'成功',code:'200',detail:'事件 '+r.eventId},r.trace);
}
export function simulateConnection(s:Store,u:User,connectionId:string,role:'学生端'|'教师端',invalid:boolean){
 if(!allowed(s,u,'外部智能体与通道'))return {store:s,code:'403'};
 const p=platformState(s),c=p.connections.find(x=>x.id===connectionId);
 const code=!c?.enabled||!c.roles.includes(role)?'403':invalid?'502':'200';
 return {store:log(s,u,p,{category:'通道',subject:c?.name||'未知接入',action:'模拟访问',status:code==='200'?'成功':'拒绝',code,detail:code==='200'?'本地模拟访问通过':code==='502'?'模拟连接失败':'接入停用或角色未授权'}),code};
}
export function portalConnections(s:Store,u:User){
 const actor=activeUser(s,u.id);
 if(!actor||(actor.role!=='学生端'&&actor.role!=='教师端'))return [];
 return platformState(s).connections.filter(c=>c.enabled&&c.roles.includes(actor.role as '学生端'|'教师端')&&['H5链接','OpenAI兼容'].includes(c.kind))
  .map(({id,name,kind,capabilities,url})=>({id,name,kind,capabilities,url}));
}
export function testPortalAgent(s:Store,u:User,connectionId:string,question:string){
 const c=portalConnections(s,u).find(x=>x.id===connectionId),q=question.trim();
 if(!c||c.kind!=='OpenAI兼容'||!q||q.length>1000)return undefined;
 return '本地模拟响应：已接收问题“'+q+'”。正式响应需接入校方网关。';
}
export const campusFields:Record<CampusKind,string[]>={
 '统一认证':['用户编号','角色'], '教务系统':['用户编号','组织编号','课程编号','班级编号'],
 '课程平台':['课程编号','资料名称','任务结果'], '数据中台':['用户编号','组织编号','课程编号','班级编号','任务结果']
};
export function saveCampus(s:Store,u:User,c:CampusConfig){
 if(!allowed(s,u,'校园系统集成')||!campusKinds.includes(c.kind)||!c.name.trim()||!c.contract.trim()||
 campusFields[c.kind].some(f=>!c.mapping[f]?.trim())||new Set(campusFields[c.kind].map(f=>c.mapping[f].trim())).size!==campusFields[c.kind].length)return s;
 const p=platformState(s),next={...c,name:c.name.trim().slice(0,60),contract:c.contract.trim().slice(0,80)};
 return audit(save(s,{...p,campus:[next,...p.campus.filter(x=>x.kind!==c.kind)]}),u,'保存校园集成 '+c.kind);
}
export function simulateCampus(s:Store,u:User,kind:CampusKind,eventId:string,fail=false){
 if(!allowed(s,u,'校园系统集成'))return {store:s,code:'403',trace:undefined};
 const p=platformState(s),c=p.campus.find(x=>x.kind===kind),trace=id(),key=eventId.trim();
 const finish=(code:string,detail:string,status:PlatformLog['status'],next=p)=>({store:log(s,u,next,{category:'校园',subject:kind,action:'模拟同步',status,code,detail},trace),code,trace});
 if(!c?.enabled||!key||key.length>100)return finish('400','集成未启用或批次编号无效','拒绝');
 const previous=p.syncs.find(x=>x.kind===kind&&x.eventId===key);
 if(previous)return finish(previous.status==='成功'?'200':'503','返回原回执 '+previous.trace,previous.status==='成功'?'重复':'失败');
 const rows=campusPreview(s,u,kind),count=rows.length;
 const receipt:CampusReceipt={id:id(),kind,eventId:key,time:time(),status:fail?'失败':'成功',count:fail?0:count,trace};
 return finish(fail?'503':'200',fail?'模拟上游超时，可重试':'本地镜像核对 '+count+' 条，未修改业务数据',fail?'失败':'成功',{...p,syncs:[receipt,...p.syncs],snapshots:fail?p.snapshots:{...p.snapshots,[kind]:rows}});
}
export function campusPreview(s:Store,u:User,kind:CampusKind):Record<string,string>[]{
 if(!allowed(s,u,'校园系统集成'))return [];
 const c=platformState(s).campus.find(x=>x.kind===kind);
 if(!c?.enabled)return [];
 const rows:Record<string,string>[]=kind==='统一认证'?s.users.filter(x=>x.status==='启用').map(x=>({'用户编号':x.id,'角色':x.role})):
 kind==='教务系统'?s.courses.map(x=>({'用户编号':x.createdBy||'','组织编号':s.classes.find(c=>c.id===x.classId)?.orgId||'','课程编号':String(x.id),'班级编号':x.classId})):
 kind==='课程平台'?s.courses.flatMap(x=>[...x.materials.map(m=>({'课程编号':String(x.id),'资料名称':m,'任务结果':''})),...s.works.filter(w=>w.courseId===x.id&&w.status==='已发布').map(w=>({'课程编号':String(x.id),'资料名称':'','任务结果':w.title+' · '+w.score}))]):
 s.orgs.map(o=>({'用户编号':'','组织编号':o.id,'课程编号':'','班级编号':'','任务结果':''}));
 return rows.map(row=>Object.fromEntries(campusFields[kind].map(f=>[c.mapping[f],row[f]||''])));
}
export function simulateCampusLogin(s:Store,u:User,externalId:string,role:string){
 if(!allowed(s,u,'校园系统集成'))return {store:s,code:'403'};
 const p=platformState(s),c=p.campus.find(x=>x.kind==='统一认证');
 const match=c?.enabled&&p.snapshots?.['统一认证']?.find(row=>row[c.mapping['用户编号']]===externalId.trim()&&row[c.mapping['角色']]===role);
 const code=match?'200':'401';
 return {store:log(s,u,p,{category:'校园',subject:'统一认证',action:'模拟认证回执',status:match?'成功':'拒绝',code,detail:match?'映射身份与角色匹配，未创建登录会话':'身份或角色不匹配'}),code};
}
export function retryCampus(s:Store,u:User,receiptId:string){
 const p=platformState(s),r=p.syncs.find(x=>x.id===receiptId),c=p.campus.find(x=>x.kind===r?.kind);
 if(!allowed(s,u,'校园系统集成')||!r||r.status!=='失败'||!c?.enabled)return s;
 const rows=campusPreview(s,u,r.kind);
 return log(s,u,{...p,snapshots:{...p.snapshots,[r.kind]:rows},syncs:p.syncs.map(x=>x.id===r.id?{...x,status:'成功',count:rows.length}:x)},{category:'校园',subject:r.kind,action:'重试同步',status:'成功',code:'200',detail:'批次 '+r.eventId},r.trace);
}
