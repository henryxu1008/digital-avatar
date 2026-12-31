import {useEffect,useMemo,useRef,useState} from 'react';
import {schoolDirectoryPageSchema,type SchoolDirectoryPage} from '../shared/teaching-api.ts';
import {request,TeachingError} from './remote-teaching/client.ts';
import {canReadSchoolDirectory,type Store,type User} from './identity.ts';
import {useHistoryRead} from './history-list';
import type {DirectoryRow} from './user-directory.ts';

type Filter={page?:number;pageSize?:number;role?:User['role'];q?:string;status?:string;permission?:string};
type Account=SchoolDirectoryPage['items'][number];

// Keep the remote page out of the Store. It must not become the active user
// or authorize local account, password, import or roster changes.
export function asDirectoryRow(item:Account):DirectoryRow{
 return {id:item.id,name:item.name,status:item.enabled?'启用':'停用',orgId:'school',
  type:item.role==='管理端'?'管理员':item.role==='教师端'?'教师':'学生',
  schoolPermissions:item.permissions};
}

export function useSchoolDirectory(store:Store,user:User,screen:string,
 {page=1,pageSize=1,role,q='',status,permission}:Filter={}){
 const me=canReadSchoolDirectory(store,user,screen)?store.school:undefined;
 const previous=useRef<{key:string;revision:number}|undefined>(undefined);
 const [epoch,update]=useState(0);
 useEffect(()=>{
  if(!me)return;
  const controller=new AbortController();
  const refresh=()=>update(n=>n+1);
  for(const name of ['pageshow','pagehide','online','offline','focus','school-refresh'])
   window.addEventListener(name,refresh,{signal:controller.signal});
  document.addEventListener('visibilitychange',refresh,{signal:controller.signal});
  return ()=>controller.abort();
 },[me]);
 const read=useMemo(()=>{
  if(!me)return;
  const params=new URLSearchParams({pageSize:String(pageSize)});
  if(role)params.set('role',role);
  if(q.trim())params.set('q',q.trim());
  if(status==='启用'||status==='停用')params.set('enabled',String(status==='启用'));
  if(permission)params.set('permission',permission);
  const key=JSON.stringify([me.school,me.userId,params.toString()]);
  return async(signal:AbortSignal)=>{
   if(document.hidden||!navigator.onLine)throw Error('名册读取暂停。');
   if(q.trim())await new Promise<void>((resolve,reject)=>{
    const timer=window.setTimeout(resolve,180);
    signal.addEventListener('abort',()=>{window.clearTimeout(timer);reject(signal.reason)},{once:true});
   });
   signal.throwIfAborted();
   const load=async(n:number,revision?:number)=>{
    const query=new URLSearchParams(params);
    query.set('page',String(n));
    if(revision!==undefined)query.set('revision',String(revision));
    const result=await request('/directory?'+query,schoolDirectoryPageSchema,me,signal);
    signal.throwIfAborted();
    if(result.school!==me.school||result.page!==Math.min(n,Math.max(1,Math.ceil(result.total/pageSize)))||result.pageSize!==pageSize||result.items.length>pageSize||
       role&&result.items.some(r=>r.role!==role))throw Error('目录回执不匹配。');
    previous.current={key,revision:result.revision};
    return result;
   };
   const revision=page>1&&previous.current?.key===key?previous.current.revision:undefined;
   try{return await load(page,revision)}
   catch(e){
    if(!(e instanceof TeachingError&&e.status===409&&revision!==undefined))throw e;
    return load(1);
   }
  };
 },[me,page,pageSize,role,q,status,permission,epoch]);
 const result=useHistoryRead(read);
 return {...result,message:result.loading?'正在读取学校名册…':result.data?'':'学校名册读取失败，请重新核对授权或刷新重试。'};
}
