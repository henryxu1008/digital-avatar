import {useEffect,useState} from 'react';
import {avatarListSchema,avatarPath} from '../../shared/avatar-api.ts';
import {libraryListSchema,libraryPath} from '../../shared/library-api.ts';
import {experimentsSchema} from '../../shared/experiment-api.ts';
import {resourcePath,resourceListSchema,type ResourceKind,type ResourceInput,type ResourcePin} from '../../shared/resource-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {schoolSession} from '../school-session.ts';
import {errorMessage,experimentsPath,request} from './client.ts';
import {Pagination} from './Learning';

export const kinds:Record<ResourceKind,string>={
 knowledge:'知识库原件',skill:'技能包',note:'私人笔记',voice:'音色别名',workspace:'工作区文件',officialAvatar:'官方分身',
};
export type Session={me:Me;tick:number};
export function useAuthorized<T>({me,tick}:Session,path:string|undefined,schema:{parse:(data:unknown)=>T},continuity?:number){
 const [snapshot,sync]=useState<{me:Me;tick:number;path:string;data?:T;error?:string;continuity?:number;grant?:AbortSignal}>();
 useEffect(()=>{
  if(!path)return;
  const controller=new AbortController(),signal=schoolSession?.guardRead(controller.signal)??controller.signal;
  void request(path,schema,me,signal).then(data=>{
   // A running conversation can keep its composer, media and stream during
   // routine heartbeats. Foreground revalidation or a session change aborts
   // this separate grant immediately, even before the next read completes.
   const grant=continuity===undefined?undefined:schoolSession?.guardRead(new AbortController().signal);
   if(!signal.aborted)sync({me,tick,path,data,continuity,grant});
  }).catch(e=>{if(!signal.aborted)sync({me,tick,path,error:errorMessage(e)})});
  return ()=>controller.abort();
 },[me,tick,path,schema,continuity]);
 const retain=continuity!==undefined&&snapshot?.continuity===continuity&&!snapshot.grant?.aborted;
 return snapshot?.me===me&&(snapshot.tick===tick||retain)&&snapshot.path===path?snapshot:{data:undefined,error:undefined};
}

export function LibraryChoice({session,selected,change}:{session:Session;selected?:ResourceInput['library'];
 change:(value:ResourceInput['library'])=>void}){
 const [page,setPage]=useState(1);
 const scope=session.me.role==='管理端'?'official':'personal';
 const {data,error}=useAuthorized(session,libraryPath+'?scope='+scope+'&page='+page+'&pageSize=30',libraryListSchema);
 const options=data?.items.filter(i=>i.canEdit)??[];
 const present=options.find(i=>i.libraryId===selected?.libraryId);
 const stale=present&&present.revision!==selected?.revision;
 return <div>
  <label>所属知识库<select aria-label="所属知识库" value={stale?'':selected?.libraryId??''}
   onChange={e=>{
    const item=options.find(i=>i.libraryId===e.target.value);
    change(item&&{libraryId:item.libraryId,revision:item.revision});
   }}>
   <option value="">{stale?'库已更新，请核对新版本':'请选择知识库'}</option>
   {selected&&!present&&<option value={selected.libraryId}>所选版本 {selected.revision} · 未在当前页核实</option>}
   {options.map(i=><option key={i.libraryId} value={i.libraryId}>{i.name} · 版本 {i.revision}</option>)}
  </select></label>
  {data&&<Pagination data={data} change={setPage}/>}
  {data&&!data.total&&<small>请先在工作台的{scope==='personal'?'“知识库”':'“知识库治理”'}创建可编辑的库。</small>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}

export function RunChoice({session,value,change}:{session:Session;value?:string;change:(id?:string)=>void}){
 const [page,paginate]=useState(1),[course,select]=useState<number>();
 const current=session.me.courses.find(c=>c.id===course)?.id??session.me.courses[0]?.id;
 const {data,error}=useAuthorized(session,current?experimentsPath(current,page):undefined,experimentsSchema);
 return <div className="rs-full">
  <label>实验所属教学班<select value={current??''} onChange={e=>{select(Number(e.target.value));paginate(1)}}>
   {session.me.courses.map(c=><option key={c.id} value={c.id}>{c.name} · {c.className}</option>)}
  </select></label>
  <label>关联本人实验（可选）<select value={value??''} onChange={e=>change(e.target.value||undefined)}>
   <option value="">不关联实验</option>
   {value&&!data?.items.some(run=>run.id===value)&&<option value={value}>原关联不在本页 · {value}</option>}
   {data?.items.map(run=><option key={run.id} value={run.id}>
    {data.assignments.find(a=>a.id===run.assignmentId)?.title??'课程实验'} · {run.status} · {run.id.slice(0,8)}
   </option>)}
  </select></label>
  {data&&<Pagination data={data} change={paginate}/>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}

export function AvatarChoice({session,value,change}:{session:Session;value:string;change:(id:string)=>void}){
 const [page,setPage]=useState(1);
 const {data,error}=useAuthorized(session,avatarPath+'?page='+page+'&pageSize=30',avatarListSchema);
 return <div>
  <label>选择分身<select aria-label="选择分身" value={value} onChange={e=>change(e.target.value)}>
   <option value="">请选择分身</option>
   {data?.items.map(item=><option key={item.avatarId} value={item.avatarId}>{item.name} · 版本 {item.revision}</option>)}
  </select></label>
  {data&&<Pagination data={data} change={n=>{change('');setPage(n)}}/>}
  {data&&!data.total&&<small>请先在“我的分身”创建一个私人分身。</small>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}

export function ResourcePins({session,links,change}:{session:Session;links:ResourcePin[];change:(pins:ResourcePin[])=>void}){
 const [page,setPage]=useState(1);
 const {data,error}=useAuthorized(session,resourcePath+'?page='+page+'&pageSize=30',resourceListSchema);
 const official=session.me.role==='管理端';
 const options=data?.items.filter(i=>i.available&&(official?i.published&&(i.kind==='knowledge'||i.kind==='skill'):
  i.kind!=='officialAvatar'&&i.kind!=='workspace'))??[];
 const selected=(id:string)=>links.find(i=>i.resourceId===id);
 const remove=(id:string)=>links.filter(i=>i.resourceId!==id);
 const others=links.filter(i=>!options.some(o=>o.resourceId===i.resourceId));
 return <div>
  <strong>已选 {links.length} 项</strong>
  <small>挂载固定版本。资源换版后请重新勾选。取消勾选并保存即可解除挂载。</small>
  {error&&<p role="alert">{error}</p>}
  {data&&<>
   {options.map(item=>{
    const link=selected(item.resourceId),current=link?.revision===item.revision;
    return <div key={item.resourceId} className="rs-pin">
     <label className="rs-check"><input type="checkbox" checked={current} onChange={e=>change(e.target.checked?
      [...remove(item.resourceId),{resourceId:item.resourceId,revision:item.revision}]:remove(item.resourceId))}/>
      {item.title} · {kinds[item.kind]} · 版本 {item.revision}
     </label>
     {link&&!current&&<button onClick={()=>change(remove(item.resourceId))}>移除旧版本 {link.revision}</button>}
    </div>;
   })}
   {others.map(link=><div className="rs-pin" key={link.resourceId}>
    <small>未在本页核实 · {link.resourceId.slice(0,8)} · 版本 {link.revision}</small>
    <button onClick={()=>change(remove(link.resourceId))}>移除此挂载</button>
   </div>)}
   {!options.length&&<p>本页没有可挂载的资源。</p>}
   <Pagination data={data} change={setPage}/>
  </>}
 </div>;
}
