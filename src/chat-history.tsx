import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {Store} from './identity';
import type {GeneralChat} from './general-conversation';
import type {MarketConversation} from './market-conversations';
import {chatProjection,chatBodyKey,sameChatRevision} from './chat-records';
import {currentVisitor,source} from './account-records';
import {translate} from './i18n';
import {marketWorkspace} from './market-workspace-data.ts';
import {readMarketMessages,searchMarketMessages} from './market-catalog.ts';
import {schoolMessagePage} from './school-conversations';
import {projectedChats} from './chat-references';
import {StoreConflict} from './history-storage';
import {historyContext} from './local-persistence';
import {readChanges} from './learning-database';
import {searchChats} from './search-index';
import {HistoryReadStatus,useHistoryRead} from './history-list';

type Chat=GeneralChat|MarketConversation;
export function checkChatRevision(start:Store,current:Store,owner:string,before?:Chat,after?:Chat){
 const ctx=historyContext(current);
 ctx?.check();
 if(source(start)?.space!==ctx?.space||!sameChatRevision(before,after)||
  ctx&&ctx.actor!==owner&&(!ctx.visitor||'visitor:'+ctx.visitor!==owner))throw new StoreConflict();
}
export function chatConflictMessage(error:unknown,managed:boolean){
 if(!(error instanceof StoreConflict))return;
 return translate('数据已在其他页面更新，请重新确认后操作。')+
  (managed?' '+translate('已停止等待。模型服务可能已处理请求，请核对上次请求。'):'');
}
function authorizedChat(store:Store,chat:Chat,info:NonNullable<ReturnType<typeof chatProjection>>){
 const ctx=historyContext(store);
 const mine=info.kind==='general'?store.personal[info.owner]?.generalChats:store.marketConversations;
 if(!ctx||!mine?.some(c=>c===chat)||!(ctx.actor===info.owner||
  info.kind==='market'&&ctx.visitor&&info.owner==='visitor:'+ctx.visitor))throw new StoreConflict();
 ctx.check();
 return ctx;
}
const pageSize=32;
type MarketFocus={room:string;requestId:string;revision:number;total:number;after:number};
export function useChatWindow<T extends Chat>(store:Store,chat?:T,fresh=false,focus?:MarketFocus){
 const info=chat&&chatProjection(chat);
 const revision=store.school&&chat&&'schoolRevision' in chat?chat.schoolRevision:undefined;
 const market=chat&&'principalId' in chat?marketWorkspace(store):undefined;
 const total=market?.state.calls.find(r=>r.conversationId===chat?.id)?.total;
 const count=total??(revision?revision-1:(info?.count??0)+(chat?.messages.length??0)-(info?.preview??0));
 const id=JSON.stringify([info?.owner,info?.kind,chat?.id]);
 // Only use a server-authorized exact receipt's coordinates against its
 // identical room revision/count. The normal pager may then be used freely.
 const focused=focus&&market&&focus.room===chat?.id&&focus.total===count&&
  market.state.calls.find(r=>r.conversationId===chat.id)?.revision===focus.revision?focus:undefined;
 const focusKey=focused?.requestId;
 const [selection,select]=useState({id,count,page:0,focusKey:undefined as string|undefined});
 const page=selection.id===id&&selection.count===count&&selection.focusKey===focusKey?selection.page:
  focused?Math.floor(focused.after/pageSize):0;
 const end=count-page*pageSize,start=Math.max(0,end-pageSize);
 const request=useMemo(()=>market&&chat&&total&&total>chat.messages.length?async(signal:AbortSignal)=>{
  const messages=await readMarketMessages(market,chat.id,start,end-start,signal);
  return {messages,recent:page?chat.messages.slice(-pageSize):messages};
 }:revision&&chat&&store.school&&page?async(signal:AbortSignal)=>{
  const recent=chat.messages.slice(-pageSize) as T['messages'];
  const messages=await schoolMessagePage(store.school!,chat.id,revision,start,end,signal);
  return {messages,recent};
 }:info?.count&&chat?async(signal:AbortSignal)=>{
  const ctx=authorizedChat(store,chat,info);
  const keys:string[]=[];
  // An older page is display-only. Sending from that page still supplies
  // the latest turns to the model, never the currently displayed slice.
  const latest=Math.max(0,count-pageSize);
  for(const [from,to] of page?[[start,end],[latest,count]]:[[start,end]]){
   for(let i=from;i<Math.min(to,info.count);i++)keys.push(chatBodyKey(info.owner,info.kind,chat.id,i));
  }
  const {head,entries}=await readChanges(ctx.space,keys);
  signal.throwIfAborted();
  ctx.check();
  if(head.sequence!==ctx.sequence)throw new StoreConflict();
  const rows=entries.map((e,i)=>{
   if(!e||e.key!==keys[i]||!e.value)throw new StoreConflict();
   return e.value as T['messages'][number];
  });
  const pending=chat.messages.slice(info.preview);
  const previous=page?Math.min(info.count,end)-Math.min(info.count,start):0;
  const messages=page?rows.slice(0,previous).concat(pending.slice(Math.max(0,start-info.count),Math.max(0,end-info.count))):undefined;
  const recent=rows.slice(previous).concat(pending.slice(Math.max(0,latest-info.count)));
  return {messages:messages??recent,recent};
 }:undefined,[store,chat,info,count,page,start,end,revision,market,total]);
 const history=useHistoryRead<{messages:T['messages'][number][];recent:T['messages'][number][]}>(request);
 const ready=!history.failed&&!history.loading;
 // The same page appears first with optimistic messages, then as committed
 // message references. Keep its keyed views mounted while re-reading those
 // references. Only the display can reuse a page, never the send context.
 const lastPage=useRef<{key:string;messages:T['messages']}|undefined>(undefined);
 const origin=source(store);
 const kind=chat&&'principalId' in chat?'market':'general';
 const owner=info?.owner??(chat&&'principalId' in chat?chat.principalId:origin?.actor);
 const pending=chat?.messages.at(-1);
 const replyId=pending&&(pending.role==='assistant'||pending.role==='分身')?pending.id:info?.replyId;
 const key=origin&&chat&&owner?JSON.stringify([origin.space,origin.actor,currentVisitor(store),kind,owner,chat.id,
  chat.updatedAt,chat.archivedAt,page,count,replyId??info?.tag]):undefined;
 let retained:T['messages']|undefined;
 if(history.loading&&key&&key===lastPage.current?.key&&chat&&info){
  try{authorizedChat(store,chat,info);retained=lastPage.current.messages}catch{/* hide immediately on loss of access */}
 }
 const messages=(request?history.data?.messages??retained??[]:chat?.messages.slice(revision?-pageSize:start,revision?undefined:end)??[]) as T['messages'];
 useLayoutEffect(()=>{
  if(!retained)lastPage.current=ready&&key?{key,messages}:undefined;
 },[key,ready,messages,retained]);
 const recent=(request?history.data?.recent??[]:chat?.messages.slice(-pageSize)??[]) as T['messages'];
 const current=chat?{...chat,messages:recent} as T:undefined;
 const pages=Math.ceil(count/pageSize);
 const status=<><HistoryReadStatus {...history}/>{pages>1&&<div className="pagination">
  <button type="button" disabled={start===0} onClick={()=>select({id,count,page:page+1,focusKey})}>上一页</button>
  <span>{pages-page} / {pages}</span>
  <button type="button" disabled={!page} onClick={()=>select({id,count,page:page-1,focusKey})}>下一页</button>
 </div>}</>;
 // Opening a page must not trigger automatic playback of a historical reply.
 const initial=useMemo(()=>!fresh&&info?.replyId?[{id:info.replyId,role:'assistant',text:''}]:[],[id]);
 const reply=recent.at(-1);
 return {current,messages,status,ready,playback:reply?[reply]:initial};
}

export function useChatMatches(store:Store,owner:string|undefined,query:string,kind:'market'|'general'){
 const term=query.trim().toLowerCase();
 const request=useMemo(()=>term&&owner?async(signal:AbortSignal)=>{
  const market=kind==='market'&&marketWorkspace(store);
  if(market)return searchMarketMessages(market,owner,term,signal);
  if(projectedChats(store))return searchChats(store,kind,owner,term,signal);
  const list=kind==='general'?store.personal[owner]?.generalChats:store.marketConversations?.filter(c=>c.principalId===owner);
  return new Set((list??[]).filter(c=>c.messages.some(m=>m.text.toLowerCase().includes(term))).map(c=>c.id));
 }:undefined,[store,owner,term,kind]);
 return useHistoryRead(request);
}

export function useChatDirectory<T>(rows:T[],filter:string){
 const [selection,select]=useState({filter,page:1});
 const pages=Math.ceil(rows.length/pageSize);
 const page=Math.max(1,Math.min(pages,selection.filter===filter?selection.page:1));
 const status=pages>1?<div className="pagination">
  <button type="button" disabled={page===1} onClick={()=>select({filter,page:page-1})}>上一页</button>
  <span>{page} / {pages}</span>
  <button type="button" disabled={page===pages} onClick={()=>select({filter,page:page+1})}>下一页</button>
 </div>:null;
 return {items:rows.slice((page-1)*pageSize,page*pageSize),status};
}
