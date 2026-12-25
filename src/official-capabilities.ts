import type {Store} from './identity.ts';
import type {McpRef} from './platform-mcp.ts';
import {mcpRefKey} from './platform-mcp.ts';

/** Official resources are selected independently of personal ownership. */
export function officialMcpOptions(s:Store){
 return (s.mcpServices||[]).filter(service=>service.enabled).flatMap(service=>
  service.tools.filter(tool=>tool.enabled&&tool.roles.length>0).map(tool=>({
   service,tool,ref:{serviceId:service.id,toolName:tool.name}
  })));
}
export function officialMcpIssue(s:Store,refs:McpRef[]=[]){
 const keys=refs.map(mcpRefKey),allowed=new Set(officialMcpOptions(s).map(x=>mcpRefKey(x.ref)));
 return new Set(keys).size!==keys.length||keys.some(key=>!allowed.has(key))?'关联 MCP 工具已停用或授权失效。':undefined;
}
export function officialAgentOptions(s:Store,excludeId?:string){
 return (s.platformAgents||[]).filter(a=>a.id!==excludeId&&(s.platformServices||[]).some(p=>p.agentId===a.id&&p.published));
}
export function officialAgentLinksIssue(s:Store,ids:string[]=[],selfId?:string){
 const allowed=new Set(officialAgentOptions(s,selfId).map(a=>a.id));
 if(new Set(ids).size!==ids.length||ids.some(id=>!allowed.has(id)))return '关联官方智能体已下架或不可用。';
 const reachesSelf=(id:string,seen:Set<string>):boolean=>{
  if(id===selfId)return true;
  if(seen.has(id))return false;
  seen.add(id);
  return (s.platformAgents?.find(a=>a.id===id)?.childAgentIds||[]).some(next=>reachesSelf(next,seen));
 };
 return selfId&&ids.some(id=>reachesSelf(id,new Set()))?'智能体关联会形成循环，请移除相关项。':undefined;
}
