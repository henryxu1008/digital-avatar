import {useEffect,useRef} from 'react';
import {toolInput,toolsData,toolsPath,toolAck,type ToolInput,type ToolData,type McpPin} from '../shared/school-tools.ts';
import {canonicalJson} from '../shared/canonical-json.ts';
import {mcpCallReceipt,schoolMcpPath} from '../shared/school-mcp-call.ts';
import {actorKey,request,TeachingError,errorMessage} from './remote-teaching/client.ts';

import {reserveOperation,fingerprintOf} from './operation-receipt.ts';
import {uploadOriginal} from './school-assets.ts';
import {exportSkillPackage} from './skill-package.ts';
import {skillAssetContent} from './skill-asset-storage.ts';
import type {Store} from './identity.ts';
import type {Me} from '../shared/teaching-api.ts';
import type {Entry} from './skill-studio.ts';
import type {McpService,McpRef} from './platform-mcp.ts';

export const readTools=(me:Me,section:'skill'|'mcp',signal?:AbortSignal)=>
 request(toolsPath+'?section='+section,toolsData,me,signal);
async function project(s:Store,data:ToolData,section:'skill'|'mcp'):Promise<Store>{
 if(section==='mcp')return {...s,schoolTools:data,schoolToolSection:section,mcpServices:data.services,mcpCallRecords:data.records};
 const {platformItem}=await import('./skill-studio.ts');
 return {...s,schoolTools:data,schoolToolSection:section,skillStudio:data.entries,skillCategories:data.categories,
  platformSkills:data.entries.flatMap(e=>e.history.length?[{...platformItem(e.id,e.history[0].data),enabled:!e.off,updatedAt:e.updated}]:[])};
}
export function useSchoolTools(store:Store,section:'skill'|'mcp',set:(s:Store)=>void,notify:(s:string)=>void){
 const current=useRef(store);current.current=store;
 const me=store.school;
 useEffect(()=>{
  if(!me)return;
  const ac=new AbortController();
  let ready=false;
  const load=async()=>{
   try{
    const result=await project(current.current,await readTools(me,section,ac.signal),section);
    if(!ac.signal.aborted&&current.current.school===me){ready=true;set(result)}
   }catch(e){if(!ac.signal.aborted)notify(errorMessage(e))}
  };
  const retry=()=>{if(!ready)void load()};
  void load();window.addEventListener('online',retry);
  return ()=>{ac.abort();window.removeEventListener('online',retry)};
 },[me,section]);
}
async function send(me:Me,input:ToolInput){
 const body=toolInput.parse(input);
 const at=Date.now(),key='school-tools/'+actorKey(me)+'/'+await fingerprintOf(body);
 const attempt=await reserveOperation(key,at);
 const post=()=>request(toolsPath,toolAck,me,undefined,{id:attempt.id,command:{kind:'schoolTool',body}});
 const ack=await post().catch(e=>{if(e instanceof TeachingError&&e.status<500)throw e;return post()});
 if(ack.requestId!==attempt.id||input.kind!=='test'&&ack.revision!==input.expectedRevision+1)
  throw Error('保存回执不匹配，请核对。');
 return attempt;
}
async function save(s:Store,body:ToolInput,section:'skill'|'mcp'){
 if(!s.school||!s.schoolTools||s.schoolToolSection!==section)throw Error('请先等待学校授权和资料读取完成。');
 const ack=await send(s.school,body);
 const updated=await project(s,await readTools(s.school,section),section);
 await ack.confirm();
 return updated;
}
export async function saveStudio(s:Store,id:string,entry?:Entry){
 const before=s.schoolTools?.entries.find(e=>e.id===id);
 const action=!entry?'delete':before&&before.off!==entry.off&&before.history[0]?.n===entry.history[0]?.n?
  (entry.off?'disable':'enable'):entry.draft?'draft':entry.history[0]?.n===before?.history[0]?.n?'discard':'publish';
 let data:ToolData['entries'][number]['data']|undefined,fileId:string|undefined;
 if(entry&&(action==='draft'||action==='publish')){
  const {main,extras}=entry.data;
  const expand=(file:typeof extras[number])=>({...file,content:skillAssetContent(file.content)});
  const parsed=toolInput.parse({kind:'skill',action,id,expectedRevision:before?.revision??0,
   data:{...entry.data,main:main&&expand(main),extras:extras.map(expand)}});
  if(parsed.kind!=='skill'||!parsed.data)throw Error('技能格式无效。');
  data=parsed.data;
  if(action==='publish'){
   const {build}=await import('./skill-studio.ts');
   const pkg=build(data);
   const zip=new File([new Uint8Array(exportSkillPackage(pkg,new Date(2000,0,1)))],pkg.slug+'.zip');
   fileId=(await uploadOriginal(s.school!,zip,'skill',new AbortController().signal)).fileId;
  }
 }
 return save(s,{kind:'skill',action,id,expectedRevision:before?.revision??0,data,fileId,note:entry?.history[0]?.note},'skill');
}
export function saveCategories(s:Store,next:Store){
 return save(s,{kind:'categories',expectedRevision:s.schoolTools?.categoryRevision??0,categories:next.skillCategories!},'skill');
}
export function saveMcp(s:Store,item:McpService){
 const {id,name,endpoint,enabled,tools}=item;
 const prior=s.schoolTools?.services.find(r=>r.id===id);
 if(prior&&prior.updatedAt!==item.updatedAt)throw Error('服务已变更，请重新打开。');
 return save(s,{kind:'mcp',expectedRevision:prior?.revision??0,service:{id,name,endpoint,enabled,tools}},'mcp');
}
export function toolPin(store:Store,ref:McpRef):McpPin{
 const service=store.mcpServices?.find(s=>s.id===ref.serviceId);
 if(!service?.revision||!service.enabled||!service.tools.some(t=>t.name===ref.toolName))throw Error('工具授权已失效。');
 return {...ref,revision:service.revision};
}
export async function invokeSchoolTool(s:Store,ref:McpRef,args:Record<string,unknown>,avatarId?:number){
 const me=s.school!,pin=toolPin(s,ref);
 const avatar=avatarId===undefined?undefined:s.personal[me.userId]?.avatars.find(a=>a.id===avatarId)?.school;
 if(avatarId!==undefined&&!avatar)throw Error('分身权限已失效。');
 const body={ref:pin,arguments:args,...(avatar?{avatarId:avatar.avatarId}:{})};
 const attempt=await reserveOperation('school-mcp/'+actorKey(me)+'/'+await fingerprintOf(canonicalJson(body)));
 const receipt=await request(schoolMcpPath,mcpCallReceipt,me,undefined,{id:attempt.id,command:{kind:'schoolMcpCall',body}});
 if(receipt.requestId!==attempt.id)throw Error('调用回执不匹配，请核对。');
 if(receipt.state==='pending')throw Error('调用待核对；再次查看只核对原回执，不会重发。');
 await attempt.confirm();
 if(receipt.state==='failed')throw Error('服务端已核实调用失败。');
 return {回执:receipt.providerReceipt,结果:receipt.output,扣费:'未扣费'};
}
