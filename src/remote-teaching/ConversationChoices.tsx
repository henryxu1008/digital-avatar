import {useState} from 'react';
import type {AgentInput} from '../../shared/agent-api.ts';
import {mountsSchema,resourceListSchema,resourcePath,type ResourcePin} from '../../shared/resource-api.ts';
import {AvatarChoice,kinds,useAuthorized,type Session} from './ResourceChoices';
import {Pagination} from './Learning';
import {mountsPath} from './resource-journal';
import './conversation-choices.css';

type Options={session:Session;value:AgentInput;change:(value:AgentInput)=>void;voice?:boolean;memory?:boolean};
const same=(a:ResourcePin|undefined,b:ResourcePin)=>a?.resourceId===b.resourceId&&a.revision===b.revision;
const without=(values:ResourcePin[],pin:ResourcePin)=>values.filter(o=>o.resourceId!==pin.resourceId);
const pin=({resourceId,revision}:ResourcePin)=>({resourceId,revision});

function PrivateAvatar({session,value,change}:Options){
 const [id,select]=useState(value.avatar?.avatarId??'');
 const {data,error}=useAuthorized(session,id?mountsPath(id):undefined,mountsSchema);
 const selected=value.avatar;
 const active=data&&selected&&selected.avatarId===id&&selected.avatarRevision===data.avatarRevision&&selected.mountRevision===data.revision;
 return <div>
  <AvatarChoice session={session} value={id} change={next=>{
   select(next);
   if(selected&&selected.avatarId!==next)change({...value,avatar:undefined});
  }}/>
  {error&&<p role="alert">{error}</p>}
  {data&&<>
   <small>分身版本 {data.avatarRevision} · 挂载版本 {data.revision} · {data.links.length} 个关联</small>
   {!!data.unavailable&&<small role="alert">有 {data.unavailable} 个失效关联，请先在“资源与挂载”复核。</small>}
   <button type="button" disabled={!!active||!!data.unavailable} onClick={()=>change({...value,officialAvatar:undefined,
    avatar:{avatarId:id,avatarRevision:data.avatarRevision,mountRevision:data.revision}})}>
    {active?'已选择此分身':'使用此分身和挂载'}</button>
  </>}
  {selected&&<div className="rt-row">
   <small>已选私人分身 {selected.avatarId.slice(0,8)} · 版本 {selected.avatarRevision} · 挂载 {selected.mountRevision}</small>
   <button type="button" onClick={()=>change({...value,avatar:undefined})}>移除私人分身</button>
  </div>}
 </div>;
}

export function AgentChoices({session,value,change,voice=true,memory=true}:Options){
 const [page,go]=useState(1);
 const {data,error}=useAuthorized(session,resourcePath+'?pageSize=30&page='+page,resourceListSchema);
 const resources=value.resources??[];
 const valid=data?.items.filter(item=>item.available&&(item.kind==='officialAvatar'||item.kind==='skill'||
  item.kind==='voice'&&voice||item.indexed&&(item.kind==='knowledge'||item.kind==='note'&&memory&&value.memory)))??[];
 const selected=[...resources,...(value.officialAvatar?[value.officialAvatar]:[]),...(value.voice?[value.voice]:[])];
 const others=selected.filter(i=>!valid.some(o=>same(i,o)));
 function remove(p:ResourcePin){
  change({...value,resources:without(resources,p),
   officialAvatar:same(value.officialAvatar,p)?undefined:value.officialAvatar,
   voice:same(value.voice,p)?undefined:value.voice});
 }
 return <div className="cv-choices">
  <PrivateAvatar session={session} value={value} change={change}/>
  <small>每次生成前复核具体版本。选择官方分身会替换私人分身。技能按包内说明使用，不运行脚本。</small>
  {voice&&<small>音色别名应填写本机音色名称或 URI，以便离线朗读。</small>}
  {memory&&<label><input type="checkbox" checked={!!value.memory} onChange={e=>{
   const enabled=e.target.checked;
   if(!enabled&&resources.length&&!window.confirm('关闭记忆时将清空下方已选知识、技能和笔记，请重新选择。'))return;
   change({...value,memory:enabled,resources:enabled?resources:[]});
  }}/>本次允许使用已授权检索的私人笔记</label>}
  {error&&<p role="alert">{error}</p>}
  {data&&<>
   {valid.map(i=><label key={i.resourceId}>
    <input type="checkbox" checked={selected.some(o=>same(o,i))} onChange={e=>{
     const link=pin(i);
     if(!e.target.checked)return remove(link);
     if(i.kind==='officialAvatar')change({...value,avatar:undefined,officialAvatar:link});
     else if(i.kind==='voice')change({...value,voice:link});
     else change({...value,resources:[...without(resources,link),link]});
    }}/>{i.title} · {kinds[i.kind]} · 版本 {i.revision}
   </label>)}
   {!valid.length&&<small>本页没有符合选择条件的资源。</small>}
   {others.map(i=><button type="button" key={i.resourceId} onClick={()=>remove(i)}>
    移除未在本页核实的 {i.resourceId.slice(0,8)} · 版本 {i.revision}
   </button>)}
   <Pagination data={data} change={go}/>
  </>}
 </div>;
}

export function AttachmentChoices({session,links,change}:{session:Session;links:ResourcePin[];change:(pins:ResourcePin[])=>void}){
 const [page,go]=useState(1);
 const {data,error}=useAuthorized(session,resourcePath+'?pageSize=30&page='+page,resourceListSchema);
 const options=data?.items.filter(item=>item.available&&item.file)??[];
 return <div className="cv-choices">
  <small>附件用于下载。要让模型读取知识或技能，请在生成设置中选择。</small>
  <small>可把普通工作台导出的图片或朗读音频作为工作区文件上传，在会话中预览。</small>
  {error&&<p role="alert">{error}</p>}
  {data&&<>
   {options.map(i=>{
    const checked=links.some(o=>same(o,i));
    return <label key={i.resourceId}>
    <input type="checkbox" checked={checked} disabled={links.length>=8&&!links.some(o=>o.resourceId===i.resourceId)} onChange={e=>change(
      e.target.checked?[...without(links,i),pin(i)]:without(links,i))}/>
     {i.title} · {i.file?.name} · 版本 {i.revision}
    </label>;
   })}
   {!options.length&&<small>可在“资源与挂载”中上传文件。</small>}
   {links.filter(i=>!options.some(o=>same(i,o))).map(i=><button type="button" key={i.resourceId} onClick={()=>change(without(links,i))}>
    移除未在本页核实的 {i.resourceId.slice(0,8)} · 版本 {i.revision}
   </button>)}
   <Pagination data={data} change={go}/>
  </>}
 </div>;
}
