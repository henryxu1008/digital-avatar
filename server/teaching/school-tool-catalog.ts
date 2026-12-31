import type {PoolClient} from 'pg';
import type {ToolData,McpPin} from '../../shared/school-tools.ts';
import {fail,type Actor} from './context.ts';

export function lockToolCatalog(c:PoolClient,iss:string,write=false){
 return c.query('SELECT pg_advisory_xact_lock'+(write?'':'_shared')+'(hashtextextended($1,0))',[JSON.stringify(['school-tools',iss])]);
}
export async function services(c:PoolClient,a:Actor){
 const {rows}=await c.query<{data:ToolData['services'][number];revision:number;created_at:Date}>(`
  SELECT DISTINCT ON (id) revision,data,created_at FROM teaching.capability_versions
   WHERE iss=$1 AND kind='mcp' ORDER BY id,revision DESC`,[a.iss]);
 return rows.flatMap(({data,revision,created_at})=>{
  const tools=data.tools.filter(t=>a.role==='管理端'||data.enabled&&t.enabled&&t.roles.includes(a.role));
  if(a.role!=='管理端'&&!tools.length)return [];
  return [{...data,tools,revision,updatedAt:created_at.toISOString()}];
 });
}
export async function requireMcpPins(c:PoolClient,a:Actor,pins:McpPin[]){
 await lockToolCatalog(c,a.iss);
 const list=await services(c,a);
 if(new Set(pins.map(p=>JSON.stringify([p.serviceId,p.toolName]))).size!==pins.length||
  pins.some(ref=>!list.some(s=>s.id===ref.serviceId&&s.enabled&&s.revision===ref.revision&&
   s.tools.some(t=>t.name===ref.toolName))))fail(409,'工具或授权已更新，请重新选择。');
}
