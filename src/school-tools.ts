import {useEffect,useRef} from 'react';
import {toolInput,toolsData,toolsPath,toolAck,type ToolInput,type ToolData,type McpPin} from '../shared/school-tools.ts';
import {mountsSchema} from '../shared/resource-api.ts';
import {actorKey,request,TeachingError,errorMessage} from './remote-teaching/client.ts';
import {mountsPath} from './remote-teaching/resource-journal.ts';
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
export async function liveTool(s:Store,ref:McpRef,avatarId?:number){
 const me=s.school!,pin=toolPin(s,ref);
 const avatar=avatarId!==undefined?s.personal[me.userId]?.avatars.find(a=>a.id===avatarId)?.school:undefined;
 if(avatarId!==undefined){
  if(!avatar)throw Error('分身权限已失效。');
  const mount=await request(mountsPath(avatar.avatarId),mountsSchema,me);
  if(mount.revision!==avatar.mountRevision||mount.avatarRevision!==avatar.revision||
    !mount.mcp?.some(r=>r.serviceId===pin.serviceId&&r.toolName===pin.toolName&&r.revision===pin.revision))
   throw Error('工具挂载已更新。');
 }
 const item=(await readTools(me,'mcp')).services.find(x=>x.id===pin.serviceId&&x.enabled&&x.revision===pin.revision);
 if(!item?.tools.some(t=>t.name===pin.toolName)||item.endpoint!==s.mcpServices?.find(x=>x.id===pin.serviceId)?.endpoint)
  throw Error('工具授权已更新，请重新选择。');
 return item.endpoint;
}
export async function recordSchoolTest(s:Store,ref:McpRef,status:'成功'|'失败',durationMs:number,avatarId?:number){
 const me=s.school!,avatar=avatarId!==undefined?s.personal[me.userId]?.avatars.find(a=>a.id===avatarId)?.school:undefined;
 const ack=await send(me,{kind:'test',ref:toolPin(s,ref),status,durationMs,avatarId:avatar?.avatarId});
 await ack.confirm();
 return {...s,mcpCallRecords:(await readTools(me,'mcp')).records};
}
