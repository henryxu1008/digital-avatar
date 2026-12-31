import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';

export type McpTool={name:string;description:string;inputSchema:Record<string,unknown>;enabled:boolean;roles:('教师端'|'学生端')[];readOnly:boolean};
export type McpService={revision?:number;id:string;name:string;endpoint:string;enabled:boolean;tools:McpTool[];updatedAt:string};
export type McpRef={serviceId:string;toolName:string};
export type McpCallRecord={id:string;actorId:string;origin?:'admin'|'avatar';avatarId?:number;ref:McpRef;time:string;durationMs:number;status:'成功'|'失败'};
export function validMcpEndpoint(value:string){
 try{const u=new URL(value);return !u.username&&!u.password&&!u.search&&!u.hash&&(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))}catch{return false}
}
export function saveMcpService(s:Store,u:User,item:McpService):Store{
 if(!canManageAdminPage(s,u,'MCP工具管理')||!/^mcp-[a-zA-Z0-9-]{1,80}$/.test(item.id)||!item.name.trim()||item.name.length>80||!validMcpEndpoint(item.endpoint)||new Set(item.tools.map(t=>t.name)).size!==item.tools.length||
  item.tools.some(t=>!/^[-a-zA-Z0-9_.]{1,128}$/.test(t.name)||!t.inputSchema||t.inputSchema.type!=='object'||t.roles.some(r=>!['教师端','学生端'].includes(r))))return s;
 const all=s.mcpServices||[],old=all.find(x=>x.id===item.id),next={...item,name:item.name.trim(),updatedAt:new Date().toISOString()};
 if(old&&old.endpoint!==item.endpoint&&item.tools.some(t=>t.enabled||t.roles.length))return s;
 return audit({...s,mcpServices:old?all.map(x=>x.id===item.id?next:x):[next,...all]},u,(old?'更新':'新增')+' MCP 服务 '+next.name);
}
export function availableMcpTools(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!actor||actor.role!=='教师端'&&actor.role!=='学生端')return [];
 return (s.mcpServices||[]).filter(x=>x.enabled).flatMap(service=>service.tools.filter(t=>t.enabled&&t.roles.includes(actor.role as '教师端'|'学生端')).map(tool=>({service,tool,ref:{serviceId:service.id,toolName:tool.name}})));
}
export function mcpRefKey(ref:McpRef){return JSON.stringify([ref.serviceId,ref.toolName])}
export function mountedMcpTools(s:Store,u:User,avatarId:number){
 const actor=activeUser(s,u.id),avatar=actor&&s.personal[actor.id]?.avatars.find(a=>a.id===avatarId);
 const keys=new Set((avatar?.mcpTools||[]).map(mcpRefKey));return availableMcpTools(s,u).filter(x=>keys.has(mcpRefKey(x.ref)));
}
export function saveAvatarMcp(s:Store,u:User,id:number,refs:McpRef[]):Store{
 const actor=activeUser(s,u.id),p=actor&&s.personal[actor.id];if(!actor||!['教师端','学生端'].includes(actor.role)||!p||!p.avatars.some(a=>a.id===id))return s;
 const allowed=new Map(availableMcpTools(s,actor).map(x=>[mcpRefKey(x.ref),x.ref]));
 if(refs.some(r=>!allowed.has(mcpRefKey(r))))return s;
 const unique=[...new Map(refs.map(r=>[mcpRefKey(r),r])).values()];
 return {...s,personal:{...s.personal,[actor.id]:{...p,avatars:p.avatars.map(a=>a.id===id?{...a,mcpTools:unique}:a)}}};
}

type RpcMessage={id?:number;result?:unknown;error?:{message?:string}};
async function rpcResponse(response:Response,id:number):Promise<RpcMessage|undefined>{
 if(!response.headers.get('content-type')?.includes('text/event-stream')){
  const body=await response.text();if(body.length>2000000)throw Error('MCP 响应超过大小限制。');
  try{return JSON.parse(body)}catch{throw Error('MCP 响应格式无效。')}
 }
 const reader=response.body?.getReader();if(!reader)throw Error('MCP 响应为空。');
 const decoder=new TextDecoder();let buffer='',size=0;
 try{
  for(;;){
   const part=await reader.read();if(part.done)break;
   size+=part.value.byteLength;if(size>2000000)throw Error('MCP 响应超过大小限制。');
   buffer+=decoder.decode(part.value,{stream:true});
   const events=buffer.split(/\r?\n\r?\n/);buffer=events.pop()||'';
   for(const event of events){
    const data=event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
    if(!data)continue;try{const value=JSON.parse(data) as RpcMessage;if(value.id===id)return value}catch{}
   }
  }
 }finally{await reader.cancel().catch(()=>{})}
}
/** Streamable HTTP, with no persisted credentials. Servers must allow the browser origin. */
async function withMcp<T>(endpoint:string,run:(send:(method:string,params:Record<string,unknown>)=>Promise<unknown>)=>Promise<T>){
 if(!validMcpEndpoint(endpoint))throw Error('MCP 地址必须使用 HTTPS 或本机 HTTP。');
 let session='',version='2025-03-26',nextId=0;
 const send=async(method:string,params:Record<string,unknown>,notification=false)=>{
  const id=++nextId,headers:Record<string,string>={'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':version};
  if(session)headers['Mcp-Session-Id']=session;
  const response=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...(notification?{}:{id}),method,params}),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('MCP 请求失败 · HTTP '+response.status);
  session=response.headers.get('Mcp-Session-Id')||session;
  if(notification)return;
  const message=await rpcResponse(response,id);
  if(!message||message.id!==id)throw Error('MCP 响应缺少匹配的请求编号。');
  if(message.error)throw Error(message.error.message||'MCP 服务返回错误。');return message.result;
 };
 const init=await send('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'digital-avatar',version:'1.0'}}) as {protocolVersion?:string}|undefined;
 if(!init?.protocolVersion)throw Error('MCP 初始化失败。');
 if(!['2025-03-26','2025-06-18','2025-11-25'].includes(init.protocolVersion))throw Error('MCP 协议版本暂不支持。');
 version=init.protocolVersion;await send('notifications/initialized',{},true);
 return await run(send);
}
export async function requestMcp(endpoint:string,method:'tools/list'|'tools/call',params:Record<string,unknown>={}){
 return withMcp(endpoint,send=>send(method,params));
}
export async function discoverMcpTools(endpoint:string):Promise<McpTool[]>{
 return withMcp(endpoint,async send=>{
 const tools:McpTool[]=[];let cursor:string|undefined;
 for(let i=0;i<20;i++){
  const result=await send('tools/list',cursor?{cursor}:{}) as {tools?:{name:string;description?:string;inputSchema?:Record<string,unknown>;annotations?:{readOnlyHint?:boolean}}[];nextCursor?:string};
  if(!Array.isArray(result?.tools))throw Error('服务未返回有效工具列表。');
  for(const t of result.tools){if(!/^[-a-zA-Z0-9_.]{1,128}$/.test(t.name)||t.inputSchema?.type!=='object')continue;tools.push({name:t.name,description:(t.description||'').slice(0,500),inputSchema:t.inputSchema,readOnly:t.annotations?.readOnlyHint===true,enabled:false,roles:[]})}
  cursor=result.nextCursor;if(!cursor)return [...new Map(tools.map(t=>[t.name,t])).values()];
 }
 throw Error('工具列表分页过多，请缩小服务范围。');
 });
}
export function mcpInput(raw:string):Record<string,unknown>{
 if(raw.length>20000)throw Error('输入不能超过 20000 字符。');
 let value:unknown;try{value=JSON.parse(raw)}catch{throw Error('请输入有效 JSON 对象。')}if(!value||typeof value!=='object'||Array.isArray(value))throw Error('请输入 JSON 对象。');return value as Record<string,unknown>;
}
/** Check common top-level constraints before sending. The MCP server remains authoritative. */
export function validateMcpInput(raw:string,schema:Record<string,unknown>){
 const value=mcpInput(raw),properties=schema.properties as Record<string,{type?:string|string[]}>|undefined;
 if(Array.isArray(schema.required))for(const key of schema.required)if(typeof key==='string'&&!Object.hasOwn(value,key))throw Error('缺少必填参数：'+key);
 for(const [key,v] of Object.entries(value)){
  const rule=properties&&Object.hasOwn(properties,key)?properties[key]:undefined,actual=v===null?'null':Array.isArray(v)?'array':typeof v;
  if(!rule&&schema.additionalProperties===false)throw Error('未知参数：'+key);
  if(rule?.type){const types=Array.isArray(rule.type)?rule.type:[rule.type];if(!types.some(t=>t===actual||t==='integer'&&typeof v==='number'&&Number.isInteger(v)))throw Error('参数类型不匹配：'+key)}
 }
 return value;
}
export function mcpResultFailed(value:unknown){return !!value&&typeof value==='object'&&(value as {isError?:boolean}).isError===true}
export async function callAuthorizedMcp(s:Store,u:User,avatarId:number,ref:McpRef,raw:string){
 const match=mountedMcpTools(s,u,avatarId).find(x=>mcpRefKey(x.ref)===mcpRefKey(ref));if(!match)throw Error('工具未授权或未挂载。');
 const args=validateMcpInput(raw,match.tool.inputSchema);
 if(s.school)return (await import('./school-tools.ts')).invokeSchoolTool(s,ref,args,avatarId);
 return requestMcp(match.service.endpoint,'tools/call',{name:match.tool.name,arguments:args});
}
export function recordMcpCall(s:Store,u:User,ref:McpRef,avatarId:number|undefined,status:McpCallRecord['status'],durationMs:number):Store{
 const actor=activeUser(s,u.id),service=s.mcpServices?.find(x=>x.id===ref.serviceId&&x.tools.some(t=>t.name===ref.toolName));
 if(!actor||!service||!Number.isFinite(durationMs)||durationMs<0||
  (avatarId===undefined?!canManageAdminPage(s,actor,'MCP工具管理'):!mountedMcpTools(s,actor,avatarId).some(x=>mcpRefKey(x.ref)===mcpRefKey(ref))))return s;
 const entry:McpCallRecord={id:crypto.randomUUID(),actorId:actor.id,avatarId,ref,time:new Date().toISOString(),durationMs:Math.round(durationMs),status};
 return {...s,mcpCallRecords:[entry,...(s.mcpCallRecords||[])].slice(0,500)};
}
