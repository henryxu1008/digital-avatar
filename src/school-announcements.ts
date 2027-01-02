import {useCallback,useEffect,useRef,useState} from 'react';
import type {Me} from '../shared/teaching-api';
import {noticesPath,noticePage,readReceipt,publicationReceipt,type SchoolNotice,type PublishInput} from '../shared/school-announcements';
import type {PlatformAnnouncement} from './service-linkage';
import {actorKey,request,TeachingError} from './remote-teaching/client';
import type {NotificationVersion} from './notification-read';

function refreshRevoked(error:unknown){if(error instanceof TeachingError&&error.status===403)window.dispatchEvent(new Event('school-refresh'))}
type Snapshot={phase:'loading'|'ready'|'error';owner:string;items:SchoolNotice[];page:number;total:number;unread:number;error?:string};
export function toAnnouncement(n:SchoolNotice):PlatformAnnouncement{
 return {schoolFiles:n.media??[],media:n.media??[],id:n.id,title:n.title,content:n.content,audience:n.audience,status:n.status,createdAt:n.updatedAt,updatedAt:n.updatedAt,
  publishedAt:n.status==='已发布'?n.updatedAt:undefined,readRevision:String(n.version),authorId:''};
}
export function useSchoolAnnouncements(me:Me|undefined){
 const active=me?.campusAnnouncements&&(me.role==='管理端'?me.permissions?.includes('products:operate'):me.role==='学生端'||me.role==='教师端')?me:undefined;
 const owner=active?actorKey(active):'',actor=useRef(active);actor.current=active;
 const sequence=useRef(0),ctl=useRef<AbortController|null>(null);
 const [v,set]=useState<Snapshot>({phase:'loading',owner:'',items:[],page:1,total:0,unread:0}),[page,setPage]=useState(1);
 const refresh=useCallback(async()=>{
  const self=actor.current,c=ctl.current;if(!self||!c||c.signal.aborted)return;
  const id=actorKey(self),q=++sequence.current;
  set(prev=>prev.owner===id&&prev.page===page?{...prev,phase:'loading',error:undefined}:{phase:'loading',owner:id,page,items:[],total:0,unread:0});
  try{const result=await request(noticesPath+'?page='+page,noticePage,self,c.signal);
   if(c.signal.aborted||q!==sequence.current)return;
   const last=Math.max(1,Math.ceil(result.total/100));
   if(page>last){set({phase:'loading',owner:id,items:[],total:result.total,unread:result.unread,page:last});setPage(last);return}
   set({phase:'ready',owner:id,...result})}
  catch(e){if(!c.signal.aborted&&q===sequence.current){set({phase:'error',owner:id,items:[],total:0,unread:0,page,error:e instanceof Error?e.message:'本校公告暂不可用'});refreshRevoked(e)}}
 },[page]);
 useEffect(()=>{
  const c=new AbortController();ctl.current=c;
  if(!owner){set({phase:'loading',owner:'',items:[],page:1,total:0,unread:0});return ()=>c.abort()}
  void refresh();window.addEventListener('online',refresh);window.addEventListener('focus',refresh);
  const timer=setInterval(()=>{if(!document.hidden)void refresh()},30000);
  return ()=>{c.abort();clearInterval(timer);window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh)};
 },[owner,refresh]);
 useEffect(()=>{setPage(1)},[owner]);
 async function save(id:string,body:PublishInput){
  const self=actor.current,c=ctl.current;if(!self||!c||c.signal.aborted||actorKey(self)!==owner)throw Error('校园身份已变化。');
  const result=await request(noticesPath,publicationReceipt,self,c.signal,{id,command:{kind:'publishNotice',body}}).catch(e=>{refreshRevoked(e);throw e});
  if(c.signal.aborted||result.id!==body.id||result.version!==body.expectedVersion+1)throw Error('未核对公告版本，请刷新。');
  await refresh();
 }
 async function mark(items:NotificationVersion[]){
  const self=actor.current,c=ctl.current;if(!self||!c||c.signal.aborted)throw Error('校园身份已变化。');
  const selected=items.filter(x=>x.key.startsWith('platform:')).map(x=>({id:x.key.slice(9),version:Number(x.version)}));
  if(!selected.length)return;
  try{
   const receipt=await request(noticesPath+'/read',readReceipt,self,c.signal,{id:crypto.randomUUID(),command:{kind:'noticeRead',body:{items:selected}}});
   if(c.signal.aborted||receipt.count!==selected.length)throw Error('未确认已读回执。');
  }catch(e){refreshRevoked(e);throw e}finally{if(!c.signal.aborted)await refresh()}
 }
 const data=v.owner===owner&&v.page===page?v:{phase:'loading' as const,owner,items:[],total:0,unread:0,page,error:undefined};
 const rows=data.items.map(toAnnouncement),reads=Object.fromEntries(data.items.filter(x=>x.read).map(x=>['platform:'+x.id,String(x.version)]));
 const open=()=>{if(!owner)return;set(prev=>({phase:'loading',owner,items:[],page,total:prev.owner===owner?prev.total:0,unread:prev.owner===owner?prev.unread:0}));void refresh()};
 return {mediaMe:active?.campusAnnouncementMedia?active:undefined,open,enabled:!!owner,pending:data.phase==='loading',ready:data.phase==='ready',rows,reads,unread:data.unread,total:data.total,page:data.page,error:data.error,changePage:setPage,refresh,save,mark};
}
export type SchoolBoard=ReturnType<typeof useSchoolAnnouncements>;
